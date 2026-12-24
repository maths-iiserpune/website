/**
 * events.js — Ported /events/ listing (M3 design) wired to GET /api/events.
 *
 * Series pills are derived from the live event series returned by the API
 * (`series_slug` / `series_name`), with an optional year select built from the
 * editions present. Filters are pushed to the API (`?series=&year=`) and kept
 * in the URL via `history.replaceState`. Cards link to `/events/<slug>`.
 */

import { getEvents, ApiError } from '../api.js';
import { initShell } from '../nav.js';
import { initStackSheets } from '../stack.js';
import {
  buildFilterUrl,
  currentParams,
  isAbortError,
  isSafeSlug,
  isYear,
  replaceUrl,
} from './shared.js';
import { clean, clear, errorNote, esc, eventCard, note } from './ui.js';

const EVENTS_PATH = '/events/';

function init() {
  if (typeof document === 'undefined') return;

  initShell({ activePage: 'events', chapterLabel: 'Events' });

  const filtersEl = document.getElementById('event-filters');
  const gridEl = document.getElementById('events-grid');
  const summaryEl = document.getElementById('event-summary');
  const yearSelect = document.getElementById('event-year');

  if (!gridEl) {
    initStackSheets();
    return;
  }

  let allSeries = [];
  let allYears = [];
  let activeSeries = 'all';
  let activeYear = '';
  let requestSeq = 0;
  let controller = null;

  const syncUrl = () => {
    replaceUrl(
      buildFilterUrl(EVENTS_PATH, [
        ['series', activeSeries === 'all' ? '' : activeSeries],
        ['year', activeYear],
      ])
    );
  };

  const renderPills = () => {
    if (!filtersEl) return;
    clear(filtersEl);

    const options = [{ slug: 'all', name: 'All' }, ...allSeries];

    for (const option of options) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'filter-pill';
      button.setAttribute('data-active', option.slug === activeSeries ? 'true' : 'false');
      button.innerHTML = `<span>${esc(clean(option.name) || 'Series')}</span>`;
      button.addEventListener('click', () => {
        activeSeries = option.slug;
        syncUrl();
        renderPills();
        load();
      });
      filtersEl.appendChild(button);
    }
  };

  const renderYears = () => {
    if (!yearSelect) return;
    clear(yearSelect);
    const first = document.createElement('option');
    first.value = '';
    first.textContent = 'All years';
    yearSelect.appendChild(first);
    for (const year of allYears) {
      const option = document.createElement('option');
      option.value = year;
      option.textContent = year;
      yearSelect.appendChild(option);
    }
    yearSelect.value = activeYear;
  };

  const renderSummary = (count) => {
    if (!summaryEl) return;
    const seriesName = allSeries.find((s) => s.slug === activeSeries)?.name;
    const hints = [];
    if (seriesName) hints.push(seriesName);
    if (activeYear) hints.push(activeYear);
    summaryEl.textContent = `${count} ${count === 1 ? 'event' : 'events'}${
      hints.length ? ` · ${hints.join(' · ')}` : ''
    }`;
  };

  const showError = (error) => {
    if (error instanceof ApiError && error.status === 400) {
      errorNote(gridEl, 'Those filters aren’t valid. Clear them and try a different search.');
      return;
    }
    errorNote(gridEl, 'We couldn’t load events right now. Please try again in a moment.');
  };

  async function load() {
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

    note(gridEl, 'Loading events…');
    if (summaryEl) summaryEl.textContent = '';

    const params = {};
    if (activeSeries !== 'all') params.series = activeSeries;
    if (activeYear) params.year = activeYear;

    try {
      const data = await getEvents(params, signal ? { signal } : undefined);
      if (seq !== requestSeq) return;
      const items = Array.isArray(data?.items)
        ? data.items.filter((item) => item && typeof item === 'object')
        : [];
      clear(gridEl);
      renderSummary(items.length);
      if (items.length === 0) {
        note(gridEl, 'No events match these filters yet.');
        return;
      }
      for (const event of items) gridEl.appendChild(eventCard(event));
    } catch (error) {
      if (isAbortError(error) || seq !== requestSeq) return;
      showError(error);
    }
  }

  // Initial load: fetch everything once to build the series/year options from
  // the live taxonomy, then apply any valid URL filters.
  (async () => {
    const initial = currentParams();
    activeYear = (initial.get('year') || '').trim();
    if (!isYear(activeYear)) activeYear = '';

    const requestedSeries = (initial.get('series') || '').trim();
    if (isSafeSlug(requestedSeries)) activeSeries = requestedSeries;

    note(gridEl, 'Loading events…');
    try {
      const data = await getEvents();
      const items = Array.isArray(data?.items)
        ? data.items.filter((item) => item && typeof item === 'object')
        : [];

      const seriesMap = new Map();
      const yearSet = new Set();
      for (const event of items) {
        const slug = clean(event.series_slug);
        const name = clean(event.series_name);
        if (isSafeSlug(slug) && !seriesMap.has(slug)) {
          seriesMap.set(slug, { slug, name: name || slug });
        }
        const year = event.edition_year !== null && event.edition_year !== undefined
          ? String(event.edition_year)
          : '';
        if (isYear(year)) yearSet.add(year);
      }
      allSeries = Array.from(seriesMap.values());
      allYears = Array.from(yearSet).sort((a, b) => Number(b) - Number(a));

      if (activeSeries !== 'all' && !seriesMap.has(activeSeries)) activeSeries = 'all';
      if (activeYear && !yearSet.has(activeYear)) activeYear = '';

      renderPills();
      renderYears();
      if (yearSelect) {
        yearSelect.addEventListener('change', () => {
          activeYear = isYear(yearSelect.value) ? yearSelect.value : '';
          syncUrl();
          load();
        });
      }
      syncUrl();
      await load();
    } catch (error) {
      if (!isAbortError(error)) showError(error);
    } finally {
      initStackSheets();
    }
  })();
}

init();
