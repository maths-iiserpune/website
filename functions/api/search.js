/**
 * GET /api/search?q=&type=&year=&series=
 *
 * Full-text search over the `search_index` FTS5 table.
 *   - q      : free text (max 120 chars); sanitized into quoted prefix tokens
 *   - type   : event | talk | publication | team | page
 *   - year   : four-digit year
 *   - series : series slug
 *
 * Response 200:
 *   { items: [{ entity_type, title, subtitle, snippet, url, year, series }] }
 * An empty or token-less `q` returns `{ items: [] }` (not an error).
 * Errors: 400 { error } on invalid params.
 *
 * SECURITY CONTRACTS:
 *   - Every field is returned RAW (never HTML-escaped here — escaping in the
 *     API would double-escape once the renderer escapes). Renderers MUST
 *     HTML-escape `title`, `subtitle`, `url` before DOM insertion.
 *   - `snippet` contains ONLY FTS5 `<mark>`/`</mark>` highlight tags around
 *     matched tokens (or a plain subtitle/title fallback). Renderers MUST
 *     escape the entire snippet first, then re-insert ONLY `<mark>`/`</mark>`.
 *   - INVARIANT: `search_index` has no `is_draft` column and MUST only contain
 *     rows derived from `is_draft = 0` content; the index writer (Slice 5/6)
 *     enforces this and Slice 6 must test draft exclusion.
 */
import { search } from '../../lib/db.js';
import {
  json,
  apiError,
  parseStringParam,
  parseEnumParam,
  parseYearParam,
  parseSlugParam,
  SEARCH_TYPES,
} from '../../lib/validate.js';

export async function onRequestGet(context) {
  try {
    const params = new URL(context.request.url).searchParams;
    const filters = {
      q: parseStringParam(params.get('q'), 'q', 120),
      type: parseEnumParam(params.get('type'), SEARCH_TYPES, 'type'),
      year: parseYearParam(params.get('year'), 'year'),
      series: parseSlugParam(params.get('series'), 'series'),
    };
    const data = await search(context.env.DB, filters);
    return json(data);
  } catch (error) {
    return apiError(error);
  }
}
