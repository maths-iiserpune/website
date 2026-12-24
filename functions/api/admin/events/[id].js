/**
 * /api/admin/events/:id — admin read/update/delete for a single event.
 *
 * Auth: every method requires a valid admin session cookie (401 otherwise).
 *
 * GET    /api/admin/events/:id
 *   200: { item: AdminEvent & { sessions: [...] } }
 *   404: { error: 'Not found' }
 *
 * PUT / PATCH /api/admin/events/:id
 *   Updates the event. Fields omitted from the body keep their stored values,
 *   EXCEPT that `sessions` when present replaces the full ordered session list
 *   (an omitted `sessions` key leaves sessions untouched; `[]` clears them).
 *   Body fields: see EVENT_FIELDS / SESSION_FIELDS in ../events.js.
 *   200: { item: AdminEvent & { sessions: [...] } }
 *   Errors: 400 invalid body, 404 missing event, 409 duplicate slug.
 *
 * DELETE /api/admin/events/:id
 *   Deletes the event, its sessions and its search-index row in one atomic
 *   `db.batch()`.
 *   200: { ok: true, id }
 *   404: { error: 'Not found' }
 *
 * Index sync: after the row batch commits, the FTS row is recomputed and
 * retried once; a sync failure never turns a committed write into a 500
 * (`search_index_refreshed: false` in the response body).
 */
import {
  adminError,
  getAdminDb,
  requireAdmin,
  parseIdParam,
  readJsonBody,
  translateD1Error,
} from '../../../../lib/auth.js';
import { json } from '../../../../lib/validate.js';
import { deleteSearchIndexStmt, syncSearchIndexResilient } from '../_lib.js';
import {
  getAdminEventById,
  insertSessionStmt,
  parseEventInput,
} from '../events.js';

async function loadExistingEvent(db, id) {
  const row = await db.prepare('SELECT * FROM events WHERE id = ? LIMIT 1').bind(id).first();
  return row || null;
}

export async function onRequestGet(context) {
  try {
    const session = await requireAdmin(context);
    if (!session.valid) return json({ error: 'Unauthorized' }, 401);
    const db = getAdminDb(context);
    const id = parseIdParam(context.params.id, 'id');
    const item = await getAdminEventById(db, id);
    if (!item) return json({ error: 'Not found' }, 404);
    return json({ item });
  } catch (error) {
    return adminError(error);
  }
}

async function updateEvent(context) {
  const session = await requireAdmin(context);
  if (!session.valid) return json({ error: 'Unauthorized' }, 401);
  const db = getAdminDb(context);
  const id = parseIdParam(context.params.id, 'id');

  // Parse and validate the whole body BEFORE touching the DB.
  const body = await readJsonBody(context.request);
  const existing = await loadExistingEvent(db, id);
  if (!existing) return json({ error: 'Not found' }, 404);

  const { fields, sessions } = parseEventInput(body, existing);

  const statements = [
    db
      .prepare(
        `UPDATE events SET
           slug = ?, series_id = ?, title = ?, edition_year = ?, starts_at = ?,
           ends_at = ?, venue = ?, summary_md = ?, registration_url = ?,
           poster_provider = ?, poster_ref = ?, featured = ?, is_draft = ?,
           updated_at = datetime('now')
         WHERE id = ?`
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
        fields.is_draft,
        id
      ),
  ];

  if (sessions !== null) {
    statements.push(
      db.prepare('DELETE FROM event_sessions WHERE event_id = ?').bind(id),
      ...sessions.map((s) => insertSessionStmt(db, id, s))
    );
  }

  await db.batch(statements);
  const indexed = await syncSearchIndexResilient(db, 'event', id);
  const item = await getAdminEventById(db, id);
  return json({ item, search_index_refreshed: indexed });
}

export async function onRequestPut(context) {
  try {
    return await updateEvent(context);
  } catch (error) {
    return adminError(translateD1Error(error));
  }
}

/** PATCH behaves like PUT: omitted fields keep their existing values. */
export async function onRequestPatch(context) {
  try {
    return await updateEvent(context);
  } catch (error) {
    return adminError(translateD1Error(error));
  }
}

export async function onRequestDelete(context) {
  try {
    const session = await requireAdmin(context);
    if (!session.valid) return json({ error: 'Unauthorized' }, 401);
    const db = getAdminDb(context);
    const id = parseIdParam(context.params.id, 'id');

    const existing = await loadExistingEvent(db, id);
    if (!existing) return json({ error: 'Not found' }, 404);

    // Delete sessions explicitly (do not rely solely on FK cascade), the event
    // itself and its search-index row in ONE atomic batch (D1 runs a batch in a
    // single transaction), so an index row can never be orphaned by a later
    // failure and a failure rolls everything back.
    await db.batch([
      db.prepare('DELETE FROM event_sessions WHERE event_id = ?').bind(id),
      db.prepare('DELETE FROM events WHERE id = ?').bind(id),
      deleteSearchIndexStmt(db, 'event', id),
    ]);
    return json({ ok: true, id });
  } catch (error) {
    return adminError(translateD1Error(error));
  }
}
