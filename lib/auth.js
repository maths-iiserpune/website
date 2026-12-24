/**
 * lib/auth.js — shared admin authentication, cookie handling, D1 rate limiting,
 * request body parsing, and admin JSON response helpers.
 *
 * Security model (single shared admin password):
 *   - Password comes from `env.ADMIN_PASSWORD` (Cloudflare secret). When the
 *     secret is missing/empty every admin entry point FAILS CLOSED and never
 *     leaks configuration details.
 *   - Comparison is timing-safe: both candidate and expected password are
 *     SHA-256 hashed (fixed-length digests) and compared with
 *     `crypto.subtle.timingSafeEqual` (Cloudflare extension) — falling back to
 *     a constant-time byte loop only when that API is unavailable.
 *   - Login attempts are rate-limited per client IP in `login_attempts`:
 *     max 5 failed attempts per 15-minute window. Each attempt atomically
 *     reserves/increments the IP's counter with a single UPSERT...RETURNING
 *     BEFORE the password is checked, so concurrent requests cannot race past
 *     the limit. Attempts 1..5 are verified normally; the 6th (counter > 5) is
 *     rejected with HTTP 429. A successful login clears the row.
 *   - Session tokens are 32 random bytes (base64url). ONLY the SHA-256 hex
 *     hash is stored in `admin_sessions.token_hash`; raw tokens are never
 *     stored or logged. Sessions expire after 12 hours.
 *   - Each session stores `pw_fingerprint` = a self-describing PBKDF2-HMAC-SHA256
 *     verifier of ADMIN_PASSWORD:
 *     `pbkdf2$<iterations>$<saltHex>$<hashHex>` (16-byte random salt per
 *     session, 100 000 iterations, 32-byte derived hash — never the password
 *     itself). `validateSession` parses the stored encoding, re-derives with
 *     the stored salt/iterations and the CURRENT `env.ADMIN_PASSWORD`, and
 *     compares in constant time. If ADMIN_PASSWORD is rotated/unset, or a
 *     legacy/NULL/malformed row is found, the session is deleted and treated
 *     as invalid (fail closed).
 *   - Cookie `mc_admin` is `HttpOnly; Secure; SameSite=Strict; Path=/` with
 *     `Max-Age` matching the session TTL. `Secure` is omitted ONLY for plain
 *     HTTP requests to `http://127.0.0.1` or `http://localhost` (the request
 *     URL when supplied by the caller, else `env.SITE_URL`).
 *
 * Admin routes MUST call `requireAdmin(context)` before doing any work
 * (except `POST /api/admin/login`). All D1 access is parameterized.
 *
 * Exports:
 *   - SESSION_COOKIE, SESSION_TTL_SECONDS, LOGIN_MAX_ATTEMPTS,
 *     LOGIN_WINDOW_SECONDS, BODY_MAX_BYTES
 *   - HttpError
 *   - adminError(error)                       -> JSON error Response
 *   - sha256Hex(value), timingSafeEqualBytes(a, b), verifyAdminPassword(submitted, env)
 *   - generateSessionToken(), parseCookies(header), getClientIp(request)
 *   - buildSessionCookie(token, env, request), buildClearCookie(env, request)
 *   - reserveLoginAttempt(db, ip), clearLoginFailures(db, ip)
 *   - createSession(db, env), destroySessionByRequest(db, request), requireAdmin(context)
 *   - readJsonBody(request), parseIdParam(value), assertAllowedFields(body, allowed),
 *     getAdminDb(context), assertAdminConfigured(env), translateD1Error(error)
 *   - Admin field validators: cleanOptionalText, cleanRequiredText, parseAdminInt,
 *     parseAdminFlag, parseAdminEnum, parseAdminSlug, parseAdminDate,
 *     parseAdminAsset, parseAdminAssetPatch, parseAdminUrl, parseAdminYoutubeId
 */
import { json, ValidationError } from './validate.js';
import { resolveAsset, safeExternalUrl } from './storage.js';

export const SESSION_COOKIE = 'mc_admin';
export const SESSION_TTL_SECONDS = 12 * 60 * 60; // 12 hours
export const LOGIN_MAX_ATTEMPTS = 5;
export const LOGIN_WINDOW_SECONDS = 15 * 60; // 15 minutes
export const BODY_MAX_BYTES = 256 * 1024; // 256 KiB request body cap

/**
 * Error carrying an HTTP status for admin endpoints. Anything that is not an
 * HttpError or ValidationError is masked as a generic 500 by adminError().
 */
export class HttpError extends Error {
  /**
   * @param {string} message
   * @param {number} status
   * @param {Record<string, string>} [headers]
   */
  constructor(message, status = 400, headers = null) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.headers = headers;
  }
}

/**
 * Convert a thrown error into a JSON Response without leaking internals.
 * @param {unknown} error
 * @returns {Response}
 */
export function adminError(error) {
  if (error instanceof HttpError) {
    let headers = null;
    if (error.headers) {
      headers = new Headers(error.headers);
    }
    const res = json({ error: error.message }, error.status);
    if (headers) {
      const merged = new Headers(res.headers);
      for (const [k, v] of headers.entries()) merged.set(k, v);
      return new Response(res.body, { status: res.status, headers: merged });
    }
    return res;
  }
  if (error instanceof ValidationError) {
    return json({ error: error.message }, 400);
  }
  console.error('Unhandled admin API error:', error && error.message ? error.message : String(error));
  return json({ error: 'Internal server error' }, 500);
}

/* -------------------------------------------------------------------------- */
/* Crypto helpers                                                             */
/* -------------------------------------------------------------------------- */

const encoder = new TextEncoder();

/** SHA-256 hex digest of a UTF-8 string. */
export async function sha256Hex(value) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(String(value)));
  const bytes = new Uint8Array(digest);
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

/**
 * Constant-time byte comparison of two equal-length digests (callers always
 * pass fixed 32-byte SHA-256 / PBKDF2-HMAC-SHA256 digests). Uses Cloudflare's non-standard
 * `crypto.subtle.timingSafeEqual` extension when present, and falls back to a
 * hand-rolled constant-time XOR loop only when that API is unavailable.
 *
 * Both inputs should be hashed to a fixed length first (see
 * `verifyAdminPassword`) so a length mismatch cannot leak secret length. If
 * mismatched lengths do arrive, we still compare only equal-length buffers and
 * negate the result (per Cloudflare guidance) instead of returning early.
 * @param {Uint8Array} a
 * @param {Uint8Array} b
 * @returns {boolean}
 */
export function timingSafeEqualBytes(a, b) {
  if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array)) return false;
  if (a.length === 0 || b.length === 0) return false;
  const subtle = typeof crypto !== 'undefined' && crypto ? crypto.subtle : null;
  if (subtle && typeof subtle.timingSafeEqual === 'function') {
    if (a.length !== b.length) return !subtle.timingSafeEqual(a, a);
    return subtle.timingSafeEqual(a, b);
  }
  // Fallback (non-Cloudflare runtimes): constant-time XOR over every byte.
  const len = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < len; i += 1) {
    const av = i < a.length ? a[i] : 0;
    const bv = i < b.length ? b[i] : 0;
    diff |= av ^ bv;
  }
  return diff === 0;
}

/**
 * Verify a submitted admin password against `env.ADMIN_PASSWORD`.
 * Returns false when ADMIN_PASSWORD is missing/empty (fail closed).
 * @param {unknown} submitted
 * @param {Record<string, unknown>} env
 * @returns {Promise<boolean>}
 */
export async function verifyAdminPassword(submitted, env) {
  const expected = env && typeof env.ADMIN_PASSWORD === 'string' ? env.ADMIN_PASSWORD : '';
  if (expected.length === 0) return false;
  if (typeof submitted !== 'string' || submitted.length === 0) return false;
  if (submitted.length > 1024 || expected.length > 1024) return false;
  const [aHex, bHex] = await Promise.all([sha256Hex(submitted), sha256Hex(expected)]);
  const a = hexToBytes(aHex);
  const b = hexToBytes(bHex);
  return timingSafeEqualBytes(a, b);
}

function hexToBytes(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(hex.substr(i * 2, 2), 16);
  }
  return out;
}

/** True when ADMIN_PASSWORD is configured (non-empty string). */
function adminConfigured(env) {
  return Boolean(env && typeof env.ADMIN_PASSWORD === 'string' && env.ADMIN_PASSWORD.length > 0);
}

/* -------------------------------------------------------------------------- */
/* Tokens & cookies                                                           */
/* -------------------------------------------------------------------------- */

function base64Url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Generate a 32-byte random session token (base64url, 43 chars). */
export function generateSessionToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return base64Url(bytes);
}

/** Parse a Cookie header into a plain map (first value wins). */
export function parseCookies(header) {
  const out = {};
  if (typeof header !== 'string' || header.length === 0) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const name = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (!name || Object.prototype.hasOwnProperty.call(out, name)) continue;
    out[name] = value;
  }
  return out;
}

/**
 * Client IP used for the `login_attempts` rate-limit bucket.
 *
 * In production only Cloudflare's `CF-Connecting-IP` header is trusted;
 * `X-Forwarded-For` is client-controlled and MUST NOT select the bucket
 * (otherwise an attacker could rotate spoofed XFF values to dodge the limit).
 * For plain-HTTP local dev requests (`127.0.0.1` / `localhost`, e.g.
 * `wrangler pages dev` where no CF edge exists) we fall back to
 * `X-Forwarded-For` only so local smoke tests can still exercise per-IP
 * limiting. Sanitized and capped; `'unknown'` is the last resort.
 */
export function getClientIp(request) {
  const headers = request && request.headers ? request.headers : new Headers();
  const cf = headers.get('cf-connecting-ip');
  let candidate = cf ? cf.trim() : '';
  if (!candidate && isLocalRequest(request)) {
    const xff = headers.get('x-forwarded-for');
    if (xff) candidate = xff.split(',')[0].trim();
  }
  if (!candidate) return 'unknown';
  candidate = candidate.replace(/[^0-9a-fA-F:.]/g, '').slice(0, 64);
  return candidate || 'unknown';
}

/** Whether cookies may omit `Secure` based on env.SITE_URL (fallback). */
function isLocalDev(env) {
  const siteUrl = env && typeof env.SITE_URL === 'string' ? env.SITE_URL.trim() : '';
  return siteUrl.startsWith('http://127.0.0.1') || siteUrl.startsWith('http://localhost');
}

/** Whether cookies may omit `Secure` based on the actual request URL. */
function isLocalRequest(request) {
  if (!request || typeof request.url !== 'string') return false;
  try {
    const url = new URL(request.url);
    return (
      url.protocol === 'http:' &&
      (url.hostname === '127.0.0.1' || url.hostname === 'localhost')
    );
  } catch {
    return false;
  }
}

/** True when the cookie may omit `Secure` (local plain-HTTP request only). */
function isLocalCookieContext(env, request) {
  if (request !== undefined && request !== null) return isLocalRequest(request);
  return isLocalDev(env);
}

/** Build the Set-Cookie header value for a fresh session token. */
export function buildSessionCookie(token, env, request) {
  const parts = [
    `${SESSION_COOKIE}=${token}`,
    'HttpOnly',
    'SameSite=Strict',
    'Path=/',
    `Max-Age=${SESSION_TTL_SECONDS}`,
  ];
  if (!isLocalCookieContext(env, request)) parts.splice(1, 0, 'Secure');
  return parts.join('; ');
}

/** Build the Set-Cookie header value that clears the session cookie. */
export function buildClearCookie(env = {}, request) {
  const parts = [`${SESSION_COOKIE}=`, 'HttpOnly', 'SameSite=Strict', 'Path=/', 'Max-Age=0'];
  if (!isLocalCookieContext(env, request)) parts.splice(1, 0, 'Secure');
  return parts.join('; ');
}

/* -------------------------------------------------------------------------- */
/* Rate limiting (login_attempts)                                             */
/* -------------------------------------------------------------------------- */

/**
 * Atomically reserve + check one login attempt for `ip` BEFORE the password is
 * verified (closes the check-then-act race: the read, conditional reset and
 * increment happen in one UPSERT ... RETURNING statement).
 *
 * Semantics: a fresh (or expired) 15-minute window starts at attempts = 1;
 * otherwise attempts increments by 1. Returns `{ blocked, attempts, retryAfter }`.
 *   - attempts 1..5  -> not blocked (caller verifies the password; a wrong
 *                       password simply leaves the reservation in place -> 401)
 *   - attempts 6+    -> blocked (caller returns 429 + Retry-After)
 * On a successful login the caller clears the row via `clearLoginFailures`.
 *
 * A stored `window_start` in the future (clock skew, manual edit) is treated
 * as stale: it is reset to `now` so it can never extend the lockout beyond
 * one full window, and `retryAfter` is clamped to `[1, LOGIN_WINDOW_SECONDS]`.
 */
export async function reserveLoginAttempt(db, ip) {
  const nowSql = sqlNow();
  const row = await db
    .prepare(
      `INSERT INTO login_attempts (ip, attempts, window_start)
       VALUES (?, 1, ?)
       ON CONFLICT(ip) DO UPDATE SET
         attempts = CASE
           WHEN julianday(window_start) IS NULL
             OR julianday(window_start) > julianday(?)
             OR (julianday(?) - julianday(window_start)) * 86400 >= ?
           THEN 1
           ELSE attempts + 1
         END,
         window_start = CASE
           WHEN julianday(window_start) IS NULL
             OR julianday(window_start) > julianday(?)
             OR (julianday(?) - julianday(window_start)) * 86400 >= ?
           THEN ?
           ELSE window_start
         END
       RETURNING attempts, window_start`
    )
    .bind(
      ip,
      nowSql,
      nowSql,
      nowSql,
      LOGIN_WINDOW_SECONDS,
      nowSql,
      nowSql,
      LOGIN_WINDOW_SECONDS,
      nowSql
    )
    .first();

  const attempts = row ? Number(row.attempts) : 1;
  if (!Number.isFinite(attempts) || attempts <= LOGIN_MAX_ATTEMPTS) {
    return { blocked: false, attempts: Number.isFinite(attempts) ? attempts : 1, retryAfter: 0 };
  }
  let retryAfter = LOGIN_WINDOW_SECONDS;
  const windowStart = parseSqlDate(row.window_start);
  if (windowStart) {
    const elapsedSec = Math.floor((Date.now() - windowStart.getTime()) / 1000);
    // Never exceed one full window and never return a non-positive delay.
    retryAfter = Math.min(LOGIN_WINDOW_SECONDS, Math.max(1, LOGIN_WINDOW_SECONDS - elapsedSec));
  }
  return { blocked: true, attempts, retryAfter };
}

/** Clear rate-limit state after a successful login. */
export async function clearLoginFailures(db, ip) {
  await db.prepare('DELETE FROM login_attempts WHERE ip = ?').bind(ip).run();
}

/** SQLite `YYYY-MM-DD HH:MM:SS` UTC timestamp. */
function sqlNow(date = new Date()) {
  return date.toISOString().replace('T', ' ').slice(0, 19);
}

function parseSqlDate(value) {
  if (typeof value !== 'string' || value.trim() === '') return null;
  const normalized = value.includes('T') ? value : value.replace(' ', 'T') + 'Z';
  const d = new Date(normalized);
  return Number.isNaN(d.getTime()) ? null : d;
}

/* -------------------------------------------------------------------------- */
/* Sessions                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * PBKDF2-HMAC-SHA256 parameters for `admin_sessions.pw_fingerprint`.
 *
 * Stored encoding (self-describing, no schema migration needed):
 *   `pbkdf2$<iterations>$<saltHex>$<hashHex>`
 * where `<saltHex>` is 16 random bytes (32 hex chars) and `<hashHex>` is the
 * 32-byte derived key (64 hex chars). The password itself is never stored.
 * Legacy 64-hex `sha256('pw:v1:' + pw)` values, NULL, and any malformed value
 * fail closed (session row deleted) so pre-existing sessions simply sign in
 * again.
 */
const PASSWORD_KDF_PREFIX = 'pbkdf2';
const PASSWORD_KDF_ITERATIONS = 100000;
const PASSWORD_KDF_SALT_BYTES = 16;
const PASSWORD_KDF_HASH_BYTES = 32;
const PASSWORD_KDF_MAX_ITERATIONS = 5_000_000;
const PBKDF2_SALT_RE = /^[0-9a-f]{32}$/;
const PBKDF2_HASH_RE = /^[0-9a-f]{64}$/;

function bytesToHex(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) out += bytes[i].toString(16).padStart(2, '0');
  return out;
}

/**
 * Derive PBKDF2-HMAC-SHA256 bits (WebCrypto) for `password` with `saltHex`.
 * Returns the derived bytes, or null when the runtime cannot derive (fail
 * closed at the callers).
 * @param {string} password
 * @param {string} saltHex
 * @param {number} iterations
 * @returns {Promise<Uint8Array | null>}
 */
async function derivePasswordBits(password, saltHex, iterations) {
  try {
    const key = await crypto.subtle.importKey(
      'raw',
      encoder.encode(password),
      'PBKDF2',
      false,
      ['deriveBits']
    );
    const bits = await crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        salt: hexToBytes(saltHex),
        iterations,
        hash: 'SHA-256',
      },
      key,
      PASSWORD_KDF_HASH_BYTES * 8
    );
    return new Uint8Array(bits);
  } catch {
    return null;
  }
}

/**
 * Compute a fresh `pw_fingerprint` verifier for the current ADMIN_PASSWORD.
 * Returns null when ADMIN_PASSWORD is unset/empty (callers fail closed) or
 * when WebCrypto derivation fails.
 */
async function passwordFingerprint(env) {
  const pw = env && typeof env.ADMIN_PASSWORD === 'string' ? env.ADMIN_PASSWORD : '';
  if (pw.length === 0) return null;
  const salt = new Uint8Array(PASSWORD_KDF_SALT_BYTES);
  crypto.getRandomValues(salt);
  const saltHex = bytesToHex(salt);
  const derived = await derivePasswordBits(pw, saltHex, PASSWORD_KDF_ITERATIONS);
  if (!derived) return null;
  return `${PASSWORD_KDF_PREFIX}$${PASSWORD_KDF_ITERATIONS}$${saltHex}$${bytesToHex(derived)}`;
}

/**
 * Parse a stored `pw_fingerprint` verifier into `{ iterations, saltHex,
 * hash }`, or null when the value is NULL/legacy/malformed. `hash` is the
 * expected derived bytes (Uint8Array) for a constant-time comparison.
 * @param {unknown} stored
 * @returns {{ iterations: number, saltHex: string, hash: Uint8Array } | null}
 */
function parsePasswordFingerprint(stored) {
  if (typeof stored !== 'string' || stored.length === 0 || stored.length > 256) return null;
  const parts = stored.split('$');
  if (parts.length !== 4) return null;
  const [prefix, iterationsRaw, saltHex, hashHex] = parts;
  if (prefix !== PASSWORD_KDF_PREFIX) return null;
  if (!/^[1-9]\d{0,6}$/.test(iterationsRaw)) return null;
  const iterations = Number(iterationsRaw);
  if (!Number.isSafeInteger(iterations) || iterations > PASSWORD_KDF_MAX_ITERATIONS) return null;
  if (!PBKDF2_SALT_RE.test(saltHex) || !PBKDF2_HASH_RE.test(hashHex)) return null;
  return { iterations, saltHex, hash: hexToBytes(hashHex) };
}

/**
 * True when `stored` is a valid verifier for the CURRENT ADMIN_PASSWORD.
 * Compares the stored hash against a fresh derivation using the stored salt
 * and iteration count in constant time. Any malformed/legacy value, unset
 * password, or derivation failure returns false (caller deletes + rejects).
 */
async function passwordFingerprintMatches(stored, env) {
  const parsed = parsePasswordFingerprint(stored);
  if (!parsed) return false;
  const pw = env && typeof env.ADMIN_PASSWORD === 'string' ? env.ADMIN_PASSWORD : '';
  if (pw.length === 0) return false;
  const derived = await derivePasswordBits(pw, parsed.saltHex, parsed.iterations);
  if (!derived || derived.length !== parsed.hash.length) return false;
  return timingSafeEqualBytes(derived, parsed.hash);
}

/**
 * Create a session row and return the RAW token (never stored) plus expiry.
 * @returns {Promise<{ token: string, expires_at: string }>}
 */
export async function createSession(db, env) {
  const token = generateSessionToken();
  const tokenHash = await sha256Hex(token);
  const fingerprint = await passwordFingerprint(env);
  if (fingerprint === null) {
    // Fail closed: never mint a session when the password is not configured.
    throw new HttpError('Admin login is unavailable', 503);
  }
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_TTL_SECONDS * 1000);
  const createdSql = sqlNow(now);
  const expiresSql = sqlNow(expires);
  await db
    .prepare(
      `INSERT INTO admin_sessions (token_hash, created_at, expires_at, pw_fingerprint)
       VALUES (?, ?, ?, ?)`
    )
    .bind(tokenHash, createdSql, expiresSql, fingerprint)
    .run();
  return { token, expires_at: expiresSql };
}

/** Read the raw session token from the request cookies (or null). */
function readSessionToken(request) {
  const cookies = parseCookies(request.headers.get('cookie'));
  const token = cookies[SESSION_COOKIE];
  if (typeof token !== 'string' || token.length < 16 || token.length > 256) return null;
  return token;
}

/** Delete the session referenced by this request's cookie, if valid. */
export async function destroySessionByRequest(db, request) {
  const token = readSessionToken(request);
  if (!token) return false;
  const tokenHash = await sha256Hex(token);
  const res = await db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').bind(tokenHash).run();
  return Boolean(res && res.meta && res.meta.changes > 0);
}

/**
 * Verify the request's session cookie against `admin_sessions`.
 * Returns { valid: true, expires_at } or { valid: false }.
 *
 * Sessions are also bound to the current ADMIN_PASSWORD via
 * `pw_fingerprint`: when the stored verifier is missing (NULL legacy row),
 * malformed (including legacy SHA-256 values), or does not verify against the
 * current env password (rotated or unset), the session row is deleted and the
 * request is treated as unauthenticated (fail closed).
 */
async function validateSession(db, env, request) {
  const token = readSessionToken(request);
  if (!token) return { valid: false };
  const tokenHash = await sha256Hex(token);
  const row = await db
    .prepare('SELECT token_hash, expires_at, pw_fingerprint FROM admin_sessions WHERE token_hash = ?')
    .bind(tokenHash)
    .first();
  if (!row) return { valid: false };

  const fingerprintOk = await passwordFingerprintMatches(row.pw_fingerprint, env);
  if (!fingerprintOk) {
    // Password rotated/unset, or legacy/malformed row: prune + reject.
    await db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').bind(tokenHash).run();
    return { valid: false };
  }

  const expires = parseSqlDate(row.expires_at);
  if (!expires || expires.getTime() <= Date.now()) {
    // Expired: opportunistically prune it.
    await db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').bind(tokenHash).run();
    return { valid: false };
  }
  return { valid: true, expires_at: row.expires_at };
}

/**
 * Auth guard for admin routes. Returns the session info, or null when the
 * request is not authenticated. Callers should respond 401 JSON when null.
 * @returns {Promise<{ valid: boolean, expires_at?: string }>}
 */
export async function requireAdmin(context) {
  if (!context || !context.env || !context.env.DB) return { valid: false };
  const result = await validateSession(context.env.DB, context.env, context.request);
  return result;
}

/** Convenience: get DB or throw 500 if binding missing. */
export function getAdminDb(context) {
  const db = context && context.env ? context.env.DB : null;
  if (!db) throw new HttpError('Admin storage is unavailable', 500);
  return db;
}

/** True when the admin password exists; used to fail closed with 503. */
export function assertAdminConfigured(env) {
  if (!adminConfigured(env)) {
    throw new HttpError('Admin login is unavailable', 503);
  }
}

/**
 * Translate known D1 constraint failures into HttpErrors; return anything
 * else unchanged so adminError() masks it as a generic 500.
 * Usage: `return adminError(translateD1Error(error));`
 * @param {unknown} error
 * @returns {unknown}
 */
export function translateD1Error(error) {
  const message = error && error.message ? String(error.message) : '';
  if (/UNIQUE constraint failed/i.test(message)) {
    return new HttpError('A record with that unique value already exists', 409);
  }
  if (/FOREIGN KEY constraint failed/i.test(message)) {
    return new HttpError('Referenced record does not exist', 400);
  }
  if (/CHECK constraint failed/i.test(message)) {
    return new HttpError('One or more fields failed validation', 400);
  }
  if (/NOT NULL constraint failed/i.test(message)) {
    return new HttpError('A required field is missing', 400);
  }
  return error;
}

/* -------------------------------------------------------------------------- */
/* Request parsing helpers                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Safely read and parse a JSON request body (capped at BODY_MAX_BYTES).
 * Returns {} for an empty body. Throws HttpError(413) for too-large bodies and
 * ValidationError(400) for malformed JSON / non-object payloads.
 * @param {Request} request
 * @returns {Promise<Record<string, unknown>>}
 */
export async function readJsonBody(request, options = {}) {
  const { allowArray = false } = options;
  const contentLength = request.headers.get('content-length');
  if (contentLength && Number(contentLength) > BODY_MAX_BYTES) {
    throw new HttpError('Request body too large', 413);
  }
  let text;
  try {
    text = await request.text();
  } catch {
    throw new ValidationError('Could not read request body');
  }
  // Measure UTF-8 byte length (not UTF-16 code units) so multi-byte payloads
  // cannot bypass the cap.
  if (encoder.encode(text).length > BODY_MAX_BYTES) {
    throw new HttpError('Request body too large', 413);
  }
  if (text.trim() === '') return {};
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ValidationError('Malformed JSON body');
  }
  if (parsed === null || typeof parsed !== 'object') {
    throw new ValidationError('JSON body must be an object');
  }
  if (Array.isArray(parsed) && !allowArray) {
    throw new ValidationError('JSON body must be an object');
  }
  return parsed;
}

/**
 * Reject a body containing keys outside the allowlist. Null/undefined-safe.
 * @param {Record<string, unknown>} body
 * @param {Iterable<string>} allowedFields
 */
export function assertAllowedFields(body, allowedFields) {
  const allowed = new Set(allowedFields);
  for (const key of Object.keys(body)) {
    if (!allowed.has(key)) {
      throw new ValidationError(`Unknown field: ${key}`, key);
    }
  }
}

/** Parse a positive integer path id (from context.params.id). */
export function parseIdParam(value, field = 'id') {
  const raw = typeof value === 'number' ? String(value) : value;
  if (typeof raw !== 'string' || !/^[1-9]\d{0,15}$/.test(raw.trim())) {
    throw new ValidationError(`${field} must be a positive integer`, field);
  }
  const n = Number(raw.trim());
  if (!Number.isSafeInteger(n)) throw new ValidationError(`${field} is out of range`, field);
  return n;
}

/* -------------------------------------------------------------------------- */
/* Admin field validators                                                     */
/* -------------------------------------------------------------------------- */

/** Trim a string field; returns null when empty/absent. */
export function cleanOptionalText(value, field, maxLength = 500) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new ValidationError(`${field} must be a string`, field);
  const trimmed = value.trim();
  if (trimmed === '') return null;
  if (trimmed.length > maxLength) {
    throw new ValidationError(`${field} must be at most ${maxLength} characters`, field);
  }
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(trimmed)) {
    throw new ValidationError(`${field} contains invalid control characters`, field);
  }
  return trimmed;
}

/** Trim a required string field. */
export function cleanRequiredText(value, field, maxLength = 500) {
  const text = cleanOptionalText(value, field, maxLength);
  if (text === null) throw new ValidationError(`${field} is required`, field);
  return text;
}

/** Coerce/validate an integer field from JSON input. Returns null if absent. */
export function parseAdminInt(value, field, opts = {}) {
  if (value === undefined || value === null || value === '') return null;
  const { min = -2147483648, max = 2147483647 } = opts;
  let n;
  if (typeof value === 'number') {
    n = value;
  } else if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) {
    n = Number(value.trim());
  } else {
    throw new ValidationError(`${field} must be an integer`, field);
  }
  if (!Number.isSafeInteger(n) || n < min || n > max) {
    throw new ValidationError(`${field} is out of range`, field);
  }
  return n;
}

/** Parse an optional boolean-ish flag to 0/1; null when absent. */
export function parseAdminFlag(value, field) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'number') {
    if (value === 0 || value === 1) return value;
    throw new ValidationError(`${field} must be a boolean`, field);
  }
  if (typeof value === 'string') {
    const v = value.trim().toLowerCase();
    if (['1', 'true', 'yes', 'on'].includes(v)) return 1;
    if (['0', 'false', 'no', 'off'].includes(v)) return 0;
  }
  throw new ValidationError(`${field} must be a boolean`, field);
}

/** Parse an optional enum string; null when absent/empty. */
export function parseAdminEnum(value, allowed, field) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') throw new ValidationError(`${field} must be a string`, field);
  const v = value.trim();
  if (v === '') return null;
  if (!allowed.includes(v)) {
    throw new ValidationError(`${field} must be one of: ${allowed.join(', ')}`, field);
  }
  return v;
}

/** Parse an optional slug (lowercase, digits, single hyphens). */
export function parseAdminSlug(value, field = 'slug', required = false) {
  if (value === undefined || value === null || value === '') {
    if (required) throw new ValidationError(`${field} is required`, field);
    return null;
  }
  if (typeof value !== 'string') throw new ValidationError(`${field} must be a string`, field);
  const raw = value.trim();
  if (raw === '') {
    if (required) throw new ValidationError(`${field} is required`, field);
    return null;
  }
  if (raw.length > 96 || !/^[a-z0-9-]+$/.test(raw) || raw.startsWith('-') || raw.endsWith('-') || raw.includes('--')) {
    throw new ValidationError(`${field} must use lowercase letters, digits and single hyphens`, field);
  }
  return raw;
}

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
// Seconds are REQUIRED before a fractional part is accepted, so `HH:mm.5`
// (unparseable by both SQLite `datetime()` and JS `Date`) is rejected.
const ISO_DATETIME_RE =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:?\d{2})?$/;

/** Canonical Indian Standard Time offset appended to naive datetimes. */
const IST_OFFSET_SUFFIX = '+05:30';

/** True when (y, m, d) is a real calendar date (rejects 2025-02-30 etc.). */
function isValidCalendarDate(y, m, d) {
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const probe = new Date(Date.UTC(y, m - 1, d));
  return (
    probe.getUTCFullYear() === y && probe.getUTCMonth() === m - 1 && probe.getUTCDate() === d
  );
}

/** True when `value` is parseable by JS `Date` (invalid dates are rejected). */
function isJsParseableDate(value) {
  return !Number.isNaN(new Date(value).getTime());
}

/**
 * Parse an optional date/datetime string. Strict ISO only:
 *   - date:     `YYYY-MM-DD`
 *   - datetime: `YYYY-MM-DD[T ]HH:mm[:ss[.f{1,9}]][Z|±HH:MM|±HHMM]`
 *     (a fractional part requires seconds; `HH:mm.5` is rejected)
 * Every component is range-checked and the calendar date is verified by
 * round-trip (so `2025-02-30` and `2025-13-01` are rejected, unlike `new Date`
 * which would roll them over). Accepted values must also parse via
 * `new Date()`.
 *
 * Canonical timezone rule — naive datetimes are IST (`+05:30`):
 *   - bare `YYYY-MM-DD` (e.g. `delivered_on`) stays a bare calendar date and is
 *     returned verbatim — date-only comparisons (`substr(delivered_on,1,4)`)
 *     rely on this.
 *   - explicit offsets are preserved: `Z` and `±HH:MM` are returned verbatim
 *     (trimmed); the compact `±HHMM` offset is rewritten to `±HH:MM` since
 *     SQLite does NOT parse offsets without the colon.
 *   - naive datetimes (no timezone) are normalized to IST by appending
 *     `+05:30` (and `:00` seconds when absent), so SQLite `datetime()` (which
 *     treats naive input as UTC) and the admin/public UI (which interpret
 *     naive input as IST) agree on the instant.
 * Returns null when absent/empty; throws ValidationError(400) on invalid input.
 */
export function parseAdminDate(value, field) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new ValidationError(`${field} must be a string`, field);
  const raw = value.trim();
  if (raw === '') return null;
  if (raw.length > 40) throw new ValidationError(`${field} is too long`, field);
  if (/[\u0000-\u001f\u007f]/.test(raw)) throw new ValidationError(`${field} contains invalid characters`, field);

  const dm = ISO_DATE_RE.exec(raw);
  if (dm) {
    const [y, m, d] = [Number(dm[1]), Number(dm[2]), Number(dm[3])];
    if (!isValidCalendarDate(y, m, d)) {
      throw new ValidationError(`${field} must be a valid date`, field);
    }
    // Bare date: calendar date, NOT a datetime — never append a timezone.
    return raw;
  }

  const tm = ISO_DATETIME_RE.exec(raw);
  if (!tm) {
    throw new ValidationError(`${field} must be an ISO date (YYYY-MM-DD) or datetime`, field);
  }
  const [y, m, d] = [Number(tm[1]), Number(tm[2]), Number(tm[3])];
  const hh = Number(tm[4]);
  const mi = Number(tm[5]);
  const ss = tm[6] === undefined ? null : Number(tm[6]);
  if (!isValidCalendarDate(y, m, d) || hh > 23 || mi > 59 || (ss !== null && ss > 59)) {
    throw new ValidationError(`${field} must be a valid date`, field);
  }

  const rawTz = tm[8];
  let offset = ''; // normalized `±HH:MM` (empty when naive or `Z`)
  let offsetNeedsRewrite = false;
  if (rawTz && rawTz !== 'Z') {
    const sign = rawTz[0];
    const digits = rawTz.slice(1).replace(':', '');
    const tzH = Number(digits.slice(0, 2));
    const tzM = Number(digits.slice(2, 4));
    if (tzH > 14 || tzM > 59) {
      throw new ValidationError(`${field} has an invalid UTC offset`, field);
    }
    offset = `${sign}${digits.slice(0, 2)}:${digits.slice(2, 4)}`;
    offsetNeedsRewrite = !rawTz.includes(':');
  }

  const datePart = `${tm[1]}-${tm[2]}-${tm[3]}`;
  const timePart = `${tm[4]}:${tm[5]}:${ss === null ? '00' : tm[6]}${
    tm[7] ? `.${tm[7]}` : ''
  }`;
  // Naive datetimes are canonical IST; explicit offsets (`Z` / `±HH:MM`) are
  // used as-is.
  const suffix = rawTz === 'Z' ? 'Z' : offset || IST_OFFSET_SUFFIX;

  // Guard against unparseable/impossible instants using a fully normalized
  // probe string that matches what will actually be stored.
  const probe = `${datePart}T${timePart}${suffix}`;
  if (!isJsParseableDate(probe)) {
    throw new ValidationError(`${field} must be a valid date`, field);
  }

  if (rawTz) {
    // Explicit timezone: rewrite only the compact `±HHMM` offset, else keep
    // the original text verbatim.
    if (!offsetNeedsRewrite) return raw;
    return `${raw.slice(0, raw.length - rawTz.length)}${offset}`;
  }
  // Naive datetime -> normalized to IST (adds `:00` seconds when absent).
  return `${datePart}T${timePart}${suffix}`;
}

/**
 * Parse an optional asset `(provider, ref)` pair. Empty pairs resolve to nulls.
 * When either side is present the pair must validate through `resolveAsset`
 * (the same validation used on public reads) and be storable. `r2` is rejected
 * while R2 is not enabled in v1.
 * @returns {{ provider: string | null, ref: string | null }}
 */
export function parseAdminAsset(providerValue, refValue, providerField, refField) {
  const isBlank = (v) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
  if (isBlank(providerValue) && isBlank(refValue)) return { provider: null, ref: null };
  if (isBlank(providerValue) || isBlank(refValue)) {
    throw new ValidationError(`${providerField} and ${refField} must both be provided`, providerField);
  }
  if (typeof providerValue !== 'string') {
    throw new ValidationError(`${providerField} must be a string`, providerField);
  }
  if (typeof refValue !== 'string') {
    throw new ValidationError(`${refField} must be a string`, refField);
  }
  const provider = providerValue.trim();
  const ref = refValue.trim();
  if (!['external', 'static', 'r2'].includes(provider)) {
    throw new ValidationError(`${providerField} must be one of: external, static, r2`, providerField);
  }
  if (provider === 'r2') {
    throw new ValidationError('R2 assets are not enabled yet', providerField);
  }
  const resolved = resolveAsset(provider, ref);
  if (resolved === null) {
    throw new ValidationError(`${refField} is not a valid ${provider} asset reference`, refField);
  }
  // Store the normalized/validated ref (external URLs canonicalize via URL()).
  return { provider, ref: resolved };
}

/**
 * Partial-update variant of `parseAdminAsset`. When NEITHER `providerField`
 * nor `refField` is present in the request body, the existing stored pair is
 * kept verbatim (unvalidated) so legacy or currently-disabled provider values
 * (e.g. `r2` rows) do not break unrelated edits. As soon as either side is
 * present in the body, the merged pair is fully validated through
 * `parseAdminAsset`.
 *
 * @param {Record<string, unknown>} body
 * @param {Record<string, unknown> | null} existing - raw DB row for updates
 * @param {string} providerField
 * @param {string} refField
 * @returns {{ provider: string | null, ref: string | null }}
 */
export function parseAdminAssetPatch(body, existing, providerField, refField) {
  const has = (key) => Boolean(body) && Object.prototype.hasOwnProperty.call(body, key);
  const providerInBody = has(providerField);
  const refInBody = has(refField);
  if (!providerInBody && !refInBody) {
    const provider = existing ? existing[providerField] : null;
    const ref = existing ? existing[refField] : null;
    return {
      provider: provider === undefined ? null : provider,
      ref: ref === undefined ? null : ref,
    };
  }
  const providerValue = providerInBody ? body[providerField] : existing ? existing[providerField] : undefined;
  const refValue = refInBody ? body[refField] : existing ? existing[refField] : undefined;
  return parseAdminAsset(providerValue, refValue, providerField, refField);
}

/** Parse an optional external URL; empty -> null; invalid -> ValidationError. */
export function parseAdminUrl(value, field) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') throw new ValidationError(`${field} must be a string`, field);
  const raw = value.trim();
  if (raw === '') return null;
  const safe = safeExternalUrl(raw);
  if (safe === null) throw new ValidationError(`${field} must be a valid http(s) URL`, field);
  return safe;
}

/** Parse an optional YouTube video id (11-char alphanumeric/dash/underscore). */
export function parseAdminYoutubeId(value, field = 'youtube_id') {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'string') {
    const raw = value.trim();
    if (raw === '') return null;
    let id = raw;
    const urlMatch = /(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:watch\?v=|embed\/|shorts\/))([A-Za-z0-9_-]{11})/.exec(raw);
    if (urlMatch) id = urlMatch[1];
    if (!/^[A-Za-z0-9_-]{11}$/.test(id)) {
      throw new ValidationError(`${field} must be a valid YouTube video id`, field);
    }
    return id;
  }
  throw new ValidationError(`${field} must be a string`, field);
}
