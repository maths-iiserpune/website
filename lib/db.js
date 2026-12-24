/**
 * lib/db.js — all D1 access and business logic for the public read API.
 *
 * Rules enforced here:
 *   - Every SQL statement is parameterized with `.prepare(...).bind(...)`.
 *     No user input is ever interpolated into SQL text; optional filters are
 *     built as static fragments with `?` placeholders.
 *   - Public reads ALWAYS filter `is_draft = 0` for events and talks.
 *     Event sessions are only returned for a published parent event.
 *   - Rows are mapped to plain JSON objects; asset refs are resolved through
 *     lib/storage.js into URL strings (or null) and the raw provider/ref
 *     columns are not exposed.
 *
 * UNTRUSTED CONTENT CONTRACT (read before writing any renderer):
 *   - EVERY text field returned by this module is UNTRUSTED editorial/user
 *     input: `title`, `subtitle`, `name`, `role`, `blurb`, `speaker_name`,
 *     `speaker_affiliation`, `venue`, `cta_label`, `series_name`, `slug`,
 *     `url`, and every Markdown field (`summary_md`, `abstract_md`, `body_md`).
 *   - Every renderer MUST HTML-escape these values before inserting them into
 *     the DOM. Markdown fields MUST go through the escape-first pipeline in
 *     `public/js/math.js` (escape HTML entities first, then apply limited
 *     Markdown/KaTeX rendering) — never feed raw Markdown to `innerHTML` or to
 *     `renderMathInElement`.
 *   - This API NEVER HTML-escapes text: escaping here would be double-escaping
 *     once the renderer does its job (and would corrupt JSON API consumers).
 *   - `search()` `snippet` is the ONE exception with a special contract: it
 *     contains ONLY FTS5 `<mark>`/`</mark>` highlight tags emitted by
 *     `snippet(...)`. Renderers must escape the whole string first, then
 *     re-insert ONLY literal `<mark>`/`</mark>` tags (or, equivalently, use a
 *     whitelist sanitizer that permits nothing but those two tags).
 *
 * SEARCH INDEX CONTRACT:
 *   - `search_index` (see `migrations/0001_init.sql`) has NO `is_draft` column.
 *     Invariant: `search_index` MUST only ever contain rows derived from
 *     published (`is_draft = 0`) content. The index writer (Slice 5/6) owns
 *     this invariant and must delete/re-index on publish/unpublish; Slice 6
 *     must add a test proving drafts are absent from search results.
 *   - FTS5 `bm25()` / `snippet()` column indexes are positional and MUST match
 *     the `search_index` column order in `migrations/0001_init.sql`:
 *     (0) entity_type, (1) entity_id, (2) url, (3) year, (4) series,
 *     (5) title, (6) subtitle, (7) body.
 *
 * Dates: D1's `datetime('now')` is UTC (`YYYY-MM-DD HH:MM:SS`). Event/talk
 * date columns are ISO-like strings from editorial input. To compare safely
 * across months/days and timezones, the date-overlap logic lives in JS
 * (`computeEventStatus`) rather than SQL string comparisons; SQL only does
 * coarse filtering/ordering. See `listEvents` for how filters are applied.
 */

import { resolveAssets, safeExternalUrl } from './storage.js';

/* -------------------------------------------------------------------------- */
/* Small helpers                                                              */
/* -------------------------------------------------------------------------- */

/** Parse a date-ish string to a Date, or null when absent/unparseable. */
function toDate(value) {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (raw === '') return null;
  // Treat a bare `YYYY-MM-DD` as UTC midnight so results are timezone-stable.
  const candidate = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T00:00:00Z` : raw;
  const d = new Date(candidate);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Now as a datetime string suitable for comparisons against our own dates. */
export function nowIso() {
  return new Date().toISOString();
}

/**
 * Compute an event's status from starts_at / ends_at relative to `now`.
 *
 *   - `starts_at` and `ends_at` set and now within [starts_at, ends_at] -> ongoing
 *   - `starts_at` in the future (or only `starts_at` set and in future) -> upcoming
 *   - only `ends_at` set and in the future -> upcoming
 *   - otherwise (both missing, or both in the past) -> past
 *
 * If `starts_at` is null but `ends_at` is set and in the future: an event with
 * only an end date that has not passed is treated as `ongoing` if... we keep
 * it simple and predictable: `upcoming` (it has not finished yet).
 *
 * If only `starts_at` is set: now < starts_at -> upcoming, else past (an
 * open-ended event counts as past once its start has passed).
 */
export function computeEventStatus(startsAt, endsAt, now = new Date()) {
  const start = toDate(startsAt);
  const end = toDate(endsAt);
  const t = now.getTime();

  if (start && end) {
    if (t < start.getTime()) return 'upcoming';
    if (t <= end.getTime()) return 'ongoing';
    return 'past';
  }
  if (start) {
    return t < start.getTime() ? 'upcoming' : 'past';
  }
  if (end) {
    return t <= end.getTime() ? 'upcoming' : 'past';
  }
  // No dates at all: treat as an evergreen past entry (archival).
  return 'past';
}

/** Compare two optional date strings for sorting (ascending, nulls last). */
function compareDatesAsc(a, b) {
  const da = toDate(a);
  const db = toDate(b);
  if (da && db) return da.getTime() - db.getTime();
  if (da && !db) return -1;
  if (!da && db) return 1;
  return 0;
}

/** Compare two optional date strings for sorting (descending, nulls last). */
function compareDatesDesc(a, b) {
  const da = toDate(a);
  const db = toDate(b);
  if (da && db) return db.getTime() - da.getTime();
  if (da && !db) return -1;
  if (!da && db) return 1;
  return 0;
}

/** Current date as `YYYY-MM-DD` in UTC, for date-only column comparisons. */
function todayDateOnly(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

/** Escape `%`, `_`, and `\` for use inside a LIKE pattern with ESCAPE '\'. */
function escapeLike(term) {
  return term.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

/**
 * Map a raw event row (joined with series info) to the API shape.
 * UNTRUSTED: `title`, `summary_md`, `venue`, `series_name` are raw editorial
 * text and must be HTML-escaped by the renderer (see header contract).
 */
function mapEvent(row, now = new Date()) {
  if (!row) return null;
  const assets = resolveAssets(row, { poster: ['poster_provider', 'poster_ref'] });
  return {
    id: row.id,
    slug: row.slug,
    series_id: row.series_id ?? null,
    series_slug: row.series_slug ?? null,
    series_name: row.series_name ?? null,
    title: row.title,
    edition_year: row.edition_year,
    starts_at: row.starts_at ?? null,
    ends_at: row.ends_at ?? null,
    venue: row.venue ?? null,
    summary_md: row.summary_md ?? '',
    registration_url: safeExternalUrl(row.registration_url),
    poster_url: assets.poster,
    featured: Number(row.featured) ? 1 : 0,
    status: computeEventStatus(row.starts_at, row.ends_at, now),
    updated_at: row.updated_at ?? null,
  };
}

/**
 * Map a raw talk row (joined with series info) to the API shape.
 * UNTRUSTED: `title`, `speaker_name`, `speaker_affiliation`, `venue`,
 * `abstract_md`, `series_name` are raw editorial text and must be HTML-escaped
 * by the renderer (see header contract).
 */
function mapTalk(row) {
  if (!row) return null;
  const assets = resolveAssets(row, { slides: ['slides_provider', 'slides_ref'] });
  return {
    id: row.id,
    slug: row.slug,
    series_id: row.series_id ?? null,
    series_slug: row.series_slug ?? null,
    series_name: row.series_name ?? null,
    event_id: row.event_id ?? null,
    title: row.title,
    speaker_name: row.speaker_name,
    speaker_affiliation: row.speaker_affiliation ?? null,
    delivered_on: row.delivered_on ?? null,
    venue: row.venue ?? null,
    abstract_md: row.abstract_md ?? '',
    youtube_id: row.youtube_id ?? null,
    slides_url: assets.slides,
    updated_at: row.updated_at ?? null,
  };
}

/** Map a raw event_sessions row to the API shape. */
function mapSession(row) {
  if (!row) return null;
  const assets = resolveAssets(row, { slides: ['slides_provider', 'slides_ref'] });
  return {
    id: row.id,
    event_id: row.event_id,
    kind: row.kind,
    title: row.title,
    speaker_name: row.speaker_name ?? null,
    starts_at: row.starts_at ?? null,
    venue: row.venue ?? null,
    abstract_md: row.abstract_md ?? '',
    youtube_id: row.youtube_id ?? null,
    slides_url: assets.slides,
    sort_order: row.sort_order ?? 0,
  };
}

/**
 * Map a raw publication row to the API shape.
 * UNTRUSTED: `title`, `collection`, `kind` are raw editorial text and must be
 * HTML-escaped by the renderer (see header contract).
 */
function mapPublication(row) {
  if (!row) return null;
  const assets = resolveAssets(row, { file: ['file_provider', 'file_ref'] });
  return {
    id: row.id,
    collection: row.collection,
    year: row.year,
    kind: row.kind,
    title: row.title,
    file_url: assets.file,
    sort_order: row.sort_order ?? 0,
  };
}

/** Map a raw team_members row to the API shape. */
function mapTeamMember(row) {
  if (!row) return null;
  const assets = resolveAssets(row, { photo: ['photo_provider', 'photo_ref'] });
  return {
    id: row.id,
    academic_year: row.academic_year,
    is_current_year: Number(row.is_current_year) ? 1 : 0,
    name: row.name,
    role: row.role,
    category: row.category,
    blurb: row.blurb ?? '',
    photo_url: assets.photo,
    sort_order: row.sort_order ?? 0,
  };
}

/** Map an announcements row to the API shape. */
function mapAnnouncement(row) {
  if (!row) return null;
  return {
    id: row.id,
    title: row.title,
    body_md: row.body_md ?? '',
    cta_label: row.cta_label ?? null,
    cta_url: safeExternalUrl(row.cta_url),
    pinned: Number(row.pinned) ? 1 : 0,
    published_at: row.published_at ?? null,
    expires_at: row.expires_at ?? null,
  };
}

/** Base SELECT for events with a LEFT JOIN on their optional series. */
const EVENT_SELECT = `
  SELECT e.*, s.slug AS series_slug, s.name AS series_name
  FROM events e
  LEFT JOIN event_series s ON s.id = e.series_id
`;

/** Base SELECT for talks with a LEFT JOIN on their optional series. */
const TALK_SELECT = `
  SELECT t.*, ts.slug AS series_slug, ts.name AS series_name
  FROM talks t
  LEFT JOIN talk_series ts ON ts.id = t.series_id
`;

/* -------------------------------------------------------------------------- */
/* Filters / reference data                                                   */
/* -------------------------------------------------------------------------- */

/** List event series with optional published-event counts. Public. */
export async function listEventSeries(db) {
  const { results } = await db
    .prepare(
      `SELECT s.id, s.slug, s.name, s.cadence, s.blurb, s.sort_order,
              (SELECT COUNT(*) FROM events e WHERE e.series_id = s.id AND e.is_draft = 0) AS event_count
       FROM event_series s
       ORDER BY s.sort_order ASC, s.name ASC`
    )
    .all();
  return { items: (results || []).map((r) => ({ ...r })) };
}

/** List talk series with optional published-talk counts. Public. */
export async function listTalkSeries(db) {
  const { results } = await db
    .prepare(
      `SELECT s.id, s.slug, s.name, s.blurb, s.sort_order,
              (SELECT COUNT(*) FROM talks t WHERE t.series_id = s.id AND t.is_draft = 0) AS talk_count
       FROM talk_series s
       ORDER BY s.sort_order ASC, s.name ASC`
    )
    .all();
  return { items: (results || []).map((r) => ({ ...r })) };
}

/* -------------------------------------------------------------------------- */
/* Events                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Public events list with optional filters.
 *
 * @param {D1Database} db
 * @param {{series?: string | null, year?: number | null, status?: string | null}} [filters]
 * @returns {Promise<{items: object[]}>}
 */
export async function listEvents(db, filters = {}) {
  const { series = null, year = null, status = null } = filters;
  const now = new Date();
  const clauses = ['e.is_draft = 0'];
  const binds = [];

  if (series) {
    clauses.push('s.slug = ?');
    binds.push(series);
  }
  if (year !== null && year !== undefined) {
    clauses.push('e.edition_year = ?');
    binds.push(year);
  }

  const sql = `${EVENT_SELECT} WHERE ${clauses.join(' AND ')} ORDER BY e.edition_year DESC, e.starts_at DESC`;
  const stmt = binds.length ? db.prepare(sql).bind(...binds) : db.prepare(sql);
  const { results } = await stmt.all();

  let items = (results || []).map((row) => mapEvent(row, now));

  // Status is time-relative, so it is computed in JS then filtered/sorted here.
  if (status) {
    items = items.filter((item) => item.status === status);
  }

  const statusRank = { ongoing: 0, upcoming: 1, past: 2 };
  items.sort((a, b) => {
    const byStatus = (statusRank[a.status] ?? 3) - (statusRank[b.status] ?? 3);
    if (byStatus !== 0) return byStatus;
    if (a.status === 'past') {
      // Most recent past events first.
      return compareDatesDesc(a.starts_at, b.starts_at) || compareDatesDesc(a.ends_at, b.ends_at);
    }
    // Ongoing/upcoming: soonest first.
    return compareDatesAsc(a.starts_at, b.starts_at) || compareDatesAsc(a.ends_at, b.ends_at);
  });

  return { items };
}

/**
 * Public event detail by slug, including ordered sessions.
 * Returns null when the event does not exist or is a draft.
 */
export async function getEventBySlug(db, slug) {
  const row = await db
    .prepare(`${EVENT_SELECT} WHERE e.slug = ? AND e.is_draft = 0 LIMIT 1`)
    .bind(slug)
    .first();
  if (!row) return null;

  const event = mapEvent(row);
  const { results } = await db
    .prepare(
      `SELECT * FROM event_sessions
       WHERE event_id = ?
       ORDER BY sort_order ASC, starts_at ASC, id ASC`
    )
    .bind(row.id)
    .all();

  return { ...event, sessions: (results || []).map(mapSession) };
}

/* -------------------------------------------------------------------------- */
/* Talks                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Public talks list with optional filters.
 *
 * @param {D1Database} db
 * @param {{series?: string | null, year?: number | null, q?: string | null}} [filters]
 * @returns {Promise<{items: object[]}>}
 */
export async function listTalks(db, filters = {}) {
  const { series = null, year = null, q = null } = filters;
  const clauses = ['t.is_draft = 0'];
  const binds = [];

  if (series) {
    clauses.push('ts.slug = ?');
    binds.push(series);
  }
  if (year !== null && year !== undefined) {
    clauses.push("substr(t.delivered_on, 1, 4) = ?");
    binds.push(String(year));
  }
  if (q) {
    const pattern = `%${escapeLike(q)}%`;
    clauses.push(
      "(t.title LIKE ? ESCAPE '\\' OR t.speaker_name LIKE ? ESCAPE '\\' OR t.abstract_md LIKE ? ESCAPE '\\')"
    );
    binds.push(pattern, pattern, pattern);
  }

  const sql = `${TALK_SELECT} WHERE ${clauses.join(' AND ')} ORDER BY (t.delivered_on IS NULL) ASC, t.delivered_on DESC, t.id DESC`;
  const stmt = binds.length ? db.prepare(sql).bind(...binds) : db.prepare(sql);
  const { results } = await stmt.all();

  return { items: (results || []).map(mapTalk) };
}

/**
 * Public talk detail by slug. Returns null when missing or draft.
 */
export async function getTalkBySlug(db, slug) {
  const row = await db
    .prepare(`${TALK_SELECT} WHERE t.slug = ? AND t.is_draft = 0 LIMIT 1`)
    .bind(slug)
    .first();
  if (!row) return null;
  return mapTalk(row);
}

/* -------------------------------------------------------------------------- */
/* Publications                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Public publications list, optionally filtered by collection and/or year.
 * Ordered newest-first within a collection.
 */
export async function listPublications(db, filters = {}) {
  const { collection = null, year = null } = filters;
  const clauses = [];
  const binds = [];

  if (collection) {
    clauses.push('collection = ?');
    binds.push(collection);
  }
  if (year !== null && year !== undefined) {
    clauses.push('year = ?');
    binds.push(year);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const stmt = binds.length
    ? db
        .prepare(`SELECT * FROM publications ${where} ORDER BY year DESC, collection ASC, sort_order ASC, id ASC`)
        .bind(...binds)
    : db.prepare(`SELECT * FROM publications ${where} ORDER BY year DESC, collection ASC, sort_order ASC, id ASC`);

  const { results } = await stmt.all();
  return { items: (results || []).map(mapPublication) };
}

/* -------------------------------------------------------------------------- */
/* Team                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * Public team roster.
 *
 * If `year` is provided it is an academic year string like `2024-25`. When it
 * is omitted, the current-year roster is returned if any member is flagged
 * `is_current_year = 1`, otherwise the most recent academic year present.
 */
export async function listTeam(db, filters = {}) {
  const { year = null } = filters;

  let academicYear = year;
  if (!academicYear) {
    const current = await db
      .prepare(
        `SELECT academic_year FROM team_members
         WHERE is_current_year = 1
         ORDER BY academic_year DESC LIMIT 1`
      )
      .first();
    if (current && current.academic_year) {
      academicYear = current.academic_year;
    } else {
      const latest = await db
        .prepare('SELECT academic_year FROM team_members ORDER BY academic_year DESC LIMIT 1')
        .first();
      academicYear = latest ? latest.academic_year : null;
    }
  }

  if (!academicYear) {
    return { academic_year: null, is_current_year: false, items: [] };
  }

  const { results } = await db
    .prepare(
      `SELECT * FROM team_members
       WHERE academic_year = ?
       ORDER BY (category = 'core') DESC, sort_order ASC, id ASC`
    )
    .bind(academicYear)
    .all();

  const items = (results || []).map(mapTeamMember);
  return {
    academic_year: academicYear,
    is_current_year: items.some((m) => m.is_current_year === 1),
    items,
  };
}

/* -------------------------------------------------------------------------- */
/* Home                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * Everything the home page needs in a single call:
 *   - announcements: published (published_at not in the future), pinned first,
 *     unexpired (expires_at null or > now)
 *   - events: a few ongoing/upcoming, then a few recent past
 *   - talks: a few upcoming... (talks have delivered_on only) -> recent talks
 *   - publications: a few latest
 *   - settings: key/value map from site_settings (e.g. axiomathica registration)
 *
 * Invariant note: `announcements` has NO `is_draft` column
 * (see `migrations/0001_init.sql`). Scheduling is expressed via `published_at`
 * / `expires_at` only; the publish-time guard below is the sole gate. Revisit
 * and add a real draft column in Slice 5 if draft announcements are needed.
 */
export async function getHomeData(db) {
  const now = new Date();
  const nowSql = now.toISOString().replace('T', ' ').slice(0, 19);

  const announcementsStmt = db
    .prepare(
      `SELECT * FROM announcements
       WHERE datetime(published_at) <= datetime(?)
         AND (expires_at IS NULL OR expires_at = '' OR datetime(expires_at) > datetime(?))
       ORDER BY pinned DESC, datetime(published_at) DESC, id DESC
       LIMIT 5`
    )
    .bind(nowSql, nowSql);

  const eventsStmt = db.prepare(
    `${EVENT_SELECT} WHERE e.is_draft = 0 ORDER BY e.edition_year DESC, e.starts_at DESC LIMIT 60`
  );
  const talksStmt = db.prepare(
    `${TALK_SELECT} WHERE t.is_draft = 0 ORDER BY (t.delivered_on IS NULL) ASC, t.delivered_on DESC, t.id DESC LIMIT 6`
  );
  const pubsStmt = db.prepare(
    `SELECT * FROM publications ORDER BY year DESC, collection ASC, sort_order ASC, id ASC LIMIT 4`
  );
  const settingsStmt = db.prepare(`SELECT key, value FROM site_settings`);

  const [annRes, evRes, talkRes, pubRes, setRes] = await db.batch([
    announcementsStmt,
    eventsStmt,
    talksStmt,
    pubsStmt,
    settingsStmt,
  ]);

  const announcements = (annRes.results || []).map(mapAnnouncement);

  const allEvents = (evRes.results || []).map((row) => mapEvent(row, now));
  const activeEvents = allEvents
    .filter((e) => e.status === 'ongoing' || e.status === 'upcoming')
    .sort((a, b) => {
      const rank = { ongoing: 0, upcoming: 1 };
      const byStatus = (rank[a.status] ?? 2) - (rank[b.status] ?? 2);
      if (byStatus !== 0) return byStatus;
      return compareDatesAsc(a.starts_at, b.starts_at) || compareDatesAsc(a.ends_at, b.ends_at);
    });
  const pastEvents = allEvents
    .filter((e) => e.status === 'past')
    .sort((a, b) => compareDatesDesc(a.starts_at, b.starts_at) || compareDatesDesc(a.ends_at, b.ends_at));

  const talks = (talkRes.results || []).map(mapTalk);
  const publications = (pubRes.results || []).map(mapPublication);

  // Null-prototype map: DB-controlled setting keys can never collide with
  // Object.prototype (`__proto__`, `constructor`, …).
  const settings = Object.create(null);
  for (const row of setRes.results || []) {
    if (row && typeof row.key === 'string') settings[row.key] = row.value;
  }

  return {
    announcements,
    events: {
      upcoming: activeEvents.slice(0, 3),
      recent: pastEvents.slice(0, 3),
    },
    talks: {
      recent: talks.slice(0, 6),
    },
    publications,
    settings,
  };
}

/* -------------------------------------------------------------------------- */
/* Search (FTS5)                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Sanitize raw user text into an FTS5 MATCH expression made only of quoted
 * prefix tokens joined by spaces (implicit AND in FTS5).
 *
 * - Strips all FTS5 syntax characters (`"`, `*`, `(`, `)`, `:`, `^`, `-`, `+`,
 *   `NEAR`, `AND`, `OR`, `NOT`, column filters) by splitting on non-word chars.
 * - Keeps Unicode letters/digits (so `Pólya`, `π` work via unicode61).
 * - Each token is quoted and suffixed with `*` for prefix matching.
 * - Returns null when no usable token remains (caller returns empty list).
 *
 * @param {string | null | undefined} rawQuery
 * @returns {string | null}
 */
export function buildFtsQuery(rawQuery) {
  if (typeof rawQuery !== 'string') return null;
  // Normalize and split into tokens of letters/digits (Unicode-aware).
  const tokens = rawQuery
    .normalize('NFKC')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((tok) => tok.length > 0)
    .slice(0, 8); // cap term count to keep queries bounded
  if (tokens.length === 0) return null;
  // Quote each token (doubling embedded quotes is defensive; tokens cannot
  // contain quotes after the split above) and add prefix wildcard.
  return tokens.map((tok) => `"${tok.replace(/"/g, '""')}"*`).join(' ');
}

const SEARCH_LIMIT_DEFAULT = 30;
const SEARCH_LIMIT_MAX = 50;

/**
 * Full-text search over `search_index`.
 *
 * Contracts (see module header for full detail):
 *   - `snippet` / `body` returned by FTS5 `snippet(...)` carries ONLY
 *     `<mark>`/`</mark>` highlight tags around matched tokens. It is UNTRUSTED
 *     text plus those two tags: renderers MUST HTML-escape it and then
 *     re-insert only `<mark>`/`</mark>` (never assign raw to innerHTML).
 *   - `title`, `subtitle`, `url` are UNTRUSTED and must be escaped before
 *     rendering. No escaping happens here.
 *   - INVARIANT: `search_index` has no `is_draft` column and MUST only contain
 *     rows derived from `is_draft = 0` content. The writer (Slice 5/6) must
 *     uphold this; Slice 6 must test that drafts never appear in results.
 *   - `bm25()`/`snippet()` column indices are positional and match the
 *     `search_index` column order in `migrations/0001_init.sql`:
 *     (entity_type, entity_id, url, year, series, title, subtitle, body).
 *
 * @param {D1Database} db
 * @param {{q?: string | null, type?: string | null, year?: number | null, series?: string | null, limit?: number}} params
 * @returns {Promise<{items: Array<{entity_type: string, title: string, subtitle: string, snippet: string, url: string, year: string | null, series: string | null}>}>}
 */
export async function search(db, params = {}) {
  const { q = null, type = null, year = null, series = null, limit = SEARCH_LIMIT_DEFAULT } = params;
  const match = buildFtsQuery(q);
  if (!match) return { items: [] };

  const safeLimit = Math.min(Math.max(Number.isInteger(limit) ? limit : SEARCH_LIMIT_DEFAULT, 1), SEARCH_LIMIT_MAX);

  const clauses = ['search_index MATCH ?'];
  const binds = [match];

  if (type) {
    clauses.push('lower(trim(entity_type)) = ?');
    binds.push(type);
  }
  if (year !== null && year !== undefined) {
    // year is UNINDEXED and may have been stored as integer or text; compare as text.
    clauses.push('CAST(year AS TEXT) = ?');
    binds.push(String(year));
  }
  if (series) {
    clauses.push('lower(trim(series)) = lower(trim(?))');
    binds.push(series);
  }

  // bm25 weights: entity_type, entity_id, url, year, series, title, subtitle, body.
  // Unindexed columns get weight 0; title/subtitle rank above body.
  // `bm25()` is used only in ORDER BY (not selected) to keep the payload small.
  const sql = `
    SELECT entity_type, entity_id, url, year, series, title, subtitle,
           snippet(search_index, -1, '<mark>', '</mark>', '…', 24) AS body
    FROM search_index
    WHERE ${clauses.join(' AND ')}
    ORDER BY bm25(search_index, 0.0, 0.0, 0.0, 0.0, 0.0, 5.0, 2.0, 1.0) ASC
    LIMIT ?
  `;
  binds.push(safeLimit);

  const { results } = await db.prepare(sql).bind(...binds).all();

  const items = (results || []).map((row) => {
    const snippetText = String(row.body ?? '').trim();
    const fallback = String(row.subtitle ?? '').trim() || String(row.title ?? '').trim();
    return {
      entity_type: String(row.entity_type ?? ''),
      title: String(row.title ?? ''),
      subtitle: String(row.subtitle ?? ''),
      snippet: snippetText !== '' ? snippetText : fallback,
      url: String(row.url ?? ''),
      year: row.year === null || row.year === undefined ? null : String(row.year),
      series: row.series === null || row.series === undefined || row.series === '' ? null : String(row.series),
    };
  });

  return { items };
}

/* -------------------------------------------------------------------------- */
/* Sitemap                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Published slugs + updated timestamps for detail URLs in sitemap.xml.
 * Only `is_draft = 0` rows are included.
 * @returns {Promise<{events: Array<{slug: string, updated_at: string | null}>, talks: Array<{slug: string, updated_at: string | null}>}>}
 */
export async function listSitemapEntries(db) {
  const [evRes, talkRes] = await db.batch([
    db.prepare('SELECT slug, updated_at FROM events WHERE is_draft = 0 ORDER BY id ASC'),
    db.prepare('SELECT slug, updated_at FROM talks WHERE is_draft = 0 ORDER BY id ASC'),
  ]);
  return {
    events: (evRes.results || []).map((r) => ({ slug: r.slug, updated_at: r.updated_at ?? null })),
    talks: (talkRes.results || []).map((r) => ({ slug: r.slug, updated_at: r.updated_at ?? null })),
  };
}
