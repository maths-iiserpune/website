/**
 * POST /api/admin/search-index — rebuild the entire FTS5 search index from all
 * public tables (useful after bulk seed imports / the Annual Handover
 * checklist in the admin dashboard).
 *
 * Auth: requires a valid admin session cookie (401 otherwise).
 *
 * POST /api/admin/search-index
 *   200: { ok: true, count: number }   (rows indexed; drafts excluded)
 *
 * Implementation lives in `lib/search-index.js`:
 *   - `rebuildSearchIndex(db)` clears `search_index` and repopulates it from
 *     published events (+ sessions), talks, publications and team members.
 *   - Invariant: only `is_draft = 0` events/talks are indexed.
 */
import { adminError, getAdminDb, requireAdmin } from '../../../lib/auth.js';
import { json } from '../../../lib/validate.js';
import { rebuildSearchIndex } from '../../../lib/search-index.js';

export async function onRequestPost(context) {
  try {
    const session = await requireAdmin(context);
    if (!session.valid) return json({ error: 'Unauthorized' }, 401);
    const db = getAdminDb(context);
    const { count } = await rebuildSearchIndex(db);
    return json({ ok: true, count });
  } catch (error) {
    return adminError(error);
  }
}
