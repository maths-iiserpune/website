/**
 * GET /api/home — aggregated data for the home page.
 *
 * Response 200:
 * {
 *   announcements: [{ id, title, body_md, cta_label, cta_url, pinned, published_at, expires_at }],
 *   events: { upcoming: [Event], recent: [Event] },
 *   talks: { recent: [Talk] },
 *   publications: [Publication],
 *   settings: { [key: string]: string }
 * }
 */
import { getHomeData } from '../../lib/db.js';
import { json, apiError } from '../../lib/validate.js';

export async function onRequestGet(context) {
  try {
    const data = await getHomeData(context.env.DB);
    return json(data);
  } catch (error) {
    return apiError(error);
  }
}
