import { query } from '../db/pool.js';
import { config } from '../config.js';

/**
 * SAF-06: who a critical finding actually needs to reach — the clinician who ordered it, the
 * encounter's attending physician, and whichever nurse has the patient's current bed on today's
 * shift assignment — instead of broadcasting to every physician and nurse in the tenant.
 *
 * Shift boundaries (24h): day 07:00–15:00, evening 15:00–23:00, night 23:00–07:00. Adjust here if
 * the hospital's actual shift times differ.
 */
export function facilityHour(now = new Date()) {
    const parts = new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: config.facilityTimezone }).formatToParts(now);
    return Number(parts.find((p) => p.type === 'hour')?.value ?? now.getHours());
}

/** Shift token for `now` in the facility's timezone (config.facilityTimezone), not the host clock. */
export function currentShift(now = new Date()) {
    const h = facilityHour(now);
    if (h >= 7 && h < 15) return 'day';
    if (h >= 15 && h < 23) return 'evening';
    return 'night';
}

/**
 * The night shift (23:00–07:00) is dated on the day it STARTS, so between midnight and 07:00 the
 * current assignment row carries yesterday's `assignment_date`. Every lookup of "today's staffing
 * assignment" must use `CURRENT_DATE - assignmentDateOffset()` (Phase D hardening; the Phase B/SAF-06
 * lookups used CURRENT_DATE and lost the on-duty nurse after midnight).
 */
export function assignmentDateOffset(now = new Date()) {
    return currentShift(now) === 'night' && facilityHour(now) < 7 ? 1 : 0;
}

/** @param {string} tenantId @param {string} patientId */
async function currentBedAndWard(tenantId, patientId) {
    const bed = (
        await query(
            `SELECT b.id AS bed_id, b.room_id FROM encounters e JOIN beds b ON b.id = e.bed_id
             WHERE e.tenant_id = $1 AND e.patient_id = $2 AND e.status <> 'discharged'
             ORDER BY e.admitted_at DESC LIMIT 1`,
            [tenantId, patientId],
        )
    ).rows[0];
    if (!bed) return null;
    const ward = (await query('SELECT ward_id FROM rooms WHERE id = $1', [bed.room_id])).rows[0];
    return ward ? { bedId: bed.bed_id, wardId: ward.ward_id } : null;
}

/** @param {string} tenantId @param {string} userId */
async function isActiveUser(tenantId, userId) {
    const r = await query('SELECT 1 FROM users WHERE id = $1 AND tenant_id = $2 AND is_active', [userId, tenantId]);
    return Boolean(r.rowCount);
}

/**
 * @param {{ tenantId: string, patientId: string, orderingUserId?: string | null, attendingUserId?: string | null }} args
 * @returns {Promise<string[] | null>} user ids to notify, or null if none could be resolved —
 *   callers should fall back to a broadcast in that case rather than notifying no one.
 */
export async function resolveCriticalNotifyTargets({ tenantId, patientId, orderingUserId, attendingUserId }) {
    const targets = new Set();
    for (const id of [orderingUserId, attendingUserId]) {
        if (id && (await isActiveUser(tenantId, id))) targets.add(id);
    }
    const location = await currentBedAndWard(tenantId, patientId);
    if (location) {
        const shift = currentShift();
        const assignment = (
            await query(
                `SELECT id FROM staffing_assignments WHERE tenant_id = $1 AND ward_id = $2 AND assignment_date = CURRENT_DATE - $4::int AND shift = $3`,
                [tenantId, location.wardId, shift, assignmentDateOffset()],
            )
        ).rows[0];
        if (assignment) {
            // The staffing assignment can outlive the nurse's account (role change, termination) —
            // without this join a critical alert would resolve to a deactivated user and notify()
            // would then silently insert nothing, with no role-based fallback (targets is non-empty).
            const nurses = await query(
                `SELECT sna.nurse_id FROM staffing_nurse_assignments sna
                 JOIN users u ON u.id = sna.nurse_id AND u.tenant_id = $3 AND u.is_active
                 WHERE sna.assignment_id = $1 AND sna.assigned_bed_ids ? $2`,
                [assignment.id, location.bedId, tenantId],
            );
            for (const n of nurses.rows) targets.add(n.nurse_id);
        }
    }
    return targets.size ? [...targets] : null;
}

/**
 * Escalation target (SAF-06): the charge nurse for the patient's current ward/shift. Null if it
 * can't be resolved (no active encounter/bed, or no staffing assignment entered for today's shift).
 * @param {{ tenantId: string, patientId: string }} args
 * @returns {Promise<string | null>}
 */
export async function resolveChargeNurse({ tenantId, patientId }) {
    const location = await currentBedAndWard(tenantId, patientId);
    if (!location) return null;
    // Same is_active gap as resolveCriticalNotifyTargets above — a deactivated charge nurse still on
    // today's staffing assignment must not be returned as the escalation target.
    const r = await query(
        `SELECT sa.charge_nurse_id FROM staffing_assignments sa
         JOIN users u ON u.id = sa.charge_nurse_id AND u.tenant_id = $1 AND u.is_active
         WHERE sa.tenant_id = $1 AND sa.ward_id = $2 AND sa.assignment_date = CURRENT_DATE - $4::int AND sa.shift = $3`,
        [tenantId, location.wardId, currentShift(), assignmentDateOffset()],
    );
    return r.rows[0]?.charge_nurse_id ?? null;
}
