/**
 * home.js — Compact editorial home page.
 *
 * Renders:
 *   - pinned announcements (Markdown + KaTeX via renderRichText)
 *   - Events: single featured latest event + hairline series directory with live edition counts
 *   - Talks: compact 6-series directory with live talk counts + 5 latest talks ledger
 *   - Axiomathica registration CTA from site_settings
 */

import { getEvents, getHome, getTalks } from '../api.js';
import { initShell } from '../nav.js?v=8';
import { initStackSheets } from '../stack.js?v=3';
import { renderRichText } from '../math.js';
import {
  AXO_SETTING_KEYS,
  clear,
  eventPosterSource,
  formatDate,
  formatDateRange,
  isHttpUrl,
  isSafeSlug,
  plainExcerpt,
  typesetWhenReady,
} from './shared.js';
import { clean, esc, note, statusLabel } from './ui.js';

const EVENT_SERIES_ORDER = ['pi-week', 'integration-bee', 'may-12-initiative', 'sudoku'];

function asItems(value) {
  return Array.isArray(value) ? value.filter((item) => item && typeof item === 'object') : [];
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

/* -------------------------------------------------------------------------- */
/* Announcements                                                               */
/* -------------------------------------------------------------------------- */

function renderAnnouncements(section, container, announcements) {
  if (!section || !container) return;
  const list = asItems(announcements);
  clear(container);
  if (list.length === 0) {
    section.hidden = true;
    return;
  }

  for (const announcement of list) {
    const card = document.createElement('article');
    card.className = 'announcement';
    card.innerHTML = `
      <span class="announcement__label">${announcement.pinned ? 'Pinned' : 'Announcement'}</span>
      <h3 class="announcement__title">${esc(announcement.title)}</h3>
    `;
    const bodyMd = typeof announcement.body_md === 'string' ? announcement.body_md : '';
    const body = document.createElement('div');
    body.className = 'announcement__body';
    if (bodyMd.trim() !== '') {
      renderRichText(body, bodyMd);
      card.appendChild(body);
    }
    const ctaLabel = clean(announcement.cta_label);
    if (ctaLabel && isHttpUrl(announcement.cta_url)) {
      const actions = document.createElement('div');
      actions.className = 'announcement__actions';
      const link = document.createElement('a');
      link.className = 'ihb ihb--tonal ihb--sm';
      link.href = announcement.cta_url.trim();
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.innerHTML = `<span class="ihb__resting"><span class="ihb__resting-label">${esc(ctaLabel)} ↗</span></span>`;
      actions.appendChild(link);
      card.appendChild(actions);
    }
    container.appendChild(card);
  }
  section.hidden = false;
  typesetWhenReady(container);
}

/* -------------------------------------------------------------------------- */
/* Events (Lead + Series Directory)                                            */
/* -------------------------------------------------------------------------- */

function renderEventLead(container, event) {
  if (!container) return;
  clear(container);
  if (!event) {
    note(container, 'No events published yet.');
    return;
  }
  const slug = isSafeSlug(event.slug) ? event.slug : null;
  const href = slug ? `/events/${slug}` : '/events/';
  const poster = eventPosterSource(event);
  const label = statusLabel(event.status);
  const statusClass = event.status === 'upcoming' || event.status === 'ongoing' ? 'tone-upcoming' : 'tone-muted';
  const dateText = formatDateRange(event.starts_at, event.ends_at);
  const seriesName = clean(event.series_name);
  const venue = clean(event.venue);
  const excerpt = plainExcerpt(event.summary_md, 190);

  const article = document.createElement('article');
  article.className = 'event-lead';
  article.innerHTML = `
    <a class="event-lead__media" href="${esc(href)}" tabindex="-1" aria-hidden="true">
      <img src="${esc(poster)}" alt="" loading="lazy" width="960" height="600" />
    </a>
    <div class="event-lead__body">
      <div class="meta-line">
        <span class="${statusClass}" style="font-weight:600">${esc(label)}</span>
        ${seriesName ? `<span aria-hidden="true">·</span><span>${esc(seriesName)}</span>` : ''}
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
  container.appendChild(article);
}

function renderEventSeries(wrap, container, events) {
  if (!wrap || !container) return;
  clear(container);
  if (!events.length) {
    wrap.hidden = true;
    return;
  }

  const map = new Map();
  for (const ev of events) {
    const slug = isSafeSlug(ev.series_slug) ? ev.series_slug : 'other';
    const name = clean(ev.series_name) || 'Other Events';
    if (!map.has(slug)) map.set(slug, { slug, name, items: [] });
    map.get(slug).items.push(ev);
  }

  const groups = Array.from(map.values())
    .map((g) => ({
      ...g,
      items: g.items.slice().sort(compareEventsDesc),
    }))
    .sort((a, b) => {
      const latestDiff = compareEventsDesc(a.items[0], b.items[0]);
      if (latestDiff !== 0) return latestDiff;
      const ia = EVENT_SERIES_ORDER.indexOf(a.slug);
      const ib = EVENT_SERIES_ORDER.indexOf(b.slug);
      const ra = ia === -1 ? EVENT_SERIES_ORDER.length : ia;
      const rb = ib === -1 ? EVENT_SERIES_ORDER.length : ib;
      return ra !== rb ? ra - rb : a.name.localeCompare(b.name);
    });

  for (const g of groups) {
    const latest = g.items[0];
    const yearHint = latest?.edition_year ? `Latest: ${latest.edition_year}` : '';
    const countText = `${g.items.length} ${g.items.length === 1 ? 'edition' : 'editions'}`;

    const a = document.createElement('a');
    a.className = 'series-index__row';
    a.href = `/events/#series-${encodeURIComponent(g.slug)}`;
    a.innerHTML = `
      <div class="series-index__left">
        <div class="series-index__name">${esc(g.name)}</div>
        ${latest ? `<div class="series-index__meta">${esc(latest.title)}${yearHint ? ` · ${esc(yearHint)}` : ''}</div>` : ''}
      </div>
      <span class="series-index__right"><span>${esc(countText)}</span><span aria-hidden="true">→</span></span>
    `;
    container.appendChild(a);
  }

  wrap.hidden = false;
}

/* -------------------------------------------------------------------------- */
/* Talks (Series Directory + Compact Ledger)                                   */
/* -------------------------------------------------------------------------- */

function renderTalkSeries(container, talks) {
  if (!container) return;
  clear(container);
  if (!talks.length) {
    note(container, 'No talk series published yet.');
    return;
  }

  const map = new Map();
  for (const t of talks) {
    const slug = isSafeSlug(t.series_slug) ? t.series_slug : 'other';
    const name = clean(t.series_name) || 'Talks';
    if (!map.has(slug)) map.set(slug, { slug, name, items: [] });
    map.get(slug).items.push(t);
  }

  const groups = Array.from(map.values())
    .map((g) => ({
      ...g,
      items: g.items.slice().sort(compareTalksDesc),
    }))
    .sort((a, b) => {
      const latestDiff = compareTalksDesc(a.items[0], b.items[0]);
      if (latestDiff !== 0) return latestDiff;
      const diff = b.items.length - a.items.length;
      return diff !== 0 ? diff : a.name.localeCompare(b.name);
    });

  for (const g of groups) {
    const latest = g.items[0];
    const countText = `${g.items.length} ${g.items.length === 1 ? 'talk' : 'talks'}`;
    const byline = latest ? clean(latest.speaker_name) : '';

    const a = document.createElement('a');
    a.className = 'series-index__row';
    a.href = `/talks/#series-${encodeURIComponent(g.slug)}`;
    a.innerHTML = `
      <div class="series-index__left">
        <div class="series-index__name">${esc(g.name)}</div>
        ${byline ? `<div class="series-index__meta">Latest speaker: ${esc(byline)}</div>` : ''}
      </div>
      <span class="series-index__right"><span>${esc(countText)}</span><span aria-hidden="true">→</span></span>
    `;
    container.appendChild(a);
  }
}

function renderLatestTalks(container, talks) {
  if (!container) return;
  clear(container);
  if (!talks.length) {
    note(container, 'No talks published yet.');
    return;
  }
  const latest = talks
    .slice()
    .sort(compareTalksDesc)
    .slice(0, 5);

  for (const talk of latest) {
    const slug = isSafeSlug(talk.slug) ? talk.slug : null;
    const href = slug ? `/talks/${slug}` : '/talks/';
    const dateText = talk.delivered_on ? formatDate(talk.delivered_on) : '—';
    const byline = [clean(talk.speaker_name), clean(talk.series_name)].filter(Boolean).join(' · ');

    const row = document.createElement('article');
    row.className = 'ledger-row';
    row.innerHTML = `
      <div class="ledger-row__date">${esc(dateText)}</div>
      <div class="ledger-row__main">
        <a class="ledger-row__title-link" href="${esc(href)}">
          <h4 class="ledger-row__title">${esc(talk.title)}</h4>
        </a>
        ${byline ? `<p class="ledger-row__byline">${esc(byline)}</p>` : ''}
      </div>
      <a class="ledger-row__action" href="${esc(href)}">Open →</a>
    `;
    container.appendChild(row);
  }
}

/* -------------------------------------------------------------------------- */
/* Axiomathica CTA                                                             */
/* -------------------------------------------------------------------------- */

function hasAxoSettings(settings) {
  return (
    settings &&
    typeof settings === 'object' &&
    !Array.isArray(settings) &&
    AXO_SETTING_KEYS.some((key) => Object.prototype.hasOwnProperty.call(settings, key))
  );
}

function renderAxoPanel(panel, settings) {
  if (!panel || !hasAxoSettings(settings)) return;

  const yearRaw = clean(settings.axiomathica_year).slice(0, 16);
  const year = /^\d{4}$/.test(yearRaw) ? yearRaw : '';
  const isOpen = settings.axiomathica_registration_open === '1';
  const regUrl = settings.axiomathica_registration_url;
  const label = clean(settings.axiomathica_registration_label).slice(0, 80);

  const facts = [];
  if (year) facts.push(`Edition ${year}`);
  const dateEl = clean(settings.axiomathica_exam_date);
  if (dateEl) facts.push(`Exam ${dateEl}`);
  const fee = clean(settings.axiomathica_fee).slice(0, 40);
  if (fee) facts.push(`Fee ${fee}`);

  let actionHtml = '';
  if (isOpen && isHttpUrl(regUrl)) {
    actionHtml = `<a class="ihb ihb--primary ihb--sm" href="${esc(regUrl)}" target="_blank" rel="noopener noreferrer">
        <span class="ihb__resting"><span class="ihb__resting-label">${esc(label || 'Apply now')} ↗</span></span>
      </a>`;
  } else {
    actionHtml = `<a class="ihb ihb--tonal ihb--sm" href="/axiomathica/">
        <span class="ihb__resting"><span class="ihb__resting-label">See past papers →</span></span>
      </a>`;
  }

  panel.innerHTML = `
    <div class="axo-inline-status">
      <p class="axo-inline-status__label">${isOpen ? 'Registrations open' : 'Registrations closed'}</p>
      ${facts.length ? `<p class="axo-inline-status__facts font-mono-tabular">${esc(facts.join(' · '))}</p>` : ''}
      <div class="axo-inline-status__actions">${actionHtml}</div>
    </div>
  `;
}

/* -------------------------------------------------------------------------- */
/* Init                                                                        */
/* -------------------------------------------------------------------------- */

function init() {
  if (typeof document === 'undefined') return;

  initShell({
    activePage: 'home',
    scrollSpySections: [
      { id: 'events', label: 'Events' },
      { id: 'talks', label: 'Talks' },
      { id: 'axiomathica', label: 'Axiomathica' },
      { id: 'about', label: 'About' },
    ],
  });

  const announcementsSection = document.getElementById('home-announcements');
  const announcementsEl = document.getElementById('home-announcements-list');
  const eventLeadEl = document.getElementById('home-event-lead');
  const eventSeriesWrap = document.getElementById('home-event-series-wrap');
  const eventSeriesEl = document.getElementById('home-event-series');
  const talkSeriesEl = document.getElementById('home-talk-series');
  const talksEl = document.getElementById('home-talks');
  const axoPanel = document.getElementById('home-axo-panel');

  if (eventLeadEl) note(eventLeadEl, 'Loading events…');
  if (talksEl) note(talksEl, 'Loading talks…');

  Promise.allSettled([getHome(), getEvents(), getTalks()])
    .then(([homeRes, eventsRes, talksRes]) => {
      const home = homeRes.status === 'fulfilled' && homeRes.value ? homeRes.value : {};
      const allEvents = eventsRes.status === 'fulfilled' ? asItems(eventsRes.value?.items) : [];
      const allTalks = talksRes.status === 'fulfilled' ? asItems(talksRes.value?.items) : [];

      renderAnnouncements(announcementsSection, announcementsEl, home.announcements);

      const fallbackEvents = [
        ...asItems(home.events?.upcoming),
        ...asItems(home.events?.recent),
      ];
      const eventsSource = allEvents.length ? allEvents : fallbackEvents;
      const sortedEvents = eventsSource.slice().sort(compareEventsDesc);
      const featuredEvent =
        sortedEvents.find((ev) => ev.status === 'upcoming' || ev.status === 'ongoing') || sortedEvents[0] || null;

      renderEventLead(eventLeadEl, featuredEvent);
      renderEventSeries(eventSeriesWrap, eventSeriesEl, eventsSource);

      const fallbackTalks = asItems(home.talks?.recent);
      const talksSource = allTalks.length ? allTalks : fallbackTalks;
      renderTalkSeries(talkSeriesEl, talksSource);
      renderLatestTalks(talksEl, talksSource);

      if (axoPanel && home.settings) renderAxoPanel(axoPanel, home.settings);
    })
    .finally(() => {
      initStackSheets();
    });
}

init();
