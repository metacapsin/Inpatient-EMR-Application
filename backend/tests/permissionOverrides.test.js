// RBAC Phase D (D1): per-tenant role permission overrides. A hospital administrator can revoke or
// grant single keys per role; the change applies on the NEXT request without a re-login (cached
// per-tenant load in requireAuth, invalidated on every write); another tenant is unaffected; admin
// can never be granted a clinical attestation key (SEC-17); every write is audited.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { pool } from '../src/db/pool.js';

let server;
let base;
const tenantIds = [];
const suffix = `po${Date.now().toString(36)}`;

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
    return { ...r.body, email, password, tenantId: r.body.user.tenant.id };
}

async function addUser(admin, label, role) {
    const email = `${label}-${suffix}@test.example`;
    const mk = await call('POST', '/auth/register-user', { token: admin.token, body: { email, password: 'Staff-passw0rd', role, firstName: label, lastName: 'User' } });
    assert.equal(mk.status, 201, JSON.stringify(mk.body));
    const login = await call('POST', '/login', { body: { username: email, password: 'Staff-passw0rd' } });
    assert.equal(login.status, 200);
    return { token: login.body.token, id: login.body.user.id, role, permissions: login.body.user.permissions };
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

const profilePerms = async (token) => (await call('GET', '/auth/profile', { token })).body.data.permissions;

test('overrides: revoking orders.place from nurse refuses the next verbal order; physician and the other tenant are unaffected; reset restores without re-login', async () => {
    const t = await newTenant('rev');
    const other = await newTenant('revother');
    const rn = await addUser(t, 'rnRev', 'nurse');
    const md = await addUser(t, 'mdRev', 'physician');
    const rnOther = await addUser(other, 'rnRevOther', 'nurse');
    const { patient, encounterId } = await admitPatient(t.token, 'Rev');
    const { patient: pO, encounterId: eO } = await admitPatient(other.token, 'RevO');
    const verbal = (token, p, e) => call('POST', '/api/orders', { token, body: { orderType: 'medication', patientId: p.id, encounterId: e, name: 'Furosemide', isVerbal: true, readBackConfirmed: true } });

    assert.ok(rn.permissions.includes('orders.place'), 'registry default: nurses place verbal orders');
    assert.equal((await verbal(rn.token, patient, encounterId)).status, 201);

    const put = await call('PUT', '/api/settings/role-permissions/nurse', { token: t.token, body: { revokes: ['orders.place'], reason: 'No verbal orders at this hospital' } });
    assert.equal(put.status, 200, JSON.stringify(put.body));
    assert.deepEqual(put.body.data.revokes, ['orders.place']);
    assert.ok(!put.body.data.effective.includes('orders.place'));
    assert.ok(put.body.data.defaults.includes('orders.place'), 'defaults still show the registry');

    // Same token, next request: refused. No re-login.
    const denied = await verbal(rn.token, patient, encounterId);
    assert.equal(denied.status, 403, JSON.stringify(denied.body));
    assert.equal(denied.body.code, 'PERMISSION_DENIED');
    assert.equal(denied.body.details?.permission, 'orders.place', 'the denied key rides on the error');
    assert.ok(!(await profilePerms(rn.token)).includes('orders.place'), 'profile now returns the effective set');
    // Physician unaffected; the other tenant's nurse unaffected.
    assert.equal((await verbal(md.token, patient, encounterId)).status, 201);
    assert.equal((await verbal(rnOther.token, pO, eO)).status, 201);
    assert.ok((await profilePerms(rnOther.token)).includes('orders.place'));

    // The listing shows the delta per role.
    const list = await call('GET', '/api/settings/role-permissions', { token: t.token });
    assert.equal(list.status, 200);
    const nurseRow = list.body.data.roles.find((r) => r.role === 'nurse');
    assert.deepEqual(nurseRow.revokes, ['orders.place']);
    assert.equal(nurseRow.reason, 'No verbal orders at this hospital');
    assert.equal(list.body.data.roles.length, 13);

    // Reset to defaults restores on the next request.
    const del = await call('DELETE', '/api/settings/role-permissions/nurse', { token: t.token });
    assert.equal(del.status, 200);
    assert.deepEqual(del.body.data.revokes, []);
    assert.equal((await verbal(rn.token, patient, encounterId)).status, 201);
    assert.ok((await profilePerms(rn.token)).includes('orders.place'));

    // Both writes were audited.
    const audit = await pool.query(`SELECT action, details FROM audit_events WHERE tenant_id = $1 AND resource = 'role_permissions' ORDER BY at`, [t.tenantId]);
    assert.deepEqual(audit.rows.map((r) => r.action), ['update', 'delete']);
    assert.deepEqual(audit.rows[0].details.revokes, ['orders.place']);
});

test('overrides: granting vitals.view to registration opens the vitals read; a no-op grant of a default key is dropped', async () => {
    const t = await newTenant('grant');
    const clerk = await addUser(t, 'clerkGrant', 'staff');
    const { patient } = await admitPatient(t.token, 'Grant');
    const url = `/api/health/metrics/latest?patientId=${patient.id}`;
    assert.equal((await call('GET', url, { token: clerk.token })).status, 403);

    const put = await call('PUT', '/api/settings/role-permissions/staff', { token: t.token, body: { grants: ['vitals.view', 'patients.view'] } });
    assert.equal(put.status, 200, JSON.stringify(put.body));
    assert.deepEqual(put.body.data.grants, ['vitals.view'], 'patients.view is already a default for staff — not stored as a grant');
    assert.equal((await call('GET', url, { token: clerk.token })).status, 200);
    assert.ok((await profilePerms(clerk.token)).includes('vitals.view'));
    // The Users & Roles list shows the effective set per account too.
    const users = await call('GET', '/tenants/users', { token: t.token });
    assert.ok(users.body.data.find((u) => u.id === clerk.id).permissions.includes('vitals.view'));
});

test('overrides: SEC-17 — admin can never be granted a clinical attestation key; unknown keys and conflicting grant+revoke are rejected', async () => {
    const t = await newTenant('sec17');
    for (const k of ['notes.physician.sign', 'labs.result.verify', 'meds.verify', 'mar.administer']) {
        const r = await call('PUT', '/api/settings/role-permissions/admin', { token: t.token, body: { grants: [k] } });
        assert.equal(r.status, 400, `${k}: ${JSON.stringify(r.body)}`);
        assert.match(r.body.message, /SEC-17|clinical attestation/);
    }
    // Admin still cannot sign anything after the attempts.
    assert.ok(!(await profilePerms(t.token)).includes('notes.physician.sign'));
    const list = await call('GET', '/api/settings/role-permissions', { token: t.token });
    const adminRow = list.body.data.roles.find((r) => r.role === 'admin');
    assert.ok(adminRow.locked.includes('notes.physician.sign'), 'the UI gets the locked list');
    assert.deepEqual(adminRow.grants, []);
    // Hardening: the access-management keys cannot be revoked from admin (a hospital could lock itself out).
    for (const k of ['settings.roles', 'settings.users']) {
        const r = await call('PUT', '/api/settings/role-permissions/admin', { token: t.token, body: { revokes: [k] } });
        assert.equal(r.status, 400, `${k}: ${JSON.stringify(r.body)}`);
        assert.match(r.body.message, /must stay with the administrator/);
    }
    assert.ok(adminRow.locked.includes('settings.roles'));
    // Admin CAN be given a non-clinical key it lacks by default (e.g. orders.view is a default; orders.place is not).
    const okGrant = await call('PUT', '/api/settings/role-permissions/admin', { token: t.token, body: { grants: ['orders.place'] } });
    assert.equal(okGrant.status, 200, JSON.stringify(okGrant.body));

    assert.equal((await call('PUT', '/api/settings/role-permissions/nurse', { token: t.token, body: { grants: ['not.a.key'] } })).status, 400);
    assert.equal((await call('PUT', '/api/settings/role-permissions/nurse', { token: t.token, body: { grants: ['beds.manage'], revokes: ['beds.manage'] } })).status, 400);
    assert.equal((await call('PUT', '/api/settings/role-permissions/wizard', { token: t.token, body: { grants: ['beds.manage'] } })).status, 400);
});

test('overrides: only settings.roles holders may read or write; a nurse gets 403', async () => {
    const t = await newTenant('gate');
    const rn = await addUser(t, 'rnGate', 'nurse');
    assert.equal((await call('GET', '/api/settings/role-permissions', { token: rn.token })).status, 403);
    assert.equal((await call('PUT', '/api/settings/role-permissions/nurse', { token: rn.token, body: { grants: ['beds.manage'] } })).status, 403);
    assert.equal((await call('DELETE', '/api/settings/role-permissions/nurse', { token: rn.token })).status, 403);
    // A nurse cannot escalate herself even through a revoked settings key on admin (not overridable
    // in a way that matters here — admin keeps settings.roles unless the hospital revokes it).
    assert.ok(rn.permissions.every((k) => !k.startsWith('settings.')));
});
