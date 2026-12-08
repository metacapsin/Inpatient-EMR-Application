/**
 * Department worklists (RBAC Phase B, docs/healthcare-audit/rbac/04-next-implementation-plan.md §3).
 *
 * One endpoint per portal, each returning `{ tiles, rows }` and gated by the same permission key
 * that gates the portal route in the frontend. Portals READ: they project existing tables and link
 * to the existing screens for every write (place order, collect, result, sign, acknowledge). All
 * queries are tenant-scoped. Patient identity is withheld from roles without `patients.view`
 * (lib/worklists/common.js `patientDisplay`).
 */
import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db/pool.js';
import { h, ok, parse } from '../lib/http.js';
import { requirePermission } from '../middleware/auth.js';
import { roleHas } from '../lib/permissions.js';
import { ageMinutes, iso, tile } from '../lib/worklists/common.js';

export const worklistsRouter = Router();

/**
 * Portal registry: route, permission and endpoint, in the plan's delivery order. `GET /api/worklists`
 * lists the ones the caller may open (used by the landing redirect fallback and the quick-access
 * surface); each portal's own endpoint is added below as it ships.
 */
export const PORTALS = Object.freeze([
    { key: 'lab', label: 'Lab worklist', route: '/app/lab/worklist', permission: 'labs.worklist' },
    { key: 'imaging', label: 'Imaging worklist', route: '/app/imaging/worklist', permission: 'imaging.worklist' },
    { key: 'provider', label: 'Provider worklist', route: '/app/worklist/provider', permission: 'orders.cosign' },
    { key: 'nursing', label: 'Nursing worklist', route: '/app/worklist/nursing', permission: 'mar.administer' },
    { key: 'unit', label: 'Unit overview', route: '/app/worklist/nursing', permission: 'beds.manage' },
    { key: 'pharmacy', label: 'Pharmacy queue', route: '/app/pharmacy/queue', permission: 'meds.verify' },
    { key: 'him', label: 'Medical records queue', route: '/app/him/queue', permission: 'documents.upload' },
    { key: 'front-desk', label: 'Front-desk board', route: '/app/front-desk', permission: 'patients.register' },
]);

worklistsRouter.get('/api/worklists', h(async (req, res) => {
    ok(res, PORTALS.filter((p) => roleHas(req.user.role, p.permission)).map(({ key, label, route }) => ({ key, label, route })));
}));

// Shared helpers for the endpoints below -----------------------------------------------------------

const todayStart = `date_trunc('day', now())`;

/** Count helper: `SELECT count(*)::int AS n FROM ... WHERE ...` with tenant as $1. */
async function count(sql, params) {
    return (await query(sql, params)).rows[0]?.n ?? 0;
}

void z; void parse; void ageMinutes; void iso; void tile; void count; void todayStart; void requirePermission;
