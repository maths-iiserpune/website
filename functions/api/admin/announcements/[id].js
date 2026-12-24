/**
 * /api/admin/announcements/:id — admin read/update/delete for one announcement.
 *
 * Auth: every method requires a valid admin session cookie (401 otherwise).
 *
 * GET    /api/admin/announcements/:id   -> { item: AdminAnnouncement }
 * PUT/PATCH /api/admin/announcements/:id -> { item } (omitted fields kept)
 * DELETE /api/admin/announcements/:id   -> { ok: true, id }
 * Errors: 400 invalid id/body, 404 missing.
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
import { getAdminAnnouncementById, parseAnnouncementInput } from '../announcements.js';

async function loadExisting(db, id) {
  return (await db.prepare('SELECT * FROM announcements WHERE id = ? LIMIT 1').bind(id).first()) || null;
}

export async function onRequestGet(context) {
  try {
    const session = await requireAdmin(context);
    if (!session.valid) return json({ error: 'Unauthorized' }, 401);
    const db = getAdminDb(context);
    const id = parseIdParam(context.params.id, 'id');
    const item = await getAdminAnnouncementById(db, id);
    if (!item) return json({ error: 'Not found' }, 404);
    return json({ item });
  } catch (error) {
    return adminError(error);
  }
}

async function updateAnnouncement(context) {
  const session = await requireAdmin(context);
  if (!session.valid) return json({ error: 'Unauthorized' }, 401);
  const db = getAdminDb(context);
  const id = parseIdParam(context.params.id, 'id');

  const body = await readJsonBody(context.request);
  const existing = await loadExisting(db, id);
  if (!existing) return json({ error: 'Not found' }, 404);

  const fields = parseAnnouncementInput(body, existing);

  // `parseAnnouncementInput` already resolved field presence: omitted keys
  // carry the stored value forward, explicit null/"" become null. So we write
  // the value directly (no COALESCE) and an explicit null clears the column.
  await db
    .prepare(
      `UPDATE announcements SET
         title = ?, body_md = ?, cta_label = ?, cta_url = ?, pinned = ?,
         published_at = ?, expires_at = ?
       WHERE id = ?`
    )
    .bind(
      fields.title,
      fields.body_md,
      fields.cta_label,
      fields.cta_url,
      fields.pinned,
      fields.published_at,
      fields.expires_at,
      id
    )
    .run();

  const item = await getAdminAnnouncementById(db, id);
  return json({ item });
}

export async function onRequestPut(context) {
  try {
    return await updateAnnouncement(context);
  } catch (error) {
    return adminError(translateD1Error(error));
  }
}

export async function onRequestPatch(context) {
  try {
    return await updateAnnouncement(context);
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

    const existing = await loadExisting(db, id);
    if (!existing) return json({ error: 'Not found' }, 404);

    await db.prepare('DELETE FROM announcements WHERE id = ?').bind(id).run();
    return json({ ok: true, id });
  } catch (error) {
    return adminError(translateD1Error(error));
  }
}
