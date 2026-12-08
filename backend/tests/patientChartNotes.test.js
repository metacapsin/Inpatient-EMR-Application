// Patient chart notes (facesheet Notes tab; routes/patientChartNotes.js) under the Phase A permission
// registry: lifecycle create → list → update → sign → mark in error → restore, the chartnotes.* gates,
// per-role note-type lanes, server-derived signer identity, and tenant isolation.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { pool } from '../src/db/pool.js';

let server;
let base;
const tenantIds = [];
const suffix = `cn${Date.now().toString(36)}`;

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
    return { token: login.body.token, id: login.body.user.id ?? login.body.user._id, name: `${label} User` };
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

const PROGRESS = 'Office Note Free Text Progress Note';
const HP_HIGH = 'H&P High Complexity (99205/99345)';
const PHONE = 'Phone Note';

function noteBody(patientId, encounterId, providerId, overrides = {}) {
    return {
        patientId,
        encounterId,
        notesType: PROGRESS,
        notesText: 'Patient seen on rounds; stable overnight, continue current plan.',
        date: '2026-12-08',
        time: '09:15 AM',
        assignedProviderId: providerId,
        ...overrides,
    };
}

test('chart notes: physician lifecycle create → list → get → update → sign → mark in error → restore; signer is req.user', async () => {
    const t = await newTenant('cnLife');
    const md = await addUser(t, 'mdLife', 'physician');
    const { patient, encounterId } = await admitPatient(t.token, 'CL');

    const create = await call('POST', '/Patient/createPatientNote', { token: md.token, body: noteBody(patient.id, encounterId, md.id) });
    assert.equal(create.status, 201, JSON.stringify(create.body));
    const note = create.body.data;
    assert.equal(note.noteStatus, 'In Draft');
    assert.equal(note.notesType, PROGRESS);
    assert.equal(note.assignedProvider.id, md.id);
    assert.equal(note.providerSigned, '');

    const list = await call('POST', '/Patient/getPatientWiseNotesList', { token: md.token, body: { patientId: patient.id } });
    assert.equal(list.status, 200);
    assert.equal(list.body.data.length, 1);
    assert.equal(list.body.data[0].id, note.id);

    const one = await call('GET', `/Patient/getPatientNoteById/${note.id}`, { token: md.token });
    assert.equal(one.status, 200);
    assert.equal(one.body.data.notesText, note.notesText);

    const upd = await call('PUT', '/Patient/updatePatientNote', { token: md.token, body: { id: note.id, notesText: 'Updated narrative after afternoon review of labs.' } });
    assert.equal(upd.status, 200, JSON.stringify(upd.body));
    assert.equal(upd.body.data.notesText, 'Updated narrative after afternoon review of labs.');
    assert.equal(upd.body.data.noteStatus, 'In Draft');

    // The body's providerSigned is a request to sign, never the signature itself.
    const sign = await call('POST', `/Patient/signPatientNote/${note.id}`, { token: md.token, body: { providerSigned: 'Dr Somebody Else' } });
    assert.equal(sign.status, 200, JSON.stringify(sign.body));
    assert.equal(sign.body.data.noteStatus, 'Completed');
    assert.equal(sign.body.data.providerSigned, md.name);
    assert.ok(sign.body.data.signedDate && sign.body.data.signedTime);

    // Signed notes are immutable: no edit, no delete, no re-sign.
    assert.equal((await call('PUT', '/Patient/updatePatientNote', { token: md.token, body: { id: note.id, notesText: 'tamper attempt text' } })).status, 409);
    assert.equal((await call('DELETE', `/Patient/deletePatientNote/${note.id}`, { token: md.token })).status, 409);
    assert.equal((await call('POST', `/Patient/signPatientNote/${note.id}`, { token: md.token })).status, 409);

    const err = await call('PUT', `/Patient/markNoteInError/${note.id}`, { token: md.token, body: { reason: 'Documented on the wrong patient' } });
    assert.equal(err.status, 200, JSON.stringify(err.body));
    assert.equal(err.body.data.noteStatus, 'Marked in Error');
    assert.equal(err.body.data.inErrorReason, 'Documented on the wrong patient');

    const restore = await call('PUT', `/Patient/restoreNote/${note.id}`, { token: md.token });
    assert.equal(restore.status, 200);
    assert.equal(restore.body.data.noteStatus, 'Completed'); // back to its signed state, signature retained
    assert.equal(restore.body.data.providerSigned, md.name);

    // Sign-on-create: the caller's identity is used regardless of what the body says.
    const signedCreate = await call('POST', '/Patient/createPatientNote', {
        token: md.token,
        body: noteBody(patient.id, encounterId, md.id, { providerSigned: 'Forged Name', noteStatus: 'Completed', signedDate: '1999-01-01' }),
    });
    assert.equal(signedCreate.status, 201, JSON.stringify(signedCreate.body));
    assert.equal(signedCreate.body.data.noteStatus, 'Completed');
    assert.equal(signedCreate.body.data.providerSigned, md.name);
    assert.notEqual(signedCreate.body.data.signedDate, '1999-01-01');
});

test('chart notes: gates — lab tech 403 on read, admin reads but 403 on write/sign and 200 on mark-in-error (chartnotes.error)', async () => {
    const t = await newTenant('cnGate');
    const md = await addUser(t, 'mdGate', 'physician');
    const lab = await addUser(t, 'labGate', 'lab_tech');
    const { patient, encounterId } = await admitPatient(t.token, 'CG');

    const create = await call('POST', '/Patient/createPatientNote', { token: md.token, body: noteBody(patient.id, encounterId, md.id) });
    assert.equal(create.status, 201);
    const id = create.body.data.id;

    // lab_tech holds no chartnotes.* key
    assert.equal((await call('POST', '/Patient/getPatientWiseNotesList', { token: lab.token, body: { patientId: patient.id } })).status, 403);
    assert.equal((await call('GET', `/Patient/getPatientNoteById/${id}`, { token: lab.token })).status, 403);
    assert.equal((await call('POST', '/Patient/createPatientNote', { token: lab.token, body: noteBody(patient.id, encounterId, md.id) })).status, 403);

    // admin: chartnotes.view + chartnotes.error only (SEC-17: never write or sign clinical content)
    assert.equal((await call('GET', `/Patient/getPatientNoteById/${id}`, { token: t.token })).status, 200);
    const adminCreate = await call('POST', '/Patient/createPatientNote', { token: t.token, body: noteBody(patient.id, encounterId, md.id) });
    assert.equal(adminCreate.status, 403);
    assert.equal(adminCreate.body.code, 'PERMISSION_DENIED');
    const adminSign = await call('POST', `/Patient/signPatientNote/${id}`, { token: t.token });
    assert.equal(adminSign.status, 403);
    assert.match(adminSign.body.message, /clinical role/);
    // ...but an admin "save and sign" through update is also refused by the sign rule, not just the gate
    assert.equal((await call('PUT', '/Patient/updatePatientNote', { token: t.token, body: { id, providerSigned: 'x' } })).status, 403);

    const adminErr = await call('PUT', `/Patient/markNoteInError/${id}`, { token: t.token, body: { reason: 'Duplicate entry' } });
    assert.equal(adminErr.status, 200, JSON.stringify(adminErr.body));
    assert.equal((await call('PUT', `/Patient/restoreNote/${id}`, { token: t.token })).status, 200);
});

test('chart notes: note-type lanes — nurse writes/signs nursing types only, registration clerical types only, neither may correct', async () => {
    const t = await newTenant('cnLane');
    const md = await addUser(t, 'mdLane', 'physician');
    const rn = await addUser(t, 'rnLane', 'nurse');
    const clerk = await addUser(t, 'clerkLane', 'staff');
    const { patient, encounterId } = await admitPatient(t.token, 'CN');

    // Nurse: progress note OK, physician H&P refused.
    const rnOk = await call('POST', '/Patient/createPatientNote', { token: rn.token, body: noteBody(patient.id, encounterId, rn.id) });
    assert.equal(rnOk.status, 201, JSON.stringify(rnOk.body));
    const rnHp = await call('POST', '/Patient/createPatientNote', { token: rn.token, body: noteBody(patient.id, encounterId, rn.id, { notesType: HP_HIGH }) });
    assert.equal(rnHp.status, 403);
    assert.match(rnHp.body.message, /cannot author/);

    // Nurse signs their own assigned nursing note, but not a note assigned to someone else.
    const rnSign = await call('POST', `/Patient/signPatientNote/${rnOk.body.data.id}`, { token: rn.token });
    assert.equal(rnSign.status, 200, JSON.stringify(rnSign.body));
    assert.equal(rnSign.body.data.providerSigned, rn.name);
    const mdNote = await call('POST', '/Patient/createPatientNote', { token: md.token, body: noteBody(patient.id, encounterId, md.id) });
    assert.equal((await call('POST', `/Patient/signPatientNote/${mdNote.body.data.id}`, { token: rn.token })).status, 403);
    // A nurse cannot edit a physician-lane note either.
    const mdHp = await call('POST', '/Patient/createPatientNote', { token: md.token, body: noteBody(patient.id, encounterId, md.id, { notesType: HP_HIGH }) });
    assert.equal(mdHp.status, 201);
    assert.equal((await call('PUT', '/Patient/updatePatientNote', { token: rn.token, body: { id: mdHp.body.data.id, notesText: 'nurse edit of an H&P should fail' } })).status, 403);

    // Registration: phone note OK, progress note refused, no sign, no correction.
    const clerkOk = await call('POST', '/Patient/createPatientNote', { token: clerk.token, body: noteBody(patient.id, encounterId, clerk.id, { notesType: PHONE, notesText: 'Patient called to confirm follow-up appointment on Friday.' }) });
    assert.equal(clerkOk.status, 201, JSON.stringify(clerkOk.body));
    assert.equal((await call('POST', '/Patient/createPatientNote', { token: clerk.token, body: noteBody(patient.id, encounterId, clerk.id) })).status, 403);
    assert.equal((await call('POST', `/Patient/signPatientNote/${clerkOk.body.data.id}`, { token: clerk.token })).status, 403);
    assert.equal((await call('PUT', `/Patient/markNoteInError/${clerkOk.body.data.id}`, { token: clerk.token, body: { reason: 'x' } })).status, 403);
    assert.equal((await call('DELETE', `/Patient/deletePatientNote/${clerkOk.body.data.id}`, { token: rn.token })).status, 403);
    // The physician may delete the unsigned clerical draft (chartnotes.error) and it leaves the list.
    assert.equal((await call('DELETE', `/Patient/deletePatientNote/${clerkOk.body.data.id}`, { token: md.token })).status, 200);
    const list = await call('POST', '/Patient/getPatientWiseNotesList', { token: md.token, body: { patientId: patient.id } });
    assert.ok(!list.body.data.some((n) => n.id === clerkOk.body.data.id));
});

test('chart notes: tenant isolation — a physician in another tenant gets 404 on read, update, sign, and list is empty', async () => {
    const t1 = await newTenant('cnIsoA');
    const t2 = await newTenant('cnIsoB');
    const md1 = await addUser(t1, 'mdIsoA', 'physician');
    const md2 = await addUser(t2, 'mdIsoB', 'physician');
    const { patient, encounterId } = await admitPatient(t1.token, 'CI');

    const create = await call('POST', '/Patient/createPatientNote', { token: md1.token, body: noteBody(patient.id, encounterId, md1.id) });
    assert.equal(create.status, 201);
    const id = create.body.data.id;

    assert.equal((await call('GET', `/Patient/getPatientNoteById/${id}`, { token: md2.token })).status, 404);
    assert.equal((await call('PUT', '/Patient/updatePatientNote', { token: md2.token, body: { id, notesText: 'cross-tenant edit attempt' } })).status, 404);
    assert.equal((await call('POST', `/Patient/signPatientNote/${id}`, { token: md2.token })).status, 404);
    assert.equal((await call('PUT', `/Patient/markNoteInError/${id}`, { token: md2.token, body: { reason: 'x' } })).status, 404);
    const list = await call('POST', '/Patient/getPatientWiseNotesList', { token: md2.token, body: { patientId: patient.id } });
    assert.equal(list.status, 200);
    assert.deepEqual(list.body.data, []);
    // An encounter from tenant 1 cannot be attached to a note created in tenant 2.
    const { patient: p2 } = await admitPatient(t2.token, 'CJ');
    assert.equal((await call('POST', '/Patient/createPatientNote', { token: md2.token, body: noteBody(p2.id, encounterId, md2.id) })).status, 404);
});
