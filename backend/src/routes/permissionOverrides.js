/**
 * Per-tenant role permission overrides (RBAC Phase D, plan §3 D1). Settings → Roles & Permissions.
 *
 * The registry (lib/permissions.js) is the default; a hospital may grant or revoke single keys per
 * role. `isOverridable` is the only rule: a key must exist, and `admin` can never be given a
 * clinical attestation key (SEC-17). Every write is audited and invalidates the tenant's cached set
 * so the next request from any user of that role sees the change (middleware/auth.js).
 */
import { Router } from 'express';
import { z } from 'zod';
import { query, withTx } from '../db/pool.js';
import { badRequest, h, ok, parse } from '../lib/http.js';
import { requirePermission } from '../middleware/auth.js';
import { recordAuditEvent } from '../lib/audit.js';
import { invalidate, loadOverrides } from '../lib/permissionOverrides.js';
import { ADMIN_EXCLUDED_CLINICAL_KEYS, ADMIN_LOCKED_KEYS, PERMISSIONS, ROLES, ROLE_LABELS, effectivePermissions, isOverridable, permissionsForRole } from '../lib/permissions.js';

export const permissionOverridesRouter = Router();

const admins = requirePermission('settings.roles');

/** One role's view: defaults, the tenant's delta, the resulting effective set, and what is locked. */
function roleView(role, overrides) {
    const mine = overrides.filter((o) => o.role === role);
    return {
        role,
        label: ROLE_LABELS[role],
        defaults: permissionsForRole(role),
        grants: mine.filter((o) => o.effect === 'grant').map((o) => o.permission).sort(),
        revokes: mine.filter((o) => o.effect === 'revoke').map((o) => o.permission).sort(),
        effective: effectivePermissions(role, overrides),
        // Keys this role may never be granted (today: admin × SEC-17). The UI renders them locked.
        locked: PERMISSIONS.filter((k) => !isOverridable(role, k)),
        reason: mine.find((o) => o.reason)?.reason ?? null,
        updatedAt: mine.reduce((max, o) => (o.createdAt && (!max || o.createdAt > max) ? o.createdAt : max), null),
    };
}

// GET /api/settings/role-permissions — every role with defaults + overrides + effective set.
permissionOverridesRouter.get('/api/settings/role-permissions', admins, h(async (req, res) => {
    const overrides = await loadOverrides(req.user.tenantId);
    ok(res, {
        permissions: PERMISSIONS,
        adminExcluded: ADMIN_EXCLUDED_CLINICAL_KEYS,
        roles: ROLES.map((role) => roleView(role, overrides)),
    });
}));

const putBody = z.object({
    grants: z.array(z.string().trim().min(1)).default([]),
    revokes: z.array(z.string().trim().min(1)).default([]),
    reason: z.string().trim().max(500).optional(),
});

// PUT /api/settings/role-permissions/:role — replace the role's override set. Body is the FULL
// desired delta (grants + revokes), not a patch: the screen edits the whole checklist and saves.
permissionOverridesRouter.put('/api/settings/role-permissions/:role', admins, h(async (req, res) => {
    const role = req.params.role;
    if (!ROLES.includes(role)) throw badRequest('Unknown role');
    const b = parse(putBody, req.body);
    const grants = [...new Set(b.grants)];
    const revokes = [...new Set(b.revokes)];
    const both = grants.filter((k) => revokes.includes(k));
    if (both.length) throw badRequest(`A key cannot be both granted and revoked: ${both.join(', ')}`);
    for (const k of [...grants, ...revokes]) {
        if (!PERMISSIONS.includes(k)) throw badRequest(`Unknown permission: ${k}`);
        if (!isOverridable(role, k)) {
            throw badRequest(
                role === 'admin' && ADMIN_EXCLUDED_CLINICAL_KEYS.includes(k)
                    ? `${k} is a clinical attestation — an administrator account can never hold it (SEC-17)`
                    : role === 'admin' && ADMIN_LOCKED_KEYS.includes(k)
                      ? `${k} must stay with the administrator role so access can always be managed`
                      : `${k} cannot be overridden for ${role}`,
            );
        }
    }
    const defaults = new Set(permissionsForRole(role));
    // A grant of a key the role already holds, or a revoke of one it never had, is a no-op the UI
    // should not have sent; drop it rather than store a row that effectivePermissions ignores.
    const effGrants = grants.filter((k) => !defaults.has(k));
    const effRevokes = revokes.filter((k) => defaults.has(k));
    const t = req.user.tenantId;
    await withTx(async (db) => {
        await db.query('DELETE FROM role_permission_overrides WHERE tenant_id = $1 AND role = $2', [t, role]);
        for (const [effect, keys] of [['grant', effGrants], ['revoke', effRevokes]]) {
            for (const permission of keys) {
                await db.query(
                    `INSERT INTO role_permission_overrides (tenant_id, role, permission, effect, reason, created_by) VALUES ($1,$2,$3,$4,$5,$6)`,
                    [t, role, permission, effect, b.reason ?? null, req.user.id],
                );
            }
        }
    });
    invalidate(t);
    await recordAuditEvent({
        tenantId: t, actorType: 'staff', actorId: req.user.id, actorRole: req.user.role,
        action: 'update', resource: 'role_permissions', resourceId: role,
        details: { role, grants: effGrants, revokes: effRevokes, reason: b.reason ?? null },
    });
    ok(res, roleView(role, await loadOverrides(t)));
}));

// DELETE /api/settings/role-permissions/:role — back to the registry defaults.
permissionOverridesRouter.delete('/api/settings/role-permissions/:role', admins, h(async (req, res) => {
    const role = req.params.role;
    if (!ROLES.includes(role)) throw badRequest('Unknown role');
    const t = req.user.tenantId;
    const r = await query('DELETE FROM role_permission_overrides WHERE tenant_id = $1 AND role = $2', [t, role]);
    invalidate(t);
    await recordAuditEvent({
        tenantId: t, actorType: 'staff', actorId: req.user.id, actorRole: req.user.role,
        action: 'delete', resource: 'role_permissions', resourceId: role,
        details: { role, removed: r.rowCount },
    });
    ok(res, roleView(role, await loadOverrides(t)));
}));
