/**
 * api.js — Minimal JSON fetch wrapper for the Maths Club public API.
 * All paths are same-origin under /api. Query strings are built with URLSearchParams.
 */

const API_BASE = '/api';

/** Normalized API error (keeps HTTP status + machine code when available). */
export class ApiError extends Error {
  constructor(message, { status = 0, code = '', payload = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.payload = payload;
  }
}

function buildUrl(path, params) {
  const clean = String(path || '').replace(/^\/+/, '');
  const url = `${API_BASE}/${clean}`;
  if (!params || typeof params !== 'object') return url;

  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue;
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item === undefined || item === null || item === '') continue;
        query.append(key, String(item));
      }
    } else {
      query.append(key, String(value));
    }
  }
  const qs = query.toString();
  return qs ? `${url}?${qs}` : url;
}

/**
 * GET a JSON endpoint.
 * @param {string} path — path relative to /api (e.g. "events" or "/events/slug")
 * @param {Record<string, unknown>} [params] — query params; empty/null/undefined skipped
 * @param {{ signal?: AbortSignal, headers?: Record<string, string> }} [options]
 * @returns {Promise<any>}
 */
export async function apiGet(path, params, options = {}) {
  const url = buildUrl(path, params);
  let response;
  try {
    response = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json', ...(options.headers || {}) },
      credentials: 'same-origin',
      signal: options.signal,
    });
  } catch (err) {
    if (err && err.name === 'AbortError') throw err;
    throw new ApiError('Could not reach the server. Check your connection and try again.', {
      status: 0,
      code: 'network_error',
    });
  }

  const contentType = response.headers.get('content-type') || '';
  let payload = null;
  if (contentType.includes('application/json')) {
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
  } else {
    try {
      const text = await response.text();
      payload = text ? { message: text } : null;
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const message =
      (payload && (payload.error || payload.message)) ||
      `Request failed (${response.status})`;
    throw new ApiError(message, {
      status: response.status,
      code: (payload && payload.code) || '',
      payload,
    });
  }

  return payload;
}

/* --------------------------------------------------------------------------
   Typed endpoint helpers
   -------------------------------------------------------------------------- */

export function getHome(options) {
  return apiGet('home', undefined, options);
}

export function getEvents(params = {}, options) {
  return apiGet('events', params, options);
}

export function getEvent(slug, options) {
  return apiGet(`events/${encodeURIComponent(String(slug ?? ''))}`, undefined, options);
}

export function getTalks(params = {}, options) {
  return apiGet('talks', params, options);
}

export function getTalk(slug, options) {
  return apiGet(`talks/${encodeURIComponent(String(slug ?? ''))}`, undefined, options);
}

export function getPublications(params = {}, options) {
  return apiGet('publications', params, options);
}

export function getTeam(params = {}, options) {
  return apiGet('team', params, options);
}

export function search(params = {}, options) {
  return apiGet('search', params, options);
}

/* --------------------------------------------------------------------------
   Mutating requests (admin endpoints)
   -------------------------------------------------------------------------- */

/**
 * Send a JSON request (POST/PUT/PATCH/DELETE) and parse the JSON response.
 * Same origin + error normalization as `apiGet` (throws `ApiError`).
 * A `body` of `undefined` sends no body; any other value is JSON-encoded.
 * @param {string} method — HTTP method
 * @param {string} path — path relative to /api (e.g. "admin/login")
 * @param {unknown} [body]
 * @param {{ signal?: AbortSignal, headers?: Record<string, string> }} [options]
 * @returns {Promise<any>}
 */
export async function apiSend(method, path, body, options = {}) {
  const url = buildUrl(path);
  const headers = { Accept: 'application/json', ...(options.headers || {}) };
  const init = {
    method: String(method || 'GET').toUpperCase(),
    headers,
    credentials: 'same-origin',
    signal: options.signal,
  };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(url, init);
  } catch (err) {
    if (err && err.name === 'AbortError') throw err;
    throw new ApiError('Could not reach the server. Check your connection and try again.', {
      status: 0,
      code: 'network_error',
    });
  }

  const contentType = response.headers.get('content-type') || '';
  let payload = null;
  if (contentType.includes('application/json')) {
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
  } else {
    try {
      const text = await response.text();
      payload = text ? { message: text } : null;
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const message =
      (payload && (payload.error || payload.message)) ||
      `Request failed (${response.status})`;
    throw new ApiError(message, {
      status: response.status,
      code: (payload && payload.code) || '',
      payload,
    });
  }

  return payload;
}

/** POST a JSON body. */
export function apiPost(path, body, options) {
  return apiSend('POST', path, body, options);
}

/** PUT a JSON body. */
export function apiPut(path, body, options) {
  return apiSend('PUT', path, body, options);
}

/** DELETE a resource (no body). */
export function apiDelete(path, options) {
  return apiSend('DELETE', path, undefined, options);
}

export { buildUrl };
