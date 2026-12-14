import { Router } from 'express';
import { z } from 'zod';
import { query, withTx } from '../db/pool.js';
import { conflict, h, notFound, ok, created, parse } from '../lib/http.js';
import { requirePermission } from '../middleware/auth.js';
import { roleHas } from '../lib/permissions.js';
import { notify } from '../lib/notifications.js';
import { insertPatientDocument } from '../lib/documentUpload.js';

/**
 * Medical-records requests (RBAC Phase C, plan §3 C3) — a ward asks HIM for outside records, HIM
 * fulfils with an uploaded document or rejects with a reason. Its own table (`record_requests`), not
 * overloaded onto `orders`.
 */
export const recordRequestsRouter = Router();
const requesters = requirePermission('documents.request');
const queueReaders = requirePermission('documents.upload');
const fulfillers = requirePermission('documents.upload');

const REQUEST_TYPES = ['outside_records', 'prior_imaging', 'scanned_consent', 'referral_letter', 'other'];
const REJECT_REASONS = ['insufficient_info', 'wrong_facility', 'duplicate', 'not_available', 'other'];
const REJECT_REASONS_LABEL = {
    insufficient_info: 'Insufficient information',
    wrong_facility: 'Wrong facility',
    duplicate: 'Duplicate request',
    not_available: 'Record not available',
    other: 'Other',
};
const iso = (d) => (d instanceof Date ? d.toISOString() : d ?? null);

const out = (r) => ({
    id: r.id,
    patientId: r.patient_id,
    encounterId: r.encounter_id,
    requestedBy: r.requested_by,
    requestedByName: r.requested_by_name ?? null,
    requestType: r.request_type,
    notes: r.notes ?? '',
    status: r.status,
    assignedTo: r.assigned_to,
    assignedToName: r.assigned_to_name ?? null,
    fulfilledDocumentId: r.fulfilled_document_id,
    rejectionReason: r.rejection_reason ?? null,
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
    fulfilledAt: iso(r.fulfilled_at),
    ...(r.patient_name ? { patientName: r.patient_name, mrn: r.mrn } : {}),
});

const SELECT = `SELECT rr.*, ru.first_name || ' ' || ru.last_name AS requested_by_name, au.first_name || ' ' || au.last_name AS assigned_to_name
               FROM record_requests rr LEFT JOIN users ru ON ru.id = rr.requested_by LEFT JOIN users au ON au.id = rr.assigned_to`;

async function loadRequest(req, id) {
    const r = await query(`${SELECT} WHERE rr.id = $1 AND rr.tenant_id = $2`, [id, req.user.tenantId]);
    if (!r.rowCount) throw notFound('Record request not found');
    return r.rows[0];
}

// POST /api/record-requests
recordRequestsRouter.post('/api/record-requests', requesters, h(async (req, res) => {
    const b = parse(
        z.object({
            patientId: z.string().min(1),
            encounterId: z.string().optional().nullable(),
            requestType: z.enum(REQUEST_TYPES),
            notes: z.string().trim().max(2000).optional().nullable(),
        }),
        req.body,
    );
    const p = await query('SELECT 1 FROM patients WHERE id = $1 AND tenant_id = $2', [b.patientId, req.user.tenantId]);
    if (!p.rowCount) throw notFound('Patient not found');
    if (b.encounterId) {
        const e = await query('SELECT 1 FROM encounters WHERE id = $1 AND tenant_id = $2 AND patient_id = $3', [b.encounterId, req.user.tenantId, b.patientId]);
        if (!e.rowCount) throw notFound('Encounter not found for this patient');
    }
    const r = await query(
        `INSERT INTO record_requests (tenant_id, patient_id, encounter_id, requested_by, request_type, notes)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
        [req.user.tenantId, b.patientId, b.encounterId || null, req.user.id, b.requestType, b.notes || null],
    );
    created(res, out(await loadRequest(req, r.rows[0].id)));
}));

// GET /api/record-requests?status=&patientId= — HIM (documents.upload) sees the whole queue; a
// requester without that permission sees only their own requests.
recordRequestsRouter.get('/api/record-requests', requesters, h(async (req, res) => {
    const q = parse(z.object({ status: z.enum(['open', 'in_progress', 'fulfilled', 'rejected']).optional(), patientId: z.string().optional() }), req.query);
    const params = [req.user.tenantId];
    const where = ['rr.tenant_id = $1'];
    if (!roleHas(req.user.role, 'documents.upload')) {
        params.push(req.user.id);
        where.push(`rr.requested_by = $${params.length}`);
    }
    if (q.status) { params.push(q.status); where.push(`rr.status = $${params.length}`); }
    if (q.patientId) { params.push(q.patientId); where.push(`rr.patient_id = $${params.length}`); }
    const r = await query(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY rr.created_at ASC LIMIT 500`, params);
    ok(res, r.rows.map(out));
}));

// POST /api/record-requests/:id/assign — HIM assigns the request to themselves.
recordRequestsRouter.post('/api/record-requests/:id/assign', queueReaders, h(async (req, res) => {
    const existing = await loadRequest(req, req.params.id);
    if (!['open', 'in_progress'].includes(existing.status)) throw conflict(`Request is already ${existing.status}`);
    const r = await query(
        `UPDATE record_requests SET assigned_to = $1, status = 'in_progress', updated_at = now() WHERE id = $2 AND tenant_id = $3 RETURNING id`,
        [req.user.id, req.params.id, req.user.tenantId],
    );
    if (!r.rowCount) throw notFound('Record request not found');
    ok(res, out(await loadRequest(req, req.params.id)));
}));

// POST /api/record-requests/:id/fulfil — uploads the document (same validation as every other
// attachment), links it, notifies the requester.
recordRequestsRouter.post('/api/record-requests/:id/fulfil', fulfillers, h(async (req, res) => {
    const b = parse(
        z.object({
            name: z.string().trim().min(1).max(200),
            documentType: z.string().trim().max(60).optional().nullable(),
            mimeType: z.string().trim().max(100).regex(/^[\w.+-]+\/[\w.+-]+$/, 'Invalid mime type').default('application/octet-stream'),
            contentBase64: z.string().max(2_000_000),
        }),
        req.body,
    );
    const out_ = await withTx(async (db) => {
        const existing = (await db.query(`SELECT * FROM record_requests WHERE id = $1 AND tenant_id = $2 FOR UPDATE`, [req.params.id, req.user.tenantId])).rows[0];
        if (!existing) throw notFound('Record request not found');
        if (!['open', 'in_progress'].includes(existing.status)) throw conflict(`Request is already ${existing.status}`);
        const doc = await insertPatientDocument(db, {
            tenantId: req.user.tenantId, patientId: existing.patient_id, name: b.name,
            documentType: b.documentType || existing.request_type, mimeType: b.mimeType, contentBase64: b.contentBase64, createdBy: req.user.id,
        });
        await db.query(
            `UPDATE record_requests SET status = 'fulfilled', fulfilled_document_id = $1, fulfilled_at = now(), updated_at = now(), assigned_to = COALESCE(assigned_to, $2) WHERE id = $3`,
            [doc.id, req.user.id, existing.id],
        );
        return existing;
    });
    if (out_.requested_by) {
        await notify({ query }, {
            tenantId: req.user.tenantId,
            userIds: [out_.requested_by],
            type: 'records', action: 'request_fulfilled',
            message: 'Your records request has been fulfilled',
            metadata: { recordRequestId: out_.id, patientId: out_.patient_id, link: `/app/facesheet/${out_.patient_id}/documents` },
            createdBy: req.user.id,
        });
    }
    ok(res, out(await loadRequest(req, req.params.id)));
}));

// POST /api/record-requests/:id/reject
recordRequestsRouter.post('/api/record-requests/:id/reject', queueReaders, h(async (req, res) => {
    const b = parse(z.object({ reason: z.enum(REJECT_REASONS), notes: z.string().trim().max(1000).optional().nullable() }), req.body);
    const existing = await loadRequest(req, req.params.id);
    if (!['open', 'in_progress'].includes(existing.status)) throw conflict(`Request is already ${existing.status}`);
    const reasonText = [REJECT_REASONS_LABEL[b.reason] ?? b.reason, b.notes].filter(Boolean).join(': ');
    await query(
        `UPDATE record_requests SET status = 'rejected', rejection_reason = $1, updated_at = now() WHERE id = $2 AND tenant_id = $3`,
        [reasonText, req.params.id, req.user.tenantId],
    );
    if (existing.requested_by) {
        await notify({ query }, {
            tenantId: req.user.tenantId,
            userIds: [existing.requested_by],
            type: 'records', action: 'request_rejected',
            message: 'Your records request was rejected',
            metadata: { recordRequestId: existing.id, patientId: existing.patient_id, reason: b.reason, link: `/app/facesheet/${existing.patient_id}/documents` },
            createdBy: req.user.id,
        });
    }
    ok(res, out(await loadRequest(req, req.params.id)));
}));
