// Results / critical notifications (#SAF-06, 11, 19): critical alerts routed to the ordering
// clinician/attending/assigned nurse instead of a tenant-wide broadcast, with a broadcast fallback;
// read-back required to acknowledge; a correction to a different critical value clears a stale ack;
// imaging criticals create real notifications; escalation job; radiology ledger closure; portal
// release hold on preliminary/unacknowledged-critical lab results.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { pool } from '../src/db/pool.js';
import { sweepUnacknowledgedCriticals } from '../src/jobs/criticalResultEscalation.js';
import { assignmentDateOffset } from '../src/lib/criticalNotify.js';

let server;
let base;
const tenantIds = [];
const suffix = `cr${Date.now().toString(36)}`;

before(async () => {
    server = createApp().listen(0);
    base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
    for (const id of tenantIds) await pool.query('DELETE FROM tenants WHERE id = $1', [id]);
    await new Promise((r) => server.close(r));
    await pool.end();
});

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
    const password = 'Test-passw0rd!';
    const r = await call('POST', '/auth/register', { body: { username: `${label}${suffix}`, email, password, organization: `Org ${label}` } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    tenantIds.push(r.body.user.tenant.id);
    return { ...r.body, email, password };
}

async function addUser(admin, label, role) {
    const email = `${label}-${suffix}@test.example`;
    const mk = await call('POST', '/auth/register-user', { token: admin.token, body: { email, password: 'Staff-passw0rd', role, firstName: label, lastName: 'User' } });
    assert.equal(mk.status, 201, JSON.stringify(mk.body));
    const login = await call('POST', '/login', { body: { username: email, password: 'Staff-passw0rd' } });
    assert.equal(login.status, 200);
    return { token: login.body.token, id: login.body.user.id ?? login.body.user._id };
}

async function admitPatient(tk, label, extra = {}) {
    const ward = (await call('POST', '/Wards/CreateWard', { token: tk, body: { name: `W-${label}` } })).body.data;
    const room = (await call('POST', '/Rooms/CreateRoom', { token: tk, body: { wardId: ward.id, roomNumber: `R-${label}` } })).body.data;
    const bed = (await call('POST', '/Beds/CreateBed', { token: tk, body: { roomId: room.id, bedLabel: `B-${label}` } })).body.data;
    const p = (await call('POST', '/Patient/createPatient', { token: tk, body: { firstName: label, lastName: 'Patient', dOB: '1960-04-05', sex: 'F' } })).body.data;
    const adm = await call('POST', '/api/admissions', { token: tk, body: { patientId: p.id, bedId: bed.id, admissionType: 'emergency', diagnosis: 'Chest pain', ...extra } });
    assert.equal(adm.status, 201, JSON.stringify(adm.body));
    return { patient: p, encounterId: adm.body.data.encounter.id, ward, room, bed };
}

/** Same day/evening/night boundaries as lib/criticalNotify.js. */
function currentShift() {
    const h = new Date().getHours();
    if (h >= 7 && h < 15) return 'day';
    if (h >= 15 && h < 23) return 'evening';
    return 'night';
}

async function seedStaffing({ tenantId, wardId, bedId, nurseId, chargeNurseId }) {
    const a = await pool.query(
        `INSERT INTO staffing_assignments (tenant_id, ward_id, assignment_date, shift, charge_nurse_id) VALUES ($1,$2,CURRENT_DATE - $5::int,$3,$4) RETURNING id`,
        [tenantId, wardId, currentShift(), chargeNurseId ?? null, assignmentDateOffset()],
    );
    if (nurseId) {
        await pool.query(
            `INSERT INTO staffing_nurse_assignments (assignment_id, nurse_id, assigned_bed_ids) VALUES ($1,$2,$3::jsonb)`,
            [a.rows[0].id, nurseId, JSON.stringify([bedId])],
        );
    }
    return a.rows[0].id;
}

// RBAC Phase C hardening: a staffing-assigned nurse whose account was deactivated must not cause the
// critical alert to go to nobody. resolveCriticalNotifyTargets() excludes inactive staffing nurses;
// when that's the only resolvable target, it must return null so the caller broadcasts instead.
test('critical lab result: a deactivated staffing-assigned nurse falls back to the broadcast, not silence', async () => {
    const t = await newTenant('inactivenurse');
    const md = await addUser(t, 'mdinact', 'physician');
    const lt = await addUser(t, 'mdinact-lt', 'lab_tech');
    const otherNurse = await addUser(t, 'otherinact', 'nurse');
    const deactivated = await addUser(t, 'deactinact', 'nurse');
    const { patient, encounterId, ward, bed } = await admitPatient(t.token, 'Inactive');
    const order = await call('POST', '/lab-orders', { token: md.token, body: { patientId: patient.id, encounterId, labTests: [{ name: 'BMP' }] } });
    // No attending on this encounter, and the ordering physician is deactivated right after placing
    // the order — so the only possible target is the staffing-assigned nurse, who is ALSO
    // deactivated. Before the fix this left `targets` non-empty (the inactive nurse) and notify()'s
    // own is_active guard silently dropped the insert, broadcasting to nobody.
    await pool.query('UPDATE users SET is_active = false WHERE id = $1', [md.id]);
    await seedStaffing({ tenantId: t.user.tenant.id, wardId: ward.id, bedId: bed.id, nurseId: deactivated.id });
    await pool.query('UPDATE users SET is_active = false WHERE id = $1', [deactivated.id]);

    await call('POST', `/lab-orders/${order.body.data.id}/collect`, { token: lt.token, body: {} });
    const res = await call('POST', `/lab-orders/${order.body.data.id}/results`, {
        token: lt.token,
        body: { results: [{ testName: 'BMP', testCode: 'K', valueNum: 2.4, unit: 'mmol/L', refLow: 3.5, refHigh: 5.1 }] },
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));

    const otherNurseNotes = await pool.query(`SELECT * FROM notifications WHERE user_id = $1 AND action = 'critical_result'`, [otherNurse.id]);
    assert.equal(otherNurseNotes.rowCount, 1, 'broadcast fallback reaches the other active nurse in the tenant');
    const deactivatedRows = await pool.query(`SELECT * FROM notifications WHERE user_id = $1 AND action = 'critical_result'`, [deactivated.id]);
    assert.equal(deactivatedRows.rowCount, 0, 'the deactivated nurse never gets a critical-result row (is_active guard still applies)');
});

// -------------------------------------------------------------------------------------------- 06
test('critical lab result: routed to the ordering physician and the assigned nurse, not a tenant-wide broadcast', async () => {
    const t = await newTenant('route');
    const md = await addUser(t, 'mdroute', 'physician');
    const lt = await addUser(t, 'mdroute-lt', 'lab_tech'); // Phase A: only lab_tech collects/enters results
    const bystander = await addUser(t, 'bystanderroute', 'physician');
    const nurse = await addUser(t, 'nurseroute', 'nurse');
    const { patient, encounterId, ward, bed } = await admitPatient(t.token, 'Route');
    await seedStaffing({ tenantId: t.user.tenant.id, wardId: ward.id, bedId: bed.id, nurseId: nurse.id });

    const order = await call('POST', '/api/orders', {
        token: md.token,
        body: { orderType: 'lab', patientId: patient.id, encounterId, labTests: [{ name: 'BMP' }], priority: 'STAT' },
    });
    const orderId = order.body.data.refId;
    await call('POST', `/lab-orders/${orderId}/collect`, { token: lt.token, body: {} });
    const res = await call('POST', `/lab-orders/${orderId}/results`, {
        token: lt.token,
        body: { results: [{ testName: 'BMP', testCode: 'K', valueNum: 2.4, unit: 'mmol/L', refLow: 3.5, refHigh: 5.1 }] },
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));

    const mdNotes = (await call('GET', '/notifications', { token: md.token })).body.data;
    assert.ok(mdNotes.some((n) => n.action === 'critical_result'), 'the ordering physician must be notified');
    const nurseNotes = (await call('GET', '/notifications', { token: nurse.token })).body.data;
    assert.ok(nurseNotes.some((n) => n.action === 'critical_result'), "the patient's assigned nurse must be notified");
    const bystanderNotes = (await call('GET', '/notifications', { token: bystander.token })).body.data;
    assert.ok(!bystanderNotes.some((n) => n.action === 'critical_result'), 'an uninvolved physician must NOT be notified');
});

test('critical lab result: falls back to a broadcast when no specific target can be resolved', async () => {
    const t = await newTenant('fallback');
    const md = await addUser(t, 'mdfallback', 'physician');
    const lt = await addUser(t, 'mdfallback-lt', 'lab_tech'); // Phase A: only lab_tech collects/enters results
    const otherNurse = await addUser(t, 'nursefallback', 'nurse');
    // No admission/encounter/staffing at all for this patient — nothing to route to specifically.
    const patient = (await call('POST', '/Patient/createPatient', { token: t.token, body: { firstName: 'Fallback', lastName: 'Patient', dOB: '1970-01-01', sex: 'M' } })).body.data;
    const order = await call('POST', '/lab-orders', { token: md.token, body: { patientId: patient.id, labTests: [{ name: 'BMP' }] } });
    const orderId = order.body.data.id;
    await call('POST', `/lab-orders/${orderId}/collect`, { token: lt.token, body: {} });
    // Deactivate the ordering physician so even that target fails to resolve.
    await call('PUT', `/auth/users/${md.id}`, { token: t.token, body: { isActive: false } });

    const res = await call('POST', `/lab-orders/${orderId}/results`, {
        token: lt.token,
        body: { results: [{ testName: 'BMP', testCode: 'K', valueNum: 2.4, unit: 'mmol/L', refLow: 3.5, refHigh: 5.1 }] },
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));

    const notes = (await call('GET', '/notifications', { token: otherNurse.token })).body.data;
    assert.ok(notes.some((n) => n.action === 'critical_result'), 'with nothing resolvable, it must fall back to broadcasting rather than notifying no one');
});

test('acknowledge: requires a matching read-back value', async () => {
    const t = await newTenant('readback');
    const md = await addUser(t, 'mdreadback', 'physician');
    const lt = await addUser(t, 'mdreadback-lt', 'lab_tech'); // Phase A: only lab_tech collects/enters results
    const { patient, encounterId } = await admitPatient(t.token, 'Readback');
    const order = await call('POST', '/api/orders', { token: md.token, body: { orderType: 'lab', patientId: patient.id, encounterId, labTests: [{ name: 'BMP' }], priority: 'STAT' } });
    const orderId = order.body.data.refId;
    await call('POST', `/lab-orders/${orderId}/collect`, { token: lt.token, body: {} });
    const res = await call('POST', `/lab-orders/${orderId}/results`, { token: lt.token, body: { results: [{ testName: 'BMP', testCode: 'K', valueNum: 2.4, unit: 'mmol/L', refLow: 3.5, refHigh: 5.1 }] } });
    const rid = res.body.data.results[0].id;

    assert.equal((await call('POST', `/lab-results/${rid}/acknowledge`, { token: md.token, body: {} })).status, 400, 'empty read-back must be rejected');
    assert.equal((await call('POST', `/lab-results/${rid}/acknowledge`, { token: md.token, body: { readBackValue: '9.9' } })).status, 400, 'mismatched read-back must be rejected');
    const ok1 = await call('POST', `/lab-results/${rid}/acknowledge`, { token: md.token, body: { readBackValue: '2.4' } });
    assert.equal(ok1.status, 200, JSON.stringify(ok1.body));
    assert.equal(ok1.body.data.readBackValue, '2.4');
});

test('correction: a critical value corrected to a different critical value clears the stale acknowledgement and re-notifies', async () => {
    const t = await newTenant('staleack');
    const md = await addUser(t, 'mdstaleack', 'physician');
    const lt = await addUser(t, 'mdstaleack-lt', 'lab_tech'); // Phase A: only lab_tech collects/enters results
    const { patient, encounterId } = await admitPatient(t.token, 'StaleAck');
    const order = await call('POST', '/api/orders', { token: md.token, body: { orderType: 'lab', patientId: patient.id, encounterId, labTests: [{ name: 'BMP' }], priority: 'STAT' } });
    const orderId = order.body.data.refId;
    await call('POST', `/lab-orders/${orderId}/collect`, { token: lt.token, body: {} });
    const res = await call('POST', `/lab-orders/${orderId}/results`, { token: lt.token, body: { results: [{ testName: 'BMP', testCode: 'K', valueNum: 6.0, unit: 'mmol/L', refLow: 3.5, refHigh: 5.1 }] } });
    const rid = res.body.data.results[0].id;
    const ack = await call('POST', `/lab-results/${rid}/acknowledge`, { token: md.token, body: { readBackValue: '6' } });
    assert.equal(ack.status, 200, JSON.stringify(ack.body));
    assert.ok(ack.body.data.acknowledgedAt);

    // Correct to a different, still-critical value — the old ack must not silently carry over.
    const corrected = await call('PUT', `/lab-orders/${orderId}/results/${rid}`, { token: lt.token, body: { valueNum: 7.5 } });
    assert.equal(corrected.status, 200, JSON.stringify(corrected.body));
    assert.equal(corrected.body.data.isCritical, true);
    assert.equal(corrected.body.data.acknowledgedAt, null, 'a corrected critical value must require a fresh acknowledgement');

    const worklist = (await call('GET', '/lab-results/critical', { token: md.token })).body.data;
    assert.ok(worklist.some((r) => r.id === rid), 'the corrected result must reappear on the unacknowledged critical worklist');
});

// -------------------------------------------------------------------------------------------- 06 (imaging)
test('imaging critical: flagging a critical value creates a real notification, not just a text record', async () => {
    const t = await newTenant('imgCrit');
    const md = await addUser(t, 'mdimgcrit', 'physician');
    const { patient, encounterId } = await admitPatient(t.token, 'ImgCrit');
    const rad = await call('POST', '/api/Radiology/order', {
        token: md.token,
        body: { patientId: patient.id, encounterId, modality: 'CT', bodyRegion: 'Head', clinicalIndication: 'Trauma' },
    });
    assert.equal(rad.status, 201, JSON.stringify(rad.body));
    const flag = await call('PUT', `/api/Radiology/order/${rad.body.data.id}/critical`, {
        token: md.token,
        body: { criticalValue: true, criticalValueNotifiedTo: 'Called Dr. Route directly' },
    });
    assert.equal(flag.status, 200, JSON.stringify(flag.body));

    const notes = (await call('GET', '/notifications', { token: md.token })).body.data;
    assert.ok(notes.some((n) => n.type === 'radiology' && n.action === 'critical_result'), 'flagging an imaging critical must create a real in-app notification');
});

// -------------------------------------------------------------------------------------------- 19
test('radiology: finalizing or cancelling an order closes its CPOE ledger row', async () => {
    const t = await newTenant('radLedger');
    const md = await addUser(t, 'mdradledger', 'physician');
    const { patient, encounterId } = await admitPatient(t.token, 'RadLedger');

    const order1 = await call('POST', '/api/orders', { token: md.token, body: { orderType: 'radiology', patientId: patient.id, encounterId, modality: 'XR', bodyRegion: 'Chest', clinicalIndication: 'Cough' } });
    assert.equal(order1.status, 201, JSON.stringify(order1.body));
    const radId1 = order1.body.data.refId;
    await call('PUT', `/api/Radiology/order/${radId1}/result`, { token: md.token, body: { impression: 'Clear' } });
    const ledger1 = await pool.query(`SELECT status FROM orders WHERE ref_table = 'radiology_orders' AND ref_id = $1`, [radId1]);
    assert.equal(ledger1.rows[0].status, 'completed');

    const order2 = await call('POST', '/api/orders', { token: md.token, body: { orderType: 'radiology', patientId: patient.id, encounterId, modality: 'XR', bodyRegion: 'Hand', clinicalIndication: 'Pain' } });
    const radId2 = order2.body.data.refId;
    await call('PUT', `/api/Radiology/order/${radId2}/cancel`, { token: md.token, body: {} });
    const ledger2 = await pool.query(`SELECT status FROM orders WHERE ref_table = 'radiology_orders' AND ref_id = $1`, [radId2]);
    assert.equal(ledger2.rows[0].status, 'cancelled');
});

// -------------------------------------------------------------------------------------------- escalation
test('escalation: an unacknowledged critical past the window notifies the charge nurse exactly once', async () => {
    const t = await newTenant('escalate');
    const md = await addUser(t, 'mdescalate', 'physician');
    const lt = await addUser(t, 'mdescalate-lt', 'lab_tech'); // Phase A: only lab_tech collects/enters results
    const charge = await addUser(t, 'chargeescalate', 'nurse');
    const { patient, encounterId, ward, bed } = await admitPatient(t.token, 'Escalate');
    await seedStaffing({ tenantId: t.user.tenant.id, wardId: ward.id, bedId: bed.id, chargeNurseId: charge.id });

    const order = await call('POST', '/api/orders', { token: md.token, body: { orderType: 'lab', patientId: patient.id, encounterId, labTests: [{ name: 'BMP' }], priority: 'STAT' } });
    const orderId = order.body.data.refId;
    await call('POST', `/lab-orders/${orderId}/collect`, { token: lt.token, body: {} });
    const res = await call('POST', `/lab-orders/${orderId}/results`, { token: lt.token, body: { results: [{ testName: 'BMP', testCode: 'K', valueNum: 2.4, unit: 'mmol/L', refLow: 3.5, refHigh: 5.1 }] } });
    const rid = res.body.data.results[0].id;
    // Back-date it past the escalation window instead of waiting in real time.
    await pool.query(`UPDATE lab_results SET resulted_at = now() - interval '1 hour' WHERE id = $1`, [rid]);

    const n = await sweepUnacknowledgedCriticals();
    assert.ok(n >= 1, 'at least this result should have been escalated');
    const chargeNotes = (await call('GET', '/notifications', { token: charge.token })).body.data;
    assert.ok(chargeNotes.some((x) => x.action === 'critical_result_escalated'), 'the charge nurse must be notified on escalation');

    const row = await pool.query('SELECT escalated_at FROM lab_results WHERE id = $1', [rid]);
    assert.ok(row.rows[0].escalated_at);
    const n2 = await sweepUnacknowledgedCriticals();
    const chargeNotesAfter = (await call('GET', '/notifications', { token: charge.token })).body.data;
    assert.equal(chargeNotesAfter.filter((x) => x.action === 'critical_result_escalated').length, 1, 'a second sweep must not re-escalate the same result');
    void n2;
});

// RBAC Phase D3: second step — the attending physician at T+60, exactly once; a result acknowledged
// before step 2 is due never reaches the attending; the sweep is idempotent across repeated runs.
test('escalation: two steps — charge nurse at T+30, attending at T+60, each exactly once; acknowledged before T+60 means no attending step', async () => {
    const t = await newTenant('escalate2');
    const md = await addUser(t, 'mdescalate2', 'physician');
    const attending = await addUser(t, 'attescalate2', 'physician');
    const bystander = await addUser(t, 'byescalate2', 'physician');
    const lt = await addUser(t, 'mdescalate2-lt', 'lab_tech');
    const charge = await addUser(t, 'chargeescalate2', 'charge_nurse');
    const { patient, encounterId, ward, bed } = await admitPatient(t.token, 'Escalate2', { attendingPhysicianId: attending.id });
    await seedStaffing({ tenantId: t.user.tenant.id, wardId: ward.id, bedId: bed.id, chargeNurseId: charge.id });
    const resultFor = async (label) => {
        const order = await call('POST', '/api/orders', { token: md.token, body: { orderType: 'lab', patientId: patient.id, encounterId, labTests: [{ name: label }], priority: 'STAT' } });
        const orderId = order.body.data.refId;
        await call('POST', `/lab-orders/${orderId}/collect`, { token: lt.token, body: {} });
        const res = await call('POST', `/lab-orders/${orderId}/results`, { token: lt.token, body: { results: [{ testName: label, testCode: 'K', valueNum: 2.4, unit: 'mmol/L', refLow: 3.5, refHigh: 5.1 }] } });
        assert.equal(res.status, 201, JSON.stringify(res.body));
        return res.body.data.results[0].id;
    };
    const rid = await resultFor('BMP');
    const ridAcked = await resultFor('Mg');
    const actions = async (token, action, id = rid) => (await call('GET', '/notifications', { token })).body.data.filter((x) => x.action === action && x.metadata?.labResultId === id);
    const row = async (id) => (await pool.query('SELECT escalated_at, escalated_attending_at FROM lab_results WHERE id = $1', [id])).rows[0];

    // T+31: charge nurse only.
    await pool.query(`UPDATE lab_results SET resulted_at = now() - interval '31 minutes' WHERE id = ANY($1::text[])`, [[rid, ridAcked]]);
    await sweepUnacknowledgedCriticals();
    assert.equal((await actions(charge.token, 'critical_result_escalated')).length, 1, 'charge nurse notified at T+31');
    assert.equal((await actions(attending.token, 'critical_result_escalated_attending')).length, 0, 'attending NOT notified at T+31');
    let r = await row(rid);
    assert.ok(r.escalated_at && !r.escalated_attending_at);

    // The second result is acknowledged before step 2 is due — it must never reach the attending.
    assert.equal((await call('POST', `/lab-results/${ridAcked}/acknowledge`, { token: md.token, body: { readBackValue: '2.4' } })).status, 200);

    // T+61: attending notified once; the charge-nurse row is not repeated.
    await pool.query(`UPDATE lab_results SET resulted_at = now() - interval '61 minutes' WHERE id = ANY($1::text[])`, [[rid, ridAcked]]);
    await sweepUnacknowledgedCriticals();
    assert.equal((await actions(attending.token, 'critical_result_escalated_attending')).length, 1, 'attending notified at T+61');
    assert.equal((await actions(charge.token, 'critical_result_escalated')).length, 1, 'charge nurse not re-notified');
    assert.equal((await actions(bystander.token, 'critical_result_escalated_attending')).length, 0, 'an uninvolved physician is not notified');
    r = await row(rid);
    assert.ok(r.escalated_at && r.escalated_attending_at, 'both markers set');
    const acked = await row(ridAcked);
    assert.equal(acked.escalated_attending_at, null, 'acknowledged before T+60: no attending step');
    assert.equal((await actions(attending.token, 'critical_result_escalated_attending', ridAcked)).length, 0);

    // T+120 and a few more sweeps: nothing new.
    await pool.query(`UPDATE lab_results SET resulted_at = now() - interval '120 minutes' WHERE id = $1`, [rid]);
    for (let i = 0; i < 3; i++) await sweepUnacknowledgedCriticals();
    assert.equal((await actions(attending.token, 'critical_result_escalated_attending')).length, 1, 'no duplicates at T+120');
    assert.equal((await actions(charge.token, 'critical_result_escalated')).length, 1);

    // The provider worklist and results inbox mark the row as escalated to the attending.
    const prov = await call('GET', '/api/worklists/provider?tab=results', { token: attending.token });
    assert.equal(prov.status, 200, JSON.stringify(prov.body));
    assert.equal(prov.body.data.rows.find((x) => x.id === rid)?.escalation, 'attending');
    const inbox = await call('GET', '/api/worklists/results?tab=critical', { token: attending.token });
    assert.equal(inbox.body.data.rows.find((x) => x.id === rid)?.escalation, 'attending');
    // Acknowledging clears the pill.
    assert.equal((await call('POST', `/lab-results/${rid}/acknowledge`, { token: attending.token, body: { readBackValue: '2.4' } })).status, 200);
    const after = await call('GET', '/api/worklists/results?tab=reviewed', { token: attending.token });
    assert.equal(after.body.data.rows.find((x) => x.id === rid)?.escalation, null);
});

test('escalation hardening: correcting a critical to a normal value clears the escalation markers; a comment-only correction keeps the result clock', async () => {
    const t = await newTenant('escalate4');
    const md = await addUser(t, 'mdescalate4', 'physician');
    const lt = await addUser(t, 'mdescalate4-lt', 'lab_tech');
    const { patient, encounterId } = await admitPatient(t.token, 'Escalate4');
    const order = await call('POST', '/api/orders', { token: md.token, body: { orderType: 'lab', patientId: patient.id, encounterId, labTests: [{ name: 'BMP' }], priority: 'STAT' } });
    const orderId = order.body.data.refId;
    await call('POST', `/lab-orders/${orderId}/collect`, { token: lt.token, body: {} });
    const res = await call('POST', `/lab-orders/${orderId}/results`, { token: lt.token, body: { results: [{ testName: 'BMP', testCode: 'K', valueNum: 6.9, unit: 'mmol/L', refLow: 3.5, refHigh: 5.1 }] } });
    const rid = res.body.data.results[0].id;
    await pool.query(`UPDATE lab_results SET resulted_at = now() - interval '61 minutes' WHERE id = $1`, [rid]);
    await sweepUnacknowledgedCriticals();
    const before = (await pool.query('SELECT resulted_at, escalated_at, escalated_attending_at FROM lab_results WHERE id = $1', [rid])).rows[0];
    assert.ok(before.escalated_at && before.escalated_attending_at);

    // Comment-only correction: value unchanged → resulted_at and the markers stay.
    const c1 = await call('PUT', `/lab-orders/${orderId}/results/${rid}`, { token: lt.token, body: { valueNum: 6.9, comment: 'haemolysed? repeat sent' } });
    assert.equal(c1.status, 200, JSON.stringify(c1.body));
    const mid = (await pool.query('SELECT resulted_at, escalated_at FROM lab_results WHERE id = $1', [rid])).rows[0];
    assert.equal(String(mid.resulted_at), String(before.resulted_at), 'the escalation clock does not restart on a comment');
    assert.ok(mid.escalated_at, 'still escalated');

    // Corrected to a normal value: no longer critical → no pill anywhere.
    const c2 = await call('PUT', `/lab-orders/${orderId}/results/${rid}`, { token: lt.token, body: { valueNum: 4.2 } });
    assert.equal(c2.status, 200, JSON.stringify(c2.body));
    const after = (await pool.query('SELECT is_critical, escalated_at, escalated_attending_at FROM lab_results WHERE id = $1', [rid])).rows[0];
    assert.equal(after.is_critical, false);
    assert.equal(after.escalated_at, null);
    assert.equal(after.escalated_attending_at, null);
    const inbox = await call('GET', '/api/worklists/results?tab=final', { token: md.token });
    const row = inbox.body.data.rows.find((x) => x.id === rid);
    assert.ok(row, 'corrected normal value sits on the final tab');
    assert.equal(row.escalation, null);
});

test('escalation: with no attending on the encounter the ordering physician is notified; with neither, every physician is', async () => {
    const t = await newTenant('escalate3');
    const md = await addUser(t, 'mdescalate3', 'physician');
    const other = await addUser(t, 'otherescalate3', 'physician');
    const lt = await addUser(t, 'mdescalate3-lt', 'lab_tech');
    const { patient, encounterId } = await admitPatient(t.token, 'Escalate3');
    const order = await call('POST', '/api/orders', { token: md.token, body: { orderType: 'lab', patientId: patient.id, encounterId, labTests: [{ name: 'BMP' }], priority: 'STAT' } });
    const orderId = order.body.data.refId;
    await call('POST', `/lab-orders/${orderId}/collect`, { token: lt.token, body: {} });
    const res = await call('POST', `/lab-orders/${orderId}/results`, { token: lt.token, body: { results: [{ testName: 'BMP', testCode: 'K', valueNum: 2.4, unit: 'mmol/L', refLow: 3.5, refHigh: 5.1 }] } });
    const rid = res.body.data.results[0].id;
    await pool.query(`UPDATE lab_results SET resulted_at = now() - interval '61 minutes' WHERE id = $1`, [rid]);
    await sweepUnacknowledgedCriticals();
    const mine = (await call('GET', '/notifications', { token: md.token })).body.data.filter((x) => x.action === 'critical_result_escalated_attending');
    const others = (await call('GET', '/notifications', { token: other.token })).body.data.filter((x) => x.action === 'critical_result_escalated_attending');
    assert.equal(mine.length, 1, 'ordering physician is the fallback target');
    assert.equal(others.length, 0);

    // A second result with no attending and an inactive ordering physician: broadcast to physicians.
    const order2 = await call('POST', '/api/orders', { token: md.token, body: { orderType: 'lab', patientId: patient.id, encounterId, labTests: [{ name: 'Mg' }], priority: 'STAT' } });
    await call('POST', `/lab-orders/${order2.body.data.refId}/collect`, { token: lt.token, body: {} });
    const res2 = await call('POST', `/lab-orders/${order2.body.data.refId}/results`, { token: lt.token, body: { results: [{ testName: 'Mg', testCode: 'MG', valueNum: 0.2, unit: 'mmol/L', refLow: 0.7, refHigh: 1.0 }] } });
    const rid2 = res2.body.data.results[0].id;
    await pool.query('UPDATE users SET is_active = false WHERE id = $1', [md.id]);
    await pool.query(`UPDATE lab_results SET resulted_at = now() - interval '61 minutes' WHERE id = $1`, [rid2]);
    await sweepUnacknowledgedCriticals();
    const broadcast = (await call('GET', '/notifications', { token: other.token })).body.data.filter((x) => x.action === 'critical_result_escalated_attending' && x.metadata?.labResultId === rid2);
    assert.equal(broadcast.length, 1, 'no attending and an inactive orderer: every active physician is told');
});

// -------------------------------------------------------------------------------------------- 11
test('portal release hold: preliminary and unacknowledged-critical lab results are withheld from the FHIR API', async () => {
    const t = await newTenant('releaseHold');
    const md = await addUser(t, 'mdreleasehold', 'physician');
    const lt = await addUser(t, 'mdreleasehold-lt', 'lab_tech'); // Phase A: only lab_tech collects/enters results
    const email = `patient-${suffix}@test.example`;
    const { patient, encounterId } = await admitPatient(t.token, 'ReleaseHold');
    await pool.query('UPDATE patients SET email = $1 WHERE id = $2', [email, patient.id]);

    const order = await call('POST', '/api/orders', { token: md.token, body: { orderType: 'lab', patientId: patient.id, encounterId, labTests: [{ name: 'BMP' }, { name: 'Sodium' }], priority: 'STAT' } });
    const orderId = order.body.data.refId;
    await call('POST', `/lab-orders/${orderId}/collect`, { token: lt.token, body: {} });
    const res = await call('POST', `/lab-orders/${orderId}/results`, {
        token: lt.token,
        body: {
            results: [
                { testName: 'BMP', testCode: 'K', valueNum: 2.4, unit: 'mmol/L', refLow: 3.5, refHigh: 5.1 }, // critical, unacknowledged
                { testName: 'Sodium', valueNum: 138, unit: 'mmol/L', refLow: 135, refHigh: 145, status: 'preliminary' }, // not critical, preliminary
            ],
        },
    });
    const critId = res.body.data.results.find((r) => r.testCode === 'K').id;
    const prelimId = res.body.data.results.find((r) => r.testName === 'Sodium').id;

    // Patient portal setup for the FHIR read.
    const invite = await call('POST', `/api/patients/${patient.id}/portal-invite`, { token: t.token, body: {} });
    await call('POST', '/patient-auth/set-password', { body: { token: invite.body.data.inviteToken, newPassword: 'Portal-passw0rd!', confirmPassword: 'Portal-passw0rd!' } });
    const login = await call('POST', '/patient-auth/login', { body: { email, password: 'Portal-passw0rd!' } });
    const patientJwt = login.body.data.token;
    const client = await call('POST', '/api/smart-clients', { token: t.token, body: { name: 'Portal App', redirectUris: ['http://127.0.0.1:9999/cb'], allowedScopes: ['patient/*.read', 'openid'] } });
    const clientId = client.body.data.clientId;

    const crypto = await import('node:crypto');
    const verifier = crypto.randomBytes(32).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    const decision = await call('POST', '/oauth/authorize/decision', {
        token: patientJwt,
        body: { allow: true, client_id: clientId, redirect_uri: 'http://127.0.0.1:9999/cb', scope: 'patient/*.read openid', state: 'xyz', code_challenge: challenge, code_challenge_method: 'S256' },
    });
    const code = new URL(decision.body.data.redirectUrl).searchParams.get('code');
    const tokenRes = await call('POST', '/oauth/token', { body: { grant_type: 'authorization_code', code, redirect_uri: 'http://127.0.0.1:9999/cb', client_id: clientId, code_verifier: verifier } });
    const smartToken = tokenRes.body.access_token;

    // Held: neither the unacknowledged critical nor the preliminary result is visible.
    assert.equal((await call('GET', `/fhir/Observation/lab-${critId}`, { token: smartToken })).status, 404);
    assert.equal((await call('GET', `/fhir/Observation/lab-${prelimId}`, { token: smartToken })).status, 404);
    const search1 = await call('GET', `/fhir/Observation?patient=${patient.id}&category=laboratory`, { token: smartToken });
    assert.equal(search1.body.total, 0, JSON.stringify(search1.body));

    // Acknowledge the critical and finalize the preliminary — both should now release. Phase C: the
    // critical result was entered by a lab tech, so it is also still `preliminary` and needs its own
    // verify in addition to the acknowledgement (two independent holds — critical and preliminary —
    // both apply to it).
    await call('POST', `/lab-results/${critId}/acknowledge`, { token: md.token, body: { readBackValue: '2.4' } });
    await call('POST', `/lab-results/${critId}/verify`, { token: md.token });
    await call('PUT', `/lab-orders/${orderId}/results/${prelimId}`, { token: lt.token, body: { status: 'final' } });

    assert.equal((await call('GET', `/fhir/Observation/lab-${critId}`, { token: smartToken })).status, 200);
    assert.equal((await call('GET', `/fhir/Observation/lab-${prelimId}`, { token: smartToken })).status, 200);
    const search2 = await call('GET', `/fhir/Observation?patient=${patient.id}&category=laboratory`, { token: smartToken });
    assert.equal(search2.body.total, 2, JSON.stringify(search2.body));
});
