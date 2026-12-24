/**
 * events.js — Events listing page (/events/) with series + year filters.
 *
 * Data: GET /api/events?series=&year=. Filters live in the URL and are synced
 * with `history.replaceState`; stale responses are aborted/ignored.
 */

import { getEvents, ApiError } from '../api.js';
import {
  buildEventCard,
  buildFilterUrl,
  clear,
  currentParams,
  isAbortError,
  isSafeSlug,
  isYear,
  replaceUrl,
  setHidden,
} from './shared.js';

const EVENTS_PATH = '/events/';

function optionValues(select) {
  if (!select) return new Set();
  return new Set(
    Array.from(select.options)
      .map((option) => option.value)
      .filter((value) => value !== '')
  );
}

function init() {
  if (typeof document === 'undefined') return;

  const seriesSelect = document.querySelector('[data-events-series]');
  const yearSelect = document.querySelector('[data-events-year]');
  const resetButton = document.querySelector('[data-events-reset]');
  const loadingEl = document.querySelector('[data-events-loading]');
  const gridEl = document.querySelector('[data-events-grid]');
  const summaryEl = document.querySelector('[data-events-summary]');
  const emptyEl = document.querySelector('[data-events-empty]');
  const errorEl = document.querySelector('[data-events-error]');
  const errorMessageEl = document.querySelector('[data-events-error-message]');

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

  function readFilters() {
    const series = seriesSelect ? seriesSelect.value : '';
    const year = yearSelect ? yearSelect.value : '';
    return {
      series: allowedSeries.has(series) && isSafeSlug(series) ? series : '',
      year: allowedYears.has(year) && isYear(year) ? year : '',
    };
  }

  function syncUrl(filters) {
    const url = buildFilterUrl(EVENTS_PATH, [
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
    const base = `${count} ${count === 1 ? 'event' : 'events'}`;
    const hints = [];
    if (filters.series && seriesLabels.has(filters.series)) {
      hints.push(seriesLabels.get(filters.series));
    }
    if (filters.year) hints.push(filters.year);
    summaryEl.textContent = hints.length ? `${base} · ${hints.join(' · ')}` : base;
  }

  function renderEvents(items, filters) {
    clear(gridEl);
    const list = Array.isArray(items) ? items.filter((item) => item && typeof item === 'object') : [];
    renderSummary(list.length, filters);

    if (list.length === 0) {
      setHidden(gridEl, true);
      setHidden(emptyEl, false);
      setHidden(errorEl, true);
      return;
    }

    for (const event of list) {
      const card = buildEventCard(event);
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
        error instanceof ApiError && error.status === 404
          ? 'No events were found.'
          : 'We couldn\u2019t load events right now. Please try again in a moment.';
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
    if (filters.series) params.series = filters.series;
    if (filters.year) params.year = filters.year;

    try {
      const data = await getEvents(params, signal ? { signal } : undefined);
      if (seq !== requestSeq) return;
      const items = data && Array.isArray(data.items) ? data.items : [];
      renderEvents(items, filters);
    } catch (error) {
      if (isAbortError(error) || seq !== requestSeq) return;
      showError(error);
    } finally {
      if (seq === requestSeq) {
        setHidden(loadingEl, true);
      }
    }
  }

  // Initial state from the URL (only values that exist in the selects).
  const initial = currentParams();
  const initialSeries = (initial.get('series') || '').trim();
  const initialYear = (initial.get('year') || '').trim();
  const startFilters = {
    series: allowedSeries.has(initialSeries) && isSafeSlug(initialSeries) ? initialSeries : '',
    year: allowedYears.has(initialYear) && isYear(initialYear) ? initialYear : '',
  };
  if (seriesSelect) seriesSelect.value = startFilters.series;
  if (yearSelect) yearSelect.value = startFilters.year;

  if (seriesSelect) {
    seriesSelect.addEventListener('change', () => {
      load(readFilters());
    });
  }
  if (yearSelect) {
    yearSelect.addEventListener('change', () => {
      load(readFilters());
    });
  }
  if (resetButton) {
    resetButton.addEventListener('click', () => {
      if (seriesSelect) seriesSelect.value = '';
      if (yearSelect) yearSelect.value = '';
      load({ series: '', year: '' });
    });
  }

  // Clean the URL if it carried invalid filter values, then fetch.
  load(startFilters);
}

init();
