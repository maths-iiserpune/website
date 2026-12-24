/**
 * GET /api/team?year=<YYYY-YY> — team roster for an academic year.
 *
 * When `year` is omitted, returns the roster flagged as current (or the most
 * recent academic year available).
 *
 * Response 200: { academic_year, is_current_year, items: [TeamMember] }
 * Errors: 400 { error } on an invalid academic year.
 */
import { listTeam } from '../../lib/db.js';
import { json, apiError, parseAcademicYear } from '../../lib/validate.js';

export async function onRequestGet(context) {
  try {
    const params = new URL(context.request.url).searchParams;
    const filters = {
      year: parseAcademicYear(params.get('year'), 'year'),
    };
    const data = await listTeam(context.env.DB, filters);
    return json(data);
  } catch (error) {
    return apiError(error);
  }
}
