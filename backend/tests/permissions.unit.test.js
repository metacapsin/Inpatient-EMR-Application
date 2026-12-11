// Permission registry invariants (RBAC Phase A, A2). Pure unit test — no DB, no server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    ADMIN_EXCLUDED_CLINICAL_KEYS,
    PERMISSIONS,
    ROLES,
    ROLE_HOME,
    ROLE_LABELS,
    ROLE_PERMISSIONS,
    landingRouteForRole,
    permissionsForRole,
    roleHas,
} from '../src/lib/permissions.js';

test('permissions: registry has no duplicate keys and every key is module.resource[.action]', () => {
    assert.equal(new Set(PERMISSIONS).size, PERMISSIONS.length);
    for (const k of PERMISSIONS) assert.match(k, /^[a-z]+(\.[a-z_]+){1,3}$/, k);
});

test('permissions: every key granted to any role exists in PERMISSIONS', () => {
    const known = new Set(PERMISSIONS);
    for (const role of ROLES) {
        for (const k of ROLE_PERMISSIONS[role]) assert.ok(known.has(k), `${role} grants unknown key ${k}`);
    }
});

test('permissions: all 13 roles are present, labelled, routed, and have at least one key', () => {
    assert.equal(ROLES.length, 13);
    for (const role of ROLES) {
        assert.ok(ROLE_PERMISSIONS[role].size > 0, `${role} has no permissions`);
        assert.ok(ROLE_LABELS[role], `${role} has no label`);
        assert.match(ROLE_HOME[role], /^\/app\//, `${role} has no landing route`);
    }
    assert.equal(landingRouteForRole('not-a-role'), '/app/dashboard');
});

test('permissions: SEC-17 — admin never receives a clinical attestation key', () => {
    assert.equal(ADMIN_EXCLUDED_CLINICAL_KEYS.length, 14);
    for (const k of ADMIN_EXCLUDED_CLINICAL_KEYS) {
        assert.ok(PERMISSIONS.includes(k), `${k} missing from registry`);
        assert.equal(roleHas('admin', k), false, `admin must not have ${k}`);
    }
    // ...but admin can see everything and manage users/settings.
    for (const k of PERMISSIONS.filter((x) => x.endsWith('.view') || x.startsWith('settings.'))) {
        assert.ok(roleHas('admin', k), `admin should have ${k}`);
    }
});

test('permissions: Phase C — pharmacy verify/reject and imaging finalize are pharmacist/physician-only, never admin', () => {
    assert.equal(roleHas('pharmacist', 'meds.verify'), true);
    assert.equal(roleHas('pharmacist', 'meds.reject'), true);
    assert.equal(roleHas('physician', 'imaging.result.finalize'), true);
    for (const role of ROLES) {
        if (role === 'admin') continue;
        assert.equal(roleHas(role, 'meds.verify'), role === 'pharmacist', `${role} meds.verify`);
        assert.equal(roleHas(role, 'meds.reject'), role === 'pharmacist', `${role} meds.reject`);
    }
    for (const k of ['imaging.result.finalize', 'meds.verify', 'meds.reject']) {
        assert.equal(roleHas('admin', k), false, `admin must not have ${k}`);
    }
});

test('permissions: department roles are confined to their lane (matrix §5 spot checks)', () => {
    // lab_tech: labs + patient demographics + order visibility only.
    for (const k of permissionsForRole('lab_tech')) assert.match(k, /^(labs\.|patients\.view$|orders\.view$)/, k);
    assert.equal(roleHas('lab_tech', 'notes.view'), false);
    assert.equal(roleHas('lab_tech', 'meds.view'), false);
    // radiology_tech mirrors lab_tech for imaging.
    for (const k of permissionsForRole('radiology_tech')) assert.match(k, /^(imaging\.|patients\.view$|orders\.view$)/, k);
    // evs sees bed status and works the cleaning queue, nothing about patients.
    assert.deepEqual(permissionsForRole('evs'), ['beds.view', 'evs.queue.view', 'evs.queue.work']);
    // billing never touches a clinical write or read beyond discharge/documents.
    for (const k of permissionsForRole('billing')) assert.match(k, /^(billing\.|patients\.view$|discharge\.view$|documents\.view$)/, k);
    // him can read signed notes and release documents but never write clinically.
    assert.equal(roleHas('him', 'documents.release'), true);
    assert.equal(roleHas('him', 'notes.physician.write'), false);
    // registration registers patients and admits, but opens no clinical tab.
    assert.equal(roleHas('staff', 'patients.register'), true);
    assert.equal(roleHas('staff', 'notes.view'), false);
    assert.equal(roleHas('staff', 'orders.view'), false);
    // charge_nurse is a superset of nurse.
    for (const k of permissionsForRole('nurse')) assert.ok(roleHas('charge_nurse', k), `charge_nurse missing ${k}`);
    assert.equal(roleHas('charge_nurse', 'beds.manage'), true);
    assert.equal(roleHas('nurse', 'beds.manage'), false);
    // only a physician signs physician notes / discharge summaries.
    for (const role of ROLES) {
        assert.equal(roleHas(role, 'notes.physician.sign'), role === 'physician', role);
        assert.equal(roleHas(role, 'discharge.summary.sign'), role === 'physician', role);
    }
});

test('permissions: roleHas/permissionsForRole are safe for unknown roles', () => {
    assert.equal(roleHas('ghost', 'patients.view'), false);
    assert.equal(roleHas(null, 'patients.view'), false);
    assert.deepEqual(permissionsForRole(undefined), []);
});
