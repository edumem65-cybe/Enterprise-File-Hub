-- Public library (v2).
-- Publication categories are a separate tree from user folders. Depth is unlimited (self-reference).
-- Only the super admin defines and changes categories. Users only choose a category when publishing.
-- Publishing a folder keeps its internal structure (subfolders and files) under the chosen category.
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
-- Exactly one of file_id / folder_id is set. A folder publication mirrors its subtree (clean, active files only).
CREATE TABLE library_publications (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id     uuid NOT NULL REFERENCES library_categories(id) ON DELETE RESTRICT,
  file_id         uuid REFERENCES files(id) ON DELETE CASCADE,
  folder_id       uuid REFERENCES folders(id) ON DELETE CASCADE,
  published_by    uuid NOT NULL REFERENCES users(id),
  published_at    timestamptz NOT NULL DEFAULT now(),
  unpublished_at  timestamptz,
  unpublished_by  uuid REFERENCES users(id),
  CONSTRAINT library_publications_one_target CHECK ((file_id IS NULL) <> (folder_id IS NULL))
);

CREATE UNIQUE INDEX library_publications_active_file_idx ON library_publications (file_id) WHERE unpublished_at IS NULL AND file_id IS NOT NULL;
CREATE UNIQUE INDEX library_publications_active_folder_idx ON library_publications (folder_id) WHERE unpublished_at IS NULL AND folder_id IS NOT NULL;
CREATE INDEX library_publications_category_idx ON library_publications (category_id, published_at DESC) WHERE unpublished_at IS NULL;
