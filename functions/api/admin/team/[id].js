/**
 * /api/admin/team/:id — admin read/update/delete for one team member.
 *
 * Auth: every method requires a valid admin session cookie (401 otherwise).
 *
 * GET    /api/admin/team/:id   -> { item: AdminTeamMember }
 * PUT/PATCH /api/admin/team/:id -> { item } (omitted fields kept)
 * DELETE /api/admin/team/:id   -> { ok: true, id }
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
import { getAdminTeamMemberById, parseTeamInput } from '../team.js';

async function loadExisting(db, id) {
  return (await db.prepare('SELECT * FROM team_members WHERE id = ? LIMIT 1').bind(id).first()) || null;
}

export async function onRequestGet(context) {
  try {
    const session = await requireAdmin(context);
    if (!session.valid) return json({ error: 'Unauthorized' }, 401);
    const db = getAdminDb(context);
    const id = parseIdParam(context.params.id, 'id');
    const item = await getAdminTeamMemberById(db, id);
    if (!item) return json({ error: 'Not found' }, 404);
    return json({ item });
  } catch (error) {
    return adminError(error);
  }
}

async function updateTeamMember(context) {
  const session = await requireAdmin(context);
  if (!session.valid) return json({ error: 'Unauthorized' }, 401);
  const db = getAdminDb(context);
  const id = parseIdParam(context.params.id, 'id');

  const body = await readJsonBody(context.request);
  const existing = await loadExisting(db, id);
  if (!existing) return json({ error: 'Not found' }, 404);

  const fields = parseTeamInput(body, existing);

  await db
    .prepare(
      `UPDATE team_members SET
         academic_year = ?, is_current_year = ?, name = ?, role = ?,
         category = ?, blurb = ?, photo_provider = ?, photo_ref = ?,
         sort_order = ?
       WHERE id = ?`
    )
    .bind(
      fields.academic_year,
      fields.is_current_year,
      fields.name,
      fields.role,
      fields.category,
      fields.blurb,
      fields.photo_provider,
      fields.photo_ref,
      fields.sort_order,
      id
    )
    .run();

  const indexed = await syncSearchIndexResilient(db, 'team', id);
  const item = await getAdminTeamMemberById(db, id);
  return json({ item, search_index_refreshed: indexed });
}

export async function onRequestPut(context) {
  try {
    return await updateTeamMember(context);
  } catch (error) {
    return adminError(translateD1Error(error));
  }
}

export async function onRequestPatch(context) {
  try {
    return await updateTeamMember(context);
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
      db.prepare('DELETE FROM team_members WHERE id = ?').bind(id),
      deleteSearchIndexStmt(db, 'team', id),
    ]);
    return json({ ok: true, id });
  } catch (error) {
    return adminError(translateD1Error(error));
  }
}
