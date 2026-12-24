/**
 * /api/admin/settings — admin read/upsert for site_settings (key/value pairs).
 *
 * Auth: every method requires a valid admin session cookie (401 otherwise).
 *
 * GET /api/admin/settings
 *   200: { items: [{ key, value }], settings: { [key]: value } }
 *
 * PUT /api/admin/settings
 *   Accepts EITHER:
 *     - an object map:  { "contact_email": "maths@...", "current_academic_year": "2024-25" }
 *     - a pair array:   [{ "key": "contact_email", "value": "maths@..." }, ...]
 *     - a wrapper:      { "settings": <either of the above> }
 *   Upserts each pair with a parameterized `INSERT ... ON CONFLICT(key) DO UPDATE`.
 *   Key format: `[a-z0-9_.-]{1,64}`; value must be a string of at most 2000 chars
 *   (numbers/booleans are coerced to string; null/objects/arrays are rejected).
 *   200: { ok: true, updated: number, items: [{ key, value }] }
 *   Errors: 400 invalid key/value/shape.
 *
 * Known setting keys (not an exclusive allowlist — any valid key is accepted
 * EXCEPT reserved keys starting with `__`; seeded keys per seed/seed.sql):
 *   site_name, contact_email, alumni_contact_email, current_academic_year,
 *   instagram_handle, alumni_page_url,
 *   social_instagram, social_youtube, social_discord,
 *   axiomathica_registration_url, axiomathica_registration_open,
 *   axiomathica_year, axiomathica_exam_date, axiomathica_exam_venue,
 *   axiomathica_fee, axiomathica_registration_label.
 *
 * Per-key value validation for known keys (rejects `javascript:`/`data:` etc.
 * at write time rather than trusting the renderer):
 *   - URL keys (alumni_page_url, social_instagram, social_youtube,
 *     social_discord, axiomathica_registration_url): empty, or an absolute
 *     http(s) URL with no embedded credentials (`safeExternalUrl`).
 *   - Email keys (contact_email, alumni_contact_email): empty, or a plain
 *     `local@domain.tld` address (no whitespace/control chars).
 *   - axiomathica_registration_open: exactly '0' or '1' (admin checkbox
 *     writes flagStrings '0'/'1'; booleans are coerced first).
 */
import {
  adminError,
  getAdminDb,
  requireAdmin,
  readJsonBody,
  translateD1Error,
} from '../../../lib/auth.js';
import { safeExternalUrl } from '../../../lib/storage.js';
import { json, ValidationError } from '../../../lib/validate.js';

const SETTING_KEY_RE = /^[a-z0-9_.-]{1,64}$/;
const RESERVED_KEY_PREFIX = '__';
// Keys that collide with Object.prototype members; reject them (and the `__`
// prefix) so a DB-controlled key can never be mistaken for a built-in property
// when settings maps are read. `SETTING_KEY_RE` already excludes uppercase, so
// `toString`/`valueOf` fail earlier — they are listed for defense in depth.
const RESERVED_SETTING_KEYS = new Set([
  '__proto__',
  'constructor',
  'prototype',
  'toString',
  'toLocaleString',
  'valueOf',
  'hasOwnProperty',
  'isPrototypeOf',
  'propertyIsEnumerable',
]);
const SETTING_VALUE_MAX = 2000;
const MAX_SETTINGS_PER_REQUEST = 100;

const URL_SETTING_KEYS = new Set([
  'alumni_page_url',
  'social_instagram',
  'social_youtube',
  'social_discord',
  'axiomathica_registration_url',
]);
const EMAIL_SETTING_KEYS = new Set(['contact_email', 'alumni_contact_email']);
const BOOLEAN_SETTING_KEYS = new Set(['axiomathica_registration_open']);
const EMAIL_RE = /^[^\s@<>()\[\]\\,;:"]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

/**
 * Per-key value validation for the known settings keys returned by seed/seed.sql.
 * Returns the canonical value to store; throws ValidationError(400) otherwise.
 * Unknown keys pass through unchanged (backward compatible).
 */
function assertSettingValue(key, value, field) {
  if (URL_SETTING_KEYS.has(key)) {
    const trimmed = value.trim();
    if (trimmed === '') return '';
    const safe = safeExternalUrl(trimmed);
    if (safe === null) {
      throw new ValidationError(`${field} value must be a valid http(s) URL`, field);
    }
    return safe;
  }
  if (EMAIL_SETTING_KEYS.has(key)) {
    const trimmed = value.trim();
    if (trimmed === '') return '';
    if (trimmed.length > 254 || !EMAIL_RE.test(trimmed) || /[\u0000-\u001f\u007f]/.test(trimmed)) {
      throw new ValidationError(`${field} value must be a valid email address`, field);
    }
    return trimmed;
  }
  if (BOOLEAN_SETTING_KEYS.has(key)) {
    const trimmed = value.trim();
    if (trimmed !== '0' && trimmed !== '1') {
      throw new ValidationError(`${field} value must be '0' or '1'`, field);
    }
    return trimmed;
  }
  return value;
}

/** Normalize one key/value pair, validating key format and value type/size. */
function normalizePair(key, value, field) {
  if (typeof key !== 'string' || !SETTING_KEY_RE.test(key)) {
    throw new ValidationError(
      `${field} key must match [a-z0-9_.-]{1,64}`,
      field
    );
  }
  if (key.startsWith(RESERVED_KEY_PREFIX)) {
    throw new ValidationError(`${field} key may not start with ${RESERVED_KEY_PREFIX}`, field);
  }
  if (RESERVED_SETTING_KEYS.has(key)) {
    throw new ValidationError(`${field} key is reserved`, field);
  }
  if (value === null || value === undefined) {
    throw new ValidationError(`${field} value is required`, field);
  }
  let str;
  if (typeof value === 'string') {
    str = value;
  } else if (typeof value === 'boolean') {
    // Preserve stringification for generic keys, but map booleans to the
    // canonical '0'/'1' flag form for boolean setting keys so a JSON
    // `{ axiomathica_registration_open: true }` is accepted rather than 400.
    str = BOOLEAN_SETTING_KEYS.has(key) ? (value ? '1' : '0') : String(value);
  } else if (typeof value === 'number') {
    str = String(value);
  } else {
    throw new ValidationError(`${field} value must be a string`, field);
  }
  if (str.length > SETTING_VALUE_MAX) {
    throw new ValidationError(`${field} value must be at most ${SETTING_VALUE_MAX} characters`, field);
  }
  if (/\u0000/.test(str)) {
    throw new ValidationError(`${field} value contains a null character`, field);
  }
  const validated = assertSettingValue(key, str, field);
  return { key, value: validated };
}

/**
 * Parse the PUT body into normalized pairs. Accepts an object map, a pair
 * array, or a `{ settings: ... }` wrapper.
 */
function parseSettingsInput(body) {
  let source = body;
  if (source && typeof source === 'object' && !Array.isArray(source) && 'settings' in source) {
    // Wrapper form: { settings: ... }. Reject if it's the only key? No — allow
    // wrapper only when `settings` is the sole key to avoid ambiguity.
    const keys = Object.keys(source);
    if (keys.length === 1 && keys[0] === 'settings') {
      source = source.settings;
    }
  }

  const pairs = [];
  if (Array.isArray(source)) {
    for (let i = 0; i < source.length; i += 1) {
      const entry = source[i];
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
        throw new ValidationError(`settings[${i}] must be a { key, value } object`, `settings[${i}]`);
      }
      pairs.push(normalizePair(entry.key, entry.value, `settings[${i}]`));
    }
  } else if (source && typeof source === 'object') {
    for (const [key, value] of Object.entries(source)) {
      pairs.push(normalizePair(key, value, `settings.${key}`));
    }
  } else {
    throw new ValidationError('Body must be an object or an array of { key, value } pairs');
  }

  if (pairs.length === 0) {
    throw new ValidationError('No settings provided');
  }
  if (pairs.length > MAX_SETTINGS_PER_REQUEST) {
    throw new ValidationError(`At most ${MAX_SETTINGS_PER_REQUEST} settings per request`);
  }
  // Deduplicate by key (last write wins).
  const map = new Map();
  for (const pair of pairs) map.set(pair.key, pair.value);
  return Array.from(map.entries()).map(([key, value]) => ({ key, value }));
}

async function listAll(db) {
  const { results } = await db.prepare('SELECT key, value FROM site_settings ORDER BY key ASC').all();
  const items = (results || [])
    .filter((r) => r && typeof r.key === 'string')
    .map((r) => ({ key: r.key, value: r.value }));
  // Null-prototype map: DB-controlled keys can never collide with
  // Object.prototype (`__proto__`, `constructor`, …).
  const settings = Object.create(null);
  for (const row of items) settings[row.key] = row.value;
  return { items, settings };
}

export async function onRequestGet(context) {
  try {
    const session = await requireAdmin(context);
    if (!session.valid) return json({ error: 'Unauthorized' }, 401);
    const db = getAdminDb(context);
    const { items, settings } = await listAll(db);
    return json({ items, settings });
  } catch (error) {
    return adminError(error);
  }
}

export async function onRequestPut(context) {
  try {
    const session = await requireAdmin(context);
    if (!session.valid) return json({ error: 'Unauthorized' }, 401);
    const db = getAdminDb(context);

    const body = await readJsonBody(context.request, { allowArray: true });
    const pairs = parseSettingsInput(body);

    const stmtSql = `INSERT INTO site_settings (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`;
    await db.batch(pairs.map((p) => db.prepare(stmtSql).bind(p.key, p.value)));

    const { items, settings } = await listAll(db);
    return json({ ok: true, updated: pairs.length, items, settings });
  } catch (error) {
    return adminError(translateD1Error(error));
  }
}
