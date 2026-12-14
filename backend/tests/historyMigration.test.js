// K4 (UI-06): Diagnoses vs History — the problem list is the single store for conditions. The
// migration path (migration 043's migrate_history_conditions()) moves a History "Medical" row into
// the problem list as an inactive, uncoded, source='history' problem; the History reader skips the
// moved row; a new Medical history row is refused; an uncoded problem can be edited like any other.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { pool } from '../src/db/pool.js';

let server;
let base;
const tenantIds = [];
const suffix = `hm${Date.now().toString(36)}`;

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
    return { token: login.body.token, id: login.body.user.id };
}

test('history migration: Medical history rows become inactive uncoded problem-list rows; History keeps the rest; new Medical history is refused; uncoded problems are editable', async () => {
    const t = await newTenant('hist');
    const md = await addUser(t, 'mdHist', 'physician');
    const p = (await call('POST', '/Patient/createPatient', { token: t.token, body: { firstName: 'Hist', lastName: 'Patient', dOB: '1950-02-03', sex: 'M' } })).body.data;
    const cats = (await call('GET', '/Patient/getAllHistoryCategories', { token: md.token })).body.data;
    const cat = (name) => cats.find((c) => c.name === name).id;

    // Pre-migration state: insert the Medical rows directly (the API refuses them now), plus a surgical row through the API.
    await pool.query(
        `INSERT INTO patient_history (tenant_id, patient_id, category_id, conditions, diagnosis_date, notes)
         VALUES ($1,$2,$3,'Hypertension','2010-06-15','Controlled'), ($1,$2,$3,'Type 2 diabetes','2014-02-20',NULL)`,
        [t.tenantId, p.id, cat('Medical')],
    );
    const surg = await call('POST', '/Patient/createPatientHistory', { token: md.token, body: { patientId: p.id, categoryId: cat('Surgical'), conditions: 'Cholecystectomy', diagonosisDate: '2003-11-05' } });
    assert.equal(surg.status, 201, JSON.stringify(surg.body));
    const before = (await call('GET', `/Patient/getAllPatientHistory/${p.id}`, { token: md.token })).body.data;
    assert.equal(before.length, 3, 'all three visible before the migration');

    // The migration path, scoped to this tenant.
    const moved = (await pool.query('SELECT migrate_history_conditions($1) AS n', [t.tenantId])).rows[0].n;
    assert.equal(moved, 2);
    assert.equal((await pool.query('SELECT migrate_history_conditions($1) AS n', [t.tenantId])).rows[0].n, 0, 'idempotent');

    // History now shows the surgical row only; the medical rows survive with the link set.
    const after = (await call('GET', `/Patient/getAllPatientHistory/${p.id}`, { token: md.token })).body.data;
    assert.deepEqual(after.map((h) => h.conditions), ['Cholecystectomy']);
    const linked = await pool.query('SELECT count(*)::int AS n FROM patient_history WHERE patient_id = $1 AND migrated_problem_id IS NOT NULL', [p.id]);
    assert.equal(linked.rows[0].n, 2);

    // The problem list carries them as inactive, uncoded, source='history'.
    const problems = (await call('GET', `/api/patients/${p.id}/problems?includeResolved=1`, { token: md.token })).body.data;
    const htn = problems.find((x) => x.icd10Description.startsWith('Hypertension'));
    assert.ok(htn, JSON.stringify(problems));
    assert.equal(htn.icd10Code, null);
    assert.equal(htn.status, 'inactive');
    assert.equal(htn.source, 'history');
    assert.equal(String(htn.onsetDate).slice(0, 10), '2010-06-15');
    assert.equal(htn.icd10Description, 'Hypertension — Controlled', 'history notes are folded into the description');
    const t2dm = problems.find((x) => x.icd10Description === 'Type 2 diabetes');
    assert.ok(t2dm, 'no notes → description only');
    assert.ok(!(await call('GET', `/api/patients/${p.id}/problems`, { token: md.token })).body.data.some((x) => x.id === htn.id), 'inactive: not in the active-only default list');

    // Editable like any other problem: reactivate it with a chronicity.
    const upd = await call('PATCH', `/api/problems/${htn.id}`, { token: md.token, body: { status: 'active', chronicity: 'chronic' } });
    assert.equal(upd.status, 200, JSON.stringify(upd.body));
    assert.equal(upd.body.data.status, 'active');
    assert.ok((await call('GET', `/api/patients/${p.id}/problems`, { token: md.token })).body.data.some((x) => x.id === htn.id));

    // A new Medical history row is refused and pointed at the problem list; other categories still work.
    const refused = await call('POST', '/Patient/createPatientHistory', { token: md.token, body: { patientId: p.id, categoryId: cat('Medical'), conditions: 'Asthma' } });
    assert.equal(refused.status, 400, JSON.stringify(refused.body));
    assert.match(refused.body.message, /problem list/i);
    assert.equal((await call('POST', '/Patient/createPatientHistory', { token: md.token, body: { patientId: p.id, categoryId: cat('Social'), conditions: 'Former smoker' } })).status, 201);

    // Hardening: an uncoded row cannot be the principal diagnosis; a migrated history row cannot be
    // deleted; two uncoded rows with the same description cannot both be active.
    const enc = (await call('POST', '/api/admissions', { token: t.token, body: { patientId: p.id, bedId: (await (async () => { const w = (await call('POST', '/Wards/CreateWard', { token: t.token, body: { name: `W-${suffix}` } })).body.data; const r = (await call('POST', '/Rooms/CreateRoom', { token: t.token, body: { wardId: w.id, roomNumber: '1' } })).body.data; return (await call('POST', '/Beds/CreateBed', { token: t.token, body: { roomId: r.id, bedLabel: 'A' } })).body.data.id; })()), admissionType: 'emergency', diagnosis: 'x' } })).body.data.encounter.id;
    assert.equal((await call('PATCH', `/api/problems/${htn.id}`, { token: md.token, body: { encounterId: enc, isPrincipal: true } })).status, 400);
    const migratedRow = (await pool.query('SELECT id FROM patient_history WHERE patient_id = $1 AND migrated_problem_id IS NOT NULL LIMIT 1', [p.id])).rows[0];
    assert.equal((await call('DELETE', `/Patient/deletePatientHistory/${migratedRow.id}`, { token: md.token })).status, 409);
    await pool.query(`INSERT INTO problems (tenant_id, patient_id, icd10_code, icd10_description, status, source) VALUES ($1,$2,NULL,'Hypertension — Controlled','inactive','history')`, [t.tenantId, p.id]);
    const dupId = (await pool.query(`SELECT id FROM problems WHERE patient_id = $1 AND status = 'inactive' AND source = 'history' AND icd10_description = 'Hypertension — Controlled'`, [p.id])).rows[0].id;
    const dup = await call('PATCH', `/api/problems/${dupId}`, { token: md.token, body: { status: 'active' } });
    assert.equal(dup.status, 409, JSON.stringify(dup.body));
    assert.match(dup.body.message, /description/);

    // The schema guard: a clinical (coded) problem can never be uncoded.
    await assert.rejects(
        pool.query(`INSERT INTO problems (tenant_id, patient_id, icd10_code, icd10_description, status) VALUES ($1,$2,NULL,'Uncoded clinical','active')`, [t.tenantId, p.id]),
        /problems_uncoded_only_from_history/,
    );
});
