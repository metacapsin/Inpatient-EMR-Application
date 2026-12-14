import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { query } from '../db/pool.js';
import { ApiError } from '../lib/http.js';
import { effectivePermissions, roleHas, userHas } from '../lib/permissions.js';
import { loadOverrides } from '../lib/permissionOverrides.js';

/**
 * Verifies the Bearer access token, sets req.user = { id, tenantId, role, name, email }, and loads
 * the tenant's current status/enabledModules plus the user's own is_active/token_version/role onto
 * req.tenant / the token_version check — all checked fresh every request, not cached on the JWT, so
 * a Super Admin suspending a tenant, an admin deactivating a user, or a role change all take effect
 * on the very next request instead of waiting for the token to expire (SEC-07). `tv` on a token
 * issued before this check existed is absent, which is treated as 0 — the column's default — so
 * deploying this does not invalidate every session that was already live. Express 5 forwards a
 * rejected promise from async middleware to the error handler automatically (see lib/http.js's `h`
 * comment), so no try/catch wrapper is needed here.
 */
export async function requireAuth(req, _res, next) {
    const header = req.headers.authorization || '';
    const [scheme, token] = header.split(' ');
    if (scheme !== 'Bearer' || !token) return next(new ApiError(401, 'Authentication required'));
    let payload;
    try {
        payload = jwt.verify(token, config.jwtSecret);
        if (payload.typ !== 'access') throw new Error('wrong token type');
    } catch {
        return next(new ApiError(401, 'Invalid or expired token'));
    }
    req.user = { id: payload.sub, tenantId: payload.tid, role: payload.role, name: payload.name, email: payload.email };
    const row = (
        await query(
            `SELECT t.status AS tenant_status, t.enabled_modules, u.is_active, u.token_version, u.role
             FROM tenants t JOIN users u ON u.tenant_id = t.id
             WHERE t.id = $1 AND u.id = $2`,
            [req.user.tenantId, req.user.id],
        )
    ).rows[0];
    if (!row || !row.is_active) return next(new ApiError(401, 'Invalid or expired token'));
    if ((payload.tv ?? 0) !== row.token_version) return next(new ApiError(401, 'Invalid or expired token'));
    if (row.tenant_status === 'suspended')
        return next(new ApiError(403, "This organization's account is suspended. Contact your administrator.", undefined, 'TENANT_SUSPENDED'));
    req.user.role = row.role;
    // RBAC Phase A: the effective permission set rides on the request so route gates and audit code
    // never re-derive it. Phase D: registry defaults for the (freshly reloaded) role plus the tenant's
    // overrides — a cached per-tenant load (lib/permissionOverrides.js), invalidated on every override
    // write, so an administrator's change applies on the next request without a re-login.
    req.user.permissions = effectivePermissions(row.role, await loadOverrides(req.user.tenantId));
    req.tenant = { status: row.tenant_status, enabledModules: row.enabled_modules ?? [] };
    next();
}

/**
 * Permission gate (RBAC Phase A): requirePermission('labs.result.view') or, when any of several keys
 * suffices, requirePermission('billing.cdi', 'billing.view'). Passes if the caller's EFFECTIVE set
 * (`req.user.permissions`, computed in requireAuth from the registry plus the tenant's Phase D
 * overrides) holds at least one of the listed keys. There is deliberately NO admin bypass here — an
 * administrator's reach (every *.view, all settings, non-clinical writes) comes from the map, and so
 * does the SEC-17 exclusion of admin from clinical attestations, which no override can lift. Calling
 * it with no keys is a programming error and fails closed. The denied keys ride on the error's
 * `details` so the audit row for the 403 can name the permission (Phase D4).
 */
export const requirePermission =
    (...keys) =>
    (req, res, next) => {
        const role = req.user?.role;
        if (keys.length > 0 && keys.some((k) => userHas(req.user, k))) return next();
        // Phase D4: the audit middleware's res.on('finish') handler cannot see the error object, so
        // the denied key is parked on the response for it to record (Audit Trail → Denied access).
        res.locals.deniedPermission = keys[0] ?? null;
        res.locals.deniedPermissions = keys;
        next(
            new ApiError(
                403,
                // The SEC-17 wording only when the registry itself withholds every key from admin (a
                // clinical act); an admin refused a key the hospital revoked by override gets the
                // generic message.
                role === 'admin' && keys.length > 0 && keys.every((k) => !roleHas('admin', k))
                    ? 'This action requires a clinical role — an administrator account cannot perform it.'
                    : 'You do not have permission to perform this action',
                { permission: keys[0] ?? null, permissions: keys },
                'PERMISSION_DENIED',
            ),
        );
    };
