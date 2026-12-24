/**
 * GET /api/events?series=<slug>&year=<YYYY>&status=<upcoming|ongoing|past>
 *
 * Response 200: { items: [Event] }
 * Errors: 400 { error } on invalid query params.
 */
import { listEvents } from '../../lib/db.js';
import { json, apiError, parseSlugParam, parseYearParam, parseEnumParam } from '../../lib/validate.js';

const STATUSES = ['upcoming', 'ongoing', 'past'];

export async function onRequestGet(context) {
  try {
    const params = new URL(context.request.url).searchParams;
    const filters = {
      series: parseSlugParam(params.get('series'), 'series'),
      year: parseYearParam(params.get('year'), 'year'),
      status: parseEnumParam(params.get('status'), STATUSES, 'status'),
    };
    const data = await listEvents(context.env.DB, filters);
    return json(data);
  } catch (error) {
    return apiError(error);
  }
}
