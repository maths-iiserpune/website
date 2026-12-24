/**
 * POST /api/admin/logout — destroy the current admin session and clear cookie.
 *
 * Deletes the matching `admin_sessions` row (by SHA-256 hash of the cookie
 * token) and returns `Set-Cookie` with `Max-Age=0`.
 *
 * Always responds 200 `{ ok: true }` with the clear-cookie header, even when
 * the session is already expired/missing, the cookie has a stale password
 * fingerprint, or D1 is unavailable (audit L2: logout must be idempotent and
 * must never trap the user in a logged-in-looking state). The row delete is
 * best-effort: the client discards the cookie regardless.
 */
import {
  adminError,
  buildClearCookie,
  destroySessionByRequest,
} from '../../../lib/auth.js';
import { json } from '../../../lib/validate.js';

export async function onRequestPost(context) {
  try {
    // Best-effort, cookie-driven row cleanup. destroySessionByRequest is a
    // no-op without a cookie token and only issues a bound DELETE by hash.
    if (context.env && context.env.DB) {
      try {
        await destroySessionByRequest(context.env.DB, context.request);
      } catch (error) {
        console.error(
          'Admin logout session cleanup failed:',
          error && error.message ? error.message : String(error)
        );
      }
    }
    return json({ ok: true }, 200, { 'Set-Cookie': buildClearCookie(context.env, context.request) });
  } catch (error) {
    return adminError(error);
  }
}
