/**
 * /api/admin/team — admin CRUD for team_members.
 *
 * Auth: every method requires a valid admin session cookie (401 otherwise).
 *
 * GET  /api/admin/team
 *   200: { items: [AdminTeamMember] }  (all years, newest year first,
 *        category 'core' first within a year, then sort_order)
 *
 * POST /api/admin/team
 *   Body: { academic_year: 'YYYY-YY', name, role, category?,
 *           is_current_year?, blurb?, photo_provider?, photo_ref?,
 *           sort_order? }
 *   201: { item: AdminTeamMember }
 *
 * Validation: `academic_year` must be consecutive (`2024-25`), photo assets
 * validated through lib/storage.js (`resolveAsset`), unknown fields rejected.
 *
 * Side effects: refreshes `search_index` for the member with url
 * `/about?year=<academic_year>`, year = first 4 digits, series `'team'`. The
 * refresh is retried once and never turns a committed write into a 500
 * (`search_index_refreshed` boolean in the response body).
 *
 * Asset fields are only re-validated when the body carries one of the pair's
 * keys (`parseAdminAssetPatch`); omitted pairs keep their stored values.
 *
 * Shared helpers are exported for `./team/[id].js`.
 */
import {
  adminError,
  assertAllowedFields,
  cleanOptionalText,
  cleanRequiredText,
  getAdminDb,
  requireAdmin,
  parseAdminAssetPatch,
  parseAdminFlag,
  parseAdminInt,
  readJsonBody,
  translateD1Error,
} from '../../../lib/auth.js';
import { json, parseAcademicYear, ValidationError } from '../../../lib/validate.js';
import { resolveAsset } from '../../../lib/storage.js';
import { syncSearchIndexResilient } from './_lib.js';

export const TEAM_FIELDS = Object.freeze([
  'id',
  'academic_year',
  'is_current_year',
  'name',
  'role',
  'category',
  'blurb',
  'photo_provider',
  'photo_ref',
  'photo_url',
  'sort_order',
]);

const CATEGORY_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;

/** Map a raw team_members row to its admin editable shape. */
export function mapAdminTeamMember(row) {
  return {
    id: row.id,
    academic_year: row.academic_year,
    is_current_year: Number(row.is_current_year) ? 1 : 0,
    name: row.name,
    role: row.role,
    category: row.category,
    blurb: row.blurb ?? '',
    photo_provider: row.photo_provider ?? null,
    photo_ref: row.photo_ref ?? null,
    photo_url: resolveAsset(row.photo_provider, row.photo_ref),
    sort_order: row.sort_order ?? 0,
  };
}

/** Fetch one admin team member or null. */
export async function getAdminTeamMemberById(db, id) {
  const row = await db.prepare('SELECT * FROM team_members WHERE id = ? LIMIT 1').bind(id).first();
  return row ? mapAdminTeamMember(row) : null;
}

function has(body, key) {
  return Object.prototype.hasOwnProperty.call(body, key);
}

function merged(body, existing, key) {
  if (has(body, key)) return body[key];
  return existing ? existing[key] : undefined;
}

/** Validate team member input (omitted fields keep existing values on update). */
export function parseTeamInput(body, existing = null) {
  assertAllowedFields(body, TEAM_FIELDS);

  const academicYearRaw = merged(body, existing, 'academic_year');
  const academicYear = parseAcademicYear(
    typeof academicYearRaw === 'string' ? academicYearRaw : academicYearRaw ?? null,
    'academic_year'
  );
  if (academicYear === null) throw new ValidationError('academic_year is required', 'academic_year');

  const name = cleanRequiredText(merged(body, existing, 'name'), 'name', 200);
  const role = cleanRequiredText(merged(body, existing, 'role'), 'role', 200);

  const categoryRaw = cleanOptionalText(merged(body, existing, 'category'), 'category', 32);
  const category = (categoryRaw === null ? 'core' : categoryRaw.toLowerCase());
  if (!CATEGORY_RE.test(category)) {
    throw new ValidationError(
      'category must use lowercase letters, digits and hyphens (max 32)',
      'category'
    );
  }

  const blurb = cleanOptionalText(merged(body, existing, 'blurb'), 'blurb', 2000) ?? '';

  const photo = parseAdminAssetPatch(body, existing, 'photo_provider', 'photo_ref');

  const isCurrentYear = parseAdminFlag(
    merged(body, existing, 'is_current_year'),
    'is_current_year'
  );
  const sortOrder = parseAdminInt(merged(body, existing, 'sort_order'), 'sort_order', {
    min: -10000,
    max: 10000,
  });

  return {
    academic_year: academicYear,
    is_current_year: isCurrentYear === null ? 0 : isCurrentYear,
    name,
    role,
    category,
    blurb,
    photo_provider: photo.provider,
    photo_ref: photo.ref,
    sort_order: sortOrder === null ? 0 : sortOrder,
  };
}

export async function onRequestGet(context) {
  try {
    const session = await requireAdmin(context);
    if (!session.valid) return json({ error: 'Unauthorized' }, 401);
    const db = getAdminDb(context);

    const { results } = await db
      .prepare(
        `SELECT * FROM team_members
         ORDER BY academic_year DESC, (category = 'core') DESC, sort_order ASC, id ASC`
      )
      .all();
    return json({ items: (results || []).map(mapAdminTeamMember) });
  } catch (error) {
    return adminError(error);
  }
}

export async function onRequestPost(context) {
  try {
    const session = await requireAdmin(context);
    if (!session.valid) return json({ error: 'Unauthorized' }, 401);
    const db = getAdminDb(context);

    const body = await readJsonBody(context.request);
    const fields = parseTeamInput(body, null);

    const result = await db
      .prepare(
        `INSERT INTO team_members
           (academic_year, is_current_year, name, role, category, blurb,
            photo_provider, photo_ref, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        fields.academic_year,
        fields.is_current_year,
        fields.name,
        fields.role,
        fields.category,
        fields.blurb,
        fields.photo_provider,
        fields.photo_ref,
        fields.sort_order
      )
      .run();

    const memberId = Number(result.meta && result.meta.last_row_id);
    if (!Number.isSafeInteger(memberId) || memberId <= 0) {
      throw new Error('Failed to determine new team member id');
    }

    const indexed = await syncSearchIndexResilient(db, 'team', memberId);
    const item = await getAdminTeamMemberById(db, memberId);
    return json({ item, search_index_refreshed: indexed }, 201);
  } catch (error) {
    return adminError(translateD1Error(error));
  }
}
