/** not-found.js — 404 page shell mount (keeps CSP free of inline scripts). */

import { initShell } from '../nav.js';
import { initStackSheets } from '../stack.js?v=2';

if (typeof document !== 'undefined') {
  initShell({ activePage: 'home', chapterLabel: '404' });
  initStackSheets();
}
