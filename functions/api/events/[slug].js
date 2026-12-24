/**
 * GET /api/events/:slug — published event detail with ordered sessions.
 *
 * Response 200: { ...Event, sessions: [Session] }
 * Errors: 400 invalid slug, 404 { error: 'Not found' } for missing/draft.
 */
import { getEventBySlug } from '../../../lib/db.js';
import { json, apiError, parseSlug } from '../../../lib/validate.js';

export async function onRequestGet(context) {
  try {
    const slug = parseSlug(context.params.slug, 'slug');
    const event = await getEventBySlug(context.env.DB, slug);
    if (!event) return json({ error: 'Not found' }, 404);
    return json(event);
  } catch (error) {
    return apiError(error);
  }
}
