import { query } from '../../db/pool.js';
import { ApiError } from '../http.js';
import { userHas } from '../permissions.js';
import { assignmentDateOffset, currentShift } from '../criticalNotify.js';

/**
 * Nursing scope chain (RBAC Phase B, extended in Phase D2, hardened after): the one place that
 * decides which patients a nurse or charge nurse sees. Shared by the nursing worklist, the results
 * inbox, the critical-results worklist and the dashboard so every nurse-facing list agrees.
 *
 *   assigned  — beds assigned to me on today's staffing assignment (current shift first)
 *   charge    — the ward(s) I am charge nurse of today (no bed list of my own)
 *   unit      — the `?unit=` the caller asked for
 *   department — the wards my department covers (`departments.ward_ids`, stale ids ignored)
 *   all       — every active encounter
 *
 * A nurse whose department covers wards may only ask for a unit inside them; a caller holding
 * `beds.manage` (charge nurse, bed manager) may look across wards (plan §7 decision 2, read-only).
 * Physicians never pass through here (attending relationship instead); lab, imaging, pharmacy, HIM
 * and billing are facility-wide. "Today" is `CURRENT_DATE - assignmentDateOffset()` so the night
 * shift still resolves after midnight.
 */
export async function nursingScope(req, unitId) {
    const t = req.user.tenantId;
    const shift = currentShift();
    const dayOffset = assignmentDateOffset();
    const base = { shift, bedIds: null, wardIds: null, department: null, allowedWardIds: null };
    const dept = (
        await query(
            `SELECT d.id, d.name,
                    (SELECT coalesce(jsonb_agg(w.id ORDER BY w.name), '[]'::jsonb) FROM wards w
                      WHERE w.tenant_id = u.tenant_id AND w.id IN (SELECT jsonb_array_elements_text(d.ward_ids))) AS ward_ids
             FROM users u JOIN departments d ON d.id = u.department_id
             WHERE u.id = $1 AND u.tenant_id = $2`,
            [req.user.id, t],
        )
    ).rows[0];
    // Only wards that still exist count — a deleted ward must not leave the department's nurses
    // scoped to nothing.
    const deptWards = dept && Array.isArray(dept.ward_ids) ? dept.ward_ids : [];
    const crossWard = userHas(req.user, 'beds.manage');
    if (dept) base.department = { id: dept.id, name: dept.name, wardIds: deptWards };
    if (deptWards.length && !crossWard) base.allowedWardIds = deptWards;

    const mine = await query(
        `SELECT DISTINCT jsonb_array_elements_text(na.assigned_bed_ids) AS bed_id, a.shift
         FROM staffing_nurse_assignments na JOIN staffing_assignments a ON a.id = na.assignment_id
         WHERE a.tenant_id = $1 AND a.assignment_date = CURRENT_DATE - $3::int AND na.nurse_id = $2`,
        [t, req.user.id, dayOffset],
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
    // Charge nurse of a ward today (listed as charge_nurse_id, not with beds of her own): that ward.
    const charging = await query(
        `SELECT a.ward_id, a.shift FROM staffing_assignments a
         WHERE a.tenant_id = $1 AND a.assignment_date = CURRENT_DATE - $3::int AND a.charge_nurse_id = $2`,
        [t, req.user.id, dayOffset],
    );
    if (charging.rowCount) {
        const onShift = charging.rows.filter((r) => r.shift === shift);
        const picked = onShift.length ? onShift : charging.rows;
        return { ...base, scope: 'charge', wardIds: [...new Set(picked.map((r) => r.ward_id))] };
    }
    if (deptWards.length) return { ...base, scope: 'department', wardIds: deptWards };
    return { ...base, scope: 'all' };
}

/** `AND ...` fragment for the scope, pushing params; column names default to the worklist joins. */
export function scopeWhere(scope, params, { bedCol = 'e.bed_id', wardCol = 'w.id' } = {}) {
    if (!scope) return '';
    if (scope.bedIds) { params.push(scope.bedIds); return ` AND ${bedCol} = ANY($${params.length}::text[])`; }
    if (scope.wardIds) { params.push(scope.wardIds); return ` AND ${wardCol} = ANY($${params.length}::text[])`; }
    return '';
}
