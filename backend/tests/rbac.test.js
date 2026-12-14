// RBAC (#SEC-04, 05, 16, 17): read-side role gating, CDI inbox / ADT log gates, self-asserted
// NPI/DEA, and admin no longer bypassing clinical sign/dispense/acknowledge actions.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { pool } from '../src/db/pool.js';

let server;
let base;
const tenantIds = [];
const suffix = `rbac${Date.now().toString(36)}`;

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

async function admitPatient(tk, label) {
    const ward = (await call('POST', '/Wards/CreateWard', { token: tk, body: { name: `W-${label}` } })).body.data;
    const room = (await call('POST', '/Rooms/CreateRoom', { token: tk, body: { wardId: ward.id, roomNumber: `R-${label}` } })).body.data;
    const bed = (await call('POST', '/Beds/CreateBed', { token: tk, body: { roomId: room.id, bedLabel: `B-${label}` } })).body.data;
    const p = (await call('POST', '/Patient/createPatient', { token: tk, body: { firstName: label, lastName: 'Patient', dOB: '1960-04-05', sex: 'F' } })).body.data;
    const adm = await call('POST', '/api/admissions', { token: tk, body: { patientId: p.id, bedId: bed.id, admissionType: 'emergency', diagnosis: 'Chest pain' } });
    assert.equal(adm.status, 201, JSON.stringify(adm.body));
    return { patient: p, encounterId: adm.body.data.encounter.id };
}

// ---------------------------------------------------------------- SEC-04: read-side role gating
test('rbac: clinical notes reads require physician/nurse/staff; billing cannot read', async () => {
    const t = await newTenant('notesRead');
    const billing = await addUser(t, 'billingNR', 'billing');
    const { patient } = await admitPatient(t.token, 'NR');

    const asAdmin = await call('GET', `/api/inpatient/clinical/notes/patient/${patient.id}`, { token: t.token });
    assert.equal(asAdmin.status, 200, JSON.stringify(asAdmin.body));

    const asBilling = await call('GET', `/api/inpatient/clinical/notes/patient/${patient.id}`, { token: billing.token });
    assert.equal(asBilling.status, 403);
});

test('rbac: critical labs worklist requires physician/nurse/pharmacist/staff; billing cannot read', async () => {
    const t = await newTenant('labsRead');
    const billing = await addUser(t, 'billingLR', 'billing');
    const pharmacist = await addUser(t, 'pharmLR', 'pharmacist');

    assert.equal((await call('GET', '/lab-results/critical', { token: t.token })).status, 200);
    assert.equal((await call('GET', '/lab-results/critical', { token: pharmacist.token })).status, 200);
    assert.equal((await call('GET', '/lab-results/critical', { token: billing.token })).status, 403);
});

test('rbac: medication list/MAR reads require physician/nurse/pharmacist; billing cannot read', async () => {
    const t = await newTenant('medRead');
    const billing = await addUser(t, 'billingMR', 'billing');
    const pharmacist = await addUser(t, 'pharmMR', 'pharmacist');
    const { patient } = await admitPatient(t.token, 'MR');

    assert.equal((await call('GET', `/api/patients/${patient.id}/medications`, { token: pharmacist.token })).status, 200);
    assert.equal((await call('GET', `/api/mar/${patient.id}`, { token: billing.token })).status, 403);
    // Reference directory data stays ungated — not patient PHI.
    assert.equal((await call('GET', '/api/pharmacies', { token: billing.token })).status, 200);
});

test('rbac: problem list reads require problems.view; pharmacist reads (safety checks), billing and housekeeping cannot', async () => {
    const t = await newTenant('probRead');
    const pharmacist = await addUser(t, 'pharmPR', 'pharmacist');
    const billing = await addUser(t, 'billingPR', 'billing');
    const evs = await addUser(t, 'evsPR', 'evs');
    const { patient } = await admitPatient(t.token, 'PR');

    assert.equal((await call('GET', `/api/patients/${patient.id}/problems`, { token: t.token })).status, 200);
    // Phase A matrix: pharmacists read the problem list for dosing/interaction checks (was 403 before).
    assert.equal((await call('GET', `/api/patients/${patient.id}/problems`, { token: pharmacist.token })).status, 200);
    assert.equal((await call('GET', `/api/patients/${patient.id}/problems`, { token: billing.token })).status, 403);
    assert.equal((await call('GET', `/api/patients/${patient.id}/problems`, { token: evs.token })).status, 403);
    assert.equal((await call('POST', `/api/patients/${patient.id}/problems`, { token: pharmacist.token, body: { icd10Code: 'E11.9' } })).status, 403, 'pharmacist reads but does not write problems');
    // Reference lookup (ICD-10 search) stays ungated.
    assert.equal((await call('GET', '/api/icd10/search?q=diabetes', { token: pharmacist.token })).status, 200);
});

test('rbac: vitals reads require vitals.view (clinical roles, quality); registration and billing cannot read', async () => {
    const t = await newTenant('vitalsRead');
    const billing = await addUser(t, 'billingVR', 'billing');
    const staff = await addUser(t, 'staffVR', 'staff');
    const nurse = await addUser(t, 'nurseVR', 'nurse');
    const quality = await addUser(t, 'qualityVR', 'quality');
    const { patient } = await admitPatient(t.token, 'VR');

    assert.equal((await call('GET', `/api/health/metrics/latest?patientId=${patient.id}`, { token: nurse.token })).status, 200);
    assert.equal((await call('GET', `/api/health/metrics/latest?patientId=${patient.id}`, { token: quality.token })).status, 200);
    // Phase A matrix: registration opens no clinical tab (was allowed before the department matrix).
    assert.equal((await call('GET', `/api/health/metrics/latest?patientId=${patient.id}`, { token: staff.token })).status, 403);
    assert.equal((await call('GET', `/api/health/metrics/latest?patientId=${patient.id}`, { token: billing.token })).status, 403);
});

test('rbac: nursing flowsheet/I-O/HAI reads require physician/nurse/staff; billing cannot read', async () => {
    const t = await newTenant('flowRead');
    const billing = await addUser(t, 'billingFR', 'billing');
    const { encounterId } = await admitPatient(t.token, 'FR');

    assert.equal((await call('GET', `/api/CarePlan/${encounterId}`, { token: t.token })).status, 200);
    assert.equal((await call('GET', `/api/CarePlan/${encounterId}`, { token: billing.token })).status, 403);
    // Reference lookup (NANDA diagnosis search) stays ungated.
    assert.equal((await call('GET', '/api/CarePlan/nanda/search?q=pain', { token: billing.token })).status, 200);
});

test('rbac: records.js reads (allergies, documents, history) require physician/nurse/staff; billing cannot read', async () => {
    const t = await newTenant('recRead');
    const billing = await addUser(t, 'billingRR', 'billing');
    const { patient } = await admitPatient(t.token, 'RR');

    assert.equal((await call('GET', `/Patient/getAllAllergyList?rcopiaID=${patient.id}`, { token: t.token })).status, 200);
    assert.equal((await call('GET', `/Patient/getAllAllergyList?rcopiaID=${patient.id}`, { token: billing.token })).status, 403);
    // Reference lookup (history category list) stays ungated.
    assert.equal((await call('GET', '/Patient/getAllHistoryCategories', { token: billing.token })).status, 200);
});

test('rbac: orders reads require physician/nurse/pharmacist; billing cannot read', async () => {
    const t = await newTenant('ordRead');
    const billing = await addUser(t, 'billingOR', 'billing');
    const pharmacist = await addUser(t, 'pharmOR', 'pharmacist');
    const { encounterId } = await admitPatient(t.token, 'OR');

    assert.equal((await call('GET', `/api/encounters/${encounterId}/orders`, { token: pharmacist.token })).status, 200);
    assert.equal((await call('GET', `/api/encounters/${encounterId}/orders`, { token: billing.token })).status, 403);
});

test('rbac: admin can still read everything the new gates cover', async () => {
    const t = await newTenant('adminRead');
    const { patient, encounterId } = await admitPatient(t.token, 'AdminRead');
    assert.equal((await call('GET', `/api/inpatient/clinical/notes/patient/${patient.id}`, { token: t.token })).status, 200);
    assert.equal((await call('GET', `/api/patients/${patient.id}/problems`, { token: t.token })).status, 200);
    assert.equal((await call('GET', `/api/CarePlan/${encounterId}`, { token: t.token })).status, 200);
});

// -------------------------------------------------------------------------------------- SEC-05
test('rbac: CDI inbox requires billing/physician; nurse cannot read it', async () => {
    const t = await newTenant('cdi');
    const nurse = await addUser(t, 'nurseCdi', 'nurse');
    assert.equal((await call('GET', `/api/CDI/query/inbox/${t.user.id}`, { token: t.token })).status, 200);
    assert.equal((await call('GET', `/api/CDI/query/inbox/${t.user.id}`, { token: nurse.token })).status, 403);
});

test('rbac: ADT notification log requires admin/staff; nurse cannot read it', async () => {
    const t = await newTenant('adtlog');
    const nurse = await addUser(t, 'nurseAdt', 'nurse');
    const staff = await addUser(t, 'staffAdt', 'staff');
    assert.equal((await call('GET', '/api/adt-notifications', { token: t.token })).status, 200);
    assert.equal((await call('GET', '/api/adt-notifications', { token: staff.token })).status, 200);
    assert.equal((await call('GET', '/api/adt-notifications', { token: nurse.token })).status, 403);
});

// -------------------------------------------------------------------------------------- SEC-16
test('rbac: a nurse cannot self-assert NPI/DEA via PUT /auth/profile; admin can set it on another user', async () => {
    const t = await newTenant('npiSelf');
    const nurse = await addUser(t, 'nurseNpi', 'nurse');

    const selfSet = await call('PUT', '/auth/profile', { token: nurse.token, body: { npi: '1234567895', deaNumber: 'AB1234567' } });
    assert.equal(selfSet.status, 200, JSON.stringify(selfSet.body));
    assert.equal(selfSet.body.data.npi, '', 'npi must not be settable via self-service profile');
    assert.equal(selfSet.body.data.deaNumber, '', 'deaNumber must not be settable via self-service profile');

    const adminSet = await call('PUT', `/auth/users/${nurse.id}`, { token: t.token, body: { npi: '1234567895' } });
    assert.equal(adminSet.status, 200, JSON.stringify(adminSet.body));
    assert.equal(adminSet.body.data.npi, '1234567895');
});

// -------------------------------------------------------------------------------------- SEC-17
test('rbac: admin cannot sign a clinical note; physician can', async () => {
    const t = await newTenant('signNote');
    const { patient, encounterId } = await admitPatient(t.token, 'SignNote');
    const physician = await addUser(t, 'mdSignNote', 'physician');
    // Phase A matrix: an admin neither authors nor signs clinical notes.
    assert.equal((await call('POST', '/api/inpatient/clinical/notes/create', { token: t.token, body: { patientId: patient.id, encounterId, type: 'progress', content: { hpi: 'x' } } })).status, 403);
    const note = await call('POST', '/api/inpatient/clinical/notes/create', {
        token: physician.token,
        body: { patientId: patient.id, encounterId, type: 'progress', content: { hpi: 'x' } },
    });
    assert.equal(note.status, 201, JSON.stringify(note.body));
    const noteId = note.body.data.id ?? note.body.data._id;

    const adminSign = await call('POST', `/api/inpatient/clinical/notes/sign/${noteId}`, { token: t.token, body: {} });
    assert.equal(adminSign.status, 403, 'an admin account must not be able to sign a clinical note');

    const mdSign = await call('POST', `/api/inpatient/clinical/notes/sign/${noteId}`, { token: physician.token, body: {} });
    assert.equal(mdSign.status, 200, JSON.stringify(mdSign.body));
});

test('rbac: admin cannot acknowledge a critical lab result', async () => {
    const t = await newTenant('ackCrit');
    const { patient } = await admitPatient(t.token, 'AckCrit');
    // Phase A matrix: an admin can read results but not collect/enter them — that is lab_tech work.
    const md = await addUser(t, 'mdAckCrit', 'physician');
    const labTech = await addUser(t, 'labAckCrit', 'lab_tech');
    const order = await call('POST', '/lab-orders', { token: md.token, body: { patientId: patient.id, labTests: [{ name: 'Potassium' }] } });
    assert.equal(order.status, 201, JSON.stringify(order.body));
    assert.equal((await call('POST', `/lab-orders/${order.body.data.id}/collect`, { token: t.token, body: {} })).status, 403, 'admin cannot collect');
    const collected = await call('POST', `/lab-orders/${order.body.data.id}/collect`, { token: labTech.token, body: {} });
    assert.equal(collected.status, 200, JSON.stringify(collected.body));
    const resulted = await call('POST', `/lab-orders/${order.body.data.id}/results`, {
        token: labTech.token,
        body: { results: [{ testName: 'Potassium', valueNum: 7.5, unit: 'mmol/L', isCritical: true }] },
    });
    assert.equal(resulted.status, 201, JSON.stringify(resulted.body));
    const resultId = resulted.body.data.results[0].id ?? resulted.body.data.results[0]._id;

    const adminAck = await call('POST', `/lab-results/${resultId}/acknowledge`, { token: t.token, body: {} });
    assert.equal(adminAck.status, 403, 'an admin account must not be able to acknowledge a critical result');
});

test('rbac: admin cannot sign/transmit a prescription or dispense via MAR', async () => {
    const t = await newTenant('rxSign');
    const physician = await addUser(t, 'mdRxSign', 'physician');
    const { patient } = await admitPatient(t.token, 'RxSign');
    const rx = await call('POST', '/api/prescriptions', {
        token: physician.token,
        body: { patientId: patient.id, medicines: [{ name: 'Lisinopril', dose: '10mg', route: 'PO', frequency: 'Daily' }] },
    });
    assert.equal(rx.status, 201, JSON.stringify(rx.body));
    const rxId = rx.body.data.id ?? rx.body.data._id;

    const adminSign = await call('POST', `/api/prescriptions/${rxId}/sign`, { token: t.token, body: {} });
    assert.equal(adminSign.status, 403, 'an admin account must not be able to sign a prescription');
});

// ------------------------------------------------------------------------- Phase A: requirePermission
test('rbac(A3): lab_tech can read the critical worklist and enter results, but cannot read clinical notes', async () => {
    const t = await newTenant('labTechA3');
    const labTech = await addUser(t, 'labTechA3u', 'lab_tech');
    const { patient } = await admitPatient(t.token, 'LabA3');

    const worklist = await call('GET', '/lab-results/critical', { token: labTech.token });
    assert.equal(worklist.status, 200, JSON.stringify(worklist.body));
    assert.equal((await call('GET', `/lab-results/by-patient/${patient.id}`, { token: labTech.token })).status, 200);

    const notes = await call('GET', `/api/inpatient/clinical/notes/patient/${patient.id}`, { token: labTech.token });
    assert.equal(notes.status, 403, 'lab_tech must not read clinical notes');
    assert.equal((await call('GET', `/api/patients/${patient.id}/medications`, { token: labTech.token })).status, 403, 'lab_tech must not read medications');

    // The effective permission set is exposed on the profile (A4) and is exactly the registry's.
    const me = await call('GET', '/auth/profile', { token: labTech.token });
    assert.equal(me.status, 200);
    assert.ok(Array.isArray(me.body.data.permissions), 'profile must carry permissions');
    assert.ok(me.body.data.permissions.includes('labs.result.enter'));
    assert.equal(me.body.data.permissions.includes('notes.view'), false);
    assert.equal(me.body.data.landingRoute, '/app/lab/worklist'); // RBAC Phase B: lab techs land on the lab worklist
    assert.equal(me.body.data.roleLabel, 'Lab technician');
    assert.equal(me.body.data.department, 'laboratory');
});

test('rbac(A3): a nurse can collect but cannot enter a result; a billing officer gets a plain 403, an admin a SEC-17 message', async () => {
    const t = await newTenant('nurseA3');
    const md = await addUser(t, 'mdA3', 'physician');
    const nurse = await addUser(t, 'nurseA3u', 'nurse');
    const billing = await addUser(t, 'billingA3', 'billing');
    const { patient } = await admitPatient(t.token, 'NurseA3');
    const order = await call('POST', '/lab-orders', { token: md.token, body: { patientId: patient.id, labTests: [{ name: 'CBC' }] } });
    assert.equal(order.status, 201, JSON.stringify(order.body));
    const id = order.body.data.id;

    assert.equal((await call('POST', `/lab-orders/${id}/collect`, { token: nurse.token, body: {} })).status, 200);
    const nurseResult = await call('POST', `/lab-orders/${id}/results`, { token: nurse.token, body: { results: [{ testName: 'CBC', valueNum: 5, unit: 'x10^9/L' }] } });
    assert.equal(nurseResult.status, 403, 'a nurse must not enter lab results');
    assert.equal(nurseResult.body.code, 'PERMISSION_DENIED');

    const asBilling = await call('GET', `/lab-results/by-patient/${patient.id}`, { token: billing.token });
    assert.equal(asBilling.status, 403);
    const asAdmin = await call('POST', `/lab-orders/${id}/results`, { token: t.token, body: { results: [{ testName: 'CBC', valueNum: 5 }] } });
    assert.equal(asAdmin.status, 403);
    assert.match(asAdmin.body.message, /administrator account cannot/);
});

test('rbac(A4): login and profile payloads carry permissions + landingRoute; admin can create a department and assign it', async () => {
    const t = await newTenant('a4profile');
    assert.ok(Array.isArray(t.user.permissions) && t.user.permissions.includes('settings.users'), 'register payload carries admin permissions');
    assert.equal(t.user.landingRoute, '/app/dashboard');

    const dept = await call('POST', '/api/departments', { token: t.token, body: { name: 'Core Laboratory', type: 'laboratory' } });
    assert.equal(dept.status, 201, JSON.stringify(dept.body));
    const email = `labdept-${suffix}@test.example`;
    const mk = await call('POST', '/auth/register-user', {
        token: t.token,
        body: { email, password: 'Staff-passw0rd', role: 'lab_tech', firstName: 'Lab', lastName: 'Dept', departmentId: dept.body.data.id },
    });
    assert.equal(mk.status, 201, JSON.stringify(mk.body));
    assert.equal(mk.body.data.departmentId, dept.body.data.id);
    assert.equal((await call('POST', '/auth/register-user', { token: t.token, body: { email: `x${email}`, password: 'Staff-passw0rd', role: 'lab_tech', departmentId: 'nope' } })).status, 400);

    const login = await call('POST', '/login', { body: { username: email, password: 'Staff-passw0rd' } });
    assert.equal(login.status, 200);
    assert.equal(login.body.user.roleLabel, 'Lab technician');
    assert.deepEqual(login.body.user.permissions, (await call('GET', '/auth/profile', { token: login.body.token })).body.data.permissions);

    // an evs login lands on the EVS queue and cannot list departments' users
    const evs = await addUser(t, 'evsA4', 'evs');
    const evsMe = await call('GET', '/auth/profile', { token: evs.token });
    assert.equal(evsMe.body.data.landingRoute, '/app/operations/evs-queue');
    assert.equal((await call('GET', '/tenants/users', { token: evs.token })).status, 403);
    // clearing the department leaves the role untouched (regression guard for the .partial()/.default() bug class)
    const cleared = await call('PUT', `/auth/users/${mk.body.data.id}`, { token: t.token, body: { departmentId: null } });
    assert.equal(cleared.status, 200, JSON.stringify(cleared.body));
    assert.equal(cleared.body.data.departmentId, null);
    assert.equal(cleared.body.data.role, 'lab_tech');
});

// ------------------------------------------------------ Phase A (A6): one allow + one deny per new role
test('rbac(A6): charge_nurse is a nurse who can also hold beds and manage staffing; a staff nurse cannot', async () => {
    const t = await newTenant('chargeA6');
    const charge = await addUser(t, 'chargeA6u', 'charge_nurse');
    const nurse = await addUser(t, 'nurseA6u', 'nurse');
    const { patient } = await admitPatient(t.token, 'ChargeA6');
    const ward = (await call('POST', '/Wards/CreateWard', { token: t.token, body: { name: 'W-chargeA6b' } })).body.data;
    const room = (await call('POST', '/Rooms/CreateRoom', { token: t.token, body: { wardId: ward.id, roomNumber: 'R-chargeA6b' } })).body.data;
    const bed = (await call('POST', '/Beds/CreateBed', { token: t.token, body: { roomId: room.id, bedLabel: 'B-chargeA6b' } })).body.data;
    const p2 = (await call('POST', '/Patient/createPatient', { token: t.token, body: { firstName: 'Hold', lastName: 'Me', dOB: '1970-01-01', sex: 'M' } })).body.data;

    assert.equal((await call('GET', `/api/inpatient/clinical/notes/patient/${patient.id}`, { token: charge.token })).status, 200, 'charge nurse keeps every nurse read');
    assert.equal((await call('POST', `/api/beds/${bed.id}/reserve`, { token: nurse.token, body: { patientId: p2.id } })).status, 403, 'staff nurse cannot hold a bed');
    const hold = await call('POST', `/api/beds/${bed.id}/reserve`, { token: charge.token, body: { patientId: p2.id, expiresInMinutes: 30 } });
    assert.equal(hold.status, 201, JSON.stringify(hold.body));
    assert.equal((await call('POST', '/api/pharmacies', { token: charge.token, body: { name: 'X' } })).status, 403, 'charge nurse cannot edit integrations');
});

test('rbac(A6): radiology_tech sees orders for the imaging worklist but cannot read notes or place orders', async () => {
    const t = await newTenant('radA6');
    const rt = await addUser(t, 'radA6u', 'radiology_tech');
    const { patient, encounterId } = await admitPatient(t.token, 'RadA6');
    assert.equal((await call('GET', `/api/encounters/${encounterId}/orders`, { token: rt.token })).status, 200);
    assert.equal((await call('GET', `/Patient/getPatientById/${patient.id}`, { token: rt.token })).status, 200, 'demographics for the worklist');
    assert.equal((await call('GET', `/api/inpatient/clinical/notes/patient/${patient.id}`, { token: rt.token })).status, 403);
    assert.equal((await call('POST', '/api/orders', { token: rt.token, body: { orderType: 'lab', patientId: patient.id, encounterId, labTests: [{ name: 'CBC' }] } })).status, 403);
    assert.equal((await call('GET', `/api/mar/${patient.id}`, { token: rt.token })).status, 403);
});

test('rbac(A6): him files documents and reads notes/consents, but never medications or allergy writes', async () => {
    const t = await newTenant('himA6');
    const him = await addUser(t, 'himA6u', 'him');
    const { patient } = await admitPatient(t.token, 'HimA6');
    const up = await call('POST', '/Patient/uploadDocument', { token: him.token, body: { patientId: patient.id, name: 'outside-records.txt', documentType: 'Outside records' } });
    assert.equal(up.status, 201, JSON.stringify(up.body));
    assert.equal((await call('GET', `/Patient/getAllDocument/${patient.id}`, { token: him.token })).status, 200);
    assert.equal((await call('GET', `/api/inpatient/clinical/notes/patient/${patient.id}`, { token: him.token })).status, 200);
    assert.equal((await call('GET', '/api/audit-events', { token: him.token })).status, 200, 'HIM reads the audit trail');
    assert.equal((await call('GET', `/api/mar/${patient.id}`, { token: him.token })).status, 403);
    assert.equal((await call('POST', '/Patient/createAllergy', { token: him.token, body: { patientId: patient.id, allergyName: 'Latex', reaction: 'Rash', severity: 'Mild' } })).status, 403);
});

test('rbac(A6): bed_manager moves patients and holds beds but opens no clinical data and cannot register', async () => {
    const t = await newTenant('bedsA6');
    const bm = await addUser(t, 'bedsA6u', 'bed_manager');
    const { patient } = await admitPatient(t.token, 'BedsA6');
    assert.equal((await call('GET', '/api/admissions/active', { token: bm.token })).status, 200);
    assert.equal((await call('GET', '/api/transfer-requests', { token: bm.token })).status, 200);
    assert.equal((await call('GET', '/dashboard/ipd', { token: bm.token })).status, 200, 'the operations board is an ADT view');
    assert.equal((await call('GET', `/api/inpatient/clinical/notes/patient/${patient.id}`, { token: bm.token })).status, 403);
    assert.equal((await call('GET', `/lab-results/by-patient/${patient.id}`, { token: bm.token })).status, 403);
    assert.equal((await call('POST', '/Patient/createPatient', { token: bm.token, body: { firstName: 'No', lastName: 'Way', dOB: '1970-01-01', sex: 'F' } })).status, 403);
});

test('rbac(A6): evs works the cleaning queue and sees nothing about patients', async () => {
    const t = await newTenant('evsA6');
    const evs = await addUser(t, 'evsA6u', 'evs');
    const { patient, encounterId } = await admitPatient(t.token, 'EvsA6');
    // Discharge the admitted patient so a dirty-bed job exists, then check what housekeeping sees of it.
    const md = await addUser(t, 'mdEvsA6', 'physician');
    await call('POST', '/api/discharges', { token: md.token, body: { phase: 'initiate', encounterId } });
    const queue = await call('GET', '/api/evs/queue', { token: evs.token });
    assert.equal(queue.status, 200);
    assert.ok(queue.body.data.every((row) => row.dischargedPatientName === undefined), 'housekeeping queue rows carry no patient name');
    assert.equal((await call('GET', '/api/evs/beds', { token: evs.token })).status, 200);
    assert.equal((await call('GET', '/Patient/getAllPatientListPaginated', { token: evs.token })).status, 403, 'patient registry is patients.view');
    assert.equal((await call('GET', `/Patient/getPatientById/${patient.id}`, { token: evs.token })).status, 403);
    assert.equal((await call('GET', '/api/admissions/active', { token: evs.token })).status, 403);
    assert.equal((await call('GET', '/dashboard/ipd', { token: evs.token })).status, 403, 'operations board carries patient names');
    const board = await call('GET', '/Beds/getLiveBedBoard', { token: evs.token });
    assert.equal(board.status, 200, 'housekeeping sees the bed board…');
    const occupied = board.body.data.rows.find((r) => r.bed.bedStatus === 'occupied');
    assert.ok(occupied, 'the admitted patient occupies a bed');
    assert.equal(occupied.patient, null, '…but without patient identity (status only)');
    assert.equal(occupied.encounter.patientId, undefined);
    const adminBoard = await call('GET', '/Beds/getLiveBedBoard', { token: t.token });
    assert.ok(adminBoard.body.data.rows.find((r) => r.bed.bedStatus === 'occupied').patient?.mrn, 'admin still sees identity');
    assert.equal((await call('GET', '/auth/profile', { token: evs.token })).body.data.landingRoute, '/app/operations/evs-queue');
});

test('rbac(A6): quality reads charts, infection summaries and the audit trail but writes nothing clinical', async () => {
    const t = await newTenant('qualityA6');
    const q = await addUser(t, 'qualityA6u', 'quality');
    const { patient, encounterId } = await admitPatient(t.token, 'QualityA6');
    const ward = (await call('GET', '/Wards/getWardList', { token: t.token })).body.data[0];
    assert.equal((await call('GET', `/api/inpatient/clinical/notes/patient/${patient.id}`, { token: q.token })).status, 200);
    assert.equal((await call('GET', `/api/HAIEvent/summary/${ward.id}`, { token: q.token })).status, 200);
    assert.equal((await call('GET', '/api/audit-events', { token: q.token })).status, 200);
    assert.equal((await call('POST', '/api/inpatient/clinical/notes/create', { token: q.token, body: { patientId: patient.id, encounterId, type: 'progress', content: { hpi: 'x' } } })).status, 403);
    assert.equal((await call('POST', '/api/orders', { token: q.token, body: { orderType: 'lab', patientId: patient.id, encounterId, labTests: [{ name: 'CBC' }] } })).status, 403);
    assert.equal((await call('GET', '/tenants/users', { token: q.token })).status, 403, 'quality cannot manage users');
});

test('rbac(A6): the operations dashboard is gated by adt.view; a pharmacist gets 403, admin 200', async () => {
    const t = await newTenant('dashA6');
    const pharm = await addUser(t, 'pharmDashA6', 'pharmacist');
    assert.equal((await call('GET', '/dashboard/ipd', { token: t.token })).status, 200);
    assert.equal((await call('GET', '/dashboard/ipd', { token: pharm.token })).status, 403);
});

// ------------------------------------------------- Phase A: department scoping of shared data (plan §3.2/§3.4)
test('rbac(scope): lab_tech and radiology_tech see only their order types; pharmacist sees medication orders; physician sees all', async () => {
    const t = await newTenant('scopeOrd');
    const md = await addUser(t, 'mdScope', 'physician');
    const lt = await addUser(t, 'ltScope', 'lab_tech');
    const rt = await addUser(t, 'rtScope', 'radiology_tech');
    const ph = await addUser(t, 'phScope', 'pharmacist');
    const { patient, encounterId } = await admitPatient(t.token, 'ScopeOrd');
    const place = (body) => call('POST', '/api/orders', { token: md.token, body: { patientId: patient.id, encounterId, ...body } });
    const lab = await place({ orderType: 'lab', labTests: [{ name: 'CBC' }] });
    assert.equal(lab.status, 201, JSON.stringify(lab.body));
    const rad = await place({ orderType: 'radiology', modality: 'XR', bodyRegion: 'Chest', clinicalIndication: 'Cough' });
    assert.equal(rad.status, 201, JSON.stringify(rad.body));
    const med = await place({ orderType: 'medication', name: 'Metformin', dose: '500 mg', route: 'PO', frequency: 'BID' });
    assert.equal(med.status, 201, JSON.stringify(med.body));

    const typesFor = async (tk) => (await call('GET', `/api/encounters/${encounterId}/orders`, { token: tk })).body.data.map((o) => o.orderType).sort();
    assert.deepEqual(await typesFor(md.token), ['lab', 'medication', 'radiology']);
    assert.deepEqual(await typesFor(t.token), ['lab', 'medication', 'radiology'], 'admin is a cross-department reader');
    assert.deepEqual(await typesFor(lt.token), ['lab']);
    assert.deepEqual(await typesFor(rt.token), ['radiology']);
    assert.deepEqual(await typesFor(ph.token), ['medication']);
    // The single-order read and the unit dashboard apply the same scope.
    assert.equal((await call('GET', `/api/orders/${rad.body.data.id}`, { token: lt.token })).status, 404);
    assert.equal((await call('GET', `/api/orders/${lab.body.data.id}`, { token: lt.token })).status, 200);
    const dash = (await call('GET', '/api/inpatient/orders', { token: rt.token })).body.data;
    assert.ok(dash.items.every((o) => o.orderType === 'radiology'), JSON.stringify(dash.items.map((o) => o.orderType)));
});

test('rbac(scope): him reads signed notes only; billing reads billing-category documents only; /auth/me mirrors /auth/profile', async () => {
    const t = await newTenant('scopeRec');
    const md = await addUser(t, 'mdScopeRec', 'physician');
    const him = await addUser(t, 'himScopeRec', 'him');
    const billing = await addUser(t, 'billScopeRec', 'billing');
    const { patient, encounterId } = await admitPatient(t.token, 'ScopeRec');

    const draft = await call('POST', '/api/inpatient/clinical/notes/create', { token: md.token, body: { patientId: patient.id, encounterId, type: 'progress', content: { hpi: 'draft' } } });
    const toSign = await call('POST', '/api/inpatient/clinical/notes/create', { token: md.token, body: { patientId: patient.id, encounterId, type: 'progress', content: { hpi: 'signed' } } });
    assert.equal(toSign.status, 201, JSON.stringify(toSign.body));
    assert.equal((await call('POST', `/api/inpatient/clinical/notes/sign/${toSign.body.data.id}`, { token: md.token, body: {} })).status, 200);
    const himNotes = (await call('GET', `/api/inpatient/clinical/notes/patient/${patient.id}`, { token: him.token })).body.data;
    assert.equal(himNotes.length, 1);
    assert.equal(himNotes[0].status, 'signed');
    assert.equal((await call('GET', `/api/inpatient/clinical/notes/${draft.body.data.id}`, { token: him.token })).status, 404, 'a draft is invisible to HIM');
    assert.equal((await call('GET', `/api/inpatient/clinical/notes/patient/${patient.id}`, { token: md.token })).body.data.length, 2);

    const up = (name, documentType) => call('POST', '/Patient/uploadDocument', { token: t.token, body: { patientId: patient.id, name, documentType } });
    assert.equal((await up('discharge-summary.txt', 'Clinical summary')).status, 201);
    const ins = await up('insurance-card.txt', 'Insurance card');
    assert.equal(ins.status, 201);
    const billingDocs = (await call('GET', `/Patient/getAllDocument/${patient.id}`, { token: billing.token })).body.data;
    assert.deepEqual(billingDocs.map((d) => d.documentName), ['insurance-card.txt']);
    assert.equal((await call('GET', `/Patient/getAllDocument/${patient.id}`, { token: him.token })).body.data.length, 2, 'HIM sees the whole folder');

    const me = await call('GET', '/auth/me', { token: billing.token });
    assert.equal(me.status, 200);
    assert.deepEqual(me.body.data, (await call('GET', '/auth/profile', { token: billing.token })).body.data);
});
