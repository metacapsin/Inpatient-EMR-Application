// RBAC Phase C4: pharmacy order verification/rejection (docs/healthcare-audit/rbac/06-phase-c-plan.md §3 C4).
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { pool } from '../src/db/pool.js';

let server;
let base;
const tenantIds = [];
const suffix = `pv${Date.now().toString(36)}`;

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

    const t = await newTenant('pvfix');
    fx.tenant = t;
    fx.md = await addUser(t, 'mdPv', 'physician');
    fx.rn = await addUser(t, 'rnPv', 'nurse');
    fx.pharm = await addUser(t, 'rxPv', 'pharmacist');
    fx.admin = { token: t.token, id: t.user.id, role: 'admin' };

    const bed = (await call('POST', '/Wards/CreateWard', { token: t.token, body: { name: `W-${suffix}` } })).body.data;
    const room = (await call('POST', '/Rooms/CreateRoom', { token: t.token, body: { wardId: bed.id, roomNumber: '401' } })).body.data;
    const b = (await call('POST', '/Beds/CreateBed', { token: t.token, body: { roomId: room.id, bedLabel: 'A' } })).body.data;
    fx.patient = (await call('POST', '/Patient/createPatient', { token: t.token, body: { firstName: 'Pharm', lastName: 'Flow', dOB: '1975-01-01', sex: 'F' } })).body.data;
    const adm = await call('POST', '/api/admissions', { token: t.token, body: { patientId: fx.patient.id, bedId: b.id, admissionType: 'emergency', diagnosis: 'CHF', attendingPhysicianId: fx.md.id } });
    fx.encounterId = adm.body.data.encounter.id;

    const med = await call('POST', '/api/orders', { token: fx.md.token, body: { orderType: 'medication', patientId: fx.patient.id, encounterId: fx.encounterId, name: 'Furosemide', dose: '40 mg' } });
    assert.equal(med.status, 201, JSON.stringify(med.body));
    fx.order = med.body.data;
});

after(async () => {
    for (const id of tenantIds) await pool.query('DELETE FROM tenants WHERE id = $1', [id]);
    await new Promise((r) => server.close(r));
    await pool.end();
});

test('pharmacyVerification: a nurse cannot verify (403); admin cannot verify (403, SEC-17); pharmacist can', async () => {
    assert.equal((await call('POST', `/api/orders/${fx.order.id}/verify`, { token: fx.rn.token })).status, 403);
    assert.equal((await call('POST', `/api/orders/${fx.order.id}/verify`, { token: fx.admin.token })).status, 403);

    const r = await call('POST', `/api/orders/${fx.order.id}/verify`, { token: fx.pharm.token });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.verificationStatus, 'verified');
    assert.equal(r.body.data.verifiedBy, fx.pharm.id);
    assert.ok(r.body.data.verifiedAt);

    const again = await call('POST', `/api/orders/${fx.order.id}/verify`, { token: fx.pharm.token });
    assert.equal(again.status, 409);
});

test('pharmacyVerification: reject requires a reason from the fixed list and notifies the prescriber; MAR payload carries the status', async () => {
    const med2 = await call('POST', '/api/orders', { token: fx.md.token, body: { orderType: 'medication', patientId: fx.patient.id, encounterId: fx.encounterId, name: 'Potassium Chloride', dose: '40 mEq' } });
    assert.equal(med2.status, 201);
    const orderId = med2.body.data.id;

    const badReason = await call('POST', `/api/orders/${orderId}/reject`, { token: fx.pharm.token, body: { reason: 'not-a-real-reason' } });
    assert.equal(badReason.status, 400);

    const nurseReject = await call('POST', `/api/orders/${orderId}/reject`, { token: fx.rn.token, body: { reason: 'dose' } });
    assert.equal(nurseReject.status, 403);

    const reject = await call('POST', `/api/orders/${orderId}/reject`, { token: fx.pharm.token, body: { reason: 'dose', notes: 'Recheck renal function' } });
    assert.equal(reject.status, 200, JSON.stringify(reject.body));
    assert.equal(reject.body.data.verificationStatus, 'rejected');
    assert.match(reject.body.data.rejectionReason, /dose/);
    assert.equal(reject.body.data.status, 'active', 'order stays active; discontinuing is the prescriber\'s call');

    const notes = await pool.query(`SELECT * FROM notifications WHERE user_id = $1 AND type = 'pharmacy' AND action = 'order_rejected'`, [fx.md.id]);
    assert.equal(notes.rowCount, 1);

    const again = await call('POST', `/api/orders/${orderId}/reject`, { token: fx.pharm.token, body: { reason: 'dose' } });
    assert.equal(again.status, 409, 'already rejected');

    const mar = await call('GET', `/api/encounters/${fx.encounterId}/orders`, { token: fx.rn.token });
    const row = mar.body.data.find((x) => x.id === orderId);
    assert.equal(row.verificationStatus, 'rejected');

    // The MAR's own medication list (not just the CPOE ledger) carries the badge the nurse sees.
    const meds = await call('GET', `/api/patients/${fx.patient.id}/medications`, { token: fx.rn.token });
    assert.equal(meds.status, 200);
    const potassium = meds.body.data.find((m) => m.name === 'Potassium Chloride');
    assert.ok(potassium, 'the rejected medication is still giveable (visible) on the MAR');
    assert.equal(potassium.verificationStatus, 'rejected');
    assert.match(potassium.rejectionReason, /dose/);
    const furosemide = meds.body.data.find((m) => m.name === 'Furosemide');
    assert.equal(furosemide.verificationStatus, 'verified');
});

test('pharmacyVerification: only medication/PRN-STAT orders can be verified/rejected; tenant isolation', async () => {
    const lab = await call('POST', '/api/orders', { token: fx.md.token, body: { orderType: 'lab', patientId: fx.patient.id, encounterId: fx.encounterId, labTests: [{ name: 'CBC' }] } });
    const labOrderId = lab.body.data.id;
    assert.equal((await call('POST', `/api/orders/${labOrderId}/verify`, { token: fx.pharm.token })).status, 400);
    assert.equal((await call('POST', `/api/orders/${labOrderId}/reject`, { token: fx.pharm.token, body: { reason: 'other' } })).status, 400);

    const t2 = await newTenant('pvfix2');
    const pharm2 = await addUser(t2, 'rxPv2', 'pharmacist');
    assert.equal((await call('POST', `/api/orders/${fx.order.id}/verify`, { token: pharm2.token })).status, 404);
});

test('pharmacyVerification: the pharmacy queue "rejected" tab lists it; "to verify" excludes it', async () => {
    const rejectedTab = await call('GET', '/api/worklists/pharmacy?tab=rejected', { token: fx.pharm.token });
    assert.equal(rejectedTab.status, 200, JSON.stringify(rejectedTab.body));
    assert.ok(rejectedTab.body.data.tiles.find((t) => t.key === 'rejected').value >= 1);
    assert.ok(rejectedTab.body.data.rows.length >= 1);

    const verifyTab = await call('GET', '/api/worklists/pharmacy?tab=verify', { token: fx.pharm.token });
    assert.ok(!verifyTab.body.data.rows.some((r) => r.verificationStatus === 'rejected'));
});
