/**
 * search.js — Global search page (/search/).
 *
 * Data: GET /api/search?q=&type=&year=&series=. Every filter syncs to the
 * URL via `history.replaceState`; requests are aborted when superseded.
 * SECURITY: `title`, `subtitle`, `entity_type`, `year`, `series`, `url` are
 * untrusted; `snippet` is untrusted text plus only `<mark>`/`</mark>`.
 */

import { search } from '../api.js';
import { initShell } from '../nav.js';
import { initStackSheets } from '../stack.js?v=2';
import {
  buildFilterUrl,
  currentParams,
  ENTITY_LABELS,
  isAbortError,
  isSafeSlug,
  isYear,
  replaceUrl,
  safeInternalPath,
  SERIES_LABELS,
  setHidden,
  showToast,
} from './shared.js';
import { clear, esc } from './ui.js';

const SEARCH_PATH = '/search/';
const Q_MAX = 120;
const DEBOUNCE_MS = 250;
const SEARCH_TYPES = ['event', 'talk', 'publication', 'team', 'page'];
const COPY_ICON =
  '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>';

function cleanQuery(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, Q_MAX);
}

function optionValues(select) {
  if (!select) return new Set();
  return new Set(
    Array.from(select.options)
      .map((option) => option.value)
      .filter((value) => value !== '')
  );
}

/** Escape the full snippet, then re-allow only literal highlight tags. */
function snippetMarkup(snippet) {
  return esc(snippet)
    .replace(/&lt;mark&gt;/g, '<mark>')
    .replace(/&lt;\/mark&gt;/g, '</mark>');
}

function entityLabel(entityType) {
  const key = String(entityType ?? '').trim().toLowerCase();
  if (Object.prototype.hasOwnProperty.call(ENTITY_LABELS, key)) return ENTITY_LABELS[key];
  return key ? key.toUpperCase() : 'Result';
}

function seriesLabel(series) {
  const key = String(series ?? '').trim();
  if (!key) return '';
  if (Object.prototype.hasOwnProperty.call(SERIES_LABELS, key)) return SERIES_LABELS[key];
  return key;
}

function fallbackCopy(text) {
  if (typeof document === 'undefined' || typeof document.execCommand !== 'function') {
    return Promise.reject(new Error('copy unavailable'));
  }
  return new Promise((resolve, reject) => {
    let textarea = null;
    try {
      textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.setAttribute('aria-hidden', 'true');
      textarea.className = 'clipboard-proxy';
      document.body.appendChild(textarea);
      textarea.select();
      textarea.setSelectionRange(0, text.length);
      const ok = document.execCommand('copy');
      if (ok) resolve();
      else reject(new Error('copy command failed'));
    } catch (err) {
      reject(err);
    } finally {
      if (textarea) textarea.remove();
    }
  });
}

async function copyText(text) {
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      /* fall back to execCommand */
    }
  }
  await fallbackCopy(text);
}

function init() {
  if (typeof document === 'undefined') return;

  initShell({ activePage: 'search', chapterLabel: 'Search' });

  const formEl = document.querySelector('[data-search-form]');
  const qInput = document.querySelector('[data-search-q]');
  const typeSelect = document.querySelector('[data-search-type]');
  const yearSelect = document.querySelector('[data-search-year]');
  const seriesSelect = document.querySelector('[data-search-series]');
  const resetButton = document.querySelector('[data-search-reset]');
  const idleEl = document.querySelector('[data-search-idle]');
  const loadingEl = document.querySelector('[data-search-loading]');
  const summaryEl = document.querySelector('[data-search-summary]');
  const resultsEl = document.querySelector('[data-search-results]');
  const emptyEl = document.querySelector('[data-search-empty]');
  const errorEl = document.querySelector('[data-search-error]');
  const errorMessageEl = document.querySelector('[data-search-error-message]');
  const toastRegion = document.querySelector('[data-toast-region]');

  if (!resultsEl && !qInput) return;

  initStackSheets();

  const allowedYears = optionValues(yearSelect);
  const allowedSeries = optionValues(seriesSelect);
  const allowedTypes = new Set(SEARCH_TYPES);

  let requestSeq = 0;
  let controller = null;
  let debounceTimer = null;

  function readFilters() {
    const q = cleanQuery(qInput ? qInput.value : '');
    const rawType = typeSelect ? typeSelect.value : '';
    const rawYear = yearSelect ? yearSelect.value : '';
    const rawSeries = seriesSelect ? seriesSelect.value : '';
    return {
      q,
      type: allowedTypes.has(rawType) ? rawType : '',
      year: allowedYears.has(rawYear) && isYear(rawYear) ? rawYear : '',
      series: allowedSeries.has(rawSeries) && isSafeSlug(rawSeries) ? rawSeries : '',
    };
  }

  function syncUrl(filters) {
    const url = buildFilterUrl(SEARCH_PATH, [
      ['q', filters.q],
      ['type', filters.type],
      ['year', filters.year],
      ['series', filters.series],
    ]);
    replaceUrl(url);
  }

  function clearResults() {
    if (resultsEl) clear(resultsEl);
    if (summaryEl) summaryEl.textContent = '';
  }

  function showIdle() {
    clearResults();
    setHidden(loadingEl, true);
    setHidden(emptyEl, true);
    setHidden(errorEl, true);
    setHidden(idleEl, false);
    if (resultsEl) resultsEl.hidden = true;
  }

  function showLoading() {
    clearResults();
    setHidden(idleEl, true);
    setHidden(emptyEl, true);
    setHidden(errorEl, true);
    if (resultsEl) resultsEl.hidden = true;
    setHidden(loadingEl, false);
  }

  function showError() {
    clearResults();
    setHidden(loadingEl, true);
    setHidden(emptyEl, true);
    if (resultsEl) resultsEl.hidden = true;
    if (errorMessageEl) {
      errorMessageEl.textContent =
        'We couldn\u2019t run that search right now. Please try again in a moment.';
    }
    setHidden(errorEl, false);
  }

  function buildResultItem(item) {
    const li = document.createElement('li');
    li.className = 'result';

    const titleText = typeof item.title === 'string' ? item.title : '';
    const safePath = safeInternalPath(item.url);

    const head = document.createElement('div');
    head.className = 'result__head';

    const h2 = document.createElement('h2');
    h2.className = 'result__title';
    if (safePath) {
      const link = document.createElement('a');
      link.href = safePath;
      link.textContent = titleText;
      h2.appendChild(link);
    } else {
      h2.textContent = titleText;
    }
    head.appendChild(h2);

    let absoluteUrl = null;
    if (safePath) {
      try {
        absoluteUrl = new URL(safePath, window.location.origin).href;
      } catch {
        absoluteUrl = null;
      }
    }

    if (absoluteUrl) {
      const copyButton = document.createElement('button');
      copyButton.type = 'button';
      copyButton.className = 'copy-btn';
      copyButton.setAttribute('data-copy-url', absoluteUrl);
      copyButton.setAttribute('aria-label', `Copy link to ${titleText}`);
      copyButton.innerHTML = COPY_ICON; // static trusted markup
      const label = document.createElement('span');
      label.setAttribute('data-copy-label', '');
      label.textContent = 'Copy link';
      copyButton.appendChild(label);
      head.appendChild(copyButton);
    }

    li.appendChild(head);

    const snippet = document.createElement('p');
    snippet.className = 'result__snippet';
    // Escaped text with only <mark> tags restored (safe: see snippetMarkup).
    snippet.innerHTML = snippetMarkup(typeof item.snippet === 'string' ? item.snippet : '');
    li.appendChild(snippet);

    const meta = document.createElement('div');
    meta.className = 'result__meta';

    const typeBadge = document.createElement('span');
    typeBadge.className = 'badge';
    typeBadge.textContent = entityLabel(item.entity_type);
    meta.appendChild(typeBadge);

    const yearText = typeof item.year === 'string' ? item.year.trim() : '';
    if (yearText) {
      const yearSpan = document.createElement('span');
      yearSpan.textContent = yearText;
      meta.appendChild(yearSpan);
    }

    const seriesText = seriesLabel(item.series);
    if (seriesText) {
      const seriesSpan = document.createElement('span');
      seriesSpan.textContent = seriesText;
      meta.appendChild(seriesSpan);
    }

    const urlSpan = document.createElement('span');
    urlSpan.className = 'result__url';
    urlSpan.textContent = safePath || '';
    meta.appendChild(urlSpan);

    li.appendChild(meta);
    return li;
  }

  function renderResults(items, filters) {
    if (resultsEl) clear(resultsEl);

    if (items.length === 0) {
      if (summaryEl) summaryEl.textContent = `No results for \u201c${filters.q}\u201d`;
      if (resultsEl) resultsEl.hidden = true;
      setHidden(emptyEl, false);
      setHidden(errorEl, true);
      return;
    }

    if (summaryEl) {
      const count = items.length;
      summaryEl.textContent = `${count} ${count === 1 ? 'result' : 'results'} for \u201c${filters.q}\u201d`;
    }

    if (resultsEl) {
      for (const item of items) {
        if (item && typeof item === 'object') resultsEl.appendChild(buildResultItem(item));
      }
      resultsEl.hidden = false;
    }
    setHidden(emptyEl, true);
    setHidden(errorEl, true);
  }

  function showToastMessage(message, { error = false } = {}) {
    if (!toastRegion) return;
    showToast(toastRegion, message, { error, duration: error ? 2600 : 2200 });
  }

  function markCopied(button) {
    button.classList.add('is-copied');
    const label = button.querySelector('[data-copy-label]');
    if (label) label.textContent = 'Copied';
    const previous = button.__copyTimer;
    if (previous) clearTimeout(previous);
    button.__copyTimer = setTimeout(() => {
      if (!button.isConnected) return;
      button.classList.remove('is-copied');
      if (label) label.textContent = 'Copy link';
      button.__copyTimer = null;
    }, 1600);
  }

  async function handleCopy(button) {
    const url = button.getAttribute('data-copy-url') || '';
    if (!url) return;
    try {
      await copyText(url);
      markCopied(button);
      showToastMessage('Link copied');
    } catch {
      showToastMessage('Could not copy \u2014 copy the URL manually.', { error: true });
    }
  }

  if (resultsEl) {
    resultsEl.addEventListener('click', (event) => {
      const target = event.target instanceof Element ? event.target.closest('[data-copy-url]') : null;
      if (!target || !resultsEl.contains(target)) return;
      event.preventDefault();
      handleCopy(target).catch(() => {
        showToastMessage('Could not copy \u2014 copy the URL manually.', { error: true });
      });
    });
  }

  async function load(filters) {
    syncUrl(filters);

    if (!filters.q) {
      requestSeq += 1;
      if (controller) {
        try {
          controller.abort();
        } catch {
          /* ignore */
        }
        controller = null;
      }
      showIdle();
      return;
    }

    requestSeq += 1;
    const seq = requestSeq;
    if (controller) {
      try {
        controller.abort();
      } catch {
        /* ignore */
      }
    }
    controller = typeof AbortController === 'function' ? new AbortController() : null;
    const signal = controller ? controller.signal : undefined;

    showLoading();

    const params = { q: filters.q };
    if (filters.type) params.type = filters.type;
    if (filters.year) params.year = filters.year;
    if (filters.series) params.series = filters.series;

    try {
      const data = await search(params, signal ? { signal } : undefined);
      if (seq !== requestSeq) return;
      const items = data && Array.isArray(data.items)
        ? data.items.filter((item) => item && typeof item === 'object')
        : [];
      setHidden(loadingEl, true);
      renderResults(items, filters);
    } catch (error) {
      if (isAbortError(error) || seq !== requestSeq) return;
      setHidden(loadingEl, true);
      showError(error);
    }
  }

  function cancelDebounce() {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
  }

  // Initial state from the URL (validated against the rendered controls).
  const initial = currentParams();
  const initialQ = cleanQuery(initial.get('q') || '');
  const initialTypeRaw = (initial.get('type') || '').trim().toLowerCase();
  const initialYear = (initial.get('year') || '').trim();
  const initialSeries = (initial.get('series') || '').trim();

  const startFilters = {
    q: initialQ,
    type: allowedTypes.has(initialTypeRaw) ? initialTypeRaw : '',
    year: allowedYears.has(initialYear) && isYear(initialYear) ? initialYear : '',
    series: allowedSeries.has(initialSeries) && isSafeSlug(initialSeries) ? initialSeries : '',
  };

  if (qInput) qInput.value = startFilters.q;
  if (typeSelect) typeSelect.value = startFilters.type;
  if (yearSelect) yearSelect.value = startFilters.year;
  if (seriesSelect) seriesSelect.value = startFilters.series;

  if (formEl) {
    formEl.addEventListener('submit', (event) => {
      event.preventDefault();
      cancelDebounce();
      load(readFilters());
    });
  }

  if (qInput) {
    qInput.addEventListener('input', () => {
      cancelDebounce();
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        load(readFilters());
      }, DEBOUNCE_MS);
    });
  }

  for (const select of [typeSelect, yearSelect, seriesSelect]) {
    if (!select) continue;
    select.addEventListener('change', () => {
      cancelDebounce();
      load(readFilters());
    });
  }

  if (resetButton) {
    resetButton.addEventListener('click', () => {
      cancelDebounce();
      if (qInput) qInput.value = '';
      if (typeSelect) typeSelect.value = '';
      if (yearSelect) yearSelect.value = '';
      if (seriesSelect) seriesSelect.value = '';
      load({ q: '', type: '', year: '', series: '' });
      if (qInput) {
        try {
          qInput.focus();
        } catch {
          /* ignore */
        }
      }
    });
  }

  // Ctrl+K / Cmd+K on /search/ dispatches `site:search`; focus the input here.
  document.addEventListener('site:search', (event) => {
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    if (!qInput) return;
    try {
      qInput.focus();
      if (typeof qInput.select === 'function') qInput.select();
    } catch {
      /* ignore */
    }
  });

  load(startFilters);
}

init();
