/**
 * Shared helpers for the department worklists (RBAC Phase B, routes/worklists.js).
 *
 * Every portal endpoint returns `{ tiles: [{ key, label, value, tone? }], rows: [...] }`. Rows are
 * tenant-scoped, read-only projections over existing tables; the helpers here keep patient identity,
 * bed labels and "age of request" consistent across portals and respect `patients.view` (a role
 * without it — housekeeping — gets status-only rows, the same rule as the EVS queue and bed board).
 */
import { roleHas } from '../permissions.js';

export const iso = (d) => (d instanceof Date ? d.toISOString() : d ?? null);

/** Whole minutes since `ts` (Date or ISO string); null when unknown. */
export function ageMinutes(ts, now = Date.now()) {
    if (!ts) return null;
    const t = ts instanceof Date ? ts.getTime() : new Date(ts).getTime();
    if (Number.isNaN(t)) return null;
    return Math.max(0, Math.floor((now - t) / 60000));
}

export const tile = (key, label, value, tone) => ({ key, label, value: Number(value ?? 0), ...(tone ? { tone } : {}) });

/** "Ward · Room-Bed" from the usual joined columns; null when the patient has no bed. */
export function bedLabel(row) {
    const ward = row.ward_name ?? null;
    const room = row.room_number ?? null;
    const bed = row.bed_label ?? row.label ?? null;
    if (!room && !bed) return ward;
    const rb = [room, bed].filter(Boolean).join('-');
    return ward ? `${ward} · ${rb}` : rb;
}

/**
 * Patient identity block for a row. Roles without `patients.view` get `null` name/MRN (status-only),
 * mirroring GET /Beds/getLiveBedBoard and the EVS queue; everyone else gets name, MRN and ids.
 */
export function patientDisplay(req, row) {
    const canSee = roleHas(req.user.role, 'patients.view');
    const name = [row.first_name, row.last_name].filter(Boolean).join(' ').trim() || row.patient_name || null;
    return {
        patientId: canSee ? row.patient_id ?? null : null,
        encounterId: row.encounter_id ?? null,
        patientName: canSee ? name : null,
        mrn: canSee ? row.mrn ?? null : null,
        location: bedLabel(row),
    };
}

/**
 * SQL fragment joining a patient's *active* encounter to its bed / room / ward. `alias` is the
 * table alias that carries `patient_id`; the joined aliases are `e`, `b`, `rm`, `w`. Use with
 * `LEFT JOIN` semantics (a discharged / unadmitted patient simply has no location).
 */
export function activeLocationJoin(alias) {
    return `LEFT JOIN encounters e ON e.patient_id = ${alias}.patient_id AND e.tenant_id = ${alias}.tenant_id AND e.status <> 'discharged'
            LEFT JOIN beds b ON b.id = e.bed_id
            LEFT JOIN rooms rm ON rm.id = b.room_id
            LEFT JOIN wards w ON w.id = rm.ward_id`;
}

/** Same join keyed on an encounter id column (for tables that already carry encounter_id). */
export function encounterLocationJoin(encounterIdExpr) {
    return `LEFT JOIN encounters e ON e.id = ${encounterIdExpr}
            LEFT JOIN beds b ON b.id = e.bed_id
            LEFT JOIN rooms rm ON rm.id = b.room_id
            LEFT JOIN wards w ON w.id = rm.ward_id`;
}

export const LOCATION_COLUMNS = 'w.name AS ward_name, w.id AS ward_id, rm.room_number, b.label AS bed_label, b.id AS bed_id';

/** Priority sort expression shared by lab / imaging / CPOE rows (STAT first). */
export const PRIORITY_ORDER = (col) =>
    `CASE lower(${col}) WHEN 'stat' THEN 0 WHEN 'urgent' THEN 1 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END`;
