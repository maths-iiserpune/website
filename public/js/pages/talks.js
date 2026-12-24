/**
 * talks.js — Ported /talks/ listing (M3 design) wired to GET /api/talks.
 *
 * Series pills are derived from the live talk series (the six seeded series,
 * server-filtered via `?series=`); the search box is debounced and sent as
 * `?q=`. Filters stay in the URL via `history.replaceState`. Rows link to
 * `/talks/<slug>` and abstract previews render unsafe Markdown + KaTeX
 * through `renderRichText` + `typesetWhenReady` (escape-first).
 */

import { getTalks, ApiError } from '../api.js';
import { initShell } from '../nav.js';
import { initStackSheets } from '../stack.js';
import {
  buildFilterUrl,
  currentParams,
  isAbortError,
  isSafeSlug,
  replaceUrl,
  typesetWhenReady,
} from './shared.js';
import { clean, clear, errorNote, esc, note, talkRow } from './ui.js';

const TALKS_PATH = '/talks/';
const Q_MAX = 100;
const DEBOUNCE_MS = 250;

function cleanQuery(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, Q_MAX);
}

function init() {
  if (typeof document === 'undefined') return;

  initShell({ activePage: 'talks', chapterLabel: 'Talks' });

  const filtersEl = document.getElementById('talk-filters');
  const searchEl = document.getElementById('talk-search');
  const listEl = document.getElementById('talks-list');
  const summaryEl = document.getElementById('talk-summary');

  if (!listEl) {
    initStackSheets();
    return;
  }

  let allSeries = [];
  let activeSeries = 'all';
  let activeQuery = '';
  let requestSeq = 0;
  let controller = null;
  let debounceTimer = null;

  const syncUrl = () => {
    replaceUrl(
      buildFilterUrl(TALKS_PATH, [
        ['q', activeQuery],
        ['series', activeSeries === 'all' ? '' : activeSeries],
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

  const renderSummary = (count) => {
    if (!summaryEl) return;
    const seriesName = allSeries.find((s) => s.slug === activeSeries)?.name;
    const hints = [];
    if (seriesName) hints.push(seriesName);
    if (activeQuery) hints.push(`matching “${activeQuery}”`);
    summaryEl.textContent = `${count} ${count === 1 ? 'talk' : 'talks'}${
      hints.length ? ` · ${hints.join(' · ')}` : ''
    }`;
  };

  const renderList = (items) => {
    clear(listEl);
    renderSummary(items.length);
    if (items.length === 0) {
      note(listEl, 'No talks match these filters yet.');
      return;
    }
    for (const talk of items) {
      listEl.appendChild(talkRow(talk, { withAbstract: true, excerptLimit: 220 }));
    }
    typesetWhenReady(listEl);
  };

  const showError = (error) => {
    if (error instanceof ApiError && error.status === 400) {
      errorNote(listEl, 'Those filters aren’t valid. Clear them and try a different search.');
      return;
    }
    errorNote(listEl, 'We couldn’t load talks right now. Please try again in a moment.');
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

    note(listEl, 'Loading talks…');
    if (summaryEl) summaryEl.textContent = '';

    const params = {};
    if (activeQuery) params.q = activeQuery;
    if (activeSeries !== 'all') params.series = activeSeries;

    try {
      const data = await getTalks(params, signal ? { signal } : undefined);
      if (seq !== requestSeq) return;
      const items = Array.isArray(data?.items)
        ? data.items.filter((item) => item && typeof item === 'object')
        : [];
      renderList(items);
    } catch (error) {
      if (isAbortError(error) || seq !== requestSeq) return;
      showError(error);
    }
  }

  (async () => {
    const initial = currentParams();
    activeQuery = cleanQuery(initial.get('q') || '');
    const requestedSeries = (initial.get('series') || '').trim();
    if (isSafeSlug(requestedSeries)) activeSeries = requestedSeries;
    if (searchEl) searchEl.value = activeQuery;

    note(listEl, 'Loading talks…');
    try {
      const data = await getTalks();
      const items = Array.isArray(data?.items)
        ? data.items.filter((item) => item && typeof item === 'object')
        : [];

      const seriesMap = new Map();
      for (const talk of items) {
        const slug = clean(talk.series_slug);
        const name = clean(talk.series_name);
        if (isSafeSlug(slug) && !seriesMap.has(slug)) {
          seriesMap.set(slug, { slug, name: name || slug });
        }
      }
      allSeries = Array.from(seriesMap.values());
      if (activeSeries !== 'all' && !seriesMap.has(activeSeries)) activeSeries = 'all';

      renderPills();
      syncUrl();
      await load();

      if (searchEl) {
        searchEl.addEventListener('input', () => {
          if (debounceTimer !== null) clearTimeout(debounceTimer);
          debounceTimer = setTimeout(() => {
            debounceTimer = null;
            activeQuery = cleanQuery(searchEl.value);
            syncUrl();
            load();
          }, DEBOUNCE_MS);
        });
      }
    } catch (error) {
      if (!isAbortError(error)) showError(error);
    } finally {
      initStackSheets();
    }
  })();
}

init();
