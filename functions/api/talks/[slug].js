/**
 * GET /api/talks/:slug — published talk detail.
 *
 * Response 200: Talk
 * Errors: 400 invalid slug, 404 { error: 'Not found' } for missing/draft.
 */
import { getTalkBySlug } from '../../../lib/db.js';
import { json, apiError, parseSlug } from '../../../lib/validate.js';

export async function onRequestGet(context) {
  try {
    const slug = parseSlug(context.params.slug, 'slug');
    const talk = await getTalkBySlug(context.env.DB, slug);
    if (!talk) return json({ error: 'Not found' }, 404);
    return json(talk);
  } catch (error) {
    return apiError(error);
  }
}
