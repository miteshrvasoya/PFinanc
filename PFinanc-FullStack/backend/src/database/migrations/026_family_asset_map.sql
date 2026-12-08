-- "If something happens to me": a private map of what the family would need to find, and who may see it if the owner stops checking in.
-- Only the last 4 characters of any account or policy number are ever stored. No passwords, PINs or card numbers.
CREATE TABLE IF NOT EXISTS legacy_assets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    household_id UUID NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind VARCHAR(30) NOT NULL CHECK (kind IN ('BANK_ACCOUNT','FIXED_DEPOSIT','INSURANCE','DEMAT','MUTUAL_FUND','EPF','PPF','NPS','LOAN','CREDIT_CARD','PROPERTY','OTHER')),
    institution VARCHAR(120) NOT NULL,
    title VARCHAR(160) NOT NULL,
    ref_last4 VARCHAR(4),
    approx_value NUMERIC(18, 2),
    nominee_status VARCHAR(12) NOT NULL DEFAULT 'UNKNOWN' CHECK (nominee_status IN ('NOMINATED','NONE','UNKNOWN')),
    nominee_name VARCHAR(120),
    nominee_relation VARCHAR(60),
    nominee_updated_on DATE,
    joint_holder VARCHAR(120),
    documents_location VARCHAR(300),
    notes TEXT,
    account_id UUID REFERENCES accounts(id) ON DELETE SET NULL,
    loan_id UUID REFERENCES loans(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_legacy_assets_user ON legacy_assets (user_id, household_id);

CREATE TABLE IF NOT EXISTS legacy_contacts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    household_id UUID NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name VARCHAR(120) NOT NULL,
    relation VARCHAR(60),
    phone VARCHAR(30),
    email VARCHAR(160),
    -- The code the person types is "PF-<code_id>-<secret>"; only a hash of the secret is stored.
    code_id VARCHAR(8) NOT NULL UNIQUE,
    code_hash VARCHAR(64) NOT NULL,
    failed_attempts INT NOT NULL DEFAULT 0,
    locked_until TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_legacy_contacts_user ON legacy_contacts (user_id, household_id);

CREATE TABLE IF NOT EXISTS legacy_switch (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    household_id UUID NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    enabled BOOLEAN NOT NULL DEFAULT FALSE,
    check_in_days INT NOT NULL DEFAULT 90 CHECK (check_in_days IN (30, 60, 90, 180, 365)),
    grace_days INT NOT NULL DEFAULT 14 CHECK (grace_days IN (7, 14, 30)),
    last_check_in TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    released_at TIMESTAMPTZ,
    message TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS legacy_access_log (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    contact_name VARCHAR(120),
    ok BOOLEAN NOT NULL,
    reason VARCHAR(40) NOT NULL,
    at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_legacy_log_user ON legacy_access_log (user_id, at DESC);
