CREATE SCHEMA IF NOT EXISTS conecta;
CREATE EXTENSION IF NOT EXISTS btree_gist;
SET search_path TO conecta, public;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'conecta_runtime') THEN
    CREATE ROLE conecta_runtime NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
  EXECUTE format('GRANT conecta_runtime TO %I', current_user);
END $$;

CREATE TABLE IF NOT EXISTS migrations (
  version text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS platform_state (
  id integer PRIMARY KEY CHECK (id = 1),
  settings jsonb NOT NULL DEFAULT '{}'
);
INSERT INTO platform_state (id) VALUES (1) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE CHECK (length(email) <= 254),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  password_hash text NOT NULL,
  platform_admin boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  mfa_secret text,
  mfa_last_counter bigint,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('full', 'mfa')),
  pending_secret text,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions(user_id);
CREATE TABLE IF NOT EXISTS rate_buckets (
  bucket text PRIMARY KEY,
  attempts jsonb NOT NULL DEFAULT '[]',
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS password_resets (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz
);

CREATE TABLE IF NOT EXISTS plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  monthly_cents integer NOT NULL CHECK (monthly_cents >= 0),
  max_units integer NOT NULL DEFAULT 1 CHECK (max_units > 0),
  max_members integer NOT NULL DEFAULT 10 CHECK (max_members > 0),
  modules jsonb NOT NULL DEFAULT '{"waitlist":true,"reports":true,"whatsapp":false}',
  active boolean NOT NULL DEFAULT true
);
INSERT INTO plans(name,monthly_cents,max_units,max_members,modules)
VALUES ('Essencial',14900,1,10,'{"waitlist":false,"reports":true,"whatsapp":false}'),
       ('Completo',29900,3,40,'{"waitlist":true,"reports":true,"whatsapp":true}')
ON CONFLICT(name) DO NOTHING;

CREATE TABLE IF NOT EXISTS organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$'),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  legal_name text NOT NULL DEFAULT '',
  segment text NOT NULL DEFAULT 'Restaurante',
  email text NOT NULL DEFAULT '',
  phone text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','ACTIVE','SUSPENDED','ARCHIVED')),
  brand jsonb NOT NULL DEFAULT '{"primary":"#087B5B","background":"#F6F0E8","headline":"","description":"","logoId":null,"coverId":null}',
  settings jsonb NOT NULL DEFAULT '{"confirmation":"automatic","minLead":60,"maxDays":60,"duration":90,"buffer":0,"step":30,"capacity":48,"minParty":1,"maxParty":12,"cancelHours":2,"pendingMinutes":30,"waitlist":true,"tolerance":15}',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS subscriptions (
  organization_id uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  plan_id uuid NOT NULL REFERENCES plans(id),
  status text NOT NULL DEFAULT 'TRIAL' CHECK (status IN ('TRIAL','ACTIVE','PENDING','ENDED')),
  next_due date,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS units (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  slug text NOT NULL CHECK (slug ~ '^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$'),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  address text NOT NULL DEFAULT '',
  phone text NOT NULL DEFAULT '',
  timezone text NOT NULL DEFAULT 'America/Sao_Paulo',
  mode text NOT NULL CHECK (mode IN ('table','capacity','service')),
  active boolean NOT NULL DEFAULT true,
  hours jsonb NOT NULL DEFAULT '[{"day":2,"start":"18:00","end":"23:00"},{"day":3,"start":"18:00","end":"23:00"},{"day":4,"start":"18:00","end":"23:00"},{"day":5,"start":"18:00","end":"23:00"},{"day":6,"start":"18:00","end":"23:00"},{"day":0,"start":"18:00","end":"23:00"}]',
  settings jsonb NOT NULL DEFAULT '{}',
  UNIQUE(organization_id, slug),
  UNIQUE(organization_id,id)
);
CREATE TABLE IF NOT EXISTS memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner','manager','reception','professional')),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(organization_id,user_id),
  UNIQUE(organization_id,id)
);
CREATE TABLE IF NOT EXISTS membership_units (
  organization_id uuid NOT NULL,
  membership_id uuid NOT NULL,
  unit_id uuid NOT NULL,
  PRIMARY KEY(membership_id,unit_id),
  FOREIGN KEY(organization_id,membership_id) REFERENCES memberships(organization_id,id) ON DELETE CASCADE,
  FOREIGN KEY(organization_id,unit_id) REFERENCES units(organization_id,id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  email text NOT NULL,
  role text NOT NULL CHECK (role IN ('owner','manager','reception','professional')),
  unit_id uuid,
  token_hash text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','ACCEPTED','REVOKED')),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(organization_id,unit_id) REFERENCES units(organization_id,id)
);
CREATE TABLE IF NOT EXISTS services (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  unit_id uuid NOT NULL,
  name text NOT NULL CHECK(length(name) BETWEEN 1 AND 120),
  description text NOT NULL DEFAULT '',
  duration integer NOT NULL CHECK(duration BETWEEN 5 AND 600),
  buffer integer NOT NULL DEFAULT 0 CHECK(buffer BETWEEN 0 AND 180),
  price_cents integer CHECK(price_cents IS NULL OR price_cents >= 0),
  active boolean NOT NULL DEFAULT true,
  UNIQUE(organization_id,id),
  FOREIGN KEY(organization_id,unit_id) REFERENCES units(organization_id,id)
);
CREATE TABLE IF NOT EXISTS resources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  unit_id uuid NOT NULL,
  type text NOT NULL CHECK(type IN ('table','professional','room')),
  name text NOT NULL CHECK(length(name) BETWEEN 1 AND 120),
  area text NOT NULL DEFAULT 'Salão principal',
  capacity integer NOT NULL DEFAULT 1 CHECK(capacity BETWEEN 1 AND 1000),
  min_capacity integer NOT NULL DEFAULT 1 CHECK(min_capacity > 0 AND min_capacity <= capacity),
  x integer NOT NULL DEFAULT 40 CHECK(x BETWEEN 0 AND 1000),
  y integer NOT NULL DEFAULT 40 CHECK(y BETWEEN 0 AND 1000),
  shape text NOT NULL DEFAULT 'rectangle' CHECK(shape IN ('rectangle','round')),
  hours jsonb,
  user_id uuid REFERENCES users(id),
  active boolean NOT NULL DEFAULT true,
  UNIQUE(organization_id,id),
  UNIQUE(unit_id,name),
  FOREIGN KEY(organization_id,unit_id) REFERENCES units(organization_id,id)
);
CREATE TABLE IF NOT EXISTS resource_services (
  organization_id uuid NOT NULL,
  resource_id uuid NOT NULL,
  service_id uuid NOT NULL,
  PRIMARY KEY(resource_id,service_id),
  FOREIGN KEY(organization_id,resource_id) REFERENCES resources(organization_id,id) ON DELETE CASCADE,
  FOREIGN KEY(organization_id,service_id) REFERENCES services(organization_id,id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS table_combinations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  unit_id uuid NOT NULL,
  name text NOT NULL,
  UNIQUE(organization_id,id),
  FOREIGN KEY(organization_id,unit_id) REFERENCES units(organization_id,id)
);
CREATE TABLE IF NOT EXISTS combination_members (
  organization_id uuid NOT NULL,
  combination_id uuid NOT NULL,
  resource_id uuid NOT NULL,
  PRIMARY KEY(combination_id,resource_id),
  FOREIGN KEY(organization_id,combination_id) REFERENCES table_combinations(organization_id,id) ON DELETE CASCADE,
  FOREIGN KEY(organization_id,resource_id) REFERENCES resources(organization_id,id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS blocks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  unit_id uuid NOT NULL,
  resource_id uuid,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL CHECK(ends_at > starts_at),
  reason text NOT NULL DEFAULT '',
  FOREIGN KEY(organization_id,unit_id) REFERENCES units(organization_id,id),
  FOREIGN KEY(organization_id,resource_id) REFERENCES resources(organization_id,id)
);
CREATE TABLE IF NOT EXISTS customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name text NOT NULL CHECK(length(name) BETWEEN 1 AND 120),
  email text NOT NULL DEFAULT '',
  phone text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(organization_id,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS customer_email_idx ON customers(organization_id,email) WHERE email <> '';
CREATE TABLE IF NOT EXISTS reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  unit_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  code text NOT NULL UNIQUE,
  service_id uuid,
  party integer NOT NULL DEFAULT 1 CHECK(party BETWEEN 1 AND 1000),
  area text NOT NULL DEFAULT '',
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL CHECK(ends_at > starts_at),
  occupied_until timestamptz NOT NULL CHECK(occupied_until >= ends_at),
  status text NOT NULL CHECK(status IN ('PENDING','CONFIRMED','ARRIVED','IN_PROGRESS','COMPLETED','CANCELLED','NO_SHOW','EXPIRED')),
  source text NOT NULL CHECK(source IN ('web','reception','phone','whatsapp','waitlist')),
  notes text NOT NULL DEFAULT '',
  hold_until timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(organization_id,id),
  FOREIGN KEY(organization_id,unit_id) REFERENCES units(organization_id,id),
  FOREIGN KEY(organization_id,customer_id) REFERENCES customers(organization_id,id),
  FOREIGN KEY(organization_id,service_id) REFERENCES services(organization_id,id)
);
CREATE TABLE IF NOT EXISTS allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  unit_id uuid NOT NULL,
  reservation_id uuid NOT NULL,
  resource_id uuid,
  period tstzrange NOT NULL,
  active boolean NOT NULL DEFAULT true,
  FOREIGN KEY(organization_id,unit_id) REFERENCES units(organization_id,id),
  FOREIGN KEY(organization_id,reservation_id) REFERENCES reservations(organization_id,id) ON DELETE CASCADE,
  FOREIGN KEY(organization_id,resource_id) REFERENCES resources(organization_id,id),
  EXCLUDE USING gist(resource_id WITH =, period WITH &&)
    WHERE (active AND resource_id IS NOT NULL)
);
CREATE TABLE IF NOT EXISTS reservation_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  reservation_id uuid NOT NULL,
  actor_id uuid,
  action text NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(organization_id,reservation_id) REFERENCES reservations(organization_id,id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS waitlist_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  unit_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  code text NOT NULL UNIQUE,
  party integer NOT NULL DEFAULT 1 CHECK(party > 0),
  area text NOT NULL DEFAULT '',
  service_id uuid,
  status text NOT NULL DEFAULT 'WAITING' CHECK(status IN ('WAITING','CALLED','ATTENDED','LEFT','EXPIRED','CANCELLED')),
  called_until timestamptz,
  reservation_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(organization_id,id),
  FOREIGN KEY(organization_id,unit_id) REFERENCES units(organization_id,id),
  FOREIGN KEY(organization_id,customer_id) REFERENCES customers(organization_id,id),
  FOREIGN KEY(organization_id,reservation_id) REFERENCES reservations(organization_id,id),
  FOREIGN KEY(organization_id,service_id) REFERENCES services(organization_id,id)
);
CREATE TABLE IF NOT EXISTS customer_sessions (
  token_hash text PRIMARY KEY,
  organization_id uuid NOT NULL,
  reservation_id uuid,
  waitlist_id uuid,
  expires_at timestamptz NOT NULL,
  CHECK ((reservation_id IS NULL) <> (waitlist_id IS NULL)),
  FOREIGN KEY(organization_id,reservation_id) REFERENCES reservations(organization_id,id) ON DELETE CASCADE,
  FOREIGN KEY(organization_id,waitlist_id) REFERENCES waitlist_entries(organization_id,id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS access_challenges (
  token_hash text PRIMARY KEY,
  organization_id uuid NOT NULL,
  reservation_id uuid NOT NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  FOREIGN KEY(organization_id,reservation_id) REFERENCES reservations(organization_id,id)
);
CREATE TABLE IF NOT EXISTS idempotency (
  organization_id uuid NOT NULL,
  key_hash text NOT NULL,
  request_hash text NOT NULL,
  reservation_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(organization_id,key_hash),
  FOREIGN KEY(organization_id,reservation_id) REFERENCES reservations(organization_id,id)
);
CREATE TABLE IF NOT EXISTS outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id),
  reservation_id uuid,
  channel text NOT NULL CHECK(channel IN ('email','whatsapp')),
  recipient text NOT NULL,
  kind text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'QUEUED' CHECK(status IN ('QUEUED','PROCESSING','SENT','FAILED','UNCONFIGURED','CANCELLED')),
  attempts integer NOT NULL DEFAULT 0,
  available_at timestamptz NOT NULL DEFAULT now(),
  provider_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(organization_id,reservation_id) REFERENCES reservations(organization_id,id)
);
CREATE TABLE IF NOT EXISTS assets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK(kind IN ('logo','cover')),
  mime text NOT NULL CHECK(mime = 'image/webp'),
  contents bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid REFERENCES organizations(id),
  actor_id uuid,
  action text NOT NULL,
  object_id text NOT NULL DEFAULT '',
  data jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS unit_org_idx ON units(organization_id);
CREATE INDEX IF NOT EXISTS member_user_idx ON memberships(user_id,active);
CREATE INDEX IF NOT EXISTS member_units_idx ON membership_units(unit_id);
CREATE INDEX IF NOT EXISTS invite_org_idx ON invitations(organization_id, status);
CREATE INDEX IF NOT EXISTS service_unit_idx ON services(organization_id,unit_id);
CREATE INDEX IF NOT EXISTS resources_unit_idx ON resources(organization_id,unit_id,type);
CREATE INDEX IF NOT EXISTS blocks_unit_idx ON blocks(organization_id,unit_id,starts_at,ends_at);
CREATE INDEX IF NOT EXISTS reservations_unit_time_idx ON reservations(organization_id,unit_id,starts_at);
CREATE INDEX IF NOT EXISTS reservations_customer_idx ON reservations(organization_id,customer_id);
CREATE INDEX IF NOT EXISTS reservation_pending_idx ON reservations(hold_until) WHERE status='PENDING';
CREATE INDEX IF NOT EXISTS allocations_reservation_idx ON allocations(reservation_id);
CREATE INDEX IF NOT EXISTS allocations_resource_idx ON allocations(resource_id);
CREATE INDEX IF NOT EXISTS reservation_events_idx ON reservation_events(reservation_id,created_at);
CREATE INDEX IF NOT EXISTS waitlist_unit_idx ON waitlist_entries(organization_id,unit_id,status,created_at);
CREATE INDEX IF NOT EXISTS outbox_queue_idx ON outbox(status,available_at);
CREATE INDEX IF NOT EXISTS audit_org_idx ON audit_logs(organization_id,created_at DESC);

CREATE OR REPLACE FUNCTION app_scope() RETURNS text LANGUAGE sql STABLE
  AS $$ SELECT coalesce(current_setting('conecta.scope',true),'') $$;
CREATE OR REPLACE FUNCTION app_org() RETURNS uuid LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('conecta.organization',true),'')::uuid $$;
CREATE OR REPLACE FUNCTION org_allowed(row_org uuid) RETURNS boolean LANGUAGE sql STABLE
  AS $$ SELECT conecta.app_scope() IN ('system','platform') OR
       (conecta.app_scope() IN ('tenant','public','customer') AND row_org=conecta.app_org()) $$;

DO $$
DECLARE t text;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname='conecta' LOOP
    EXECUTE format('ALTER TABLE conecta.%I ENABLE ROW LEVEL SECURITY',t);
  END LOOP;
  FOR t IN SELECT unnest(ARRAY['subscriptions','units','services','resources','resource_services','table_combinations','combination_members','blocks','customers','reservations','allocations','reservation_events','waitlist_entries','idempotency','outbox','assets']) LOOP
    EXECUTE format('DROP POLICY IF EXISTS tenant_access ON conecta.%I',t);
    EXECUTE format('CREATE POLICY tenant_access ON conecta.%I FOR ALL TO conecta_runtime USING (conecta.org_allowed(organization_id)) WITH CHECK (conecta.org_allowed(organization_id))',t);
  END LOOP;
  FOR t IN SELECT unnest(ARRAY['users','sessions','rate_buckets','password_resets','platform_state']) LOOP
    EXECUTE format('DROP POLICY IF EXISTS internal_access ON conecta.%I',t);
    EXECUTE format('CREATE POLICY internal_access ON conecta.%I FOR ALL TO conecta_runtime USING (conecta.app_scope() IN (''system'',''auth'',''platform'')) WITH CHECK (conecta.app_scope() IN (''system'',''auth'',''platform''))',t);
  END LOOP;
END $$;
CREATE POLICY customer_session_access ON customer_sessions FOR ALL TO conecta_runtime
  USING (conecta.app_scope()='auth' OR conecta.org_allowed(organization_id))
  WITH CHECK (conecta.app_scope()='auth' OR conecta.org_allowed(organization_id));
CREATE POLICY challenge_access ON access_challenges FOR ALL TO conecta_runtime
  USING (conecta.app_scope()='auth' OR conecta.org_allowed(organization_id))
  WITH CHECK (conecta.app_scope()='auth' OR conecta.org_allowed(organization_id));
CREATE POLICY organization_access ON organizations FOR ALL TO conecta_runtime
  USING (conecta.org_allowed(id) OR (conecta.app_scope()='discovery' AND status='ACTIVE'))
  WITH CHECK (conecta.org_allowed(id));
CREATE POLICY organization_auth ON organizations FOR SELECT TO conecta_runtime USING (conecta.app_scope()='auth');
CREATE POLICY units_discovery ON units FOR SELECT TO conecta_runtime
  USING (conecta.app_scope() IN ('discovery','auth') AND active);
CREATE POLICY membership_access ON memberships FOR ALL TO conecta_runtime
  USING (conecta.org_allowed(organization_id) OR conecta.app_scope()='auth')
  WITH CHECK (conecta.org_allowed(organization_id) OR conecta.app_scope()='auth');
CREATE POLICY membership_unit_access ON membership_units FOR ALL TO conecta_runtime
  USING (conecta.org_allowed(organization_id) OR conecta.app_scope()='auth')
  WITH CHECK (conecta.org_allowed(organization_id) OR conecta.app_scope()='auth');
CREATE POLICY invite_access ON invitations FOR ALL TO conecta_runtime
  USING (conecta.org_allowed(organization_id) OR conecta.app_scope()='auth')
  WITH CHECK (conecta.org_allowed(organization_id) OR conecta.app_scope()='auth');
CREATE POLICY tenant_user_read ON users FOR SELECT TO conecta_runtime
  USING (conecta.app_scope()='tenant' AND EXISTS(SELECT 1 FROM conecta.memberships m WHERE m.user_id=users.id AND m.organization_id=conecta.app_org()));
CREATE POLICY plan_read ON plans FOR SELECT TO conecta_runtime
  USING (conecta.app_scope() IN ('system','platform','tenant','public','auth'));
CREATE POLICY plan_write ON plans FOR ALL TO conecta_runtime
  USING (conecta.app_scope() IN ('system','platform')) WITH CHECK (conecta.app_scope() IN ('system','platform'));
CREATE POLICY audit_access ON audit_logs FOR SELECT TO conecta_runtime
  USING (conecta.app_scope() IN ('system','platform') OR conecta.org_allowed(organization_id));
CREATE POLICY audit_insert ON audit_logs FOR INSERT TO conecta_runtime
  WITH CHECK (conecta.app_scope() IN ('system','platform','auth') OR conecta.org_allowed(organization_id));

REVOKE ALL ON SCHEMA conecta FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA conecta FROM PUBLIC;
GRANT USAGE ON SCHEMA conecta TO conecta_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA conecta TO conecta_runtime;
REVOKE UPDATE, DELETE ON conecta.audit_logs FROM conecta_runtime;
REVOKE ALL ON conecta.migrations FROM conecta_runtime;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA conecta TO conecta_runtime;
