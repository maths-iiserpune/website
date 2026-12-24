/**
 * /api/admin/talks/:id — admin read/update/delete for a single talk.
 *
 * Auth: every method requires a valid admin session cookie (401 otherwise).
 *
 * GET    /api/admin/talks/:id   -> { item: AdminTalk }
 * PUT/PATCH /api/admin/talks/:id -> { item: AdminTalk } (omitted fields kept)
 * DELETE /api/admin/talks/:id   -> { ok: true, id }
 * Errors: 400 invalid id/body, 404 missing, 409 duplicate slug.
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
import { getAdminTalkById, parseTalkInput } from '../talks.js';

async function loadExistingTalk(db, id) {
  return (await db.prepare('SELECT * FROM talks WHERE id = ? LIMIT 1').bind(id).first()) || null;
}

export async function onRequestGet(context) {
  try {
    const session = await requireAdmin(context);
    if (!session.valid) return json({ error: 'Unauthorized' }, 401);
    const db = getAdminDb(context);
    const id = parseIdParam(context.params.id, 'id');
    const item = await getAdminTalkById(db, id);
    if (!item) return json({ error: 'Not found' }, 404);
    return json({ item });
  } catch (error) {
    return adminError(error);
  }
}

async function updateTalk(context) {
  const session = await requireAdmin(context);
  if (!session.valid) return json({ error: 'Unauthorized' }, 401);
  const db = getAdminDb(context);
  const id = parseIdParam(context.params.id, 'id');

  const body = await readJsonBody(context.request);
  const existing = await loadExistingTalk(db, id);
  if (!existing) return json({ error: 'Not found' }, 404);

  const fields = parseTalkInput(body, existing);

  await db
    .prepare(
      `UPDATE talks SET
         slug = ?, series_id = ?, event_id = ?, title = ?, speaker_name = ?,
         speaker_affiliation = ?, delivered_on = ?, venue = ?, abstract_md = ?,
         youtube_id = ?, slides_provider = ?, slides_ref = ?, is_draft = ?,
         updated_at = datetime('now')
       WHERE id = ?`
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
      fields.is_draft,
      id
    )
    .run();

  const indexed = await syncSearchIndexResilient(db, 'talk', id);
  const item = await getAdminTalkById(db, id);
  return json({ item, search_index_refreshed: indexed });
}

export async function onRequestPut(context) {
  try {
    return await updateTalk(context);
  } catch (error) {
    return adminError(translateD1Error(error));
  }
}

export async function onRequestPatch(context) {
  try {
    return await updateTalk(context);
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

    const existing = await loadExistingTalk(db, id);
    if (!existing) return json({ error: 'Not found' }, 404);

    // Row delete + index-row delete in one atomic batch.
    await db.batch([
      db.prepare('DELETE FROM talks WHERE id = ?').bind(id),
      deleteSearchIndexStmt(db, 'talk', id),
    ]);
    return json({ ok: true, id });
  } catch (error) {
    return adminError(translateD1Error(error));
  }
}
