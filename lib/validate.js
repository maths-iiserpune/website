/**
 * lib/validate.js — request parsing, validation, and JSON response helpers.
 *
 * Dependency-free (no npm packages) so Cloudflare Pages Functions import it
 * directly with the zero-build setup. All functions are pure and throw
 * ValidationError (status 400) on malformed input; routes catch it with
 * apiError() and return `{ error: "..." }`.
 *
 * Exports:
 *   - json(data, status?, headers?)      -> JSON Response (no-store)
 *   - apiError(error)                    -> JSON error Response (400/500)
 *   - parseStringParam(value, field, max)
 *   - parseIntParam(value, field, opts)
 *   - parseSlug(value, field)
 *   - parseEnumParam(value, allowed, field)
 *   - parseAcademicYear(value, field)
 *   - SEARCH_TYPES, PUBLICATION_COLLECTIONS, SLUG_RE
 *   - escapeXml(text)                    -> sitemap-safe XML text
 *
 * Query parameter convention: undefined, null, or a whitespace-only string
 * means "not provided" and parses to null. Any other invalid value throws
 * ValidationError. This keeps URLs such as `?year=&series=` harmless while
 * rejecting real garbage with HTTP 400.
 */

export const SEARCH_TYPES = Object.freeze(['event', 'talk', 'publication', 'team', 'page']);
export const PUBLICATION_COLLECTIONS = Object.freeze(['mathzine', 'axiomathica']);
export const SLUG_RE = /^[a-z0-9-]+$/;
export const SLUG_MAX = 96;

const ACADEMIC_YEAR_RE = /^(\d{4})-(\d{2})$/;
const YEAR_RE = /^(19|20)\d{2}$/;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;

export class ValidationError extends Error {
  constructor(message, field = null) {
    super(message);
    this.name = 'ValidationError';
    this.status = 400;
    this.field = field;
  }
}

/* -------------------------------------------------------------------------- */
/* Response helpers                                                           */
/* -------------------------------------------------------------------------- */

/**
 * Build a JSON Response with `Cache-Control: no-store` (all API data is live).
 * @param {unknown} data
 * @param {number} [status=200]
 * @param {Record<string, string>} [extraHeaders]
 */
export function json(data, status = 200, extraHeaders = null) {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  if (extraHeaders) {
    for (const [name, value] of Object.entries(extraHeaders)) {
      headers.set(name, value);
    }
  }
  return new Response(JSON.stringify(data), { status, headers });
}

/**
 * Turn a thrown error into a JSON API response. ValidationError -> its 400
 * message; everything else -> generic 500 with no internal details leaked.
 */
export function apiError(error) {
  if (error instanceof ValidationError) {
    return json({ error: error.message }, 400);
  }
  // Do not echo error details to clients; log once for operators.
  console.error('Unhandled API error:', error && error.message ? error.message : String(error));
  return json({ error: 'Internal server error' }, 500);
}

/* -------------------------------------------------------------------------- */
/* Scalar parsers                                                             */
/* -------------------------------------------------------------------------- */

/** Raw query-string value -> trimmed string or null. */
function rawParam(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') {
    throw new ValidationError('Invalid parameter type');
  }
  if (CONTROL_CHAR_RE.test(value)) {
    throw new ValidationError('Invalid control characters in parameter');
  }
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

/**
 * Parse an optional free-text parameter (query `q`, etc.) with a length cap.
 * @returns {string | null}
 */
export function parseStringParam(value, field = 'parameter', maxLength = 120) {
  const raw = rawParam(value);
  if (raw === null) return null;
  if (raw.length > maxLength) {
    throw new ValidationError(`${field} must be at most ${maxLength} characters`, field);
  }
  return raw;
}

/**
 * Parse an optional integer parameter.
 * @param {unknown} value
 * @param {string} field
 * @param {{min?: number, max?: number}} [opts]
 * @returns {number | null}
 */
export function parseIntParam(value, field = 'parameter', opts = {}) {
  const raw = rawParam(value);
  if (raw === null) return null;
  const { min = -2147483648, max = 2147483647 } = opts;
  if (!/^-?\d+$/.test(raw)) {
    throw new ValidationError(`${field} must be an integer`, field);
  }
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < min || n > max) {
    throw new ValidationError(`${field} is out of range`, field);
  }
  return n;
}

/**
 * Parse and validate a REQUIRED slug path parameter (`/^[a-z0-9-]+$/`,
 * 1..SLUG_MAX chars, no leading, trailing or doubled hyphens).
 * @returns {string}
 */
export function parseSlug(value, field = 'slug') {
  const raw = rawParam(value);
  if (raw === null) {
    throw new ValidationError(`${field} is required`, field);
  }
  return assertSlugFormat(raw, field);
}

/**
 * Parse an OPTIONAL slug query parameter (e.g. `?series=pi-week`).
 * Missing/empty -> null; malformed -> ValidationError.
 * @returns {string | null}
 */
export function parseSlugParam(value, field = 'series') {
  const raw = rawParam(value);
  if (raw === null) return null;
  return assertSlugFormat(raw, field);
}

function assertSlugFormat(raw, field) {
  if (raw.length > SLUG_MAX || !SLUG_RE.test(raw) || raw.startsWith('-') || raw.endsWith('-') || raw.includes('--')) {
    throw new ValidationError(`${field} must use lowercase letters, digits and single hyphens`, field);
  }
  return raw;
}

/**
 * Parse an optional enum parameter. Case-sensitive match against `allowed`.
 * @param {unknown} value
 * @param {readonly string[]} allowed
 * @param {string} field
 * @returns {string | null}
 */
export function parseEnumParam(value, allowed, field = 'parameter') {
  const raw = rawParam(value);
  if (raw === null) return null;
  const lower = raw.toLowerCase();
  if (!allowed.includes(lower)) {
    throw new ValidationError(`${field} must be one of: ${allowed.join(', ')}`, field);
  }
  return lower;
}

/**
 * Parse an optional year parameter (four-digit, 1900..2099).
 * @returns {number | null}
 */
export function parseYearParam(value, field = 'year') {
  const raw = rawParam(value);
  if (raw === null) return null;
  if (!YEAR_RE.test(raw)) {
    throw new ValidationError(`${field} must be a four-digit year`, field);
  }
  return Number(raw);
}

/**
 * Parse an optional academic year like `2024-25` (second part must be the
 * first year + 1, last two digits). Stored verbatim in `team_members`.
 * @returns {string | null}
 */
export function parseAcademicYear(value, field = 'year') {
  const raw = rawParam(value);
  if (raw === null) return null;
  const m = ACADEMIC_YEAR_RE.exec(raw);
  if (!m) {
    throw new ValidationError(`${field} must look like 2024-25`, field);
  }
  const start = Number(m[1]);
  const end = Number(m[2]);
  if (start < 1900 || start > 2099 || ((start + 1) % 100) !== end) {
    throw new ValidationError(`${field} must be a consecutive academic year like 2024-25`, field);
  }
  return raw;
}

/* -------------------------------------------------------------------------- */
/* XML escaping (sitemap.xml)                                                 */
/* -------------------------------------------------------------------------- */

// XML 1.0 forbids most C0 control characters even when escaped; strip them.
const XML_INVALID_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g;
const XML_ESCAPES = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&apos;',
};

/**
 * Escape text for XML element content and attribute values.
 * @param {unknown} text
 * @returns {string}
 */
export function escapeXml(text) {
  if (text === null || text === undefined) return '';
  return String(text)
    .replace(XML_INVALID_RE, '')
    .replace(/[&<>"']/g, (ch) => XML_ESCAPES[ch]);
}
