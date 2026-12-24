/**
 * POST /api/admin/login — password-only admin login.
 *
 * Request body: { password: string }
 *
 * Behavior:
 *   - Fails closed with 503 JSON when `env.ADMIN_PASSWORD` is missing/empty.
 *   - The body is parsed and `password` validated (400 malformed/missing, 413
 *     too large) BEFORE any rate-limit reservation, so invalid bodies do not
 *     consume an attempt.
 *   - Rate-limited per client IP via `login_attempts` (5 failed attempts per
 *     15-minute window). Each attempt atomically reserves/increments the IP's
 *     counter (one UPSERT...RETURNING, BEFORE the password check) so concurrent
 *     requests cannot race past the limit. Attempts 1..5 are verified; the 6th
 *     (counter > 5) is rejected 429 with `retry_after` + `Retry-After` before
 *     the password is checked.
 *   - Timing-safe SHA-256 compare of the submitted vs expected password.
 *   - Wrong password: the reservation stays in place, returns 401.
 *   - Success: clears rate-limit row, creates session (hashed token in D1),
 *     sets `mc_admin` cookie, returns { ok: true, expires_at }.
 *
 * Errors: 400 malformed body, 401 wrong password, 429 rate-limited,
 *         503 admin not configured.
 */
import {
  assertAdminConfigured,
  buildSessionCookie,
  clearLoginFailures,
  createSession,
  getClientIp,
  readJsonBody,
  reserveLoginAttempt,
  verifyAdminPassword,
  adminError,
  getAdminDb,
} from '../../../lib/auth.js';
import { json, ValidationError } from '../../../lib/validate.js';

export async function onRequestPost(context) {
  try {
    assertAdminConfigured(context.env);
    const db = getAdminDb(context);
    const ip = getClientIp(context.request);

    // Parse and validate the body BEFORE reserving an attempt, so malformed
    // JSON / missing / oversized passwords return 400/413 without consuming a
    // `login_attempts` slot. The reservation still happens strictly BEFORE
    // `verifyAdminPassword` (closing the check-then-act race).
    const body = await readJsonBody(context.request);
    if (typeof body.password !== 'string' || body.password.length === 0) {
      throw new ValidationError('password is required', 'password');
    }
    if (body.password.length > 1024) {
      throw new ValidationError('password is too long', 'password');
    }

    // Atomically reserve this attempt (starts/advances the 15-minute window)
    // BEFORE verifying the password. Attempts 1..5 proceed to verification;
    // once the counter exceeds 5 every further attempt is rejected with 429.
    const limit = await reserveLoginAttempt(db, ip);
    if (limit.blocked) {
      const retryAfter = Math.max(1, Math.ceil(limit.retryAfter));
      return json(
        { error: 'Too many failed login attempts. Try again later.', retry_after: retryAfter },
        429,
        { 'Retry-After': String(retryAfter) }
      );
    }

    const ok = await verifyAdminPassword(body.password, context.env);
    if (!ok) {
      // The reservation already counted this failure; the NEXT attempt after
      // 5 failures is rejected with 429 above.
      return json({ error: 'Invalid password' }, 401);
    }

    await clearLoginFailures(db, ip);
    const { token, expires_at } = await createSession(db, context.env);
    return json(
      { ok: true, expires_at },
      200,
      { 'Set-Cookie': buildSessionCookie(token, context.env, context.request) }
    );
  } catch (error) {
    return adminError(error);
  }
}
