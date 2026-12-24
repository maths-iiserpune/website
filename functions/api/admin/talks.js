/**
 * /api/admin/talks — admin CRUD for talks.
 *
 * Auth: every method requires a valid admin session cookie (401 otherwise).
 *
 * GET  /api/admin/talks
 *   Lists ALL talks including drafts, newest delivered_on first, plus the
 *   reference `series` list (talk_series) for dropdowns.
 *   200: { items: [AdminTalk], series: [{ id, slug, name, blurb, sort_order }] }
 *
 * POST /api/admin/talks
 *   Body: { slug, title, speaker_name, speaker_affiliation?, series_id?,
 *           event_id?, delivered_on?, venue?, abstract_md?, youtube_id?,
 *           slides_provider?, slides_ref?, is_draft? }
 *   201: { item: AdminTalk }
 *
 * Validation: unknown body fields are rejected (400). Assets validated via
 * lib/storage.js; URLs via safeExternalUrl. All SQL is bound.
 *
 * Side effects: refreshes `search_index` for the talk (drafts are removed;
 * published talks are indexed with series/date-derived year). The refresh is
 * retried once and never turns a committed write into a 500
 * (`search_index_refreshed: false` in the response body).
 *
 * Asset fields are only re-validated when the body carries one of the pair's
 * keys (`parseAdminAssetPatch`); omitted pairs keep their stored values.
 *
 * Shared helpers are exported for `./talks/[id].js`.
 */
import {
  adminError,
  assertAllowedFields,
  cleanOptionalText,
  cleanRequiredText,
  getAdminDb,
  requireAdmin,
  parseAdminAssetPatch,
  parseAdminDate,
  parseAdminFlag,
  parseAdminInt,
  parseAdminSlug,
  parseAdminYoutubeId,
  readJsonBody,
  translateD1Error,
} from '../../../lib/auth.js';
import { json } from '../../../lib/validate.js';
import { resolveAsset } from '../../../lib/storage.js';
import { syncSearchIndexResilient } from './_lib.js';

export const TALK_FIELDS = Object.freeze([
  'id',
  'slug',
  'series_id',
  'series_slug',
  'series_name',
  'event_id',
  'title',
  'speaker_name',
  'speaker_affiliation',
  'delivered_on',
  'venue',
  'abstract_md',
  'youtube_id',
  'slides_provider',
  'slides_ref',
  'slides_url',
  'is_draft',
  'updated_at',
]);

/** Map a raw talks row (joined with series) to its admin editable shape. */
export function mapAdminTalk(row) {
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
    slides_provider: row.slides_provider ?? null,
    slides_ref: row.slides_ref ?? null,
    slides_url: resolveAsset(row.slides_provider, row.slides_ref),
    is_draft: Number(row.is_draft) ? 1 : 0,
    updated_at: row.updated_at ?? null,
  };
}

/** Load all talk_series rows for the admin dropdown. */
export async function listTalkSeriesAdmin(db) {
  const { results } = await db
    .prepare('SELECT id, slug, name, blurb, sort_order FROM talk_series ORDER BY sort_order ASC, name ASC')
    .all();
  return results || [];
}

/** Fetch one admin talk (joined series) or null. */
export async function getAdminTalkById(db, id) {
  const row = await db
    .prepare(
      `SELECT t.*, ts.slug AS series_slug, ts.name AS series_name
       FROM talks t
       LEFT JOIN talk_series ts ON ts.id = t.series_id
       WHERE t.id = ? LIMIT 1`
    )
    .bind(id)
    .first();
  return row ? mapAdminTalk(row) : null;
}

function has(body, key) {
  return Object.prototype.hasOwnProperty.call(body, key);
}

function merged(body, existing, key) {
  if (has(body, key)) return body[key];
  return existing ? existing[key] : undefined;
}

/**
 * Validate a talk POST/PUT body. For updates (`existing` row), omitted fields
 * keep their existing values.
 * @returns {object} normalized talk fields
 */
export function parseTalkInput(body, existing = null) {
  assertAllowedFields(body, TALK_FIELDS);

  const slug = parseAdminSlug(merged(body, existing, 'slug'), 'slug', true);
  const title = cleanRequiredText(merged(body, existing, 'title'), 'title', 300);
  const speakerName = cleanRequiredText(merged(body, existing, 'speaker_name'), 'speaker_name', 200);
  const speakerAffiliation = cleanOptionalText(
    merged(body, existing, 'speaker_affiliation'),
    'speaker_affiliation',
    200
  );
  const seriesId = parseAdminInt(merged(body, existing, 'series_id'), 'series_id', {
    min: 1,
    max: 2147483647,
  });
  const eventId = parseAdminInt(merged(body, existing, 'event_id'), 'event_id', {
    min: 1,
    max: 2147483647,
  });
  const deliveredOn = parseAdminDate(merged(body, existing, 'delivered_on'), 'delivered_on');
  const venue = cleanOptionalText(merged(body, existing, 'venue'), 'venue', 300);
  const abstractMd = cleanOptionalText(merged(body, existing, 'abstract_md'), 'abstract_md', 20000) ?? '';
  const youtubeId = parseAdminYoutubeId(merged(body, existing, 'youtube_id'), 'youtube_id');
  const slides = parseAdminAssetPatch(body, existing, 'slides_provider', 'slides_ref');
  const isDraft = parseAdminFlag(merged(body, existing, 'is_draft'), 'is_draft');

  return {
    slug,
    series_id: seriesId,
    event_id: eventId,
    title,
    speaker_name: speakerName,
    speaker_affiliation: speakerAffiliation,
    delivered_on: deliveredOn,
    venue,
    abstract_md: abstractMd,
    youtube_id: youtubeId,
    slides_provider: slides.provider,
    slides_ref: slides.ref,
    is_draft: isDraft === null ? 0 : isDraft,
  };
}

export async function onRequestGet(context) {
  try {
    const session = await requireAdmin(context);
    if (!session.valid) return json({ error: 'Unauthorized' }, 401);
    const db = getAdminDb(context);

    const [talksRes, series] = await Promise.all([
      db
        .prepare(
          `SELECT t.*, ts.slug AS series_slug, ts.name AS series_name
           FROM talks t
           LEFT JOIN talk_series ts ON ts.id = t.series_id
           ORDER BY (t.delivered_on IS NULL) ASC, t.delivered_on DESC, t.id DESC`
        )
        .all(),
      listTalkSeriesAdmin(db),
    ]);
    return json({ items: (talksRes.results || []).map(mapAdminTalk), series });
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
    const fields = parseTalkInput(body, null);

    const result = await db
      .prepare(
        `INSERT INTO talks
           (slug, series_id, event_id, title, speaker_name, speaker_affiliation,
            delivered_on, venue, abstract_md, youtube_id, slides_provider,
            slides_ref, is_draft)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        fields.slug,
        fields.series_id,
        fields.event_id,
        fields.title,
        fields.speaker_name,
        fields.speaker_affiliation,
        fields.delivered_on,
        fields.venue,
        fields.abstract_md,
        fields.youtube_id,
        fields.slides_provider,
        fields.slides_ref,
        fields.is_draft
      )
      .run();

    const talkId = Number(result.meta && result.meta.last_row_id);
    if (!Number.isSafeInteger(talkId) || talkId <= 0) {
      throw new Error('Failed to determine new talk id');
    }

    const indexed = await syncSearchIndexResilient(db, 'talk', talkId);
    const item = await getAdminTalkById(db, talkId);
    return json({ item, search_index_refreshed: indexed }, 201);
  } catch (error) {
    return adminError(translateD1Error(error));
  }
}
