import { boss, QUEUES } from '../db/queue.js';
import { query } from '../db/pool.js';
import { config } from '../config.js';
import { resolveChargeNurse } from '../lib/criticalNotify.js';
import { notify } from '../lib/notifications.js';

/**
 * SAF-06: a critical lab result that nobody has acknowledged escalates in two steps, each exactly
 * once (RBAC Phase D3, plan §2):
 *
 *   1. T + `config.criticalResultEscalationMinutes` (30): the ward's charge nurse for the current
 *      shift (`resolveChargeNurse`), else a re-broadcast to physician/nurse/charge_nurse. Marked by
 *      `lab_results.escalated_at`.
 *   2. T + `config.criticalResultEscalationAttendingMinutes` (60): the encounter's attending
 *      physician, else the ordering physician, else every physician. Marked by
 *      `lab_results.escalated_attending_at`.
 *
 * Each step's marker is what makes a re-run idempotent — the sweep selects only rows whose marker is
 * still null, so a 5-minute cadence never double-notifies, and a result acknowledged before step 2
 * is due is simply never selected for it. Imaging criticals are flagged and communicated in one
 * physician act (routes/clinicalOps.js) — there is no unacknowledged state to escalate — so this
 * job is lab-only. Returns the number of escalation notifications sent (both steps).
 */
export async function sweepUnacknowledgedCriticals() {
    return (await escalateToChargeNurse()) + (await escalateToAttending());
}

async function escalateToChargeNurse() {
    const minutes = config.criticalResultEscalationMinutes;
    const due = await query(
        `SELECT lr.*, lo.encounter_id FROM lab_results lr JOIN lab_orders lo ON lo.id = lr.lab_order_id
         WHERE lr.is_critical AND lr.acknowledged_at IS NULL AND lr.escalated_at IS NULL
           AND lr.resulted_at < now() - ($1 || ' minutes')::interval`,
        [minutes],
    );
    let escalated = 0;
    for (const r of due.rows) {
        // Claim first (atomic, re-checking the acknowledgement): a second process sweeping at the
        // same time, or an acknowledgement that landed since the SELECT, must not produce a notification.
        const claimed = await query(`UPDATE lab_results SET escalated_at = now() WHERE id = $1 AND acknowledged_at IS NULL AND escalated_at IS NULL RETURNING id`, [r.id]);
        if (!claimed.rowCount) continue;
        const chargeNurseId = await resolveChargeNurse({ tenantId: r.tenant_id, patientId: r.patient_id });
        // Phase C5: no patient identity in the message — was `for <name> (<mrn>)`.
        const msg = `ESCALATED — unacknowledged ${minutes}+ min: CRITICAL ${r.test_name}`;
        const metadata = { labOrderId: r.lab_order_id, labResultId: r.id, patientId: r.patient_id, link: `/app/worklist/results?tab=critical`, step: 'charge_nurse' };
        // No `req.user` in a background job — `createdBy` stays null (notify() defaults it).
        await notify({ query }, {
            tenantId: r.tenant_id,
            // No charge nurse resolvable for this ward/shift — re-broadcast rather than let it go
            // completely unescalated.
            ...(chargeNurseId ? { userIds: [chargeNurseId] } : { roles: ['physician', 'nurse', 'charge_nurse'] }),
            type: 'lab', action: 'critical_result_escalated', message: msg, metadata,
        });
        escalated++;
    }
    return escalated;
}

/** The attending physician for the result's encounter (or the patient's active encounter), if active. */
async function resolveAttending({ tenantId, patientId, encounterId }) {
    const r = await query(
        `SELECT e.attending_physician_id FROM encounters e
         JOIN users u ON u.id = e.attending_physician_id AND u.tenant_id = $1 AND u.is_active
         WHERE e.tenant_id = $1 AND e.attending_physician_id IS NOT NULL
           AND (($3::text IS NOT NULL AND e.id = $3) OR (e.patient_id = $2 AND e.status <> 'discharged'))
         ORDER BY (e.id = $3) DESC, e.admitted_at DESC LIMIT 1`,
        [tenantId, patientId, encounterId ?? null],
    );
    return r.rows[0]?.attending_physician_id ?? null;
}

async function escalateToAttending() {
    const minutes = config.criticalResultEscalationAttendingMinutes;
    const due = await query(
        `SELECT lr.*, lo.encounter_id, lo.created_by AS ordered_by,
                (SELECT u.id FROM users u WHERE u.id = lo.created_by AND u.tenant_id = lr.tenant_id AND u.is_active AND u.role = 'physician') AS ordering_physician_id
         FROM lab_results lr JOIN lab_orders lo ON lo.id = lr.lab_order_id
         WHERE lr.is_critical AND lr.acknowledged_at IS NULL AND lr.escalated_attending_at IS NULL
           AND lr.resulted_at < now() - ($1 || ' minutes')::interval`,
        [minutes],
    );
    let escalated = 0;
    for (const r of due.rows) {
        const claimed = await query(`UPDATE lab_results SET escalated_attending_at = now() WHERE id = $1 AND acknowledged_at IS NULL AND escalated_attending_at IS NULL RETURNING id`, [r.id]);
        if (!claimed.rowCount) continue;
        const attendingId = await resolveAttending({ tenantId: r.tenant_id, patientId: r.patient_id, encounterId: r.encounter_id });
        const targetId = attendingId ?? r.ordering_physician_id ?? null;
        const msg = `ESCALATED to attending — unacknowledged ${minutes}+ min: CRITICAL ${r.test_name}`;
        const metadata = { labOrderId: r.lab_order_id, labResultId: r.id, patientId: r.patient_id, link: `/app/worklist/results?tab=critical`, step: 'attending' };
        await notify({ query }, {
            tenantId: r.tenant_id,
            ...(targetId ? { userIds: [targetId] } : { roles: ['physician'] }),
            type: 'lab', action: 'critical_result_escalated_attending', message: msg, metadata,
        });
        escalated++;
    }
    return escalated;
}

export async function registerCriticalResultEscalationWorker() {
    await boss.work(QUEUES.CRITICAL_RESULT_ESCALATION, async () => {
        const n = await sweepUnacknowledgedCriticals();
        if (n) console.log(`[critical-result-escalation] escalated ${n} unacknowledged critical result(s)`);
    });
    await boss.schedule(QUEUES.CRITICAL_RESULT_ESCALATION, '*/5 * * * *');
}
