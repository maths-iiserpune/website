/**
 * lib/search-index.js — keep the FTS5 `search_index` in sync with published
 * content. Owned by the admin write path (Slice 5) and usable by seeding
 * verification (Slice 6).
 *
 * `search_index` column order (positional; MUST match migrations/0001_init.sql):
 *   (0) entity_type UNINDEXED
 *   (1) entity_id   UNINDEXED
 *   (2) url         UNINDEXED
 *   (3) year        UNINDEXED
 *   (4) series      UNINDEXED
 *   (5) title
 *   (6) subtitle
 *   (7) body
 *
 * INVARIANT: ONLY published rows belong in the index.
 *   - events / talks: rows with `is_draft = 0` only; a draft has its index row
 *     deleted on save (syncSearchIndex recomputes from source and deletes).
 *   - publications / team_members have no draft flag and are always indexed.
 *   - announcements are intentionally NOT indexed (search covers only
 *     published, evergreen content pages: events, talks, publications, team).
 *
 * Entity conventions:
 *   event      -> url `/events/<slug>`, year edition_year, series series.slug
 *   talk       -> url `/talks/<slug>`, year = 4-digit year of delivered_on,
 *                 series talk_series.slug
 *   publication-> url `/mathzine` (collection=mathzine) or `/axiomathica`,
 *                 year, series = collection
 *   team       -> url `/about?year=<academic_year>`, year = first 4 digits of
 *                 academic_year, series = 'team'
 *   page       -> static content pages (exactly 7 canonical rows defined in
 *                 STATIC_PAGE_ROWS, matching seed/seed.sql: entity_id =
 *                 'home' | 'about' | 'events' | 'talks' | 'axiomathica' |
 *                 'mathzine' | 'search'). Owned EXCLUSIVELY by
 *                 rebuildSearchIndex(); syncSearchIndex/deleteSearchIndexEntry
 *                 reject 'page' so a content write can never remove them.
 *
 * All statements are parameterized; writes are batched with db.batch()
 * (D1 runs a batch as a single SQLite transaction: all-or-nothing).
 *
 * Exports:
 *   - ENTITY_TYPES (all readable types, incl. 'page')
 *   - WRITABLE_ENTITY_TYPES ('event' | 'talk' | 'publication' | 'team')
 *   - searchIndexDeleteStmt(db, entityType, entityId) — bound DELETE stmt
 *   - deleteSearchIndexEntry(db, entityType, entityId)
 *   - syncSearchIndex(db, entityType, entityId)
 *   - rebuildSearchIndex(db)
 */
import { safeExternalUrl } from './storage.js';

export const ENTITY_TYPES = Object.freeze(['event', 'talk', 'publication', 'team', 'page']);

/** Entity types accepted by syncSearchIndex / deleteSearchIndexEntry. */
export const WRITABLE_ENTITY_TYPES = Object.freeze(['event', 'talk', 'publication', 'team']);

const BODY_MAX_CHARS = 8000;
const SUBTITLE_MAX_CHARS = 300;

/**
 * Canonical static `entity_type='page'` rows (mirrors seed/seed.sql lines
 * 492-498). This list is AUTHORITATIVE: rebuildSearchIndex() always writes
 * exactly these 7 page rows and never preserves arbitrary/stale page rows
 * found in the index. Shape matches the `search_index` column order in
 * migrations/0001_init.sql.
 */
const STATIC_PAGE_ROWS = Object.freeze([
  {
    entity_type: 'page',
    entity_id: 'home',
    url: '/',
    year: null,
    series: null,
    title: 'Maths Club IISER Pune',
    subtitle: 'Home',
    body: 'Maths Club at IISER Pune — events, talks, Axiomathica, Mathzine, and the team. Pi-Week, π-Day, May 12 Initiative, Integration Bee, MS Talk Series and Pólya Collective talks.',
  },
  {
    entity_type: 'page',
    entity_id: 'about',
    url: '/about',
    year: null,
    series: null,
    title: 'About the Maths Club',
    subtitle: 'Team, academic year rosters and contact',
    body: 'About the Maths Club at IISER Pune, team rosters by academic year 2022-23, 2023-24 and 2024-25, club and faculty coordinators, and contact emails.',
  },
  {
    entity_type: 'page',
    entity_id: 'events',
    url: '/events',
    year: null,
    series: null,
    title: 'Events',
    subtitle: 'Pi-Week / π-Day, May 12 Initiative, Integration Bee, Sudoku Contest',
    body: 'Maths Club events including Pi-Week and π-Day, the May 12 Initiative, Integration Bee, and the Sudoku Contest.',
  },
  {
    entity_type: 'page',
    entity_id: 'talks',
    url: '/talks',
    year: null,
    series: null,
    title: 'Talks',
    subtitle: "Student Talks, Let's Talk Math, MS Talk Series, π-Day Talks, Professor Talks, Pólya Collective Talks",
    body: "Archive of Maths Club talks: Student Talks, Let's Talk Math, the MS Talk Series, π-Day Talks, Professor Talks, and Pólya Collective Talks.",
  },
  {
    entity_type: 'page',
    entity_id: 'axiomathica',
    url: '/axiomathica',
    year: null,
    series: null,
    title: 'Axiomathica',
    subtitle: 'Inter-college mathematics contest',
    body: 'Axiomathica mathematics contest question papers, solutions, sample paper, registration and exam details.',
  },
  {
    entity_type: 'page',
    entity_id: 'mathzine',
    url: '/mathzine',
    year: null,
    series: null,
    title: 'Mathzine',
    subtitle: 'Maths Club magazine',
    body: 'Mathzine, the Maths Club magazine — issues from 2018, 2019 and 2023 as downloadable PDFs.',
  },
  {
    entity_type: 'page',
    entity_id: 'search',
    url: '/search',
    year: null,
    series: null,
    title: 'Search',
    subtitle: 'Search events, talks, publications, team and pages',
    body: 'Search the Maths Club archive across events, talks, publications, team members and pages.',
  },
]);

/* -------------------------------------------------------------------------- */
/* Text helpers                                                               */
/* -------------------------------------------------------------------------- */

function cleanText(value) {
  if (value === null || value === undefined) return '';
  return String(value).replace(/\s+/g, ' ').trim();
}

function clampText(value, max) {
  const text = cleanText(value);
  if (text.length <= max) return text;
  return text.slice(0, max).trim();
}

function joinParts(parts) {
  return clampText(
    parts
      .map((p) => cleanText(p))
      .filter((p) => p !== '')
      .join(' '),
    BODY_MAX_CHARS
  );
}

/** First 4 digits of a date/year-ish string, or null when absent. */
function yearFromDate(value) {
  if (typeof value !== 'string') return null;
  const m = /(?:^|\D)((?:19|20)\d{2})(?:\D|$)/.exec(value.trim());
  return m ? m[1] : null;
}

/** Year from an academic-year string like `2024-25` -> `2024`. */
function yearFromAcademicYear(value) {
  if (typeof value !== 'string') return null;
  const m = /^(\d{4})/.exec(value.trim());
  return m ? m[1] : null;
}

/* -------------------------------------------------------------------------- */
/* Row builders (return null when the entity is missing or unpublished)       */
/* -------------------------------------------------------------------------- */

async function buildEventRow(db, id) {
  const row = await db
    .prepare(
      `SELECT e.*, s.slug AS series_slug, s.name AS series_name
       FROM events e
       LEFT JOIN event_series s ON s.id = e.series_id
       WHERE e.id = ? LIMIT 1`
    )
    .bind(id)
    .first();
  if (!row) return null;
  if (Number(row.is_draft) !== 0) return null;

  const sessionsRes = await db
    .prepare(
      `SELECT title, speaker_name, venue, abstract_md
       FROM event_sessions
       WHERE event_id = ?
       ORDER BY sort_order ASC, id ASC`
    )
    .bind(id)
    .all();
  const sessions = sessionsRes.results || [];
  const body = joinParts([
    row.summary_md,
    row.venue,
    row.registration_url ? safeExternalUrl(row.registration_url) : '',
    ...sessions.map((s) =>
      [s.title, s.speaker_name, s.venue, s.abstract_md].filter(Boolean).join(' ')
    ),
  ]);
  return {
    entity_type: 'event',
    entity_id: String(id),
    url: `/events/${encodeURIComponent(row.slug)}`,
    year: row.edition_year !== null && row.edition_year !== undefined ? String(row.edition_year) : null,
    series: row.series_slug || null,
    title: clampText(row.title, 300),
    subtitle: clampText([row.series_name, row.venue].filter(Boolean).join(' · '), SUBTITLE_MAX_CHARS),
    body,
  };
}

async function buildTalkRow(db, id) {
  const row = await db
    .prepare(
      `SELECT t.*, ts.slug AS series_slug, ts.name AS series_name
       FROM talks t
       LEFT JOIN talk_series ts ON ts.id = t.series_id
       WHERE t.id = ? LIMIT 1`
    )
    .bind(id)
    .first();
  if (!row) return null;
  if (Number(row.is_draft) !== 0) return null;

  const body = joinParts([
    row.abstract_md,
    row.venue,
    row.speaker_affiliation,
  ]);
  return {
    entity_type: 'talk',
    entity_id: String(id),
    url: `/talks/${encodeURIComponent(row.slug)}`,
    year: yearFromDate(row.delivered_on),
    series: row.series_slug || null,
    title: clampText(row.title, 300),
    subtitle: clampText(
      [row.speaker_name, row.speaker_affiliation, row.series_name].filter(Boolean).join(' · '),
      SUBTITLE_MAX_CHARS
    ),
    body,
  };
}

async function buildPublicationRow(db, id) {
  const row = await db.prepare('SELECT * FROM publications WHERE id = ? LIMIT 1').bind(id).first();
  if (!row) return null;
  const url = row.collection === 'mathzine' ? '/mathzine' : '/axiomathica';
  return {
    entity_type: 'publication',
    entity_id: String(id),
    url,
    year: row.year !== null && row.year !== undefined ? String(row.year) : null,
    series: row.collection || null,
    title: clampText(row.title, 300),
    subtitle: clampText([row.collection, row.kind].filter(Boolean).join(' · '), SUBTITLE_MAX_CHARS),
    body: joinParts([row.title, row.kind, row.collection]),
  };
}

async function buildTeamRow(db, id) {
  const row = await db.prepare('SELECT * FROM team_members WHERE id = ? LIMIT 1').bind(id).first();
  if (!row) return null;
  return {
    entity_type: 'team',
    entity_id: String(id),
    url: `/about?year=${encodeURIComponent(row.academic_year)}`,
    year: yearFromAcademicYear(row.academic_year),
    series: 'team',
    title: clampText(row.name, 300),
    subtitle: clampText([row.role, row.academic_year].filter(Boolean).join(' · '), SUBTITLE_MAX_CHARS),
    body: joinParts([row.blurb, row.role, row.category, row.academic_year]),
  };
}

/**
 * Build the index row for one entity from the source tables.
 * Returns null when the entity no longer exists or is a draft.
 */
async function buildEntityRow(db, entityType, entityId) {
  switch (entityType) {
    case 'event':
      return buildEventRow(db, entityId);
    case 'talk':
      return buildTalkRow(db, entityId);
    case 'publication':
      return buildPublicationRow(db, entityId);
    case 'team':
      return buildTeamRow(db, entityId);
    default:
      return null;
  }
}

/* -------------------------------------------------------------------------- */
/* Index write helpers                                                        */
/* -------------------------------------------------------------------------- */

/**
 * Bound statement that removes an entity's `search_index` row.
 * Only writable types are accepted (`'page'` rows are owned by
 * rebuildSearchIndex()), so throwing on an unsupported type protects static
 * page rows. entity_id is an UNINDEXED FTS5 column; compare as text so
 * integer/text storage differences can never orphan a row.
 *
 * Exported so admin write handlers can fold a delete + index-row removal into
 * ONE `db.batch()` without duplicating the SQL predicate.
 * @param {D1Database} db
 * @param {string} entityType - 'event' | 'talk' | 'publication' | 'team'
 * @param {number|string} entityId
 */
export function searchIndexDeleteStmt(db, entityType, entityId) {
  assertWritableEntityType(entityType);
  return db
    .prepare('DELETE FROM search_index WHERE entity_type = ? AND CAST(entity_id AS TEXT) = ?')
    .bind(entityType, String(entityId));
}

function insertStmt(db, row) {
  return db
    .prepare(
      `INSERT INTO search_index
         (entity_type, entity_id, url, year, series, title, subtitle, body)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      row.entity_type,
      row.entity_id,
      row.url,
      row.year,
      row.series,
      row.title,
      row.subtitle,
      row.body
    );
}

/**
 * Guard for the admin write path. `page` rows are owned exclusively by
 * rebuildSearchIndex() (from STATIC_PAGE_ROWS), so content writes must never
 * sync or delete them.
 * @param {string} entityType
 */
function assertWritableEntityType(entityType) {
  if (!WRITABLE_ENTITY_TYPES.includes(entityType)) {
    throw new Error(
      `Unsupported search index entity type: ${String(entityType)} ` +
        `(writable types: ${WRITABLE_ENTITY_TYPES.join(', ')})`
    );
  }
}

/**
 * Remove an entity's row from the search index (no-op when absent).
 * Only writable types are accepted; `'page'` rows are owned by rebuildSearchIndex().
 * @param {D1Database} db
 * @param {string} entityType - 'event' | 'talk' | 'publication' | 'team'
 * @param {number|string} entityId
 */
export async function deleteSearchIndexEntry(db, entityType, entityId) {
  assertWritableEntityType(entityType);
  await searchIndexDeleteStmt(db, entityType, entityId).run();
}

/**
 * Recompute the search index row for one entity. Idempotent: deletes any
 * existing row, then inserts a fresh row only when the entity exists and is
 * published. Drafts and deleted entities end up with no index row.
 * Rejects `'page'` (and any other non-writable type): static page rows are
 * owned by rebuildSearchIndex() and must never be deleted by a content write.
 * @param {D1Database} db
 * @param {string} entityType - 'event' | 'talk' | 'publication' | 'team'
 * @param {number|string} entityId
 */
export async function syncSearchIndex(db, entityType, entityId) {
  assertWritableEntityType(entityType);
  const numericId = Number(entityId);
  if (!Number.isSafeInteger(numericId) || numericId <= 0) {
    // Nothing valid to sync; ensure no stale row remains for the raw value.
    await searchIndexDeleteStmt(db, entityType, entityId).run();
    return;
  }
  const row = await buildEntityRow(db, entityType, numericId);
  const statements = [searchIndexDeleteStmt(db, entityType, numericId)];
  if (row) statements.push(insertStmt(db, row));
  await db.batch(statements);
}

/** Read every indexable source row across all tables. */
async function collectAllRows(db) {
  const [eventsRes, talksRes, pubsRes, teamRes] = await db.batch([
    db.prepare(
      `SELECT e.id, e.slug, e.series_id, e.title, e.edition_year, e.venue,
              e.summary_md, e.registration_url, e.is_draft,
              s.slug AS series_slug, s.name AS series_name
       FROM events e
       LEFT JOIN event_series s ON s.id = e.series_id
       WHERE e.is_draft = 0`
    ),
    db.prepare(
      `SELECT t.id, t.slug, t.title, t.speaker_name, t.speaker_affiliation,
              t.delivered_on, t.venue, t.abstract_md, t.is_draft,
              ts.slug AS series_slug, ts.name AS series_name
       FROM talks t
       LEFT JOIN talk_series ts ON ts.id = t.series_id
       WHERE t.is_draft = 0`
    ),
    db.prepare('SELECT * FROM publications'),
    db.prepare('SELECT * FROM team_members'),
  ]);

  const events = eventsRes.results || [];
  const talks = talksRes.results || [];
  const publications = pubsRes.results || [];
  const team = teamRes.results || [];

  // Fetch all sessions for published events in one query.
  const sessionsByEvent = new Map();
  if (events.length > 0) {
    const { results } = await db
      .prepare(
        `SELECT es.event_id, es.title, es.speaker_name, es.venue, es.abstract_md
         FROM event_sessions es
         JOIN events e ON e.id = es.event_id
         WHERE e.is_draft = 0
         ORDER BY es.event_id ASC, es.sort_order ASC, es.id ASC`
      )
      .all();
    for (const s of results || []) {
      const key = Number(s.event_id);
      if (!sessionsByEvent.has(key)) sessionsByEvent.set(key, []);
      sessionsByEvent.get(key).push(s);
    }
  }

  const rows = [];
  for (const row of events) {
    const sessions = sessionsByEvent.get(Number(row.id)) || [];
    const body = joinParts([
      row.summary_md,
      row.venue,
      row.registration_url ? safeExternalUrl(row.registration_url) : '',
      ...sessions.map((s) =>
        [s.title, s.speaker_name, s.venue, s.abstract_md].filter(Boolean).join(' ')
      ),
    ]);
    rows.push({
      entity_type: 'event',
      entity_id: String(row.id),
      url: `/events/${encodeURIComponent(row.slug)}`,
      year: row.edition_year !== null && row.edition_year !== undefined ? String(row.edition_year) : null,
      series: row.series_slug || null,
      title: clampText(row.title, 300),
      subtitle: clampText([row.series_name, row.venue].filter(Boolean).join(' · '), SUBTITLE_MAX_CHARS),
      body,
    });
  }

  for (const row of talks) {
    rows.push({
      entity_type: 'talk',
      entity_id: String(row.id),
      url: `/talks/${encodeURIComponent(row.slug)}`,
      year: yearFromDate(row.delivered_on),
      series: row.series_slug || null,
      title: clampText(row.title, 300),
      subtitle: clampText(
        [row.speaker_name, row.speaker_affiliation, row.series_name].filter(Boolean).join(' · '),
        SUBTITLE_MAX_CHARS
      ),
      body: joinParts([row.abstract_md, row.venue, row.speaker_affiliation]),
    });
  }

  for (const row of publications) {
    const url = row.collection === 'mathzine' ? '/mathzine' : '/axiomathica';
    rows.push({
      entity_type: 'publication',
      entity_id: String(row.id),
      url,
      year: row.year !== null && row.year !== undefined ? String(row.year) : null,
      series: row.collection || null,
      title: clampText(row.title, 300),
      subtitle: clampText([row.collection, row.kind].filter(Boolean).join(' · '), SUBTITLE_MAX_CHARS),
      body: joinParts([row.title, row.kind, row.collection]),
    });
  }

  for (const row of team) {
    rows.push({
      entity_type: 'team',
      entity_id: String(row.id),
      url: `/about?year=${encodeURIComponent(row.academic_year)}`,
      year: yearFromAcademicYear(row.academic_year),
      series: 'team',
      title: clampText(row.name, 300),
      subtitle: clampText([row.role, row.academic_year].filter(Boolean).join(' · '), SUBTITLE_MAX_CHARS),
      body: joinParts([row.blurb, row.role, row.category, row.academic_year]),
    });
  }

  return rows;
}

/**
 * Clear and repopulate the entire search index from all public tables.
 * Safe to call repeatedly; drafts are never added.
 *
 * ATOMICITY: the clear (`DELETE FROM search_index`) and every insert run in ONE
 * `db.batch()` — D1 executes a batch in a single SQLite transaction, so either
 * the whole new index commits or the old index stays intact (a failed insert
 * can never leave an empty index). Uniqueness comes from the single DELETE +
 * inserts committing as one transaction: FTS5 virtual tables cannot carry a
 * UNIQUE index (CREATE UNIQUE INDEX fails: "virtual tables may not be
 * indexed") and `INSERT OR REPLACE` does not deduplicate on an FTS5 table (it
 * inserts a second row instead of replacing), so neither is used here.
 *
 * PAGE ROWS: STATIC_PAGE_ROWS is authoritative. After every rebuild the
 * `entity_type='page'` rows are exactly those 7 canonical rows (url/title/
 * body included); any unknown/stale page rows in the table are dropped by the
 * DELETE and never re-inserted.
 *
 * @param {D1Database} db
 * @returns {Promise<{ count: number }>} rows written (events + talks +
 *   publications + team + 7 static pages)
 */
export async function rebuildSearchIndex(db) {
  const rows = [...(await collectAllRows(db)), ...STATIC_PAGE_ROWS];

  const statements = [db.prepare('DELETE FROM search_index')];
  for (const row of rows) statements.push(insertStmt(db, row));

  // One transactional batch: clear + all inserts commit together, or nothing.
  await db.batch(statements);

  return { count: rows.length };
}
