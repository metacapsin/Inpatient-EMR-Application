-- Indexes for the Phase B worklist scans (review finding, 2026-12-08). Each portal runs its tile
-- counts and row query four to five times per page load, all filtered by tenant + status, which the
-- patient-keyed indexes from migrations 003 / 017 did not cover.
CREATE INDEX IF NOT EXISTS lab_orders_tenant_status_idx ON lab_orders (tenant_id, order_status, created_at);
CREATE INDEX IF NOT EXISTS lab_orders_tenant_resulted_idx ON lab_orders (tenant_id, resulted_at) WHERE order_status = 'Resulted';
CREATE INDEX IF NOT EXISTS lab_results_tenant_critical_open_idx ON lab_results (tenant_id, resulted_at) WHERE is_critical AND acknowledged_at IS NULL;
CREATE INDEX IF NOT EXISTS radiology_orders_tenant_status_idx ON radiology_orders (tenant_id, status, ordered_at);
CREATE INDEX IF NOT EXISTS patient_documents_tenant_created_idx ON patient_documents (tenant_id, created_at) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS clinical_notes_tenant_draft_idx ON clinical_notes (tenant_id, created_at) WHERE status = 'draft';
CREATE INDEX IF NOT EXISTS encounters_tenant_admitted_idx ON encounters (tenant_id, admitted_at);
CREATE INDEX IF NOT EXISTS appointments_tenant_day_idx ON appointments (tenant_id, start_date, start_time);
CREATE INDEX IF NOT EXISTS cds_alerts_tenant_overridden_idx ON cds_alerts (tenant_id, created_at) WHERE outcome = 'overridden';
CREATE INDEX IF NOT EXISTS staffing_assignments_tenant_day_idx ON staffing_assignments (tenant_id, assignment_date, shift);
CREATE INDEX IF NOT EXISTS eligibility_checks_patient_checked_idx ON eligibility_checks (patient_id, checked_at);
