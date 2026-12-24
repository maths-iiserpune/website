/**
 * /api/admin/announcements — admin CRUD for announcements.
 *
 * NOTE: `announcements` has NO `is_draft` column (see migrations/0001_init.sql);
 * visibility is controlled by `published_at` (future = scheduled) and
 * `expires_at` (past = hidden). Admin GET returns ALL rows (including
 * scheduled/expired ones) with raw editable fields.
 *
 * Auth: every method requires a valid admin session cookie (401 otherwise).
 *
 * GET  /api/admin/announcements
 *   200: { items: [AdminAnnouncement] }  (pinned first, newest first)
 *
 * POST /api/admin/announcements
 *   Body: { title, body_md?, cta_label?, cta_url?, pinned?,
 *           published_at?, expires_at? }
 *   201: { item: AdminAnnouncement }
 *
 * Validation: unknown body fields rejected; `cta_url` must be a safe http(s)
 * URL (safeExternalUrl); `published_at`/`expires_at` must be strict ISO dates
 * (`YYYY-MM-DD` or ISO datetime). `published_at` defaults to SQLite
 * `datetime('now')` on create when omitted/null.
 *
 * Update semantics (field presence): an omitted `published_at`/`expires_at`
 * keeps the stored value; an explicit `null`/`""` clears it to SQL NULL, which
 * hides an announcement whose `published_at` is NULL (public reads require
 * `datetime(published_at) <= datetime(now)`).
 *
 * Side effects: announcements are intentionally NOT written to `search_index`
 * (search only covers published evergreen content: events, talks,
 * publications, team). Deleting/expiring any stale index rows is a no-op.
 *
 * Shared helpers are exported for `./announcements/[id].js`.
 */
import {
  adminError,
  assertAllowedFields,
  cleanOptionalText,
  cleanRequiredText,
  getAdminDb,
  requireAdmin,
  parseAdminDate,
  parseAdminFlag,
  parseAdminUrl,
  readJsonBody,
  translateD1Error,
} from '../../../lib/auth.js';
import { json } from '../../../lib/validate.js';

export const ANNOUNCEMENT_FIELDS = Object.freeze([
  'id',
  'title',
  'body_md',
  'cta_label',
  'cta_url',
  'pinned',
  'published_at',
  'expires_at',
]);

/** Map a raw announcements row to its admin editable shape. */
export function mapAdminAnnouncement(row) {
  return {
    id: row.id,
    title: row.title,
    body_md: row.body_md ?? '',
    cta_label: row.cta_label ?? null,
    cta_url: row.cta_url ?? null,
    pinned: Number(row.pinned) ? 1 : 0,
    published_at: row.published_at ?? null,
    expires_at: row.expires_at ?? null,
  };
}

/** Fetch one admin announcement or null. */
export async function getAdminAnnouncementById(db, id) {
  const row = await db.prepare('SELECT * FROM announcements WHERE id = ? LIMIT 1').bind(id).first();
  return row ? mapAdminAnnouncement(row) : null;
}

function has(body, key) {
  return Object.prototype.hasOwnProperty.call(body, key);
}

function merged(body, existing, key) {
  if (has(body, key)) return body[key];
  return existing ? existing[key] : undefined;
}

/**
 * Validate announcement input (omitted fields keep existing values on update).
 */
export function parseAnnouncementInput(body, existing = null) {
  assertAllowedFields(body, ANNOUNCEMENT_FIELDS);

  const title = cleanRequiredText(merged(body, existing, 'title'), 'title', 300);
  const bodyMd = cleanOptionalText(merged(body, existing, 'body_md'), 'body_md', 10000) ?? '';
  const ctaLabel = cleanOptionalText(merged(body, existing, 'cta_label'), 'cta_label', 120);
  const ctaUrl = parseAdminUrl(merged(body, existing, 'cta_url'), 'cta_url');
  const pinned = parseAdminFlag(merged(body, existing, 'pinned'), 'pinned');
  const publishedAt = parseAdminDate(merged(body, existing, 'published_at'), 'published_at');
  const expiresAt = parseAdminDate(merged(body, existing, 'expires_at'), 'expires_at');

  return {
    title,
    body_md: bodyMd,
    cta_label: ctaLabel,
    cta_url: ctaUrl,
    pinned: pinned === null ? 0 : pinned,
    published_at: publishedAt,
    expires_at: expiresAt,
  };
}

export async function onRequestGet(context) {
  try {
    const session = await requireAdmin(context);
    if (!session.valid) return json({ error: 'Unauthorized' }, 401);
    const db = getAdminDb(context);

    const { results } = await db
      .prepare(
        `SELECT * FROM announcements
         ORDER BY pinned DESC, datetime(published_at) DESC, id DESC`
      )
      .all();
    return json({ items: (results || []).map(mapAdminAnnouncement) });
  } catch (error) {
    return adminError(error);
  }
}

export async function onRequestPost(context) {
  try {
    const session = await requireAdmin(context);
    if (!session.valid) return json({ error: 'Unauthorized' }, 401);
    const db = getAdminDb(context);

    const bodyBody = await readJsonBody(context.request);
    const fields = parseAnnouncementInput(bodyBody, null);

    const result = await db
      .prepare(
        `INSERT INTO announcements
           (title, body_md, cta_label, cta_url, pinned, published_at, expires_at)
         VALUES (?, ?, ?, ?, ?, COALESCE(?, datetime('now')), ?)`
      )
      .bind(
        fields.title,
        fields.body_md,
        fields.cta_label,
        fields.cta_url,
        fields.pinned,
        fields.published_at,
        fields.expires_at
      )
      .run();

    const annId = Number(result.meta && result.meta.last_row_id);
    if (!Number.isSafeInteger(annId) || annId <= 0) {
      throw new Error('Failed to determine new announcement id');
    }

    const item = await getAdminAnnouncementById(db, annId);
    return json({ item }, 201);
  } catch (error) {
    return adminError(translateD1Error(error));
  }
}
