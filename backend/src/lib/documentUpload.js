import { badRequest, notFound } from './http.js';
import { ALLOWED_DOCUMENT_MIME_TYPES, matchesMagicBytes } from './documentSecurity.js';

/**
 * Shared upload validation for every `patient_documents` writer (records.js's own upload endpoint,
 * and Phase C's lab/imaging report attachments and medical-records request fulfilment). File bytes
 * arrive base64-encoded, either raw or as a `data:<mime>;base64,<data>` URL.
 *
 * SEC-18: a data: URL's own mime prefix is what actually ends up stored — resolved first, then
 * validated (not the caller's separate `mimeType` field), so the allowlist and magic-bytes checks
 * below can't be bypassed by declaring one type while uploading another's bytes.
 *
 * Returns `{ content: Buffer|null, mime: string }`; `content` is null when `contentBase64` was
 * omitted (callers that require a file must check for that themselves).
 */
export function resolveDocumentContent({ contentBase64, mimeType }) {
    let mime = mimeType;
    if (!contentBase64) return { content: null, mime };
    const m = /^data:([\w.+-]+\/[\w.+-]+);base64,(.*)$/s.exec(contentBase64);
    const raw = m ? m[2] : contentBase64;
    if (m) mime = m[1];
    if (!/^[A-Za-z0-9+/=\s]+$/.test(raw)) throw badRequest('contentBase64 is not valid base64');
    const content = Buffer.from(raw, 'base64');
    if (!ALLOWED_DOCUMENT_MIME_TYPES.has(mime)) {
        throw badRequest(`Unsupported document type '${mime}'. Allowed: ${[...ALLOWED_DOCUMENT_MIME_TYPES].join(', ')}`);
    }
    if (!matchesMagicBytes(mime, content)) {
        throw badRequest(`File content doesn't look like a valid ${mime} file`);
    }
    return { content, mime };
}

/**
 * Validates and inserts a `patient_documents` row. `db` is a pool/transaction client (pool.query or
 * a withTx client) so callers that need the document and a linked row (lab/imaging attachments,
 * fulfilled record requests) can do both in one transaction.
 */
export async function insertPatientDocument(db, { tenantId, patientId, name, documentType, notes, mimeType, contentBase64, documentDate, createdBy }) {
    const { content, mime } = resolveDocumentContent({ contentBase64, mimeType });
    const r = await db.query(
        `INSERT INTO patient_documents (tenant_id, patient_id, name, document_type, notes, mime_type, content, document_date, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,COALESCE($8::date, CURRENT_DATE),$9) RETURNING *`,
        [tenantId, patientId, name, documentType || null, notes || null, mime, content, documentDate ?? null, createdBy],
    );
    return r.rows[0];
}

/**
 * Streams a `{name, mime_type, content}` document row as a download — the header set, filename
 * sanitize and 404 handling shared by every attachment-download route (the generic one in
 * records.js, and the lab/imaging ones gated by `*.result.view` instead of `documents.view` since
 * lab_tech/radiology_tech don't hold the general document permission). `rowsResult` is a pg query
 * result; throws `notFound(notFoundMessage)` when it has no rows.
 */
export function sendPatientDocument(res, rowsResult, notFoundMessage = 'Document not found') {
    if (!rowsResult.rowCount) throw notFound(notFoundMessage);
    const d = rowsResult.rows[0];
    if (!d.content) throw notFound('This document has no stored file');
    res.set({
        'Content-Type': d.mime_type,
        'Content-Disposition': `attachment; filename="${d.name.replace(/[^\w.\- ]/g, '_')}"`,
        'X-Content-Type-Options': 'nosniff',
    });
    res.send(d.content);
}
