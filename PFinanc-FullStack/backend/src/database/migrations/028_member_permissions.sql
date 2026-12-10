-- Per-member switches on top of the role (see modules/households/permissions.ts). Empty means "the role's defaults".
ALTER TABLE household_members ADD COLUMN IF NOT EXISTS permissions JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE household_invitations ADD COLUMN IF NOT EXISTS permissions JSONB NOT NULL DEFAULT '{}'::jsonb;
