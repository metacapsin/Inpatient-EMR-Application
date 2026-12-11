/**
 * The only way to write a `notifications` row (Phase C plan §2). Two modes: a specific list of
 * recipients (`userIds`), or a role-based broadcast (`roles`) for when specific recipients can't be
 * resolved (unstaffed ward, no attending on file, etc.) — never both in the same call.
 *
 * `db` is a pool/transaction client (same shape as `db/pool.js`'s `query`/`withTx` client) so a
 * caller already inside a transaction can notify as part of it.
 *
 * Patient identity never belongs in `message` — put the patient/order/document id in `metadata`
 * (with a `link` the bell can navigate to) and let the UI resolve a display name for the signed-in
 * viewer, the same discipline `lib/criticalNotify.js`'s callers already followed. As a defense-in-
 * depth backstop (not a substitute for callers following that rule), pass the patient's name and/or
 * MRN as `patientName`/`mrn` and this strips them out of `message` if a caller forgot.
 */
export async function notify(db, { tenantId, userIds, roles, broadcastAll = false, excludeUserId = null, type, action, message, metadata = {}, createdBy = null, patientName = null, mrn = null }) {
    if (!tenantId || !type || !action || !message) throw new Error('notify() requires tenantId, type, action and message');
    let safeMessage = message;
    for (const identifier of [patientName, mrn]) {
        if (identifier && identifier.trim()) {
            safeMessage = safeMessage.split(identifier).join('the patient');
        }
    }
    message = safeMessage;
    const meta = JSON.stringify(metadata ?? {});
    const ids = [...new Set((userIds ?? []).filter(Boolean))];
    if (ids.length) {
        for (const userId of ids) {
            await db.query(
                `INSERT INTO notifications (tenant_id, user_id, type, action, message, metadata, created_by)
                 SELECT $1, $2, $3, $4, $5, $6::jsonb, $7
                 WHERE EXISTS (SELECT 1 FROM users WHERE id = $2 AND tenant_id = $1 AND is_active)`,
                [tenantId, userId, type, action, message, meta, createdBy],
            );
        }
        return;
    }
    if (roles?.length) {
        await db.query(
            `INSERT INTO notifications (tenant_id, user_id, type, action, message, metadata, created_by)
             SELECT $1, id, $2, $3, $4, $5::jsonb, $6 FROM users WHERE tenant_id = $1 AND is_active AND role = ANY($7::text[])`,
            [tenantId, type, action, message, meta, createdBy, roles],
        );
        return;
    }
    // `broadcastAll`: every other active user in the tenant, no role filter (e.g. ADT bed-flow
    // events) — `excludeUserId` keeps the actor from notifying themselves.
    if (broadcastAll) {
        const params = [tenantId, type, action, message, meta, createdBy];
        let where = 'tenant_id = $1 AND is_active';
        if (excludeUserId) { params.push(excludeUserId); where += ` AND id <> $${params.length}`; }
        await db.query(
            `INSERT INTO notifications (tenant_id, user_id, type, action, message, metadata, created_by)
             SELECT $1, id, $2, $3, $4, $5::jsonb, $6 FROM users WHERE ${where}`,
            params,
        );
    }
}
