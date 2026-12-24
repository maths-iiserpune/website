/**
 * /api/admin/publications/:id — admin read/update/delete for one publication.
 *
 * Auth: every method requires a valid admin session cookie (401 otherwise).
 *
 * GET    /api/admin/publications/:id   -> { item: AdminPublication }
 * PUT/PATCH /api/admin/publications/:id -> { item } (omitted fields kept)
 * DELETE /api/admin/publications/:id   -> { ok: true, id }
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
import { deleteSearchIndexStmt, syncSearchIndexResilient } from '../_lib.js';
import { getAdminPublicationById, parsePublicationInput } from '../publications.js';

async function loadExisting(db, id) {
  return (await db.prepare('SELECT * FROM publications WHERE id = ? LIMIT 1').bind(id).first()) || null;
}

export async function onRequestGet(context) {
  try {
    const session = await requireAdmin(context);
    if (!session.valid) return json({ error: 'Unauthorized' }, 401);
    const db = getAdminDb(context);
    const id = parseIdParam(context.params.id, 'id');
    const item = await getAdminPublicationById(db, id);
    if (!item) return json({ error: 'Not found' }, 404);
    return json({ item });
  } catch (error) {
    return adminError(error);
  }
}

async function updatePublication(context) {
  const session = await requireAdmin(context);
  if (!session.valid) return json({ error: 'Unauthorized' }, 401);
  const db = getAdminDb(context);
  const id = parseIdParam(context.params.id, 'id');

  const body = await readJsonBody(context.request);
  const existing = await loadExisting(db, id);
  if (!existing) return json({ error: 'Not found' }, 404);

  const fields = parsePublicationInput(body, existing);

  await db
    .prepare(
      `UPDATE publications SET
         collection = ?, year = ?, kind = ?, title = ?, file_provider = ?,
         file_ref = ?, sort_order = ?
       WHERE id = ?`
    )
    .bind(
      fields.collection,
      fields.year,
      fields.kind,
      fields.title,
      fields.file_provider,
      fields.file_ref,
      fields.sort_order,
      id
    )
    .run();

  const indexed = await syncSearchIndexResilient(db, 'publication', id);
  const item = await getAdminPublicationById(db, id);
  return json({ item, search_index_refreshed: indexed });
}

export async function onRequestPut(context) {
  try {
    return await updatePublication(context);
  } catch (error) {
    return adminError(translateD1Error(error));
  }
}

export async function onRequestPatch(context) {
  try {
    return await updatePublication(context);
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

    // Row delete + index-row delete in one atomic batch.
    await db.batch([
      db.prepare('DELETE FROM publications WHERE id = ?').bind(id),
      deleteSearchIndexStmt(db, 'publication', id),
    ]);
    return json({ ok: true, id });
  } catch (error) {
    return adminError(translateD1Error(error));
  }
}
