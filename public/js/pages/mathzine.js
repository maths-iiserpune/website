/**
 * mathzine.js — Ported /mathzine/ page (M3 design).
 *
 * Loads GET /api/publications?collection=mathzine and renders each issue as
 * a tonal card with a direct PDF link (validated http(s) only). All issue
 * text is untrusted and escaped before markup insertion.
 */

import { getPublications } from '../api.js';
import { initShell } from '../nav.js';
import { initStackSheets } from '../stack.js?v=2';
import { clear, esc, note, pdfLinkElement, sortPublications } from './ui.js';

const COVER_GRADIENTS = [
  'linear-gradient(150deg, #1F5E57 0%, #2C7A70 100%)',
  'linear-gradient(150deg, #143D37 0%, #1F5E57 100%)',
  'linear-gradient(150deg, #2C6E63 0%, #6EA89E 100%)',
  'linear-gradient(150deg, #174944 0%, #3B857A 100%)',
];

function issueCard(item, index) {
  const yearText = item.year !== null && item.year !== undefined ? String(item.year) : '';
  const bg = COVER_GRADIENTS[index % COVER_GRADIENTS.length];
  const title = typeof item.title === 'string' ? item.title : '';

  const card = document.createElement('article');
  card.className = 'tonal-card tonal-card--interactive issue-card';

  const top = document.createElement('div');
  top.innerHTML = `
    <div class="issue-card__cover" style="background:${bg}">
      <div class="issue-card__cover-top font-mono-tabular"><span>MATHZINE</span><span>${esc(yearText)}</span></div>
      <span class="font-editorial issue-card__cover-year">${esc(yearText || '—')}</span>
    </div>
    <div class="issue-card__body">
      <h3 class="font-editorial issue-card__title">${esc(title)}</h3>
      <p class="issue-card__meta">Issue · ${esc(yearText || '—')}</p>
    </div>
  `;
  card.appendChild(top);

  const link = pdfLinkElement(item.file_url, 'Open PDF ↗');
  link.classList.add('issue-card__action');
  card.appendChild(link);
  return card;
}

async function init() {
  if (typeof document === 'undefined') return;

  initShell({ activePage: 'mathzine', chapterLabel: 'Mathzine' });

  const gridEl = document.getElementById('issues-grid');
  if (!gridEl) {
    initStackSheets();
    return;
  }

  note(gridEl, 'Loading issues…');

  try {
    const data = await getPublications({ collection: 'mathzine' });
    const items = Array.isArray(data?.items)
      ? data.items.filter((item) => item && typeof item === 'object')
      : [];
    clear(gridEl);
    if (items.length === 0) {
      note(gridEl, 'Issues will be archived here once published.');
      return;
    }
    sortPublications(items).forEach((item, index) => {
      gridEl.appendChild(issueCard(item, index));
    });
  } catch {
    note(gridEl, 'We couldn’t load the Mathzine issues right now. Please try again in a moment.');
  } finally {
    initStackSheets();
  }
}

init();
