-- RBAC Phase C: request -> fulfil -> review workflows (docs/healthcare-audit/rbac/06-phase-c-plan.md).
-- Lab result verification, report attachments (lab + imaging), medical-records requests, pharmacy
-- order verification/rejection. Idempotent (IF NOT EXISTS) to match 034/036's pattern.

ALTER TABLE lab_results ADD COLUMN IF NOT EXISTS verified_by TEXT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE lab_results ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ;
ALTER TABLE lab_results ADD COLUMN IF NOT EXISTS reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE lab_results ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS lab_result_attachments (
    id             TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    tenant_id      TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    lab_order_id   TEXT NOT NULL REFERENCES lab_orders(id) ON DELETE CASCADE,
    lab_result_id  TEXT REFERENCES lab_results(id) ON DELETE SET NULL,
    document_id    TEXT NOT NULL REFERENCES patient_documents(id) ON DELETE CASCADE,
    uploaded_by    TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS lab_result_attachments_order_idx ON lab_result_attachments (tenant_id, lab_order_id);

ALTER TABLE radiology_orders ADD COLUMN IF NOT EXISTS report_document_id TEXT REFERENCES patient_documents(id) ON DELETE SET NULL;
ALTER TABLE radiology_orders ADD COLUMN IF NOT EXISTS finalized_by TEXT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE radiology_orders ADD COLUMN IF NOT EXISTS finalized_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS record_requests (
    id                   TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    tenant_id            TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    patient_id           TEXT NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
    encounter_id         TEXT REFERENCES encounters(id) ON DELETE SET NULL,
    requested_by         TEXT REFERENCES users(id) ON DELETE SET NULL,
    request_type         TEXT NOT NULL CHECK (request_type IN ('outside_records', 'prior_imaging', 'scanned_consent', 'referral_letter', 'other')),
    notes                TEXT,
    status               TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'fulfilled', 'rejected')),
    assigned_to          TEXT REFERENCES users(id) ON DELETE SET NULL,
    fulfilled_document_id TEXT REFERENCES patient_documents(id) ON DELETE SET NULL,
    rejection_reason     TEXT,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    fulfilled_at         TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS record_requests_tenant_status_idx ON record_requests (tenant_id, status, created_at);

ALTER TABLE orders ADD COLUMN IF NOT EXISTS verification_status TEXT NOT NULL DEFAULT 'pending' CHECK (verification_status IN ('pending', 'verified', 'rejected'));
ALTER TABLE orders ADD COLUMN IF NOT EXISTS rejection_reason TEXT;
-- Backfill: any order migration 036 already marked verified keeps a consistent verification_status.
UPDATE orders SET verification_status = 'verified' WHERE verified_at IS NOT NULL AND verification_status = 'pending';
