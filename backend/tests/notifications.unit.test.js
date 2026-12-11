// lib/notifications.js — the only way to write a `notifications` row (RBAC Phase C5). Pure unit
// test against a mock `db.query`, no real database.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { notify } from '../src/lib/notifications.js';

function mockDb() {
    const calls = [];
    return {
        calls,
        query: async (sql, params) => {
            calls.push({ sql, params });
            return { rows: [], rowCount: 0 };
        },
    };
}

test('notify: targeted userIds dedupes recipients and issues a single batched insert', async () => {
    const db = mockDb();
    await notify(db, { tenantId: 't1', userIds: ['u1', 'u2', 'u1', 'u2', 'u1'], type: 'lab', action: 'result_final', message: 'Test result is final' });
    assert.equal(db.calls.length, 1, 'one INSERT...SELECT unnest(), not one round trip per recipient');
    assert.deepEqual(db.calls[0].params[1], ['u1', 'u2'], 'only the two unique ids are passed');
});

test('notify: strips a patient name and MRN out of the message when passed', async () => {
    const db = mockDb();
    await notify(db, {
        tenantId: 't1', userIds: ['u1'], type: 'lab', action: 'critical_result',
        message: 'CRITICAL K: for Jane Doe (MRN-00042) — acknowledgement required',
        patientName: 'Jane Doe', mrn: 'MRN-00042',
    });
    const stored = db.calls[0].params[4];
    assert.ok(!stored.includes('Jane Doe'), stored);
    assert.ok(!stored.includes('MRN-00042'), stored);
});

test('notify: role broadcast filters by role, not userIds', async () => {
    const db = mockDb();
    await notify(db, { tenantId: 't1', roles: ['physician', 'nurse'], type: 'radiology', action: 'critical_result', message: 'x' });
    assert.equal(db.calls.length, 1);
    assert.match(db.calls[0].sql, /role = ANY/);
    assert.deepEqual(db.calls[0].params[db.calls[0].params.length - 1], ['physician', 'nurse']);
});

test('notify: broadcastAll excludes the given user and has no role filter', async () => {
    const db = mockDb();
    await notify(db, { tenantId: 't1', broadcastAll: true, excludeUserId: 'actor1', type: 'adt', action: 'admitted', message: 'A patient was admitted' });
    assert.equal(db.calls.length, 1);
    assert.doesNotMatch(db.calls[0].sql, /role = ANY/);
    assert.match(db.calls[0].sql, /id <> \$7/);
    assert.equal(db.calls[0].params[db.calls[0].params.length - 1], 'actor1');
});

test('notify: createdBy is optional (background jobs have no req.user)', async () => {
    const db = mockDb();
    await notify(db, { tenantId: 't1', userIds: ['u1'], type: 'lab', action: 'critical_result_escalated', message: 'x' });
    assert.equal(db.calls[0].params[db.calls[0].params.length - 1], null);
});

test('notify: requires tenantId, type, action and message', async () => {
    const db = mockDb();
    await assert.rejects(() => notify(db, { userIds: ['u1'], type: 'lab', action: 'x', message: 'x' }));
    await assert.rejects(() => notify(db, { tenantId: 't1', userIds: ['u1'], action: 'x', message: 'x' }));
    await assert.rejects(() => notify(db, { tenantId: 't1', userIds: ['u1'], type: 'lab', message: 'x' }));
    await assert.rejects(() => notify(db, { tenantId: 't1', userIds: ['u1'], type: 'lab', action: 'x' }));
});
