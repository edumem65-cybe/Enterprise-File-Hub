-- Public library: a taxonomy (level -> branch -> subject) defined only by the super admin,
-- and publications of clean file versions placed under one subject. Visitors need no account.
-- Archiving instead of deleting keeps existing publications and their history valid.

CREATE TABLE library_levels (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  sort_order  integer NOT NULL DEFAULT 0,
  created_by  uuid NOT NULL REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  CONSTRAINT library_levels_name_unique UNIQUE (name)
);

CREATE TABLE library_branches (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  level_id    uuid NOT NULL REFERENCES library_levels(id) ON DELETE RESTRICT,
  name        text NOT NULL,
  sort_order  integer NOT NULL DEFAULT 0,
  created_by  uuid NOT NULL REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  CONSTRAINT library_branches_name_unique UNIQUE (level_id, name)
);

CREATE TABLE library_subjects (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_id   uuid NOT NULL REFERENCES library_branches(id) ON DELETE RESTRICT,
  name        text NOT NULL,
  sort_order  integer NOT NULL DEFAULT 0,
  created_by  uuid NOT NULL REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  CONSTRAINT library_subjects_name_unique UNIQUE (branch_id, name)
);

-- One active publication per file. The version is pinned at publish time and must be clean (checked by the application).
CREATE TABLE library_publications (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  file_id         uuid NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  version_id      uuid NOT NULL REFERENCES file_versions(id) ON DELETE CASCADE,
  subject_id      uuid NOT NULL REFERENCES library_subjects(id) ON DELETE RESTRICT,
  published_by    uuid NOT NULL REFERENCES users(id),
  published_at    timestamptz NOT NULL DEFAULT now(),
  unpublished_at  timestamptz,
  unpublished_by  uuid REFERENCES users(id)
);

CREATE UNIQUE INDEX library_publications_active_file_idx ON library_publications (file_id) WHERE unpublished_at IS NULL;
CREATE INDEX library_publications_subject_idx ON library_publications (subject_id, published_at DESC) WHERE unpublished_at IS NULL;
CREATE INDEX library_subjects_branch_idx ON library_subjects (branch_id, sort_order);
CREATE INDEX library_branches_level_idx ON library_branches (level_id, sort_order);
