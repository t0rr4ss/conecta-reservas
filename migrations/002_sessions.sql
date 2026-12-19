ALTER TABLE conecta.sessions ADD COLUMN IF NOT EXISTS mfa_verified boolean NOT NULL DEFAULT false;
ALTER TABLE conecta.organizations ADD COLUMN IF NOT EXISTS published_brand jsonb;
ALTER TABLE conecta.organizations ADD COLUMN IF NOT EXISTS published_settings jsonb;
