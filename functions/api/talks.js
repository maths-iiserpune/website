/**
 * GET /api/talks?series=<slug>&year=<YYYY>&q=<text>
 *
 * Response 200: { items: [Talk] }
 * Errors: 400 { error } on invalid query params.
 */
import { listTalks } from '../../lib/db.js';
import { json, apiError, parseSlugParam, parseYearParam, parseStringParam } from '../../lib/validate.js';

export async function onRequestGet(context) {
  try {
    const params = new URL(context.request.url).searchParams;
    const filters = {
      series: parseSlugParam(params.get('series'), 'series'),
      year: parseYearParam(params.get('year'), 'year'),
      q: parseStringParam(params.get('q'), 'q', 100),
    };
    const data = await listTalks(context.env.DB, filters);
    return json(data);
  } catch (error) {
    return apiError(error);
  }
}
