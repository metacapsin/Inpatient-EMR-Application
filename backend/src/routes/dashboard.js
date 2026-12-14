import { Router } from 'express';
import { nursingScope, scopeWhere } from '../lib/worklists/nursingScope.js';
import { query } from '../db/pool.js';
import { requirePermission } from '../middleware/auth.js';
import { h, notFound, ok } from '../lib/http.js';

export const dashboardRouter = Router();

const iso = (d) => (d instanceof Date ? d.toISOString() : d ?? null);

// Inpatient dashboard: KPIs, bed board and alerts derived from live beds/encounters.
// RBAC Phase A: the operations board carries patient names per bed — an ADT view (matrix §5).
dashboardRouter.get('/dashboard/ipd', requirePermission('adt.view'), h(async (req, res) => {
    const t = req.user.tenantId;
    const board = await query(
        `SELECT b.id AS bed_id, b.label, b.status AS bed_status, r.room_number, w.name AS ward_name,
                e.id AS encounter_id, e.patient_id, e.admitted_at, e.attending_physician_id,
                p.first_name || ' ' || p.last_name AS patient_name,
                u.first_name || ' ' || u.last_name AS doctor_name
         FROM beds b
         JOIN rooms r ON r.id = b.room_id
         JOIN wards w ON w.id = r.ward_id
         LEFT JOIN encounters e ON e.bed_id = b.id AND e.status <> 'discharged'
         LEFT JOIN patients p ON p.id = e.patient_id
         LEFT JOIN users u ON u.id = e.attending_physician_id AND u.tenant_id = b.tenant_id
         WHERE b.tenant_id = $1
         ORDER BY w.name, r.room_number, b.label`,
        [t],
    );
    const discharged = await query(
        `SELECT count(*)::int AS n FROM encounters WHERE tenant_id = $1 AND status = 'discharged' AND discharged_at >= date_trunc('day', now())`,
        [t],
    );
    const admitted = await query(`SELECT count(*)::int AS n FROM encounters WHERE tenant_id = $1 AND status <> 'discharged'`, [t]);
    const transfers = await query(
        `SELECT p.first_name || ' ' || p.last_name AS patient_name, w.name AS ward_name, tr.priority
         FROM transfer_requests tr JOIN patients p ON p.id = tr.patient_id LEFT JOIN wards w ON w.id = tr.requested_ward_id
         WHERE tr.tenant_id = $1 AND tr.status = 'open'
         ORDER BY CASE tr.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, tr.requested_at LIMIT 20`,
        [t],
    );

    // Phase D hardening: a nurse's dashboard strip follows her worklist scope (assigned beds → charge
    // ward → department wards → all); every other role sees the tenant's criticals.
    const critParams = [t];
    const critScope = req.user.role === 'nurse' || req.user.role === 'charge_nurse' ? scopeWhere(await nursingScope(req, undefined), critParams) : '';
    const criticals = await query(
        `SELECT lr.id, lr.test_name, lr.value_num, lr.value_text, lr.unit, lr.resulted_at, p.first_name || ' ' || p.last_name AS patient_name, p.mrn, lr.patient_id, lr.lab_order_id
         FROM lab_results lr JOIN patients p ON p.id = lr.patient_id
         LEFT JOIN encounters e ON e.patient_id = lr.patient_id AND e.status <> 'discharged'
         LEFT JOIN beds b ON b.id = e.bed_id LEFT JOIN rooms rm ON rm.id = b.room_id LEFT JOIN wards w ON w.id = rm.ward_id
         WHERE lr.tenant_id = $1 AND lr.is_critical AND lr.acknowledged_at IS NULL${critScope} ORDER BY lr.resulted_at DESC LIMIT 20`,
        critParams,
    );
    const rows = board.rows.map((x) => ({
        rowId: x.bed_id,
        ward: x.ward_name,
        room: x.room_number,
        bed: x.label,
        patientName: x.encounter_id ? x.patient_name : null,
        status: x.encounter_id ? 'Occupied' : x.bed_status === 'dirty' ? 'Cleaning' : x.bed_status === 'available' ? 'Available' : x.bed_status,
        doctor: x.doctor_name ?? '',
        admitDate: iso(x.admitted_at),
        encounterId: x.encounter_id,
        patientId: x.patient_id,
    }));
    ok(res, {
        kpis: {
            totalAdmittedPatients: admitted.rows[0].n,
            occupiedBeds: rows.filter((r) => r.status === 'Occupied').length,
            availableBeds: rows.filter((r) => r.status === 'Available').length,
            dischargedToday: discharged.rows[0].n,
            unacknowledgedCriticalResults: criticals.rowCount,
        },
        criticalResults: criticals.rows.map((c) => ({
            id: c.id, labOrderId: c.lab_order_id, patientId: c.patient_id, patientName: c.patient_name, mrn: c.mrn, testName: c.test_name,
            value: c.value_num !== null ? `${Number(c.value_num)} ${c.unit ?? ''}`.trim() : c.value_text ?? '', resultedAt: iso(c.resulted_at),
        })),
        bedBoard: rows,
        alerts: {
            criticalPatients: criticals.rows.map((c) => `${c.patient_name} · ${c.test_name} ${c.value_num !== null ? `${Number(c.value_num)} ${c.unit ?? ''}`.trim() : c.value_text ?? ''} (unacknowledged)`),
            bedsPendingCleaning: rows.filter((r) => r.status === 'Cleaning').map((r) => `${r.ward} · ${r.room} · ${r.bed}`),
            transferRequests: transfers.rows.map((x) => `${x.patient_name} → ${x.ward_name ?? 'any ward'} (${x.priority})`),
        },
    });
}));

// ------------------------------------------------------------ notifications (per user)
const notifOut = (n) => ({
    _id: n.id,
    id: n.id,
    userId: n.user_id,
    tenantId: n.tenant_id,
    type: n.type,
    action: n.action,
    message: n.message,
    metadata: n.metadata,
    isRead: n.is_read,
    status: n.is_active,
    createdBy: n.created_by ?? '',
    createdAt: iso(n.created_at),
    modifiedAt: iso(n.modified_at),
});

// Phase C5: ?unread=1 for the bell dropdown (newest 10, unread only); omitted keeps the full list.
dashboardRouter.get('/notifications', h(async (req, res) => {
    const unreadOnly = req.query.unread === '1' || req.query.unread === 'true';
    const r = await query(
        `SELECT * FROM notifications WHERE user_id = $1 AND tenant_id = $2 AND is_active${unreadOnly ? ' AND NOT is_read' : ''} ORDER BY created_at DESC LIMIT 100`,
        [req.user.id, req.user.tenantId],
    );
    ok(res, r.rows.map(notifOut));
}));

dashboardRouter.put('/notifications/:id/read', h(async (req, res) => {
    const r = await query(
        `UPDATE notifications SET is_read = true, modified_at = now() WHERE id = $1 AND user_id = $2 AND tenant_id = $3 RETURNING *`,
        [req.params.id, req.user.id, req.user.tenantId],
    );
    if (!r.rowCount) throw notFound('Notification not found');
    ok(res, notifOut(r.rows[0]));
}));

dashboardRouter.delete('/notifications/:id', h(async (req, res) => {
    const r = await query(
        `UPDATE notifications SET is_active = false, modified_at = now() WHERE id = $1 AND user_id = $2 AND tenant_id = $3`,
        [req.params.id, req.user.id, req.user.tenantId],
    );
    if (!r.rowCount) throw notFound('Notification not found');
    res.json({ status: 'success' });
}));
