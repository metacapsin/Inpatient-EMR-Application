-- RBAC Phase 2 / Phase A (docs/healthcare-audit/rbac/02-role-based-ui-plan.md §10.2 A1).
--
-- 1. Widen users.role from the original 6 roles to the 13 department roles. The six existing values
--    are kept verbatim so no data migration is needed; `staff` remains the stored value for the
--    registration / front-desk role (labelled "Registration clerk" in the UI).
-- 2. Add a `departments` table and a nullable `users.department_id`. Nothing gates on department
--    yet (unit scoping is Phase D); the column exists so user management can start recording it.

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN (
    'admin',
    'physician',
    'nurse',
    'charge_nurse',
    'pharmacist',
    'lab_tech',
    'radiology_tech',
    'him',
    'staff',
    'bed_manager',
    'billing',
    'evs',
    'quality'
));

CREATE TABLE IF NOT EXISTS departments (
    id          TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    tenant_id   TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    type        TEXT NOT NULL CHECK (type IN (
                    'medical_staff',
                    'nursing',
                    'pharmacy',
                    'laboratory',
                    'radiology',
                    'medical_records',
                    'patient_access',
                    'bed_management',
                    'revenue_cycle',
                    'environmental_services',
                    'quality',
                    'administration',
                    'allied_health',
                    'other'
                )),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, name)
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS department_id TEXT NULL REFERENCES departments(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_users_department ON users(department_id);
