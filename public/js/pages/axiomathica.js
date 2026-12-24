/**
 * axiomathica.js — Axiomathica page (/axiomathica/).
 *
 * Two independent loads (settled with `Promise.allSettled` so a failure in
 * one does not blank the other):
 *   - GET /api/home        -> site_settings for the registration CTA
 *   - GET /api/publications?collection=axiomathica -> previous papers
 *
 * All API strings are untrusted and inserted via `textContent` / validated
 * URL helpers.
 */

import { getHome, getPublications } from '../api.js';
import {
  AXO_SETTING_KEYS,
  clear,
  el,
  externalLink,
  formatDateIfValid,
  isHttpUrl,
  PUBLICATION_KIND_LABELS,
  setHidden,
} from './shared.js';

const KIND_ORDER = ['question', 'solutions', 'sample'];

function cleanText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function clampText(value, max) {
  const text = cleanText(value);
  return text.length > max ? text.slice(0, max) : text;
}

function hasAxoSettings(settings) {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return false;
  return AXO_SETTING_KEYS.some((key) => Object.prototype.hasOwnProperty.call(settings, key));
}

/* -------------------------------------------------------------------------- */
/* Registration CTA                                                           */
/* -------------------------------------------------------------------------- */

function secondaryLink(href, text) {
  const a = document.createElement('a');
  a.className = 'btn btn--secondary btn--sm';
  a.href = href;
  a.textContent = text;
  return a;
}

function renderCta(container, settings) {
  if (!container) return;

  const yearRaw = clampText(settings.axiomathica_year, 16);
  const year = /^\d{4}$/.test(yearRaw) ? yearRaw : '';
  const isOpen = settings.axiomathica_registration_open === '1';
  const regUrl = settings.axiomathica_registration_url;

  const nodes = [];

  if (isOpen && isHttpUrl(regUrl)) {
    nodes.push(
      el('p', {
        className: 'aside-card__value',
        text: year ? `Axiomathica ${year}` : 'Axiomathica',
      })
    );

    const examDate = formatDateIfValid(settings.axiomathica_exam_date);
    if (examDate) {
      nodes.push(el('p', { className: 'aside-card__value', text: `Exam date: ${examDate}` }));
    }

    const venue = clampText(settings.axiomathica_exam_venue, 160);
    if (venue) {
      nodes.push(el('p', { className: 'aside-card__value', text: `Venue: ${venue}` }));
    }

    const fee = clampText(settings.axiomathica_fee, 60);
    if (fee) {
      nodes.push(el('p', { className: 'aside-card__value', text: `Registration fee: ${fee}` }));
    }

    const label = clampText(settings.axiomathica_registration_label, 80) || 'Apply now';
    const applyLink = externalLink(regUrl, 'btn btn--primary btn--sm', label);
    if (applyLink) nodes.push(applyLink);

    nodes.push(secondaryLink('#papers', 'Previous papers'));
  } else {
    nodes.push(
      el('p', {
        className: 'aside-card__value',
        text: 'Registrations for the next edition are currently closed.',
      })
    );
    nodes.push(secondaryLink('#papers', 'Previous papers'));
  }

  clear(container);
  for (const node of nodes) container.appendChild(node);
}

/* -------------------------------------------------------------------------- */
/* Papers list                                                                */
/* -------------------------------------------------------------------------- */

function kindLabel(kind) {
  const key = cleanText(kind).toLowerCase();
  if (Object.prototype.hasOwnProperty.call(PUBLICATION_KIND_LABELS, key)) {
    return PUBLICATION_KIND_LABELS[key];
  }
  return key ? key : 'Paper';
}

function kindRank(kind) {
  const idx = KIND_ORDER.indexOf(cleanText(kind).toLowerCase());
  return idx === -1 ? KIND_ORDER.length : idx;
}

function yearNumber(year) {
  const n = Number(year);
  return Number.isFinite(n) ? n : -Infinity;
}

function sortPapers(items) {
  return items.slice().sort((a, b) => {
    const byYear = yearNumber(b.year) - yearNumber(a.year);
    if (byYear !== 0) return byYear;
    const byKind = kindRank(a.kind) - kindRank(b.kind);
    if (byKind !== 0) return byKind;
    const aOrder = Number(a.sort_order) || 0;
    const bOrder = Number(b.sort_order) || 0;
    if (aOrder !== bOrder) return aOrder - bOrder;
    return (Number(a.id) || 0) - (Number(b.id) || 0);
  });
}

function extLabel(url) {
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (host === 'drive.google.com' || host === 'docs.google.com') return 'PDF';
  } catch {
    /* fall through */
  }
  return 'Link';
}

function buildPaperRow(item) {
  const li = document.createElement('li');
  li.className = 'file-row';

  const main = document.createElement('div');
  main.className = 'file-row__main';

  const title = document.createElement('span');
  title.className = 'file-row__title';
  title.textContent = typeof item.title === 'string' ? item.title : '';
  main.appendChild(title);

  const meta = document.createElement('span');
  meta.className = 'file-row__meta';
  const yearText = item.year !== null && item.year !== undefined ? String(item.year) : '';
  meta.textContent = yearText ? `${kindLabel(item.kind)} · ${yearText}` : kindLabel(item.kind);
  main.appendChild(meta);

  li.appendChild(main);

  if (isHttpUrl(item.file_url)) {
    const link = externalLink(item.file_url, 'file-link');
    if (link) {
      const ext = document.createElement('span');
      ext.className = 'file-link__ext';
      ext.textContent = extLabel(item.file_url);
      link.append(ext, document.createTextNode('Download'));
      li.appendChild(link);
    }
  } else {
    const unavailable = document.createElement('span');
    unavailable.className = 'file-link';
    unavailable.setAttribute('aria-disabled', 'true');
    unavailable.textContent = 'Unavailable';
    li.appendChild(unavailable);
  }

  return li;
}

/* -------------------------------------------------------------------------- */
/* Init                                                                       */
/* -------------------------------------------------------------------------- */

async function init() {
  if (typeof document === 'undefined') return;

  const ctaEl = document.querySelector('[data-axiomathica-cta]');
  const loadingEl = document.querySelector('[data-axiomathica-loading]');
  const papersEl = document.querySelector('[data-axiomathica-papers]');
  const emptyEl = document.querySelector('[data-axiomathica-empty]');
  const errorEl = document.querySelector('[data-axiomathica-error]');
  const errorMessageEl = document.querySelector('[data-axiomathica-error-message]');

  if (!ctaEl && !papersEl && !loadingEl) return;

  const ctaTask = ctaEl
    ? getHome()
        .then((home) => {
          const settings = home && home.settings;
          if (hasAxoSettings(settings)) renderCta(ctaEl, settings);
          // Otherwise keep the static fallback markup untouched.
        })
        .catch(() => {
          /* Keep the static fallback markup when settings cannot load. */
        })
    : Promise.resolve();

  const papersTask = papersEl
    ? getPublications({ collection: 'axiomathica' })
        .then((data) => {
          const items = data && Array.isArray(data.items)
            ? data.items.filter((item) => item && typeof item === 'object')
            : [];
          clear(papersEl);
          setHidden(loadingEl, true);
          setHidden(errorEl, true);
          if (items.length === 0) {
            setHidden(papersEl, true);
            setHidden(emptyEl, false);
            return;
          }
          for (const item of sortPapers(items)) {
            papersEl.appendChild(buildPaperRow(item));
          }
          setHidden(emptyEl, true);
          setHidden(papersEl, false);
        })
        .catch(() => {
          clear(papersEl);
          setHidden(loadingEl, true);
          setHidden(papersEl, true);
          setHidden(emptyEl, true);
          if (errorMessageEl) {
            errorMessageEl.textContent =
              'We couldn\u2019t load the previous papers right now. Please try again in a moment.';
          }
          setHidden(errorEl, false);
        })
    : Promise.resolve();

  try {
    await Promise.allSettled([ctaTask, papersTask]);
  } catch {
    /* allSettled never rejects; nothing to surface. */
  }
}

init().catch(() => {
  const loadingEl = typeof document !== 'undefined'
    ? document.querySelector('[data-axiomathica-loading]')
    : null;
  if (loadingEl) loadingEl.hidden = true;
});
