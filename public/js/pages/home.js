/**
 * home.js — Ported home page (M3 layout) wired to GET /api/home.
 *
 * Renders:
 *   - pinned announcements (Markdown + KaTeX via renderRichText)
 *   - upcoming / recent events (/events/<slug> cards)
 *   - recent talks with series filter pills (server-filtered /api/talks)
 *   - the Axiomathica registration CTA from site_settings
 *
 * All API text is untrusted and escaped before markup insertion.
 */

import { getHome, getTalks } from '../api.js';
import { initShell } from '../nav.js';
import { initStackSheets } from '../stack.js';
import { renderRichText } from '../math.js';
import {
  AXO_SETTING_KEYS,
  clear,
  isHttpUrl,
  typesetWhenReady,
} from './shared.js';
import { clean, esc, eventCard, note, talkRow } from './ui.js';

const TALK_SERIES = [
  { slug: 'student-talks', name: 'Student Talks' },
  { slug: 'lets-talk-math', name: "Let's Talk Math" },
  { slug: 'ms-talk-series', name: 'MS Talk Series' },
  { slug: 'pi-day-talks', name: 'π-Day Talks' },
  { slug: 'professor-talks', name: 'Professor Talks' },
  { slug: 'polya-collective-talks', name: 'Pólya Collective Talks' },
];

function asItems(value) {
  return Array.isArray(value) ? value.filter((item) => item && typeof item === 'object') : [];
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
      link.innerHTML = `<span class="ihb__resting"><span class="ihb__dot"></span><span class="ihb__resting-label">${esc(
        ctaLabel
      )}</span></span><span class="ihb__hover" aria-hidden="true">${esc(ctaLabel)} ↗</span>`;
      actions.appendChild(link);
      card.appendChild(actions);
    }
    container.appendChild(card);
  }
  section.hidden = false;
  typesetWhenReady(container);
}

/* -------------------------------------------------------------------------- */
/* Events                                                                      */
/* -------------------------------------------------------------------------- */

function renderEventGroup(container, events, emptyText) {
  if (!container) return;
  clear(container);
  const list = asItems(events);
  if (list.length === 0) {
    note(container, emptyText);
    return;
  }
  const grid = document.createElement('div');
  grid.className = 'events-grid';
  for (const event of list) grid.appendChild(eventCard(event));
  container.appendChild(grid);
}

/* -------------------------------------------------------------------------- */
/* Talks                                                                       */
/* -------------------------------------------------------------------------- */

function renderTalkRows(container, talks, emptyText) {
  if (!container) return;
  clear(container);
  const list = asItems(talks);
  if (list.length === 0) {
    note(container, emptyText);
    return;
  }
  for (const talk of list.slice(0, 12)) {
    container.appendChild(talkRow(talk));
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
        <span class="ihb__resting"><span class="ihb__dot"></span><span class="ihb__resting-label">${esc(
          label || 'Apply now'
        )}</span></span>
        <span class="ihb__hover" aria-hidden="true">${esc(label || 'Apply now')} ↗</span>
      </a>`;
  } else {
    actionHtml = `<a class="ihb ihb--tonal ihb--sm" href="/axiomathica/">
        <span class="ihb__resting"><span class="ihb__dot"></span><span class="ihb__resting-label">See past papers</span></span>
        <span class="ihb__hover" aria-hidden="true">See past papers →</span>
      </a>`;
  }

  panel.innerHTML = `
    <div style="margin-top:18px;padding-top:18px;border-top:1px solid var(--m3-divider)">
      <p style="font-size:13px;font-weight:600;color:var(--m3-on-primary-container);margin-bottom:8px">${
        isOpen ? 'Registrations open' : 'Registrations closed'
      }</p>
      ${facts.length ? `<p class="font-mono-tabular" style="font-size:12.5px;color:var(--m3-ink-muted)">${esc(facts.join(' · '))}</p>` : ''}
      <div style="margin-top:14px;display:flex;flex-wrap:wrap;gap:10px">${actionHtml}</div>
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
  const upcomingEl = document.getElementById('home-events-upcoming');
  const recentWrap = document.getElementById('home-events-recent-wrap');
  const recentEl = document.getElementById('home-events-recent');
  const talksEl = document.getElementById('home-talks');
  const filtersEl = document.getElementById('home-talk-filters');
  const axoPanel = document.getElementById('home-axo-panel');

  if (upcomingEl) note(upcomingEl, 'Loading events…');
  if (recentEl) note(recentEl, 'Loading events…');
  if (talksEl) note(talksEl, 'Loading talks…');

  // Talk series filter pills (server-filtered through /api/talks).
  let activeSeries = 'all';
  let talkSeq = 0;

  const loadSeries = async (slug) => {
    const seq = ++talkSeq;
    if (slug === 'all') return null;
    try {
      const data = await getTalks({ series: slug });
      if (seq !== talkSeq) return undefined;
      return data;
    } catch {
      if (seq !== talkSeq) return undefined;
      return null;
    }
  };

  if (filtersEl) {
    const options = [{ slug: 'all', name: 'All' }, ...TALK_SERIES];
    for (const option of options) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'filter-pill';
      button.setAttribute('data-active', option.slug === activeSeries ? 'true' : 'false');
      button.innerHTML = `<span>${esc(option.name)}</span>`;
      button.addEventListener('click', async () => {
        activeSeries = option.slug;
        filtersEl.querySelectorAll('button').forEach((btn) =>
          btn.setAttribute('data-active', btn === button ? 'true' : 'false')
        );
        if (option.slug === 'all') {
          renderTalkRows(talksEl, homeTalks, 'No talks published yet.');
          return;
        }
        note(talksEl, 'Loading talks…');
        const data = await loadSeries(option.slug);
        if (data === undefined) return;
        if (data === null) {
          note(talksEl, 'We couldn’t load talks for this series right now.');
          return;
        }
        renderTalkRows(talksEl, data.items, 'No talks in this series yet.');
      });
      filtersEl.appendChild(button);
    }
  }

  let homeTalks = [];

  getHome()
    .then((data) => {
      const payload = data && typeof data === 'object' ? data : {};

      renderAnnouncements(announcementsSection, announcementsEl, payload.announcements);

      const events = payload.events && typeof payload.events === 'object' ? payload.events : {};
      renderEventGroup(upcomingEl, events.upcoming, 'No upcoming events right now.');
      renderEventGroup(recentEl, events.recent, 'No past events archived yet.');
      if (recentWrap) recentWrap.hidden = asItems(events.recent).length === 0;

      const talks = payload.talks && typeof payload.talks === 'object' ? payload.talks : {};
      homeTalks = asItems(talks.recent);
      renderTalkRows(talksEl, homeTalks, 'No talks published yet.');

      if (axoPanel && payload.settings) renderAxoPanel(axoPanel, payload.settings);
    })
    .catch(() => {
      if (upcomingEl) note(upcomingEl, 'We couldn’t load events right now. Please try again in a moment.');
      if (recentEl) note(recentEl, 'We couldn’t load events right now.');
      if (talksEl) note(talksEl, 'We couldn’t load talks right now. Please try again in a moment.');
    })
    .finally(() => {
      initStackSheets();
    });
}

init();
