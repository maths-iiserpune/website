/**
 * /api/admin/events — admin CRUD for events (+ their ordered sessions).
 *
 * Auth: every method requires a valid admin session cookie (401 otherwise).
 *
 * GET  /api/admin/events
 *   Lists ALL events including drafts, newest edition first, each with its
 *   ordered `sessions`, plus reference `series`.
 *   200: {
 *     items: [AdminEvent & { sessions: [AdminEventSession] }],
 *     series: [{ id, slug, name, cadence, blurb, sort_order }]
 *   }
 *
 * POST /api/admin/events
 *   Create an event, optionally with `sessions`.
 *   Body: { slug, title, edition_year, series_id?, starts_at?, ends_at?,
 *           venue?, summary_md?, registration_url?,
 *           poster_provider?, poster_ref?, featured?, is_draft?,
 *           sessions?: [{ kind?, title, speaker_name?, starts_at?, venue?,
 *                         abstract_md?, youtube_id?, slides_provider?,
 *                         slides_ref?, sort_order? }] }
 *   201: { item: AdminEvent & { sessions: [...] } }
 *
 * Validation: unknown body fields are rejected (400). Assets are validated
 * through lib/storage.js (`resolveAsset`) and must be a complete provider/ref
 * pair; `r2` is rejected while R2 is not enabled in v1. All SQL is bound.
 *
 * Side effects: refreshes `search_index` for the event (drafts are removed
 * from the index; published events are (re)indexed with their sessions). The
 * event row and its sessions are written in one atomic `db.batch()`; after
 * the batch, each session statement must report `meta.changes === 1` (a
 * `INSERT ... SELECT ... WHERE e.slug = ?` join miss silently inserts 0 rows).
 * On any mismatch the just-created event is removed with a compensating
 * delete batch and the request fails with a generic 500. The index refresh
 * runs afterwards and is retried once — a sync failure never turns a
 * committed write into a 500 (`search_index_refreshed: false`).
 *
 * Shared helpers (`parseEventInput`, `mapAdminEvent`, `mapAdminSession`,
 * `getAdminEventById`, `loadSessionsByEvent`, `listEventSeriesAdmin`,
 * `insertSessionStmt`, `EVENT_FIELDS`, `SESSION_FIELDS`) are exported for
 * `./events/[id].js`.
 *
 * `parseEventInput` keeps existing asset fields unvalidated when the request
 * body omits both the provider and ref keys (see `parseAdminAssetPatch`).
 */
import {
  adminError,
  assertAllowedFields,
  cleanOptionalText,
  cleanRequiredText,
  getAdminDb,
  HttpError,
  requireAdmin,
  parseAdminAsset,
  parseAdminAssetPatch,
  parseAdminDate,
  parseAdminFlag,
  parseAdminInt,
  parseAdminSlug,
  parseAdminUrl,
  parseAdminYoutubeId,
  readJsonBody,
  translateD1Error,
} from '../../../lib/auth.js';
import { json, ValidationError } from '../../../lib/validate.js';
import { resolveAsset } from '../../../lib/storage.js';
import { syncSearchIndexResilient } from './_lib.js';

export const EVENT_FIELDS = Object.freeze([
  'id', // accepted on PUT round-trips, ignored
  'slug',
  'series_id',
  'title',
  'edition_year',
  'starts_at',
  'ends_at',
  'venue',
  'summary_md',
  'registration_url',
  'poster_provider',
  'poster_ref',
  'poster_url', // accepted on PUT round-trips, ignored
  'featured',
  'is_draft',
  'status', // accepted on PUT round-trips, ignored
  'updated_at', // accepted on PUT round-trips, ignored
  'sessions',
]);

export const SESSION_FIELDS = Object.freeze([
  'id', // accepted on round-trips, ignored on insert (sessions are recreated)
  'event_id', // accepted on round-trips, ignored
  'kind',
  'title',
  'speaker_name',
  'starts_at',
  'venue',
  'abstract_md',
  'youtube_id',
  'slides_provider',
  'slides_ref',
  'slides_url', // accepted on round-trips, ignored
  'sort_order',
]);

const MAX_SESSIONS = 100;
const SESSION_KIND_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;

/* -------------------------------------------------------------------------- */
/* Row mapping                                                                 */
/* -------------------------------------------------------------------------- */

/** Map an event_sessions row to its admin (raw editable) shape. */
export function mapAdminSession(row) {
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
    slides_provider: row.slides_provider ?? null,
    slides_ref: row.slides_ref ?? null,
    slides_url: resolveAsset(row.slides_provider, row.slides_ref),
    sort_order: row.sort_order ?? 0,
  };
}

/** Map an events row (joined with series) to its admin (raw editable) shape. */
export function mapAdminEvent(row, sessions = []) {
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
    registration_url: row.registration_url ?? null,
    poster_provider: row.poster_provider ?? null,
    poster_ref: row.poster_ref ?? null,
    poster_url: resolveAsset(row.poster_provider, row.poster_ref),
    featured: Number(row.featured) ? 1 : 0,
    is_draft: Number(row.is_draft) ? 1 : 0,
    updated_at: row.updated_at ?? null,
    sessions,
  };
}

/** Load all event_series rows (for the admin dropdown). */
export async function listEventSeriesAdmin(db) {
  const { results } = await db
    .prepare('SELECT id, slug, name, cadence, blurb, sort_order FROM event_series ORDER BY sort_order ASC, name ASC')
    .all();
  return results || [];
}

/** Group all event_sessions rows by event id (ordered), mapped for admin. */
export async function loadSessionsByEvent(db) {
  const { results } = await db
    .prepare('SELECT * FROM event_sessions ORDER BY event_id ASC, sort_order ASC, starts_at ASC, id ASC')
    .all();
  const map = new Map();
  for (const row of results || []) {
    const key = Number(row.event_id);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(mapAdminSession(row));
  }
  return map;
}

/** Fetch one admin event (joined series + sessions) or null. */
export async function getAdminEventById(db, id) {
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
  const { results } = await db
    .prepare('SELECT * FROM event_sessions WHERE event_id = ? ORDER BY sort_order ASC, starts_at ASC, id ASC')
    .bind(id)
    .all();
  return mapAdminEvent(row, (results || []).map(mapAdminSession));
}

/* -------------------------------------------------------------------------- */
/* Input parsing                                                               */
/* -------------------------------------------------------------------------- */

function has(body, key) {
  return Object.prototype.hasOwnProperty.call(body, key);
}

/** Body value when provided, otherwise the existing row value (partial PUT). */
function merged(body, existing, key) {
  if (has(body, key)) return body[key];
  return existing ? existing[key] : undefined;
}

function parseSessionInput(raw, index, field) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ValidationError(`${field} must be an object`, field);
  }
  assertAllowedFields(raw, SESSION_FIELDS);

  const kindRaw = cleanOptionalText(raw.kind, `${field}.kind`, 32);
  const kind = kindRaw === null ? 'talk' : kindRaw.toLowerCase();
  if (!SESSION_KIND_RE.test(kind)) {
    throw new ValidationError(
      `${field}.kind must use lowercase letters, digits and hyphens (max 32)`,
      `${field}.kind`
    );
  }

  const title = cleanRequiredText(raw.title, `${field}.title`, 300);
  const speakerName = cleanOptionalText(raw.speaker_name, `${field}.speaker_name`, 200);
  const startsAt = parseAdminDate(raw.starts_at, `${field}.starts_at`);
  const venue = cleanOptionalText(raw.venue, `${field}.venue`, 300);
  const abstractMd = cleanOptionalText(raw.abstract_md, `${field}.abstract_md`, 20000) ?? '';
  const youtubeId = parseAdminYoutubeId(raw.youtube_id, `${field}.youtube_id`);
  const slides = parseAdminAsset(
    raw.slides_provider,
    raw.slides_ref,
    `${field}.slides_provider`,
    `${field}.slides_ref`
  );
  const sortOrder = parseAdminInt(raw.sort_order, `${field}.sort_order`, { min: -10000, max: 10000 });

  return {
    kind,
    title,
    speaker_name: speakerName,
    starts_at: startsAt,
    venue,
    abstract_md: abstractMd,
    youtube_id: youtubeId,
    slides_provider: slides.provider,
    slides_ref: slides.ref,
    sort_order: sortOrder === null ? index : sortOrder,
  };
}

/**
 * Validate an event POST/PUT body. For updates (`existing` row passed), fields
 * omitted from the body keep the existing values; `sessions` omitted means
 * "leave sessions untouched" (null in the result), present means "replace".
 *
 * @param {Record<string, unknown>} body
 * @param {object | null} existing - raw DB row (events columns) for updates
 * @returns {{ fields: object, sessions: object[] | null }}
 */
export function parseEventInput(body, existing = null) {
  assertAllowedFields(body, EVENT_FIELDS);

  const slug = parseAdminSlug(merged(body, existing, 'slug'), 'slug', true);
  const title = cleanRequiredText(merged(body, existing, 'title'), 'title', 300);

  const editionYear = parseAdminInt(merged(body, existing, 'edition_year'), 'edition_year', {
    min: 1900,
    max: 2100,
  });
  if (editionYear === null) {
    throw new ValidationError('edition_year is required', 'edition_year');
  }

  const seriesId = parseAdminInt(merged(body, existing, 'series_id'), 'series_id', {
    min: 1,
    max: 2147483647,
  });
  const startsAt = parseAdminDate(merged(body, existing, 'starts_at'), 'starts_at');
  const endsAt = parseAdminDate(merged(body, existing, 'ends_at'), 'ends_at');
  const venue = cleanOptionalText(merged(body, existing, 'venue'), 'venue', 300);
  const summaryMd = cleanOptionalText(merged(body, existing, 'summary_md'), 'summary_md', 20000) ?? '';
  const registrationUrl = parseAdminUrl(merged(body, existing, 'registration_url'), 'registration_url');

  const poster = parseAdminAssetPatch(body, existing, 'poster_provider', 'poster_ref');

  const featured = parseAdminFlag(merged(body, existing, 'featured'), 'featured');
  const isDraft = parseAdminFlag(merged(body, existing, 'is_draft'), 'is_draft');

  let sessions = null;
  if (has(body, 'sessions') || !existing) {
    const rawSessions = has(body, 'sessions') ? body.sessions : [];
    if (rawSessions === null) {
      sessions = [];
    } else if (!Array.isArray(rawSessions)) {
      throw new ValidationError('sessions must be an array', 'sessions');
    } else {
      if (rawSessions.length > MAX_SESSIONS) {
        throw new ValidationError(`sessions must have at most ${MAX_SESSIONS} entries`, 'sessions');
      }
      sessions = rawSessions.map((raw, i) => parseSessionInput(raw, i, `sessions[${i}]`));
    }
  }

  return {
    fields: {
      slug,
      series_id: seriesId,
      title,
      edition_year: editionYear,
      starts_at: startsAt,
      ends_at: endsAt,
      venue,
      summary_md: summaryMd,
      registration_url: registrationUrl,
      poster_provider: poster.provider,
      poster_ref: poster.ref,
      featured: featured === null ? 0 : featured,
      is_draft: isDraft === null ? 0 : isDraft,
    },
    sessions,
  };
}

/* -------------------------------------------------------------------------- */
/* Statements                                                                  */
/* -------------------------------------------------------------------------- */

/** Build a bound INSERT for one validated session row. */
export function insertSessionStmt(db, eventId, s) {
  return db
    .prepare(
      `INSERT INTO event_sessions
         (event_id, kind, title, speaker_name, starts_at, venue, abstract_md,
          youtube_id, slides_provider, slides_ref, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      eventId,
      s.kind,
      s.title,
      s.speaker_name,
      s.starts_at,
      s.venue,
      s.abstract_md,
      s.youtube_id,
      s.slides_provider,
      s.slides_ref,
      s.sort_order
    );
}

/**
 * Build a bound INSERT for a session whose `event_id` is resolved from the
 * event's unique slug INSIDE the same SQL statement. Used on create so the
 * event row and all session rows can be submitted in one atomic `db.batch()`.
 */
function insertSessionStmtBySlug(db, eventSlug, s) {
  return db
    .prepare(
      `INSERT INTO event_sessions
         (event_id, kind, title, speaker_name, starts_at, venue, abstract_md,
          youtube_id, slides_provider, slides_ref, sort_order)
       SELECT e.id, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
       FROM events e WHERE e.slug = ? LIMIT 1`
    )
    .bind(
      s.kind,
      s.title,
      s.speaker_name,
      s.starts_at,
      s.venue,
      s.abstract_md,
      s.youtube_id,
      s.slides_provider,
      s.slides_ref,
      s.sort_order,
      eventSlug
    );
}

/* -------------------------------------------------------------------------- */
/* Handlers                                                                    */
/* -------------------------------------------------------------------------- */

export async function onRequestGet(context) {
  try {
    const session = await requireAdmin(context);
    if (!session.valid) return json({ error: 'Unauthorized' }, 401);
    const db = getAdminDb(context);

    const [eventsRes, sessionsByEvent, series] = await Promise.all([
      db
        .prepare(
          `SELECT e.*, s.slug AS series_slug, s.name AS series_name
           FROM events e
           LEFT JOIN event_series s ON s.id = e.series_id
           ORDER BY e.edition_year DESC, e.starts_at DESC, e.id DESC`
        )
        .all(),
      loadSessionsByEvent(db),
      listEventSeriesAdmin(db),
    ]);

    const items = (eventsRes.results || []).map((row) =>
      mapAdminEvent(row, sessionsByEvent.get(Number(row.id)) || [])
    );
    return json({ items, series });
  } catch (error) {
    return adminError(error);
  }
}

export async function onRequestPost(context) {
  try {
    const session = await requireAdmin(context);
    if (!session.valid) return json({ error: 'Unauthorized' }, 401);
    const db = getAdminDb(context);

    const body = await readJsonBody(context.request);
    const { fields, sessions } = parseEventInput(body, null);

    const insertEvent = db
      .prepare(
        `INSERT INTO events
           (slug, series_id, title, edition_year, starts_at, ends_at, venue,
            summary_md, registration_url, poster_provider, poster_ref, featured, is_draft)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        fields.slug,
        fields.series_id,
        fields.title,
        fields.edition_year,
        fields.starts_at,
        fields.ends_at,
        fields.venue,
        fields.summary_md,
        fields.registration_url,
        fields.poster_provider,
        fields.poster_ref,
        fields.featured,
        fields.is_draft
      );

    // Atomic create: the event row and every session row go into ONE batch
    // (D1 runs a batch in a single transaction), so sessions can never be lost
    // if the event insert or a later session fails. Session rows resolve their
    // event_id from the just-inserted slug inside the same statement.
    const expectedSessions = sessions ? sessions.length : 0;
    const statements = [insertEvent];
    for (const s of sessions || []) {
      statements.push(insertSessionStmtBySlug(db, fields.slug, s));
    }
    const results = await db.batch(statements);

    let eventId = Number(results && results[0] && results[0].meta && results[0].meta.last_row_id);
    if (!Number.isSafeInteger(eventId) || eventId <= 0) {
      // Fallback lookup by the unique slug if batch meta omitted last_row_id.
      const row = await db
        .prepare('SELECT id FROM events WHERE slug = ? LIMIT 1')
        .bind(fields.slug)
        .first();
      eventId = row ? Number(row.id) : NaN;
    }

    // Sanity check: `INSERT ... SELECT ... WHERE e.slug = ?` silently inserts
    // 0 rows when the join misses, and D1 cannot roll back a batch once it has
    // returned. So verify every session statement reported exactly one
    // inserted row; on any mismatch, compensate by deleting the just-created
    // event (which also removes any session rows) and fail with a generic 500.
    let sessionInsertsOk = results.length >= 1 + expectedSessions;
    if (sessionInsertsOk) {
      for (let i = 1; i <= expectedSessions; i += 1) {
        const changes = Number(results[i] && results[i].meta && results[i].meta.changes);
        if (changes !== 1) {
          sessionInsertsOk = false;
          break;
        }
      }
    }
    const eventIdOk = Number.isSafeInteger(eventId) && eventId > 0;
    if (!sessionInsertsOk || !eventIdOk) {
      try {
        // Compensating delete by slug (parameterized): removes session rows
        // first, then the event row itself.
        await db.batch([
          db
            .prepare(
              'DELETE FROM event_sessions WHERE event_id = (SELECT id FROM events WHERE slug = ?)'
            )
            .bind(fields.slug),
          db.prepare('DELETE FROM events WHERE slug = ?').bind(fields.slug),
        ]);
      } catch (cleanupError) {
        console.error(
          'Failed to compensate a partial event create:',
          cleanupError && cleanupError.message ? cleanupError.message : String(cleanupError)
        );
      }
      throw new HttpError('Could not save the event. Please try again.', 500);
    }

    // Search-index refresh runs after the commit (its recompute needs SELECTs
    // and cannot join the batch). It is retried once and never turns a
    // committed write into a 500; the response flags if the index is stale.
    const indexed = await syncSearchIndexResilient(db, 'event', eventId);
    const item = await getAdminEventById(db, eventId);
    return json({ item, search_index_refreshed: indexed }, 201);
  } catch (error) {
    return adminError(translateD1Error(error));
  }
}
