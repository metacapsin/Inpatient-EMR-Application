-- RBAC Phase D (docs/healthcare-audit/rbac/08-phase-d-and-cleanup-plan.md §3 D1): per-tenant
-- permission overrides. The registry in lib/permissions.js stays the default for every role; this
-- table is a DELTA on top of it — one row per (tenant, role, permission) that either grants a key
-- the role does not hold by default or revokes one it does. Keys in ADMIN_EXCLUDED_CLINICAL_KEYS
-- can never be granted to `admin` (SEC-17) — enforced in lib/permissions.js isOverridable(), not
-- here, so the rule lives next to the list it protects. Idempotent, matching 034/036/039.

CREATE TABLE IF NOT EXISTS role_permission_overrides (
    id          TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
    tenant_id   TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    role        TEXT NOT NULL CHECK (role IN (
                    'admin', 'physician', 'nurse', 'charge_nurse', 'pharmacist', 'lab_tech', 'radiology_tech',
                    'him', 'staff', 'bed_manager', 'billing', 'evs', 'quality'
                )),
    permission  TEXT NOT NULL,
    effect      TEXT NOT NULL CHECK (effect IN ('grant', 'revoke')),
    reason      TEXT,
    created_by  TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (tenant_id, role, permission)
);
CREATE INDEX IF NOT EXISTS role_permission_overrides_tenant_idx ON role_permission_overrides (tenant_id, role);
