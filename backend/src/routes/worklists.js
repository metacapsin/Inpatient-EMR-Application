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
import { LOCATION_COLUMNS, PRIORITY_ORDER, ageMinutes, encounterLocationJoin, iso, patientDisplay, tile } from '../lib/worklists/common.js';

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


// ------------------------------------------------------------------------------------ 1. Lab
// GET /api/worklists/lab?status=to_collect|in_progress|resulted_today|all   (labs.worklist)
// Rows: lab_orders joined to patient + active bed. Tiles: to collect (Ordered), in progress
// (Collected / In Progress), resulted today, critical unacknowledged results. Every action on the
// page links to the chart's Lab Orders tab where collect / result / flag already live.
const LAB_STATUS_WHERE = {
    to_collect: `lo.order_status = 'Ordered'`,
    in_progress: `lo.order_status IN ('Collected', 'In Progress')`,
    resulted_today: `lo.order_status = 'Resulted' AND lo.resulted_at >= ${todayStart}`,
    all: `lo.order_status IN ('Ordered', 'Collected', 'In Progress')`,
};

worklistsRouter.get('/api/worklists/lab', requirePermission('labs.worklist'), h(async (req, res) => {
    const q = parse(z.object({ status: z.enum(['to_collect', 'in_progress', 'resulted_today', 'all']).default('to_collect') }), req.query);
    const t = req.user.tenantId;
    const [toCollect, inProgress, resultedToday, criticalOpen] = await Promise.all([
        count(`SELECT count(*)::int AS n FROM lab_orders lo WHERE lo.tenant_id = $1 AND ${LAB_STATUS_WHERE.to_collect}`, [t]),
        count(`SELECT count(*)::int AS n FROM lab_orders lo WHERE lo.tenant_id = $1 AND ${LAB_STATUS_WHERE.in_progress}`, [t]),
        count(`SELECT count(*)::int AS n FROM lab_orders lo WHERE lo.tenant_id = $1 AND ${LAB_STATUS_WHERE.resulted_today}`, [t]),
        count(`SELECT count(*)::int AS n FROM lab_results lr WHERE lr.tenant_id = $1 AND lr.is_critical AND lr.acknowledged_at IS NULL`, [t]),
    ]);
    const r = await query(
        `SELECT lo.id, lo.patient_id, lo.encounter_id, lo.order_status, lo.priority, lo.lab_tests, lo.accession_number,
                lo.ordering_provider_name, lo.created_at, lo.collected_at, lo.resulted_at,
                p.first_name, p.last_name, p.mrn,
                ${LOCATION_COLUMNS},
                (SELECT count(*)::int FROM lab_results lr WHERE lr.lab_order_id = lo.id AND lr.is_critical AND lr.acknowledged_at IS NULL) AS critical_open
         FROM lab_orders lo
         JOIN patients p ON p.id = lo.patient_id
         ${encounterLocationJoin('COALESCE(lo.encounter_id, (SELECT e2.id FROM encounters e2 WHERE e2.patient_id = lo.patient_id AND e2.status <> \'discharged\' ORDER BY e2.admitted_at DESC LIMIT 1))')}
         WHERE lo.tenant_id = $1 AND ${LAB_STATUS_WHERE[q.status]}
         ORDER BY ${PRIORITY_ORDER('lo.priority')}, lo.created_at ASC
         LIMIT 500`,
        [t],
    );
    ok(res, {
        tiles: [
            tile('to_collect', 'To collect', toCollect, toCollect ? 'warning' : undefined),
            tile('in_progress', 'In progress', inProgress, 'info'),
            tile('resulted_today', 'Resulted today', resultedToday, 'success'),
            tile('critical_open', 'Critical unacknowledged', criticalOpen, criticalOpen ? 'danger' : undefined),
        ],
        rows: r.rows.map((x) => ({
            id: x.id,
            ...patientDisplay(req, x),
            status: x.order_status,
            priority: x.priority,
            tests: Array.isArray(x.lab_tests) ? x.lab_tests.map((lt) => lt?.name ?? lt?.code ?? '').filter(Boolean) : [],
            accessionNumber: x.accession_number ?? null,
            orderedBy: x.ordering_provider_name ?? null,
            orderedAt: iso(x.created_at),
            collectedAt: iso(x.collected_at),
            resultedAt: iso(x.resulted_at),
            ageMinutes: ageMinutes(x.order_status === 'Resulted' ? x.resulted_at : x.created_at),
            criticalOpen: x.critical_open ?? 0,
        })),
    });
}));

// -------------------------------------------------------------------------------- 2. Imaging
// GET /api/worklists/imaging?status=ordered|in_progress|awaiting_read|critical|all  (imaging.worklist)
// Rows: radiology_orders with the Phase 1 safety fields (pregnancy status, contrast allergy) as
// badges. Tiles: ordered, in progress, awaiting read (performed / preliminary, no final report),
// critical findings not yet communicated. Actions link to the chart Radiology tab.
const RAD_OPEN = `ro.status NOT IN ('Final', 'Amended', 'Cancelled')`;
const RAD_STATUS_WHERE = {
    ordered: `ro.status IN ('Ordered', 'Scheduled')`,
    in_progress: `ro.status IN ('Patient Arrived', 'In Progress') AND ro.performed_at IS NULL`,
    awaiting_read: `(ro.status = 'Preliminary' OR (ro.performed_at IS NOT NULL AND ${RAD_OPEN}))`,
    critical: `ro.critical_value AND ro.critical_value_notified_at IS NULL`,
    all: RAD_OPEN,
};

worklistsRouter.get('/api/worklists/imaging', requirePermission('imaging.worklist'), h(async (req, res) => {
    const q = parse(z.object({ status: z.enum(['ordered', 'in_progress', 'awaiting_read', 'critical', 'all']).default('ordered') }), req.query);
    const t = req.user.tenantId;
    const countWhere = (w) => count(`SELECT count(*)::int AS n FROM radiology_orders ro WHERE ro.tenant_id = $1 AND ${w}`, [t]);
    const [ordered, inProgress, awaitingRead, critical] = await Promise.all([
        countWhere(RAD_STATUS_WHERE.ordered), countWhere(RAD_STATUS_WHERE.in_progress), countWhere(RAD_STATUS_WHERE.awaiting_read), countWhere(RAD_STATUS_WHERE.critical),
    ]);
    const r = await query(
        `SELECT ro.id, ro.patient_id, ro.encounter_id, ro.status, ro.priority, ro.modality, ro.body_region, ro.laterality, ro.contrast,
                ro.clinical_indication, ro.transport_required, ro.scheduled_for, ro.ordered_by_name, ro.ordered_at, ro.performed_at,
                ro.critical_value, ro.critical_value_notified_at, ro.pregnancy_status, ro.contrast_allergy,
                p.first_name, p.last_name, p.mrn,
                ${LOCATION_COLUMNS}
         FROM radiology_orders ro
         JOIN patients p ON p.id = ro.patient_id
         ${encounterLocationJoin('ro.encounter_id')}
         WHERE ro.tenant_id = $1 AND ${RAD_STATUS_WHERE[q.status]}
         ORDER BY ${PRIORITY_ORDER('ro.priority')}, ro.ordered_at ASC
         LIMIT 500`,
        [t],
    );
    ok(res, {
        tiles: [
            tile('ordered', 'Ordered', ordered, ordered ? 'warning' : undefined),
            tile('in_progress', 'In progress', inProgress, 'info'),
            tile('awaiting_read', 'Awaiting read', awaitingRead, 'info'),
            tile('critical', 'Critical open', critical, critical ? 'danger' : undefined),
        ],
        rows: r.rows.map((x) => ({
            id: x.id,
            ...patientDisplay(req, x),
            status: x.status,
            priority: x.priority,
            modality: x.modality,
            bodyRegion: x.body_region,
            laterality: x.laterality ?? null,
            contrast: x.contrast ?? null,
            clinicalIndication: x.clinical_indication ?? null,
            transportRequired: Boolean(x.transport_required),
            scheduledFor: iso(x.scheduled_for),
            orderedBy: x.ordered_by_name ?? null,
            orderedAt: iso(x.ordered_at),
            performedAt: iso(x.performed_at),
            criticalOpen: Boolean(x.critical_value) && !x.critical_value_notified_at,
            // Safety badges (SAF: pregnancy / contrast allergy captured at order entry, module 21).
            pregnancyStatus: x.pregnancy_status ?? null,
            contrastAllergy: x.contrast_allergy ?? null,
            ageMinutes: ageMinutes(x.ordered_at),
        })),
    });
}));
