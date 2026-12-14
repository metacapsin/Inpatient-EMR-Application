// RBAC Phase C3: medical-records requests (docs/healthcare-audit/rbac/06-phase-c-plan.md §3 C3).
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { pool } from '../src/db/pool.js';

let server;
let base;
const tenantIds = [];
const suffix = `rr${Date.now().toString(36)}`;
const PDF_B64 = Buffer.from('%PDF-1.4 minimal').toString('base64');

async function call(method, path, { body, token } = {}) {
    const res = await fetch(base + path, {
        method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    let json = null;
    try { json = await res.json(); } catch { /* empty */ }
    return { status: res.status, body: json };
}

async function newTenant(label) {
    const email = `${label}-${suffix}@test.example`;
    const r = await call('POST', '/auth/register', { body: { username: `${label}${suffix}`, email, password: 'Test-passw0rd!', organization: `Org ${label}` } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    tenantIds.push(r.body.user.tenant.id);
    return { ...r.body, tenantId: r.body.user.tenant.id };
}

async function addUser(admin, label, role) {
    const email = `${label}-${suffix}@test.example`;
    const mk = await call('POST', '/auth/register-user', { token: admin.token, body: { email, password: 'Staff-passw0rd', role, firstName: label, lastName: 'User' } });
    assert.equal(mk.status, 201, JSON.stringify(mk.body));
    const login = await call('POST', '/login', { body: { username: email, password: 'Staff-passw0rd' } });
    assert.equal(login.status, 200);
    return { token: login.body.token, id: login.body.user.id ?? login.body.user._id, role };
}

const fx = {};

before(async () => {
    server = createApp().listen(0);
    base = `http://127.0.0.1:${server.address().port}`;

    const t = await newTenant('rrfix');
    fx.tenant = t;
    fx.rn = await addUser(t, 'rnRr', 'nurse');
    fx.him = await addUser(t, 'himRr', 'him');
    fx.lab = await addUser(t, 'labRr', 'lab_tech');
    fx.billing = await addUser(t, 'billRr', 'billing');

    fx.patient = (await call('POST', '/Patient/createPatient', { token: t.token, body: { firstName: 'Records', lastName: 'Flow', dOB: '1980-01-01', sex: 'M' } })).body.data;
});

after(async () => {
    for (const id of tenantIds) await pool.query('DELETE FROM tenants WHERE id = $1', [id]);
    await new Promise((r) => server.close(r));
    await pool.end();
});

test('recordRequests: a nurse creates a request; a lab tech cannot (403); tenant isolation on create', async () => {
    const forbidden = await call('POST', '/api/record-requests', { token: fx.lab.token, body: { patientId: fx.patient.id, requestType: 'outside_records' } });
    assert.equal(forbidden.status, 403);

    const r = await call('POST', '/api/record-requests', { token: fx.rn.token, body: { patientId: fx.patient.id, requestType: 'outside_records', notes: 'From Springfield General' } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.data.status, 'open');
    assert.equal(r.body.data.requestedBy, fx.rn.id);
    fx.request = r.body.data;

    const t2 = await newTenant('rrfix2');
    const him2 = await addUser(t2, 'himRr2', 'him');
    assert.equal((await call('GET', '/api/record-requests', { token: him2.token })).body.data.length, 0);
});

test('recordRequests: HIM sees the whole queue; the nurse sees only their own request; billing cannot reach it (403)', async () => {
    const himList = await call('GET', '/api/record-requests', { token: fx.him.token });
    assert.equal(himList.status, 200);
    assert.ok(himList.body.data.some((x) => x.id === fx.request.id));

    const nurseList = await call('GET', '/api/record-requests', { token: fx.rn.token });
    assert.equal(nurseList.status, 200);
    assert.ok(nurseList.body.data.every((x) => x.requestedBy === fx.rn.id));

    assert.equal((await call('GET', '/api/record-requests', { token: fx.billing.token })).status, 403);
});

test('recordRequests: HIM assigns to self, then fulfils with a document; the requester is notified and sees the document on the chart', async () => {
    const assign = await call('POST', `/api/record-requests/${fx.request.id}/assign`, { token: fx.him.token });
    assert.equal(assign.status, 200, JSON.stringify(assign.body));
    assert.equal(assign.body.data.status, 'in_progress');
    assert.equal(assign.body.data.assignedTo, fx.him.id);

    const forbidden = await call('POST', `/api/record-requests/${fx.request.id}/fulfil`, { token: fx.rn.token, body: { name: 'outside-records.pdf', mimeType: 'application/pdf', contentBase64: PDF_B64 } });
    assert.equal(forbidden.status, 403);

    const fulfil = await call('POST', `/api/record-requests/${fx.request.id}/fulfil`, { token: fx.him.token, body: { name: 'outside-records.pdf', mimeType: 'application/pdf', contentBase64: PDF_B64 } });
    assert.equal(fulfil.status, 200, JSON.stringify(fulfil.body));
    assert.equal(fulfil.body.data.status, 'fulfilled');
    assert.ok(fulfil.body.data.fulfilledDocumentId);

    const again = await call('POST', `/api/record-requests/${fx.request.id}/fulfil`, { token: fx.him.token, body: { name: 'x.pdf', mimeType: 'application/pdf', contentBase64: PDF_B64 } });
    assert.equal(again.status, 409, 'already fulfilled');

    const notes = await pool.query(`SELECT * FROM notifications WHERE user_id = $1 AND type = 'records' AND action = 'request_fulfilled'`, [fx.rn.id]);
    assert.equal(notes.rowCount, 1);

    const docs = await call('GET', `/Patient/getAllDocument/${fx.patient.id}`, { token: fx.rn.token });
    assert.equal(docs.status, 200);
    assert.ok(docs.body.data.some((d) => d.id === fulfil.body.data.fulfilledDocumentId));
});

test('recordRequests: reject requires a reason and notifies the requester', async () => {
    const r2 = await call('POST', '/api/record-requests', { token: fx.rn.token, body: { patientId: fx.patient.id, requestType: 'prior_imaging' } });
    const badReason = await call('POST', `/api/record-requests/${r2.body.data.id}/reject`, { token: fx.him.token, body: {} });
    assert.equal(badReason.status, 400);

    const reject = await call('POST', `/api/record-requests/${r2.body.data.id}/reject`, { token: fx.him.token, body: { reason: 'not_available' } });
    assert.equal(reject.status, 200, JSON.stringify(reject.body));
    assert.equal(reject.body.data.status, 'rejected');
    assert.ok(reject.body.data.rejectionReason);

    const notes = await pool.query(`SELECT * FROM notifications WHERE user_id = $1 AND type = 'records' AND action = 'request_rejected'`, [fx.rn.id]);
    assert.equal(notes.rowCount, 1);

    const again = await call('POST', `/api/record-requests/${r2.body.data.id}/reject`, { token: fx.him.token, body: { reason: 'other' } });
    assert.equal(again.status, 409, 'already rejected');
});

test('recordRequests: the HIM worklist "requests" tile and tab are real', async () => {
    const r3 = await call('POST', '/api/record-requests', { token: fx.rn.token, body: { patientId: fx.patient.id, requestType: 'referral_letter' } });
    assert.equal(r3.status, 201);

    const worklist = await call('GET', '/api/worklists/him?tab=requests', { token: fx.him.token });
    assert.equal(worklist.status, 200, JSON.stringify(worklist.body));
    assert.equal(worklist.body.data.tiles.find((t) => t.key === 'requests').value, 1, 'one open request (the fulfilled/rejected ones are excluded)');
    assert.ok(worklist.body.data.rows.some((x) => x.id === r3.body.data.id));
});
