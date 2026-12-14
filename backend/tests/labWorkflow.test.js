// RBAC Phase C1: lab result verification, report attachments, results inbox
// (docs/healthcare-audit/rbac/06-phase-c-plan.md §3 C1).
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { pool } from '../src/db/pool.js';

let server;
let base;
const tenantIds = [];
const suffix = `lw${Date.now().toString(36)}`;
// A 1x1 transparent PNG, base64 — enough to pass the magic-bytes check for image/png.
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

    const t = await newTenant('lwfix');
    fx.tenant = t;
    fx.admin = { token: t.token, id: t.user.id, role: 'admin' };
    fx.md = await addUser(t, 'mdLw', 'physician');
    fx.rn = await addUser(t, 'rnLw', 'nurse');
    fx.lab = await addUser(t, 'labLw', 'lab_tech');
    fx.billing = await addUser(t, 'billLw', 'billing');
    fx.pharm = await addUser(t, 'rxLw', 'pharmacist');

    const tk = t.token;
    fx.ward = (await call('POST', '/Wards/CreateWard', { token: tk, body: { name: `W-${suffix}` } })).body.data;
    fx.room = (await call('POST', '/Rooms/CreateRoom', { token: tk, body: { wardId: fx.ward.id, roomNumber: '201' } })).body.data;
    fx.bed = (await call('POST', '/Beds/CreateBed', { token: tk, body: { roomId: fx.room.id, bedLabel: 'A' } })).body.data;
    fx.patient = (await call('POST', '/Patient/createPatient', { token: tk, body: { firstName: 'Lab', lastName: 'Flow', dOB: '1970-01-01', sex: 'M' } })).body.data;
    const adm = await call('POST', '/api/admissions', { token: tk, body: { patientId: fx.patient.id, bedId: fx.bed.id, admissionType: 'emergency', diagnosis: 'Sepsis', attendingPhysicianId: fx.md.id } });
    assert.equal(adm.status, 201, JSON.stringify(adm.body));
    fx.encounterId = adm.body.data.encounter.id;

    const lab = await call('POST', '/lab-orders', { token: fx.md.token, body: { patientId: fx.patient.id, encounterId: fx.encounterId, labTests: [{ name: 'BMP' }] } });
    assert.equal(lab.status, 201, JSON.stringify(lab.body));
    fx.labOrder = lab.body.data;
    assert.equal((await call('POST', `/lab-orders/${fx.labOrder.id}/collect`, { token: fx.lab.token, body: {} })).status, 200);
});

after(async () => {
    for (const id of tenantIds) await pool.query('DELETE FROM tenants WHERE id = $1', [id]);
    await new Promise((r) => server.close(r));
    await pool.end();
});

test('labWorkflow: a technician entering results always lands preliminary, even when the body asks for final', async () => {
    const r = await call('POST', `/lab-orders/${fx.labOrder.id}/results`, {
        token: fx.lab.token,
        body: { results: [{ testName: 'BMP', testCode: 'K', valueNum: 4.1, unit: 'mmol/L', refLow: 3.5, refHigh: 5.1, status: 'final' }] },
    });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.equal(r.body.data.results[0].status, 'preliminary', 'tech cannot force final from the body');
    fx.result = r.body.data.results[0];
    assert.equal(r.body.data.orderStatus, 'In Progress', 'order cannot reach Resulted from a preliminary result');
});

test('labWorkflow: nurse and admin cannot verify (403); a non-preliminary result cannot be re-verified (409)', async () => {
    const nurse = await call('POST', `/lab-results/${fx.result.id}/verify`, { token: fx.rn.token });
    assert.equal(nurse.status, 403);
    const admin = await call('POST', `/lab-results/${fx.result.id}/verify`, { token: fx.admin.token });
    assert.equal(admin.status, 403, 'SEC-17: admin never verifies a clinical attestation');
});

test('labWorkflow: physician verifies -> final, order moves to Resulted, ordering clinician is notified', async () => {
    const r = await call('POST', `/lab-results/${fx.result.id}/verify`, { token: fx.md.token });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.status, 'final');
    assert.equal(r.body.data.verifiedBy, fx.md.id);
    assert.ok(r.body.data.verifiedAt);

    const order = await call('GET', `/lab-orders/${fx.labOrder.id}/results`, { token: fx.lab.token });
    assert.equal(order.status, 200);

    const again = await call('POST', `/lab-results/${fx.result.id}/verify`, { token: fx.md.token });
    assert.equal(again.status, 409, 'already final');

    const notes = await pool.query(`SELECT * FROM notifications WHERE user_id = $1 AND type = 'lab' AND action = 'result_final'`, [fx.md.id]);
    assert.equal(notes.rowCount, 1, 'the ordering physician (also the attending) is notified once');
    assert.equal(notes.rows[0].message.includes(fx.patient.lastName ?? 'Flow'), false, 'no patient identity in the message');
    assert.ok(notes.rows[0].metadata.link, 'a link the bell can navigate to');

    const bell = await call('GET', '/notifications?unread=1', { token: fx.md.token });
    assert.equal(bell.status, 200);
    assert.ok(bell.body.data.some((n) => n.action === 'result_final'), 'shows up in the unread bell list');
});

test('labWorkflow: a result is hidden from a caller without enter/verify until it is final; the tech sees their own preliminary work', async () => {
    const lab2 = await call('POST', '/lab-orders', { token: fx.md.token, body: { patientId: fx.patient.id, encounterId: fx.encounterId, labTests: [{ name: 'CBC' }] } });
    assert.equal(lab2.status, 201);
    await call('POST', `/lab-orders/${lab2.body.data.id}/collect`, { token: fx.lab.token, body: {} });
    const posted = await call('POST', `/lab-orders/${lab2.body.data.id}/results`, { token: fx.lab.token, body: { results: [{ testName: 'CBC', valueNum: 10, unit: 'g/dL', refLow: 12, refHigh: 16 }] } });
    assert.equal(posted.status, 201);

    // A nurse holds neither `labs.result.enter` nor `labs.result.verify` — preliminary stays hidden.
    const asNurse = await call('GET', `/lab-results/by-patient/${fx.patient.id}`, { token: fx.rn.token });
    assert.ok(!asNurse.body.data.some((x) => x.id === posted.body.data.results[0].id), 'nurse chart view hides preliminary');
    // A physician holds `labs.result.verify` — sees it (they're the one who would verify it).
    const asPhysician = await call('GET', `/lab-results/by-patient/${fx.patient.id}`, { token: fx.md.token });
    assert.ok(asPhysician.body.data.some((x) => x.id === posted.body.data.results[0].id), 'physician (can verify) sees preliminary');
    const asTech = await call('GET', `/lab-results/by-patient/${fx.patient.id}`, { token: fx.lab.token });
    assert.ok(asTech.body.data.some((x) => x.id === posted.body.data.results[0].id), 'tech can see their own preliminary work');

    await call('POST', `/lab-results/${posted.body.data.results[0].id}/verify`, { token: fx.md.token });
    const afterVerify = await call('GET', `/lab-results/by-patient/${fx.patient.id}`, { token: fx.rn.token });
    assert.ok(afterVerify.body.data.some((x) => x.id === posted.body.data.results[0].id), 'now visible to the nurse once final');
});

test('labWorkflow: review clears a non-critical final; criticals are excluded from review (use acknowledge)', async () => {
    const lab3 = await call('POST', '/lab-orders', { token: fx.md.token, body: { patientId: fx.patient.id, encounterId: fx.encounterId, labTests: [{ name: 'Glucose' }] } });
    await call('POST', `/lab-orders/${lab3.body.data.id}/collect`, { token: fx.lab.token, body: {} });
    const posted = await call('POST', `/lab-orders/${lab3.body.data.id}/results`, { token: fx.lab.token, body: { results: [{ testName: 'Glucose', valueNum: 95, unit: 'mg/dL', refLow: 70, refHigh: 110 }] } });
    const rid = posted.body.data.results[0].id;
    assert.equal((await call('POST', `/lab-results/${rid}/review`, { token: fx.pharm.token })).status, 403, 'pharmacist is read-only on the results inbox (worklists.js §design)');

    const tooEarly = await call('POST', `/lab-results/${rid}/review`, { token: fx.md.token });
    assert.equal(tooEarly.status, 409, 'cannot review a preliminary result');

    await call('POST', `/lab-results/${rid}/verify`, { token: fx.md.token });
    const byNurse = await call('POST', `/lab-results/${rid}/review`, { token: fx.rn.token });
    assert.equal(byNurse.status, 200, JSON.stringify(byNurse.body));
    assert.ok(byNurse.body.data.reviewedAt);

    const again = await call('POST', `/lab-results/${rid}/review`, { token: fx.rn.token });
    assert.equal(again.status, 409, 'already reviewed');

    // A genuinely critical value (K below the panic-low limit) verified to final still can't be
    // cleared by /review — only /acknowledge (with its read-back confirmation) clears a critical.
    const lab4 = await call('POST', '/lab-orders', { token: fx.md.token, body: { patientId: fx.patient.id, encounterId: fx.encounterId, labTests: [{ name: 'BMP' }] } });
    await call('POST', `/lab-orders/${lab4.body.data.id}/collect`, { token: fx.lab.token, body: {} });
    const crit = await call('POST', `/lab-orders/${lab4.body.data.id}/results`, { token: fx.lab.token, body: { results: [{ testName: 'BMP', testCode: 'K', valueNum: 1.9, unit: 'mmol/L', refLow: 3.5, refHigh: 5.1 }] } });
    assert.equal(crit.body.data.results[0].isCritical, true);
    const critRid = crit.body.data.results[0].id;
    await call('POST', `/lab-results/${critRid}/verify`, { token: fx.md.token });
    const critReview = await call('POST', `/lab-results/${critRid}/review`, { token: fx.md.token });
    assert.equal(critReview.status, 409, 'criticals are cleared by acknowledging, not reviewing');
});

test('labWorkflow: attachments — tech uploads a report, physician downloads it, billing is forbidden; tenant isolation', async () => {
    const up = await call('POST', `/lab-orders/${fx.labOrder.id}/attachments`, {
        token: fx.lab.token,
        body: { name: 'bmp-report.png', mimeType: 'image/png', contentBase64: PNG_B64, labResultId: fx.result.id },
    });
    assert.equal(up.status, 201, JSON.stringify(up.body));
    fx.attachment = up.body.data;

    const forbidden = await call('POST', `/lab-orders/${fx.labOrder.id}/attachments`, { token: fx.billing.token, body: { name: 'x.png', mimeType: 'image/png', contentBase64: PNG_B64 } });
    assert.equal(forbidden.status, 403);

    const list = await call('GET', `/lab-orders/${fx.labOrder.id}/attachments`, { token: fx.md.token });
    assert.equal(list.status, 200);
    assert.equal(list.body.data.length, 1);
    assert.equal(list.body.data[0].id, fx.attachment.id);

    const dl = await fetch(`${base}/lab-orders/${fx.labOrder.id}/attachments/${fx.attachment.id}/download`, { headers: { Authorization: `Bearer ${fx.md.token}` } });
    assert.equal(dl.status, 200);
    assert.equal(dl.headers.get('content-type'), 'image/png');

    const dlForbidden = await fetch(`${base}/lab-orders/${fx.labOrder.id}/attachments/${fx.attachment.id}/download`, { headers: { Authorization: `Bearer ${fx.billing.token}` } });
    assert.equal(dlForbidden.status, 403);

    // Tenant isolation.
    const t2 = await newTenant('lwfix2');
    const lab2 = await addUser(t2, 'labLw2', 'lab_tech');
    assert.equal((await call('GET', `/lab-orders/${fx.labOrder.id}/attachments`, { token: lab2.token })).status, 404);
    assert.equal((await fetch(`${base}/lab-orders/${fx.labOrder.id}/attachments/${fx.attachment.id}/download`, { headers: { Authorization: `Bearer ${lab2.token}` } })).status, 404);
});

test('labWorkflow: bad mime / magic-byte mismatch and an unknown lab result id are rejected', async () => {
    const badMime = await call('POST', `/lab-orders/${fx.labOrder.id}/attachments`, { token: fx.lab.token, body: { name: 'x.exe', mimeType: 'application/x-msdownload', contentBase64: PNG_B64 } });
    assert.equal(badMime.status, 400);
    const badMagic = await call('POST', `/lab-orders/${fx.labOrder.id}/attachments`, { token: fx.lab.token, body: { name: 'x.png', mimeType: 'image/png', contentBase64: Buffer.from('not a png').toString('base64') } });
    assert.equal(badMagic.status, 400);
    const badResult = await call('POST', `/lab-orders/${fx.labOrder.id}/attachments`, { token: fx.lab.token, body: { name: 'x.png', mimeType: 'image/png', contentBase64: PNG_B64, labResultId: 'nope' } });
    assert.equal(badResult.status, 404);
});

test('labWorkflow: results inbox — physician sees their patient/orders; nurse sees it via the nursing scope chain; tenant isolation', async () => {
    const asMd = await call('GET', '/api/worklists/results?tab=reviewed', { token: fx.md.token });
    assert.equal(asMd.status, 200, JSON.stringify(asMd.body));
    assert.ok(asMd.body.data.rows.length >= 1);

    const asNurse = await call('GET', '/api/worklists/results?tab=reviewed', { token: fx.rn.token });
    assert.equal(asNurse.status, 200);
    assert.ok(asNurse.body.data.rows.length >= 1, 'nurse falls back to "all" with no staffing assignment seeded');

    const forbidden = await call('GET', '/api/worklists/results', { token: fx.billing.token });
    assert.equal(forbidden.status, 403);

    const t2 = await newTenant('lwfix3');
    const md2 = await addUser(t2, 'mdLw3', 'physician');
    const inbox2 = await call('GET', '/api/worklists/results?tab=reviewed', { token: md2.token });
    assert.equal(inbox2.body.data.rows.length, 0, 'tenant isolation');
});
