-- Initial schema for the AR card platform.
--
-- `characters.owner_token_hash` replaces a user id until account support lands:
-- the owner proves ownership with an unguessable token instead of a session.

CREATE TABLE assets (
  id TEXT PRIMARY KEY,
  purpose TEXT NOT NULL,
  mime TEXT NOT NULL,
  byte_size INTEGER NOT NULL,
  width INTEGER,
  height INTEGER,
  storage_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);

CREATE TABLE characters (
  id TEXT PRIMARY KEY,
  owner_token_hash TEXT NOT NULL,
  display_name TEXT,
  status TEXT NOT NULL,
  visibility TEXT NOT NULL DEFAULT 'private',
  original_asset_id TEXT NOT NULL REFERENCES assets(id),
  cutout_asset_id TEXT REFERENCES assets(id),
  preview_asset_id TEXT REFERENCES assets(id),
  published_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

-- The Home feed only reads published, non-deleted characters in a deterministic
-- order, so the partial index covers exactly that query.
CREATE INDEX characters_recent_idx
  ON characters (published_at DESC, id DESC)
  WHERE visibility = 'published' AND status = 'published' AND deleted_at IS NULL;

CREATE TABLE cards (
  id TEXT PRIMARY KEY,
  character_id TEXT NOT NULL REFERENCES characters(id),
  template_id TEXT NOT NULL,
  marker_dictionary TEXT NOT NULL,
  marker_id INTEGER NOT NULL,
  marker_size_mm REAL NOT NULL,
  print_asset_id TEXT REFERENCES assets(id),
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  -- Marker IDs are a finite resource of the ArUco dictionary: the same ID must
  -- never point at two different cards.
  UNIQUE (marker_dictionary, marker_id)
);

CREATE TABLE jobs (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  character_id TEXT REFERENCES characters(id),
  status TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  error_code TEXT,
  error_message TEXT,
  input_asset_id TEXT REFERENCES assets(id),
  output_asset_id TEXT REFERENCES assets(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX jobs_status_idx ON jobs (status);

CREATE TABLE templates (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  version TEXT NOT NULL,
  asset_keys TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);
