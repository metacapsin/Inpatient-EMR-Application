// Department worklists (RBAC Phase B, routes/worklists.js). One shared fixture — a tenant with a
// user per role, one patient admitted to a bed (attending = the physician), one lab order, one
// imaging order, one medication order, one draft clinical note, one critical result, one appointment
// today — then, per portal: the owning role gets 200 with the expected tiles/rows, an unrelated role
// gets 403, and the row shape is what the DepartmentWorklist component expects.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { pool } from '../src/db/pool.js';
import { assignmentDateOffset, currentShift } from '../src/lib/criticalNotify.js';

let server;
let base;
const tenantIds = [];
const suffix = `wl${Date.now().toString(36)}`;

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
    return { ...r.body, email, password, tenantId: r.body.user.tenant.id };
}

async function addUser(admin, label, role) {
    const email = `${label}-${suffix}@test.example`;
    const mk = await call('POST', '/auth/register-user', { token: admin.token, body: { email, password: 'Staff-passw0rd', role, firstName: label, lastName: 'User' } });
    assert.equal(mk.status, 201, JSON.stringify(mk.body));
    const login = await call('POST', '/login', { body: { username: email, password: 'Staff-passw0rd' } });
    assert.equal(login.status, 200);
    return { token: login.body.token, id: login.body.user.id ?? login.body.user._id, name: `${label} User`, role };
}

/** Shared fixture, built once in `before` (see file header). */
const fx = {};

before(async () => {
    server = createApp().listen(0);
    base = `http://127.0.0.1:${server.address().port}`;

    const t = await newTenant('wlfix');
    fx.tenant = t;
    fx.admin = { token: t.token, id: t.user.id, role: 'admin' };
    fx.md = await addUser(t, 'mdWl', 'physician');
    fx.rn = await addUser(t, 'rnWl', 'nurse');
    fx.charge = await addUser(t, 'chWl', 'charge_nurse');
    fx.pharm = await addUser(t, 'rxWl', 'pharmacist');
    fx.lab = await addUser(t, 'labWl', 'lab_tech');
    fx.rad = await addUser(t, 'radWl', 'radiology_tech');
    fx.him = await addUser(t, 'himWl', 'him');
    fx.clerk = await addUser(t, 'regWl', 'staff');
    fx.billing = await addUser(t, 'billWl', 'billing');
    fx.evs = await addUser(t, 'evsWl', 'evs');
    fx.quality = await addUser(t, 'qaWl', 'quality');

    const tk = t.token;
    fx.ward = (await call('POST', '/Wards/CreateWard', { token: tk, body: { name: `W-${suffix}` } })).body.data;
    fx.room = (await call('POST', '/Rooms/CreateRoom', { token: tk, body: { wardId: fx.ward.id, roomNumber: '101' } })).body.data;
    fx.bed = (await call('POST', '/Beds/CreateBed', { token: tk, body: { roomId: fx.room.id, bedLabel: 'A' } })).body.data;
    fx.bed2 = (await call('POST', '/Beds/CreateBed', { token: tk, body: { roomId: fx.room.id, bedLabel: 'B' } })).body.data;
    fx.patient = (await call('POST', '/Patient/createPatient', { token: tk, body: { firstName: 'Worklist', lastName: 'Patient', dOB: '1958-02-03', sex: 'F' } })).body.data;
    const adm = await call('POST', '/api/admissions', { token: tk, body: { patientId: fx.patient.id, bedId: fx.bed.id, admissionType: 'emergency', diagnosis: 'Pneumonia', attendingPhysicianId: fx.md.id } });
    assert.equal(adm.status, 201, JSON.stringify(adm.body));
    fx.encounterId = adm.body.data.encounter.id;

    // One of each order type that a portal lists.
    const lab = await call('POST', '/lab-orders', { token: fx.md.token, body: { patientId: fx.patient.id, encounterId: fx.encounterId, labTests: [{ name: 'CBC' }, { name: 'BMP' }], priority: 'STAT' } });
    assert.equal(lab.status, 201, JSON.stringify(lab.body));
    fx.labOrder = lab.body.data;
    const rad = await call('POST', '/api/Radiology/order', { token: fx.md.token, body: { patientId: fx.patient.id, encounterId: fx.encounterId, modality: 'CT', bodyRegion: 'Head', clinicalIndication: 'Fall', priority: 'Urgent', contrastAllergy: 'confirmed' } });
    assert.equal(rad.status, 201, JSON.stringify(rad.body));
    fx.radOrder = rad.body.data;
    const med = await call('POST', '/api/orders', { token: fx.md.token, body: { orderType: 'medication', patientId: fx.patient.id, encounterId: fx.encounterId, name: 'Ceftriaxone', dose: '1 g' } });
    assert.equal(med.status, 201, JSON.stringify(med.body));
    fx.medOrder = med.body.data;
    // A verbal order awaiting the physician's co-sign.
    const verbal = await call('POST', '/api/orders', { token: fx.rn.token, body: { orderType: 'medication', patientId: fx.patient.id, encounterId: fx.encounterId, name: 'Furosemide', isVerbal: true, readBackConfirmed: true } });
    assert.equal(verbal.status, 201, JSON.stringify(verbal.body));
    fx.verbalOrder = verbal.body.data;

    // One draft clinical note by the physician.
    const note = await call('POST', '/api/inpatient/clinical/notes/create', { token: fx.md.token, body: { patientId: fx.patient.id, encounterId: fx.encounterId, type: 'progress', content: { assessment: 'stable' } } });
    assert.equal(note.status, 201, JSON.stringify(note.body));
    fx.draftNote = note.body.data;

    // One critical result on a second lab order (keeps the first order "to collect").
    const lab2 = await call('POST', '/lab-orders', { token: fx.md.token, body: { patientId: fx.patient.id, encounterId: fx.encounterId, labTests: [{ name: 'BMP' }] } });
    assert.equal(lab2.status, 201, JSON.stringify(lab2.body));
    fx.labOrder2 = lab2.body.data;
    assert.equal((await call('POST', `/lab-orders/${fx.labOrder2.id}/collect`, { token: fx.lab.token, body: {} })).status, 200);
    const crit = await call('POST', `/lab-orders/${fx.labOrder2.id}/results`, { token: fx.lab.token, body: { results: [{ testName: 'BMP', testCode: 'K', valueNum: 2.4, unit: 'mmol/L', refLow: 3.5, refHigh: 5.1 }] } });
    assert.equal(crit.status, 201, JSON.stringify(crit.body));
    fx.criticalResult = crit.body.data.results[0];

    // One appointment today. The booking API needs provider calendar hours + slot availability that
    // are irrelevant here, so the row is inserted directly.
    const appt = await pool.query(
        `INSERT INTO appointments (tenant_id, patient_id, provider_id, start_date, start_time, duration, status, visit_mode, visit_reason_msg, created_by)
         VALUES ($1,$2,$3,CURRENT_DATE,'09:00',30,'Scheduled','Office Visit','Follow-up',$4) RETURNING id`,
        [t.tenantId, fx.patient.id, fx.md.id, fx.admin.id],
    );
    fx.appointmentId = appt.rows[0].id;
});

after(async () => {
    for (const id of tenantIds) await pool.query('DELETE FROM tenants WHERE id = $1', [id]);
    await new Promise((r) => server.close(r));
    await pool.end();
});

/** Every portal payload has tiles[{key,label,value}] and rows[{id,...identity,ageMinutes}]. */
function assertPayloadShape(body) {
    assert.equal(body.status, 'success');
    assert.ok(Array.isArray(body.data.tiles) && body.data.tiles.length >= 3, 'tiles');
    for (const tl of body.data.tiles) {
        assert.equal(typeof tl.key, 'string');
        assert.equal(typeof tl.label, 'string');
        assert.equal(typeof tl.value, 'number');
    }
    assert.ok(Array.isArray(body.data.rows), 'rows');
    for (const r of body.data.rows) {
        assert.equal(typeof r.id, 'string');
        assert.ok('patientId' in r && 'patientName' in r && 'mrn' in r && 'location' in r && 'ageMinutes' in r, JSON.stringify(r));
    }
}

const tileValue = (body, key) => body.data.tiles.find((t) => t.key === key)?.value;

// ------------------------------------------------------------------------------------- registry
test('worklists: GET /api/worklists lists only the portals the role may open', async () => {
    const lab = await call('GET', '/api/worklists', { token: fx.lab.token });
    assert.equal(lab.status, 200);
    assert.deepEqual(lab.body.data.map((p) => p.key), ['lab']);
    const md = await call('GET', '/api/worklists', { token: fx.md.token });
    assert.deepEqual(md.body.data.map((p) => p.key), ['provider']);
    const charge = await call('GET', '/api/worklists', { token: fx.charge.token });
    assert.deepEqual(charge.body.data.map((p) => p.key), ['nursing', 'unit']);
    const evs = await call('GET', '/api/worklists', { token: fx.evs.token });
    assert.deepEqual(evs.body.data, []);
});


// ------------------------------------------------------------------------------------ 1. lab
test('worklists: lab — lab tech gets tiles + rows (STAT first, chart identity), tabs filter, other roles 403', async () => {
    const r = await call('GET', '/api/worklists/lab', { token: fx.lab.token });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assertPayloadShape(r.body);
    assert.equal(tileValue(r.body, 'to_collect'), 1, 'one order still Ordered');
    // Phase C §2: a lab tech (holds `labs.result.enter` but not `labs.result.verify`) can only ever
    // post 'preliminary' — the critical BMP order therefore stays 'In Progress', not 'Resulted', until
    // a physician verifies it (see the labWorkflow suite for the verify -> Resulted transition).
    assert.equal(tileValue(r.body, 'in_progress'), 1, 'the critical BMP order is in progress (preliminary, unverified)');
    assert.equal(tileValue(r.body, 'resulted_today'), 0, 'nothing has been verified to final yet');
    // Phase C: the `critical_open` tile was replaced by `awaiting_verify` (plan §3 hook); criticals
    // are now surfaced through the results inbox (worklists: results — ...) instead.
    assert.equal(tileValue(r.body, 'awaiting_verify'), 1, 'the critical BMP order has one preliminary result');

    const row = r.body.data.rows.find((x) => x.id === fx.labOrder.id);
    assert.ok(row, 'the open lab order is listed');
    assert.equal(row.status, 'Ordered');
    assert.equal(row.priority, 'STAT');
    assert.deepEqual(row.tests, ['CBC', 'BMP']);
    assert.equal(row.patientName, 'Worklist Patient');
    assert.equal(row.mrn, fx.patient.mrn);
    assert.equal(row.patientId, fx.patient.id);
    assert.match(row.location, /101-A$/);
    assert.equal(typeof row.ageMinutes, 'number');
    assert.ok(!r.body.data.rows.some((x) => x.id === fx.labOrder2.id), 'a resulted order is not "to collect"');

    const awaiting = await call('GET', '/api/worklists/lab?status=awaiting_verify', { token: fx.lab.token });
    assert.equal(awaiting.status, 200);
    const pending = awaiting.body.data.rows.find((x) => x.id === fx.labOrder2.id);
    assert.ok(pending, 'awaiting-verify tab lists the order with the preliminary critical');
    assert.equal(pending.criticalOpen, 1, 'unacknowledged critical count rides on the row');
    assert.equal(pending.preliminaryOpen, 1, 'preliminary count rides on the row too');
    assert.ok(pending.accessionNumber, 'accession number present after collection');

    assert.equal((await call('GET', '/api/worklists/lab?status=bogus', { token: fx.lab.token })).status, 400);

    // Admin holds every worklist key (reads), the physician / nurse / HIM / registration / EVS do not.
    assert.equal((await call('GET', '/api/worklists/lab', { token: fx.admin.token })).status, 200);
    for (const u of [fx.md, fx.rn, fx.him, fx.clerk, fx.rad, fx.pharm, fx.billing, fx.evs]) {
        const d = await call('GET', '/api/worklists/lab', { token: u.token });
        assert.equal(d.status, 403, `${u.role} must not read the lab worklist`);
    }

    // Landing route flipped with the portal.
    const prof = await call('GET', '/auth/profile', { token: fx.lab.token });
    assert.equal((prof.body.data ?? prof.body.user ?? prof.body).landingRoute, '/app/lab/worklist');
});

// -------------------------------------------------------------------------------- 2. imaging
test('worklists: imaging — radiology tech gets tiles + rows with safety badges, tabs filter, other roles 403', async () => {
    const r = await call('GET', '/api/worklists/imaging', { token: fx.rad.token });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assertPayloadShape(r.body);
    assert.equal(tileValue(r.body, 'ordered'), 1);
    assert.equal(tileValue(r.body, 'in_progress'), 0);
    assert.equal(tileValue(r.body, 'awaiting_read'), 0);
    assert.equal(tileValue(r.body, 'critical'), 0);

    const row = r.body.data.rows.find((x) => x.id === fx.radOrder.id);
    assert.ok(row, 'the CT order is listed');
    assert.equal(row.status, 'Ordered');
    assert.equal(row.priority, 'Urgent');
    assert.equal(row.modality, 'CT');
    assert.equal(row.bodyRegion, 'Head');
    assert.equal(row.contrastAllergy, 'confirmed', 'safety field surfaced as a badge');
    assert.equal(row.patientName, 'Worklist Patient');
    assert.match(row.location, /101-A$/);
    assert.equal(row.criticalOpen, false);

    assert.deepEqual((await call('GET', '/api/worklists/imaging?status=awaiting_read', { token: fx.rad.token })).body.data.rows, []);
    assert.equal((await call('GET', '/api/worklists/imaging?status=nope', { token: fx.rad.token })).status, 400);

    assert.equal((await call('GET', '/api/worklists/imaging', { token: fx.admin.token })).status, 200);
    for (const u of [fx.lab, fx.md, fx.rn, fx.him, fx.clerk, fx.pharm, fx.billing, fx.evs]) {
        assert.equal((await call('GET', '/api/worklists/imaging', { token: u.token })).status, 403, `${u.role} must not read the imaging worklist`);
    }
    const prof = await call('GET', '/auth/profile', { token: fx.rad.token });
    assert.equal((prof.body.data ?? prof.body.user ?? prof.body).landingRoute, '/app/imaging/worklist');
});

// ------------------------------------------------------------------------------- 3. provider
test('worklists: provider — attending physician sees my patients / unsigned notes / critical results / co-signs; nurse and admin 403', async () => {
    const r = await call('GET', '/api/worklists/provider', { token: fx.md.token });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assertPayloadShape(r.body);
    assert.equal(tileValue(r.body, 'patients'), 1);
    assert.equal(tileValue(r.body, 'notes'), 1, 'the physician has one draft note');
    assert.equal(tileValue(r.body, 'results'), 1, 'the unacknowledged critical K on my patient');
    assert.equal(tileValue(r.body, 'cosign'), 1, 'the nurse verbal order awaits co-sign');

    const pt = r.body.data.rows.find((x) => x.id === fx.encounterId);
    assert.ok(pt, 'my encounter is listed');
    assert.equal(pt.kind, 'patient');
    assert.equal(pt.patientName, 'Worklist Patient');
    assert.equal(pt.draftNotes, 1);
    assert.equal(pt.criticalOpen, 1);
    assert.equal(pt.cosignOpen, 1);

    const notes = await call('GET', '/api/worklists/provider?tab=notes', { token: fx.md.token });
    assert.equal(notes.body.data.rows.length, 1);
    assert.equal(notes.body.data.rows[0].id, fx.draftNote.id);
    assert.equal(notes.body.data.rows[0].noteType, 'progress');

    const results = await call('GET', '/api/worklists/provider?tab=results', { token: fx.md.token });
    assert.equal(results.body.data.rows.length, 1);
    assert.equal(results.body.data.rows[0].id, fx.criticalResult.id);
    assert.equal(results.body.data.rows[0].labOrderId, fx.labOrder2.id);

    const cosign = await call('GET', '/api/worklists/provider?tab=cosign', { token: fx.md.token });
    assert.equal(cosign.body.data.rows.length, 1);
    assert.equal(cosign.body.data.rows[0].id, fx.verbalOrder.id);
    assert.equal(cosign.body.data.rows[0].kind, 'order');
    assert.equal(cosign.body.data.rows[0].isVerbal, true);
    assert.equal(cosign.body.data.rows[0].enteredBy, fx.rn.name);

    // A second physician with no patients sees empty tiles, not someone else's list.
    const other = await addUser(fx.tenant, 'md2Wl', 'physician');
    const o = await call('GET', '/api/worklists/provider', { token: other.token });
    assert.equal(o.status, 200);
    assert.deepEqual(o.body.data.tiles.map((x) => x.value), [0, 0, 0, 0]);
    assert.deepEqual(o.body.data.rows, []);

    // Physician-only (orders.cosign): nurses hold orders.place for verbal orders but not this portal; admin never co-signs.
    for (const u of [fx.rn, fx.charge, fx.admin, fx.lab, fx.pharm, fx.him, fx.clerk, fx.evs]) {
        assert.equal((await call('GET', '/api/worklists/provider', { token: u.token })).status, 403, `${u.role} must not read the provider worklist`);
    }
    const prof = await call('GET', '/auth/profile', { token: fx.md.token });
    assert.equal((prof.body.data ?? prof.body.user ?? prof.body).landingRoute, '/app/worklist/provider');
});

// -------------------------------------------------------------------------------- 4. nursing
test('worklists: nursing — assigned nurse sees only her beds with meds due / vitals overdue / criticals; unassigned nurse falls back to all; admin and lab 403', async () => {
    const t = fx.tenant.tenantId;
    // Today's staffing assignment on the fixture ward, current shift: fx.rn owns the admitted bed.
    const a = await pool.query(
        `INSERT INTO staffing_assignments (tenant_id, ward_id, assignment_date, shift, charge_nurse_id) VALUES ($1,$2,CURRENT_DATE - $5::int,$3,$4) RETURNING id`,
        [t, fx.ward.id, currentShift(), fx.charge.id, assignmentDateOffset()],
    );
    fx.assignmentId = a.rows[0].id;
    await pool.query(`INSERT INTO staffing_nurse_assignments (assignment_id, nurse_id, assigned_bed_ids) VALUES ($1,$2,$3::jsonb)`, [fx.assignmentId, fx.rn.id, JSON.stringify([fx.bed.id])]);
    // A second admitted patient in bed B that is NOT assigned to fx.rn.
    const p2 = (await call('POST', '/Patient/createPatient', { token: fx.admin.token, body: { firstName: 'Other', lastName: 'Bed', dOB: '1970-05-06', sex: 'M' } })).body.data;
    const adm2 = await call('POST', '/api/admissions', { token: fx.admin.token, body: { patientId: p2.id, bedId: fx.bed2.id, admissionType: 'elective', diagnosis: 'Observation' } });
    assert.equal(adm2.status, 201, JSON.stringify(adm2.body));
    fx.patient2 = p2; fx.encounter2 = adm2.body.data.encounter.id;
    // A medication due in 10 minutes on the assigned patient.
    const med = await call('POST', `/api/patients/${fx.patient.id}/medications`, { token: fx.md.token, body: { name: 'Metoprolol', dose: '25 mg', route: 'PO', frequency: 'BID', nextScheduledTime: new Date(Date.now() + 10 * 60e3).toISOString() } });
    assert.equal(med.status, 201, JSON.stringify(med.body));
    fx.medication = med.body.data;

    const r = await call('GET', '/api/worklists/nursing', { token: fx.rn.token });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assertPayloadShape(r.body);
    assert.equal(r.body.data.scope, 'assigned');
    assert.equal(r.body.data.rows.length, 1, 'only the assigned bed');
    const row = r.body.data.rows[0];
    assert.equal(row.id, fx.encounterId);
    assert.equal(row.patientName, 'Worklist Patient');
    assert.match(row.location, /101-A$/);
    assert.equal(row.medsDue, 1);
    assert.equal(row.vitalsOverdue, true, 'no vitals recorded this admission');
    assert.equal(row.criticalOpen, 1);
    assert.equal(row.attendingName, fx.md.name);
    assert.equal(tileValue(r.body, 'patients'), 1);
    assert.equal(tileValue(r.body, 'meds_due'), 1);
    assert.equal(tileValue(r.body, 'vitals_overdue'), 1);
    assert.equal(tileValue(r.body, 'critical'), 1);

    // Recording vitals clears the overdue flag.
    const v = await call('POST', '/api/health/metrics/add', { token: fx.rn.token, body: { patientId: fx.patient.id, metricType: 'heart_rate', valuePrimary: 78, unit: 'bpm' } });
    assert.equal(v.status, 201, JSON.stringify(v.body));
    const after = await call('GET', '/api/worklists/nursing', { token: fx.rn.token });
    assert.equal(after.body.data.rows[0].vitalsOverdue, false);
    assert.equal(typeof after.body.data.rows[0].ageMinutes, 'number');

    // A nurse with no assignment today sees every active encounter (fallback), flagged as such.
    const rn2 = await addUser(fx.tenant, 'rn2Wl', 'nurse');
    const all = await call('GET', '/api/worklists/nursing', { token: rn2.token });
    assert.equal(all.body.data.scope, 'all');
    assert.equal(all.body.data.rows.length, 2);
    // ...and can narrow to a unit.
    const unit = await call('GET', `/api/worklists/nursing?unit=${fx.ward.id}`, { token: rn2.token });
    assert.equal(unit.body.data.scope, 'unit');
    assert.equal(unit.body.data.rows.length, 2);

    // mar.administer is a clinical attestation key: admin (SEC-17), lab, HIM, registration, physician have no nursing worklist.
    for (const u of [fx.admin, fx.lab, fx.him, fx.clerk, fx.md, fx.pharm, fx.evs]) {
        assert.equal((await call('GET', '/api/worklists/nursing', { token: u.token })).status, 403, `${u.role} must not read the nursing worklist`);
    }
    const prof = await call('GET', '/auth/profile', { token: fx.rn.token });
    assert.equal((prof.body.data ?? prof.body.user ?? prof.body).landingRoute, '/app/worklist/nursing');
});

// ------------------------------------------------------------------- 5. charge nurse unit view
test('worklists: unit — charge nurse gets census / transfers / awaiting clean / staff and a bed row per bed; staff nurse 403', async () => {
    // Bed B's patient asks for a transfer; bed A was cleaned earlier and bed B is dirty via a direct status change.
    const tr = await call('POST', '/api/transfer-requests', { token: fx.rn.token, body: { encounterId: fx.encounter2, requestedWardId: fx.ward.id, priority: 'high', reason: 'Telemetry needed' } });
    assert.equal(tr.status, 201, JSON.stringify(tr.body));
    const bed3 = (await call('POST', '/Beds/CreateBed', { token: fx.admin.token, body: { roomId: fx.room.id, bedLabel: 'C' } })).body.data;
    await pool.query(`UPDATE beds SET status = 'dirty' WHERE id = $1`, [bed3.id]);

    const r = await call('GET', '/api/worklists/unit', { token: fx.charge.token });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assertPayloadShape(r.body);
    assert.equal(r.body.data.ward.id, fx.ward.id, 'resolved from today\'s staffing assignment (charge nurse)');
    assert.ok(Array.isArray(r.body.data.wards) && r.body.data.wards.length >= 1);
    assert.equal(tileValue(r.body, 'census'), 2);
    assert.equal(tileValue(r.body, 'transfers'), 1);
    assert.equal(tileValue(r.body, 'awaiting_clean'), 1);
    assert.equal(tileValue(r.body, 'staff'), 1, 'one nurse on today\'s assignment for the current shift');
    assert.equal(r.body.data.rows.length, 3, 'one row per bed on the ward');
    const a = r.body.data.rows.find((x) => x.id === fx.bed.id);
    assert.equal(a.bedStatus, 'occupied');
    assert.equal(a.patientName, 'Worklist Patient');
    assert.equal(a.nurseName, fx.rn.name);
    assert.equal(a.criticalOpen, 1);
    const b = r.body.data.rows.find((x) => x.id === fx.bed2.id);
    assert.equal(b.openTransfer, true);
    assert.equal(b.nurseName, null);
    const c = r.body.data.rows.find((x) => x.id === bed3.id);
    assert.equal(c.bedStatus, 'awaiting_clean');
    assert.equal(c.patientName, null);

    assert.equal((await call('GET', `/api/worklists/unit?wardId=${fx.ward.id}`, { token: fx.charge.token })).body.data.ward.id, fx.ward.id);
    // Bed managers hold beds.manage too; staff nurses, physicians, lab, HIM, registration do not.
    assert.equal((await call('GET', '/api/worklists/unit', { token: fx.admin.token })).status, 200);
    for (const u of [fx.rn, fx.md, fx.lab, fx.him, fx.clerk, fx.pharm, fx.evs]) {
        assert.equal((await call('GET', '/api/worklists/unit', { token: u.token })).status, 403, `${u.role} must not read the unit view`);
    }
    const prof = await call('GET', '/auth/profile', { token: fx.charge.token });
    assert.equal((prof.body.data ?? prof.body.user ?? prof.body).landingRoute, '/app/worklist/nursing');
});

// ------------------------------------------------------------------------------- 6. pharmacy
test('worklists: pharmacy — pharmacist sees orders to verify / overridden alerts / med recs pending / discharge lists; nurse and admin 403', async () => {
    const t = fx.tenant.tenantId;
    // One overridden interaction alert on the medication order (fixture row — CDS rule setup is out of scope here).
    await pool.query(
        `INSERT INTO cds_alerts (tenant_id, patient_id, context_type, context_id, rule_id, severity, message, outcome, overridden_by, override_reason)
         VALUES ($1,$2,'cpoe_order',$3,NULL,'major','Ceftriaxone + calcium: precipitation risk','overridden',$4,'Benefit outweighs risk')`,
        [t, fx.patient.id, fx.medOrder.id, fx.md.id],
    );
    // A discharge medication list on the second encounter.
    const dm = await call('POST', `/api/discharges/${fx.encounter2}/medications`, { token: fx.rn.token, body: { medications: [{ name: 'Aspirin', dose: '81 mg', frequency: 'Daily' }], preparedBy: 'RN', reviewedBy: 'MD', counsellingDone: false } });
    assert.ok(dm.status === 200 || dm.status === 201, `discharge list: ${dm.status} ${JSON.stringify(dm.body)}`);

    const r = await call('GET', '/api/worklists/pharmacy', { token: fx.pharm.token });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assertPayloadShape(r.body);
    // Three medication ledger rows exist: the physician order, the nurse verbal order and the Metoprolol home-style med has no ledger row.
    assert.equal(tileValue(r.body, 'verify'), 2, 'both active medication CPOE orders are unverified');
    assert.equal(tileValue(r.body, 'alerts'), 1);
    assert.equal(tileValue(r.body, 'medrec'), 2, 'neither encounter has an admission reconciliation yet');
    assert.equal(tileValue(r.body, 'discharge'), 1);

    const v = r.body.data.rows.find((x) => x.id === fx.medOrder.id);
    assert.ok(v, 'the physician medication order is in the verify list');
    assert.equal(v.kind, 'order');
    assert.equal(v.medication, 'Ceftriaxone');
    assert.equal(v.dose, '1 g');
    assert.equal(v.cdsOverrides, 1);
    assert.equal(v.orderedBy, fx.md.name);
    const verbal = r.body.data.rows.find((x) => x.id === fx.verbalOrder.id);
    assert.equal(verbal.isVerbal, true);
    assert.equal(verbal.awaitingCosign, true);

    const alerts = await call('GET', '/api/worklists/pharmacy?tab=alerts', { token: fx.pharm.token });
    assert.equal(alerts.body.data.rows.length, 1);
    assert.equal(alerts.body.data.rows[0].severity, 'major');
    assert.equal(alerts.body.data.rows[0].overriddenBy, fx.md.name);
    assert.equal(alerts.body.data.rows[0].overrideReason, 'Benefit outweighs risk');

    const medrec = await call('GET', '/api/worklists/pharmacy?tab=medrec', { token: fx.pharm.token });
    assert.equal(medrec.body.data.rows.length, 2);
    assert.deepEqual(medrec.body.data.rows.find((x) => x.id === fx.encounterId).pending, ['admission (not started)']);
    // Opening the admission reconciliation (auto-builds a draft) keeps it pending as a draft.
    assert.equal((await call('GET', `/api/encounters/${fx.encounterId}/med-reconciliation/admission`, { token: fx.pharm.token })).status, 200);
    const medrec2 = await call('GET', '/api/worklists/pharmacy?tab=medrec', { token: fx.pharm.token });
    assert.deepEqual(medrec2.body.data.rows.find((x) => x.id === fx.encounterId).pending, ['admission']);

    const dl = await call('GET', '/api/worklists/pharmacy?tab=discharge', { token: fx.pharm.token });
    assert.equal(dl.body.data.rows.length, 1);
    assert.equal(dl.body.data.rows[0].medicationCount, 1);
    assert.equal(dl.body.data.rows[0].counsellingDone, false);
    assert.equal(dl.body.data.rows[0].patientName, 'Other Bed');

    // Verification stamp is server-owned: once set (Phase C action), the order leaves the queue.
    assert.equal((await call('POST', `/api/orders/${fx.medOrder.id}/verify`, { token: fx.pharm.token })).status, 200);
    assert.equal(tileValue((await call('GET', '/api/worklists/pharmacy', { token: fx.pharm.token })).body, 'verify'), 1);

    // meds.verify is pharmacist-only (SEC-17 keeps it from admin).
    for (const u of [fx.admin, fx.rn, fx.charge, fx.md, fx.lab, fx.him, fx.clerk, fx.evs]) {
        assert.equal((await call('GET', '/api/worklists/pharmacy', { token: u.token })).status, 403, `${u.role} must not read the pharmacy queue`);
    }
    const prof = await call('GET', '/auth/profile', { token: fx.pharm.token });
    assert.equal((prof.body.data ?? prof.body.user ?? prof.body).landingRoute, '/app/pharmacy/queue');
});

// ------------------------------------------------------------------------------- 7. HIM queue
test('worklists: him — records clerk sees unsigned > 48 h (both note stores), documents today, consents missing; lab tech and nurse 403', async () => {
    // Age the physician's draft note and add an In-Draft facesheet chart note 3 days old.
    await pool.query(`UPDATE clinical_notes SET created_at = now() - interval '3 days' WHERE id = $1`, [fx.draftNote.id]);
    const chartNote = await call('POST', '/Patient/createPatientNote', { token: fx.md.token, body: { patientId: fx.patient.id, encounterId: fx.encounterId, notesType: 'Office Note Free Text Progress Note', notesText: 'Chart note awaiting signature for the HIM queue test.', date: '2026-12-05', assignedProviderId: fx.md.id } });
    assert.equal(chartNote.status, 201, JSON.stringify(chartNote.body));
    await pool.query(`UPDATE patient_chart_notes SET created_at = now() - interval '3 days' WHERE id = $1`, [chartNote.body.data.id]);
    // One document uploaded today by the clerk.
    const up = await call('POST', '/Patient/uploadDocument', { token: fx.him.token, body: { patientId: fx.patient.id, name: 'outside-records.txt', documentType: 'Outside records' } });
    assert.equal(up.status, 201, JSON.stringify(up.body));
    // Encounter 1 gets both required consents; encounter 2 gets none.
    for (const consentType of ['General Treatment', 'HIPAA NPP']) {
        const c = await call('POST', '/api/Consent/create', { token: fx.clerk.token, body: { patientId: fx.patient.id, encounterId: fx.encounterId, consentType, status: 'Signed', signedByType: 'Patient', signedByName: 'Worklist Patient', patientHasCapacity: true } });
        assert.equal(c.status, 201, JSON.stringify(c.body));
    }

    const r = await call('GET', '/api/worklists/him', { token: fx.him.token });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assertPayloadShape(r.body);
    assert.equal(tileValue(r.body, 'unsigned'), 2, 'one clinical draft + one chart note draft, both > 48 h');
    assert.equal(tileValue(r.body, 'documents'), 1);
    assert.equal(tileValue(r.body, 'consents'), 1, 'only encounter 2 is missing consents now');
    assert.equal(tileValue(r.body, 'requests'), 0, 'no record requests in this fixture');
    const kinds = r.body.data.rows.map((x) => x.kind).sort();
    assert.deepEqual(kinds, ['chart_note', 'clinical_note']);
    const cn = r.body.data.rows.find((x) => x.kind === 'clinical_note');
    assert.equal(cn.id, fx.draftNote.id);
    assert.equal(cn.author, fx.md.name);
    assert.equal(cn.authorRole, 'physician');
    assert.ok(cn.ageMinutes > 48 * 60);
    const pcn = r.body.data.rows.find((x) => x.kind === 'chart_note');
    assert.equal(pcn.assignedProvider, fx.md.name);
    // No note content crosses this endpoint (HIM reads signed notes only elsewhere).
    assert.ok(!('content' in cn) && !('notesText' in pcn) && !('richText' in cn));

    const docs = await call('GET', '/api/worklists/him?tab=documents', { token: fx.him.token });
    assert.equal(docs.body.data.rows.length, 1);
    assert.equal(docs.body.data.rows[0].name, 'outside-records.txt');
    assert.equal(docs.body.data.rows[0].uploadedBy, fx.him.name);

    const consents = await call('GET', '/api/worklists/him?tab=consents', { token: fx.him.token });
    assert.equal(consents.body.data.rows.length, 1);
    assert.equal(consents.body.data.rows[0].id, fx.encounter2);
    assert.deepEqual(consents.body.data.rows[0].missing, ['General Treatment', 'HIPAA NPP']);

    assert.equal((await call('GET', '/api/worklists/him', { token: fx.admin.token })).status, 200);
    for (const u of [fx.lab, fx.rn, fx.md, fx.clerk, fx.pharm, fx.rad, fx.billing, fx.evs]) {
        assert.equal((await call('GET', '/api/worklists/him', { token: u.token })).status, 403, `${u.role} must not read the HIM queue`);
    }
    const prof = await call('GET', '/auth/profile', { token: fx.him.token });
    assert.equal((prof.body.data ?? prof.body.user ?? prof.body).landingRoute, '/app/him/queue');
});

// ----------------------------------------------------------------------------- 8. front desk
test('worklists: front-desk — registration clerk sees admissions today, appointments today, eligibility pending, consents missing; lab tech and nurse 403', async () => {
    const t = fx.tenant.tenantId;
    // Active coverage on the fixture patient with no eligibility check on file.
    await pool.query(
        `INSERT INTO patient_insurance (tenant_id, patient_id, rank, insurance_type, company_name, member_id, plan_type, status) VALUES ($1,$2,'primary','Commercial','Acme Health','MBR-1','PPO','active')`,
        [t, fx.patient.id],
    );

    const r = await call('GET', '/api/worklists/front-desk', { token: fx.clerk.token });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assertPayloadShape(r.body);
    assert.equal(tileValue(r.body, 'admissions'), 2, 'both fixture encounters were admitted today');
    assert.equal(tileValue(r.body, 'appointments'), 1);
    assert.equal(tileValue(r.body, 'eligibility'), 1);
    assert.equal(tileValue(r.body, 'consents'), 1, 'encounter 2 still lacks consents');
    const adm = r.body.data.rows.find((x) => x.id === fx.encounterId);
    assert.equal(adm.kind, 'admission');
    assert.equal(adm.admissionType, 'emergency');
    assert.equal(adm.attendingName, fx.md.name);
    assert.equal(adm.consentsMissing, 0);
    assert.equal(r.body.data.rows.find((x) => x.id === fx.encounter2).consentsMissing, 2);

    const appts = await call('GET', '/api/worklists/front-desk?tab=appointments', { token: fx.clerk.token });
    assert.equal(appts.body.data.rows.length, 1);
    assert.equal(appts.body.data.rows[0].id, fx.appointmentId);
    assert.equal(appts.body.data.rows[0].startTime, '09:00');
    assert.equal(appts.body.data.rows[0].providerName, fx.md.name);
    assert.equal(appts.body.data.rows[0].patientName, 'Worklist Patient');

    const elig = await call('GET', '/api/worklists/front-desk?tab=eligibility', { token: fx.clerk.token });
    assert.equal(elig.body.data.rows.length, 1);
    assert.equal(elig.body.data.rows[0].id, fx.patient.id);
    assert.equal(elig.body.data.rows[0].payer, 'Acme Health');
    assert.equal(elig.body.data.rows[0].memberId, 'MBR-1', 'registration holds billing.insurance');
    assert.equal(elig.body.data.rows[0].lastCheckedAt, null);
    // A recorded check (any outcome) clears the pending flag for 30 days.
    await pool.query(`INSERT INTO eligibility_checks (tenant_id, patient_id, insurance_slot, payer_name, status, created_by) VALUES ($1,$2,'primary','Acme Health','active',$3)`, [t, fx.patient.id, fx.clerk.id]);
    assert.equal(tileValue((await call('GET', '/api/worklists/front-desk', { token: fx.clerk.token })).body, 'eligibility'), 0);

    const consents = await call('GET', '/api/worklists/front-desk?tab=consents', { token: fx.clerk.token });
    assert.equal(consents.body.data.rows.length, 1);
    assert.equal(consents.body.data.rows[0].id, fx.encounter2);

    assert.equal((await call('GET', '/api/worklists/front-desk', { token: fx.admin.token })).status, 200, 'admin registers patients');
    for (const u of [fx.lab, fx.rn, fx.md, fx.him, fx.pharm, fx.rad, fx.billing, fx.evs, fx.quality]) {
        assert.equal((await call('GET', '/api/worklists/front-desk', { token: u.token })).status, 403, `${u.role} must not read the front-desk board`);
    }
    const prof = await call('GET', '/auth/profile', { token: fx.clerk.token });
    assert.equal((prof.body.data ?? prof.body.user ?? prof.body).landingRoute, '/app/front-desk');
});

// ------------------------------------------------------------------- acceptance: every landing
test('worklists: every seeded role lands on its portal or existing page (Accept B #1), housekeeping sees no patient identity (#3)', async () => {
    const expected = {
        admin: '/app/dashboard', physician: '/app/worklist/provider', nurse: '/app/worklist/nursing', charge_nurse: '/app/worklist/nursing',
        pharmacist: '/app/pharmacy/queue', lab_tech: '/app/lab/worklist', radiology_tech: '/app/imaging/worklist', him: '/app/him/queue',
        staff: '/app/front-desk', bed_manager: '/app/bed-board', billing: '/app/billing/denials', evs: '/app/operations/evs-queue', quality: '/app/quality/infection-dashboard',
    };
    const users = { admin: fx.admin, physician: fx.md, nurse: fx.rn, charge_nurse: fx.charge, pharmacist: fx.pharm, lab_tech: fx.lab, radiology_tech: fx.rad, him: fx.him, staff: fx.clerk, billing: fx.billing, evs: fx.evs, quality: fx.quality };
    users.bed_manager = await addUser(fx.tenant, 'bedsWl', 'bed_manager');
    for (const [role, u] of Object.entries(users)) {
        const prof = await call('GET', '/auth/profile', { token: u.token });
        assert.equal(prof.status, 200, role);
        assert.equal((prof.body.data ?? prof.body.user ?? prof.body).landingRoute, expected[role], `${role} landing route`);
    }
    // Housekeeping holds no portal permission at all; the unit view, which a bed manager can read,
    // withholds patient identity from any caller without patients.view (bed manager has it; evs does not reach it).
    assert.equal((await call('GET', '/api/worklists', { token: fx.evs.token })).body.data.length, 0);
    for (const path of ['lab', 'imaging', 'provider', 'nursing', 'unit', 'pharmacy', 'him', 'front-desk']) {
        assert.equal((await call('GET', `/api/worklists/${path}`, { token: fx.evs.token })).status, 403, `evs ${path}`);
    }
    const bm = await call('GET', '/api/worklists/unit', { token: users.bed_manager.token });
    assert.equal(bm.status, 200);
    assert.ok(bm.body.data.rows.some((x) => x.patientName), 'bed manager (patients.view) sees names on the unit view');
});

// ----------------------------------------------------------------- review fixes (2026-12-08)
test('worklists: tenant isolation — a second tenant sees none of the fixture rows on any portal', async () => {
    const t2 = await newTenant('wlIso');
    const u = {
        lab: await addUser(t2, 'labIso', 'lab_tech'), rad: await addUser(t2, 'radIso', 'radiology_tech'), md: await addUser(t2, 'mdIso', 'physician'),
        rn: await addUser(t2, 'rnIso', 'nurse'), charge: await addUser(t2, 'chIso', 'charge_nurse'), pharm: await addUser(t2, 'rxIso', 'pharmacist'),
        him: await addUser(t2, 'himIso', 'him'), clerk: await addUser(t2, 'regIso', 'staff'),
    };
    const zero = async (path, token) => {
        const r = await call('GET', path, { token });
        assert.equal(r.status, 200, path);
        assert.deepEqual(r.body.data.rows, [], `${path} must be empty for another tenant`);
        for (const tl of r.body.data.tiles) assert.equal(tl.value, 0, `${path} tile ${tl.key}`);
    };
    await zero('/api/worklists/lab?status=all', u.lab.token);
    await zero('/api/worklists/lab?status=resulted_today', u.lab.token);
    await zero('/api/worklists/imaging?status=all', u.rad.token);
    for (const tab of ['patients', 'notes', 'results', 'cosign']) await zero(`/api/worklists/provider?tab=${tab}`, u.md.token);
    await zero('/api/worklists/nursing', u.rn.token);
    // Unit view with the other tenant's ward id is ignored (falls back to own wards: none).
    const unit = await call('GET', `/api/worklists/unit?wardId=${fx.ward.id}`, { token: u.charge.token });
    assert.equal(unit.status, 200);
    assert.deepEqual(unit.body.data.rows, []);
    assert.notEqual(unit.body.data.ward?.id, fx.ward.id);
    for (const tab of ['verify', 'alerts', 'medrec', 'discharge']) await zero(`/api/worklists/pharmacy?tab=${tab}`, u.pharm.token);
    for (const tab of ['unsigned', 'documents', 'consents', 'requests']) await zero(`/api/worklists/him?tab=${tab}`, u.him.token);
    for (const tab of ['admissions', 'appointments', 'eligibility', 'consents']) await zero(`/api/worklists/front-desk?tab=${tab}`, u.clerk.token);
    // Unauthenticated callers are refused outright.
    assert.equal((await call('GET', '/api/worklists/lab')).status, 401);
});

test('worklists: a registration-time (patient-level) consent satisfies the encounter requirement for HIM and front desk', async () => {
    // Encounter 2 is missing both consents. Sign them at patient level (no encounterId), as the front desk does at registration.
    for (const consentType of ['General Treatment', 'HIPAA NPP']) {
        const c = await call('POST', '/api/Consent/create', { token: fx.clerk.token, body: { patientId: fx.patient2.id, consentType, status: 'Signed', signedByType: 'Patient', signedByName: 'Other Bed', patientHasCapacity: true } });
        assert.equal(c.status, 201, JSON.stringify(c.body));
    }
    assert.equal(tileValue((await call('GET', '/api/worklists/him', { token: fx.him.token })).body, 'consents'), 0);
    assert.deepEqual((await call('GET', '/api/worklists/him?tab=consents', { token: fx.him.token })).body.data.rows, []);
    const fd = await call('GET', '/api/worklists/front-desk', { token: fx.clerk.token });
    assert.equal(tileValue(fd.body, 'consents'), 0);
    assert.equal(fd.body.data.rows.find((x) => x.id === fx.encounter2).consentsMissing, 0);
    // An errored eligibility check does not clear "pending".
    await pool.query(`DELETE FROM eligibility_checks WHERE patient_id = $1`, [fx.patient.id]);
    await pool.query(`INSERT INTO eligibility_checks (tenant_id, patient_id, insurance_slot, payer_name, status, created_by) VALUES ($1,$2,'primary','Acme Health','error',$3)`, [fx.tenant.tenantId, fx.patient.id, fx.clerk.id]);
    assert.equal(tileValue((await call('GET', '/api/worklists/front-desk', { token: fx.clerk.token })).body, 'eligibility'), 1);
});

test('worklists: lab in-progress and imaging in-progress / awaiting-read tabs populate as orders move', async () => {
    // Collect the open lab order: it leaves "to collect" and appears under "in progress".
    assert.equal((await call('POST', `/lab-orders/${fx.labOrder.id}/collect`, { token: fx.lab.token, body: {} })).status, 200);
    const inProg = await call('GET', '/api/worklists/lab?status=in_progress', { token: fx.lab.token });
    assert.ok(inProg.body.data.rows.some((x) => x.id === fx.labOrder.id && x.status === 'Collected'));
    assert.equal(tileValue(inProg.body, 'to_collect'), 0);
    // 2: this order just collected, plus labOrder2 (Phase C: still 'In Progress' — its only result is
    // an unverified preliminary).
    assert.equal(tileValue(inProg.body, 'in_progress'), 2);
    assert.ok(!(await call('GET', '/api/worklists/lab?status=to_collect', { token: fx.lab.token })).body.data.rows.some((x) => x.id === fx.labOrder.id));

    // Imaging: acknowledging keeps the study in the "ordered" bucket (Scheduled); a performed study with
    // no report sits under "awaiting read"; a final report removes it from every open tab.
    assert.equal((await call('PUT', `/api/Radiology/order/${fx.radOrder.id}/acknowledge`, { token: fx.rn.token, body: {} })).status, 200);
    let r = await call('GET', '/api/worklists/imaging?status=ordered', { token: fx.rad.token });
    assert.equal(r.body.data.rows.find((x) => x.id === fx.radOrder.id)?.status, 'Scheduled');
    await pool.query(`UPDATE radiology_orders SET status = 'In Progress', performed_at = now() WHERE id = $1`, [fx.radOrder.id]);
    r = await call('GET', '/api/worklists/imaging?status=awaiting_read', { token: fx.rad.token });
    assert.ok(r.body.data.rows.some((x) => x.id === fx.radOrder.id), 'performed study awaits a read');
    assert.equal(tileValue(r.body, 'awaiting_read'), 1);
    assert.equal(tileValue(r.body, 'in_progress'), 0, 'performed studies are not "in progress"');
    const fin = await call('PUT', `/api/Radiology/order/${fx.radOrder.id}/result`, { token: fx.md.token, body: { impression: 'No acute intracranial abnormality.', findings: 'Normal study.', status: 'Final' } });
    assert.ok(fin.status === 200, JSON.stringify(fin.body));
    r = await call('GET', '/api/worklists/imaging?status=all', { token: fx.rad.token });
    assert.ok(!r.body.data.rows.some((x) => x.id === fx.radOrder.id), 'final studies leave the open list');
    // Payload truncation flag is present and false on small lists.
    assert.equal(r.body.data.truncated, false);
});

// ----------------------------------------------------- 12. nursing: department → wards (Phase D2)
// Last in the file: it admits a third patient and adds orders, which the count-based tests above
// would otherwise see.
test('worklists: nursing — a nurse with no assignment is scoped to her department\'s wards; ?unit= outside them is refused unless she holds beds.manage; results inbox follows the same scope', async () => {
    const tk = fx.admin.token;
    // A second ward with its own admitted patient, outside the department under test.
    const wardB = (await call('POST', '/Wards/CreateWard', { token: tk, body: { name: `W-B-${suffix}` } })).body.data;
    const roomB = (await call('POST', '/Rooms/CreateRoom', { token: tk, body: { wardId: wardB.id, roomNumber: '201' } })).body.data;
    const bedB = (await call('POST', '/Beds/CreateBed', { token: tk, body: { roomId: roomB.id, bedLabel: 'A' } })).body.data;
    const p3 = (await call('POST', '/Patient/createPatient', { token: tk, body: { firstName: 'WardB', lastName: 'Patient', dOB: '1965-01-02', sex: 'F' } })).body.data;
    const adm3 = await call('POST', '/api/admissions', { token: tk, body: { patientId: p3.id, bedId: bedB.id, admissionType: 'elective', diagnosis: 'Hip replacement' } });
    assert.equal(adm3.status, 201, JSON.stringify(adm3.body));

    // Department covering ward A only; a ward from nowhere is rejected.
    const bad = await call('POST', '/api/departments', { token: tk, body: { name: `Nursing-bad-${suffix}`, type: 'nursing', wardIds: ['not-a-ward'] } });
    assert.equal(bad.status, 400, JSON.stringify(bad.body));
    const dept = await call('POST', '/api/departments', { token: tk, body: { name: `Nursing-A-${suffix}`, type: 'nursing', wardIds: [fx.ward.id] } });
    assert.equal(dept.status, 201, JSON.stringify(dept.body));
    assert.deepEqual(dept.body.data.wardIds, [fx.ward.id]);
    assert.ok((await call('GET', '/api/departments', { token: tk })).body.data.some((d) => d.id === dept.body.data.id && d.wardIds[0] === fx.ward.id), 'listing carries wardIds');

    const rnDept = await addUser(fx.tenant, 'rnDeptWl', 'nurse');
    assert.equal((await call('PUT', `/auth/users/${rnDept.id}`, { token: tk, body: { departmentId: dept.body.data.id } })).status, 200);

    // No staffing assignment → department wards: both ward-A patients, never the ward-B one.
    const r = await call('GET', '/api/worklists/nursing', { token: rnDept.token });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assertPayloadShape(r.body);
    assert.equal(r.body.data.scope, 'department');
    assert.deepEqual(r.body.data.wardIds, [fx.ward.id]);
    assert.equal(r.body.data.department.name, `Nursing-A-${suffix}`);
    assert.equal(r.body.data.canViewAnyWard, false);
    assert.deepEqual(r.body.data.wards.map((w) => w.id), [fx.ward.id], 'the unit selector offers only the department\'s wards');
    assert.deepEqual(r.body.data.rows.map((x) => x.patientId).sort(), [fx.patient.id, fx.patient2.id].sort());
    assert.equal(tileValue(r.body, 'patients'), 2);

    // Asking for the other ward is refused for a staff nurse; her own ward is fine (scope 'unit').
    const out = await call('GET', `/api/worklists/nursing?unit=${wardB.id}`, { token: rnDept.token });
    assert.equal(out.status, 403, JSON.stringify(out.body));
    assert.equal(out.body.code, 'UNIT_OUT_OF_SCOPE');
    const own = await call('GET', `/api/worklists/nursing?unit=${fx.ward.id}`, { token: rnDept.token });
    assert.equal(own.body.data.scope, 'unit');
    assert.equal(own.body.data.rows.length, 2);

    // The results inbox inherits the chain: the fixture's critical (ward A) is visible, and the
    // payload says the department scope applied. A critical on ward B stays out.
    const labB = await call('POST', '/lab-orders', { token: fx.md.token, body: { patientId: p3.id, encounterId: adm3.body.data.encounter.id, labTests: [{ name: 'BMP' }] } });
    await call('POST', `/lab-orders/${labB.body.data.id}/collect`, { token: fx.lab.token, body: {} });
    const critB = await call('POST', `/lab-orders/${labB.body.data.id}/results`, { token: fx.lab.token, body: { results: [{ testName: 'BMP', testCode: 'K', valueNum: 6.9, unit: 'mmol/L', refLow: 3.5, refHigh: 5.1 }] } });
    assert.equal(critB.status, 201, JSON.stringify(critB.body));
    const inbox = await call('GET', '/api/worklists/results?tab=critical', { token: rnDept.token });
    assert.equal(inbox.status, 200, JSON.stringify(inbox.body));
    assert.equal(inbox.body.data.scope, 'department');
    assert.ok(inbox.body.data.rows.every((x) => x.patientId !== p3.id), 'ward-B critical is outside the department');
    assert.ok(inbox.body.data.rows.some((x) => x.patientId === fx.patient.id), 'ward-A critical is in scope');
    assert.equal((await call('GET', `/api/worklists/results?tab=critical&unit=${wardB.id}`, { token: rnDept.token })).status, 403);

    // The charge nurse (beds.manage) in the same department may look across wards.
    assert.equal((await call('PUT', `/auth/users/${fx.charge.id}`, { token: tk, body: { departmentId: dept.body.data.id } })).status, 200);
    // fx.charge is charge_nurse_id on today's ward-A assignment (nursing test above) → the 'charge'
    // step applies before the department step; she still sees every ward in the selector.
    const chargeDept = await call('GET', '/api/worklists/nursing', { token: fx.charge.token });
    assert.equal(chargeDept.body.data.scope, 'charge');
    assert.deepEqual(chargeDept.body.data.wardIds, [fx.ward.id]);
    assert.equal(chargeDept.body.data.canViewAnyWard, true);
    assert.ok(chargeDept.body.data.wards.length >= 2, 'every ward is offered to a charge nurse');
    const chargeB = await call('GET', `/api/worklists/nursing?unit=${wardB.id}`, { token: fx.charge.token });
    assert.equal(chargeB.status, 200, JSON.stringify(chargeB.body));
    assert.equal(chargeB.body.data.scope, 'unit');
    assert.deepEqual(chargeB.body.data.rows.map((x) => x.patientId), [p3.id]);

    // A department with no wards behaves like no department: everything (3 patients now).
    const floatDept = await call('POST', '/api/departments', { token: tk, body: { name: `Float-${suffix}`, type: 'nursing' } });
    const rnFloat = await addUser(fx.tenant, 'rnFloatWl', 'nurse');
    await call('PUT', `/auth/users/${rnFloat.id}`, { token: tk, body: { departmentId: floatDept.body.data.id } });
    const all = await call('GET', '/api/worklists/nursing', { token: rnFloat.token });
    assert.equal(all.body.data.scope, 'all');
    assert.equal(all.body.data.rows.length, 3);

    // Widening the department to ward B (PUT) widens the nurse's list on the next request.
    const widen = await call('PUT', `/api/departments/${dept.body.data.id}`, { token: tk, body: { wardIds: [fx.ward.id, wardB.id] } });
    assert.equal(widen.status, 200, JSON.stringify(widen.body));
    assert.deepEqual(widen.body.data.wardIds, [fx.ward.id, wardB.id]);
    const wider = await call('GET', '/api/worklists/nursing', { token: rnDept.token });
    assert.equal(wider.body.data.rows.length, 3);
    assert.equal((await call('GET', `/api/worklists/nursing?unit=${wardB.id}`, { token: rnDept.token })).status, 200);
    // Only a facility administrator edits departments.
    assert.equal((await call('PUT', `/api/departments/${dept.body.data.id}`, { token: rnDept.token, body: { wardIds: [] } })).status, 403);

    // Hardening: the critical-results worklist and the dashboard strip follow the same scope.
    await call('PUT', `/api/departments/${dept.body.data.id}`, { token: tk, body: { wardIds: [fx.ward.id] } });
    const critList = await call('GET', '/lab-results/critical', { token: rnDept.token });
    assert.equal(critList.status, 200, JSON.stringify(critList.body));
    assert.ok(critList.body.data.every((x) => x.patientId !== p3.id), 'ward-B critical hidden from the department nurse');
    assert.equal((await call('GET', `/lab-results/critical?unitId=${wardB.id}`, { token: rnDept.token })).status, 403, 'unitId outside the department is refused');
    const dash = await call('GET', '/dashboard/ipd', { token: rnDept.token });
    assert.equal(dash.status, 200, JSON.stringify(dash.body));
    assert.ok(dash.body.data.criticalResults.every((x) => x.patientId !== p3.id), 'dashboard criticals scoped too');
    assert.ok((await call('GET', '/dashboard/ipd', { token: fx.admin.token })).body.data.criticalResults.some((x) => x.patientId === p3.id), 'a non-nursing role still sees the facility');

    // Hardening: a charge nurse listed as charge_nurse_id today (no beds of her own) is scoped to that ward.
    const chargeOnly = await addUser(fx.tenant, 'chOnlyWl', 'charge_nurse');
    await pool.query(`INSERT INTO staffing_assignments (tenant_id, ward_id, assignment_date, shift, charge_nurse_id) VALUES ($1,$2,CURRENT_DATE - $4::int,$3,$5)`, [fx.tenant.tenantId, wardB.id, currentShift(), assignmentDateOffset(), chargeOnly.id]);
    const charging = await call('GET', '/api/worklists/nursing', { token: chargeOnly.token });
    assert.equal(charging.body.data.scope, 'charge', JSON.stringify(charging.body.data));
    assert.deepEqual(charging.body.data.rows.map((x) => x.patientId), [p3.id]);

    // Hardening: deleting a ward drops it from every department, so its nurses are not scoped to nothing.
    const wardC = (await call('POST', '/Wards/CreateWard', { token: tk, body: { name: `W-C-${suffix}` } })).body.data;
    await call('PUT', `/api/departments/${dept.body.data.id}`, { token: tk, body: { wardIds: [wardC.id] } });
    assert.equal((await call('DELETE', `/Wards/deleteWardById/${wardC.id}`, { token: tk })).status, 200);
    assert.deepEqual((await call('GET', '/api/departments', { token: tk })).body.data.find((d) => d.id === dept.body.data.id).wardIds, []);
    assert.equal((await call('GET', '/api/worklists/nursing', { token: rnDept.token })).body.data.scope, 'all', 'no live wards left → everything, not nothing');
});
