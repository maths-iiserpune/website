/**
 * GET /api/publications?collection=<mathzine|axiomathica>&year=<YYYY>
 *
 * Response 200: { items: [Publication] }
 * Errors: 400 { error } on invalid query params.
 */
import { listPublications } from '../../lib/db.js';
import {
  json,
  apiError,
  parseEnumParam,
  parseYearParam,
  PUBLICATION_COLLECTIONS,
} from '../../lib/validate.js';

export async function onRequestGet(context) {
  try {
    const params = new URL(context.request.url).searchParams;
    const filters = {
      collection: parseEnumParam(params.get('collection'), PUBLICATION_COLLECTIONS, 'collection'),
      year: parseYearParam(params.get('year'), 'year'),
    };
    const data = await listPublications(context.env.DB, filters);
    return json(data);
  } catch (error) {
    return apiError(error);
  }
}
