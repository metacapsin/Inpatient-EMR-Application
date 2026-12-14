// RBAC Phase C2: imaging report upload + radiologist finalize
// (docs/healthcare-audit/rbac/06-phase-c-plan.md §3 C2).
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { pool } from '../src/db/pool.js';

let server;
let base;
const tenantIds = [];
const suffix = `iw${Date.now().toString(36)}`;
const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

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

    const t = await newTenant('iwfix');
    fx.tenant = t;
    fx.md = await addUser(t, 'mdIw', 'physician');
    fx.rn = await addUser(t, 'rnIw', 'nurse');
    fx.rad = await addUser(t, 'radIw', 'radiology_tech');
    fx.billing = await addUser(t, 'billIw', 'billing');

    const tk = t.token;
    fx.ward = (await call('POST', '/Wards/CreateWard', { token: tk, body: { name: `W-${suffix}` } })).body.data;
    fx.room = (await call('POST', '/Rooms/CreateRoom', { token: tk, body: { wardId: fx.ward.id, roomNumber: '301' } })).body.data;
    fx.bed = (await call('POST', '/Beds/CreateBed', { token: tk, body: { roomId: fx.room.id, bedLabel: 'A' } })).body.data;
    fx.patient = (await call('POST', '/Patient/createPatient', { token: tk, body: { firstName: 'Imaging', lastName: 'Flow', dOB: '1965-05-05', sex: 'F' } })).body.data;
    const adm = await call('POST', '/api/admissions', { token: tk, body: { patientId: fx.patient.id, bedId: fx.bed.id, admissionType: 'emergency', diagnosis: 'Fall', attendingPhysicianId: fx.md.id } });
    assert.equal(adm.status, 201, JSON.stringify(adm.body));
    fx.encounterId = adm.body.data.encounter.id;

    const rad = await call('POST', '/api/Radiology/order', { token: fx.md.token, body: { patientId: fx.patient.id, encounterId: fx.encounterId, modality: 'CT', bodyRegion: 'Head', clinicalIndication: 'Fall', priority: 'Urgent' } });
    assert.equal(rad.status, 201, JSON.stringify(rad.body));
    fx.radOrder = rad.body.data;
});

after(async () => {
    for (const id of tenantIds) await pool.query('DELETE FROM tenants WHERE id = $1', [id]);
    await new Promise((r) => server.close(r));
    await pool.end();
});

test('imagingWorkflow: a nurse cannot upload a report (403); a tech can', async () => {
    const forbidden = await call('PUT', `/api/Radiology/order/${fx.radOrder.id}/report`, { token: fx.rn.token, body: { name: 'ct.png', mimeType: 'image/png', contentBase64: PNG_B64 } });
    assert.equal(forbidden.status, 403);

    const r = await call('PUT', `/api/Radiology/order/${fx.radOrder.id}/report`, { token: fx.rad.token, body: { name: 'ct-head.png', mimeType: 'image/png', contentBase64: PNG_B64 } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok(r.body.data.reportDocumentId);
    assert.equal(r.body.data.status, 'Preliminary');
    fx.order = r.body.data;
});

test('imagingWorkflow: the imaging worklist now lists the study under "awaiting read"', async () => {
    const r = await call('GET', '/api/worklists/imaging?status=awaiting_read', { token: fx.rad.token });
    assert.equal(r.status, 200);
    assert.ok(r.body.data.rows.some((x) => x.id === fx.radOrder.id));
});

test('imagingWorkflow: a tech cannot finalize (403); a physician can, and is notified is the ordering clinician', async () => {
    const forbidden = await call('PUT', `/api/Radiology/order/${fx.radOrder.id}/finalize`, { token: fx.rad.token });
    assert.equal(forbidden.status, 403);

    const r = await call('PUT', `/api/Radiology/order/${fx.radOrder.id}/finalize`, { token: fx.md.token });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.status, 'Final');
    assert.equal(r.body.data.finalizedBy, fx.md.id);
    assert.ok(r.body.data.finalizedAt);

    const again = await call('PUT', `/api/Radiology/order/${fx.radOrder.id}/finalize`, { token: fx.md.token });
    assert.equal(again.status, 409, 'already final');

    const notes = await pool.query(`SELECT * FROM notifications WHERE user_id = $1 AND type = 'radiology' AND action = 'result_final'`, [fx.md.id]);
    assert.equal(notes.rowCount, 1);
});

test('imagingWorkflow: finalize without a report attached is refused', async () => {
    const rad2 = await call('POST', '/api/Radiology/order', { token: fx.md.token, body: { patientId: fx.patient.id, encounterId: fx.encounterId, modality: 'XR', bodyRegion: 'Chest', clinicalIndication: 'Cough', priority: 'Routine' } });
    const finalize = await call('PUT', `/api/Radiology/order/${rad2.body.data.id}/finalize`, { token: fx.md.token });
    assert.equal(finalize.status, 409);
});

test('imagingWorkflow: report download is gated by imaging.result.view, not documents.view; tenant isolation', async () => {
    const dl = await fetch(`${base}/api/Radiology/order/${fx.radOrder.id}/report/download`, { headers: { Authorization: `Bearer ${fx.rad.token}` } });
    assert.equal(dl.status, 200);
    assert.equal(dl.headers.get('content-type'), 'image/png');

    const forbidden = await fetch(`${base}/api/Radiology/order/${fx.radOrder.id}/report/download`, { headers: { Authorization: `Bearer ${fx.billing.token}` } });
    assert.equal(forbidden.status, 403);

    const t2 = await newTenant('iwfix2');
    const rad2 = await addUser(t2, 'radIw2', 'radiology_tech');
    assert.equal((await fetch(`${base}/api/Radiology/order/${fx.radOrder.id}/report/download`, { headers: { Authorization: `Bearer ${rad2.token}` } })).status, 404);
    assert.equal((await call('PUT', `/api/Radiology/order/${fx.radOrder.id}/report`, { token: rad2.token, body: { name: 'x.png', mimeType: 'image/png', contentBase64: PNG_B64 } })).status, 404);
});

test('imagingWorkflow: results inbox "final" tab includes the finalized study for the ordering physician; tenant isolation', async () => {
    const inbox = await call('GET', '/api/worklists/results?tab=final', { token: fx.md.token });
    assert.equal(inbox.status, 200, JSON.stringify(inbox.body));
    const row = inbox.body.data.rows.find((x) => x.radiologyOrderId === fx.radOrder.id);
    assert.ok(row, 'finalized imaging study appears in the final tab');
    assert.equal(row.type, 'imaging');
    assert.equal(row.testName, 'CT Head');
    assert.ok(row.reportDownloadUrl);

    const t2 = await newTenant('iwfix3');
    const md2 = await addUser(t2, 'mdIw3', 'physician');
    const inbox2 = await call('GET', '/api/worklists/results?tab=final', { token: md2.token });
    assert.ok(!inbox2.body.data.rows.some((x) => x.radiologyOrderId === fx.radOrder.id), 'tenant isolation');
});
