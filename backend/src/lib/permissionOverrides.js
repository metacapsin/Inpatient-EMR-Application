import { query } from '../db/pool.js';

/**
 * Per-tenant permission overrides (RBAC Phase D, D1): the `role_permission_overrides` rows for a
 * tenant, cached in memory so `requireAuth` pays one Map lookup per request instead of a query.
 *
 * Cache discipline: every write path in routes/permissionOverrides.js calls `invalidate(tenantId)`
 * after its UPDATE, so a change takes effect on the very next request in this process. A short TTL
 * backstops multi-process deployments (two API processes behind a load balancer do not share this
 * Map) — the worst case there is `CACHE_TTL_MS` of staleness, which is acceptable for an admin
 * configuration change and far better than a query per request.
 */
const CACHE_TTL_MS = 60_000;

/** tenantId -> { rows: Override[], loadedAt: number, version: number } */
const cache = new Map();
let version = 0;

/** @typedef {{ role: string, permission: string, effect: 'grant' | 'revoke', reason: string | null, createdBy: string | null, createdAt: Date }} Override */

/** @param {string} tenantId @returns {Promise<Override[]>} */
export async function loadOverrides(tenantId) {
    if (!tenantId) return [];
    const hit = cache.get(tenantId);
    if (hit && Date.now() - hit.loadedAt < CACHE_TTL_MS) return hit.rows;
    // Generation guard: if an override write invalidates the tenant while this SELECT is in flight,
    // the rows we read may predate the commit — return them for this request but do not cache them,
    // or the next 60 s of requests would see pre-change permissions.
    const generation = version;
    const r = await query(
        `SELECT role, permission, effect, reason, created_by, created_at FROM role_permission_overrides WHERE tenant_id = $1 ORDER BY role, permission`,
        [tenantId],
    );
    const rows = r.rows.map((x) => ({ role: x.role, permission: x.permission, effect: x.effect, reason: x.reason ?? null, createdBy: x.created_by ?? null, createdAt: x.created_at }));
    if (generation === version) cache.set(tenantId, { rows, loadedAt: Date.now(), version });
    return rows;
}

/** Drop the cached set for a tenant (called after every override write). */
export function invalidate(tenantId) {
    cache.delete(tenantId);
    version++;
}

/** Bumped on every load/invalidate — exposed for tests and diagnostics, not for logic. */
export function cacheVersion() {
    return version;
}

/** Test hook: wipe every tenant's cached overrides. */
export function clearOverrideCache() {
    cache.clear();
}
