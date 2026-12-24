/**
 * shared.js — Small, side-effect-free helpers shared by the Milestone 2
 * page modules. No DOM access at import time.
 *
 * Security notes:
 *   - `esc()` escapes all five HTML-significant characters; every untrusted
 *     string interpolated into markup goes through it (or `textContent`).
 *   - URL helpers only accept http(s) URLs, static `/assets/...` refs from
 *     the strict allowlist, or conservative internal paths. They never
 *     return an untrusted raw value for use in `href`/`src`.
 */

import { escapeHtml, loadKatex, typesetMath } from '../math.js';
import { posterDataUri } from '../assets.js';

/* -------------------------------------------------------------------------- */
/* Escaping / validation                                                      */
/* -------------------------------------------------------------------------- */

/** Escape text for safe interpolation into HTML markup or attribute values. */
export function esc(value) {
  return escapeHtml(value);
}

export const SLUG_RE = /^[a-z0-9-]+$/;
export const SLUG_MAX = 96;
export const YEAR_RE = /^(19|20)\d{2}$/;
export const ACADEMIC_YEAR_RE = /^\d{4}-\d{2}$/;
export const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;

/**
 * Mirror of lib/validate.js `assertSlugFormat`: lowercase letters, digits and
 * single hyphens, 1..96 chars, no leading/trailing/doubled hyphen.
 */
export function isSafeSlug(value) {
  if (typeof value !== 'string') return false;
  if (value.length === 0 || value.length > SLUG_MAX) return false;
  if (!SLUG_RE.test(value)) return false;
  if (value.startsWith('-') || value.endsWith('-') || value.includes('--')) return false;
  return true;
}

/** True for a four-digit year string like `2025`. */
export function isYear(value) {
  return typeof value === 'string' && YEAR_RE.test(value);
}

/**
 * True for a consecutive academic year like `2024-25`
 * (same rule as lib/validate.js `parseAcademicYear`).
 */
export function isAcademicYear(value) {
  if (typeof value !== 'string') return false;
  const m = /^(\d{4})-(\d{2})$/.exec(value);
  if (!m) return false;
  const start = Number(m[1]);
  const end = Number(m[2]);
  if (start < 1900 || start > 2099) return false;
  return (start + 1) % 100 === end;
}

/** Mirror of lib/storage.js `safeExternalUrl`: http(s) only, no credentials. */
export function isHttpUrl(value) {
  if (typeof value !== 'string') return false;
  const raw = value.trim();
  if (raw === '' || raw.length > 2048) return false;
  if (/[\u0000-\u0020\u007f]/.test(raw)) return false;
  if (!/^https?:\/\//i.test(raw)) return false;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    if (parsed.username !== '' || parsed.password !== '') return false;
    return Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

const STATIC_REF_RE = /^\/assets\/[A-Za-z0-9][A-Za-z0-9._~!$&'()*+,;=:@/-]*$/;
const STATIC_FORBIDDEN_RE = /(?:^|\/)\.{1,2}(?:\/|$)|\.\./;

/** Mirror of lib/storage.js `resolveStaticAsset`: only clean `/assets/...` refs. */
export function isSafeAssetUrl(value) {
  if (typeof value !== 'string') return false;
  if (value.length === 0 || value.length > 2048) return false;
  if (/[\u0000-\u0020\u007f]/.test(value)) return false;
  if (/[?#\\]/.test(value)) return false;
  if (STATIC_FORBIDDEN_RE.test(value)) return false;
  if (!STATIC_REF_RE.test(value)) return false;
  if (value.endsWith('/')) return false;
  return value
    .slice('/assets/'.length)
    .split('/')
    .every((seg) => seg !== '' && seg !== '.' && seg !== '..');
}

/**
 * Safe image/asset URL: same-origin `/assets/...` static refs only.
 * Returns null when the value is unusable (caller should use a generated
 * poster/monogram fallback).
 *
 * The CSP `img-src 'self' data: https://i.ytimg.com` does not permit arbitrary
 * external images, so API `poster_url`/`photo_url` values that point off-origin
 * are intentionally ignored here; callers fall back to generated SVG art
 * (`posterDataUri`/`avatarFor`) until R2/static delivery is configured in
 * `public/_headers`.
 */
export function safeMediaUrl(value) {
  return isSafeAssetUrl(value) ? value : null;
}

/**
 * Site-setting keys that drive the Axiomathica registration CTA. Shared source
 * of truth for `home.js` and `axiomathica.js`.
 */
export const AXO_SETTING_KEYS = Object.freeze([
  'axiomathica_registration_open',
  'axiomathica_registration_url',
  'axiomathica_year',
  'axiomathica_exam_date',
  'axiomathica_exam_venue',
  'axiomathica_fee',
  'axiomathica_registration_label',
]);

const INTERNAL_PATH_RE = /^\/[A-Za-z0-9\-._~!$&'()*+,;=:@%/?#=]*$/;

/**
 * Conservative same-origin path for search result links.
 * Must start with a single `/` and use a restricted charset.
 */
export function safeInternalPath(value) {
  if (typeof value !== 'string') return null;
  if (value.length === 0 || value.length > 2048) return null;
  if (!value.startsWith('/') || value.startsWith('//')) return null;
  if (!INTERNAL_PATH_RE.test(value)) return null;
  return value;
}

/** Validate a YouTube video id (11 chars, base64url alphabet). */
export function safeYoutubeId(value) {
  return typeof value === 'string' && YOUTUBE_ID_RE.test(value) ? value : null;
}

/* -------------------------------------------------------------------------- */
/* Date formatting (Asia/Kolkata, defensive)                                  */
/* -------------------------------------------------------------------------- */

const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const NAIVE_DATETIME_RE = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?)$/;
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const IST_OFFSET = '+05:30';

let dtfDateIst = null;
let dtfDateUtc = null;
let dtfDateTimeIst = null;
let dtfKeyIst = null;
let dtfTimeIst = null;
let intlChecked = false;

function initIntl() {
  if (intlChecked) return;
  intlChecked = true;
  try {
    dtfDateIst = new Intl.DateTimeFormat('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: 'Asia/Kolkata',
    });
    dtfDateUtc = new Intl.DateTimeFormat('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    });
    dtfDateTimeIst = new Intl.DateTimeFormat('en-IN', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: 'Asia/Kolkata',
    });
    dtfKeyIst = new Intl.DateTimeFormat('en-CA', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      timeZone: 'Asia/Kolkata',
    });
    dtfTimeIst = new Intl.DateTimeFormat('en-IN', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
      timeZone: 'Asia/Kolkata',
    });
  } catch {
    dtfDateIst = null;
    dtfDateUtc = null;
    dtfDateTimeIst = null;
    dtfKeyIst = null;
    dtfTimeIst = null;
  }
}

/**
 * Parse an API date-ish value into `{ date, dateOnly }` or null.
 * - Bare `YYYY-MM-DD` is treated as a calendar date (UTC noon, date-only).
 * - ISO datetimes with an offset/`Z` parse as-is.
 * - Naive datetimes (`2025-03-08T22:00:00`) are assumed to be IST.
 */
function parseDateValue(value) {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (raw === '') return null;

  const dateOnly = DATE_ONLY_RE.exec(raw);
  if (dateOnly) {
    const year = Number(dateOnly[1]);
    const month = Number(dateOnly[2]);
    const day = Number(dateOnly[3]);
    const d = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
    if (
      Number.isNaN(d.getTime()) ||
      d.getUTCFullYear() !== year ||
      d.getUTCMonth() !== month - 1 ||
      d.getUTCDate() !== day
    ) {
      return null;
    }
    return { date: d, dateOnly: true, key: raw };
  }

  const naive = NAIVE_DATETIME_RE.exec(raw);
  const candidate = naive ? `${naive[1]}T${naive[2]}${IST_OFFSET}` : raw;
  const d = new Date(candidate);
  if (Number.isNaN(d.getTime())) return null;
  return { date: d, dateOnly: false };
}

function safeKey(parsed) {
  if (!parsed) return '';
  if (parsed.dateOnly) return parsed.key;
  initIntl();
  if (dtfKeyIst) {
    try {
      return dtfKeyIst.format(parsed.date);
    } catch {
      /* fall through to UTC */
    }
  }
  return parsed.date.toISOString().slice(0, 10);
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function manualUtcDate(d) {
  try {
    return `${d.getUTCDate()} ${MONTHS_SHORT[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  } catch {
    return '';
  }
}

function manualIstDateTime(d) {
  try {
    const shifted = new Date(d.getTime() + 5.5 * 3600 * 1000);
    const day = shifted.getUTCDate();
    const month = MONTHS_SHORT[shifted.getUTCMonth()];
    const year = shifted.getUTCFullYear();
    let hours = shifted.getUTCHours();
    const minutes = pad2(shifted.getUTCMinutes());
    const suffix = hours >= 12 ? 'pm' : 'am';
    hours = hours % 12 || 12;
    return `${day} ${month} ${year}, ${hours}:${minutes} ${suffix}`;
  } catch {
    return '';
  }
}

/** Human-readable date (no time) for cards/meta. Falls back to the raw string. */
export function formatDate(value) {
  const parsed = parseDateValue(value);
  if (!parsed) return typeof value === 'string' ? value.trim() : '';
  initIntl();
  try {
    if (parsed.dateOnly && dtfDateUtc) return dtfDateUtc.format(parsed.date);
    if (!parsed.dateOnly && dtfDateIst) return dtfDateIst.format(parsed.date);
  } catch {
    /* fall back below */
  }
  if (parsed.dateOnly) return manualUtcDate(parsed.date);
  return manualIstDateTime(parsed.date).split(',')[0] || manualUtcDate(parsed.date);
}

/** Human-readable date + time for session slots. Date-only stays date-only. */
export function formatDateTime(value) {
  const parsed = parseDateValue(value);
  if (!parsed) return typeof value === 'string' ? value.trim() : '';
  if (parsed.dateOnly) return formatDate(value);
  initIntl();
  if (dtfDateTimeIst) {
    try {
      return dtfDateTimeIst.format(parsed.date);
    } catch {
      /* fall through */
    }
  }
  return manualIstDateTime(parsed.date) || formatDate(value);
}

/**
 * Formatted date only when `value` is a valid date-ish string, else null.
 * Useful for optional lines (e.g. an exam date) that should be omitted when
 * missing or malformed.
 */
export function formatDateIfValid(value) {
  const parsed = parseDateValue(value);
  if (!parsed) return null;
  return formatDate(value);
}

/** Short time only (e.g. "10:00 pm"), used when a date and time are split. */
export function formatTime(value) {
  const parsed = parseDateValue(value);
  if (!parsed || parsed.dateOnly) return '';
  initIntl();
  if (dtfTimeIst) {
    try {
      return dtfTimeIst.format(parsed.date);
    } catch {
      /* fall through */
    }
  }
  const full = manualIstDateTime(parsed.date);
  const idx = full.lastIndexOf(', ');
  return idx >= 0 ? full.slice(idx + 2) : '';
}

/**
 * Format an event date range:
 *   - both on the same day -> "8 Mar 2025"
 *   - different days -> "8 Mar 2025 – 14 Mar 2025"
 *   - only one boundary -> that date
 *   - neither -> "TBA"
 */
export function formatDateRange(start, end) {
  const a = parseDateValue(start);
  const b = parseDateValue(end);
  const rawStart = typeof start === 'string' ? start.trim() : '';
  const rawEnd = typeof end === 'string' ? end.trim() : '';

  if (a && b) {
    if (safeKey(a) === safeKey(b)) return formatDate(start);
    return `${formatDate(start)} – ${formatDate(end)}`;
  }
  if (a) return formatDate(start);
  if (b) return formatDate(end);
  if (rawStart || rawEnd) return rawStart || rawEnd;
  return 'TBA';
}

/* -------------------------------------------------------------------------- */
/* Text helpers                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Plain-text excerpt from untrusted Markdown for card previews.
 * Strips common Markdown markers and collapses whitespace. Result is plain
 * text — always insert with `textContent` (or escape before using markup).
 */
export function plainExcerpt(md, limit = 140) {
  if (typeof md !== 'string' || md === '') return '';
  let text = md.replace(/\r\n?/g, '\n');

  // Drop fenced code markers and horizontal-rule lines.
  text = text
    .split('\n')
    .filter((line) => !/^\s*(```|~~~)/.test(line))
    .filter((line) => !/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line))
    .join('\n');

  // Images -> alt text; links -> label.
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');
  text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  // Block-level markers.
  text = text.replace(/^\s{0,3}#{1,6}\s+/gm, '');
  text = text.replace(/^\s{0,3}>\s?/gm, '');
  text = text.replace(/^\s{0,3}[-*+]\s+/gm, '');
  text = text.replace(/^\s{0,3}\d+[.)]\s+/gm, '');
  // Inline markers (keep math content, drop dollar delimiters).
  text = text.replace(/`+/g, '');
  text = text.replace(/[*~]+/g, '');
  text = text.replace(/\$\$?/g, '');
  // Escaped Markdown punctuation like `\*`.
  text = text.replace(/\\([\\`*_{}\[\]()#+\-.!$>])/g, '$1');

  text = text.replace(/\s+/g, ' ').trim();
  if (text.length <= limit) return text;

  let cut = text.slice(0, limit);
  const lastSpace = cut.lastIndexOf(' ');
  if (lastSpace > Math.floor(limit * 0.6)) cut = cut.slice(0, lastSpace);
  cut = cut.replace(/[\s,.;:!?–-]+$/u, '');
  if (cut === '') cut = text.slice(0, limit);
  return `${cut}…`;
}

/* -------------------------------------------------------------------------- */
/* Detail slugs & URL sync                                                    */
/* -------------------------------------------------------------------------- */

const RESERVED_PATH_SEGMENTS = new Set([
  'events',
  'talks',
  'search',
  'about',
  'axiomathica',
  'mathzine',
  'admin',
  'index.html',
  'detail',
  'detail.html',
]);

/**
 * Resolve the record slug for `/events/:slug` or `/talks/:slug` detail pages.
 * Rewrites serve `<listing>/detail.html`, so the slug normally arrives as a
 * query parameter; pretty paths are also accepted. Returns null when neither
 * a valid slug segment nor a valid `?slug=` is present.
 */
export function getDetailSlug() {
  try {
    const pathname = String(window.location.pathname || '');
    const segments = pathname.split('/').filter(Boolean);
    const last = segments.length ? segments[segments.length - 1] : '';
    const lower = last.toLowerCase();
    if (last && !RESERVED_PATH_SEGMENTS.has(lower) && isSafeSlug(last)) {
      return last;
    }
    const params = new URLSearchParams(String(window.location.search || ''));
    const fromQuery = (params.get('slug') || '').trim();
    if (isSafeSlug(fromQuery)) return fromQuery;
    return null;
  } catch {
    return null;
  }
}

/**
 * Build `path?k=v&...` from ordered `[key, value]` pairs, omitting empty
 * values. Used with `history.replaceState` so filters stay shareable.
 */
export function buildFilterUrl(path, pairs) {
  const query = new URLSearchParams();
  for (const [key, value] of pairs) {
    if (value === undefined || value === null) continue;
    const text = String(value).trim();
    if (text === '') continue;
    query.set(key, text);
  }
  const qs = query.toString();
  return qs ? `${path}?${qs}` : path;
}

/** Replace the current URL without adding a history entry. */
export function replaceUrl(url) {
  try {
    window.history.replaceState(null, '', url);
  } catch {
    /* history may be unavailable in sandboxed contexts */
  }
}

/** Read the current query string as URLSearchParams (never throws). */
export function currentParams() {
  try {
    return new URLSearchParams(String(window.location.search || ''));
  } catch {
    return new URLSearchParams();
  }
}

/* -------------------------------------------------------------------------- */
/* Error messages                                                             */
/* -------------------------------------------------------------------------- */

/**
 * User-facing message for a failed API call. Never returns raw exception or
 * server text. Detects 404 via `ApiError.status`.
 */
export function errorMessageFor(error, { notFound = 'We couldn\u2019t find that page.', fallback = 'Something went wrong while loading this content. Please try again.' } = {}) {
  if (error && error.status === 404) return notFound;
  return fallback;
}

/** True when an error is a fetch/AbortController cancellation. */
export function isAbortError(error) {
  return Boolean(error && (error.name === 'AbortError' || error.code === 'ABORT_ERR'));
}

/* -------------------------------------------------------------------------- */
/* DOM helpers                                                                */
/* -------------------------------------------------------------------------- */

/** Set an element's `hidden` property if the element exists. */
export function setHidden(el, hidden) {
  if (el) el.hidden = Boolean(hidden);
}

/** Empty an element's children (no innerHTML). */
export function clear(el) {
  if (!el) return;
  while (el.firstChild) el.removeChild(el.firstChild);
}

/** Create an element with optional class/text/attributes. */
export function el(tag, options = {}) {
  const node = document.createElement(tag);
  if (options.className) node.className = options.className;
  if (options.text !== undefined && options.text !== null) node.textContent = String(options.text);
  if (options.attrs && typeof options.attrs === 'object') {
    for (const [name, value] of Object.entries(options.attrs)) {
      if (value === undefined || value === null || value === false) continue;
      node.setAttribute(name, value === true ? '' : String(value));
    }
  }
  return node;
}

/**
 * Create a safe external anchor (`target=_blank` + `rel=noopener noreferrer`).
 * Returns null unless `url` passes the http(s) allowlist.
 */
export function externalLink(url, className, text) {
  if (!isHttpUrl(url)) return null;
  const anchor = document.createElement('a');
  anchor.href = url.trim();
  if (className) anchor.className = className;
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  if (text !== undefined) anchor.textContent = String(text);
  return anchor;
}

/** Append a small muted note paragraph (`.meta`) into a container. */
export function emptyNote(container, text) {
  if (!container) return;
  const p = document.createElement('p');
  p.className = 'meta';
  p.textContent = text;
  container.appendChild(p);
}

/* -------------------------------------------------------------------------- */
/* YouTube click-to-load facade                                               */
/* -------------------------------------------------------------------------- */

const PLAY_SVG =
  '<svg class="icon" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false"><path d="M8 5v14l11-7z" fill="currentColor"/></svg>';

/**
 * Build a privacy-friendly YouTube facade button. Clicking replaces it with a
 * `youtube-nocookie.com` iframe. Returns null for an invalid video id.
 * Only DOM APIs are used; untrusted text is assigned via `textContent`.
 */
export function createVideoFacade(youtubeId, title) {
  const id = safeYoutubeId(youtubeId);
  if (!id || typeof document === 'undefined') return null;
  const safeTitle = String(title ?? '').trim() || 'this talk';

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'video-facade';
  button.setAttribute('data-youtube-facade', '');
  button.setAttribute('data-youtube-id', id);
  button.setAttribute('aria-label', `Play recording of ${safeTitle} (loads YouTube video)`);

  const thumb = document.createElement('img');
  thumb.className = 'video-facade__thumb';
  thumb.src = `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
  thumb.alt = '';
  thumb.loading = 'lazy';
  thumb.width = 480;
  thumb.height = 360;

  const play = document.createElement('span');
  play.className = 'video-facade__play';
  play.setAttribute('aria-hidden', 'true');
  play.innerHTML = PLAY_SVG; // static trusted markup

  const label = document.createElement('span');
  label.className = 'video-facade__label';
  label.textContent = 'YouTube · click to play';

  button.append(thumb, play, label);

  button.addEventListener('click', () => {
    const frame = document.createElement('div');
    frame.className = 'video-facade__frame';
    const iframe = document.createElement('iframe');
    iframe.src = `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0`;
    iframe.title = `${safeTitle} recording`;
    iframe.setAttribute(
      'allow',
      'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture'
    );
    iframe.setAttribute('allowfullscreen', '');
    iframe.setAttribute('loading', 'lazy');
    iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
    frame.appendChild(iframe);
    if (button.isConnected) button.replaceWith(frame);
  });

  return button;
}

/* -------------------------------------------------------------------------- */
/* KaTeX loading                                                              */
/* -------------------------------------------------------------------------- */

const KATEX_CORE_SRC = 'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.js';
let katexCorePromise = null;

/**
 * Load the KaTeX core (`window.katex`) first. The auto-render helper shipped
 * by math.js is a UMD build that captures `window.katex` when it executes, so
 * the core must exist before `loadKatex()` injects it. Resolves false silently
 * when the CDN is unreachable.
 */
function loadKatexCore() {
  if (typeof document === 'undefined') return Promise.resolve(false);
  if (typeof window !== 'undefined' && window.katex && typeof window.katex.renderToString === 'function') {
    return Promise.resolve(true);
  }
  if (!katexCorePromise) {
    katexCorePromise = new Promise((resolve) => {
      const existing = document.querySelector(`script[src="${KATEX_CORE_SRC}"]`);
      if (existing && existing.dataset.katexState === 'loaded') {
        resolve(Boolean(window.katex));
        return;
      }
      if (existing && existing.dataset.katexState !== 'error') {
        existing.addEventListener('load', () => resolve(Boolean(window.katex)), { once: true });
        existing.addEventListener(
          'error',
          () => {
            katexCorePromise = null;
            resolve(false);
          },
          { once: true }
        );
        return;
      }
      if (existing) existing.remove();
      const script = document.createElement('script');
      script.src = KATEX_CORE_SRC;
      script.async = true;
      script.crossOrigin = 'anonymous';
      script.setAttribute('data-katex-core', '');
      script.addEventListener(
        'load',
        () => {
          script.dataset.katexState = 'loaded';
          resolve(Boolean(window.katex && typeof window.katex.renderToString === 'function'));
        },
        { once: true }
      );
      script.addEventListener(
        'error',
        () => {
          script.dataset.katexState = 'error';
          katexCorePromise = null; // allow a later call to retry
          resolve(false);
        },
        { once: true }
      );
      document.head.appendChild(script);
    });
  }
  return katexCorePromise;
}

/**
 * Typeset math in `el` once KaTeX (core + auto-render) is usable. Safe to call
 * repeatedly; never throws and never logs (plain escaped text stays in place
 * when the CDN is unavailable).
 * @param {Element|null} el
 * @returns {Promise<boolean>}
 */
export function typesetWhenReady(el) {
  if (!el) return Promise.resolve(false);
  return loadKatexCore()
    .then((ok) => {
      if (!ok) return false;
      return loadKatex(() => typesetMath(el));
    })
    .catch(() => false);
}

/* -------------------------------------------------------------------------- */
/* Event status & small display maps                                          */
/* -------------------------------------------------------------------------- */

/** Status -> badge class + label (keyword class names are fixed literals). */
export function statusMeta(status) {
  switch (status) {
    case 'upcoming':
      return { className: 'badge--status-upcoming', label: 'Upcoming' };
    case 'ongoing':
      return { className: 'badge--status-ongoing', label: 'Ongoing' };
    case 'past':
      return { className: 'badge--status-past', label: 'Past' };
    default:
      return { className: 'badge--neutral', label: 'Event' };
  }
}

/** Human-readable labels for known talk/event series slugs. */
export const SERIES_LABELS = Object.freeze({
  'pi-week': 'Pi-Week / π-Day',
  'may-12-initiative': 'May 12 Initiative',
  'integration-bee': 'Integration Bee',
  sudoku: 'Sudoku Contest',
  'student-talks': 'Student Talks',
  'lets-talk-math': "Let's Talk Math",
  'ms-talk-series': 'MS Talk Series',
  'pi-day-talks': 'π-Day Talks',
  'professor-talks': 'Professor Talks',
  'polya-collective-talks': 'Pólya Collective Talks',
  mathzine: 'Mathzine',
  axiomathica: 'Axiomathica',
  team: 'Team',
});

/** Entity type labels for search result badges. */
export const ENTITY_LABELS = Object.freeze({
  event: 'Event',
  talk: 'Talk',
  publication: 'Publication',
  team: 'Team',
  page: 'Page',
});

/** Publication kind labels for Axiomathica paper rows. */
export const PUBLICATION_KIND_LABELS = Object.freeze({
  question: 'Question paper',
  solutions: 'Solutions',
  sample: 'Sample paper',
  issue: 'Issue',
});

/* -------------------------------------------------------------------------- */
/* Toast notifications                                                        */
/* -------------------------------------------------------------------------- */

/**
 * Show a transient toast inside a `[data-toast-region]`-like container.
 * Returns the toast element (or null when the region is missing).
 */
export function showToast(region, message, { error = false, duration = 2200 } = {}) {
  if (!region || typeof document === 'undefined') return null;
  const toast = document.createElement('div');
  toast.className = error ? 'toast toast--error' : 'toast';
  toast.textContent = String(message ?? '');
  region.appendChild(toast);
  const remove = () => {
    if (toast.isConnected) toast.remove();
  };
  try {
    requestAnimationFrame(() => {
      toast.classList.add('is-visible');
    });
  } catch {
    toast.classList.add('is-visible');
  }
  setTimeout(remove, duration);
  return toast;
}

/* -------------------------------------------------------------------------- */
/* Card builders (shared by home + listing pages)                             */
/* -------------------------------------------------------------------------- */

/** Poster image URL for an event: validated asset URL, else generated art. */
export function eventPosterSource(event) {
  const safe = safeMediaUrl(event && event.poster_url);
  if (safe) return safe;
  const seed = (event && (event.slug || event.title)) || 'maths-club';
  const seriesName = (event && event.series_name) || 'Events';
  return posterDataUri(seed, { label: seriesName });
}

/** Build the `<article class="card card--link">` for an event. */
export function buildEventCard(event) {
  if (!event || typeof event !== 'object') return null;

  const card = document.createElement('article');
  card.className = 'card card--link';

  // Media
  const media = document.createElement('div');
  media.className = 'card__media';
  const img = document.createElement('img');
  img.src = eventPosterSource(event);
  img.alt = '';
  img.loading = 'lazy';
  img.width = 800;
  img.height = 450;
  media.appendChild(img);
  card.appendChild(media);

  const body = document.createElement('div');
  body.className = 'card__body';

  // Badges
  const seriesName = typeof event.series_name === 'string' ? event.series_name.trim() : '';
  const badgeRow = document.createElement('div');
  badgeRow.className = 'badge-row';
  if (seriesName) {
    const seriesBadge = document.createElement('span');
    seriesBadge.className = 'badge badge--cobalt';
    seriesBadge.textContent = seriesName;
    badgeRow.appendChild(seriesBadge);
  }
  const status = statusMeta(event.status);
  const statusBadge = document.createElement('span');
  statusBadge.className = `badge ${status.className}`;
  const dot = document.createElement('span');
  dot.className = 'badge__dot';
  statusBadge.append(dot, document.createTextNode(status.label));
  badgeRow.appendChild(statusBadge);
  body.appendChild(badgeRow);

  // Title
  const title = document.createElement('h3');
  title.className = 'card__title card__title--sm';
  const slug = isSafeSlug(event.slug) ? event.slug : null;
  if (slug) {
    const link = document.createElement('a');
    link.href = `/events/${slug}`;
    link.textContent = String(event.title ?? '');
    title.appendChild(link);
  } else {
    title.textContent = String(event.title ?? '');
  }
  body.appendChild(title);

  // Meta: date range + venue
  const meta = document.createElement('p');
  meta.className = 'card__meta';
  const dateSpan = document.createElement('span');
  dateSpan.textContent = formatDateRange(event.starts_at, event.ends_at);
  meta.appendChild(dateSpan);
  const venue = typeof event.venue === 'string' ? event.venue.trim() : '';
  if (venue) {
    const venueSpan = document.createElement('span');
    venueSpan.textContent = venue;
    meta.appendChild(venueSpan);
  }
  body.appendChild(meta);

  // Excerpt
  const excerpt = plainExcerpt(event.summary_md, 140);
  if (excerpt) {
    const p = document.createElement('p');
    p.className = 'card__text';
    p.textContent = excerpt;
    body.appendChild(p);
  }

  card.appendChild(body);
  return card;
}

/** Build the `<article class="card card--link">` for a talk (no media). */
export function buildTalkCard(talk, { excerptLimit = 150 } = {}) {
  if (!talk || typeof talk !== 'object') return null;

  const card = document.createElement('article');
  card.className = 'card card--link';

  const body = document.createElement('div');
  body.className = 'card__body';

  const seriesName = typeof talk.series_name === 'string' ? talk.series_name.trim() : '';
  if (seriesName) {
    const badgeRow = document.createElement('div');
    badgeRow.className = 'badge-row';
    const badge = document.createElement('span');
    badge.className = 'badge';
    badge.textContent = seriesName;
    badgeRow.appendChild(badge);
    body.appendChild(badgeRow);
  }

  const title = document.createElement('h3');
  title.className = 'card__title card__title--sm';
  const slug = isSafeSlug(talk.slug) ? talk.slug : null;
  if (slug) {
    const link = document.createElement('a');
    link.href = `/talks/${slug}`;
    link.textContent = String(talk.title ?? '');
    title.appendChild(link);
  } else {
    title.textContent = String(talk.title ?? '');
  }
  body.appendChild(title);

  const speaker = typeof talk.speaker_name === 'string' ? talk.speaker_name.trim() : '';
  const dateText = talk.delivered_on ? formatDate(talk.delivered_on) : '';
  if (speaker || dateText) {
    const meta = document.createElement('p');
    meta.className = 'card__meta';
    if (speaker) {
      const s = document.createElement('span');
      s.textContent = speaker;
      meta.appendChild(s);
    }
    if (dateText) {
      const d = document.createElement('span');
      d.textContent = dateText;
      meta.appendChild(d);
    }
    body.appendChild(meta);
  }

  const excerpt = plainExcerpt(talk.abstract_md, excerptLimit);
  if (excerpt) {
    const p = document.createElement('p');
    p.className = 'card__text';
    p.textContent = excerpt;
    body.appendChild(p);
  }

  card.appendChild(body);
  return card;
}
