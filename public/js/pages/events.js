/**
 * events.js — Events listing organized into stacked series subsections.
 *
 * Each event series renders its own tinted sheet:
 *   - Latest edition: wide editorial feature split (photo + summary + CTA)
 *   - Prior editions: compact hairline-ruled archive rows directly on the sheet
 *
 * Sticky top jump links navigate to `#series-<slug>` with scroll-spy state;
 * search filters live across all subsections and keeps `?q=` in the URL.
 */

import { getEvents } from '../api.js';
import { initShell } from '../nav.js';
import { initStackSheets } from '../stack.js?v=3';
import {
  buildFilterUrl,
  currentParams,
  eventPosterSource,
  formatDateRange,
  isAbortError,
  isSafeSlug,
  plainExcerpt,
  replaceUrl,
} from './shared.js';
import { clean, clear, esc, statusLabel } from './ui.js';

const EVENTS_PATH = '/events/';
const Q_MAX = 100;

const SERIES_DESCRIPTIONS = {
  'pi-week': 'Annual week-long celebration of π around March 14 featuring quizzes, talks, and campus puzzle hunts.',
  'integration-bee': 'Timed knockout integration tournament inspired by classic collegiate problem-solving rounds.',
  'may-12-initiative': 'Celebrations of Women in Mathematics organized around Maryam Mirzakhani’s birthday.',
  sudoku: 'Campus-wide logic and variant Sudoku competition open across batches.',
};

const SERIES_ORDER = ['pi-week', 'integration-bee', 'may-12-initiative', 'sudoku'];

function cleanQuery(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, Q_MAX);
}

function eventSortValue(ev) {
  if (ev.starts_at) {
    const ts = Date.parse(ev.starts_at);
    if (Number.isFinite(ts)) return ts;
  }
  const yr = Number(ev.edition_year);
  if (Number.isFinite(yr) && yr >= 1900 && yr <= 2100) {
    return Date.UTC(yr, 0, 1);
  }
  return -Infinity;
}

function compareEventsDesc(a, b) {
  const diff = eventSortValue(b) - eventSortValue(a);
  if (diff !== 0) return diff;
  const yrDiff = (Number(b.edition_year) || 0) - (Number(a.edition_year) || 0);
  if (yrDiff !== 0) return yrDiff;
  return (Number(b.id) || 0) - (Number(a.id) || 0);
}

function seriesRank(slug) {
  const idx = SERIES_ORDER.indexOf(slug);
  return idx === -1 ? SERIES_ORDER.length : idx;
}

function buildLead(event) {
  const slug = isSafeSlug(event.slug) ? event.slug : null;
  const href = slug ? `/events/${slug}` : '/events/';
  const poster = eventPosterSource(event);
  const label = statusLabel(event.status);
  const statusClass = event.status === 'upcoming' || event.status === 'ongoing' ? 'tone-upcoming' : 'tone-muted';
  const dateText = formatDateRange(event.starts_at, event.ends_at);
  const venue = clean(event.venue);
  const excerpt = plainExcerpt(event.summary_md, 220);

  const article = document.createElement('article');
  article.className = 'event-lead';
  article.innerHTML = `
    <a class="event-lead__media" href="${esc(href)}" tabindex="-1" aria-hidden="true">
      <img src="${esc(poster)}" alt="" loading="lazy" width="960" height="600" />
    </a>
    <div class="event-lead__body">
      <div class="meta-line">
        <span class="${statusClass}" style="font-weight:600">${esc(label)}</span>
        ${dateText ? `<span aria-hidden="true">·</span><span class="font-mono-tabular">${esc(dateText)}</span>` : ''}
      </div>
      <a class="event-lead__title" href="${esc(href)}">${esc(event.title)}</a>
      ${excerpt ? `<p class="event-lead__excerpt">${esc(excerpt)}</p>` : ''}
      ${venue ? `<p class="event-lead__meta">${esc(venue)}</p>` : ''}
      <div class="event-lead__cta">
        <a class="ihb ihb--tonal ihb--sm" href="${esc(href)}">
          <span class="ihb__resting"><span class="ihb__resting-label">Open edition →</span></span>
        </a>
      </div>
    </div>
  `;
  return article;
}

function buildArchiveRow(event) {
  const slug = isSafeSlug(event.slug) ? event.slug : null;
  const href = slug ? `/events/${slug}` : '/events/';
  const dateText = formatDateRange(event.starts_at, event.ends_at) || (event.edition_year ? String(event.edition_year) : '—');
  const venue = clean(event.venue);
  const label = statusLabel(event.status);

  const row = document.createElement('a');
  row.className = 'archive-row';
  row.href = href;
  row.innerHTML = `
    <span class="archive-row__date">${esc(dateText)}</span>
    <div class="archive-row__main">
      <div class="archive-row__title">${esc(event.title)}</div>
      <div class="archive-row__sub">${esc([label, venue].filter(Boolean).join(' · '))}</div>
    </div>
    <span class="archive-row__action">View edition →</span>
  `;
  return row;
}

function init() {
  if (typeof document === 'undefined') return;

  initShell({ activePage: 'events', chapterLabel: 'Events' });

  const jumpEl = document.getElementById('event-jump-links');
  const searchEl = document.getElementById('event-search');
  const sectionsEl = document.getElementById('events-sections');
  const emptySection = document.getElementById('events-empty');
  const emptyMsg = document.getElementById('events-empty-msg');
  const overviewWrap = document.getElementById('event-overview');
  const overviewGrid = document.getElementById('event-overview-grid');

  if (!sectionsEl) {
    initStackSheets();
    return;
  }

  let allGroups = [];
  let activeQuery = '';

  const matchesQuery = (event, q) => {
    if (!q) return true;
    const hay = [
      event.title,
      event.series_name,
      event.venue,
      event.edition_year,
      plainExcerpt(event.summary_md, 400),
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return hay.includes(q.toLowerCase());
  };

  const renderOverview = (groups) => {
    if (!overviewWrap || !overviewGrid) return;
    clear(overviewGrid);
    if (!groups.length) {
      overviewWrap.hidden = true;
      return;
    }
    for (const group of groups) {
      const latest = group.items[0];
      if (!latest) continue;
      const slug = isSafeSlug(latest.slug) ? latest.slug : null;
      const href = slug ? `/events/${slug}` : `/events/#series-${group.slug}`;
      const dateText =
        formatDateRange(latest.starts_at, latest.ends_at) ||
        (latest.edition_year ? String(latest.edition_year) : '');

      const item = document.createElement('div');
      item.className = 'overview-item';
      item.innerHTML = `
        <div class="overview-item__top">
          <span class="overview-item__series">${esc(group.name)}</span>
          ${dateText ? `<span class="overview-item__date">${esc(dateText)}</span>` : ''}
        </div>
        <a class="overview-item__title" href="${esc(href)}">${esc(latest.title)}</a>
        <a class="overview-item__jump" href="#series-${esc(group.slug)}">Jump to series ↓</a>
      `;
      overviewGrid.appendChild(item);
    }
    overviewWrap.hidden = false;
  };

  const renderJumpNav = (filteredGroups) => {
    if (!jumpEl) return;
    clear(jumpEl);
    for (const group of filteredGroups) {
      const a = document.createElement('a');
      a.className = 'jump-nav__link';
      a.href = `#series-${group.slug}`;
      a.setAttribute('data-jump-id', `series-${group.slug}`);
      a.innerHTML = `<span>${esc(group.name)}</span><span class="jump-nav__count">${group.items.length}</span>`;
      jumpEl.appendChild(a);
    }
  };

  const renderSections = () => {
    const q = activeQuery;
    const filteredGroups = allGroups
      .map((g) => ({ ...g, items: g.items.filter((ev) => matchesQuery(ev, q)) }))
      .filter((g) => g.items.length > 0);

    clear(sectionsEl);
    renderJumpNav(filteredGroups);

    if (filteredGroups.length === 0) {
      if (emptyMsg) {
        emptyMsg.textContent = q
          ? `No events match “${q}”. Try a different keyword or clear the search.`
          : 'No events have been published yet.';
      }
      if (emptySection) emptySection.hidden = false;
      initStackSheets();
      return;
    }

    if (emptySection) emptySection.hidden = true;

    filteredGroups.forEach((group, idx) => {
      const section = document.createElement('section');
      section.id = `series-${group.slug}`;
      section.className = `stack-sheet stack-sheet--overlap subsection-sheet sheet-tint-${idx % 5}`;
      section.style.zIndex = String(20 + idx);

      const inner = document.createElement('div');
      inner.className = 'stack-sheet__inner container section-pad';

      const countLabel = `${group.items.length} ${group.items.length === 1 ? 'edition' : 'editions'}`;
      const desc = SERIES_DESCRIPTIONS[group.slug] || '';

      const head = document.createElement('div');
      head.className = 'subsection-head';
      head.innerHTML = `
        <div>
          <h2 class="subsection-head__title">${esc(group.name)}</h2>
          ${desc ? `<p class="subsection-head__desc">${esc(desc)}</p>` : ''}
        </div>
        <span class="subsection-head__count">${esc(countLabel)}</span>
      `;
      inner.appendChild(head);

      const [lead, ...rest] = group.items;
      inner.appendChild(buildLead(lead));

      if (rest.length > 0) {
        const archive = document.createElement('div');
        archive.className = 'archive-ledger';
        const label = document.createElement('p');
        label.className = 'archive-ledger__label';
        label.textContent = rest.length === 1 ? 'Previous edition' : 'Previous editions';
        archive.appendChild(label);
        for (const ev of rest) archive.appendChild(buildArchiveRow(ev));
        inner.appendChild(archive);
      }

      section.appendChild(inner);

      const veil = document.createElement('div');
      veil.className = 'stack-sheet__veil';
      veil.setAttribute('aria-hidden', 'true');
      section.appendChild(veil);

      sectionsEl.appendChild(section);
    });

    initStackSheets();
    syncActiveJump();
  };

  let spyRaf = 0;
  const syncActiveJump = () => {
    if (!jumpEl) return;
    const links = Array.from(jumpEl.querySelectorAll('.jump-nav__link'));
    if (!links.length) return;
    let activeId = links[0].getAttribute('data-jump-id');
    const threshold = 180;
    for (const link of links) {
      const id = link.getAttribute('data-jump-id');
      const target = id ? document.getElementById(id) : null;
      if (target && target.getBoundingClientRect().top <= threshold) activeId = id;
    }
    for (const link of links) {
      link.setAttribute('data-active', link.getAttribute('data-jump-id') === activeId ? 'true' : 'false');
    }
  };

  window.addEventListener(
    'scroll',
    () => {
      if (!spyRaf) {
        spyRaf = requestAnimationFrame(() => {
          spyRaf = 0;
          syncActiveJump();
        });
      }
    },
    { passive: true }
  );

  (async () => {
    const initial = currentParams();
    activeQuery = cleanQuery(initial.get('q') || '');
    const targetSeries = clean(initial.get('series') || '');
    if (searchEl) searchEl.value = activeQuery;

    try {
      const data = await getEvents();
      const items = Array.isArray(data?.items)
        ? data.items.filter((item) => item && typeof item === 'object')
        : [];

      const map = new Map();
      for (const ev of items) {
        const slug = isSafeSlug(ev.series_slug) ? ev.series_slug : 'other';
        const name = clean(ev.series_name) || 'Other Events';
        if (!map.has(slug)) map.set(slug, { slug, name, items: [] });
        map.get(slug).items.push(ev);
      }

      allGroups = Array.from(map.values())
        .map((g) => ({
          ...g,
          items: g.items.slice().sort(compareEventsDesc),
        }))
        .sort((a, b) => {
          const latestDiff = compareEventsDesc(a.items[0], b.items[0]);
          if (latestDiff !== 0) return latestDiff;
          const rDiff = seriesRank(a.slug) - seriesRank(b.slug);
          if (rDiff !== 0) return rDiff;
          return a.name.localeCompare(b.name);
        });

      renderOverview(allGroups);
      renderSections();

      if (targetSeries && isSafeSlug(targetSeries)) {
        const dest = document.getElementById(`series-${targetSeries}`);
        if (dest) requestAnimationFrame(() => dest.scrollIntoView({ behavior: 'smooth' }));
      } else if (window.location.hash && /^#series-[a-z0-9-]+$/i.test(window.location.hash)) {
        const dest = document.querySelector(window.location.hash);
        if (dest) requestAnimationFrame(() => dest.scrollIntoView({ behavior: 'smooth' }));
      }

      if (searchEl) {
        searchEl.addEventListener('input', () => {
          activeQuery = cleanQuery(searchEl.value);
          replaceUrl(buildFilterUrl(EVENTS_PATH, [['q', activeQuery]]));
          renderSections();
        });
      }
    } catch (error) {
      if (!isAbortError(error)) {
        clear(sectionsEl);
        if (emptyMsg) emptyMsg.textContent = 'We couldn’t load events right now. Please try again in a moment.';
        if (emptySection) emptySection.hidden = false;
        initStackSheets();
      }
    }
  })();
}

init();
