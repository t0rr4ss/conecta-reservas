ALTER TABLE conecta.reservations ADD COLUMN IF NOT EXISTS archived_at timestamptz;
ALTER TABLE conecta.reservations ADD CONSTRAINT reservations_archived_cancelled CHECK (archived_at IS NULL OR status = 'CANCELLED');
