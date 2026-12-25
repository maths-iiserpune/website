/**
 * talks.js — Talks listing organized into stacked series subsections with
 * hairline-ruled editorial ledger rows directly on each tinted sheet.
 *
 * Sticky top jump links navigate to `#series-<slug>` with scroll-spy active
 * state; search filters live across all subsections and keeps `?q=` in URL.
 */

import { getTalks } from '../api.js';
import { initShell } from '../nav.js';
import { initStackSheets } from '../stack.js?v=3';
import { renderRichText } from '../math.js';
import {
  buildFilterUrl,
  currentParams,
  formatDate,
  isAbortError,
  isSafeSlug,
  replaceUrl,
  typesetWhenReady,
} from './shared.js';
import { clean, clear, esc, truncateMarkdown } from './ui.js';

const TALKS_PATH = '/talks/';
const Q_MAX = 100;

const SERIES_DESCRIPTIONS = {
  'polya-collective-talks': 'Collaborative problem-solving and expository seminars hosted with the Pólya Collective.',
  'ms-talk-series': 'Fifth-year MS thesis stories, research journeys, and lessons from across pure and applied mathematics.',
  'pi-day-talks': 'Festive short lectures and mathematical curiosities delivered during annual Pi-Week celebrations.',
  'professor-talks': 'Invited faculty lectures introducing research frontiers to undergraduate audiences.',
  'student-talks': 'Peer-led expositions exploring favorite theorems, conjectures, and side projects.',
  'lets-talk-math': 'Informal, discussion-first conversations welcoming newcomers into mathematical ideas.',
};

function cleanQuery(value) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, Q_MAX);
}

function talkSortValue(talk) {
  if (talk && talk.delivered_on) {
    const ts = Date.parse(talk.delivered_on);
    if (Number.isFinite(ts)) return ts;
  }
  return -Infinity;
}

function compareTalksDesc(a, b) {
  const diff = talkSortValue(b) - talkSortValue(a);
  if (diff !== 0) return diff;
  return (Number(b.id) || 0) - (Number(a.id) || 0);
}

function buildLedgerRow(talk) {
  const slug = isSafeSlug(talk.slug) ? talk.slug : null;
  const href = slug ? `/talks/${slug}` : '/talks/';
  const speaker = clean(talk.speaker_name);
  const affiliation = clean(talk.speaker_affiliation);
  const dateText = talk.delivered_on ? formatDate(talk.delivered_on) : '—';
  const extras = [];
  if (talk.youtube_id) extras.push('Video');
  if (talk.slides_url) extras.push('Slides');

  const row = document.createElement('article');
  row.className = 'ledger-row';
  row.innerHTML = `
    <div class="ledger-row__date">${esc(dateText)}</div>
    <div class="ledger-row__main">
      <a class="ledger-row__title-link" href="${esc(href)}">
        <h3 class="ledger-row__title">${esc(talk.title)}</h3>
      </a>
      <p class="ledger-row__byline">${esc([speaker, affiliation].filter(Boolean).join(' · '))}</p>
      <div class="ledger-row__excerpt" data-talk-excerpt></div>
    </div>
    <a class="ledger-row__action" href="${esc(href)}">${esc(extras.length ? `${extras.join(' · ')} · ` : '')}Open →</a>
  `;

  const excerptEl = row.querySelector('[data-talk-excerpt]');
  const abstractMd = typeof talk.abstract_md === 'string' ? talk.abstract_md : '';
  if (excerptEl && abstractMd.trim() !== '') {
    renderRichText(excerptEl, truncateMarkdown(abstractMd, 200));
  } else if (excerptEl) {
    excerptEl.remove();
  }

  return row;
}

function init() {
  if (typeof document === 'undefined') return;

  initShell({ activePage: 'talks', chapterLabel: 'Talks' });

  const jumpEl = document.getElementById('talk-jump-links');
  const searchEl = document.getElementById('talk-search');
  const sectionsEl = document.getElementById('talks-sections');
  const emptySection = document.getElementById('talks-empty');
  const emptyMsg = document.getElementById('talks-empty-msg');
  const overviewWrap = document.getElementById('talk-overview');
  const overviewGrid = document.getElementById('talk-overview-grid');

  if (!sectionsEl) {
    initStackSheets();
    return;
  }

  let allGroups = [];
  let activeQuery = '';

  const matchesQuery = (talk, q) => {
    if (!q) return true;
    const hay = [
      talk.title,
      talk.speaker_name,
      talk.speaker_affiliation,
      talk.series_name,
      talk.delivered_on,
      talk.abstract_md,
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
      const href = slug ? `/talks/${slug}` : `/talks/#series-${group.slug}`;
      const dateText = latest.delivered_on ? formatDate(latest.delivered_on) : '';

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
      .map((g) => ({ ...g, items: g.items.filter((t) => matchesQuery(t, q)) }))
      .filter((g) => g.items.length > 0);

    clear(sectionsEl);
    renderJumpNav(filteredGroups);

    if (filteredGroups.length === 0) {
      if (emptyMsg) {
        emptyMsg.textContent = q
          ? `No talks match “${q}”. Try a different keyword or clear the search.`
          : 'No talks have been published yet.';
      }
      if (emptySection) emptySection.hidden = false;
      initStackSheets();
      return;
    }

    if (emptySection) emptySection.hidden = true;

    filteredGroups.forEach((group, idx) => {
      const section = document.createElement('section');
      section.id = `series-${group.slug}`;
      // Start tint index at 1 (Aqua Breeze) to keep Talks visually distinct from Events
      section.className = `stack-sheet stack-sheet--overlap subsection-sheet sheet-tint-${(idx + 1) % 5}`;
      section.style.zIndex = String(20 + idx);

      const inner = document.createElement('div');
      inner.className = 'stack-sheet__inner container section-pad';

      const countLabel = `${group.items.length} ${group.items.length === 1 ? 'talk' : 'talks'}`;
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

      const list = document.createElement('div');
      list.className = 'ledger-list';
      for (const talk of group.items) list.appendChild(buildLedgerRow(talk));
      inner.appendChild(list);

      section.appendChild(inner);

      const veil = document.createElement('div');
      veil.className = 'stack-sheet__veil';
      veil.setAttribute('aria-hidden', 'true');
      section.appendChild(veil);

      sectionsEl.appendChild(section);
    });

    typesetWhenReady(sectionsEl);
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
      const data = await getTalks();
      const items = Array.isArray(data?.items)
        ? data.items.filter((item) => item && typeof item === 'object')
        : [];

      const map = new Map();
      for (const talk of items) {
        const slug = isSafeSlug(talk.series_slug) ? talk.series_slug : 'other';
        const name = clean(talk.series_name) || 'Talks';
        if (!map.has(slug)) map.set(slug, { slug, name, items: [] });
        map.get(slug).items.push(talk);
      }

      allGroups = Array.from(map.values())
        .map((g) => ({
          ...g,
          items: g.items.slice().sort(compareTalksDesc),
        }))
        .sort((a, b) => {
          const latestDiff = compareTalksDesc(a.items[0], b.items[0]);
          if (latestDiff !== 0) return latestDiff;
          const countDiff = b.items.length - a.items.length;
          if (countDiff !== 0) return countDiff;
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
        let timer = null;
        searchEl.addEventListener('input', () => {
          if (timer) clearTimeout(timer);
          timer = setTimeout(() => {
            timer = null;
            activeQuery = cleanQuery(searchEl.value);
            replaceUrl(buildFilterUrl(TALKS_PATH, [['q', activeQuery]]));
            renderSections();
          }, 120);
        });
      }
    } catch (error) {
      if (!isAbortError(error)) {
        clear(sectionsEl);
        if (emptyMsg) emptyMsg.textContent = 'We couldn’t load talks right now. Please try again in a moment.';
        if (emptySection) emptySection.hidden = false;
        initStackSheets();
      }
    }
  })();
}

init();
