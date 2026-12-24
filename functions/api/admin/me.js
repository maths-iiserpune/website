/**
 * GET /api/admin/me — report whether the caller has a valid admin session.
 *
 * Response 200: { authenticated: true, expires_at }
 * Errors: 401 { error: 'Unauthorized' } when no valid session cookie is present.
 */
import { adminError, requireAdmin } from '../../../lib/auth.js';
import { json } from '../../../lib/validate.js';

export async function onRequestGet(context) {
  try {
    const session = await requireAdmin(context);
    if (!session.valid) return json({ error: 'Unauthorized' }, 401);
    return json({ authenticated: true, expires_at: session.expires_at });
  } catch (error) {
    return adminError(error);
  }
}
