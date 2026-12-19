ALTER TABLE conecta.allocations ADD COLUMN IF NOT EXISTS current_assignment boolean NOT NULL DEFAULT true;
ALTER TABLE conecta.allocations ADD COLUMN IF NOT EXISTS assigned_user_id uuid REFERENCES conecta.users(id);

-- Active allocations have a verifiable current assignment. Historic inactive
-- allocations predate assignment tracking and must not grant access to a customer.
UPDATE conecta.allocations SET current_assignment=false WHERE NOT active;
UPDATE conecta.allocations a SET assigned_user_id=r.user_id
FROM conecta.resources r WHERE a.resource_id=r.id AND a.organization_id=r.organization_id
  AND a.active AND r.type='professional';

CREATE INDEX IF NOT EXISTS allocations_assigned_user_idx
ON conecta.allocations(organization_id,assigned_user_id,reservation_id) WHERE current_assignment;
