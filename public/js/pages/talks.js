/**
 * talks.js — Talks listing page (/talks/) with keyword, series and year
 * filters.
 *
 * Data: GET /api/talks?series=&year=&q=. Filters sync to the URL through
 * `history.replaceState`; keyword input is debounced (250 ms). Stale
 * responses are aborted/ignored.
 */

import { getTalks, ApiError } from '../api.js';
import {
  buildFilterUrl,
  buildTalkCard,
  clear,
  currentParams,
  isAbortError,
  isSafeSlug,
  isYear,
  replaceUrl,
  setHidden,
} from './shared.js';

const TALKS_PATH = '/talks/';
const Q_MAX = 100;
const DEBOUNCE_MS = 250;

function optionValues(select) {
  if (!select) return new Set();
  return new Set(
    Array.from(select.options)
      .map((option) => option.value)
      .filter((value) => value !== '')
  );
}

function cleanQuery(value) {
  if (typeof value !== 'string') return '';
  // Collapse newlines/control characters users may paste into the search box.
  return value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, Q_MAX);
}

function init() {
  if (typeof document === 'undefined') return;

  const qInput = document.querySelector('[data-talks-q]');
  const seriesSelect = document.querySelector('[data-talks-series]');
  const yearSelect = document.querySelector('[data-talks-year]');
  const resetButton = document.querySelector('[data-talks-reset]');
  const loadingEl = document.querySelector('[data-talks-loading]');
  const gridEl = document.querySelector('[data-talks-grid]');
  const summaryEl = document.querySelector('[data-talks-summary]');
  const emptyEl = document.querySelector('[data-talks-empty]');
  const errorEl = document.querySelector('[data-talks-error]');
  const errorMessageEl = document.querySelector('[data-talks-error-message]');

  if (!gridEl) return;

  const allowedSeries = optionValues(seriesSelect);
  const allowedYears = optionValues(yearSelect);
  const seriesLabels = new Map();
  if (seriesSelect) {
    for (const option of Array.from(seriesSelect.options)) {
      if (option.value) seriesLabels.set(option.value, option.textContent.trim());
    }
  }

  let requestSeq = 0;
  let controller = null;
  let debounceTimer = null;

  function readFilters() {
    const q = cleanQuery(qInput ? qInput.value : '');
    const series = seriesSelect ? seriesSelect.value : '';
    const year = yearSelect ? yearSelect.value : '';
    return {
      q,
      series: allowedSeries.has(series) && isSafeSlug(series) ? series : '',
      year: allowedYears.has(year) && isYear(year) ? year : '',
    };
  }

  function syncUrl(filters) {
    const url = buildFilterUrl(TALKS_PATH, [
      ['q', filters.q],
      ['series', filters.series],
      ['year', filters.year],
    ]);
    replaceUrl(url);
  }

  function showLoading() {
    setHidden(loadingEl, false);
    setHidden(gridEl, true);
    setHidden(emptyEl, true);
    setHidden(errorEl, true);
    if (summaryEl) summaryEl.textContent = '';
  }

  function renderSummary(count, filters) {
    if (!summaryEl) return;
    const base = `${count} ${count === 1 ? 'talk' : 'talks'}`;
    const hints = [];
    if (filters.q) hints.push(`matching \u201c${filters.q}\u201d`);
    if (filters.series && seriesLabels.has(filters.series)) {
      hints.push(seriesLabels.get(filters.series));
    }
    if (filters.year) hints.push(filters.year);
    summaryEl.textContent = hints.length ? `${base} · ${hints.join(' · ')}` : base;
  }

  function renderTalks(items, filters) {
    clear(gridEl);
    const list = Array.isArray(items) ? items.filter((item) => item && typeof item === 'object') : [];
    renderSummary(list.length, filters);

    if (list.length === 0) {
      setHidden(gridEl, true);
      setHidden(emptyEl, false);
      setHidden(errorEl, true);
      return;
    }

    for (const talk of list) {
      const card = buildTalkCard(talk, { excerptLimit: 150 });
      if (card) gridEl.appendChild(card);
    }
    setHidden(emptyEl, true);
    setHidden(errorEl, true);
    setHidden(gridEl, false);
  }

  function showError(error) {
    clear(gridEl);
    setHidden(gridEl, true);
    setHidden(emptyEl, true);
    if (summaryEl) summaryEl.textContent = '';
    if (errorMessageEl) {
      errorMessageEl.textContent =
        error instanceof ApiError && error.status === 400
          ? 'Those filters aren\u2019t valid. Clear them and try a different search.'
          : 'We couldn\u2019t load talks right now. Please try again in a moment.';
    }
    setHidden(errorEl, false);
  }

  async function load(filters) {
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

    syncUrl(filters);
    showLoading();

    const params = {};
    if (filters.q) params.q = filters.q;
    if (filters.series) params.series = filters.series;
    if (filters.year) params.year = filters.year;

    try {
      const data = await getTalks(params, signal ? { signal } : undefined);
      if (seq !== requestSeq) return;
      const items = data && Array.isArray(data.items) ? data.items : [];
      renderTalks(items, filters);
    } catch (error) {
      if (isAbortError(error) || seq !== requestSeq) return;
      showError(error);
    } finally {
      if (seq === requestSeq) {
        setHidden(loadingEl, true);
      }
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
  const initialSeries = (initial.get('series') || '').trim();
  const initialYear = (initial.get('year') || '').trim();
  const startFilters = {
    q: initialQ,
    series: allowedSeries.has(initialSeries) && isSafeSlug(initialSeries) ? initialSeries : '',
    year: allowedYears.has(initialYear) && isYear(initialYear) ? initialYear : '',
  };

  if (qInput) qInput.value = startFilters.q;
  if (seriesSelect) seriesSelect.value = startFilters.series;
  if (yearSelect) yearSelect.value = startFilters.year;

  if (qInput) {
    qInput.addEventListener('input', () => {
      cancelDebounce();
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        // Never rewrite the input while the user may still be typing; only
        // the API/URL parameters use the sanitized value.
        load(readFilters());
      }, DEBOUNCE_MS);
    });
  }

  if (seriesSelect) {
    seriesSelect.addEventListener('change', () => {
      cancelDebounce();
      load(readFilters());
    });
  }

  if (yearSelect) {
    yearSelect.addEventListener('change', () => {
      cancelDebounce();
      load(readFilters());
    });
  }

  if (resetButton) {
    resetButton.addEventListener('click', () => {
      cancelDebounce();
      if (qInput) qInput.value = '';
      if (seriesSelect) seriesSelect.value = '';
      if (yearSelect) yearSelect.value = '';
      load({ q: '', series: '', year: '' });
    });
  }

  load(startFilters);
}

init();
