/**
 * functions/api/admin/_lib.js — shared helpers for admin write handlers.
 *
 * NOTE: Pages Functions ignores files whose name starts with `_` when building
 * routes (verified: only the non-underscore files produce route entries), so
 * this module is import-only and never reachable over HTTP.
 *
 * Provides the two write-path primitives used to close audit finding M4
 * (entity write + `search_index` sync not atomic):
 *
 *   - `deleteSearchIndexStmt(db, entityType, entityId)`: a bound DELETE that
 *     delegates to lib/search-index.js `searchIndexDeleteStmt` so a delete +
 *     index-row removal can run in ONE `db.batch([...])` (D1 runs a batch as
 *     one transaction) and the predicate exists in exactly one place.
 *   - `syncSearchIndexResilient(db, entityType, entityId)`: runs
 *     `syncSearchIndex` AFTER the entity write has committed. Because that
 *     recompute needs multiple SELECTs it cannot be folded into the same batch;
 *     instead we never let a sync failure turn a committed write into a 500:
 *     we retry once, then log and report `{ refreshed: false }` so the handler
 *     can still return 2xx with `search_index_refreshed: false`.
 *
 * `syncSearchIndex` is a static import (no cycle: lib/search-index.js imports
 * only lib/storage.js). `events.js` also exports helpers used by the create
 * path; nothing here interpolates user input into SQL.
 */
import { searchIndexDeleteStmt, syncSearchIndex } from '../../../lib/search-index.js';

/**
 * Bound statement that removes an entity's `search_index` row.
 * Thin wrapper over lib/search-index.js `searchIndexDeleteStmt` (which owns
 * the SQL predicate and rejects non-writable entity types such as `'page'`).
 * @param {D1Database} db
 * @param {string} entityType
 * @param {number|string} entityId
 */
export function deleteSearchIndexStmt(db, entityType, entityId) {
  return searchIndexDeleteStmt(db, entityType, entityId);
}

/**
 * Sync an entity's search-index row without failing a committed write.
 * @param {D1Database} db
 * @param {string} entityType
 * @param {number|string} entityId
 * @returns {Promise<boolean>} true when the index is in sync
 */
export async function syncSearchIndexResilient(db, entityType, entityId) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await syncSearchIndex(db, entityType, entityId);
      return true;
    } catch (error) {
      if (attempt === 1) {
        console.error(
          'search_index sync failed after retry:',
          entityType,
          String(entityId),
          error && error.message ? error.message : String(error)
        );
        return false;
      }
    }
  }
  return false;
}
