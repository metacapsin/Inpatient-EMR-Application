-- RBAC Phase D (plan §3 D3): two-step, idempotent critical-result escalation. Step 1 (charge nurse
-- at T+CRITICAL_RESULT_ESCALATION_MINUTES) keeps its existing marker, `lab_results.escalated_at`
-- (migration 026) — the column is read by routes/labs.js and the frontend as `escalatedAt`, so it is
-- NOT renamed; it now means "escalated to the charge nurse at". Step 2 (the attending physician at
-- T+CRITICAL_RESULT_ESCALATION_ATTENDING_MINUTES) gets its own marker so the sweep never repeats a
-- step. Imaging criticals (radiology_orders.critical_value) are flagged and communicated in one act
-- by the physician — there is no unacknowledged state to escalate — so this is lab-only.

ALTER TABLE lab_results ADD COLUMN IF NOT EXISTS escalated_attending_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS lab_results_escalation_attending_idx ON lab_results (tenant_id, resulted_at)
    WHERE is_critical AND acknowledged_at IS NULL AND escalated_attending_at IS NULL;
