-- Renewal reminders: how many days before the next charge to warn (0 = off), and a record of what was already sent.
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS remind_days INT NOT NULL DEFAULT 3 CHECK (remind_days BETWEEN 0 AND 14);

CREATE TABLE IF NOT EXISTS subscription_reminders (
    subscription_id UUID NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
    due_date DATE NOT NULL,
    sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (subscription_id, due_date)
);

ALTER TABLE ai_advisor_notifications DROP CONSTRAINT IF EXISTS ai_advisor_notifications_type_check;
ALTER TABLE ai_advisor_notifications ADD CONSTRAINT ai_advisor_notifications_type_check CHECK (type IN (
    'AI_REPORT_READY', 'AI_RUN_FAILED', 'AI_RUN_STARTED',
    'SIGNAL_STRONG_BUY', 'SIGNAL_SELL', 'SIGNAL_STOP_HIT', 'SIGNAL_TARGET_HIT', 'SIGNAL_ENTRY_ZONE',
    'REPORT_WEEKLY', 'REPORT_MONTHLY', 'SUBSCRIPTION_RENEWAL'
));
