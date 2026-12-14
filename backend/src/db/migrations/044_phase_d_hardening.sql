-- Phase D hardening pass (docs/healthcare-audit/rbac/09-phase-d-completed.md §Hardening pass).
--
-- 1. Migrated History conditions lost their free-text notes (043 copied `conditions` only) — fold
--    the note into the description for rows already moved, and make the function do so from now on
--    (no `left()` truncation either: `conditions` is validated to 1000 chars, the column is TEXT).
-- 2. `problems_active_unique` is on icd10_code, so two uncoded rows with the same description could
--    both be reactivated; a second partial unique index covers the uncoded case.

UPDATE problems p
   SET icd10_description = ph.conditions || ' — ' || ph.notes, updated_at = now()
  FROM patient_history ph
 WHERE ph.migrated_problem_id = p.id
   AND p.source = 'history'
   AND ph.notes IS NOT NULL AND btrim(ph.notes) <> ''
   AND position(ph.notes IN p.icd10_description) = 0;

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
        VALUES (rec.tenant_id, rec.patient_id, NULL,
                CASE WHEN rec.notes IS NOT NULL AND btrim(rec.notes) <> '' THEN rec.conditions || ' — ' || rec.notes ELSE rec.conditions END,
                'inactive', rec.diagnosis_date, 'history', rec.created_at, now())
        RETURNING id INTO new_id;
        UPDATE patient_history SET migrated_problem_id = new_id WHERE id = rec.id;
        moved := moved + 1;
    END LOOP;
    RETURN moved;
END;
$$ LANGUAGE plpgsql;

CREATE UNIQUE INDEX IF NOT EXISTS problems_active_uncoded_unique
    ON problems (tenant_id, patient_id, lower(icd10_description))
    WHERE status = 'active' AND icd10_code IS NULL;
