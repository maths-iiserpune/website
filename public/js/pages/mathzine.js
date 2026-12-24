/**
 * mathzine.js — Ported /mathzine/ page (M3 design).
 *
 * Loads GET /api/publications?collection=mathzine and renders each issue as
 * a tonal card with a direct PDF link (validated http(s) only). All issue
 * text is untrusted and escaped before markup insertion.
 */

import { getPublications } from '../api.js';
import { initShell } from '../nav.js';
import { initStackSheets } from '../stack.js';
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
  card.className = 'tonal-card tonal-card--interactive';
  card.style.cssText = 'padding:20px;display:flex;flex-direction:column;justify-content:space-between;gap:18px';

  const top = document.createElement('div');
  top.innerHTML = `
    <div style="background:${bg};color:#FFFFFF;border-radius:20px;aspect-ratio:4/3;padding:24px;display:flex;flex-direction:column;justify-content:space-between;margin-bottom:18px">
      <div style="display:flex;justify-content:space-between;font-size:11px;opacity:.72" class="font-mono-tabular"><span>MATHZINE</span><span>${esc(yearText)}</span></div>
      <span class="font-editorial" style="font-size:44px;line-height:1">${esc(yearText || '—')}</span>
    </div>
    <h3 class="font-editorial" style="font-size:22px">${esc(title)}</h3>
    <p style="font-size:13.5px;color:var(--m3-ink-subtle);margin-top:4px">Issue · ${esc(yearText || '—')}</p>
  `;
  card.appendChild(top);

  const link = pdfLinkElement(item.file_url, 'Open PDF ↗');
  link.style.alignSelf = 'flex-start';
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
