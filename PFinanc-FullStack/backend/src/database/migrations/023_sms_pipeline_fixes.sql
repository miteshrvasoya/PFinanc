-- QueryHelper.update always sets updated_at; the audit table never had the column, so every SMS update failed.
ALTER TABLE sms_ingestion_events ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP;

-- Duplicate detection looks candidates up by reference, and by household + date + amount.
CREATE INDEX IF NOT EXISTS idx_tc_dedupe ON transaction_candidates (household_id, transaction_date, amount);
CREATE INDEX IF NOT EXISTS idx_tc_reference ON transaction_candidates (household_id, reference_number) WHERE reference_number IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_sms_events_candidate ON sms_ingestion_events (transaction_candidate_id);
