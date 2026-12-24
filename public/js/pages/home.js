/**
 * home.js — Home page wiring (GET /api/home).
 *
 * Renders announcements, upcoming/recent events, recent talks and the
 * Axiomathica registration CTA. Every API text field is treated as untrusted:
 * text is assigned via `textContent` and Markdown via `renderRichText`.
 * Missing hooks fail silently (no console errors).
 */

import { getHome, ApiError } from '../api.js';
import { renderRichText } from '../math.js';
import {
  AXO_SETTING_KEYS,
  buildEventCard,
  buildTalkCard,
  clear,
  el,
  emptyNote,
  externalLink,
  isHttpUrl,
  setHidden,
  typesetWhenReady,
} from './shared.js';

function asItems(value) {
  return Array.isArray(value) ? value.filter((item) => item && typeof item === 'object') : [];
}

function cleanText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

/* -------------------------------------------------------------------------- */
/* Announcements                                                              */
/* -------------------------------------------------------------------------- */

function buildAnnouncement(announcement) {
  const pinned = Boolean(announcement.pinned);
  const article = el('article', { className: pinned ? 'notice' : 'notice notice--info' });

  article.appendChild(
    el('span', {
      className: 'notice__label',
      text: pinned ? 'Pinned' : 'Announcement',
    })
  );
  article.appendChild(
    el('h3', {
      className: 'notice__title',
      text: typeof announcement.title === 'string' ? announcement.title : '',
    })
  );

  const bodyMd = typeof announcement.body_md === 'string' ? announcement.body_md : '';
  let body = null;
  if (bodyMd.trim() !== '') {
    body = el('div', { className: 'notice__body' });
    renderRichText(body, bodyMd);
    article.appendChild(body);
  }

  const ctaLabel = cleanText(announcement.cta_label);
  if (ctaLabel && isHttpUrl(announcement.cta_url)) {
    const link = externalLink(announcement.cta_url, 'btn btn--secondary btn--sm', ctaLabel);
    if (link) {
      const actions = el('div', { className: 'notice__actions' });
      actions.appendChild(link);
      article.appendChild(actions);
    }
  }

  return { article, body };
}

function renderAnnouncements(section, container, announcements) {
  if (!container) return;
  clear(container);
  const list = asItems(announcements);
  if (list.length === 0) {
    setHidden(section, true);
    return;
  }

  for (const announcement of list) {
    const { article } = buildAnnouncement(announcement);
    container.appendChild(article);
  }
  setHidden(section, false);
  typesetWhenReady(container);
}

/* -------------------------------------------------------------------------- */
/* Axiomathica CTA (site_settings from /api/home)                             */
/* -------------------------------------------------------------------------- */

function hasAxoSettings(settings) {
  return AXO_SETTING_KEYS.some((key) => Object.prototype.hasOwnProperty.call(settings, key));
}

function buildAxoCard({ headingText, bodyText, actions }) {
  const card = el('div', { className: 'card card--padded' });
  card.appendChild(el('h3', { className: 'card__title card__title--sm', text: headingText }));
  card.appendChild(el('p', { className: 'card__text card__text--full', text: bodyText }));
  if (actions.length > 0) {
    const row = el('div', { className: 'card__actions' });
    for (const action of actions) {
      if (action) row.appendChild(action);
    }
    card.appendChild(row);
  }
  return card;
}

function internalButton(href, className, text) {
  const anchor = document.createElement('a');
  anchor.className = className;
  anchor.href = href;
  anchor.textContent = text;
  return anchor;
}

function renderHomeAxiomathica(container, settings) {
  const yearRaw = cleanText(settings.axiomathica_year).slice(0, 16);
  const year = /^\d{4}$/.test(yearRaw) ? yearRaw : '';
  const headingText = year ? `Axiomathica ${year}` : 'Axiomathica';

  const isOpen = settings.axiomathica_registration_open === '1';
  const regUrl = settings.axiomathica_registration_url;
  const label = cleanText(settings.axiomathica_registration_label).slice(0, 80);

  let card;
  if (isOpen && isHttpUrl(regUrl)) {
    const applyLink = externalLink(regUrl, 'btn btn--primary', label || 'Apply now');
    const moreLink = internalButton('/axiomathica/', 'btn btn--secondary', 'Learn about Axiomathica');
    card = buildAxoCard({
      headingText,
      bodyText: 'Registrations are open.',
      actions: [applyLink, moreLink],
    });
  } else {
    const moreLink = internalButton('/axiomathica/', 'btn btn--secondary', 'Learn about Axiomathica');
    card = buildAxoCard({
      headingText,
      bodyText: 'Registrations are currently closed.',
      actions: [moreLink],
    });
  }

  clear(container);
  container.appendChild(card);
}

/* -------------------------------------------------------------------------- */
/* Lists                                                                      */
/* -------------------------------------------------------------------------- */

function renderEventList(container, events, emptyText) {
  if (!container) return;
  clear(container);
  const list = asItems(events);
  if (list.length === 0) {
    emptyNote(container, emptyText);
    return;
  }
  for (const event of list) {
    const card = buildEventCard(event);
    if (card) container.appendChild(card);
  }
}

function renderTalkList(container, talks, emptyText) {
  if (!container) return;
  clear(container);
  const list = asItems(talks);
  if (list.length === 0) {
    emptyNote(container, emptyText);
    return;
  }
  for (const talk of list) {
    const card = buildTalkCard(talk, { excerptLimit: 140 });
    if (card) container.appendChild(card);
  }
}

/* -------------------------------------------------------------------------- */
/* Init                                                                       */
/* -------------------------------------------------------------------------- */

async function init() {
  if (typeof document === 'undefined') return;

  const announcementsSection = document.querySelector('[data-home-announcements-section]');
  const announcementsEl = document.querySelector('[data-home-announcements]');
  const upcomingEl = document.querySelector('[data-home-events-upcoming]');
  const recentEl = document.querySelector('[data-home-events-recent]');
  const talksEl = document.querySelector('[data-home-talks]');
  const axiomathicaEl = document.querySelector('[data-home-axiomathica]');
  const errorEl = document.querySelector('[data-home-error]');

  // Nothing on this page belongs to home.js — fail gracefully.
  if (
    !announcementsEl &&
    !upcomingEl &&
    !recentEl &&
    !talksEl &&
    !axiomathicaEl &&
    !errorEl
  ) {
    return;
  }

  let data;
  try {
    data = await getHome();
  } catch (error) {
    const message =
      error instanceof ApiError && error.status === 404
        ? 'The club updates are not available right now.'
        : 'We couldn\u2019t load the latest club updates. Please refresh in a moment.';
    if (errorEl) {
      errorEl.textContent = message;
      setHidden(errorEl, false);
    }
    return;
  }

  const payload = data && typeof data === 'object' ? data : {};

  renderAnnouncements(announcementsSection, announcementsEl, payload.announcements);

  const events = payload.events && typeof payload.events === 'object' ? payload.events : {};
  renderEventList(upcomingEl, events.upcoming, 'No upcoming events right now.');
  renderEventList(recentEl, events.recent, 'No recent events yet.');

  const talks = payload.talks && typeof payload.talks === 'object' ? payload.talks : {};
  renderTalkList(talksEl, talks.recent, 'No talks published yet.');

  if (
    axiomathicaEl &&
    payload.settings &&
    typeof payload.settings === 'object' &&
    !Array.isArray(payload.settings) &&
    hasAxoSettings(payload.settings)
  ) {
    renderHomeAxiomathica(axiomathicaEl, payload.settings);
  }
}

init().catch(() => {
  /* Never surface unhandled rejections to the console. */
});
