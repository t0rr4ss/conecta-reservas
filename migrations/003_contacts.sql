DROP INDEX IF EXISTS conecta.customer_email_idx;
CREATE INDEX IF NOT EXISTS customer_lookup_idx ON conecta.customers(organization_id,email,phone);
ALTER TABLE conecta.services ADD COLUMN IF NOT EXISTS requires_room boolean NOT NULL DEFAULT false;
