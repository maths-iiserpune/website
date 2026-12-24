/**
 * /api/admin/publications — admin CRUD for publications (Mathzine issues,
 * Axiomathica PDFs: question papers / solutions / samples).
 *
 * Auth: every method requires a valid admin session cookie (401 otherwise).
 *
 * GET  /api/admin/publications
 *   200: { items: [AdminPublication] }  (all rows, newest year first)
 *
 * POST /api/admin/publications
 *   Body: { collection: 'mathzine'|'axiomathica', year: YYYY,
 *           kind: 'issue'|'question'|'solutions'|'sample', title,
 *           file_provider: 'external'|'static'|'r2', file_ref, sort_order? }
 *   201: { item: AdminPublication }
 *
 * Validation: unknown body fields rejected (400). `file_provider`/`file_ref`
 * are validated through lib/storage.js `resolveAsset` (external http(s) URL or
 * `/assets/...` static path); `r2` is rejected while R2 is not enabled in v1.
 * All SQL is bound.
 *
 * Side effects: refreshes `search_index` for the publication (url `/mathzine`
 * or `/axiomathica`, year, series = collection). The refresh is retried once
 * and never turns a committed write into a 500 (`search_index_refreshed`
 * boolean in the response body).
 *
 * Shared helpers are exported for `./publications/[id].js`.
 */
import {
  adminError,
  assertAllowedFields,
  cleanRequiredText,
  getAdminDb,
  requireAdmin,
  parseAdminAssetPatch,
  parseAdminEnum,
  parseAdminInt,
  readJsonBody,
  translateD1Error,
} from '../../../lib/auth.js';
import { json, PUBLICATION_COLLECTIONS, ValidationError } from '../../../lib/validate.js';
import { resolveAsset } from '../../../lib/storage.js';
import { syncSearchIndexResilient } from './_lib.js';

export const PUBLICATION_KINDS = Object.freeze(['issue', 'question', 'solutions', 'sample']);

export const PUBLICATION_FIELDS = Object.freeze([
  'id',
  'collection',
  'year',
  'kind',
  'title',
  'file_provider',
  'file_ref',
  'file_url',
  'sort_order',
]);

/** Map a raw publications row to its admin editable shape. */
export function mapAdminPublication(row) {
  return {
    id: row.id,
    collection: row.collection,
    year: row.year,
    kind: row.kind,
    title: row.title,
    file_provider: row.file_provider,
    file_ref: row.file_ref,
    file_url: resolveAsset(row.file_provider, row.file_ref),
    sort_order: row.sort_order ?? 0,
  };
}

/** Fetch one admin publication or null. */
export async function getAdminPublicationById(db, id) {
  const row = await db.prepare('SELECT * FROM publications WHERE id = ? LIMIT 1').bind(id).first();
  return row ? mapAdminPublication(row) : null;
}

function has(body, key) {
  return Object.prototype.hasOwnProperty.call(body, key);
}

function merged(body, existing, key) {
  if (has(body, key)) return body[key];
  return existing ? existing[key] : undefined;
}

/**
 * Validate a publication POST/PUT body (omitted fields keep existing values
 * on update).
 */
export function parsePublicationInput(body, existing = null) {
  assertAllowedFields(body, PUBLICATION_FIELDS);

  const collection = parseAdminEnum(
    merged(body, existing, 'collection'),
    PUBLICATION_COLLECTIONS,
    'collection'
  );
  if (collection === null) throw new ValidationError('collection is required', 'collection');

  const year = parseAdminInt(merged(body, existing, 'year'), 'year', { min: 1900, max: 2100 });
  if (year === null) throw new ValidationError('year is required', 'year');

  const kind = parseAdminEnum(merged(body, existing, 'kind'), PUBLICATION_KINDS, 'kind');
  if (kind === null) throw new ValidationError('kind is required', 'kind');

  const title = cleanRequiredText(merged(body, existing, 'title'), 'title', 300);

  // On update, an omitted provider/ref pair keeps the stored values verbatim
  // (legacy rows are not re-validated); a body that supplies either key is
  // fully validated, including the required-pair rule.
  const file = parseAdminAssetPatch(body, existing, 'file_provider', 'file_ref');
  if (file.provider === null || file.ref === null) {
    throw new ValidationError('file_provider and file_ref are required', 'file_ref');
  }

  const sortOrder = parseAdminInt(merged(body, existing, 'sort_order'), 'sort_order', {
    min: -10000,
    max: 10000,
  });

  return {
    collection,
    year,
    kind,
    title,
    file_provider: file.provider,
    file_ref: file.ref,
    sort_order: sortOrder === null ? 0 : sortOrder,
  };
}

export async function onRequestGet(context) {
  try {
    const session = await requireAdmin(context);
    if (!session.valid) return json({ error: 'Unauthorized' }, 401);
    const db = getAdminDb(context);

    const { results } = await db
      .prepare('SELECT * FROM publications ORDER BY year DESC, collection ASC, sort_order ASC, id ASC')
      .all();
    return json({ items: (results || []).map(mapAdminPublication) });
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
    const fields = parsePublicationInput(body, null);

    const result = await db
      .prepare(
        `INSERT INTO publications
           (collection, year, kind, title, file_provider, file_ref, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        fields.collection,
        fields.year,
        fields.kind,
        fields.title,
        fields.file_provider,
        fields.file_ref,
        fields.sort_order
      )
      .run();

    const pubId = Number(result.meta && result.meta.last_row_id);
    if (!Number.isSafeInteger(pubId) || pubId <= 0) {
      throw new Error('Failed to determine new publication id');
    }

    const indexed = await syncSearchIndexResilient(db, 'publication', pubId);
    const item = await getAdminPublicationById(db, pubId);
    return json({ item, search_index_refreshed: indexed }, 201);
  } catch (error) {
    return adminError(translateD1Error(error));
  }
}
