-- Organization-scoped permission profiles supplement the built-in hierarchy roles.
CREATE TABLE custom_roles (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_unit_id  uuid NOT NULL REFERENCES org_units(id) ON DELETE CASCADE,
  name         text NOT NULL,
  base_role    text NOT NULL CHECK (base_role IN ('region_manager','user')),
  permissions  text[] NOT NULL DEFAULT '{}',
  created_by   uuid NOT NULL REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_unit_id, name)
);
CREATE TABLE user_custom_roles (
  user_id       uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  custom_role_id uuid NOT NULL REFERENCES custom_roles(id) ON DELETE CASCADE,
  assigned_by   uuid NOT NULL REFERENCES users(id),
  assigned_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX custom_roles_org_idx ON custom_roles(org_unit_id, base_role);
