#!/usr/bin/env node
// Generates frontend/src/auth/permissions.ts from backend/src/lib/permissions.js so both sides of the
// app share one permission map (RBAC Phase A, A5). Run `npm run sync:permissions` after editing the
// backend module; CI runs `--check` and fails when the committed TypeScript copy has drifted.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.join(root, 'backend', 'src', 'lib', 'permissions.js');
const target = path.join(root, 'frontend', 'src', 'auth', 'permissions.ts');

const m = await import(source);

const list = (arr, indent = '    ') => arr.map((k) => `${indent}${JSON.stringify(k)},`).join('\n');
const record = (obj, valueFn) =>
    Object.entries(obj)
        .map(([k, v]) => `    ${k}: ${valueFn(v)},`)
        .join('\n');

const rolePermissions = record(
    Object.fromEntries(m.ROLES.map((r) => [r, [...m.ROLE_PERMISSIONS[r]].sort()])),
    (keys) => `[\n${list(keys, '        ')}\n    ]`,
);

const out = `/* eslint-disable */
// GENERATED FILE — DO NOT EDIT BY HAND.
// Source of truth: backend/src/lib/permissions.js. Regenerate with \`npm run sync:permissions\` at the
// repo root; CI fails if this file drifts from the backend module (scripts/sync-permissions.mjs --check).

export const ROLES = [
${list(m.ROLES)}
] as const;

export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
${record(m.ROLE_LABELS, (v) => JSON.stringify(v))}
};

export const ROLE_DEPARTMENTS: Record<Role, string> = {
${record(m.ROLE_DEPARTMENTS, (v) => JSON.stringify(v))}
};

export const PERMISSIONS = [
${list(m.PERMISSIONS)}
] as const;

export type Permission = (typeof PERMISSIONS)[number];

/** SEC-17: clinical attestations an administrator account never receives. */
export const ADMIN_EXCLUDED_CLINICAL_KEYS: readonly Permission[] = [
${list(m.ADMIN_EXCLUDED_CLINICAL_KEYS)}
];

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
${rolePermissions}
};

/** Landing route per role (unbuilt Phase B portals point at the permission-aware dashboard). */
export const ROLE_HOME: Record<Role, string> = {
${record(m.ROLE_HOME, (v) => JSON.stringify(v))}
};

export function isRole(role: unknown): role is Role {
    return typeof role === 'string' && (ROLES as readonly string[]).includes(role);
}

export function roleHas(role: string | null | undefined, key: string): boolean {
    if (!isRole(role)) return false;
    return (ROLE_PERMISSIONS[role] as readonly string[]).includes(key);
}

export function permissionsForRole(role: string | null | undefined): readonly Permission[] {
    return isRole(role) ? ROLE_PERMISSIONS[role] : [];
}

export function landingRouteForRole(role: string | null | undefined): string {
    return isRole(role) ? ROLE_HOME[role] : '/app/dashboard';
}

export function roleLabel(role: string | null | undefined): string {
    return isRole(role) ? ROLE_LABELS[role] : role ?? '';
}
`;

if (process.argv.includes('--check')) {
    const current = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : '';
    if (current !== out) {
        console.error(`[sync-permissions] ${path.relative(root, target)} is out of date with ${path.relative(root, source)}.`);
        console.error('[sync-permissions] Run `npm run sync:permissions` and commit the result.');
        process.exit(1);
    }
    console.log('[sync-permissions] frontend permission map is in sync');
} else {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, out);
    console.log(`[sync-permissions] wrote ${path.relative(root, target)}`);
}
