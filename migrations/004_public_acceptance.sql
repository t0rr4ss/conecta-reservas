ALTER TABLE conecta.reservations ADD COLUMN IF NOT EXISTS accepted_at timestamptz;
ALTER TABLE conecta.reservations ADD COLUMN IF NOT EXISTS policy_version text;
ALTER TABLE conecta.waitlist_entries ADD COLUMN IF NOT EXISTS accepted_at timestamptz;
CREATE POLICY subscription_auth_read ON conecta.subscriptions FOR SELECT TO conecta_runtime USING (conecta.app_scope()='auth');
