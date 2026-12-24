PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS event_series (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  cadence TEXT,
  blurb TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  series_id INTEGER REFERENCES event_series(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  edition_year INTEGER NOT NULL,
  starts_at TEXT,
  ends_at TEXT,
  venue TEXT,
  summary_md TEXT NOT NULL DEFAULT '',
  registration_url TEXT,
  poster_provider TEXT CHECK (poster_provider IN ('external', 'static', 'r2')),
  poster_ref TEXT,
  featured INTEGER NOT NULL DEFAULT 0,
  is_draft INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS event_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'talk',
  title TEXT NOT NULL,
  speaker_name TEXT,
  starts_at TEXT,
  venue TEXT,
  abstract_md TEXT NOT NULL DEFAULT '',
  youtube_id TEXT,
  slides_provider TEXT CHECK (slides_provider IN ('external', 'static', 'r2')),
  slides_ref TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS talk_series (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  blurb TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS talks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  series_id INTEGER REFERENCES talk_series(id) ON DELETE SET NULL,
  event_id INTEGER REFERENCES events(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  speaker_name TEXT NOT NULL,
  speaker_affiliation TEXT,
  delivered_on TEXT,
  venue TEXT,
  abstract_md TEXT NOT NULL DEFAULT '',
  youtube_id TEXT,
  slides_provider TEXT CHECK (slides_provider IN ('external', 'static', 'r2')),
  slides_ref TEXT,
  is_draft INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS publications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  collection TEXT NOT NULL CHECK (collection IN ('mathzine', 'axiomathica')),
  year INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('issue', 'question', 'solutions', 'sample')),
  title TEXT NOT NULL,
  file_provider TEXT NOT NULL CHECK (file_provider IN ('external', 'static', 'r2')),
  file_ref TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS team_members (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  academic_year TEXT NOT NULL,
  is_current_year INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL,
  role TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'core',
  blurb TEXT NOT NULL DEFAULT '',
  photo_provider TEXT CHECK (photo_provider IN ('external', 'static', 'r2')),
  photo_ref TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS announcements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  body_md TEXT NOT NULL DEFAULT '',
  cta_label TEXT,
  cta_url TEXT,
  pinned INTEGER NOT NULL DEFAULT 0,
  published_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT
);

CREATE TABLE IF NOT EXISTS site_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS admin_sessions (
  token_hash TEXT PRIMARY KEY,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS login_attempts (
  ip TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 0,
  window_start TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Unified full-text search index for /search
CREATE VIRTUAL TABLE IF NOT EXISTS search_index USING fts5(
  entity_type UNINDEXED,
  entity_id UNINDEXED,
  url UNINDEXED,
  year UNINDEXED,
  series UNINDEXED,
  title,
  subtitle,
  body,
  tokenize = 'porter unicode61'
);

CREATE INDEX IF NOT EXISTS idx_events_year ON events(edition_year DESC, starts_at DESC);
CREATE INDEX IF NOT EXISTS idx_talks_date ON talks(delivered_on DESC);
CREATE INDEX IF NOT EXISTS idx_talks_series ON talks(series_id);
CREATE INDEX IF NOT EXISTS idx_team_year ON team_members(academic_year, sort_order);
CREATE INDEX IF NOT EXISTS idx_publications_col ON publications(collection, year DESC);
CREATE INDEX IF NOT EXISTS idx_sessions_event ON event_sessions(event_id, sort_order);
