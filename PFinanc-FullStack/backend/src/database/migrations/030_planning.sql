-- Insurance policies, savings goals, credit card details, and reminders for upcoming payments.
CREATE TABLE IF NOT EXISTS insurance_policies (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    household_id UUID NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    insured_name VARCHAR(120),
    policy_type VARCHAR(20) NOT NULL CHECK (policy_type IN ('TERM', 'LIFE', 'HEALTH', 'MOTOR', 'HOME', 'TRAVEL', 'OTHER')),
    insurer VARCHAR(120) NOT NULL,
    policy_name VARCHAR(160),
    policy_number_masked VARCHAR(40),
    sum_assured NUMERIC(16, 2) CHECK (sum_assured IS NULL OR sum_assured >= 0),
    premium_amount NUMERIC(14, 2) NOT NULL CHECK (premium_amount > 0),
    premium_cycle VARCHAR(20) NOT NULL DEFAULT 'YEARLY' CHECK (premium_cycle IN ('MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY', 'SINGLE')),
    next_premium_date DATE,
    end_date DATE,
    nominee VARCHAR(120),
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'LAPSED', 'MATURED', 'CLOSED')),
    remind_days INT NOT NULL DEFAULT 7 CHECK (remind_days BETWEEN 0 AND 30),
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_insurance_household ON insurance_policies (household_id, status);

CREATE TABLE IF NOT EXISTS goals (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    household_id UUID NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    name VARCHAR(120) NOT NULL,
    target_amount NUMERIC(16, 2) NOT NULL CHECK (target_amount > 0),
    target_date DATE,
    starting_amount NUMERIC(16, 2) NOT NULL DEFAULT 0 CHECK (starting_amount >= 0),
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'PAUSED', 'CANCELLED')),
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_goals_household ON goals (household_id, status);

CREATE TABLE IF NOT EXISTS goal_contributions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    goal_id UUID NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    amount NUMERIC(14, 2) NOT NULL CHECK (amount <> 0),
    contributed_on DATE NOT NULL DEFAULT CURRENT_DATE,
    note VARCHAR(200),
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_goal_contrib ON goal_contributions (goal_id, contributed_on);

-- Credit card terms for an account of type CREDIT_CARD (the outstanding amount comes from the ledger).
CREATE TABLE IF NOT EXISTS card_details (
    account_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
    household_id UUID NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    credit_limit NUMERIC(14, 2) CHECK (credit_limit IS NULL OR credit_limit > 0),
    statement_day INT CHECK (statement_day BETWEEN 1 AND 31),
    due_day INT CHECK (due_day BETWEEN 1 AND 31),
    remind_days INT NOT NULL DEFAULT 3 CHECK (remind_days BETWEEN 0 AND 14),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- One reminder per person per item per due date.
CREATE TABLE IF NOT EXISTS due_reminders (
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind VARCHAR(20) NOT NULL,
    ref_id UUID NOT NULL,
    due_date DATE NOT NULL,
    sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, kind, ref_id, due_date)
);

ALTER TABLE ai_advisor_notifications DROP CONSTRAINT IF EXISTS ai_advisor_notifications_type_check;
ALTER TABLE ai_advisor_notifications ADD CONSTRAINT ai_advisor_notifications_type_check CHECK (type IN (
    'AI_REPORT_READY', 'AI_RUN_FAILED', 'AI_RUN_STARTED',
    'SIGNAL_STRONG_BUY', 'SIGNAL_SELL', 'SIGNAL_STOP_HIT', 'SIGNAL_TARGET_HIT', 'SIGNAL_ENTRY_ZONE',
    'REPORT_WEEKLY', 'REPORT_MONTHLY', 'SUBSCRIPTION_RENEWAL', 'DUE_REMINDER'
));
