import { Router } from 'express';
import { z } from 'zod';
import { query, withTx } from '../db/pool.js';
import { badRequest, conflict, forbidden, h, notFound, ok, created, parse } from '../lib/http.js';
import { requirePermission } from '../middleware/auth.js';
import { userHas } from '../lib/permissions.js';
import { nursingScope, scopeWhere } from '../lib/worklists/nursingScope.js';
import { resolveCriticalNotifyTargets } from '../lib/criticalNotify.js';
import { notify } from '../lib/notifications.js';
import { insertPatientDocument, sendPatientDocument } from '../lib/documentUpload.js';

/**
 * Lab orders #20 — specimen collection, structured results, critical values, acknowledgement.
 * `POST /lab-orders/:id/results` is shaped so an inbound HL7 ORU adapter (#55) can call it later.
 */
export const labsRouter = Router();
// RBAC Phase A: gates are permission keys (lib/permissions.js). Who holds each key is the matrix in
// docs/healthcare-audit/rbac/02-role-based-ui-plan.md §5 — lab_tech and nurse collect; lab_tech
// enters/corrects results; physician, nurse, pharmacist, lab_tech, quality (and admin) read; only a
// physician or nurse acknowledges a critical value (SEC-17: admin is excluded by the map).
const collectors = requirePermission('labs.collect');
// Phase C: a caller holding `labs.result.verify` (physician) may also post results directly —
// §2's status rule (below) is what actually decides preliminary vs. final, not this gate.
const resulters = requirePermission('labs.result.enter', 'labs.result.verify');
const readers = requirePermission('labs.result.view');
const acknowledgers = requirePermission('labs.critical.acknowledge');
const uploaders = requirePermission('labs.result.upload');
const verifiers = requirePermission('labs.result.verify');
// Reviewing (clearing a non-critical final from the results inbox) is a clinical act, not merely a
// read — restricted to the roles that actually act on lab results, not every `labs.result.view`
// holder (quality, admin, pharmacist, HIM-adjacent roles would otherwise qualify). Pharmacist is
// deliberately excluded here: the results inbox is read-only for pharmacy (plan §3 C1; see the
// "pharmacist is read-only here" note on the results-inbox endpoint in worklists.js).
const REVIEW_ROLES = ['physician', 'nurse', 'charge_nurse'];
const reviewers = requirePermission('labs.result.view');
function assertReviewerRole(req) {
    if (!REVIEW_ROLES.includes(req.user.role)) throw forbidden('You do not have permission to perform this action');
}
const iso = (d) => (d instanceof Date ? d.toISOString() : d ?? null);
const num = (v) => (v === null || v === undefined ? null : Number(v));

export const LAB_TRANSITIONS = {
    Ordered: ['Collected', 'Cancelled'],
    Collected: ['In Progress', 'Resulted', 'Cancelled'],
    'In Progress': ['Resulted', 'Cancelled'],
    Resulted: [],
    Cancelled: [],
};
export function assertLabTransition(from, to) {
    if (from === to) return;
    if (!LAB_TRANSITIONS[from]?.includes(to)) throw conflict(`Lab order cannot move from '${from}' to '${to}'`);
}

export const labResultOut = (r) => ({
    id: r.id,
    _id: r.id,
    labOrderId: r.lab_order_id,
    patientId: r.patient_id,
    testCode: r.test_code ?? '',
    testName: r.test_name,
    loincCode: r.loinc_code ?? '',
    valueNum: num(r.value_num),
    valueText: r.value_text ?? '',
    value: r.value_num !== null && r.value_num !== undefined ? String(Number(r.value_num)) : r.value_text ?? '',
    unit: r.unit ?? '',
    refLow: num(r.ref_low),
    refHigh: num(r.ref_high),
    referenceRange: r.ref_low !== null || r.ref_high !== null ? `${r.ref_low ?? ''}–${r.ref_high ?? ''}`.replace(/^–$/, '') : '',
    abnormalFlag: r.abnormal_flag ?? 'N',
    isCritical: r.is_critical,
    status: r.status,
    resultedAt: iso(r.resulted_at),
    resultedBy: r.resulted_by,
    resultedByName: r.resulted_by_name ?? null,
    acknowledgedBy: r.acknowledged_by,
    acknowledgedByName: r.acknowledged_by_name ?? null,
    acknowledgedAt: iso(r.acknowledged_at),
    verifiedBy: r.verified_by ?? null,
    verifiedByName: r.verified_by_name ?? null,
    verifiedAt: iso(r.verified_at),
    reviewedBy: r.reviewed_by ?? null,
    reviewedAt: iso(r.reviewed_at),
    readBackValue: r.read_back_value ?? '',
    escalatedAt: iso(r.escalated_at),
    escalatedAttendingAt: iso(r.escalated_attending_at),
    comment: r.comment ?? '',
    ...(r.patient_name ? { patientName: r.patient_name, mrn: r.mrn, locationLabel: [r.ward_name, r.room_number, r.bed_label].filter(Boolean).join(' / ') || '', orderStatus: r.order_status, accessionNumber: r.accession_number } : {}),
});
const RESULT_SELECT = `SELECT lr.*, ru.first_name || ' ' || ru.last_name AS resulted_by_name, au.first_name || ' ' || au.last_name AS acknowledged_by_name,
                               vu.first_name || ' ' || vu.last_name AS verified_by_name
                       FROM lab_results lr LEFT JOIN users ru ON ru.id = lr.resulted_by LEFT JOIN users au ON au.id = lr.acknowledged_by
                                           LEFT JOIN users vu ON vu.id = lr.verified_by`;

async function loadOrder(db, req, id) {
    const r = await db.query('SELECT * FROM lab_orders WHERE id = $1 AND tenant_id = $2', [id, req.user.tenantId]);
    if (!r.rowCount) throw notFound('Lab order not found');
    return r.rows[0];
}

/**
 * Critical-value limits for common analytes (typical US hospital panic values; tenants can tune later).
 * Keyed by lower-cased test code or name. Values outside [low, high] are critical.
 */
export const CRITICAL_LIMITS = {
    k: [2.8, 6.2], potassium: [2.8, 6.2],
    na: [120, 160], sodium: [120, 160],
    glucose: [40, 500], glu: [40, 500],
    ca: [6.5, 13], calcium: [6.5, 13],
    mg: [1.0, 4.9], magnesium: [1.0, 4.9],
    hgb: [7, 20], hemoglobin: [7, 20], haemoglobin: [7, 20],
    plt: [50, 1000], platelets: [50, 1000],
    wbc: [2, 50],
    inr: [null, 5],
    lactate: [null, 4],
    troponin: [null, 0.4],
    creatinine: [null, 7.4],
    co2: [10, 40], bicarbonate: [10, 40],
    ph: [7.2, 7.6],
};

/**
 * Abnormal flag from the numeric value and reference range (L/H), upgraded to LL/HH when the value crosses a
 * known critical limit or the caller flags it explicitly (`isCritical` / `abnormalFlag`).
 */
export function computeFlags({ valueNum, refLow, refHigh, abnormalFlag, isCritical, testCode, testName }) {
    if (abnormalFlag) return { abnormalFlag, isCritical: isCritical ?? ['LL', 'HH'].includes(abnormalFlag) };
    if (valueNum === null || valueNum === undefined) return { abnormalFlag: 'N', isCritical: Boolean(isCritical) };
    const limits = CRITICAL_LIMITS[String(testCode ?? '').toLowerCase()] ?? CRITICAL_LIMITS[String(testName ?? '').toLowerCase()] ?? null;
    const critLow = limits && limits[0] !== null && valueNum < limits[0];
    const critHigh = limits && limits[1] !== null && valueNum > limits[1];
    const low = (refLow != null && valueNum < refLow) || critLow;
    const high = (refHigh != null && valueNum > refHigh) || critHigh;
    const critical = isCritical === true || (isCritical !== false && (critLow || critHigh));
    if (low) return { abnormalFlag: critical ? 'LL' : 'L', isCritical: Boolean(critical) };
    if (high) return { abnormalFlag: critical ? 'HH' : 'H', isCritical: Boolean(critical) };
    return { abnormalFlag: 'N', isCritical: Boolean(isCritical) };
}

// SAF-06: routed to the ordering clinician + encounter attending + the nurse currently assigned to
// the patient's bed, instead of broadcasting PHI to every physician/nurse in the tenant. Falls back
// to the broadcast only when none of those can be resolved (unstaffed ward, no attending on file,
// etc.) — missing a critical alert is worse than over-notifying.
async function notifyCritical(db, req, order, results) {
    const encounter = order.encounter_id
        ? (await db.query('SELECT attending_physician_id FROM encounters WHERE id = $1', [order.encounter_id])).rows[0]
        : null;
    const targets = await resolveCriticalNotifyTargets({
        tenantId: req.user.tenantId,
        patientId: order.patient_id,
        orderingUserId: order.created_by,
        attendingUserId: encounter?.attending_physician_id ?? null,
    });
    for (const r of results) {
        // Phase C5: no patient identity in the message (the link + metadata carry the id; the
        // signed-in viewer's own chart resolves a display name) — was `for <name> (<mrn>)`.
        const msg = `CRITICAL ${r.test_name}: ${r.value_num ?? r.value_text ?? ''} ${r.unit ?? ''} — acknowledgement required`.replace(/\s+/g, ' ').trim();
        const metadata = { labOrderId: order.id, labResultId: r.id, patientId: order.patient_id, link: `/app/worklist/results?tab=critical` };
        await notify(db, {
            tenantId: req.user.tenantId,
            ...(targets ? { userIds: targets } : { roles: ['physician', 'nurse'] }),
            type: 'lab', action: 'critical_result', message: msg, metadata,
            createdBy: req.user.id,
        });
    }
}

// SAF-25 / Phase C: a lab order reaches 'Resulted' once every ordered test has a final/corrected
// result — matched by stable catalog code when both the ordered test and the result carry one,
// falling back to the lowercased-name match otherwise. Shared by result entry and by verify (a
// technician can only ever post 'preliminary', so without this a tech-only order could never leave
// 'In Progress' — verifying its last preliminary result is what actually finishes it).
async function recomputeOrderStatus(db, order) {
    const finalResults = (await db.query(`SELECT DISTINCT test_code, lower(test_name) AS name FROM lab_results WHERE lab_order_id = $1 AND status IN ('final','corrected')`, [order.id])).rows;
    const finalCodes = new Set(finalResults.map((r) => r.test_code).filter(Boolean));
    const finalNames = new Set(finalResults.map((r) => r.name));
    const allDone = order.lab_tests.length > 0 && order.lab_tests.every((t) => {
        if (t.code && finalCodes.has(t.code)) return true;
        const name = String(t.name ?? '').toLowerCase();
        return Boolean(name) && finalNames.has(name);
    });
    const next = allDone ? 'Resulted' : 'In Progress';
    const upd = (await db.query(`UPDATE lab_orders SET order_status = $1, resulted_at = CASE WHEN $1 = 'Resulted' THEN now() ELSE resulted_at END, updated_at = now() WHERE id = $2 RETURNING *`, [next, order.id])).rows[0];
    await db.query(`UPDATE orders SET status = CASE WHEN $1 = 'Resulted' THEN 'completed' ELSE status END WHERE ref_table = 'lab_orders' AND ref_id = $2`, [next, order.id]);
    return upd;
}

/** Next accession number, race-safe via the per-tenant counter row lock. */
async function nextAccession(db, tenantId) {
    const n = (await db.query(
        `INSERT INTO lab_accession_counters (tenant_id, last_value) VALUES ($1, 1)
         ON CONFLICT (tenant_id) DO UPDATE SET last_value = lab_accession_counters.last_value + 1 RETURNING last_value`,
        [tenantId],
    )).rows[0].last_value;
    return `ACC${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${String(n).padStart(5, '0')}`;
}

// POST /lab-orders/:id/collect
// SAF-25: an order's tests can need more than one specimen type (e.g. blood + urine in one order) —
// one accession number is generated per distinct specimen type the order's own tests ask for, not
// one for the whole order. `specimenType`/`collectedAt` in the body apply only when the caller wants
// to override every specimen's collection time/type at once (the common single-specimen case); the
// legacy scalar columns are kept in sync with the first specimen for any reader that only looks there.
labsRouter.post('/lab-orders/:id/collect', collectors, h(async (req, res) => {
    const b = parse(z.object({ specimenType: z.string().trim().max(100).optional().nullable(), collectedAt: z.string().datetime({ offset: true }).optional().nullable() }), req.body ?? {});
    const order = await withTx(async (db) => {
        const o = await loadOrder(db, req, req.params.id);
        if (o.order_status !== 'Ordered') throw conflict(`Specimen can only be collected for an 'Ordered' lab order (status: ${o.order_status})`);
        const neededTypes = [...new Set(o.lab_tests.map((t) => t.specimen).filter(Boolean))];
        const types = b.specimenType ? [b.specimenType] : neededTypes.length ? neededTypes : [null];
        const collectedAt = b.collectedAt ?? new Date().toISOString();
        const specimens = [];
        for (const specimenType of types) {
            specimens.push({ specimenType, accessionNumber: await nextAccession(db, req.user.tenantId), collectedAt, collectedBy: req.user.id });
        }
        const first = specimens[0];
        return (await db.query(
            `UPDATE lab_orders SET order_status = 'Collected', accession_number = $1, specimen_type = $2, collected_at = $3::timestamptz, collected_by = $4, specimens = $5::jsonb, updated_at = now() WHERE id = $6 RETURNING *`,
            [first.accessionNumber, first.specimenType, collectedAt, req.user.id, JSON.stringify(specimens), o.id],
        )).rows[0];
    });
    ok(res, { id: order.id, orderStatus: order.order_status, accessionNumber: order.accession_number, specimenType: order.specimen_type, specimens: order.specimens, collectedAt: iso(order.collected_at), collectedBy: order.collected_by });
}));

const resultBody = z.object({
    testCode: z.string().trim().max(30).optional().nullable(),
    testName: z.string().trim().min(1).max(200),
    loincCode: z.string().trim().max(20).optional().nullable(),
    valueNum: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : Number(v)), z.number().nullable()),
    valueText: z.string().trim().max(500).optional().nullable(),
    unit: z.string().trim().max(30).optional().nullable(),
    refLow: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : Number(v)), z.number().nullable()),
    refHigh: z.preprocess((v) => (v === '' || v === null || v === undefined ? null : Number(v)), z.number().nullable()),
    abnormalFlag: z.enum(['N', 'L', 'H', 'LL', 'HH', 'A']).optional().nullable(),
    isCritical: z.boolean().optional().nullable(),
    status: z.enum(['preliminary', 'final']).default('final'),
    comment: z.string().trim().max(2000).optional().nullable(),
    resultedAt: z.string().datetime({ offset: true }).optional().nullable(),
});

// POST /lab-orders/:id/results — bulk result entry (manual now; HL7 ORU adapter later)
labsRouter.post('/lab-orders/:id/results', resulters, h(async (req, res) => {
    const b = parse(z.object({ results: z.array(resultBody).min(1).max(100) }), req.body);
    for (const r of b.results) if (r.valueNum === null && !r.valueText) throw badRequest(`${r.testName}: a numeric or text value is required`);
    // Phase C §2: a caller without `labs.result.verify` (a technician) can never post a result
    // straight to 'final' — it lands 'preliminary' regardless of what the body asked for. A caller
    // who holds `labs.result.verify` (physician, i.e. pathologist) may post directly as final.
    const canVerify = userHas(req.user, 'labs.result.verify');
    const out = await withTx(async (db) => {
        const o = await loadOrder(db, req, req.params.id);
        if (['Resulted', 'Cancelled'].includes(o.order_status)) throw conflict(`Results cannot be added to a '${o.order_status}' order`);
        if (o.order_status === 'Ordered') throw conflict('Collect the specimen before entering results');
        const inserted = [];
        for (const r of b.results) {
            const flags = computeFlags({ valueNum: r.valueNum, refLow: r.refLow, refHigh: r.refHigh, abnormalFlag: r.abnormalFlag ?? null, isCritical: r.isCritical ?? undefined, testCode: r.testCode, testName: r.testName });
            const status = canVerify ? r.status : 'preliminary';
            inserted.push((await db.query(
                `INSERT INTO lab_results (tenant_id, lab_order_id, patient_id, test_code, test_name, loinc_code, value_num, value_text, unit, ref_low, ref_high, abnormal_flag, is_critical, status, resulted_at, resulted_by, comment)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,COALESCE($15::timestamptz, now()),$16,$17) RETURNING *`,
                [req.user.tenantId, o.id, o.patient_id, r.testCode ?? null, r.testName, r.loincCode ?? null, r.valueNum, r.valueText ?? null, r.unit ?? null, r.refLow, r.refHigh, flags.abnormalFlag, flags.isCritical, status, r.resultedAt ?? null, req.user.id, r.comment ?? null],
            )).rows[0]);
        }
        const upd = await recomputeOrderStatus(db, o);
        const criticals = inserted.filter((r) => r.is_critical);
        if (criticals.length) await notifyCritical(db, req, o, criticals);
        return { order: upd, inserted };
    });
    created(res, { orderId: out.order.id, orderStatus: out.order.order_status, results: out.inserted.map(labResultOut) });
}));

// GET /lab-orders/:id/results
labsRouter.get('/lab-orders/:id/results', readers, h(async (req, res) => {
    await loadOrder({ query }, req, req.params.id);
    const r = await query(`${RESULT_SELECT} WHERE lr.lab_order_id = $1 ORDER BY lr.resulted_at, lr.test_name`, [req.params.id]);
    ok(res, r.rows.map(labResultOut));
}));

// GET /lab-results/by-patient/:patientId — the chart Labs tab (reviewer view). Phase C §2: hidden
// from this list until verified, unless the caller is a technician/pathologist who can see their own
// unverified work (same lane as the technician's Lab Orders tab, which reads the per-order endpoint
// above and is deliberately unfiltered).
labsRouter.get('/lab-results/by-patient/:patientId', readers, h(async (req, res) => {
    const canSeePreliminary = userHas(req.user, 'labs.result.enter') || userHas(req.user, 'labs.result.verify');
    const statusFilter = canSeePreliminary ? '' : ` AND lr.status IN ('final','corrected')`;
    const r = await query(`${RESULT_SELECT} JOIN lab_orders lo ON lo.id = lr.lab_order_id WHERE lr.tenant_id = $1 AND lr.patient_id = $2${statusFilter} ORDER BY lr.resulted_at DESC, lr.test_name LIMIT 500`, [req.user.tenantId, req.params.patientId]);
    ok(res, r.rows.map(labResultOut));
}));

// GET /lab-results/critical?unitId= — unacknowledged critical worklist
labsRouter.get('/lab-results/critical', readers, h(async (req, res) => {
    const q = parse(z.object({ unitId: z.string().optional(), limit: z.coerce.number().int().min(1).max(200).default(50) }), req.query);
    const params = [req.user.tenantId];
    let where = 'lr.tenant_id = $1 AND lr.is_critical AND lr.acknowledged_at IS NULL';
    // Phase D hardening: nurses get the same scope chain as their worklist (assigned beds → charge
    // ward → department wards → all; `unitId` outside the department is refused). Other roles may
    // still narrow to a unit.
    if (req.user.role === 'nurse' || req.user.role === 'charge_nurse') {
        where += scopeWhere(await nursingScope(req, q.unitId), params);
    } else if (q.unitId) { params.push(q.unitId); where += ` AND w.id = $${params.length}`; }
    params.push(q.limit);
    const r = await query(
        `SELECT lr.*, ru.first_name || ' ' || ru.last_name AS resulted_by_name, NULL AS acknowledged_by_name,
                p.first_name || ' ' || p.last_name AS patient_name, p.mrn, w.name AS ward_name, rm.room_number, b.label AS bed_label, lo.order_status, lo.accession_number
         FROM lab_results lr
         JOIN lab_orders lo ON lo.id = lr.lab_order_id
         JOIN patients p ON p.id = lr.patient_id
         LEFT JOIN users ru ON ru.id = lr.resulted_by
         LEFT JOIN encounters e ON e.patient_id = lr.patient_id AND e.status <> 'discharged'
         LEFT JOIN beds b ON b.id = e.bed_id LEFT JOIN rooms rm ON rm.id = b.room_id LEFT JOIN wards w ON w.id = rm.ward_id
         WHERE ${where} ORDER BY lr.resulted_at DESC LIMIT $${params.length}`,
        params,
    );
    ok(res, r.rows.map(labResultOut));
}));

// PUT /lab-orders/:id/results/:rid — correction keeps the prior value in the comment audit line
labsRouter.put('/lab-orders/:id/results/:rid', resulters, h(async (req, res) => {
    const b = parse(resultBody.partial().extend({ testName: z.string().trim().min(1).max(200).optional() }), req.body);
    const out = await withTx(async (db) => {
        const o = await loadOrder(db, req, req.params.id);
        const r = (await db.query('SELECT * FROM lab_results WHERE id = $1 AND lab_order_id = $2 FOR UPDATE', [req.params.rid, o.id])).rows[0];
        if (!r) throw notFound('Lab result not found');
        const valueNum = b.valueNum !== undefined ? b.valueNum : num(r.value_num);
        const valueText = b.valueText !== undefined ? b.valueText : r.value_text;
        const refLow = b.refLow !== undefined ? b.refLow : num(r.ref_low);
        const refHigh = b.refHigh !== undefined ? b.refHigh : num(r.ref_high);
        const flags = computeFlags({ valueNum, refLow, refHigh, abnormalFlag: b.abnormalFlag ?? null, isCritical: b.isCritical ?? undefined, testCode: r.test_code, testName: r.test_name });
        const prior = `Corrected ${new Date().toISOString()} by ${req.user.name ?? req.user.id}: previous value ${r.value_num ?? r.value_text ?? ''} ${r.unit ?? ''}`.trim();
        const comment = [r.comment, prior, b.comment].filter(Boolean).join('\n');
        // SAF-06: a correction must require a fresh acknowledgement whenever the result both stays/
        // becomes critical AND the actual value changed — not just when it newly became critical.
        // Otherwise a critical value corrected to a *different* critical value (e.g. K+ 6.0 -> 7.5,
        // both critical) kept the old acknowledgement, showing "acknowledged" for a value nobody
        // actually acknowledged.
        const valueChanged = valueNum !== num(r.value_num) || (valueText ?? null) !== (r.value_text ?? null);
        const clearAck = flags.isCritical && (!r.is_critical || valueChanged);
        // Phase D hardening: a critical corrected to a normal value is no longer escalating — clear
        // both escalation markers (not only on clearAck) so no "Escalated" pill outlives the
        // criticality; and only a changed VALUE restarts the result clock (`resulted_at`, which the
        // escalation windows and "unacknowledged for" are measured from) — a comment/unit edit
        // must not delay an attending escalation by another hour.
        const clearEscalation = clearAck || !flags.isCritical;
        const upd = (await db.query(
            `UPDATE lab_results SET value_num = $1, value_text = $2, unit = COALESCE($3, unit), ref_low = $4, ref_high = $5, abnormal_flag = $6, is_critical = $7,
                    status = 'corrected', comment = $8, resulted_at = CASE WHEN $13 THEN now() ELSE resulted_at END, resulted_by = $9,
                    acknowledged_by = CASE WHEN $11 THEN NULL ELSE acknowledged_by END,
                    acknowledged_at = CASE WHEN $11 THEN NULL ELSE acknowledged_at END, escalated_at = CASE WHEN $12 THEN NULL ELSE escalated_at END,
                    escalated_attending_at = CASE WHEN $12 THEN NULL ELSE escalated_attending_at END
             WHERE id = $10 RETURNING *`,
            [valueNum, valueText ?? null, b.unit ?? null, refLow, refHigh, flags.abnormalFlag, flags.isCritical, comment, req.user.id, r.id, clearAck, clearEscalation, valueChanged],
        )).rows[0];
        if (upd.is_critical && clearAck) await notifyCritical(db, req, o, [upd]);
        // A correction can be the result that finally makes every ordered test final/corrected —
        // without this, an order corrected straight to completion could stay 'In Progress' forever
        // (the same bug recomputeOrderStatus was written to fix for /results and /verify).
        await recomputeOrderStatus(db, o);
        return upd;
    });
    ok(res, labResultOut(out));
}));

// POST /lab-results/:rid/acknowledge — SAF-06: requires a read-back of the value, verified against
// what's actually stored, before the acknowledgement is accepted. This is a real, automatically-
// checked confirmation (not a checkbox) that the acknowledging clinician has the correct value.
labsRouter.post('/lab-results/:rid/acknowledge', acknowledgers, h(async (req, res) => {
    const b = parse(z.object({ readBackValue: z.string().trim().min(1, 'Read back the value to confirm it before acknowledging') }), req.body ?? {});
    const existing = await query('SELECT * FROM lab_results WHERE id = $1 AND tenant_id = $2', [req.params.rid, req.user.tenantId]);
    if (!existing.rowCount) throw notFound('Lab result not found');
    const row = existing.rows[0];
    if (row.acknowledged_at) throw conflict('Result is already acknowledged');
    const matches =
        row.value_num !== null
            ? Number.isFinite(Number(b.readBackValue)) && Number(b.readBackValue) === Number(row.value_num)
            : b.readBackValue.trim().toLowerCase() === String(row.value_text ?? '').trim().toLowerCase();
    if (!matches) throw badRequest("Read-back value doesn't match the result on file — confirm the value with the reporting lab before acknowledging");
    const r = await query(
        `UPDATE lab_results SET acknowledged_by = $1, acknowledged_at = now(), read_back_value = $2 WHERE id = $3 AND tenant_id = $4 AND acknowledged_at IS NULL RETURNING *`,
        [req.user.id, b.readBackValue, req.params.rid, req.user.tenantId],
    );
    if (!r.rowCount) throw conflict('Result is already acknowledged');
    ok(res, labResultOut(r.rows[0]));
}));

// ================================================================= Phase C: attachments, verify, review
const attachmentOut = (a) => ({
    id: a.id,
    _id: a.id,
    labOrderId: a.lab_order_id,
    labResultId: a.lab_result_id,
    documentId: a.document_id,
    name: a.name,
    mimeType: a.mime_type,
    uploadedBy: a.uploaded_by,
    uploadedAt: iso(a.created_at),
    downloadUrl: `/lab-orders/${a.lab_order_id}/attachments/${a.id}/download`,
});

const attachmentBody = z.object({
    name: z.string().trim().min(1).max(200),
    mimeType: z.string().trim().max(100).regex(/^[\w.+-]+\/[\w.+-]+$/, 'Invalid mime type').default('application/octet-stream'),
    contentBase64: z.string().max(2_000_000),
    labResultId: z.string().optional().nullable(),
    notes: z.string().trim().max(2000).optional().nullable(),
});

// POST /lab-orders/:id/attachments — the report file for a lab order (or one specific result),
// stored as a `patient_documents` row (Phase C §2: attachments are documents, no second file store).
labsRouter.post('/lab-orders/:id/attachments', uploaders, h(async (req, res) => {
    const b = parse(attachmentBody, req.body);
    const out = await withTx(async (db) => {
        const o = await loadOrder(db, req, req.params.id);
        if (b.labResultId) {
            const r = await db.query('SELECT 1 FROM lab_results WHERE id = $1 AND lab_order_id = $2', [b.labResultId, o.id]);
            if (!r.rowCount) throw notFound('Lab result not found on this order');
        }
        const doc = await insertPatientDocument(db, {
            tenantId: req.user.tenantId, patientId: o.patient_id, name: b.name, documentType: 'lab_report',
            notes: b.notes, mimeType: b.mimeType, contentBase64: b.contentBase64, createdBy: req.user.id,
        });
        const a = (await db.query(
            `INSERT INTO lab_result_attachments (tenant_id, lab_order_id, lab_result_id, document_id, uploaded_by)
             VALUES ($1,$2,$3,$4,$5) RETURNING *`,
            [req.user.tenantId, o.id, b.labResultId ?? null, doc.id, req.user.id],
        )).rows[0];
        return { ...a, name: doc.name, mime_type: doc.mime_type };
    });
    created(res, attachmentOut(out));
}));

// GET /lab-orders/:id/attachments
labsRouter.get('/lab-orders/:id/attachments', readers, h(async (req, res) => {
    await loadOrder({ query }, req, req.params.id);
    const r = await query(
        `SELECT la.*, d.name, d.mime_type FROM lab_result_attachments la JOIN patient_documents d ON d.id = la.document_id
         WHERE la.tenant_id = $1 AND la.lab_order_id = $2 AND d.deleted_at IS NULL ORDER BY la.created_at DESC`,
        [req.user.tenantId, req.params.id],
    );
    ok(res, r.rows.map(attachmentOut));
}));

// GET /lab-orders/:id/attachments/:attachmentId/download — gated by `labs.result.view` rather than
// the generic `documents.view` so a lab technician can retrieve a report they (or a colleague)
// uploaded without also holding the general document-folder permission.
labsRouter.get('/lab-orders/:id/attachments/:attachmentId/download', readers, h(async (req, res) => {
    const r = await query(
        `SELECT d.name, d.mime_type, d.content FROM lab_result_attachments la JOIN patient_documents d ON d.id = la.document_id
         WHERE la.id = $1 AND la.lab_order_id = $2 AND la.tenant_id = $3 AND d.deleted_at IS NULL`,
        [req.params.attachmentId, req.params.id, req.user.tenantId],
    );
    sendPatientDocument(res, r, 'Attachment not found');
}));

// POST /lab-results/:rid/verify — preliminary -> final, the pathologist/physician sign-off (Phase C
// §2). Criticals already notify immediately on entry (notifyCritical, above); verification is the
// separate, non-urgent "this result is now reviewable" signal.
labsRouter.post('/lab-results/:rid/verify', verifiers, h(async (req, res) => {
    const out = await withTx(async (db) => {
        const existing = (await db.query('SELECT * FROM lab_results WHERE id = $1 AND tenant_id = $2 FOR UPDATE', [req.params.rid, req.user.tenantId])).rows[0];
        if (!existing) throw notFound('Lab result not found');
        if (existing.status !== 'preliminary') throw conflict(`Result is already '${existing.status}'`);
        const r = (await db.query(
            `UPDATE lab_results SET status = 'final', verified_by = $1, verified_at = now() WHERE id = $2 AND status = 'preliminary' RETURNING *`,
            [req.user.id, req.params.rid],
        )).rows[0];
        let order = (await db.query('SELECT * FROM lab_orders WHERE id = $1 AND tenant_id = $2', [r.lab_order_id, req.user.tenantId])).rows[0];
        // A technician can only ever post 'preliminary' — verifying the last preliminary result on an
        // order is what actually moves it to 'Resulted' (recomputeOrderStatus, shared with result entry).
        order = await recomputeOrderStatus(db, order);
        const encounter = order.encounter_id
            ? (await db.query('SELECT attending_physician_id FROM encounters WHERE id = $1', [order.encounter_id])).rows[0]
            : null;
        // Ordering clinician + attending only — not the full critical fan-out (assigned nurse, charge
        // nurse) that `resolveCriticalNotifyTargets` adds for a true critical value.
        const targets = [order.created_by, encounter?.attending_physician_id].filter(Boolean);
        if (targets.length) {
            await notify(db, {
                tenantId: req.user.tenantId,
                userIds: targets,
                type: 'lab', action: 'result_final',
                message: `${r.test_name} result is final and ready to review`,
                metadata: { labOrderId: order.id, labResultId: r.id, patientId: order.patient_id, link: `/app/worklist/results` },
                createdBy: req.user.id,
            });
        }
        return r;
    });
    ok(res, labResultOut(out));
}));

// POST /lab-results/:rid/review — clears a non-critical final from the results inbox (criticals keep
// using /acknowledge, which requires the read-back confirmation).
labsRouter.post('/lab-results/:rid/review', reviewers, h(async (req, res) => {
    assertReviewerRole(req);
    const existing = await query('SELECT * FROM lab_results WHERE id = $1 AND tenant_id = $2', [req.params.rid, req.user.tenantId]);
    if (!existing.rowCount) throw notFound('Lab result not found');
    const row = existing.rows[0];
    if (!['final', 'corrected'].includes(row.status)) throw conflict('Only a final or corrected result can be marked reviewed');
    if (row.is_critical) throw conflict('Critical results are cleared by acknowledging them, not reviewing them');
    if (row.reviewed_at) throw conflict('Result is already reviewed');
    const r = await query(
        `UPDATE lab_results SET reviewed_by = $1, reviewed_at = now() WHERE id = $2 AND tenant_id = $3 AND reviewed_at IS NULL RETURNING *`,
        [req.user.id, req.params.rid, req.user.tenantId],
    );
    if (!r.rowCount) throw conflict('Result is already reviewed');
    ok(res, labResultOut(r.rows[0]));
}));
