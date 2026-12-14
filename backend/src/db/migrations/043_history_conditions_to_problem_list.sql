-- Dead-code cleanup K4 (docs/healthcare-audit/rbac/08-phase-d-and-cleanup-plan.md §4 K4, UI-06):
-- Diagnoses vs History were two unlinked stores for the same thing. Decision (plan §7 default
-- "migrate"): the problem list (`problems`) is the single store for conditions; the History tab
-- keeps surgical / family / social / obstetric history only.
--
-- A History "Medical" row is free text (no ICD-10 code), so the problem list learns to hold an
-- UNCODED row: `icd10_code` becomes nullable, guarded so only a migrated row (`source = 'history'`)
-- may be uncoded. `icd10_description` carries the free-text condition. The migrated history rows
-- are not deleted — `patient_history.migrated_problem_id` links them and the History reader skips
-- them — so the move is reversible and the original record survives for audit.
--
-- The data move is a SQL function so the test suite can exercise the exact path on a throwaway
-- tenant after this migration has already run (`SELECT migrate_history_conditions(tenant_id)`).

ALTER TABLE problems ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'clinical'
    CHECK (source IN ('clinical', 'history'));
ALTER TABLE problems ALTER COLUMN icd10_code DROP NOT NULL;
ALTER TABLE problems DROP CONSTRAINT IF EXISTS problems_uncoded_only_from_history;
ALTER TABLE problems ADD CONSTRAINT problems_uncoded_only_from_history
    CHECK (icd10_code IS NOT NULL OR source = 'history');

ALTER TABLE patient_history ADD COLUMN IF NOT EXISTS migrated_problem_id TEXT REFERENCES problems(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS patient_history_migrated_idx ON patient_history (migrated_problem_id) WHERE migrated_problem_id IS NOT NULL;

-- Moves every not-yet-migrated "Medical" history row of one tenant (or all tenants when NULL)
-- into the problem list as an inactive, uncoded, source='history' problem. Returns the row count.
CREATE OR REPLACE FUNCTION migrate_history_conditions(p_tenant TEXT DEFAULT NULL) RETURNS INTEGER AS $$
DECLARE
    moved INTEGER := 0;
    rec RECORD;
    new_id TEXT;
BEGIN
    FOR rec IN
        SELECT ph.id, ph.tenant_id, ph.patient_id, ph.conditions, ph.diagnosis_date, ph.notes, ph.created_at
        FROM patient_history ph
        JOIN history_categories hc ON hc.id = ph.category_id
        WHERE ph.migrated_problem_id IS NULL
          AND lower(hc.name) = 'medical'
          AND (p_tenant IS NULL OR ph.tenant_id = p_tenant)
        ORDER BY ph.created_at
    LOOP
        INSERT INTO problems (tenant_id, patient_id, icd10_code, icd10_description, status, onset_date, source, created_at, updated_at)
        VALUES (rec.tenant_id, rec.patient_id, NULL, left(rec.conditions, 500), 'inactive', rec.diagnosis_date, 'history', rec.created_at, now())
        RETURNING id INTO new_id;
        UPDATE patient_history SET migrated_problem_id = new_id WHERE id = rec.id;
        moved := moved + 1;
    END LOOP;
    RETURN moved;
END;
$$ LANGUAGE plpgsql;

SELECT migrate_history_conditions(NULL);
