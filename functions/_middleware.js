/**
 * functions/_middleware.js — global Pages Functions middleware.
 *
 * Runs for every request handled by /functions (see public/_routes.json).
 * Responsibilities:
 *   - Wrap unhandled errors so /api/* always returns JSON 500 (never a stack
 *     trace), and other routes rethrow to the platform 500 page.
 *   - Add baseline security headers that do not conflict with public/_headers
 *     (same values; Headers.set overwrites so there are no duplicates).
 *   - Force `Cache-Control: no-store` on `/api/*` responses (all API data is
 *     live D1 content and must never be cached by browsers or shared proxies).
 *   - Same-origin only: no CORS headers are added.
 *
 * Note: Cloudflare's static-asset layer applies public/_headers to HTML/CSS/JS
 * responses before Functions run; responses produced by Functions (JSON, XML)
 * get their headers here.
 */

const API_CACHE_CONTROL = 'no-store';

const SECURITY_HEADERS = Object.freeze({
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  // Mirrors public/_headers (which does not apply to Functions responses).
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
});

/** Apply security headers without overwriting a more specific existing value. */
function applySecurityHeaders(headers) {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    if (!headers.has(name)) headers.set(name, value);
  }
}

/** Apply all middleware response headers (throws if `headers` is immutable). */
function applyResponseHeaders(headers, apiRequest) {
  applySecurityHeaders(headers);
  if (apiRequest) headers.set('Cache-Control', API_CACHE_CONTROL);
}

/**
 * Clone headers WITHOUT collapsing multiple `Set-Cookie` values: plain
 * `new Headers(source)` (or iterating the source) joins repeated Set-Cookie
 * headers into one comma-joined value, which corrupts cookies that contain
 * commas (e.g. `Expires=Wed, 21 Oct 2030 ...`). Each Set-Cookie is re-appended
 * individually so every cookie remains its own header.
 */
function cloneHeadersPreservingSetCookie(source) {
  const copy = new Headers();
  let setCookies = [];
  if (typeof source.getSetCookie === 'function') {
    setCookies = source.getSetCookie();
  } else if (typeof source.getAll === 'function') {
    setCookies = source.getAll('Set-Cookie');
  }
  for (const [name, value] of source) {
    if (name.toLowerCase() === 'set-cookie') continue;
    copy.append(name, value);
  }
  if (setCookies.length > 0) {
    for (const cookie of setCookies) copy.append('Set-Cookie', cookie);
  } else {
    // Fallback when the runtime exposes neither helper (single Set-Cookie).
    const raw = source.get('set-cookie');
    if (raw !== null) copy.append('Set-Cookie', raw);
  }
  return copy;
}

function isApiPath(pathname) {
  return pathname === '/api' || pathname.startsWith('/api/');
}

/**
 * @param {EventContext} context
 * @returns {Promise<Response>}
 */
export async function onRequest(context) {
  const { request } = context;
  let pathname = '';
  try {
    pathname = new URL(request.url).pathname;
  } catch {
    pathname = '';
  }
  const apiRequest = isApiPath(pathname);

  try {
    const response = await context.next();

    // Prefer mutating the response headers in place (preserves streaming
    // bodies and multiple Set-Cookie headers from future admin routes). If
    // headers are immutable (e.g. a fetched Response), rebuild with a copy.
    // This fallback exists ONLY for header-mutation failures.
    let headers = response.headers;
    try {
      applyResponseHeaders(headers, apiRequest);
    } catch {
      // Fallback: rebuild the response with a cloned header set, preserving
      // every Set-Cookie header as its own header alongside the security /
      // no-store headers (previously this branch returned the original
      // response unmodified whenever Set-Cookie was present, which dropped
      // the security headers and Cache-Control: no-store).
      headers = cloneHeadersPreservingSetCookie(response.headers);
      applyResponseHeaders(headers, apiRequest);
      // Informational statuses (1xx, e.g. 101) cannot be rebuilt with the
      // Response constructor; leave such responses untouched.
      if (response.status < 200) return response;
      // 204/205/304 responses must not carry a body.
      const nullBody = [204, 205, 304].includes(response.status);
      return new Response(nullBody ? null : response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    }

    return response;
  } catch (error) {
    if (apiRequest) {
      console.error('Unhandled API error:', error && error.message ? error.message : String(error));
      const headers = new Headers({
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': API_CACHE_CONTROL,
      });
      applySecurityHeaders(headers);
      return new Response(JSON.stringify({ error: 'Internal server error' }), {
        status: 500,
        headers,
      });
    }
    throw error;
  }
}
