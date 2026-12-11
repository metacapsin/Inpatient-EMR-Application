import { Router } from 'express';
import { z } from 'zod';
import { query, withTx } from '../db/pool.js';
import { badRequest, conflict, h, notFound, ok, created, parse } from '../lib/http.js';
import { requirePermission } from '../middleware/auth.js';
import { resolveCriticalNotifyTargets } from '../lib/criticalNotify.js';
import { notify } from '../lib/notifications.js';
import { insertPatientDocument } from '../lib/documentUpload.js';

// Radiology orders (/api/Radiology/*) and code events (/api/CodeEvent/*).
export const clinicalOpsRouter = Router();
// RBAC Phase A: radiology orders follow the CPOE keys (place / acknowledge / cancel); entering the
// read is imaging.result.finalize (radiologist = physician); flagging a critical finding is the
// imaging.critical.acknowledge attestation; code events are codeevent.manage (physician, nurses).
const orderer = requirePermission('orders.radiology.place');
const acknowledgers = requirePermission('orders.acknowledge');
const resulters = requirePermission('imaging.result.finalize');
const cancellers = requirePermission('orders.cancel');
const criticalFlaggers = requirePermission('imaging.critical.acknowledge');
const clinical = requirePermission('codeevent.manage');
// Phase C: the technician's report upload + the radiologist's finalize.
const reportUploaders = requirePermission('imaging.result.upload');
const finalizers = requirePermission('imaging.result.finalize');

const ts = (v) => (v ? v.toISOString() : undefined);
const optText = (max = 500) => z.string().trim().max(max).optional().nullable();
const isoTs = z.string().datetime({ offset: true }).or(z.string().datetime({ local: true }));

async function assertEncounter(req, encounterId, patientId) {
    const r = await query('SELECT patient_id FROM encounters WHERE id = $1 AND tenant_id = $2', [encounterId, req.user.tenantId]);
    if (!r.rowCount) throw notFound('Encounter not found');
    if (patientId && r.rows[0].patient_id !== patientId) throw badRequest('Encounter does not belong to this patient');
    return r.rows[0];
}

// ================================================================= radiology
const radOut = (o) => ({
    id: o.id,
    _id: o.id,
    orderId: o.id,
    patientId: o.patient_id,
    encounterId: o.encounter_id,
    tenantId: o.tenant_id,
    modality: o.modality,
    bodyRegion: o.body_region,
    laterality: o.laterality ?? undefined,
    contrast: o.contrast ?? undefined,
    clinicalIndication: o.clinical_indication,
    icd10Codes: o.icd10_codes,
    priority: o.priority,
    specialInstructions: o.special_instructions ?? undefined,
    pregnancyStatus: o.pregnancy_status ?? undefined,
    contrastAllergy: o.contrast_allergy ?? undefined,
    transportRequired: o.transport_required,
    scheduledFor: ts(o.scheduled_for) ?? null,
    orderedBy: o.ordered_by ?? '',
    orderedByName: o.ordered_by_name ?? undefined,
    orderedAt: ts(o.ordered_at),
    status: o.status,
    acknowledgedBy: o.acknowledged_by ?? undefined,
    acknowledgedAt: ts(o.acknowledged_at),
    performedAt: ts(o.performed_at),
    radiologistName: o.radiologist_name ?? undefined,
    radiologistId: o.radiologist_id ?? undefined,
    impression: o.impression ?? undefined,
    findings: o.findings ?? undefined,
    criticalValue: o.critical_value,
    criticalValueNotifiedAt: ts(o.critical_value_notified_at),
    criticalValueNotifiedTo: o.critical_value_notified_to ?? undefined,
    dicomStudyUid: o.dicom_study_uid ?? undefined,
    dicomViewerUrl: o.dicom_viewer_url ?? undefined,
    resultedAt: ts(o.resulted_at),
    amendmentReason: o.amendment_reason ?? undefined,
    reportDocumentId: o.report_document_id ?? undefined,
    finalizedBy: o.finalized_by ?? undefined,
    finalizedAt: ts(o.finalized_at),
});

async function loadRad(req, id, db = { query }) {
    const r = await db.query('SELECT * FROM radiology_orders WHERE id = $1 AND tenant_id = $2 FOR UPDATE', [id, req.user.tenantId]);
    if (!r.rowCount) throw notFound('Radiology order not found');
    return r.rows[0];
}

clinicalOpsRouter.post('/api/Radiology/order', orderer, h(async (req, res) => {
    const b = parse(
        z.object({
            patientId: z.string().min(1),
            encounterId: z.string().min(1),
            modality: z.string().trim().min(1).max(40),
            bodyRegion: z.string().trim().min(1).max(80),
            laterality: optText(30),
            contrast: optText(60),
            clinicalIndication: z.string().trim().min(1).max(1000),
            icd10Codes: z.array(z.string().trim().min(1).max(12)).max(20).default([]),
            priority: z.enum(['Routine', 'Urgent', 'STAT']).default('Routine'),
            specialInstructions: optText(1000),
            // Imaging safety: structured fields instead of flattened into specialInstructions — the
            // UI already collects pregnancy status as a dropdown, it just never reached a real column.
            pregnancyStatus: z.enum(['Not applicable', 'Unknown', 'No', 'Yes']).optional().nullable(),
            contrastAllergy: z.enum(['none', 'unknown', 'confirmed']).optional().nullable(),
            transportRequired: z.boolean().default(false),
            scheduledFor: isoTs.optional().nullable(),
        }),
        req.body,
    );
    await assertEncounter(req, b.encounterId, b.patientId);
    const r = await query(
        `INSERT INTO radiology_orders (tenant_id, patient_id, encounter_id, modality, body_region, laterality, contrast, clinical_indication, icd10_codes,
                                       priority, special_instructions, pregnancy_status, contrast_allergy, transport_required, scheduled_for, ordered_by, ordered_by_name)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING *`,
        [req.user.tenantId, b.patientId, b.encounterId, b.modality, b.bodyRegion, b.laterality || null, b.contrast || null, b.clinicalIndication, JSON.stringify(b.icd10Codes),
         b.priority, b.specialInstructions || null, b.pregnancyStatus || null, b.contrastAllergy || null, b.transportRequired, b.scheduledFor ?? null, req.user.id, req.user.name || req.user.email],
    );
    created(res, radOut(r.rows[0]));
}));

clinicalOpsRouter.get('/api/Radiology/encounter/:encounterId', h(async (req, res) => {
    const r = await query('SELECT * FROM radiology_orders WHERE tenant_id = $1 AND encounter_id = $2 ORDER BY ordered_at DESC', [req.user.tenantId, req.params.encounterId]);
    ok(res, r.rows.map(radOut));
}));

clinicalOpsRouter.get('/api/Radiology/order/:orderId', h(async (req, res) => {
    const r = await query('SELECT * FROM radiology_orders WHERE id = $1 AND tenant_id = $2', [req.params.orderId, req.user.tenantId]);
    if (!r.rowCount) throw notFound('Radiology order not found');
    ok(res, radOut(r.rows[0]));
}));

// GET /api/Radiology/order/:orderId/report/download — gated by `imaging.result.view` rather than
// `documents.view` so a radiology tech can retrieve their own upload (same rationale as the lab
// attachment download route).
clinicalOpsRouter.get('/api/Radiology/order/:orderId/report/download', requirePermission('imaging.result.view'), h(async (req, res) => {
    const r = await query(
        `SELECT d.name, d.mime_type, d.content FROM radiology_orders ro JOIN patient_documents d ON d.id = ro.report_document_id
         WHERE ro.id = $1 AND ro.tenant_id = $2 AND d.deleted_at IS NULL`,
        [req.params.orderId, req.user.tenantId],
    );
    if (!r.rowCount) throw notFound('Report not found');
    const d = r.rows[0];
    res.set({ 'Content-Type': d.mime_type, 'Content-Disposition': `attachment; filename="${d.name.replace(/[^\w.\- ]/g, '_')}"`, 'X-Content-Type-Options': 'nosniff' });
    res.send(d.content);
}));

const CLOSED = ['Final', 'Amended', 'Cancelled'];

clinicalOpsRouter.put('/api/Radiology/order/:orderId/acknowledge', acknowledgers, h(async (req, res) => {
    const out = await withTx(async (db) => {
        const o = await loadRad(req, req.params.orderId, db);
        if (CLOSED.includes(o.status)) throw conflict(`Order is already ${o.status}`);
        const r = await db.query(
            `UPDATE radiology_orders SET acknowledged_by = $1, acknowledged_at = now(), status = CASE WHEN status = 'Ordered' THEN 'Scheduled' ELSE status END
             WHERE id = $2 RETURNING *`,
            [req.user.name || req.user.email, o.id],
        );
        return r.rows[0];
    });
    ok(res, radOut(out));
}));

clinicalOpsRouter.put('/api/Radiology/order/:orderId/result', resulters, h(async (req, res) => {
    const b = parse(
        z.object({
            impression: optText(4000),
            findings: optText(8000),
            radiologistName: optText(200),
            radiologistId: optText(100),
            performedAt: isoTs.optional().nullable(),
            dicomStudyUid: optText(128),
            dicomViewerUrl: z.string().trim().url().max(500).refine((u) => /^https?:\/\//i.test(u), 'Must be an http(s) URL').optional().nullable(),
            resultedAt: isoTs.optional().nullable(),
            amendmentReason: optText(1000),
        }),
        req.body,
    );
    if (!b.impression && !b.findings) throw badRequest('impression or findings is required');
    const out = await withTx(async (db) => {
        const o = await loadRad(req, req.params.orderId, db);
        if (o.status === 'Cancelled') throw conflict('Order is cancelled');
        const amending = o.status === 'Final' || o.status === 'Amended';
        if (amending && !b.amendmentReason) throw badRequest('amendmentReason is required to amend a final report');
        const r = await db.query(
            `UPDATE radiology_orders SET impression = COALESCE($1, impression), findings = COALESCE($2, findings), radiologist_name = COALESCE($3, radiologist_name),
                    radiologist_id = COALESCE($4, radiologist_id), performed_at = COALESCE($5::timestamptz, performed_at, now()), dicom_study_uid = COALESCE($6, dicom_study_uid),
                    dicom_viewer_url = COALESCE($7, dicom_viewer_url), resulted_at = COALESCE($8::timestamptz, now()),
                    status = $9, amendment_reason = COALESCE($10, amendment_reason)
             WHERE id = $11 RETURNING *`,
            [b.impression ?? null, b.findings ?? null, b.radiologistName || req.user.name || null, b.radiologistId || req.user.id, b.performedAt ?? null, b.dicomStudyUid ?? null,
             b.dicomViewerUrl ?? null, b.resultedAt ?? null, amending ? 'Amended' : 'Final', b.amendmentReason ?? null, o.id],
        );
        // SAF-19: a Final/Amended radiology result never closed its CPOE ledger row, leaving the
        // order dashboard showing it as perpetually active.
        await db.query(`UPDATE orders SET status = 'completed' WHERE ref_table = 'radiology_orders' AND ref_id = $1`, [o.id]);
        return r.rows[0];
    });
    ok(res, radOut(out));
}));

clinicalOpsRouter.put('/api/Radiology/order/:orderId/cancel', cancellers, h(async (req, res) => {
    const out = await withTx(async (db) => {
        const o = await loadRad(req, req.params.orderId, db);
        if (CLOSED.includes(o.status)) throw conflict(`Order is already ${o.status}`);
        const r = (await db.query(`UPDATE radiology_orders SET status = 'Cancelled', amendment_reason = 'Order cancelled' WHERE id = $1 RETURNING *`, [o.id])).rows[0];
        // SAF-19: same ledger-closure gap as the result route above.
        await db.query(`UPDATE orders SET status = 'cancelled' WHERE ref_table = 'radiology_orders' AND ref_id = $1`, [o.id]);
        return r;
    });
    ok(res, radOut(out));
}));

clinicalOpsRouter.put('/api/Radiology/order/:orderId/critical', criticalFlaggers, h(async (req, res) => {
    const b = parse(z.object({ criticalValue: z.boolean(), criticalValueNotifiedTo: optText(200) }), req.body);
    if (b.criticalValue && !b.criticalValueNotifiedTo) throw badRequest('criticalValueNotifiedTo is required when flagging a critical value');
    const out = await withTx(async (db) => {
        const o = await loadRad(req, req.params.orderId, db);
        if (o.status === 'Cancelled') throw conflict('Order is cancelled');
        const r = (
            await db.query(
                `UPDATE radiology_orders SET critical_value = $1, critical_value_notified_to = $2, critical_value_notified_at = CASE WHEN $1 THEN now() ELSE NULL END,
                        status = CASE WHEN status = 'Ordered' THEN 'Preliminary' ELSE status END
                 WHERE id = $3 RETURNING *`,
                [b.criticalValue, b.criticalValue ? b.criticalValueNotifiedTo : null, o.id],
            )
        ).rows[0];
        // SAF-06: imaging criticals previously only recorded a free-text "who was told" string with
        // no actual in-app notification created — nothing showed up for anyone in the system. Now it
        // creates a real notification, routed the same way as a critical lab result.
        if (b.criticalValue) {
            const encounter = (await db.query('SELECT attending_physician_id FROM encounters WHERE id = $1', [o.encounter_id])).rows[0];
            const targets = await resolveCriticalNotifyTargets({
                tenantId: req.user.tenantId,
                patientId: o.patient_id,
                orderingUserId: o.ordered_by,
                attendingUserId: encounter?.attending_physician_id ?? null,
            });
            const p = (await db.query('SELECT first_name, last_name, mrn FROM patients WHERE id = $1', [o.patient_id])).rows[0];
            const who = p ? `${p.first_name} ${p.last_name} (${p.mrn})` : 'Patient';
            const msg = `CRITICAL imaging finding — ${o.modality} ${o.body_region} for ${who} — acknowledgement required`;
            const metadata = JSON.stringify({ radiologyOrderId: o.id, patientId: o.patient_id });
            if (targets) {
                for (const userId of targets) {
                    await db.query(
                        `INSERT INTO notifications (tenant_id, user_id, type, action, message, metadata, created_by) VALUES ($1,$2,'radiology','critical_result',$3,$4::jsonb,$5)`,
                        [req.user.tenantId, userId, msg, metadata, req.user.id],
                    );
                }
            } else {
                await db.query(
                    `INSERT INTO notifications (tenant_id, user_id, type, action, message, metadata, created_by)
                     SELECT $1, id, 'radiology', 'critical_result', $2, $3::jsonb, $4 FROM users WHERE tenant_id = $1 AND is_active AND role IN ('physician','nurse','charge_nurse')`,
                    [req.user.tenantId, msg, metadata, req.user.id],
                );
            }
        }
        return r;
    });
    ok(res, radOut(out));
}));

// PUT /api/Radiology/order/:orderId/report — Phase C: the technologist's report file (a
// `patient_documents` row, same pattern as the lab attachment). Moves the order into the
// "Preliminary" bucket (awaiting a radiologist's read) when it isn't already closed.
clinicalOpsRouter.put('/api/Radiology/order/:orderId/report', reportUploaders, h(async (req, res) => {
    const b = parse(z.object({ name: z.string().trim().min(1).max(200), mimeType: z.string().trim().max(100).regex(/^[\w.+-]+\/[\w.+-]+$/, 'Invalid mime type').default('application/octet-stream'), contentBase64: z.string().max(2_000_000) }), req.body);
    const out = await withTx(async (db) => {
        const o = await loadRad(req, req.params.orderId, db);
        if (CLOSED.includes(o.status)) throw conflict(`Order is already ${o.status}`);
        const doc = await insertPatientDocument(db, {
            tenantId: req.user.tenantId, patientId: o.patient_id, name: b.name, documentType: 'imaging_report',
            mimeType: b.mimeType, contentBase64: b.contentBase64, createdBy: req.user.id,
        });
        const r = (await db.query(
            `UPDATE radiology_orders SET report_document_id = $1, performed_at = COALESCE(performed_at, now()),
                    status = CASE WHEN status IN ('Ordered', 'Scheduled') THEN 'Preliminary' ELSE status END
             WHERE id = $2 RETURNING *`,
            [doc.id, o.id],
        )).rows[0];
        return r;
    });
    ok(res, radOut(out));
}));

// PUT /api/Radiology/order/:orderId/finalize — Phase C: the radiologist's sign-off on an uploaded
// report file. Separate from the existing `/result` route (which is for typing impression/findings
// text directly) — this is for when the attached report document *is* the result.
clinicalOpsRouter.put('/api/Radiology/order/:orderId/finalize', finalizers, h(async (req, res) => {
    const out = await withTx(async (db) => {
        const o = await loadRad(req, req.params.orderId, db);
        if (CLOSED.includes(o.status)) throw conflict(`Order is already ${o.status}`);
        if (!o.report_document_id) throw conflict('No report has been uploaded for this order yet');
        const r = (await db.query(
            `UPDATE radiology_orders SET status = 'Final', finalized_by = $1, finalized_at = now(), resulted_at = now() WHERE id = $2 RETURNING *`,
            [req.user.id, o.id],
        )).rows[0];
        await db.query(`UPDATE orders SET status = 'completed' WHERE ref_table = 'radiology_orders' AND ref_id = $1`, [o.id]);
        await notify(db, {
            tenantId: req.user.tenantId,
            userIds: [o.ordered_by].filter(Boolean),
            type: 'radiology', action: 'result_final',
            message: `${o.modality} ${o.body_region} report is final and ready to review`,
            metadata: { radiologyOrderId: o.id, patientId: o.patient_id, link: `/app/worklist/results` },
            createdBy: req.user.id,
        });
        return r;
    });
    ok(res, radOut(out));
}));

// ================================================================= code events
const TYPES = ['Code Blue', 'Rapid Response', 'Code Stroke', 'Code STEMI', 'Code Sepsis', 'Code OB'];
const OUTCOMES = ['ROSC', 'Patient Expired', 'Transferred to ICU', 'Transferred to Cath Lab', 'Stable — Continued Same Unit', 'Transported to OR'];
const DISPOSITIONS = ['ICU', 'Step-Down', 'Cath Lab', 'OR', 'Same Unit', 'Morgue'];
const TEAM_ROLES = ['MD', 'RN', 'RT', 'Pharmacist', 'Charge Nurse', 'Other'];
const ENTRY_TYPES = ['Rhythm Check', 'CPR Started', 'CPR Stopped', 'Defibrillation', 'Cardioversion', 'Medication Given', 'Airway Established', 'IV Access', 'IO Access', 'Lab Drawn', 'Imaging', 'ROSC', 'Patient Expired', 'Family Notified', 'Other'];

const CE_SELECT = `SELECT ce.*, trim(p.first_name || ' ' || p.last_name) AS patient_name, p.mrn AS patient_mrn FROM code_events ce JOIN patients p ON p.id = ce.patient_id`;

const ceOut = (e) => ({
    id: e.id,
    patientId: e.patient_id,
    encounterId: e.encounter_id,
    tenantId: e.tenant_id,
    patientName: e.patient_name,
    patientMrn: e.patient_mrn,
    eventType: e.event_type,
    location: e.location,
    calledBy: e.called_by,
    calledByName: e.called_by_name,
    calledAt: e.called_at.toISOString(),
    teamLeadId: e.team_lead_id,
    teamLeadName: e.team_lead_name,
    teamMembers: e.team_members,
    timeline: e.timeline,
    status: e.status,
    endTime: e.end_time ? e.end_time.toISOString() : null,
    outcome: e.outcome,
    postEventDisposition: e.post_event_disposition,
    debriefNotes: e.debrief_notes,
    totalDurationMinutes: e.total_duration_minutes,
    unitId: e.unit_id ?? undefined,
    announceToUnit: e.announce_to_unit,
});

async function loadCe(db, req, id, lock = false) {
    const r = await db.query(`${CE_SELECT} WHERE ce.id = $1 AND ce.tenant_id = $2 ${lock ? 'FOR UPDATE OF ce' : ''}`, [id, req.user.tenantId]);
    if (!r.rowCount) throw notFound('Code event not found');
    return r.rows[0];
}

clinicalOpsRouter.post('/api/CodeEvent/activate', clinical, h(async (req, res) => {
    const b = parse(
        z.object({
            patientId: z.string().min(1),
            encounterId: z.string().min(1),
            eventType: z.enum(TYPES),
            location: z.string().trim().min(1).max(200),
            calledAt: isoTs.optional(),
            teamLeadId: z.string().trim().max(100).default(''),
            teamLeadName: z.string().trim().max(200).default(''),
            announceToUnit: z.boolean().default(false),
        }),
        req.body,
    );
    await assertEncounter(req, b.encounterId, b.patientId);
    // The unit of a code is the ward the patient's bed is in.
    const unit = await query(
        `SELECT rm.ward_id FROM encounters e JOIN beds bd ON bd.id = e.bed_id JOIN rooms rm ON rm.id = bd.room_id WHERE e.id = $1`,
        [b.encounterId],
    );
    let id;
    try {
        const r = await query(
            `INSERT INTO code_events (tenant_id, patient_id, encounter_id, unit_id, event_type, location, called_by, called_by_name, called_at, team_lead_id, team_lead_name, announce_to_unit)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,COALESCE($9::timestamptz, now()),$10,$11,$12) RETURNING id`,
            [req.user.tenantId, b.patientId, b.encounterId, unit.rows[0]?.ward_id ?? null, b.eventType, b.location, req.user.id, req.user.name || req.user.email, b.calledAt ?? null, b.teamLeadId, b.teamLeadName, b.announceToUnit],
        );
        id = r.rows[0].id;
    } catch (e) {
        if (e.code === '23505') throw conflict('Patient already has an active code event');
        throw e;
    }
    created(res, ceOut(await loadCe({ query }, req, id)));
}));

// `all` means every unit of the tenant. (SAF-26: used to also special-case the literal string
// 'unit-1' — a frontend placeholder default, not a real unit id — removed now that the frontend
// sends 'all' directly instead of that magic value.)
clinicalOpsRouter.get('/api/CodeEvent/active/:unitId', h(async (req, res) => {
    const u = req.params.unitId;
    const all = u === 'all';
    const r = await query(`${CE_SELECT} WHERE ce.tenant_id = $1 AND ce.status = 'active' ${all ? '' : 'AND ce.unit_id = $2'} ORDER BY ce.called_at DESC`, all ? [req.user.tenantId] : [req.user.tenantId, u]);
    ok(res, r.rows.map(ceOut).map(({ id, patientId, patientName, patientMrn, eventType, location, status, calledAt, teamLeadName }) => ({ id, patientId, patientName, patientMrn, eventType, location, status, calledAt, teamLeadName })));
}));

clinicalOpsRouter.get('/api/CodeEvent/patient/:patientId', h(async (req, res) => {
    // Active event if any, else most recent. No row = null (not 404) — facesheet polls this often.
    const r = await query(`${CE_SELECT} WHERE ce.tenant_id = $1 AND ce.patient_id = $2 ORDER BY (ce.status = 'active') DESC, ce.called_at DESC LIMIT 1`, [req.user.tenantId, req.params.patientId]);
    if (!r.rowCount) return ok(res, null);
    ok(res, ceOut(r.rows[0]));
}));

clinicalOpsRouter.get('/api/CodeEvent/:id', h(async (req, res) => ok(res, ceOut(await loadCe({ query }, req, req.params.id)))));

clinicalOpsRouter.put('/api/CodeEvent/:id/timeline', clinical, h(async (req, res) => {
    const b = parse(
        z.object({
            timeline: z
                .array(
                    z.object({
                        id: z.string().trim().min(1).max(100),
                        timestamp: isoTs,
                        entryType: z.enum(ENTRY_TYPES),
                        medication: z.object({ name: z.string().trim().max(200), dose: z.string().trim().max(100), route: z.string().trim().max(50) }).optional().nullable(),
                        joules: z.number().min(0).max(1000).optional().nullable(),
                        notes: optText(1000),
                        enteredBy: z.string().trim().max(200).default(''),
                    }),
                )
                .max(500),
        }),
        req.body,
    );
    const out = await withTx(async (db) => {
        const e = await loadCe(db, req, req.params.id, true);
        if (e.status === 'closed') throw conflict('Code event is closed');
        await db.query('UPDATE code_events SET timeline = $1 WHERE id = $2', [JSON.stringify(b.timeline.map((t) => ({ ...t, enteredBy: t.enteredBy || req.user.name || req.user.email }))), e.id]);
        return loadCe(db, req, e.id);
    });
    ok(res, ceOut(out));
}));

clinicalOpsRouter.put('/api/CodeEvent/:id/team', clinical, h(async (req, res) => {
    const b = parse(
        z.object({
            teamMembers: z.array(z.object({ userId: z.string().trim().min(1).max(100), name: z.string().trim().min(1).max(200), role: z.enum(TEAM_ROLES), arrivedAt: isoTs })).max(60),
            teamLeadId: z.string().trim().max(100).optional(),
            teamLeadName: z.string().trim().max(200).optional(),
        }),
        req.body,
    );
    const out = await withTx(async (db) => {
        const e = await loadCe(db, req, req.params.id, true);
        if (e.status === 'closed') throw conflict('Code event is closed');
        await db.query(
            `UPDATE code_events SET team_members = $1, team_lead_id = COALESCE($2, team_lead_id), team_lead_name = COALESCE($3, team_lead_name) WHERE id = $4`,
            [JSON.stringify(b.teamMembers), b.teamLeadId ?? null, b.teamLeadName ?? null, e.id],
        );
        return loadCe(db, req, e.id);
    });
    ok(res, ceOut(out));
}));

clinicalOpsRouter.put('/api/CodeEvent/:id/close', clinical, h(async (req, res) => {
    const b = parse(
        z.object({
            endTime: isoTs,
            outcome: z.enum(OUTCOMES),
            postEventDisposition: z.enum(DISPOSITIONS),
            debriefNotes: z.string().trim().max(5000).default(''),
        }),
        req.body,
    );
    const out = await withTx(async (db) => {
        const e = await loadCe(db, req, req.params.id, true);
        if (e.status === 'closed') throw conflict('Code event is already closed');
        const end = new Date(b.endTime);
        if (end < e.called_at) throw badRequest('endTime cannot be before the event was called');
        // Duration is derived server-side rather than trusted from the client.
        const minutes = Math.round((end - e.called_at) / 60_000);
        await db.query(
            `UPDATE code_events SET status = 'closed', end_time = $1, outcome = $2, post_event_disposition = $3, debrief_notes = $4, total_duration_minutes = $5 WHERE id = $6`,
            [end, b.outcome, b.postEventDisposition, b.debriefNotes, minutes, e.id],
        );
        return loadCe(db, req, e.id);
    });
    ok(res, ceOut(out));
}));

function buildCodeEventNoteText(e) {
    const lines = [
        `CODE EVENT DOCUMENTATION — ${e.eventType}`,
        `Patient: ${e.patientName} · MRN ${e.patientMrn ?? '—'}`,
        `Location: ${e.location}`,
        `Called: ${e.calledAt} by ${e.calledByName}`,
        `Team lead: ${e.teamLeadName || '—'}`,
        e.teamMembers.length ? `Team: ${e.teamMembers.map((m) => `${m.name} (${m.role})`).join(', ')}` : '',
        '',
        'Timeline:',
        ...[...e.timeline]
            .sort((a, b) => a.timestamp.localeCompare(b.timestamp))
            .map((t) => `  ${t.timestamp} — ${t.entryType}${t.medication?.name ? ` (${t.medication.name} ${t.medication.dose} ${t.medication.route})` : ''}${t.joules != null ? ` · ${t.joules} J` : ''}${t.notes ? ` — ${t.notes}` : ''}`),
        '',
        e.status === 'closed'
            ? `Outcome: ${e.outcome ?? '—'} · Disposition: ${e.postEventDisposition ?? '—'} · Duration: ${e.totalDurationMinutes ?? '—'} min`
            : 'Event still active.',
        e.debriefNotes ? `\nDebrief:\n${e.debriefNotes}` : '',
    ];
    return lines.join('\n').replace(/\n{3,}/g, '\n\n');
}

// Preview only — a GET must not have a side effect. Use POST .../save-note to actually persist it.
clinicalOpsRouter.get('/api/CodeEvent/:id/generate-note', h(async (req, res) => {
    const e = ceOut(await loadCe({ query }, req, req.params.id));
    ok(res, { noteText: buildCodeEventNoteText(e) });
}));

// SAF-26: this used to be the only way to get the generated text, and it was never saved anywhere —
// the real clinical_notes persistence path existed (clinicalNotes.js) and was simply never called
// from here. Creates a real, signable 'code_event' note instead of a one-off string the UI discarded
// the moment the page was closed.
clinicalOpsRouter.post('/api/CodeEvent/:id/save-note', clinical, h(async (req, res) => {
    const e = ceOut(await loadCe({ query }, req, req.params.id));
    if (!e.encounterId) throw badRequest('Code event has no encounter to file the note against');
    const noteText = buildCodeEventNoteText(e);
    const title = `Code event — ${e.eventType} (${new Date(e.calledAt).toISOString().slice(0, 10)})`;
    const version = [{ version: 1, content: { note: noteText }, richText: noteText, title, checksum: null, editedBy: req.user.id, editedAt: new Date().toISOString() }];
    const r = await query(
        `INSERT INTO clinical_notes (tenant_id, patient_id, encounter_id, note_type, title, content, rich_text, version_history, linked_order_ids, created_by)
         VALUES ($1,$2,$3,'code_event',$4,$5,$6,$7,'[]'::jsonb,$8) RETURNING id`,
        [req.user.tenantId, e.patientId, e.encounterId, title, JSON.stringify({ note: noteText }), noteText, JSON.stringify(version), req.user.id],
    );
    created(res, { noteId: r.rows[0].id, noteText });
}));
