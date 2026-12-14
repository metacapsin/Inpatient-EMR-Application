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
import { ApiError, h, ok as okHttp, parse } from '../lib/http.js';
import { requirePermission } from '../middleware/auth.js';
import { userHas } from '../lib/permissions.js';
import { currentShift } from '../lib/criticalNotify.js';
import { REQUIRED_DISCHARGE_CONSENTS } from './consent.js';
import { LOCATION_COLUMNS, PRIORITY_ORDER, activeLocationJoin, ageMinutes, encounterLocationJoin, iso, patientDisplay, tile } from '../lib/worklists/common.js';

export const worklistsRouter = Router();

/** Every row query stops here; the payload says so (`truncated`) so the page can tell the user. */
export const ROW_LIMIT = 500;
const ok = (res, data) =>
    okHttp(res, data && !Array.isArray(data) && Array.isArray(data.rows) ? { ...data, truncated: data.rows.length >= ROW_LIMIT } : data);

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
    ok(res, PORTALS.filter((p) => userHas(req.user, p.permission)).map(({ key, label, route }) => ({ key, label, route })));
}));

// Shared helpers for the endpoints below -----------------------------------------------------------

const todayStart = `date_trunc('day', now())`;

/** Phase D3: 'attending' | 'charge' | null — the latest escalation step fired on an unacknowledged critical. */
const escalationStep = (x) => (x.acknowledged_at ? null : x.escalated_attending_at ? 'attending' : x.escalated_at ? 'charge' : null);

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
    // Phase C: replaces the `critical_open` slot (plan §3 hook) — criticals are now visible from the
    // results inbox instead; this tab is for the new preliminary -> verify hand-off.
    awaiting_verify: `EXISTS (SELECT 1 FROM lab_results lr WHERE lr.lab_order_id = lo.id AND lr.status = 'preliminary')`,
    all: `lo.order_status IN ('Ordered', 'Collected', 'In Progress')`, // "all open" — resulted / cancelled excluded
};

worklistsRouter.get('/api/worklists/lab', requirePermission('labs.worklist'), h(async (req, res) => {
    const q = parse(z.object({ status: z.enum(['to_collect', 'in_progress', 'resulted_today', 'awaiting_verify', 'all']).default('to_collect') }), req.query);
    const t = req.user.tenantId;
    const [toCollect, inProgress, resultedToday, awaitingVerify] = await Promise.all([
        count(`SELECT count(*)::int AS n FROM lab_orders lo WHERE lo.tenant_id = $1 AND ${LAB_STATUS_WHERE.to_collect}`, [t]),
        count(`SELECT count(*)::int AS n FROM lab_orders lo WHERE lo.tenant_id = $1 AND ${LAB_STATUS_WHERE.in_progress}`, [t]),
        count(`SELECT count(*)::int AS n FROM lab_orders lo WHERE lo.tenant_id = $1 AND ${LAB_STATUS_WHERE.resulted_today}`, [t]),
        count(`SELECT count(*)::int AS n FROM lab_orders lo WHERE lo.tenant_id = $1 AND ${LAB_STATUS_WHERE.awaiting_verify}`, [t]),
    ]);
    const r = await query(
        `SELECT lo.id, lo.patient_id, lo.encounter_id, lo.order_status, lo.priority, lo.lab_tests, lo.accession_number,
                lo.ordering_provider_name, lo.created_at, lo.collected_at, lo.resulted_at,
                p.first_name, p.last_name, p.mrn,
                ${LOCATION_COLUMNS},
                (SELECT count(*)::int FROM lab_results lr WHERE lr.lab_order_id = lo.id AND lr.is_critical AND lr.acknowledged_at IS NULL) AS critical_open,
                (SELECT count(*)::int FROM lab_results lr WHERE lr.lab_order_id = lo.id AND lr.status = 'preliminary') AS preliminary_open
         FROM lab_orders lo
         JOIN patients p ON p.id = lo.patient_id
         ${encounterLocationJoin('COALESCE(lo.encounter_id, (SELECT e2.id FROM encounters e2 WHERE e2.patient_id = lo.patient_id AND e2.status <> \'discharged\' ORDER BY e2.admitted_at DESC LIMIT 1))')}
         WHERE lo.tenant_id = $1 AND ${LAB_STATUS_WHERE[q.status]}
         ORDER BY ${PRIORITY_ORDER('lo.priority')}, lo.created_at ASC
         LIMIT ${ROW_LIMIT}`,
        [t],
    );
    ok(res, {
        tiles: [
            tile('to_collect', 'To collect', toCollect, toCollect ? 'warning' : undefined),
            tile('in_progress', 'In progress', inProgress, 'info'),
            tile('resulted_today', 'Resulted today', resultedToday, 'success'),
            tile('awaiting_verify', 'Awaiting verify', awaitingVerify, awaitingVerify ? 'warning' : undefined),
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
            preliminaryOpen: x.preliminary_open ?? 0,
        })),
    });
}));

// -------------------------------------------------------------------------- 1b. Results inbox
// GET /api/worklists/results?tab=critical|final|reviewed   (labs.result.view)
// Phase C hook (plan §3, C1): the provider/nursing endpoints already compute "results to review" and
// "critical to acknowledge" counts; this is the standalone page those tiles link to, reusing the same
// scope chain. Physician = my patients (attending) or my orders; nurse/charge nurse = the nursing
// scope chain (assigned beds -> unit -> all); everyone else holding `labs.result.view` (pharmacist,
// quality, admin) sees every result — pharmacist is read-only here (no verify/review permission).
async function resultsInboxScope(req, unitId, params) {
    if (req.user.role === 'physician') {
        const a = params.push(req.user.id);
        const b = params.push(req.user.id);
        return ` AND (e.attending_physician_id = $${a} OR lo.created_by = $${b})`;
    }
    if (req.user.role === 'nurse' || req.user.role === 'charge_nurse') {
        return scopeWhere(await nursingScope(req, unitId), params);
    }
    return '';
}
const RESULTS_INBOX_WHERE = {
    critical: `lr.is_critical AND lr.acknowledged_at IS NULL`,
    final: `lr.status IN ('final', 'corrected') AND NOT lr.is_critical AND lr.reviewed_at IS NULL`,
    reviewed: `(lr.reviewed_at IS NOT NULL) OR (lr.is_critical AND lr.acknowledged_at IS NOT NULL)`,
};

/** Imaging scope mirrors resultsInboxScope but joins directly off `ro.encounter_id` (radiology_orders
 *  already carries it — no need to go via the patient's active encounter). Phase C C2: the 'final'
 *  tab unions imaging finals with a report attached. */
async function imagingResultsScope(req, unitId, params) {
    if (req.user.role === 'physician') {
        const a = params.push(req.user.id);
        const b = params.push(req.user.id);
        return ` AND (e.attending_physician_id = $${a} OR ro.ordered_by = $${b})`;
    }
    if (req.user.role === 'nurse' || req.user.role === 'charge_nurse') {
        return scopeWhere(await nursingScope(req, unitId), params);
    }
    return '';
}
const IMAGING_FINAL_WHERE = `ro.status IN ('Final', 'Amended') AND ro.report_document_id IS NOT NULL`;

async function countImagingFinal(req, unitId) {
    const params = [req.user.tenantId];
    const scopeWhere = await imagingResultsScope(req, unitId, params);
    return count(
        `SELECT count(*)::int AS n FROM radiology_orders ro
         LEFT JOIN encounters e ON e.id = ro.encounter_id
         LEFT JOIN beds b ON b.id = e.bed_id LEFT JOIN rooms rm ON rm.id = b.room_id LEFT JOIN wards w ON w.id = rm.ward_id
         WHERE ro.tenant_id = $1 AND ${IMAGING_FINAL_WHERE}${scopeWhere}`,
        params,
    );
}
async function imagingFinalRows(req, unitId) {
    const params = [req.user.tenantId];
    const scopeWhere = await imagingResultsScope(req, unitId, params);
    const r = await query(
        `SELECT ro.*, p.first_name, p.last_name, p.mrn, ${LOCATION_COLUMNS}
         FROM radiology_orders ro
         JOIN patients p ON p.id = ro.patient_id
         LEFT JOIN encounters e ON e.id = ro.encounter_id
         LEFT JOIN beds b ON b.id = e.bed_id LEFT JOIN rooms rm ON rm.id = b.room_id LEFT JOIN wards w ON w.id = rm.ward_id
         WHERE ro.tenant_id = $1 AND ${IMAGING_FINAL_WHERE}${scopeWhere}
         ORDER BY ro.resulted_at DESC
         LIMIT ${ROW_LIMIT}`,
        params,
    );
    return r.rows.map((x) => ({
        id: x.id,
        type: 'imaging',
        ...patientDisplay(req, x),
        testName: `${x.modality} ${x.body_region}`.trim(),
        value: x.impression ?? x.findings ?? '',
        unit: '',
        status: x.status === 'Amended' ? 'corrected' : 'final',
        isCritical: Boolean(x.critical_value),
        acknowledgedAt: null,
        reviewedAt: null,
        escalation: null,
        labOrderId: null,
        radiologyOrderId: x.id,
        reportDownloadUrl: `/api/Radiology/order/${x.id}/report/download`,
        accessionNumber: null,
        resultedAt: iso(x.resulted_at),
        ageMinutes: ageMinutes(x.resulted_at),
    }));
}

worklistsRouter.get('/api/worklists/results', requirePermission('labs.result.view'), h(async (req, res) => {
    const q = parse(z.object({ tab: z.enum(['critical', 'final', 'reviewed']).default('critical'), unit: z.string().trim().min(1).optional() }), req.query);
    const t = req.user.tenantId;
    const countFor = async (tab) => {
        const params = [t];
        const scopeWhere = await resultsInboxScope(req, q.unit, params);
        return count(
            `SELECT count(*)::int AS n FROM lab_results lr JOIN lab_orders lo ON lo.id = lr.lab_order_id
             LEFT JOIN encounters e ON e.patient_id = lr.patient_id AND e.status <> 'discharged'
             LEFT JOIN beds b ON b.id = e.bed_id LEFT JOIN rooms rm ON rm.id = b.room_id LEFT JOIN wards w ON w.id = rm.ward_id
             WHERE lr.tenant_id = $1 AND ${RESULTS_INBOX_WHERE[tab]}${scopeWhere}`,
            params,
        );
    };
    const [critical, labFinal, reviewed, imgFinal] = await Promise.all([countFor('critical'), countFor('final'), countFor('reviewed'), countImagingFinal(req, q.unit)]);
    const final = labFinal + imgFinal;
    const params = [t];
    const scopeWhere = await resultsInboxScope(req, q.unit, params);
    const r = await query(
        `SELECT lr.*, p.first_name, p.last_name, p.mrn, lo.accession_number, lo.id AS lab_order_id,
                ${LOCATION_COLUMNS}
         FROM lab_results lr
         JOIN lab_orders lo ON lo.id = lr.lab_order_id
         JOIN patients p ON p.id = lr.patient_id
         LEFT JOIN encounters e ON e.patient_id = lr.patient_id AND e.status <> 'discharged'
         LEFT JOIN beds b ON b.id = e.bed_id LEFT JOIN rooms rm ON rm.id = b.room_id LEFT JOIN wards w ON w.id = rm.ward_id
         WHERE lr.tenant_id = $1 AND ${RESULTS_INBOX_WHERE[q.tab]}${scopeWhere}
         ORDER BY lr.resulted_at DESC
         LIMIT ${ROW_LIMIT}`,
        params,
    );
    const labRows = r.rows.map((x) => ({
        id: x.id,
        type: 'lab',
        ...patientDisplay(req, x),
        testName: x.test_name,
        value: x.value_num !== null && x.value_num !== undefined ? String(Number(x.value_num)) : x.value_text ?? '',
        unit: x.unit ?? '',
        status: x.status,
        isCritical: x.is_critical,
        acknowledgedAt: iso(x.acknowledged_at),
        reviewedAt: iso(x.reviewed_at),
        // Phase D3: which escalation step has fired for an unacknowledged critical (null = none yet).
        escalation: escalationStep(x),
        labOrderId: x.lab_order_id,
        accessionNumber: x.accession_number ?? null,
        resultedAt: iso(x.resulted_at),
        ageMinutes: ageMinutes(x.resulted_at),
    }));
    // Only the 'final' tab unions imaging (plan §3 C2) — imaging has no separate "reviewed" step in
    // this phase, and its criticals are communicated through the chart, not this inbox's critical tab.
    const rows = q.tab === 'final' ? [...labRows, ...(await imagingFinalRows(req, q.unit))].sort((a, b) => (b.resultedAt ?? '').localeCompare(a.resultedAt ?? '')).slice(0, ROW_LIMIT) : labRows;
    // Phase D2: nurses see which scope applied (same chain as the nursing worklist); physicians 'mine'.
    const nursingScoped = req.user.role === 'nurse' || req.user.role === 'charge_nurse' ? await nursingScope(req, q.unit) : null;
    ok(res, {
        scope: nursingScoped ? nursingScoped.scope : req.user.role === 'physician' ? 'mine' : 'all',
        department: nursingScoped?.department ?? null,
        tiles: [
            tile('critical', 'Critical', critical, critical ? 'danger' : undefined),
            tile('final', 'Final, to review', final, final ? 'warning' : undefined),
            tile('reviewed', 'Reviewed', reviewed, 'success'),
        ],
        rows,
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
                ro.critical_value, ro.critical_value_notified_at, ro.pregnancy_status, ro.contrast_allergy, ro.report_document_id,
                p.first_name, p.last_name, p.mrn,
                ${LOCATION_COLUMNS}
         FROM radiology_orders ro
         JOIN patients p ON p.id = ro.patient_id
         ${encounterLocationJoin('ro.encounter_id')}
         WHERE ro.tenant_id = $1 AND ${RAD_STATUS_WHERE[q.status]}
         ORDER BY ${PRIORITY_ORDER('ro.priority')}, ro.ordered_at ASC
         LIMIT ${ROW_LIMIT}`,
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
            reportDocumentId: x.report_document_id ?? null,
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
             ORDER BY cn.created_at ASC LIMIT ${ROW_LIMIT}`,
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
                    lr.escalated_at, lr.escalated_attending_at,
                    p.first_name, p.last_name, p.mrn, ${LOCATION_COLUMNS}
             FROM lab_results lr
             JOIN patients p ON p.id = lr.patient_id
             ${activeLocationJoin('lr')}
             WHERE lr.tenant_id = $1 AND lr.is_critical AND lr.acknowledged_at IS NULL
               AND (EXISTS (SELECT 1 FROM encounters ex WHERE ex.tenant_id = $1 AND ex.status <> 'discharged' AND ex.attending_physician_id = $2 AND ex.patient_id = lr.patient_id)
                    OR EXISTS (SELECT 1 FROM lab_orders lo WHERE lo.id = lr.lab_order_id AND lo.created_by = $2))
             ORDER BY lr.resulted_at ASC LIMIT ${ROW_LIMIT}`,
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
            escalation: escalationStep(x),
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
                 ORDER BY o.ordered_at ASC LIMIT ${ROW_LIMIT}`,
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
                 ORDER BY cn.signed_at ASC LIMIT ${ROW_LIMIT}`,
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

// -------------------------------------------------------------------------------- 4. Nursing
// GET /api/worklists/nursing?unit=<wardId>   (mar.administer — nurse, charge nurse)
// Scope chain (plan §3 B2 #4, Phase D2): beds assigned to me on today's staffing assignment (current
// shift first) → my department's wards → the requested unit → every active encounter (scope reported
// back so the page can say which applied). Tiles: assigned patients, meds due this hour (±60 min: active inpatient
// medications' next_scheduled_time plus undocumented 'due' MAR rows), vitals overdue (> 4 h or
// never), critical results to acknowledge. Rows: one per patient.
const MEDS_DUE_WINDOW = `BETWEEN now() - interval '60 minutes' AND now() + interval '60 minutes'`;

/**
 * Nursing scope chain (Phase B, extended in Phase D2): beds assigned to me on today's staffing
 * assignment (current shift first) → the wards my department covers (`departments.ward_ids`) →
 * the requested `?unit=` → every active encounter. The applied step is reported back as `scope`
 * (`assigned` | `department` | `unit` | `all`) so the page can say which applied.
 *
 * A nurse whose department covers wards may only ask for a unit inside them; a caller holding
 * `beds.manage` (charge nurse, bed manager) may look across wards (plan §7 decision 2, read-only).
 * Physicians never pass through here (attending relationship instead); lab, imaging, pharmacy, HIM
 * and billing are facility-wide.
 */
async function nursingScope(req, unitId) {
    const t = req.user.tenantId;
    const shift = currentShift();
    const base = { shift, bedIds: null, wardIds: null, department: null, allowedWardIds: null };
    const dept = (
        await query(
            `SELECT d.id, d.name, d.ward_ids FROM users u JOIN departments d ON d.id = u.department_id
             WHERE u.id = $1 AND u.tenant_id = $2`,
            [req.user.id, t],
        )
    ).rows[0];
    const deptWards = dept && Array.isArray(dept.ward_ids) ? dept.ward_ids : [];
    const crossWard = userHas(req.user, 'beds.manage');
    if (dept) base.department = { id: dept.id, name: dept.name, wardIds: deptWards };
    if (deptWards.length && !crossWard) base.allowedWardIds = deptWards;

    const mine = await query(
        `SELECT DISTINCT jsonb_array_elements_text(na.assigned_bed_ids) AS bed_id, a.shift
         FROM staffing_nurse_assignments na JOIN staffing_assignments a ON a.id = na.assignment_id
         WHERE a.tenant_id = $1 AND a.assignment_date = CURRENT_DATE AND na.nurse_id = $2`,
        [t, req.user.id],
    );
    if (mine.rowCount && !unitId) {
        const onShift = mine.rows.filter((r) => r.shift === shift);
        const picked = onShift.length ? onShift : mine.rows;
        return { ...base, scope: 'assigned', bedIds: [...new Set(picked.map((r) => r.bed_id))] };
    }
    if (unitId) {
        if (base.allowedWardIds && !base.allowedWardIds.includes(unitId)) {
            throw new ApiError(403, 'That unit is outside your department. A charge nurse can view other wards.', { unitId }, 'UNIT_OUT_OF_SCOPE');
        }
        return { ...base, scope: 'unit', wardIds: [unitId] };
    }
    if (deptWards.length) return { ...base, scope: 'department', wardIds: deptWards };
    return { ...base, scope: 'all' };
}

/** `AND ...` fragment for the scope, pushing params; `wardAlias` is the wards table alias in the query. */
function scopeWhere(scope, params, { bedCol = 'e.bed_id', wardCol = 'w.id' } = {}) {
    if (scope.bedIds) { params.push(scope.bedIds); return ` AND ${bedCol} = ANY($${params.length}::text[])`; }
    if (scope.wardIds) { params.push(scope.wardIds); return ` AND ${wardCol} = ANY($${params.length}::text[])`; }
    return '';
}

worklistsRouter.get('/api/worklists/nursing', requirePermission('mar.administer'), h(async (req, res) => {
    const q = parse(z.object({ unit: z.string().trim().min(1).optional() }), req.query);
    const t = req.user.tenantId;
    const scope = await nursingScope(req, q.unit);
    const params = [t];
    const where = [`e.tenant_id = $1`, `e.status <> 'discharged'`];
    const scoped = scopeWhere(scope, params);
    if (scoped) where.push(scoped.replace(/^ AND /, ''));
    // The unit selector's options: the department's wards for a department nurse, every ward for a
    // caller who may look across wards (beds.manage) or who has no department.
    const allWards = (await query('SELECT id, name, code FROM wards WHERE tenant_id = $1 ORDER BY name', [t])).rows;
    const wards = scope.allowedWardIds ? allWards.filter((w) => scope.allowedWardIds.includes(w.id)) : allWards;
    const r = await query(
        `SELECT e.id AS encounter_id, e.patient_id, e.admitted_at, e.diagnosis, e.admission_type, e.attending_physician_id,
                p.first_name, p.last_name, p.mrn,
                ${LOCATION_COLUMNS}, rm.isolation_required, rm.isolation_type,
                au.first_name || ' ' || au.last_name AS attending_name,
                (SELECT max(hm.recorded_at) FROM health_metrics hm WHERE hm.patient_id = e.patient_id AND hm.recorded_at >= e.admitted_at) AS last_vitals_at,
                (SELECT count(*)::int FROM medications m WHERE m.patient_id = e.patient_id AND m.is_active AND coalesce(m.source, 'inpatient') <> 'home'
                    AND m.next_scheduled_time ${MEDS_DUE_WINDOW}
                    AND NOT EXISTS (SELECT 1 FROM mar_entries me WHERE me.medication_id = m.id AND me.scheduled_time = m.next_scheduled_time AND me.status <> 'due'))
                 + (SELECT count(*)::int FROM mar_entries me WHERE me.patient_id = e.patient_id AND me.status = 'due' AND me.scheduled_time ${MEDS_DUE_WINDOW}
                    AND NOT EXISTS (SELECT 1 FROM medications m2 WHERE m2.id = me.medication_id AND m2.next_scheduled_time = me.scheduled_time)) AS meds_due,
                (SELECT count(*)::int FROM lab_results lr WHERE lr.patient_id = e.patient_id AND lr.is_critical AND lr.acknowledged_at IS NULL) AS critical_open,
                (SELECT count(*)::int FROM orders o WHERE o.encounter_id = e.id AND o.status = 'active' AND o.acknowledged_at IS NULL) AS orders_to_ack
         FROM encounters e
         JOIN patients p ON p.id = e.patient_id
         LEFT JOIN beds b ON b.id = e.bed_id LEFT JOIN rooms rm ON rm.id = b.room_id LEFT JOIN wards w ON w.id = rm.ward_id
         LEFT JOIN users au ON au.id = e.attending_physician_id
         WHERE ${where.join(' AND ')}
         ORDER BY w.name, rm.room_number, b.label, e.admitted_at
         LIMIT ${ROW_LIMIT}`,
        params,
    );
    const rows = r.rows.map((x) => {
        const sinceVitals = ageMinutes(x.last_vitals_at);
        return {
            id: x.encounter_id,
            ...patientDisplay(req, x),
            diagnosis: x.diagnosis ?? null,
            admissionType: x.admission_type ?? null,
            attendingName: x.attending_name ?? null,
            isolation: Boolean(x.isolation_required),
            isolationType: x.isolation_type ?? null,
            admittedAt: iso(x.admitted_at),
            lastVitalsAt: iso(x.last_vitals_at),
            vitalsOverdue: sinceVitals === null || sinceVitals > 240,
            medsDue: x.meds_due ?? 0,
            criticalOpen: x.critical_open ?? 0,
            ordersToAcknowledge: x.orders_to_ack ?? 0,
            // "age" on a nursing row is time since the last vitals set (null = none this admission).
            ageMinutes: sinceVitals,
        };
    });
    ok(res, {
        scope: scope.scope,
        shift: scope.shift,
        unitId: scope.scope === 'unit' ? scope.wardIds[0] : null,
        // Phase D2: which wards the applied scope covers (department or unit), the department itself,
        // and the wards the caller may switch to (null = any ward — beds.manage or no department).
        wardIds: scope.wardIds,
        department: scope.department,
        wards: wards.map((w) => ({ id: w.id, name: w.name, code: w.code ?? null })),
        canViewAnyWard: !scope.allowedWardIds,
        tiles: [
            tile('patients', scope.scope === 'assigned' ? 'Assigned patients' : scope.scope === 'unit' ? 'Patients on unit' : scope.scope === 'department' ? 'Patients on my wards' : 'Active patients', rows.length, 'info'),
            tile('meds_due', 'Meds due this hour', rows.reduce((n, x) => n + x.medsDue, 0), rows.some((x) => x.medsDue) ? 'warning' : undefined),
            tile('vitals_overdue', 'Vitals overdue', rows.filter((x) => x.vitalsOverdue).length, rows.some((x) => x.vitalsOverdue) ? 'warning' : undefined),
            tile('critical', 'Critical to acknowledge', rows.reduce((n, x) => n + x.criticalOpen, 0), rows.some((x) => x.criticalOpen) ? 'danger' : undefined),
        ],
        rows,
    });
}));

// ------------------------------------------------------------------- 5. Charge nurse: unit view
// GET /api/worklists/unit?wardId=   (beds.manage — charge nurse, bed manager, admin)
// Rendered as an extra section on the nursing worklist. Ward: ?wardId → the ward of my staffing
// assignment today → the first ward. Tiles: census, open transfer requests touching the ward,
// beds awaiting clean, staff on shift. Rows: every bed on the ward with status, patient (identity
// per patients.view) and the nurse assigned today. Links: bed board, transfer queue, EVS queue.
worklistsRouter.get('/api/worklists/unit', requirePermission('beds.manage'), h(async (req, res) => {
    const q = parse(z.object({ wardId: z.string().trim().min(1).optional() }), req.query);
    const t = req.user.tenantId;
    const shift = currentShift();
    const wards = (await query('SELECT id, name, code FROM wards WHERE tenant_id = $1 ORDER BY name', [t])).rows;
    let wardId = q.wardId && wards.some((w) => w.id === q.wardId) ? q.wardId : null;
    if (!wardId) {
        const mine = await query(
            `SELECT a.ward_id FROM staffing_assignments a
             LEFT JOIN staffing_nurse_assignments na ON na.assignment_id = a.id
             WHERE a.tenant_id = $1 AND a.assignment_date = CURRENT_DATE AND (a.charge_nurse_id = $2 OR na.nurse_id = $2)
             ORDER BY (a.shift = $3) DESC LIMIT 1`,
            [t, req.user.id, shift],
        );
        wardId = mine.rows[0]?.ward_id ?? wards[0]?.id ?? null;
    }
    if (!wardId) return ok(res, { ward: null, wards: [], shift, tiles: [], rows: [] });
    const ward = wards.find((w) => w.id === wardId);

    const [beds, transfers, staff] = await Promise.all([
        query(
            `SELECT b.id AS bed_id, b.label AS bed_label, b.status AS bed_status, rm.room_number, rm.isolation_required, rm.isolation_type, w.name AS ward_name,
                    e.id AS encounter_id, e.patient_id, e.admitted_at, e.status AS encounter_status, e.attending_physician_id,
                    p.first_name, p.last_name, p.mrn,
                    au.first_name || ' ' || au.last_name AS attending_name,
                    (SELECT u.first_name || ' ' || u.last_name FROM staffing_nurse_assignments na JOIN staffing_assignments a ON a.id = na.assignment_id JOIN users u ON u.id = na.nurse_id
                      WHERE a.tenant_id = $1 AND a.ward_id = $2 AND a.assignment_date = CURRENT_DATE AND na.assigned_bed_ids ? b.id ORDER BY (a.shift = $3) DESC LIMIT 1) AS nurse_name,
                    (SELECT q.status FROM evs_queue q WHERE q.bed_id = b.id AND q.status <> 'clean' ORDER BY q.created_at DESC LIMIT 1) AS evs_status,
                    (SELECT count(*)::int FROM transfer_requests tr WHERE tr.encounter_id = e.id AND tr.status = 'open') AS open_transfer,
                    (SELECT count(*)::int FROM lab_results lr WHERE lr.patient_id = e.patient_id AND lr.is_critical AND lr.acknowledged_at IS NULL) AS critical_open
             FROM beds b
             JOIN rooms rm ON rm.id = b.room_id
             JOIN wards w ON w.id = rm.ward_id
             LEFT JOIN encounters e ON e.bed_id = b.id AND e.status <> 'discharged'
             LEFT JOIN patients p ON p.id = e.patient_id
             LEFT JOIN users au ON au.id = e.attending_physician_id
             WHERE b.tenant_id = $1 AND w.id = $2
             ORDER BY rm.room_number, b.label`,
            [t, wardId, shift],
        ),
        count(
            `SELECT count(*)::int AS n FROM transfer_requests tr
             LEFT JOIN encounters e ON e.id = tr.encounter_id LEFT JOIN beds b ON b.id = e.bed_id LEFT JOIN rooms rm ON rm.id = b.room_id
             WHERE tr.tenant_id = $1 AND tr.status = 'open' AND (tr.requested_ward_id = $2 OR rm.ward_id = $2)`,
            [t, wardId],
        ),
        query(
            `SELECT count(DISTINCT na.nurse_id)::int AS assigned,
                    (SELECT count(DISTINCT s.staff_id)::int FROM staff_shifts s WHERE s.tenant_id = $1 AND s.ward_id = $2 AND s.status = 'scheduled' AND s.start_at <= now() AND s.end_at > now()) AS scheduled
             FROM staffing_assignments a JOIN staffing_nurse_assignments na ON na.assignment_id = a.id
             WHERE a.tenant_id = $1 AND a.ward_id = $2 AND a.assignment_date = CURRENT_DATE AND a.shift = $3`,
            [t, wardId, shift],
        ),
    ]);
    const rows = beds.rows.map((x) => {
        const occupied = Boolean(x.encounter_id);
        const awaitingClean = x.bed_status === 'dirty' || (x.evs_status && x.evs_status !== 'clean');
        return {
            id: x.bed_id,
            ...(occupied ? patientDisplay(req, x) : { patientId: null, encounterId: null, patientName: null, mrn: null, location: `${x.ward_name} · ${x.room_number}-${x.bed_label}` }),
            bedLabel: `${x.room_number}-${x.bed_label}`,
            bedStatus: occupied ? 'occupied' : awaitingClean ? 'awaiting_clean' : x.bed_status,
            evsStatus: x.evs_status ?? null,
            isolation: Boolean(x.isolation_required),
            isolationType: x.isolation_type ?? null,
            nurseName: x.nurse_name ?? null,
            attendingName: occupied ? x.attending_name ?? null : null,
            encounterStatus: x.encounter_status ?? null,
            openTransfer: (x.open_transfer ?? 0) > 0,
            criticalOpen: x.critical_open ?? 0,
            admittedAt: iso(x.admitted_at),
            ageMinutes: ageMinutes(x.admitted_at),
        };
    });
    const census = rows.filter((r) => r.bedStatus === 'occupied').length;
    const awaitingClean = rows.filter((r) => r.bedStatus === 'awaiting_clean').length;
    const onShift = Math.max(staff.rows[0]?.assigned ?? 0, staff.rows[0]?.scheduled ?? 0);
    ok(res, {
        ward: ward ? { id: ward.id, name: ward.name, code: ward.code } : null,
        wards: wards.map((w) => ({ id: w.id, name: w.name })),
        shift,
        tiles: [
            tile('census', 'Census', census, 'info'),
            tile('transfers', 'Open transfer requests', transfers, transfers ? 'warning' : undefined),
            tile('awaiting_clean', 'Beds awaiting clean', awaitingClean, awaitingClean ? 'warning' : undefined),
            tile('staff', 'Staff on shift', onShift, 'success'),
        ],
        rows,
    });
}));

// ------------------------------------------------------------------------------- 6. Pharmacy
// GET /api/worklists/pharmacy?tab=verify|alerts|medrec|discharge   (meds.verify — pharmacist)
// Tiles: orders to verify (active medication / PRN-STAT CPOE orders with no verified_at — column
// added in migration 036; the verify write itself is Phase C), interaction alerts overridden in the
// last 24 h, medication reconciliations pending (draft, or admission rec never opened), discharge
// medication lists awaiting review. Actions link to the chart Medications tab, Medication
// Management and the discharge workspace.
// Phase C: `verification_status` (migration 039) is now the canonical gate — `verified_at` alone
// predates the reject path and would also match a rejected order.
const PHARM_VERIFY_WHERE = `o.order_type IN ('medication', 'prn_stat') AND o.status = 'active' AND o.verification_status = 'pending'`;
const PHARM_REJECTED_WHERE = `o.order_type IN ('medication', 'prn_stat') AND o.verification_status = 'rejected'`;
const PHARM_ALERT_WHERE = `ca.outcome = 'overridden' AND ca.created_at >= now() - interval '24 hours'`;

worklistsRouter.get('/api/worklists/pharmacy', requirePermission('meds.verify'), h(async (req, res) => {
    const q = parse(z.object({ tab: z.enum(['verify', 'alerts', 'medrec', 'discharge', 'rejected']).default('verify') }), req.query);
    const t = req.user.tenantId;
    const [toVerify, alerts, medrecDraft, medrecMissing, dischargeLists, rejected] = await Promise.all([
        count(`SELECT count(*)::int AS n FROM orders o WHERE o.tenant_id = $1 AND ${PHARM_VERIFY_WHERE}`, [t]),
        count(`SELECT count(*)::int AS n FROM cds_alerts ca WHERE ca.tenant_id = $1 AND ${PHARM_ALERT_WHERE}`, [t]),
        count(
            `SELECT count(*)::int AS n FROM encounters e WHERE e.tenant_id = $1 AND e.status <> 'discharged'
               AND (EXISTS (SELECT 1 FROM medication_reconciliations mr WHERE mr.encounter_id = e.id AND mr.status = 'draft')
                    OR NOT EXISTS (SELECT 1 FROM medication_reconciliations mr WHERE mr.encounter_id = e.id AND mr.type = 'admission'))`,
            [t],
        ),
        Promise.resolve(0),
        count(`SELECT count(*)::int AS n FROM discharge_medications dm JOIN encounters e ON e.id = dm.encounter_id WHERE dm.tenant_id = $1 AND e.status <> 'discharged'`, [t]),
        count(`SELECT count(*)::int AS n FROM orders o WHERE o.tenant_id = $1 AND ${PHARM_REJECTED_WHERE}`, [t]),
    ]);

    let rows = [];
    if (q.tab === 'verify' || q.tab === 'rejected') {
        const where = q.tab === 'verify' ? PHARM_VERIFY_WHERE : PHARM_REJECTED_WHERE;
        const r = await query(
            `SELECT o.id, o.patient_id, o.encounter_id, o.order_type, o.status, o.ordered_at, o.is_verbal, o.requires_cosign, o.cosigned_at, o.reason,
                    o.verification_status, o.rejection_reason, o.verified_at,
                    COALESCE(m.name, ps.medication_name) AS med_name, m.dose, m.route, m.frequency, COALESCE(m.priority, ps.urgency_level) AS priority,
                    ou.first_name AS ob_first, ou.last_name AS ob_last,
                    p.first_name, p.last_name, p.mrn, ${LOCATION_COLUMNS},
                    (SELECT count(*)::int FROM cds_alerts ca WHERE ca.context_type = 'cpoe_order' AND ca.context_id = o.id AND ca.outcome = 'overridden') AS overrides
             FROM orders o
             JOIN patients p ON p.id = o.patient_id
             LEFT JOIN medications m ON o.ref_table = 'medications' AND m.id = o.ref_id
             LEFT JOIN prn_stat_orders ps ON o.ref_table = 'prn_stat_orders' AND ps.id = o.ref_id
             LEFT JOIN users ou ON ou.id = o.ordered_by
             ${encounterLocationJoin('o.encounter_id')}
             WHERE o.tenant_id = $1 AND ${where}
             ORDER BY ${PRIORITY_ORDER("COALESCE(m.priority, ps.urgency_level, 'routine')")}, o.ordered_at ASC
             LIMIT ${ROW_LIMIT}`,
            [t],
        );
        rows = r.rows.map((x) => ({
            id: x.id,
            kind: 'order',
            ...patientDisplay(req, x),
            orderType: x.order_type,
            medication: x.med_name ?? null,
            dose: x.dose ?? null,
            route: x.route ?? null,
            frequency: x.frequency ?? null,
            priority: x.priority ?? 'routine',
            isVerbal: Boolean(x.is_verbal),
            awaitingCosign: Boolean(x.requires_cosign) && !x.cosigned_at,
            cdsOverrides: x.overrides ?? 0,
            verificationStatus: x.verification_status,
            rejectionReason: x.rejection_reason ?? null,
            orderedBy: [x.ob_first, x.ob_last].filter(Boolean).join(' ') || null,
            orderedAt: iso(x.ordered_at),
            ageMinutes: ageMinutes(x.verified_at ?? x.ordered_at),
        }));
    } else if (q.tab === 'alerts') {
        const r = await query(
            `SELECT ca.id, ca.patient_id, ca.context_type, ca.context_id, ca.rule_id, ca.severity, ca.message, ca.override_reason, ca.created_at,
                    ou.first_name AS ob_first, ou.last_name AS ob_last,
                    p.first_name, p.last_name, p.mrn, ${LOCATION_COLUMNS}
             FROM cds_alerts ca
             JOIN patients p ON p.id = ca.patient_id
             LEFT JOIN users ou ON ou.id = ca.overridden_by
             ${activeLocationJoin('ca')}
             WHERE ca.tenant_id = $1 AND ${PHARM_ALERT_WHERE}
             ORDER BY CASE ca.severity WHEN 'contraindicated' THEN 0 WHEN 'major' THEN 1 WHEN 'moderate' THEN 2 WHEN 'minor' THEN 3 ELSE 4 END, ca.created_at DESC
             LIMIT ${ROW_LIMIT}`,
            [t],
        );
        rows = r.rows.map((x) => ({
            id: x.id,
            kind: 'alert',
            ...patientDisplay(req, x),
            contextType: x.context_type,
            contextId: x.context_id,
            ruleId: x.rule_id,
            severity: x.severity,
            message: x.message,
            overrideReason: x.override_reason ?? null,
            overriddenBy: [x.ob_first, x.ob_last].filter(Boolean).join(' ') || null,
            createdAt: iso(x.created_at),
            ageMinutes: ageMinutes(x.created_at),
        }));
    } else if (q.tab === 'medrec') {
        const r = await query(
            `SELECT e.id AS encounter_id, e.patient_id, e.admitted_at, e.status AS encounter_status,
                    p.first_name, p.last_name, p.mrn, ${LOCATION_COLUMNS},
                    (SELECT json_agg(json_build_object('type', mr.type, 'status', mr.status, 'updatedAt', mr.updated_at) ORDER BY mr.created_at) FROM medication_reconciliations mr WHERE mr.encounter_id = e.id) AS recs
             FROM encounters e
             JOIN patients p ON p.id = e.patient_id
             LEFT JOIN beds b ON b.id = e.bed_id LEFT JOIN rooms rm ON rm.id = b.room_id LEFT JOIN wards w ON w.id = rm.ward_id
             WHERE e.tenant_id = $1 AND e.status <> 'discharged'
               AND (EXISTS (SELECT 1 FROM medication_reconciliations mr WHERE mr.encounter_id = e.id AND mr.status = 'draft')
                    OR NOT EXISTS (SELECT 1 FROM medication_reconciliations mr WHERE mr.encounter_id = e.id AND mr.type = 'admission'))
             ORDER BY e.admitted_at ASC LIMIT ${ROW_LIMIT}`,
            [t],
        );
        rows = r.rows.map((x) => {
            const recs = Array.isArray(x.recs) ? x.recs : [];
            const pending = recs.filter((m) => m.status === 'draft').map((m) => m.type);
            if (!recs.some((m) => m.type === 'admission')) pending.unshift('admission (not started)');
            return {
                id: x.encounter_id,
                kind: 'medrec',
                ...patientDisplay(req, x),
                encounterStatus: x.encounter_status,
                pending,
                admittedAt: iso(x.admitted_at),
                ageMinutes: ageMinutes(x.admitted_at),
            };
        });
    } else {
        const r = await query(
            `SELECT dm.id, dm.patient_id, dm.encounter_id, dm.medications, dm.prepared_by, dm.reviewed_by, dm.counselling_done, dm.updated_at,
                    e.status AS encounter_status, e.discharge_initiated_at,
                    p.first_name, p.last_name, p.mrn, ${LOCATION_COLUMNS}
             FROM discharge_medications dm
             JOIN encounters e ON e.id = dm.encounter_id
             JOIN patients p ON p.id = dm.patient_id
             LEFT JOIN beds b ON b.id = e.bed_id LEFT JOIN rooms rm ON rm.id = b.room_id LEFT JOIN wards w ON w.id = rm.ward_id
             WHERE dm.tenant_id = $1 AND e.status <> 'discharged'
             ORDER BY (e.status = 'discharge_initiated') DESC, dm.updated_at ASC LIMIT ${ROW_LIMIT}`,
            [t],
        );
        rows = r.rows.map((x) => ({
            id: x.id,
            kind: 'discharge',
            ...patientDisplay(req, x),
            encounterStatus: x.encounter_status,
            medicationCount: Array.isArray(x.medications) ? x.medications.length : 0,
            preparedBy: x.prepared_by ?? null,
            reviewedBy: x.reviewed_by ?? null,
            counsellingDone: Boolean(x.counselling_done),
            dischargeInitiatedAt: iso(x.discharge_initiated_at),
            updatedAt: iso(x.updated_at),
            ageMinutes: ageMinutes(x.updated_at),
        }));
    }

    ok(res, {
        tiles: [
            tile('verify', 'Orders to verify', toVerify, toVerify ? 'warning' : undefined),
            tile('alerts', 'Interaction alerts overridden (24 h)', alerts, alerts ? 'danger' : undefined),
            tile('medrec', 'Med recs pending', medrecDraft + medrecMissing, medrecDraft + medrecMissing ? 'warning' : undefined),
            tile('discharge', 'Discharge med lists', dischargeLists, 'info'),
            tile('rejected', 'Rejected', rejected, rejected ? 'danger' : undefined),
        ],
        rows,
    });
}));

// ------------------------------------------------------------------- 7. Medical records (HIM)
// GET /api/worklists/him?tab=unsigned|documents|consents   (documents.upload — HIM clerk)
// Tiles: unsigned documentation older than 48 h (clinical_notes drafts + facesheet chart notes
// still In Draft), documents uploaded today, open encounters missing a required consent
// (REQUIRED_DISCHARGE_CONSENTS from routes/consent.js). Phase C adds the record-request queue as a
// fourth tab. HIM reads signed notes only elsewhere (notes.unsigned.view); this list shows WHO owes
// a signature, not the note content.
const UNSIGNED_CLINICAL = `cn.status = 'draft' AND cn.created_at < now() - interval '48 hours'`;
const UNSIGNED_CHART = `pcn.note_status = 'In Draft' AND pcn.status = TRUE AND pcn.created_at < now() - interval '48 hours'`;
const DOCS_TODAY = `pd.deleted_at IS NULL AND pd.created_at >= ${todayStart}`;
/** A required consent is satisfied by a signed, unexpired row on the encounter OR a patient-level
 *  (registration-time, encounter_id NULL) row for the same patient — see routes/consent.js. */
const CONSENT_SATISFIED = `EXISTS (SELECT 1 FROM consents c WHERE c.tenant_id = e.tenant_id AND c.consent_type = req.consent_type
                      AND (c.encounter_id = e.id OR (c.encounter_id IS NULL AND c.patient_id = e.patient_id))
                      AND c.status = 'Signed' AND (c.expiry_date IS NULL OR c.expiry_date >= CURRENT_DATE))`;
const MISSING_CONSENT = `e.status <> 'discharged' AND EXISTS (SELECT 1 FROM unnest($2::text[]) req(consent_type) WHERE NOT ${CONSENT_SATISFIED})`;
const MISSING_CONSENT_LIST = `(SELECT array_agg(req.consent_type ORDER BY req.consent_type) FROM unnest($2::text[]) req(consent_type) WHERE NOT ${CONSENT_SATISFIED})`;

const OPEN_REQUESTS = `rr.status IN ('open', 'in_progress')`;

worklistsRouter.get('/api/worklists/him', requirePermission('documents.upload'), h(async (req, res) => {
    const q = parse(z.object({ tab: z.enum(['unsigned', 'documents', 'consents', 'requests']).default('unsigned') }), req.query);
    const t = req.user.tenantId;
    const required = [...REQUIRED_DISCHARGE_CONSENTS];
    const [unsignedClinical, unsignedChart, docsToday, consentsMissing, openRequests] = await Promise.all([
        count(`SELECT count(*)::int AS n FROM clinical_notes cn WHERE cn.tenant_id = $1 AND ${UNSIGNED_CLINICAL}`, [t]),
        count(`SELECT count(*)::int AS n FROM patient_chart_notes pcn WHERE pcn.tenant_id = $1 AND ${UNSIGNED_CHART}`, [t]),
        count(`SELECT count(*)::int AS n FROM patient_documents pd WHERE pd.tenant_id = $1 AND ${DOCS_TODAY}`, [t]),
        count(`SELECT count(*)::int AS n FROM encounters e WHERE e.tenant_id = $1 AND ${MISSING_CONSENT}`, [t, required]),
        count(`SELECT count(*)::int AS n FROM record_requests rr WHERE rr.tenant_id = $1 AND ${OPEN_REQUESTS}`, [t]),
    ]);

    let rows = [];
    if (q.tab === 'unsigned') {
        const [cn, pcn] = await Promise.all([
            query(
                `SELECT cn.id, cn.patient_id, cn.encounter_id, cn.note_type, cn.title, cn.created_at, cn.requires_cosign,
                        au.first_name AS a_first, au.last_name AS a_last, au.role AS author_role,
                        p.first_name, p.last_name, p.mrn, ${LOCATION_COLUMNS}
                 FROM clinical_notes cn
                 JOIN patients p ON p.id = cn.patient_id
                 LEFT JOIN users au ON au.id = cn.created_by
                 ${encounterLocationJoin('cn.encounter_id')}
                 WHERE cn.tenant_id = $1 AND ${UNSIGNED_CLINICAL}
                 ORDER BY cn.created_at ASC LIMIT ${ROW_LIMIT}`,
                [t],
            ),
            query(
                `SELECT pcn.id, pcn.patient_id, pcn.encounter_id, pcn.notes_type, pcn.created_at, pcn.assigned_provider_name,
                        au.first_name AS a_first, au.last_name AS a_last, au.role AS author_role,
                        p.first_name, p.last_name, p.mrn, ${LOCATION_COLUMNS}
                 FROM patient_chart_notes pcn
                 JOIN patients p ON p.id = pcn.patient_id
                 LEFT JOIN users au ON au.id = pcn.created_by
                 ${encounterLocationJoin('pcn.encounter_id')}
                 WHERE pcn.tenant_id = $1 AND ${UNSIGNED_CHART}
                 ORDER BY pcn.created_at ASC LIMIT ${ROW_LIMIT}`,
                [t],
            ),
        ]);
        rows = [
            ...cn.rows.map((x) => ({
                id: x.id, kind: 'clinical_note', ...patientDisplay(req, x),
                noteType: x.note_type, title: x.title ?? null,
                author: [x.a_first, x.a_last].filter(Boolean).join(' ') || null, authorRole: x.author_role ?? null,
                owes: x.requires_cosign ? 'sign + co-sign' : 'signature',
                createdAt: iso(x.created_at), ageMinutes: ageMinutes(x.created_at),
            })),
            ...pcn.rows.map((x) => ({
                id: x.id, kind: 'chart_note', ...patientDisplay(req, x),
                noteType: x.notes_type, title: null,
                author: [x.a_first, x.a_last].filter(Boolean).join(' ') || null, authorRole: x.author_role ?? null,
                assignedProvider: x.assigned_provider_name || null,
                owes: 'signature',
                createdAt: iso(x.created_at), ageMinutes: ageMinutes(x.created_at),
            })),
        ].sort((a, b) => (b.ageMinutes ?? 0) - (a.ageMinutes ?? 0));
    } else if (q.tab === 'documents') {
        const r = await query(
            `SELECT pd.id, pd.patient_id, pd.name, pd.document_type, pd.mime_type, pd.document_date, pd.created_at, octet_length(pd.content) AS bytes,
                    cu.first_name AS c_first, cu.last_name AS c_last,
                    p.first_name, p.last_name, p.mrn, ${LOCATION_COLUMNS}
             FROM patient_documents pd
             JOIN patients p ON p.id = pd.patient_id
             LEFT JOIN users cu ON cu.id = pd.created_by
             ${activeLocationJoin('pd')}
             WHERE pd.tenant_id = $1 AND ${DOCS_TODAY}
             ORDER BY pd.created_at DESC LIMIT ${ROW_LIMIT}`,
            [t],
        );
        rows = r.rows.map((x) => ({
            id: x.id, kind: 'document', ...patientDisplay(req, x),
            name: x.name, documentType: x.document_type ?? null, mimeType: x.mime_type ?? null, bytes: x.bytes ?? 0,
            documentDate: x.document_date ? String(x.document_date).slice(0, 10) : null,
            uploadedBy: [x.c_first, x.c_last].filter(Boolean).join(' ') || null,
            createdAt: iso(x.created_at), ageMinutes: ageMinutes(x.created_at),
        }));
    } else if (q.tab === 'consents') {
        const r = await query(
            `SELECT e.id AS encounter_id, e.patient_id, e.admitted_at, e.status AS encounter_status,
                    p.first_name, p.last_name, p.mrn, ${LOCATION_COLUMNS},
                    ${MISSING_CONSENT_LIST} AS missing
             FROM encounters e
             JOIN patients p ON p.id = e.patient_id
             LEFT JOIN beds b ON b.id = e.bed_id LEFT JOIN rooms rm ON rm.id = b.room_id LEFT JOIN wards w ON w.id = rm.ward_id
             WHERE e.tenant_id = $1 AND ${MISSING_CONSENT}
             ORDER BY e.admitted_at ASC LIMIT ${ROW_LIMIT}`,
            [t, required],
        );
        rows = r.rows.map((x) => ({
            id: x.encounter_id, kind: 'consent', ...patientDisplay(req, x),
            encounterStatus: x.encounter_status, missing: x.missing ?? [],
            admittedAt: iso(x.admitted_at), ageMinutes: ageMinutes(x.admitted_at),
        }));
    } else {
        const r = await query(
            `SELECT rr.id, rr.patient_id, rr.encounter_id, rr.request_type, rr.notes, rr.status, rr.created_at,
                    ru.first_name AS r_first, ru.last_name AS r_last,
                    p.first_name, p.last_name, p.mrn, ${LOCATION_COLUMNS}
             FROM record_requests rr
             JOIN patients p ON p.id = rr.patient_id
             LEFT JOIN users ru ON ru.id = rr.requested_by
             ${activeLocationJoin('rr')}
             WHERE rr.tenant_id = $1 AND ${OPEN_REQUESTS}
             ORDER BY rr.created_at ASC LIMIT ${ROW_LIMIT}`,
            [t],
        );
        rows = r.rows.map((x) => ({
            id: x.id, kind: 'request', ...patientDisplay(req, x),
            requestType: x.request_type, notes: x.notes ?? null, status: x.status,
            requestedBy: [x.r_first, x.r_last].filter(Boolean).join(' ') || null,
            createdAt: iso(x.created_at), ageMinutes: ageMinutes(x.created_at),
        }));
    }

    ok(res, {
        tiles: [
            tile('unsigned', 'Unsigned > 48 h', unsignedClinical + unsignedChart, unsignedClinical + unsignedChart ? 'warning' : undefined),
            tile('documents', 'Documents uploaded today', docsToday, 'info'),
            tile('consents', 'Consents missing', consentsMissing, consentsMissing ? 'danger' : undefined),
            tile('requests', 'Open record requests', openRequests, openRequests ? 'warning' : undefined),
        ],
        rows,
    });
}));

// ----------------------------------------------------------------------------- 8. Front desk
// GET /api/worklists/front-desk?tab=admissions|appointments|eligibility|consents   (patients.register)
// Tiles: admissions today, appointments today, eligibility pending (patients with active coverage
// on an open encounter or today's appointment and no eligibility check in 30 days —
// patient_insurance + eligibility_checks verified in the plan's "(verify)" item), consents missing
// on open encounters. Actions link to registration, ADT, the appointment list and the chart
// Demographics tab (run eligibility) / Consents tab.
const ADMITTED_TODAY = `e.admitted_at >= ${todayStart}`;
const APPTS_TODAY = `a.start_date = CURRENT_DATE AND a.status NOT IN ('Cancelled')`;
const ELIG_PENDING_FROM = `
    FROM patients p
    JOIN patient_insurance pi ON pi.patient_id = p.id AND coalesce(pi.status, 'active') = 'active'
    WHERE p.tenant_id = $1 AND p.is_active
      AND (EXISTS (SELECT 1 FROM encounters e WHERE e.patient_id = p.id AND e.status <> 'discharged')
           OR EXISTS (SELECT 1 FROM appointments a WHERE a.patient_id = p.id AND ${APPTS_TODAY}))
      AND NOT EXISTS (SELECT 1 FROM eligibility_checks ec WHERE ec.patient_id = p.id AND ec.checked_at >= now() - interval '30 days' AND coalesce(ec.status, '') NOT IN ('error', 'skipped'))`;

worklistsRouter.get('/api/worklists/front-desk', requirePermission('patients.register'), h(async (req, res) => {
    const q = parse(z.object({ tab: z.enum(['admissions', 'appointments', 'eligibility', 'consents']).default('admissions') }), req.query);
    const t = req.user.tenantId;
    const required = [...REQUIRED_DISCHARGE_CONSENTS];
    const [admissionsToday, apptsToday, eligPending, consentsMissing] = await Promise.all([
        count(`SELECT count(*)::int AS n FROM encounters e WHERE e.tenant_id = $1 AND ${ADMITTED_TODAY}`, [t]),
        count(`SELECT count(*)::int AS n FROM appointments a WHERE a.tenant_id = $1 AND ${APPTS_TODAY}`, [t]),
        count(`SELECT count(DISTINCT p.id)::int AS n ${ELIG_PENDING_FROM}`, [t]),
        count(`SELECT count(*)::int AS n FROM encounters e WHERE e.tenant_id = $1 AND ${MISSING_CONSENT}`, [t, required]),
    ]);

    let rows = [];
    if (q.tab === 'admissions') {
        const r = await query(
            `SELECT e.id AS encounter_id, e.patient_id, e.admitted_at, e.admission_type, e.source_of_admission, e.status AS encounter_status, e.diagnosis,
                    p.first_name, p.last_name, p.mrn, ${LOCATION_COLUMNS},
                    au.first_name || ' ' || au.last_name AS attending_name,
                    coalesce(array_length(${MISSING_CONSENT_LIST}, 1), 0) AS consents_missing
             FROM encounters e
             JOIN patients p ON p.id = e.patient_id
             LEFT JOIN beds b ON b.id = e.bed_id LEFT JOIN rooms rm ON rm.id = b.room_id LEFT JOIN wards w ON w.id = rm.ward_id
             LEFT JOIN users au ON au.id = e.attending_physician_id
             WHERE e.tenant_id = $1 AND ${ADMITTED_TODAY}
             ORDER BY e.admitted_at DESC LIMIT ${ROW_LIMIT}`,
            [t, required],
        );
        rows = r.rows.map((x) => ({
            id: x.encounter_id, kind: 'admission', ...patientDisplay(req, x),
            admissionType: x.admission_type ?? null, source: x.source_of_admission ?? null, encounterStatus: x.encounter_status,
            diagnosis: x.diagnosis ?? null, attendingName: x.attending_name ?? null, consentsMissing: x.consents_missing ?? 0,
            admittedAt: iso(x.admitted_at), ageMinutes: ageMinutes(x.admitted_at),
        }));
    } else if (q.tab === 'appointments') {
        const r = await query(
            `SELECT a.id, a.patient_id, a.start_date, a.start_time, a.duration, a.status, a.visit_mode, a.visit_reason_msg, a.room_number,
                    EXTRACT(EPOCH FROM (now() - (a.start_date + a.start_time))) / 60 AS minutes_from_start,
                    pu.first_name || ' ' || pu.last_name AS provider_name, vt.visit_reason_name, sl.name AS location_name,
                    p.first_name, p.last_name, p.mrn, p.mobile_phone,
                    NULL::text AS ward_name, NULL::text AS ward_id, NULL::text AS room_number_unused, NULL::text AS bed_label, NULL::text AS bed_id, NULL::text AS encounter_id
             FROM appointments a
             JOIN patients p ON p.id = a.patient_id
             LEFT JOIN users pu ON pu.id = a.provider_id
             LEFT JOIN visit_types vt ON vt.id = a.visit_type_id
             LEFT JOIN service_locations sl ON sl.id = a.service_location_id
             WHERE a.tenant_id = $1 AND ${APPTS_TODAY}
             ORDER BY a.start_time ASC LIMIT ${ROW_LIMIT}`,
            [t],
        );
        rows = r.rows.map((x) => {
            const sinceStart = x.minutes_from_start === null || x.minutes_from_start === undefined ? null : Math.floor(Number(x.minutes_from_start));
            return {
                id: x.id, kind: 'appointment',
                ...patientDisplay(req, { ...x, room_number: null }),
                location: x.location_name ? `${x.location_name}${x.room_number ? ` · ${x.room_number}` : ''}` : x.room_number ?? null,
                phone: userHas(req.user, 'patients.view') ? x.mobile_phone ?? null : null,
                startTime: x.start_time ? String(x.start_time).slice(0, 5) : null, duration: x.duration, status: x.status,
                visitMode: x.visit_mode ?? null, reason: x.visit_reason_name ?? x.visit_reason_msg ?? null, providerName: x.provider_name ?? null,
                // positive = minutes since the slot started (late / in progress), negative = minutes until it starts
                minutesFromStart: sinceStart, ageMinutes: sinceStart !== null && sinceStart > 0 && x.status === 'Scheduled' ? sinceStart : null,
            };
        });
    } else if (q.tab === 'eligibility') {
        const r = await query(
            `SELECT DISTINCT ON (p.id) p.id AS patient_id, p.first_name, p.last_name, p.mrn, pi.company_name, pi.member_id, pi.plan_type, pi.rank,
                    (SELECT max(ec.checked_at) FROM eligibility_checks ec WHERE ec.patient_id = p.id) AS last_checked_at,
                    (SELECT e.id FROM encounters e WHERE e.patient_id = p.id AND e.status <> 'discharged' ORDER BY e.admitted_at DESC LIMIT 1) AS encounter_id,
                    (SELECT a.start_time::text FROM appointments a WHERE a.patient_id = p.id AND ${APPTS_TODAY} ORDER BY a.start_time LIMIT 1) AS appt_time,
                    NULL::text AS ward_name, NULL::text AS ward_id, NULL::text AS room_number, NULL::text AS bed_label, NULL::text AS bed_id
             ${ELIG_PENDING_FROM}
             ORDER BY p.id, pi.rank ASC LIMIT ${ROW_LIMIT}`,
            [t],
        );
        rows = r.rows.map((x) => ({
            id: x.patient_id, kind: 'eligibility', ...patientDisplay(req, x),
            payer: x.company_name ?? null, memberId: userHas(req.user, 'billing.insurance') ? x.member_id ?? null : null, planType: x.plan_type ?? null, rank: x.rank ?? null,
            lastCheckedAt: iso(x.last_checked_at), appointmentTime: x.appt_time ? String(x.appt_time).slice(0, 5) : null,
            ageMinutes: ageMinutes(x.last_checked_at),
        }));
    } else {
        const r = await query(
            `SELECT e.id AS encounter_id, e.patient_id, e.admitted_at, e.status AS encounter_status,
                    p.first_name, p.last_name, p.mrn, ${LOCATION_COLUMNS},
                    ${MISSING_CONSENT_LIST} AS missing
             FROM encounters e
             JOIN patients p ON p.id = e.patient_id
             LEFT JOIN beds b ON b.id = e.bed_id LEFT JOIN rooms rm ON rm.id = b.room_id LEFT JOIN wards w ON w.id = rm.ward_id
             WHERE e.tenant_id = $1 AND ${MISSING_CONSENT}
             ORDER BY e.admitted_at ASC LIMIT ${ROW_LIMIT}`,
            [t, required],
        );
        rows = r.rows.map((x) => ({
            id: x.encounter_id, kind: 'consent', ...patientDisplay(req, x),
            encounterStatus: x.encounter_status, missing: x.missing ?? [],
            admittedAt: iso(x.admitted_at), ageMinutes: ageMinutes(x.admitted_at),
        }));
    }

    ok(res, {
        tiles: [
            tile('admissions', 'Admissions today', admissionsToday, 'info'),
            tile('appointments', 'Appointments today', apptsToday, 'info'),
            tile('eligibility', 'Eligibility pending', eligPending, eligPending ? 'warning' : undefined),
            tile('consents', 'Consents missing', consentsMissing, consentsMissing ? 'danger' : undefined),
        ],
        rows,
    });
}));
