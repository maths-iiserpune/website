/**
 * event-detail.js — M3 Event detail page (/events/:slug).
 *
 * Loads GET /api/events/:slug and renders the header, metadata, registration
 * link, summary, poster and ordered sessions (multi-day sessions, click-to-load
 * YouTube facades, validated slides links). Every text field is untrusted and
 * inserted with `textContent` / `renderRichText` (escape-first + KaTeX).
 */

import { getEvent, ApiError } from '../api.js';
import { initShell } from '../nav.js';
import { initStackSheets } from '../stack.js?v=2';
import { renderRichText } from '../math.js';
import {
  clear,
  createVideoFacade,
  errorMessageFor,
  externalLink,
  formatDateRange,
  formatDateTime,
  getDetailSlug,
  safeMediaUrl,
  setHidden,
  statusMeta,
  typesetWhenReady,
} from './shared.js';
import { clean } from './ui.js';

function appendMeta(dl, label, value) {
  if (!dl) return;
  const text = clean(value);
  if (!text) return;
  const item = document.createElement('div');
  item.className = 'detail-meta__item';
  const dt = document.createElement('dt');
  dt.textContent = label;
  const dd = document.createElement('dd');
  dd.textContent = text;
  item.append(dt, dd);
  dl.appendChild(item);
}

function buildSession(session) {
  const li = document.createElement('li');
  li.className = 'session-card';

  const head = document.createElement('div');
  head.className = 'session-card__head';

  const title = document.createElement('h3');
  title.className = 'session-card__title';
  title.textContent = typeof session.title === 'string' ? session.title : '';
  head.appendChild(title);

  const slotText = session.starts_at ? formatDateTime(session.starts_at) : '';
  if (slotText) {
    const slot = document.createElement('span');
    slot.className = 'session-card__slot';
    slot.textContent = slotText;
    head.appendChild(slot);
  }

  const kind = clean(session.kind);
  if (kind) {
    const badge = document.createElement('span');
    badge.className = 'badge';
    badge.textContent = kind;
    head.appendChild(badge);
  }

  li.appendChild(head);

  const speaker = clean(session.speaker_name);
  if (speaker) {
    const p = document.createElement('p');
    p.className = 'session-card__speaker';
    p.textContent = speaker;
    li.appendChild(p);
  }

  const abstractMd = typeof session.abstract_md === 'string' ? session.abstract_md : '';
  if (abstractMd.trim() !== '') {
    const abstract = document.createElement('div');
    abstract.className = 'session-card__abstract';
    li.appendChild(abstract);
    renderRichText(abstract, abstractMd);
  }

  const facade = createVideoFacade(session.youtube_id, clean(session.title) || 'this session');
  if (facade) {
    const wrap = document.createElement('div');
    wrap.className = 'session-card__media';
    wrap.appendChild(facade);
    li.appendChild(wrap);
  }

  const slidesLink = externalLink(session.slides_url, 'ihb ihb--tonal ihb--sm');
  if (slidesLink) {
    slidesLink.innerHTML =
      '<span class="ihb__resting"><span class="ihb__dot"></span><span class="ihb__resting-label">Slides</span></span><span class="ihb__hover" aria-hidden="true">Slides ↗</span>';
    const wrap = document.createElement('div');
    wrap.className = 'session-card__slides';
    wrap.appendChild(slidesLink);
    li.appendChild(wrap);
  }

  const venue = clean(session.venue);
  if (venue) {
    const p = document.createElement('p');
    p.className = 'session-card__venue';
    p.textContent = venue;
    li.appendChild(p);
  }

  return li;
}

function init() {
  if (typeof document === 'undefined') return;

  initShell({ activePage: 'events', chapterLabel: 'Events' });

  const loadingEl = document.querySelector('[data-event-loading]');
  const errorEl = document.querySelector('[data-event-error]');
  const errorMessageEl = document.querySelector('[data-event-error-message]');
  const contentEl = document.querySelector('[data-event-content]');
  const seriesEl = document.querySelector('[data-event-series]');
  const statusEl = document.querySelector('[data-event-status]');
  const titleEl = document.querySelector('[data-event-title]');
  const metaEl = document.querySelector('[data-event-meta]');
  const registrationEl = document.querySelector('[data-event-registration]');
  const posterEl = document.querySelector('[data-event-poster]');
  const summaryEl = document.querySelector('[data-event-summary]');
  const sessionsSection = document.querySelector('[data-event-sessions-section]');
  const sessionsEl = document.querySelector('[data-event-sessions]');

  // Not an event detail page: do nothing.
  if (!loadingEl && !errorEl && !contentEl && !titleEl) return;

  initStackSheets();

  const showError = (message, docTitle) => {
    setHidden(loadingEl, true);
    setHidden(contentEl, true);
    if (errorMessageEl) errorMessageEl.textContent = message;
    setHidden(errorEl, false);
    if (docTitle) document.title = docTitle;
  };

  const slug = getDetailSlug();
  if (!slug) {
    showError(
      'We couldn\u2019t find that event. The link may be incomplete \u2014 browse all events to find it.',
      'Event not found \u2014 Maths Club IISER Pune'
    );
    return;
  }

  setHidden(loadingEl, false);
  setHidden(errorEl, true);
  setHidden(contentEl, true);

  getEvent(slug)
    .then((event) => {
      if (!event || typeof event !== 'object') {
        showError(
          'We couldn\u2019t find that event. Browse all events to see what\u2019s on.',
          'Event not found \u2014 Maths Club IISER Pune'
        );
        return;
      }

      const titleText = typeof event.title === 'string' ? event.title : '';
      if (titleEl) titleEl.textContent = titleText;
      document.title = `${titleText} \u2014 Events \u2014 Maths Club IISER Pune`;

      // Series badge
      if (seriesEl) {
        const seriesName = clean(event.series_name);
        if (seriesName) {
          seriesEl.textContent = seriesName;
          seriesEl.className = 'badge badge--cobalt';
          setHidden(seriesEl, false);
        } else {
          seriesEl.textContent = '';
          setHidden(seriesEl, true);
        }
      }

      // Status badge
      if (statusEl) {
        const status = statusMeta(event.status);
        statusEl.className = `badge ${status.className}`;
        clear(statusEl);
        const dot = document.createElement('span');
        dot.className = 'badge__dot';
        statusEl.append(dot, document.createTextNode(status.label));
        setHidden(statusEl, false);
      }

      // Meta list
      if (metaEl) {
        clear(metaEl);
        const hasRange = clean(event.starts_at) || clean(event.ends_at);
        if (hasRange) {
          appendMeta(metaEl, 'Date', formatDateRange(event.starts_at, event.ends_at));
        }
        if (event.edition_year !== null && event.edition_year !== undefined && event.edition_year !== '') {
          appendMeta(metaEl, 'Year', String(event.edition_year));
        }
        const venue = clean(event.venue);
        if (venue) appendMeta(metaEl, 'Venue', venue);
        const seriesName = clean(event.series_name);
        if (seriesName) appendMeta(metaEl, 'Series', seriesName);
      }

      // Registration (http(s) allowlist only)
      if (registrationEl) {
        clear(registrationEl);
        const register = externalLink(event.registration_url, 'ihb ihb--primary');
        if (register) {
          register.innerHTML = `<span class="ihb__resting"><span class="ihb__dot"></span><span class="ihb__resting-label">Register</span></span><span class="ihb__hover" aria-hidden="true">Register ↗</span>`;
          registrationEl.appendChild(register);
          setHidden(registrationEl, false);
        } else {
          setHidden(registrationEl, true);
        }
      }

      // Poster (only when a validated same-origin /assets/ URL exists)
      if (posterEl) {
        const posterUrl = safeMediaUrl(event.poster_url);
        clear(posterEl);
        if (posterUrl) {
          const img = document.createElement('img');
          img.className = 'poster-img';
          img.src = posterUrl;
          img.alt = '';
          img.loading = 'lazy';
          img.width = 800;
          img.height = 450;
          posterEl.appendChild(img);
          setHidden(posterEl, false);
        } else {
          setHidden(posterEl, true);
        }
      }

      // Summary
      if (summaryEl) {
        clear(summaryEl);
        const summaryMd = typeof event.summary_md === 'string' ? event.summary_md : '';
        if (summaryMd.trim() !== '') {
          renderRichText(summaryEl, summaryMd);
          typesetWhenReady(summaryEl);
        } else {
          summaryEl.classList.remove('prose');
          summaryEl.textContent = 'No summary available.';
        }
      }

      // Sessions
      const sessions = Array.isArray(event.sessions)
        ? event.sessions.filter((item) => item && typeof item === 'object')
        : [];
      if (sessionsEl) clear(sessionsEl);
      if (sessionsSection) {
        if (sessions.length === 0) {
          setHidden(sessionsSection, true);
        } else {
          setHidden(sessionsSection, false);
          if (sessionsEl) {
            for (const session of sessions) {
              const node = buildSession(session);
              if (node) sessionsEl.appendChild(node);
            }
            typesetWhenReady(sessionsEl);
          }
        }
      }

      setHidden(loadingEl, true);
      setHidden(errorEl, true);
      setHidden(contentEl, false);
    })
    .catch((error) => {
      const isNotFound = error instanceof ApiError && error.status === 404;
      showError(
        errorMessageFor(error, {
          notFound: 'We couldn\u2019t find that event. It may be unpublished or the link may have changed.',
          fallback: 'We couldn\u2019t load this event right now. Please try again in a moment.',
        }),
        isNotFound ? 'Event not found \u2014 Maths Club IISER Pune' : undefined
      );
    });
}

init();
