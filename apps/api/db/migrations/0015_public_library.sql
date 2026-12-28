-- Public library (v3).
-- Publication categories are a separate tree from user folders. Depth is unlimited (self-reference).
-- Only the super admin defines and changes categories. Users only choose a category when publishing.
-- Publishing a folder keeps its internal structure (subfolders and files) under the chosen category.
-- Every publication waits for its owner's security confirmation before it is public.
-- Archiving instead of deleting keeps existing publications valid.

CREATE TABLE library_categories (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id   uuid REFERENCES library_categories(id) ON DELETE RESTRICT,
  name        text NOT NULL,
  sort_order  integer NOT NULL DEFAULT 0,
  created_by  uuid NOT NULL REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  CONSTRAINT library_categories_name_unique UNIQUE NULLS NOT DISTINCT (parent_id, name)
);

CREATE INDEX library_categories_parent_idx ON library_categories (parent_id, sort_order);

-- A publication places a file or a folder under one category.
-- Exactly one of file_id / folder_id is set. A file publication pins the clean version that was published.
-- A folder publication mirrors its subtree (clean, active files only) at transfer time.
CREATE TABLE library_publications (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id     uuid NOT NULL REFERENCES library_categories(id) ON DELETE RESTRICT,
  file_id         uuid REFERENCES files(id) ON DELETE CASCADE,
  folder_id       uuid REFERENCES folders(id) ON DELETE CASCADE,
  version_id      uuid REFERENCES file_versions(id) ON DELETE CASCADE,
  published_by    uuid NOT NULL REFERENCES users(id),
  published_at    timestamptz NOT NULL DEFAULT now(),
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  confirmed_at    timestamptz,
  confirmed_by    uuid REFERENCES users(id),
  unpublished_at  timestamptz,
  unpublished_by  uuid REFERENCES users(id),
  CONSTRAINT library_publications_one_target CHECK ((file_id IS NULL) <> (folder_id IS NULL)),
  CONSTRAINT library_publications_file_has_version CHECK (folder_id IS NOT NULL OR version_id IS NOT NULL),
  CONSTRAINT library_publications_confirmed_chk CHECK ((status = 'approved') = (confirmed_at IS NOT NULL))
);

CREATE UNIQUE INDEX library_publications_active_file_idx ON library_publications (file_id) WHERE unpublished_at IS NULL AND file_id IS NOT NULL;
CREATE UNIQUE INDEX library_publications_active_folder_idx ON library_publications (folder_id) WHERE unpublished_at IS NULL AND folder_id IS NOT NULL;
CREATE INDEX library_publications_category_idx ON library_publications (category_id, published_at DESC) WHERE unpublished_at IS NULL;
CREATE INDEX library_publications_publisher_idx ON library_publications (published_by);

-- Views and downloads of public publications, kept for statistics. Anonymous visitors are not identified.
CREATE TABLE library_events (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  publication_id uuid NOT NULL REFERENCES library_publications(id) ON DELETE CASCADE,
  kind           text NOT NULL CHECK (kind IN ('view','download')),
  occurred_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX library_events_time_idx ON library_events (occurred_at);
CREATE INDEX library_events_publication_idx ON library_events (publication_id, occurred_at);
