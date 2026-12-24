-- ============================================================================
-- 0002_audit_slice5_remediation.sql
-- ============================================================================
-- Milestone 3 Slice 5 audit remediation (two schema-level fixes).
--
-- ── M2: bind admin sessions to the current ADMIN_PASSWORD ───────────────────
-- `admin_sessions.pw_fingerprint` stores SHA-256 hex of `'pw:v1:' +
-- ADMIN_PASSWORD` (the password itself is NEVER stored). `lib/auth.js`:
--   - writes it in createSession(),
--   - compares it in constant time in validateSession(),
--   - deletes + rejects the session when the stored fingerprint is NULL
--     (pre-existing legacy rows) or differs from the env value (password
--     rotated, or ADMIN_PASSWORD unset -> fail closed).
-- Rows that pre-date this migration keep NULL, which is treated as invalid and
-- pruned on next use, so existing admins simply sign in again.
--
-- ── L8: allow an announcement's `published_at` to be cleared ────────────────
-- 0001_init.sql declared `published_at TEXT NOT NULL`, so an explicit
-- `published_at: null` on PUT was silently dropped by `COALESCE(?, published_at)`
-- and a scheduled announcement could never be un-published. SQLite cannot drop
-- a NOT NULL constraint in place, so `announcements` is rebuilt with
-- `published_at` nullable (same `DEFAULT (datetime('now'))` for inserts that
-- omit it). Nothing has a foreign key to `announcements` and it carries no
-- indexes, so the standard create/copy/drop/rename sequence is safe.
--
-- Semantics after this migration:
--   - published_at NULL -> unpublished/hidden. Public reads gate on
--     `datetime(published_at) <= datetime(now)`, and `datetime(NULL)` is NULL so
--     the predicate never matches.
--   - POST /api/admin/announcements still defaults to `datetime('now')` when
--     published_at is omitted/null (COALESCE in the INSERT).
--   - PUT/PATCH keeps the stored value when the key is omitted, and writes SQL
--     NULL when it is explicitly `null`/"" (`expires_at` follows the same rule).
--   - Existing rows (ids, pinned, timestamps) are copied verbatim; the
--     AUTOINCREMENT sqlite_sequence value follows the rename.
-- ============================================================================

-- M2 ------------------------------------------------------------------------
ALTER TABLE admin_sessions ADD COLUMN pw_fingerprint TEXT;

-- L8 ------------------------------------------------------------------------
CREATE TABLE announcements_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  body_md TEXT NOT NULL DEFAULT '',
  cta_label TEXT,
  cta_url TEXT,
  pinned INTEGER NOT NULL DEFAULT 0,
  published_at TEXT DEFAULT (datetime('now')),
  expires_at TEXT
);

INSERT INTO announcements_new (id, title, body_md, cta_label, cta_url, pinned, published_at, expires_at)
SELECT id, title, body_md, cta_label, cta_url, pinned, published_at, expires_at FROM announcements;

DROP TABLE announcements;

ALTER TABLE announcements_new RENAME TO announcements;
