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
import { LOCATION_COLUMNS, PRIORITY_ORDER, activeLocationJoin, ageMinutes, encounterLocationJoin, iso, patientDisplay, tile } from '../lib/worklists/common.js';

export const worklistsRouter = Router();

/**
 * Portal registry: route, permission and endpoint, in the plan's delivery order. `GET /api/worklists`
 * lists the ones the caller may open (used by the landing redirect fallback and the quick-access
 * surface); each portal's own endpoint is added below as it ships.
 */
export const PORTALS = Object.freeze([
    { key: 'lab', label: 'Lab worklist', route: '/app/lab/worklist', permission: 'labs.worklist' },
    { key: 'imaging', label: 'Imaging worklist', route: '/app/imaging/worklist', permission: 'imaging.worklist' },
    // Plan §3 lists orders.place "(physician)"; nurses also hold orders.place (verbal orders, Phase A
    // deviation), so the physician-only co-sign key is the gate that matches the plan's intent.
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

// ------------------------------------------------------------------------------- 3. Provider
// GET /api/worklists/provider?tab=patients|notes|results|cosign   (orders.cosign — physician)
// "Mine" = encounters where attending_physician_id = me (plan §1: encounters.attending_physician_id).
// Tiles: my patients, my unsigned notes, critical results to review on my patients, co-signs pending
// (verbal CPOE orders and nurse notes on my patients awaiting a physician co-signature). Rows carry
// `kind` so the page can switch columns per tab. Writes stay on the chart / clinical workspace /
// orders dashboard.
const MY_ENCOUNTERS = `e.tenant_id = $1 AND e.status <> 'discharged' AND e.attending_physician_id = $2`;

worklistsRouter.get('/api/worklists/provider', requirePermission('orders.cosign'), h(async (req, res) => {
    const q = parse(z.object({ tab: z.enum(['patients', 'notes', 'results', 'cosign']).default('patients') }), req.query);
    const t = req.user.tenantId;
    const me = req.user.id;
    const [myPatients, unsignedNotes, resultsToReview, cosignOrders, cosignNotes] = await Promise.all([
        count(`SELECT count(*)::int AS n FROM encounters e WHERE ${MY_ENCOUNTERS}`, [t, me]),
        count(`SELECT count(*)::int AS n FROM clinical_notes cn WHERE cn.tenant_id = $1 AND cn.status = 'draft' AND cn.created_by = $2`, [t, me]),
        count(
            `SELECT count(*)::int AS n FROM lab_results lr
             WHERE lr.tenant_id = $1 AND lr.is_critical AND lr.acknowledged_at IS NULL
               AND (EXISTS (SELECT 1 FROM encounters e WHERE ${MY_ENCOUNTERS} AND e.patient_id = lr.patient_id)
                    OR EXISTS (SELECT 1 FROM lab_orders lo WHERE lo.id = lr.lab_order_id AND lo.created_by = $2))`,
            [t, me],
        ),
        count(
            `SELECT count(*)::int AS n FROM orders o JOIN encounters e ON e.id = o.encounter_id
             WHERE o.tenant_id = $1 AND o.requires_cosign AND o.cosigned_by IS NULL AND o.status NOT IN ('cancelled', 'discontinued') AND ${MY_ENCOUNTERS}`,
            [t, me],
        ),
        count(
            `SELECT count(*)::int AS n FROM clinical_notes cn JOIN encounters e ON e.id = cn.encounter_id
             WHERE cn.tenant_id = $1 AND cn.requires_cosign AND cn.cosigned_at IS NULL AND cn.status = 'signed' AND ${MY_ENCOUNTERS}`,
            [t, me],
        ),
    ]);

    let rows = [];
    if (q.tab === 'patients') {
        const r = await query(
            `SELECT e.id AS encounter_id, e.patient_id, e.admitted_at, e.diagnosis, e.admission_type, e.status AS encounter_status,
                    p.first_name, p.last_name, p.mrn,
                    ${LOCATION_COLUMNS},
                    (SELECT count(*)::int FROM clinical_notes cn WHERE cn.encounter_id = e.id AND cn.status = 'draft') AS draft_notes,
                    (SELECT count(*)::int FROM lab_results lr WHERE lr.patient_id = e.patient_id AND lr.is_critical AND lr.acknowledged_at IS NULL) AS critical_open,
                    (SELECT count(*)::int FROM orders o WHERE o.encounter_id = e.id AND o.requires_cosign AND o.cosigned_by IS NULL AND o.status NOT IN ('cancelled','discontinued')) AS cosign_open
             FROM encounters e
             JOIN patients p ON p.id = e.patient_id
             LEFT JOIN beds b ON b.id = e.bed_id LEFT JOIN rooms rm ON rm.id = b.room_id LEFT JOIN wards w ON w.id = rm.ward_id
             WHERE ${MY_ENCOUNTERS}
             ORDER BY w.name, rm.room_number, b.label, e.admitted_at`,
            [t, me],
        );
        rows = r.rows.map((x) => ({
            id: x.encounter_id,
            kind: 'patient',
            ...patientDisplay(req, x),
            diagnosis: x.diagnosis ?? null,
            admissionType: x.admission_type ?? null,
            encounterStatus: x.encounter_status,
            admittedAt: iso(x.admitted_at),
            ageMinutes: ageMinutes(x.admitted_at),
            draftNotes: x.draft_notes,
            criticalOpen: x.critical_open,
            cosignOpen: x.cosign_open,
        }));
    } else if (q.tab === 'notes') {
        const r = await query(
            `SELECT cn.id, cn.patient_id, cn.encounter_id, cn.note_type, cn.title, cn.created_at, cn.updated_at,
                    p.first_name, p.last_name, p.mrn, ${LOCATION_COLUMNS}
             FROM clinical_notes cn
             JOIN patients p ON p.id = cn.patient_id
             ${encounterLocationJoin('cn.encounter_id')}
             WHERE cn.tenant_id = $1 AND cn.status = 'draft' AND cn.created_by = $2
             ORDER BY cn.created_at ASC LIMIT 500`,
            [t, me],
        );
        rows = r.rows.map((x) => ({
            id: x.id,
            kind: 'note',
            ...patientDisplay(req, x),
            noteType: x.note_type,
            title: x.title ?? null,
            createdAt: iso(x.created_at),
            updatedAt: iso(x.updated_at),
            ageMinutes: ageMinutes(x.created_at),
        }));
    } else if (q.tab === 'results') {
        const r = await query(
            `SELECT lr.id, lr.patient_id, lr.lab_order_id, lr.test_name, lr.value_num, lr.value_text, lr.unit, lr.abnormal_flag, lr.status AS result_status, lr.resulted_at,
                    p.first_name, p.last_name, p.mrn, ${LOCATION_COLUMNS}
             FROM lab_results lr
             JOIN patients p ON p.id = lr.patient_id
             ${activeLocationJoin('lr')}
             WHERE lr.tenant_id = $1 AND lr.is_critical AND lr.acknowledged_at IS NULL
               AND (EXISTS (SELECT 1 FROM encounters ex WHERE ex.tenant_id = $1 AND ex.status <> 'discharged' AND ex.attending_physician_id = $2 AND ex.patient_id = lr.patient_id)
                    OR EXISTS (SELECT 1 FROM lab_orders lo WHERE lo.id = lr.lab_order_id AND lo.created_by = $2))
             ORDER BY lr.resulted_at ASC LIMIT 500`,
            [t, me],
        );
        rows = r.rows.map((x) => ({
            id: x.id,
            kind: 'result',
            ...patientDisplay(req, x),
            labOrderId: x.lab_order_id,
            testName: x.test_name,
            value: x.value_num !== null && x.value_num !== undefined ? `${Number(x.value_num)} ${x.unit ?? ''}`.trim() : x.value_text ?? '',
            abnormalFlag: x.abnormal_flag ?? null,
            resultStatus: x.result_status,
            resultedAt: iso(x.resulted_at),
            ageMinutes: ageMinutes(x.resulted_at),
        }));
    } else {
        const [ro, rn] = await Promise.all([
            query(
                `SELECT o.id, o.patient_id, o.encounter_id, o.order_type, o.status, o.ordered_at, o.is_verbal, o.ref_table, o.ref_id,
                        ou.first_name AS ob_first, ou.last_name AS ob_last,
                        p.first_name, p.last_name, p.mrn, ${LOCATION_COLUMNS}
                 FROM orders o
                 JOIN encounters e ON e.id = o.encounter_id
                 JOIN patients p ON p.id = o.patient_id
                 LEFT JOIN users ou ON ou.id = o.ordered_by
                 LEFT JOIN beds b ON b.id = e.bed_id LEFT JOIN rooms rm ON rm.id = b.room_id LEFT JOIN wards w ON w.id = rm.ward_id
                 WHERE o.tenant_id = $1 AND o.requires_cosign AND o.cosigned_by IS NULL AND o.status NOT IN ('cancelled','discontinued') AND ${MY_ENCOUNTERS}
                 ORDER BY o.ordered_at ASC LIMIT 500`,
                [t, me],
            ),
            query(
                `SELECT cn.id, cn.patient_id, cn.encounter_id, cn.note_type, cn.title, cn.signed_at,
                        su.first_name AS sb_first, su.last_name AS sb_last,
                        p.first_name, p.last_name, p.mrn, ${LOCATION_COLUMNS}
                 FROM clinical_notes cn
                 JOIN encounters e ON e.id = cn.encounter_id
                 JOIN patients p ON p.id = cn.patient_id
                 LEFT JOIN users su ON su.id = cn.signed_by
                 LEFT JOIN beds b ON b.id = e.bed_id LEFT JOIN rooms rm ON rm.id = b.room_id LEFT JOIN wards w ON w.id = rm.ward_id
                 WHERE cn.tenant_id = $1 AND cn.requires_cosign AND cn.cosigned_at IS NULL AND cn.status = 'signed' AND ${MY_ENCOUNTERS}
                 ORDER BY cn.signed_at ASC LIMIT 500`,
                [t, me],
            ),
        ]);
        rows = [
            ...ro.rows.map((x) => ({
                id: x.id,
                kind: 'order',
                ...patientDisplay(req, x),
                orderType: x.order_type,
                status: x.status,
                isVerbal: Boolean(x.is_verbal),
                enteredBy: [x.ob_first, x.ob_last].filter(Boolean).join(' ') || null,
                orderedAt: iso(x.ordered_at),
                ageMinutes: ageMinutes(x.ordered_at),
            })),
            ...rn.rows.map((x) => ({
                id: x.id,
                kind: 'note',
                ...patientDisplay(req, x),
                noteType: x.note_type,
                title: x.title ?? null,
                enteredBy: [x.sb_first, x.sb_last].filter(Boolean).join(' ') || null,
                signedAt: iso(x.signed_at),
                ageMinutes: ageMinutes(x.signed_at),
            })),
        ].sort((a, b) => (b.ageMinutes ?? 0) - (a.ageMinutes ?? 0));
    }

    ok(res, {
        tiles: [
            tile('patients', 'My patients', myPatients, 'info'),
            tile('notes', 'Unsigned notes', unsignedNotes, unsignedNotes ? 'warning' : undefined),
            tile('results', 'Results to review', resultsToReview, resultsToReview ? 'danger' : undefined),
            tile('cosign', 'Co-signs pending', cosignOrders + cosignNotes, cosignOrders + cosignNotes ? 'warning' : undefined),
        ],
        rows,
    });
}));
