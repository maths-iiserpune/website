/**
 * lib/storage.js — resolve stored asset references `(provider, ref)` into
 * safe, browser-usable URLs. No network or DB access here (pure functions).
 *
 * D1 rows store each asset as a provider/ref pair, where provider is one of:
 *
 *   external — `ref` is an absolute http(s) URL (e.g. a Google Drive or Docs
 *              link). Anything else is rejected to block `javascript:`,
 *              `data:`, `vbscript:`, protocol-relative, and credentialed URLs.
 *   static   — `ref` is a site-rooted path under `/assets/` (e.g.
 *              `/assets/logo.svg`) served from `public/assets/`. Path
 *              traversal (`..`), backslashes, encoded separators, control
 *              characters, queries, and fragments are rejected.
 *   r2       — reserved for a future R2 bucket. R2 is not enabled in v1, so
 *              this resolves to `null`; callers render a clean SVG/CSS
 *              fallback (or hide the link). The ref is still schema-checked so
 *              enabling R2 later is a one-function change.
 *
 * Unknown providers, missing refs, and unsafe values always resolve to `null`
 * rather than throwing: a bad asset must never break an API response.
 *
 * Exports:
 *   - resolveAsset(provider, ref)       -> string | null
 *   - resolveAssets(record, specs)      -> { [outKey]: string | null }
 *   - safeExternalUrl(url)              -> string | null
 */

const CONTROL_OR_SPACE_RE = /[\u0000-\u0020\u007f]/;
const MAX_REF_LENGTH = 2048;

// Characters allowed in a static asset ref after `/assets/`.
// Deliberately excludes `?`, `#`, `%`, backslash, quotes, and angle brackets.
const STATIC_REF_RE = /^\/assets\/[A-Za-z0-9][A-Za-z0-9._~!$&'()*+,;=:@/-]*$/;
const STATIC_FORBIDDEN_RE = /(?:^|\/)\.{1,2}(?:\/|$)|\.\./;

/**
 * Validate and normalize an absolute http(s) URL. Returns null if unsafe.
 * @param {unknown} url
 * @returns {string | null}
 */
export function safeExternalUrl(url) {
  if (typeof url !== 'string') return null;
  const raw = url.trim();
  if (raw === '' || raw.length > MAX_REF_LENGTH) return null;
  if (CONTROL_OR_SPACE_RE.test(raw)) return null;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  // Reject embedded credentials (phishing vector); allow ports for dev hosts.
  if (parsed.username !== '' || parsed.password !== '') return null;
  if (!parsed.hostname) return null;
  // normalize to the parsed href (canonical scheme/host casing)
  return parsed.href;
}

/**
 * Validate a static asset ref (site-rooted, under `/assets/`).
 * @param {unknown} ref
 * @returns {string | null}
 */
function resolveStaticAsset(ref) {
  if (typeof ref !== 'string') return null;
  if (ref.length === 0 || ref.length > MAX_REF_LENGTH) return null;
  if (CONTROL_OR_SPACE_RE.test(ref)) return null;
  if (/[?#\\]/.test(ref)) return null;
  if (STATIC_FORBIDDEN_RE.test(ref)) return null;
  if (!STATIC_REF_RE.test(ref)) return null;
  // Disallow a bare directory (`/assets/` or `/assets/foo/`) as an asset URL.
  if (ref.endsWith('/')) return null;
  if (ref.slice('/assets/'.length).split('/').some((seg) => seg === '' || seg === '.' || seg === '..')) {
    return null;
  }
  return ref;
}

/**
 * Validate an R2 object key (no leading slash, no traversal). Resolution is
 * intentionally disabled until an R2 binding exists.
 * @param {unknown} ref
 * @returns {string | null} the validated key, or null
 */
function validateR2Key(ref) {
  if (typeof ref !== 'string') return null;
  if (ref.length === 0 || ref.length > MAX_REF_LENGTH) return null;
  if (CONTROL_OR_SPACE_RE.test(ref)) return null;
  if (ref.startsWith('/') || ref.includes('\\') || ref.includes('?') || ref.includes('#')) return null;
  const segments = ref.split('/');
  if (segments.some((seg) => seg === '' || seg === '.' || seg === '..')) return null;
  return ref;
}

/**
 * Resolve one `(provider, ref)` asset pair to a URL or null.
 *
 * @param {unknown} provider - 'external' | 'static' | 'r2'
 * @param {unknown} ref - stored reference string
 * @returns {string | null}
 */
export function resolveAsset(provider, ref) {
  if (typeof provider !== 'string' || typeof ref !== 'string') return null;
  switch (provider) {
    case 'external':
      return safeExternalUrl(ref);
    case 'static':
      return resolveStaticAsset(ref);
    case 'r2': {
      // R2 is not enabled in v1. Validate the key so malformed legacy rows are
      // still rejected, then fall back cleanly until a public R2 domain is wired.
      const key = validateR2Key(ref);
      return key === null ? null : null;
    }
    default:
      return null;
  }
}

/**
 * Resolve several asset fields on a record at once.
 *
 * `specs` maps an input provider/ref field pair to an output key, e.g.
 *   resolveAssets(row, {
 *     poster: ['poster_provider', 'poster_ref'],
 *     slides: ['slides_provider', 'slides_ref'],
 *   })
 *   // -> { poster: 'https://...' | null, slides: '/assets/...' | null }
 *
 * Unknown/missing input fields yield `null` for that output key.
 *
 * @param {Record<string, unknown> | null | undefined} record
 * @param {Record<string, [string, string]>} specs
 * @returns {Record<string, string | null>}
 */
export function resolveAssets(record, specs) {
  const out = {};
  if (!record || typeof record !== 'object' || !specs || typeof specs !== 'object') {
    return out;
  }
  for (const [outKey, pair] of Object.entries(specs)) {
    if (!Array.isArray(pair) || pair.length !== 2) {
      out[outKey] = null;
      continue;
    }
    out[outKey] = resolveAsset(record[pair[0]], record[pair[1]]);
  }
  return out;
}
