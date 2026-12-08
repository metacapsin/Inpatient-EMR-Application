-- Chart-note signatures carry an identity and an instant, not just a display name and formatted
-- strings (review finding, 2026-12-08). Mirrors clinical_notes.signed_by / signed_at. The legacy
-- provider_signed / signed_date / signed_time text columns stay for the existing UI; they are
-- populated alongside these on every sign path.
ALTER TABLE patient_chart_notes ADD COLUMN IF NOT EXISTS signed_by TEXT REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE patient_chart_notes ADD COLUMN IF NOT EXISTS signed_at TIMESTAMPTZ;
-- Best-effort backfill for notes signed before this column existed: the last writer at the time of
-- the last update was the signer (sign is the only write a Completed note accepts).
UPDATE patient_chart_notes SET signed_by = updated_by, signed_at = updated_at
 WHERE provider_signed <> '' AND signed_at IS NULL;
CREATE INDEX IF NOT EXISTS patient_chart_notes_unsigned_idx ON patient_chart_notes (tenant_id, created_at) WHERE note_status = 'In Draft' AND status = TRUE;
