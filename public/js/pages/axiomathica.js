/**
 * axiomathica.js — Ported /axiomathica/ page (M3 design).
 *
 * Two independent loads settled with `Promise.allSettled`:
 *   - GET /api/home        -> site_settings for the registration CTA
 *   - GET /api/publications?collection=axiomathica -> paper rows
 *
 * Paper titles are untrusted (escaped); `file_url` is only linked when it
 * passes the http(s) allowlist via `isHttpUrl`.
 */

import { getHome, getPublications } from '../api.js';
import { initShell } from '../nav.js';
import { initStackSheets } from '../stack.js';
import {
  AXO_SETTING_KEYS,
  formatDateIfValid,
  isHttpUrl,
  PUBLICATION_KIND_LABELS,
} from './shared.js';
import { clean, clear, esc, note, pdfLinkElement, sortPublications } from './ui.js';

function hasAxoSettings(settings) {
  return (
    settings &&
    typeof settings === 'object' &&
    !Array.isArray(settings) &&
    AXO_SETTING_KEYS.some((key) => Object.prototype.hasOwnProperty.call(settings, key))
  );
}

function renderCta(container, settings) {
  if (!container || !hasAxoSettings(settings)) return;

  const yearRaw = clean(settings.axiomathica_year).slice(0, 16);
  const year = /^\d{4}$/.test(yearRaw) ? yearRaw : '';
  const isOpen = settings.axiomathica_registration_open === '1';
  const regUrl = settings.axiomathica_registration_url;

  if (!isOpen || !isHttpUrl(regUrl)) {
    container.innerHTML = `
      <div class="cta-panel">
        <div>
          <p style="font-weight:600">Registrations for the next edition are currently closed.</p>
          <p class="cta-panel__facts">Browse the archive of past papers below.</p>
        </div>
        <a class="ihb ihb--tonal ihb--sm" href="#papers">
          <span class="ihb__resting"><span class="ihb__dot"></span><span class="ihb__resting-label">Past papers</span></span>
          <span class="ihb__hover" aria-hidden="true">Past papers ↓</span>
        </a>
      </div>
    `;
    return;
  }

  const facts = [];
  const examDate = formatDateIfValid(settings.axiomathica_exam_date);
  if (examDate) facts.push(`Exam date: ${examDate}`);
  const venue = clean(settings.axiomathica_exam_venue).slice(0, 160);
  if (venue) facts.push(`Venue: ${venue}`);
  const fee = clean(settings.axiomathica_fee).slice(0, 60);
  if (fee) facts.push(`Fee: ${fee}`);
  const label = clean(settings.axiomathica_registration_label).slice(0, 80) || 'Apply now';

  container.innerHTML = `
    <div class="cta-panel">
      <div>
        <p style="font-weight:600">${esc(year ? `Axiomathica ${year} registrations are open.` : 'Registrations are open.')}</p>
        ${facts.length ? `<p class="cta-panel__facts font-mono-tabular">${esc(facts.join(' · '))}</p>` : ''}
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center">
        <a class="ihb ihb--primary" href="${esc(regUrl)}" target="_blank" rel="noopener noreferrer">
          <span class="ihb__resting"><span class="ihb__dot"></span><span class="ihb__resting-label">${esc(label)}</span></span>
          <span class="ihb__hover" aria-hidden="true">${esc(label)} ↗</span>
        </a>
        <a class="ihb ihb--tonal" href="#papers">
          <span class="ihb__resting"><span class="ihb__dot"></span><span class="ihb__resting-label">Past papers</span></span>
          <span class="ihb__hover" aria-hidden="true">Past papers ↓</span>
        </a>
      </div>
    </div>
  `;
}

function kindLabel(kind) {
  const key = clean(kind).toLowerCase();
  return PUBLICATION_KIND_LABELS[key] || key || 'Paper';
}

function renderPaperRow(item) {
  const yearText = item.year !== null && item.year !== undefined ? String(item.year) : '';
  const tag = kindLabel(item.kind);
  const row = document.createElement('article');
  row.className = 'talk-row';
  row.innerHTML = `
    <div style="font-size:13px">
      <div style="font-weight:600;color:var(--m3-primary)">${esc(tag)}</div>
      <div class="font-mono-tabular" style="color:var(--m3-ink-subtle)">${esc(yearText || '—')}</div>
    </div>
    <div style="min-width:0">
      <h3 class="font-editorial" style="font-size:21px;font-weight:500">${esc(item.title)}</h3>
      <p style="font-size:14px;color:var(--m3-ink-muted);margin-top:4px">${esc(tag)}${
        yearText ? ` · ${esc(yearText)}` : ''
      }</p>
    </div>
  `;
  row.appendChild(pdfLinkElement(item.file_url, 'PDF'));
  return row;
}

function renderPapers(container, items) {
  if (!container) return;
  clear(container);
  const list = Array.isArray(items)
    ? items.filter((item) => item && typeof item === 'object')
    : [];

  if (list.length === 0) {
    note(container, 'Past papers will be archived here once published.');
    return;
  }
  for (const item of sortPublications(list)) {
    container.appendChild(renderPaperRow(item));
  }
}

function init() {
  if (typeof document === 'undefined') return;

  initShell({ activePage: 'axiomathica', chapterLabel: 'Axiomathica' });

  const ctaEl = document.getElementById('axo-cta');
  const papersEl = document.getElementById('papers-list');

  const ctaTask = ctaEl
    ? getHome()
        .then((home) => {
          if (home && home.settings) renderCta(ctaEl, home.settings);
        })
        .catch(() => {
          /* keep the static panel when settings cannot load */
        })
    : Promise.resolve();

  const papersTask = papersEl
    ? getPublications({ collection: 'axiomathica' })
        .then((data) => {
          renderPapers(papersEl, data && data.items);
        })
        .catch(() => {
          note(papersEl, 'We couldn’t load the past papers right now. Please try again in a moment.');
        })
    : Promise.resolve();

  Promise.allSettled([ctaTask, papersTask]).finally(() => {
    initStackSheets();
  });
}

init();
