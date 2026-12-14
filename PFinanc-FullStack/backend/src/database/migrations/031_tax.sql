-- Tax planner inputs, one row per household and financial year (fy_start = the calendar year the FY starts in).
CREATE TABLE IF NOT EXISTS tax_profiles (
    household_id UUID NOT NULL REFERENCES households(id) ON DELETE CASCADE,
    fy_start INTEGER NOT NULL CHECK (fy_start BETWEEN 2000 AND 2100),
    gross_income NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (gross_income >= 0),
    ded_80c_manual NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (ded_80c_manual >= 0),
    ded_80d_manual NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (ded_80d_manual >= 0),
    d80_limit NUMERIC(18, 2) NOT NULL DEFAULT 50000 CHECK (d80_limit >= 0),
    nps_self NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (nps_self >= 0),
    nps_employer NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (nps_employer >= 0),
    home_loan_interest NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (home_loan_interest >= 0),
    hra_exemption NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (hra_exemption >= 0),
    other_deductions NUMERIC(18, 2) NOT NULL DEFAULT 0 CHECK (other_deductions >= 0),
    use_detected BOOLEAN NOT NULL DEFAULT true,
    updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (household_id, fy_start)
);
