-- Weekly and monthly spending reports (stored per user, because what a member may see depends on account access).
CREATE TABLE IF NOT EXISTS spending_reports (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    household_id  UUID NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind          VARCHAR(10) NOT NULL CHECK (kind IN ('WEEKLY', 'MONTHLY')),
    period_start  DATE NOT NULL,
    period_end    DATE NOT NULL,
    stats         JSONB NOT NULL,
    narrative     JSONB NOT NULL,
    source        VARCHAR(10) NOT NULL CHECK (source IN ('AI', 'RULES')),
    model         VARCHAR(100),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_spending_report UNIQUE (household_id, user_id, kind, period_start)
);
CREATE INDEX IF NOT EXISTS idx_spending_reports_user ON spending_reports (user_id, household_id, kind, period_start DESC);

-- In-app notification types for the reports (keeps the signal types added earlier).
ALTER TABLE ai_advisor_notifications DROP CONSTRAINT IF EXISTS ai_advisor_notifications_type_check;
ALTER TABLE ai_advisor_notifications ADD CONSTRAINT ai_advisor_notifications_type_check CHECK (type IN (
    'AI_REPORT_READY', 'AI_RUN_FAILED', 'AI_RUN_STARTED',
    'SIGNAL_STRONG_BUY', 'SIGNAL_SELL', 'SIGNAL_STOP_HIT', 'SIGNAL_TARGET_HIT', 'SIGNAL_ENTRY_ZONE',
    'REPORT_WEEKLY', 'REPORT_MONTHLY'
));

-- Each phone records when its last SMS scan finished, so a reinstall or a new phone only reads what is new.
ALTER TABLE device_registrations ADD COLUMN IF NOT EXISTS last_scan_at TIMESTAMPTZ;
ALTER TABLE device_registrations ADD COLUMN IF NOT EXISTS last_scan_info JSONB;
