/**
 * ui.js — DOM builders shared by the M3 public pages:
 * home, events, talks, axiomathica, mathzine, about.
 *
 * Every value taken from `/api/*` is UNTRUSTED. Text goes through
 * `escapeHtml` before HTML interpolation or is set with `textContent`;
 * links are validated with the helpers in `shared.js`; Markdown goes
 * through `renderRichText` (escape-first + KaTeX).
 */

import { escapeHtml, renderRichText } from '../math.js';
import {
  eventPosterSource,
  formatDate,
  formatDateRange,
  isHttpUrl,
  isSafeSlug,
  plainExcerpt,
  safeMediaUrl,
  statusMeta,
} from './shared.js';
import { monogramDataUri } from '../assets.js';

/** Escape text for HTML interpolation. */
export function esc(value) {
  return escapeHtml(value);
}

/** Trimmed string from an untrusted value, else ''. */
export function clean(value) {
  return typeof value === 'string' ? value.trim() : '';
}

/** Remove all children (no innerHTML). */
export function clear(node) {
  if (!node) return;
  while (node.firstChild) node.removeChild(node.firstChild);
}

/** Append a muted note paragraph ("Loading…", "No events yet"). */
export function note(container, text) {
  if (!container) return;
  clear(container);
  const p = document.createElement('p');
  p.className = 'empty-note';
  p.textContent = String(text ?? '');
  container.appendChild(p);
}

/** Append an error panel paragraph. */
export function errorNote(container, text) {
  if (!container) return;
  clear(container);
  const p = document.createElement('p');
  p.className = 'error-note';
  p.setAttribute('role', 'status');
  p.textContent = String(text ?? '');
  container.appendChild(p);
}

/** Truncate raw Markdown at a word boundary (for list previews). */
export function truncateMarkdown(md, max = 240) {
  if (typeof md !== 'string') return '';
  const text = md.replace(/\s+/g, ' ').trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).trim()}…`;
}

/* -------------------------------------------------------------------------- */
/* Events                                                                     */
/* -------------------------------------------------------------------------- */

/** Display label for a computed event status. */
export function statusLabel(status) {
  return statusMeta(status).label;
}

/** CSS colour for a computed event status. */
export function statusColor(status) {
  return status === 'upcoming' || status === 'ongoing' ? 'var(--tone-upcoming)' : 'var(--m3-ink-muted)';
}

/**
 * `<a class="tonal-card ... event-card">` linking to `/events/<slug>`.
 * Poster falls back to generated geometric art (`eventPosterSource`).
 */
export function eventCard(event) {
  const slug = isSafeSlug(event.slug) ? event.slug : null;
  const href = slug ? `/events/${slug}` : '/events/';
  const poster = eventPosterSource(event);
  const seriesName = clean(event.series_name);
  const venue = clean(event.venue);
  const excerpt = plainExcerpt(event.summary_md, 150);
  const dateText = formatDateRange(event.starts_at, event.ends_at);
  const label = statusLabel(event.status);

  const card = document.createElement('a');
  card.className = 'tonal-card tonal-card--interactive event-card';
  card.href = href;
  card.innerHTML = `
    <div class="event-card__media">
      <img src="${esc(poster)}" alt="" loading="lazy" width="800" height="450" />
    </div>
    <div class="event-card__body">
      <div class="meta-line">
        <span style="font-weight:600;color:${statusColor(event.status)}">${esc(label)}</span>
        <span aria-hidden="true">·</span>
        <span class="font-mono-tabular">${esc(dateText)}</span>
      </div>
      <h3 style="font-size:20px;font-weight:600;line-height:1.28">${esc(event.title)}</h3>
      ${
        excerpt
          ? `<p style="margin-top:10px;font-size:14.5px;line-height:1.6;color:var(--m3-ink-muted);flex:1">${esc(excerpt)}</p>`
          : '<p style="flex:1"></p>'
      }
      <div style="margin-top:16px;font-size:13px;color:var(--m3-primary);font-weight:600">${esc(
        [seriesName, venue].filter(Boolean).join(' · ') || 'View details'
      )} →</div>
    </div>
  `;
  return card;
}

/* -------------------------------------------------------------------------- */
/* Talks                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Talk row linking to `/talks/<slug>`.
 * When `withAbstract` is true the abstract preview is rendered through
 * `renderRichText` (escape-first Markdown + KaTeX) — call `typesetWhenReady`
 * on the container afterwards.
 */
export function talkRow(talk, { withAbstract = false, excerptLimit = 220 } = {}) {
  const slug = isSafeSlug(talk.slug) ? talk.slug : null;
  const href = slug ? `/talks/${slug}` : '/talks/';
  const seriesName = clean(talk.series_name);
  const speaker = clean(talk.speaker_name);
  const affiliation = clean(talk.speaker_affiliation);
  const dateText = talk.delivered_on ? formatDate(talk.delivered_on) : '';

  const row = document.createElement('article');
  row.className = 'talk-row';
  row.innerHTML = `
    <div style="font-size:13px">
      <div style="font-weight:600;color:var(--m3-primary)">${esc(seriesName || 'Talk')}</div>
      <div class="font-mono-tabular" style="color:var(--m3-ink-subtle)">${esc(dateText)}</div>
    </div>
    <div style="min-width:0">
      <a class="talk-row__title" href="${esc(href)}">
        <h3 class="font-editorial" style="font-size:21px;font-weight:500">${esc(talk.title)}</h3>
      </a>
      <p style="font-size:13.5px;color:var(--m3-ink-subtle);margin-top:4px">${esc(
        [speaker, affiliation].filter(Boolean).join(' · ')
      )}</p>
      <div class="talk-row__excerpt" data-talk-excerpt></div>
    </div>
    <a href="${esc(href)}" style="font-size:13px;color:var(--m3-ink-subtle);white-space:nowrap">${
      talk.youtube_id ? 'Video · ' : ''
    }${talk.slides_url ? 'Slides · ' : ''}Open →</a>
  `;

  const excerptEl = row.querySelector('[data-talk-excerpt]');
  if (withAbstract && excerptEl) {
    const abstractMd = typeof talk.abstract_md === 'string' ? talk.abstract_md : '';
    if (abstractMd.trim() !== '') {
      renderRichText(excerptEl, truncateMarkdown(abstractMd, excerptLimit));
    } else {
      excerptEl.remove();
    }
  } else if (excerptEl) {
    excerptEl.remove();
  }

  return row;
}

/* -------------------------------------------------------------------------- */
/* Publications                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Paper row for /axiomathica/ or issue card for /mathzine/.
 * `file_url` is only linked when it passes the http(s) allowlist.
 */
export function pdfLinkElement(url, label) {
  if (isHttpUrl(url)) {
    const anchor = document.createElement('a');
    anchor.className = 'pdf-link';
    anchor.href = url.trim();
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    anchor.textContent = label;
    return anchor;
  }
  const span = document.createElement('span');
  span.className = 'pdf-link';
  span.setAttribute('aria-disabled', 'true');
  span.textContent = 'Unavailable';
  return span;
}

/** Stable sort: newest year first, then question → solutions → sample. */
export function sortPublications(items, kindOrder = ['question', 'solutions', 'sample']) {
  const rank = (kind) => {
    const idx = kindOrder.indexOf(clean(kind).toLowerCase());
    return idx === -1 ? kindOrder.length : idx;
  };
  const yearNumber = (year) => {
    const n = Number(year);
    return Number.isFinite(n) ? n : -Infinity;
  };
  return items.slice().sort((a, b) => {
    const byYear = yearNumber(b.year) - yearNumber(a.year);
    if (byYear !== 0) return byYear;
    const byKind = rank(a.kind) - rank(b.kind);
    if (byKind !== 0) return byKind;
    const aOrder = Number(a.sort_order) || 0;
    const bOrder = Number(b.sort_order) || 0;
    if (aOrder !== bOrder) return aOrder - bOrder;
    return (Number(a.id) || 0) - (Number(b.id) || 0);
  });
}

/* -------------------------------------------------------------------------- */
/* Team                                                                       */
/* -------------------------------------------------------------------------- */

/** Team member card with monogram avatar fallback (`avatarFor`-style). */
export function teamCard(member) {
  const name = clean(member.name);
  const role = clean(member.role);
  const category = clean(member.category);
  const blurb = clean(member.blurb);
  const photo = safeMediaUrl(member.photo_url) || monogramDataUri(name || 'Maths Club');

  const card = document.createElement('article');
  card.className = 'tonal-card team-card';
  card.innerHTML = `
    <img class="team-card__avatar" src="${esc(photo)}" alt="" loading="lazy" width="52" height="52" />
    <div style="min-width:0">
      <div style="font-size:12px;font-weight:600;color:var(--m3-primary);text-transform:capitalize">${esc(
        category || 'Team'
      )}</div>
      <h3 style="font-size:17px;font-weight:600">${esc(name)}</h3>
      <p style="font-size:13.5px;color:var(--m3-ink-muted)">${esc(role)}</p>
      ${blurb ? `<p class="team-card__blurb">${esc(blurb)}</p>` : ''}
    </div>
  `;
  return card;
}
