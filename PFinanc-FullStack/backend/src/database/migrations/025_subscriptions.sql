-- Subscriptions and autopays (UPI mandates, card autopay, NACH): added by hand or found from the ledger.
CREATE TABLE IF NOT EXISTS subscriptions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    household_id UUID NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id UUID REFERENCES accounts(id) ON DELETE SET NULL,
    name VARCHAR(120) NOT NULL,
    merchant_key VARCHAR(120) NOT NULL,
    amount NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
    cycle VARCHAR(20) NOT NULL DEFAULT 'MONTHLY' CHECK (cycle IN ('WEEKLY', 'MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY')),
    next_due DATE,
    payment_method VARCHAR(20) NOT NULL DEFAULT 'OTHER' CHECK (payment_method IN ('UPI', 'CARD', 'AUTOPAY', 'OTHER')),
    category VARCHAR(40),
    source VARCHAR(20) NOT NULL DEFAULT 'MANUAL' CHECK (source IN ('MANUAL', 'DETECTED')),
    -- DISMISSED: a detection the person said is not a subscription (kept so it does not come back).
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'PAUSED', 'CANCELLED', 'DISMISSED')),
    notes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (household_id, user_id, merchant_key)
);
CREATE INDEX IF NOT EXISTS idx_subscriptions_user ON subscriptions (user_id, household_id, status);
