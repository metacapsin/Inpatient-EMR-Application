import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db/pool.js';
import { ApiError, conflict, created, forbidden, h, notFound, ok, parse } from '../lib/http.js';
import { requirePermission } from '../middleware/auth.js';
import { chartNoteTypesForRole, effectivePermissions, userHas } from '../lib/permissions.js';
import { loadOverrides } from '../lib/permissionOverrides.js';

/**
 * Facesheet chart notes — free-text types + structured CPT forms (payload in structured_payload).
 * Shape mirrors EMR-Backend PatientNote fields the EMR-ng create-notes shell uses
 * (notesType, notesText, date, time, assignedProvider, providerSigned, noteStatus, encounterId).
 * PDF / AI / email / cosign are intentionally not implemented here yet.
 *
 * RBAC (Phase A registry, lib/permissions.js):
 *   chartnotes.view  — read. Unsigned notes are visible only to roles holding notes.unsigned.view
 *                      (the same rule as clinical_notes) plus the note's author / assigned provider;
 *                      HIM and registration otherwise see signed notes only.
 *   chartnotes.write — create / update. The note TYPES a role may author are scoped per role by
 *                      `chartNoteTypesForRole`; a draft may be edited by its author, its assigned
 *                      provider or a physician.
 *   chartnotes.sign  — sign (physician any note; anyone else only a note already assigned to them,
 *                      and the assigned provider must itself be a signing role). SEC-17: admin never
 *                      holds this key. The signer identity is always req.user — never the body — and
 *                      is stored as signed_by / signed_at (migration 037) alongside the display text.
 *   chartnotes.error — mark in error / restore / soft-delete (physician, admin). Deleted notes are
 *                      gone from every endpoint; notes that ever carried a signature cannot be deleted.
 */
export const patientChartNotesRouter = Router();

export const ALLOWED_NOTE_TYPES = [
    'Office Note Free Text Progress Note',
    'Office Note Free Text HP',
    'Office Note Free Text TCM Note',
    'Office Note Free Text CCM Note',
    'Office Form',
    'Work Note',
    'Phone Note',
    'Follow-Up Progress Note (99212-99215/99308-99310/99347-99350)',
    'Neurology H&P',
    'H&P High Complexity (99205/99345)',
    'Transitional care Management (TCM) Initial Visit',
    'CCM Follow-Up Visit Staff Time',
    'CCM Initial MD Visit Office 99487',
    'G-Codes (Preventive Services)',
];
const DEFAULT_NOTE_TYPE = ALLOWED_NOTE_TYPES[0];
const readers = requirePermission('chartnotes.view');
const authors = requirePermission('chartnotes.write');
const signers = requirePermission('chartnotes.sign');
const correctors = requirePermission('chartnotes.error');

/** A role may only author / edit / sign the note types in its lane (null = every type). */
function assertNoteTypeAllowed(req, notesType) {
    const allowed = chartNoteTypesForRole(req.user.permissions);
    if (allowed === null) return;
    if (!allowed.includes(notesType)) throw forbidden(`Your role cannot author a "${notesType}" note`);
}

/**
 * Signing rules: the role must hold chartnotes.sign; a physician may sign any note; any other signer
 * must ALREADY be the note's assigned provider (as stored — never as supplied in the same request)
 * and the type must be in their lane.
 */
function assertCanSign(req, { notes_type: notesType, assigned_provider_id: assignedProviderId }) {
    if (!userHas(req.user, 'chartnotes.sign')) throw forbidden('You do not have permission to sign this note');
    if (userHas(req.user, 'notes.physician.sign')) return;
    assertNoteTypeAllowed(req, notesType);
    if (!assignedProviderId || assignedProviderId !== req.user.id) throw forbidden('Only the assigned provider can sign this note');
}

/** Draft edits: the author, the assigned provider, or a physician. */
function assertCanEdit(req, note) {
    if (userHas(req.user, 'notes.physician.write')) return;
    if (note.created_by === req.user.id || note.assigned_provider_id === req.user.id) return;
    throw forbidden('Only the note author, its assigned provider or a physician can edit this draft');
}

/** Signature block is derived from the authenticated caller and the server clock, never the request body. */
function signatureFromCaller(req) {
    const at = new Date();
    return {
        providerSigned: String(req.user.name || req.user.email || 'Provider').trim(),
        signedDate: formatSignedDate(at),
        signedTime: nowTimeLabel(at),
        signedBy: req.user.id,
        signedAt: at.toISOString(),
    };
}

const success = (res, message, data) => res.json({ status: 'success', message, data });

function noteOut(n) {
    return {
        id: n.id,
        _id: n.id,
        patientId: n.patient_id,
        encounterId: n.encounter_id,
        notesType: n.notes_type,
        notesText: n.notes_text ?? '',
        structuredPayload: n.structured_payload ?? null,
        date: n.visit_date instanceof Date
            ? n.visit_date.toISOString().slice(0, 10)
            : String(n.visit_date ?? '').slice(0, 10),
        time: n.visit_time ?? '',
        assignedProvider: n.assigned_provider_id
            ? { _id: n.assigned_provider_id, id: n.assigned_provider_id, name: n.assigned_provider_name || '' }
            : null,
        noteStatus: n.note_status,
        providerSigned: n.provider_signed || '',
        signedDate: n.signed_date || '',
        signedTime: n.signed_time || '',
        signedBy: n.signed_by ?? null,
        signedByName: n.signed_by_name ?? null,
        signedAt: n.signed_at instanceof Date ? n.signed_at.toISOString() : n.signed_at ?? null,
        inErrorReason: n.in_error_reason ?? null,
        status: n.status !== false,
        createdBy: n.created_by,
        createdByName: n.created_by_name ?? null,
        createdAt: n.created_at instanceof Date ? n.created_at.toISOString() : n.created_at,
        updatedAt: n.updated_at instanceof Date ? n.updated_at.toISOString() : n.updated_at,
        tenantId: n.tenant_id,
    };
}

const NOTE_SELECT = `
    SELECT n.*,
           cu.first_name || ' ' || cu.last_name AS created_by_name,
           su.first_name || ' ' || su.last_name AS signed_by_name
    FROM patient_chart_notes n
    LEFT JOIN users cu ON cu.id = n.created_by
    LEFT JOIN users su ON su.id = n.signed_by`;

/**
 * Visibility of unsigned content: roles without notes.unsigned.view (HIM, registration) see a note
 * only once it carries a signature, unless they authored it or it is assigned to them. Appended to
 * every read and to loadNote, so a restricted role cannot reach a draft by id either.
 */
function unsignedVisibilitySql(req, params) {
    if (userHas(req.user, 'notes.unsigned.view')) return '';
    params.push(req.user.id);
    const me = `$${params.length}`;
    return ` AND (n.provider_signed <> '' OR n.created_by = ${me} OR n.assigned_provider_id = ${me})`;
}

/** Soft-deleted notes do not exist for any endpoint. */
async function loadNote(req, id, { forWrite = false } = {}) {
    const params = [id, req.user.tenantId];
    const visibility = forWrite ? '' : unsignedVisibilitySql(req, params);
    const r = await query(`${NOTE_SELECT} WHERE n.id = $1 AND n.tenant_id = $2 AND n.status = TRUE${visibility}`, params);
    if (!r.rowCount) throw notFound('Note not found');
    return r.rows[0];
}

async function requireEncounterForPatient(req, encounterId, patientId) {
    const e = (
        await query('SELECT id, patient_id, status FROM encounters WHERE id = $1 AND tenant_id = $2', [
            encounterId,
            req.user.tenantId,
        ])
    ).rows[0];
    if (!e) throw notFound('Encounter not found');
    if (e.patient_id !== patientId) throw new ApiError(400, 'Encounter does not belong to this patient');
    return e;
}

/** The assigned provider is the person who will sign, so it must be an active user in a signing role. */
async function resolveAssignedProvider(req, assignedProviderId, assignedProviderName) {
    if (!assignedProviderId) throw new ApiError(400, 'Assigned Provider is required');
    const u = (
        await query(
            `SELECT id, first_name, last_name, role FROM users
             WHERE id = $1 AND tenant_id = $2 AND is_active`,
            [assignedProviderId, req.user.tenantId],
        )
    ).rows[0];
    if (!u) throw notFound('Assigned provider not found');
    // The assignee's effective set (registry + this tenant's Phase D overrides), not the bare registry.
    if (!effectivePermissions(u.role, await loadOverrides(req.user.tenantId)).includes('chartnotes.sign')) throw new ApiError(400, 'Assigned provider must be a clinician who can sign chart notes');
    const name =
        (assignedProviderName && String(assignedProviderName).trim()) ||
        `${u.first_name || ''} ${u.last_name || ''}`.trim() ||
        u.id;
    return { id: u.id, name };
}

function nowTimeLabel(d = new Date()) {
    return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
}

function formatSignedDate(d = new Date()) {
    return d.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
}

/**
 * Accept yyyy-MM-dd or MM/dd/yyyy (EMR-ng calendar), strictly: no free-form Date parsing, which
 * silently shifted a local evening to the next UTC day. Validates the calendar day.
 */
export function toYmd(value) {
    const s = String(value || '').trim();
    let y;
    let m;
    let d;
    let match = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (match) [, y, m, d] = match;
    else if ((match = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/))) {
        [, m, d, y] = match;
        if (y.length === 2) y = `20${y}`;
    } else throw new ApiError(400, 'Visit Date must be yyyy-MM-dd or MM/dd/yyyy');
    const yy = Number(y);
    const mm = Number(m);
    const dd = Number(d);
    const probe = new Date(Date.UTC(yy, mm - 1, dd));
    if (yy < 1900 || yy > 2200 || probe.getUTCMonth() !== mm - 1 || probe.getUTCDate() !== dd) throw new ApiError(400, 'Visit Date is not a valid calendar date');
    return `${yy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
}

const createBody = z.object({
    patientId: z.string().trim().min(1),
    encounterId: z.string().trim().min(1),
    notesType: z.enum(ALLOWED_NOTE_TYPES).default(DEFAULT_NOTE_TYPE),
    notesText: z.string().trim().min(5, 'Input should be more than 5 characters').max(100000),
    structuredPayload: z.record(z.string(), z.unknown()).optional().nullable(),
    date: z.string().trim().min(1, 'Visit Date is required'),
    time: z.string().trim().max(40).optional().nullable(),
    assignedProviderId: z.string().trim().min(1, 'Assigned Provider is required'),
    assignedProviderName: z.string().trim().max(200).optional().nullable(),
    /** Truthy = "save and sign". The signature itself is server-derived (see signatureFromCaller). */
    providerSigned: z.string().trim().max(200).optional().nullable(),
    noteStatus: z.enum(['In Draft', 'Completed']).optional(),
});

const updateBody = z.object({
    notesText: z.string().trim().min(5).max(100000).optional(),
    structuredPayload: z.record(z.string(), z.unknown()).optional().nullable(),
    date: z.string().trim().min(1).optional(),
    time: z.string().trim().max(40).optional().nullable(),
    assignedProviderId: z.string().trim().min(1).optional(),
    assignedProviderName: z.string().trim().max(200).optional().nullable(),
    encounterId: z.string().trim().min(1).optional(),
    /** Truthy = "save and sign". The signature itself is server-derived (see signatureFromCaller). */
    providerSigned: z.string().trim().max(200).optional().nullable(),
    noteStatus: z.enum(['In Draft', 'Completed']).optional(),
});

const SIGN_COLUMNS_EMPTY = { providerSigned: '', signedDate: '', signedTime: '', signedBy: null, signedAt: null };

// POST /Patient/createPatientNote
patientChartNotesRouter.post(
    '/Patient/createPatientNote',
    authors,
    h(async (req, res) => {
        const b = parse(createBody, { ...req.body, notesType: req.body?.notesType || DEFAULT_NOTE_TYPE });
        assertNoteTypeAllowed(req, b.notesType);
        await requireEncounterForPatient(req, b.encounterId, b.patientId);
        const provider = await resolveAssignedProvider(req, b.assignedProviderId, b.assignedProviderName);

        const signing = Boolean(b.providerSigned && String(b.providerSigned).trim()) || b.noteStatus === 'Completed';
        if (signing) assertCanSign(req, { notes_type: b.notesType, assigned_provider_id: provider.id });
        const sig = signing ? signatureFromCaller(req) : SIGN_COLUMNS_EMPTY;
        const noteStatus = signing ? 'Completed' : 'In Draft';

        const visitDate = toYmd(b.date);
        const payload = b.structuredPayload ?? null;
        const r = await query(
            `INSERT INTO patient_chart_notes (
                tenant_id, patient_id, encounter_id, notes_type, notes_text, visit_date, visit_time,
                assigned_provider_id, assigned_provider_name, note_status,
                provider_signed, signed_date, signed_time, signed_by, signed_at, structured_payload, created_by, updated_by
             ) VALUES ($1,$2,$3,$4,$5,$6::date,$7,$8,$9,$10,$11,$12,$13,$14,$15::timestamptz,$16::jsonb,$17,$17)
             RETURNING id`,
            [
                req.user.tenantId,
                b.patientId,
                b.encounterId,
                b.notesType,
                b.notesText,
                visitDate,
                b.time || null,
                provider.id,
                provider.name,
                noteStatus,
                sig.providerSigned,
                sig.signedDate,
                sig.signedTime,
                sig.signedBy,
                sig.signedAt,
                payload ? JSON.stringify(payload) : null,
                req.user.id,
            ],
        );
        created(res, noteOut(await loadNote(req, r.rows[0].id, { forWrite: true })), { message: 'Note created' });
    }),
);

// POST /Patient/getPatientWiseNotesList
patientChartNotesRouter.post(
    '/Patient/getPatientWiseNotesList',
    readers,
    h(async (req, res) => {
        const b = parse(
            z.object({
                patientId: z.string().trim().min(1),
                encounterId: z.string().trim().optional(),
                notesType: z.string().trim().optional(),
                noteStatus: z.string().trim().optional(),
                assignedProvider: z.string().trim().optional(),
                includeInError: z.boolean().optional().default(true),
            }),
            req.body ?? {},
        );

        const params = [req.user.tenantId, b.patientId];
        let where = 'n.tenant_id = $1 AND n.patient_id = $2 AND n.status = TRUE';

        if (b.encounterId) {
            params.push(b.encounterId);
            where += ` AND n.encounter_id = $${params.length}`;
        }
        if (b.notesType) {
            params.push(b.notesType);
            where += ` AND n.notes_type = $${params.length}`;
        }
        if (b.noteStatus) {
            params.push(b.noteStatus);
            where += ` AND n.note_status = $${params.length}`;
        }
        if (b.assignedProvider) {
            params.push(b.assignedProvider);
            where += ` AND n.assigned_provider_id = $${params.length}`;
        }
        if (!b.includeInError) {
            where += ` AND n.note_status <> 'Marked in Error'`;
        }
        where += unsignedVisibilitySql(req, params);

        const r = await query(
            `${NOTE_SELECT} WHERE ${where} ORDER BY n.visit_date DESC, n.created_at DESC`,
            params,
        );
        success(res, '', r.rows.map(noteOut));
    }),
);

// GET /Patient/getPatientNoteById/:id
patientChartNotesRouter.get(
    '/Patient/getPatientNoteById/:id',
    readers,
    h(async (req, res) => {
        success(res, '', noteOut(await loadNote(req, req.params.id)));
    }),
);

// PUT /Patient/updatePatientNote
patientChartNotesRouter.put(
    '/Patient/updatePatientNote',
    authors,
    h(async (req, res) => {
        const id = String(req.body?.id || req.body?._id || '').trim();
        if (!id) throw new ApiError(400, 'Note id is required');
        const b = parse(updateBody, req.body);
        const existing = await loadNote(req, id, { forWrite: true });
        assertNoteTypeAllowed(req, existing.notes_type);
        assertCanEdit(req, existing);

        if (existing.note_status === 'Completed' || existing.provider_signed) {
            throw conflict('Signed note cannot be modified');
        }
        if (existing.note_status === 'Marked in Error') {
            throw conflict('Marked-in-error note cannot be modified; restore it first');
        }

        const patientId = existing.patient_id;
        const encounterId = b.encounterId || existing.encounter_id;
        await requireEncounterForPatient(req, encounterId, patientId);

        const signing = Boolean(b.providerSigned && String(b.providerSigned).trim()) || b.noteStatus === 'Completed';
        // The signing check runs against the assignment AS STORED. Reassigning and signing in the same
        // request is refused, so nobody can take someone else's draft and sign it in one call.
        if (signing) {
            if (b.assignedProviderId && b.assignedProviderId !== existing.assigned_provider_id) {
                throw new ApiError(400, 'Reassign the note first, then sign it in a separate step');
            }
            assertCanSign(req, existing);
        }

        let providerId = existing.assigned_provider_id;
        let providerName = existing.assigned_provider_name;
        if (b.assignedProviderId) {
            const provider = await resolveAssignedProvider(req, b.assignedProviderId, b.assignedProviderName);
            providerId = provider.id;
            providerName = provider.name;
        }
        const sig = signing ? signatureFromCaller(req) : SIGN_COLUMNS_EMPTY;

        const nextText = b.notesText ?? existing.notes_text;
        const nextDate = b.date
            ? toYmd(b.date)
            : (existing.visit_date instanceof Date
                ? existing.visit_date.toISOString().slice(0, 10)
                : String(existing.visit_date).slice(0, 10));
        const nextTime = b.time !== undefined ? b.time : existing.visit_time;
        const nextPayload =
            b.structuredPayload !== undefined ? b.structuredPayload : existing.structured_payload;
        const noteStatus = signing ? 'Completed' : existing.note_status;

        // Optimistic guard against a concurrent sign / edit: the row must still be the unsigned draft we read.
        const upd = await query(
            `UPDATE patient_chart_notes SET
                notes_text = $1,
                visit_date = $2::date,
                visit_time = $3,
                assigned_provider_id = $4,
                assigned_provider_name = $5,
                encounter_id = $6,
                note_status = $7,
                provider_signed = $8,
                signed_date = $9,
                signed_time = $10,
                signed_by = $11,
                signed_at = $12::timestamptz,
                structured_payload = $13::jsonb,
                updated_by = $14,
                updated_at = now()
             WHERE id = $15 AND tenant_id = $16 AND status = TRUE AND note_status = 'In Draft' AND provider_signed = ''`,
            [
                nextText,
                nextDate,
                nextTime || null,
                providerId,
                providerName,
                encounterId,
                noteStatus,
                sig.providerSigned,
                sig.signedDate,
                sig.signedTime,
                sig.signedBy,
                sig.signedAt,
                nextPayload != null ? JSON.stringify(nextPayload) : null,
                req.user.id,
                id,
                req.user.tenantId,
            ],
        );
        if (!upd.rowCount) throw conflict('Note was signed or changed by someone else; reload and try again');
        ok(res, noteOut(await loadNote(req, id, { forWrite: true })), { message: signing ? 'Note signed' : 'Note updated' });
    }),
);

// PUT /Patient/markNoteInError/:noteId
patientChartNotesRouter.put(
    '/Patient/markNoteInError/:noteId',
    correctors,
    h(async (req, res) => {
        const reason = String(req.body?.reason || req.body?.inErrorReason || '').trim();
        if (!reason) throw new ApiError(400, 'Error reason is required');
        const existing = await loadNote(req, req.params.noteId, { forWrite: true });
        if (existing.note_status === 'Marked in Error') throw conflict('Note is already marked in error');
        await query(
            `UPDATE patient_chart_notes SET note_status = 'Marked in Error', in_error_reason = $1,
                    updated_by = $2, updated_at = now()
             WHERE id = $3 AND tenant_id = $4 AND status = TRUE`,
            [reason, req.user.id, req.params.noteId, req.user.tenantId],
        );
        ok(res, noteOut(await loadNote(req, req.params.noteId, { forWrite: true })), { message: 'Note marked in error' });
    }),
);

// PUT /Patient/restoreNote/:id
patientChartNotesRouter.put(
    '/Patient/restoreNote/:id',
    correctors,
    h(async (req, res) => {
        const existing = await loadNote(req, req.params.id, { forWrite: true });
        if (existing.note_status !== 'Marked in Error') throw conflict('Only marked-in-error notes can be restored');
        const nextStatus = existing.provider_signed ? 'Completed' : 'In Draft';
        await query(
            `UPDATE patient_chart_notes SET note_status = $1, in_error_reason = NULL,
                    updated_by = $2, updated_at = now()
             WHERE id = $3 AND tenant_id = $4 AND status = TRUE`,
            [nextStatus, req.user.id, req.params.id, req.user.tenantId],
        );
        ok(res, noteOut(await loadNote(req, req.params.id, { forWrite: true })), { message: 'Note restored' });
    }),
);

// DELETE /Patient/deletePatientNote/:id — soft delete of a never-signed draft only
patientChartNotesRouter.delete(
    '/Patient/deletePatientNote/:id',
    correctors,
    h(async (req, res) => {
        const existing = await loadNote(req, req.params.id, { forWrite: true });
        if (existing.note_status === 'Completed' || existing.provider_signed) {
            throw conflict('Signed notes cannot be deleted; mark in error instead');
        }
        await query(
            `UPDATE patient_chart_notes SET status = FALSE, updated_by = $1, updated_at = now()
             WHERE id = $2 AND tenant_id = $3 AND status = TRUE AND provider_signed = ''`,
            [req.user.id, req.params.id, req.user.tenantId],
        );
        success(res, 'Note deleted', { id: req.params.id });
    }),
);

// Sign endpoint (same rules as "save and sign" on create/update; signer = req.user)
patientChartNotesRouter.post(
    '/Patient/signPatientNote/:id',
    signers,
    h(async (req, res) => {
        const existing = await loadNote(req, req.params.id, { forWrite: true });
        if (existing.note_status === 'Completed' || existing.provider_signed) throw conflict('Note is already signed');
        if (existing.note_status === 'Marked in Error') throw conflict('Cannot sign a marked-in-error note');
        assertCanSign(req, existing);
        // req.body.providerSigned is deliberately ignored: the signature is the authenticated caller.
        const sig = signatureFromCaller(req);
        const upd = await query(
            `UPDATE patient_chart_notes SET
                note_status = 'Completed',
                provider_signed = $1,
                signed_date = $2,
                signed_time = $3,
                signed_by = $4,
                signed_at = $5::timestamptz,
                updated_by = $4,
                updated_at = now()
             WHERE id = $6 AND tenant_id = $7 AND status = TRUE AND note_status = 'In Draft' AND provider_signed = ''`,
            [sig.providerSigned, sig.signedDate, sig.signedTime, sig.signedBy, sig.signedAt, req.params.id, req.user.tenantId],
        );
        if (!upd.rowCount) throw conflict('Note was signed or changed by someone else; reload and try again');
        ok(res, noteOut(await loadNote(req, req.params.id, { forWrite: true })), { message: 'Note signed' });
    }),
);
