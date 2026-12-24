/**
 * mathzine.js — Mathzine page (/mathzine/).
 *
 * Loads GET /api/publications?collection=mathzine and renders each issue as a
 * file row with a direct PDF link (validated http(s) only). All text fields
 * are untrusted and inserted via `textContent`.
 */

import { getPublications } from '../api.js';
import { clear, externalLink, isHttpUrl, setHidden } from './shared.js';

function yearNumber(year) {
  const n = Number(year);
  return Number.isFinite(n) ? n : -Infinity;
}

function sortIssues(items) {
  return items.slice().sort((a, b) => {
    const byYear = yearNumber(b.year) - yearNumber(a.year);
    if (byYear !== 0) return byYear;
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

function buildIssueRow(item) {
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
  meta.textContent = yearText ? `Issue · ${yearText}` : 'Issue';
  main.appendChild(meta);

  li.appendChild(main);

  if (isHttpUrl(item.file_url)) {
    const link = externalLink(item.file_url, 'file-link');
    if (link) {
      const ext = document.createElement('span');
      ext.className = 'file-link__ext';
      ext.textContent = extLabel(item.file_url);
      link.append(ext, document.createTextNode('Open issue'));
      li.appendChild(link);
    }
  } else {
    const unavailable = document.createElement('span');
    unavailable.className = 'file-link';
    unavailable.setAttribute('aria-disabled', 'true');
    unavailable.textContent = 'Link unavailable';
    li.appendChild(unavailable);
  }

  return li;
}

async function init() {
  if (typeof document === 'undefined') return;

  const loadingEl = document.querySelector('[data-mathzine-loading]');
  const listEl = document.querySelector('[data-mathzine-list]');
  const emptyEl = document.querySelector('[data-mathzine-empty]');
  const errorEl = document.querySelector('[data-mathzine-error]');
  const errorMessageEl = document.querySelector('[data-mathzine-error-message]');

  if (!listEl && !loadingEl && !errorEl) return;

  try {
    const data = await getPublications({ collection: 'mathzine' });
    const items = data && Array.isArray(data.items)
      ? data.items.filter((item) => item && typeof item === 'object')
      : [];

    if (listEl) clear(listEl);
    setHidden(loadingEl, true);
    setHidden(errorEl, true);

    if (items.length === 0) {
      setHidden(listEl, true);
      setHidden(emptyEl, false);
      return;
    }

    if (listEl) {
      for (const item of sortIssues(items)) {
        listEl.appendChild(buildIssueRow(item));
      }
    }
    setHidden(emptyEl, true);
    setHidden(listEl, false);
  } catch {
    if (listEl) clear(listEl);
    setHidden(loadingEl, true);
    setHidden(listEl, true);
    setHidden(emptyEl, true);
    if (errorMessageEl) {
      errorMessageEl.textContent =
        'We couldn\u2019t load the Mathzine issues right now. Please try again in a moment.';
    }
    setHidden(errorEl, false);
  }
}

init().catch(() => {
  const loadingEl = typeof document !== 'undefined'
    ? document.querySelector('[data-mathzine-loading]')
    : null;
  if (loadingEl) loadingEl.hidden = true;
});
