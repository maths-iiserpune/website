/* Maths Club IISER Pune — M3 app shell (shell header, drawer, Ctrl+K search, footer)
 *
 * Pages that use the M3 design system call:
 *   initShell({ activePage, chapterLabel, scrollSpySections })
 *
 * The shell mounts into `#site-header` / `#site-footer`. Search is backed by
 * the live `GET /api/search` endpoint; every result field is escaped before it
 * is inserted as HTML (the snippet keeps only the FTS `<mark>` tags).
 *
 * Every page mounts the shell via `<div id="site-header">` / `<div id="site-footer">`.
 */

import { escapeHtml } from './math.js';
import { createMorphingText } from './morph.js';
import { search as searchApi } from './api.js';
import { safeInternalPath } from './pages/shared.js';

const THEME_KEY = 'maths-club-theme';

const LINKS = [
  { id: 'events', label: 'Events', href: '/events/' },
  { id: 'talks', label: 'Talks', href: '/talks/' },
  { id: 'axiomathica', label: 'Axiomathica', href: '/axiomathica/' },
  { id: 'mathzine', label: 'Mathzine', href: '/mathzine/' },
  { id: 'about', label: 'About', href: '/about/' },
];

const SEARCH_TYPES = [
  { id: 'all', label: 'All', value: '' },
  { id: 'event', label: 'Event', value: 'event' },
  { id: 'talk', label: 'Talk', value: 'talk' },
  { id: 'publication', label: 'Publication', value: 'publication' },
  { id: 'team', label: 'Team', value: 'team' },
  { id: 'page', label: 'Page', value: 'page' },
];

const TYPE_LABELS = Object.freeze({
  event: 'Event',
  talk: 'Talk',
  publication: 'Publication',
  team: 'Team',
  page: 'Page',
});

/** Safe label lookup for an untrusted entity_type value (no proto walk). */
function typeLabel(entityType) {
  const key = String(entityType ?? '');
  if (Object.prototype.hasOwnProperty.call(TYPE_LABELS, key)) return TYPE_LABELS[key];
  return key || 'Result';
}

function mobiusSvg(className = 'club-logo__mark') {
  return `
    <svg viewBox="0 0 44 44" fill="none" class="${className}" aria-hidden="true">
      <path d="M8.5 16.5C11.2 9.2 19.6 6.2 26.8 9.4C24.2 10.6 16.2 13.6 10.2 20.8C8.3 19.6 7.8 18.2 8.5 16.5Z" fill="#0F6B9B" stroke="var(--m3-ink)" stroke-width="1.2" stroke-opacity="0.45" stroke-linejoin="round"/>
      <path d="M26.8 9.4C33.4 12.6 36.2 20.6 34.4 27.6C32.4 35.1 24.4 39.2 16.8 36.6C9.1 34 4.8 25.4 7.6 17.8C8.1 16.4 9.1 15.2 10.2 14.3C8.5 19.2 10.6 26.2 17.5 30.2C23.1 33.4 29.8 31.4 33.2 26.5C30.4 30.2 24.8 30.4 20.8 27.6C24.5 21.8 28.4 14.6 26.8 9.4Z" fill="#22A7E0" stroke="var(--m3-ink)" stroke-width="1.2" stroke-opacity="0.45" stroke-linejoin="round"/>
      <path d="M26.8 9.4C29.8 14.4 27.6 21.4 21.4 27.6C25 30.2 30.6 30.1 33.2 26.5C35.8 21.2 34.8 13.6 26.8 9.4Z" fill="#39B8EB" stroke="var(--m3-ink)" stroke-width="1.15" stroke-opacity="0.4" stroke-linejoin="round"/>
    </svg>
  `;
}

function logoLockupHtml() {
  const letters = 'MATHS CLUB'
    .split('')
    .map(
      (ch, i) =>
        `<span class="club-logo__char" style="--i:${i};${ch === ' ' ? 'min-width:0.32em' : ''}">${ch === ' ' ? '&nbsp;' : ch}</span>`
    )
    .join('');
  return `
    <span class="club-logo">
      ${mobiusSvg()}
      <span class="club-logo__wordmark">
        <span class="club-logo__title">${letters}</span>
        <span class="club-logo__sub"><span class="club-logo__iiser">IISER</span><span class="club-logo__pune">PUNE</span></span>
      </span>
    </span>
  `;
}

/** Escape text, then restore ONLY the FTS `<mark>`/`</mark>` highlight tags. */
function snippetHtml(snippet) {
  return escapeHtml(String(snippet ?? ''))
    .replace(/&lt;mark&gt;/g, '<mark>')
    .replace(/&lt;\/mark&gt;/g, '</mark>');
}

export function initShell({ activePage = 'home', chapterLabel = '', scrollSpySections = null } = {}) {
  if (typeof document === 'undefined') return;

  // Apply saved theme immediately.
  try {
    if (localStorage.getItem(THEME_KEY) === 'dark') {
      document.documentElement.classList.add('dark');
    }
  } catch {
    /* storage may be unavailable (private mode / sandbox) */
  }

  // Inject hidden SVG filter for the liquid morphing chapter title.
  if (!document.getElementById('navbar-liquid-morph')) {
    document.body.insertAdjacentHTML(
      'beforeend',
      `
      <svg width="0" height="0" style="position:fixed;opacity:0;pointer-events:none" aria-hidden="true">
        <defs>
          <filter id="navbar-liquid-morph" x="-20%" y="-40%" width="140%" height="180%">
            <feColorMatrix in="SourceGraphic" type="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 18 -7"/>
          </filter>
        </defs>
      </svg>
    `
    );
  }

  const headerMount = document.getElementById('site-header');
  if (headerMount) {
    headerMount.innerHTML = `
      <header class="site-header">
        <div class="container site-header__inner">
          <div class="site-header__brand">
            <a href="/" aria-label="Maths Club IISER Pune — Home">${logoLockupHtml()}</a>
            <span id="header-chapter" class="header-chapter ${chapterLabel ? '' : 'header-chapter--hidden'}">
              <span class="header-chapter__sep" aria-hidden="true"></span>
              <span id="morph-chapter" class="morph-text"></span>
            </span>
          </div>

          <nav class="site-nav" aria-label="Primary navigation">
            ${LINKS.map(
              (l) =>
                `<a class="site-nav__link" data-nav-id="${l.id}" href="${l.href}" ${
                  activePage === l.id ? 'aria-current="page"' : ''
                }>${l.label}</a>`
            ).join('')}
          </nav>

          <div class="site-header__actions">
            <button type="button" id="theme-toggle" class="icon-btn" aria-label="Toggle color theme">
              <span id="theme-icon" aria-hidden="true">☾</span>
            </button>

            <button type="button" id="open-search-desktop" class="ihb ihb--tonal ihb--sm desktop-only" aria-label="Open search">
              <span class="ihb__resting">
                <span class="ihb__dot" aria-hidden="true"></span>
                <span class="ihb__resting-label">Search</span>
              </span>
              <span class="ihb__hover" aria-hidden="true">Search →</span>
            </button>

            <button type="button" id="open-search-mobile" class="icon-btn mobile-only" aria-label="Search">⌕</button>
            <button type="button" id="open-drawer" class="icon-btn mobile-only" aria-label="Open menu" aria-expanded="false" aria-controls="mobile-drawer">☰</button>
          </div>
        </div>

        <svg class="header-fillet header-fillet--left" viewBox="0 0 44 44" aria-hidden="true">
          <path d="M 0 0 H 44 A 44 44 0 0 0 0 44 Z"/>
        </svg>
        <svg class="header-fillet header-fillet--right" viewBox="0 0 44 44" aria-hidden="true">
          <path d="M 44 0 H 0 A 44 44 0 0 1 44 44 Z"/>
        </svg>
      </header>

      <div id="mobile-drawer" class="overlay-backdrop hidden" role="dialog" aria-modal="true" aria-label="Navigation menu">
        <div class="drawer-panel">
          <div>
            <div class="container" style="height:var(--header-height);display:flex;align-items:center;justify-content:space-between">
              <a href="/" aria-label="Maths Club IISER Pune — Home">${logoLockupHtml()}</a>
              <button type="button" id="close-drawer" class="icon-btn" aria-label="Close menu">✕</button>
            </div>
            <nav style="padding:8px 16px;display:flex;flex-direction:column;gap:4px" aria-label="Mobile navigation">
              ${LINKS.map(
                (l) =>
                  `<a href="${l.href}" style="min-height:48px;padding:0 16px;border-radius:999px;display:flex;align-items:center;justify-content:space-between;font-weight:500;${
                    activePage === l.id ? 'background:var(--m3-primary-container);color:var(--m3-on-primary-container)' : ''
                  }"><span>${l.label}</span><span aria-hidden="true">↗</span></a>`
              ).join('')}
              <a href="/search/" style="min-height:48px;padding:0 16px;border-radius:999px;display:flex;align-items:center;justify-content:space-between;font-weight:500"><span>Search the archive</span><span aria-hidden="true">↗</span></a>
            </nav>
          </div>
          <div style="padding:24px;background:var(--m3-surface-low)">
            <p style="font-size:12.5px;color:var(--m3-ink-subtle);margin-bottom:10px">Student Activities Council · IISER Pune</p>
            <a href="mailto:maths@sac.iiserpune.ac.in" style="display:flex;align-items:center;min-height:44px;color:var(--m3-primary);font-weight:500;font-size:14px">maths@sac.iiserpune.ac.in</a>
          </div>
        </div>
      </div>

      <div id="search-modal" class="overlay-backdrop overlay-backdrop--center hidden" role="dialog" aria-modal="true" aria-label="Global search">
        <div class="search-panel">
          <div class="search-bar">
            <span style="color:var(--m3-primary)" aria-hidden="true">⌕</span>
            <label class="sr-only" for="search-input">Search the archive</label>
            <input id="search-input" type="search" autocomplete="off" placeholder="Search talks, events, Axiomathica, or Mathzine..." />
            <button type="button" id="close-search" class="icon-btn" aria-label="Close search">✕</button>
          </div>
          <div id="search-filters" class="filter-row" style="padding:12px 24px"></div>
          <div id="search-results" class="search-results" aria-live="polite"></div>
        </div>
      </div>
    `;
  }

  // Footer.
  const footerMount = document.getElementById('site-footer');
  if (footerMount) {
    footerMount.innerHTML = `
      <footer class="container site-footer">
        <div class="footer-grid">
          <div>
            <a href="/" aria-label="Maths Club IISER Pune — Home">${logoLockupHtml()}</a>
            <p style="margin-top:16px;font-size:14.5px;line-height:1.68;color:var(--m3-ink-muted);max-width:42ch">
              A welcoming student-run community under the Student Activities Council at IISER Pune.
            </p>
            <div style="margin-top:14px;font-size:13.5px;color:var(--m3-ink-subtle);display:flex;flex-direction:column;gap:4px">
              <a href="mailto:maths@sac.iiserpune.ac.in">maths@sac.iiserpune.ac.in</a>
              <a href="mailto:maths.coordinator@sac.iiserpune.ac.in">maths.coordinator@sac.iiserpune.ac.in</a>
            </div>
          </div>
          <div>
            <h2 style="font-size:13px;font-weight:600;margin-bottom:14px">Explore</h2>
            <ul style="display:flex;flex-direction:column;gap:10px;font-size:14px;color:var(--m3-ink-muted)">
              ${LINKS.map((l) => `<li><a href="${l.href}">${l.label}</a></li>`).join('')}
              <li><a href="/search/">Search the archive</a></li>
            </ul>
          </div>
          <div>
            <h2 style="font-size:13px;font-weight:600;margin-bottom:14px">Connect</h2>
            <ul style="display:flex;flex-direction:column;gap:10px;font-size:14px;color:var(--m3-ink-muted)">
              <li><a href="https://www.instagram.com/mathclub.iiserpune/" target="_blank" rel="noopener noreferrer">Instagram</a></li>
              <li><a href="https://www.youtube.com/channel/UCLw5n4g1J-SV6fQPmo2D0Yg" target="_blank" rel="noopener noreferrer">YouTube Channel</a></li>
              <li style="color:var(--m3-ink-subtle)">Dr. Homi Bhabha Road, Pune</li>
            </ul>
          </div>
        </div>
        <div class="footer-bottom">
          <p>© ${new Date().getFullYear()} Maths Club, IISER Pune</p>
          <p class="font-mono-tabular">IISER Pune · Student Activities Council</p>
        </div>
      </footer>
    `;
  }

  // Theme toggle.
  const syncThemeIcon = () => {
    const icon = document.getElementById('theme-icon');
    if (icon) icon.textContent = document.documentElement.classList.contains('dark') ? '☀' : '☾';
  };
  syncThemeIcon();
  document.getElementById('theme-toggle')?.addEventListener('click', () => {
    const nextDark = !document.documentElement.classList.contains('dark');
    document.documentElement.classList.toggle('dark', nextDark);
    try {
      localStorage.setItem(THEME_KEY, nextDark ? 'dark' : 'light');
    } catch {
      /* ignore */
    }
    syncThemeIcon();
  });

  // Morphing chapter title.
  const chapterWrap = document.getElementById('header-chapter');
  const setMorph = createMorphingText(document.getElementById('morph-chapter'), chapterLabel);

  if (scrollSpySections && scrollSpySections.length) {
    let activeId = null;
    let raf = 0;
    const measure = () => {
      raf = 0;
      let next = null;
      for (const sec of scrollSpySections) {
        const node = document.getElementById(sec.id);
        if (node && node.getBoundingClientRect().top <= 148) next = sec;
      }
      if ((next?.id ?? null) !== activeId) {
        activeId = next?.id ?? null;
        if (chapterWrap) chapterWrap.classList.toggle('header-chapter--hidden', !next);
        setMorph(next?.label ?? '');
        document.querySelectorAll('.site-nav__link').forEach((a) => {
          a.setAttribute('data-active', a.getAttribute('data-nav-id') === activeId ? 'true' : 'false');
        });
      }
    };
    measure();
    window.addEventListener(
      'scroll',
      () => {
        if (!raf) raf = requestAnimationFrame(measure);
      },
      { passive: true }
    );
  }

  // Mobile drawer.
  const drawer = document.getElementById('mobile-drawer');
  const drawerToggle = document.getElementById('open-drawer');
  const setDrawer = (open) => {
    if (!drawer) return;
    drawer.classList.toggle('hidden', !open);
    if (drawerToggle) {
      drawerToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
      drawerToggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    }
    document.body.classList.toggle('drawer-open', open);
    if (open) {
      const focusable = drawer.querySelector('a[href], button');
      if (focusable) focusable.focus();
    }
  };
  drawerToggle?.addEventListener('click', () => setDrawer(!drawer?.classList.contains('hidden')));
  document.getElementById('close-drawer')?.addEventListener('click', () => setDrawer(false));
  drawer?.addEventListener('click', (e) => {
    if (e.target === drawer) setDrawer(false);
    else if (e.target.closest('a[href]')) setDrawer(false);
  });

  // Global search modal (live /api/search).
  const modal = document.getElementById('search-modal');
  const input = document.getElementById('search-input');
  const resultsEl = document.getElementById('search-results');
  const filtersEl = document.getElementById('search-filters');

  let activeType = 'all';
  let searchSeq = 0;
  let debounceTimer = null;
  let controller = null;

  const setResultsMessage = (text) => {
    if (!resultsEl) return;
    resultsEl.replaceChildren();
    const p = document.createElement('p');
    p.style.cssText = 'padding:36px 20px;text-align:center;color:var(--m3-ink-subtle)';
    p.textContent = text;
    resultsEl.appendChild(p);
  };

  const resultRow = (item) => {
    const url = safeInternalPath(item.url);
    const row = document.createElement('div');
    row.className = 'search-result';

    if (!url) {
      const body = document.createElement('div');
      body.style.cssText = 'min-width:0;flex:1';
      body.innerHTML = `
        <div class="meta-line" style="margin-bottom:2px">
          <span style="color:var(--m3-primary);font-weight:600">${escapeHtml(typeLabel(item.entity_type))}</span>
          ${item.subtitle ? `<span>·</span><span>${escapeHtml(item.subtitle)}</span>` : ''}
        </div>
        <p style="font-weight:600;font-size:16px">${escapeHtml(item.title)}</p>
        <p style="font-size:13.5px;color:var(--m3-ink-muted);margin-top:2px">${snippetHtml(item.snippet)}</p>
      `;
      row.appendChild(body);
      return row;
    }

    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.style.cssText = 'min-width:0;flex:1';
    anchor.innerHTML = `
      <div class="meta-line" style="margin-bottom:2px">
        <span style="color:var(--m3-primary);font-weight:600">${escapeHtml(typeLabel(item.entity_type))}</span>
        ${item.subtitle ? `<span>·</span><span>${escapeHtml(item.subtitle)}</span>` : ''}
      </div>
      <p style="font-weight:600;font-size:16px">${escapeHtml(item.title)}</p>
      <p style="font-size:13.5px;color:var(--m3-ink-muted);margin-top:2px">${snippetHtml(item.snippet)}</p>
    `;
    anchor.addEventListener('click', () => closeSearch());
    row.appendChild(anchor);
    return row;
  };

  const renderResults = (items, q) => {
    if (!resultsEl) return;
    resultsEl.replaceChildren();

    if (items.length === 0) {
      setResultsMessage(q ? 'No matching records found.' : 'Type to search talks, events, publications and pages.');
      return;
    }

    for (const item of items) resultsEl.appendChild(resultRow(item));

    // Link through to the full search page with the same query.
    const all = document.createElement('a');
    all.href = `/search/?${new URLSearchParams({ q }).toString()}`;
    all.textContent = `See all results for “${q}” →`;
    all.style.cssText =
      'display:block;padding:14px 16px;color:var(--m3-primary);font-weight:600;font-size:14px;border-top:1px solid var(--m3-divider);margin-top:6px';
    resultsEl.appendChild(all);
  };

  const runSearch = async () => {
    const q = (input?.value || '').trim().slice(0, 120);
    const seq = ++searchSeq;

    if (controller) {
      try {
        controller.abort();
      } catch {
        /* ignore */
      }
    }
    controller = typeof AbortController === 'function' ? new AbortController() : null;

    if (!q) {
      setResultsMessage('Type to search talks, events, publications and pages.');
      return;
    }

    setResultsMessage('Searching…');

    const typeEntry = SEARCH_TYPES.find((t) => t.id === activeType);
    const params = { q };
    if (typeEntry && typeEntry.value) params.type = typeEntry.value;

    try {
      const data = await searchApi(params, controller ? { signal: controller.signal } : undefined);
      if (seq !== searchSeq) return;
      const items = data && Array.isArray(data.items) ? data.items.filter((it) => it && typeof it === 'object') : [];
      renderResults(items, q);
    } catch (error) {
      if (seq !== searchSeq) return;
      if (error && error.name === 'AbortError') return;
      setResultsMessage('Search is unavailable right now. Please try again in a moment.');
    }
  };

  if (filtersEl) {
    for (const t of SEARCH_TYPES) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'filter-pill';
      b.setAttribute('data-active', t.id === activeType ? 'true' : 'false');
      b.innerHTML = `<span>${escapeHtml(t.label)}</span>`;
      b.addEventListener('click', () => {
        activeType = t.id;
        filtersEl.querySelectorAll('button').forEach((btn) =>
          btn.setAttribute('data-active', btn === b ? 'true' : 'false')
        );
        if (debounceTimer) clearTimeout(debounceTimer);
        runSearch();
      });
      filtersEl.appendChild(b);
    }
  }

  input?.addEventListener('input', () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      runSearch();
    }, 220);
  });

  input?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const q = (input.value || '').trim();
      if (q) {
        window.location.assign(`/search/?${new URLSearchParams({ q }).toString()}`);
      }
    }
  });

  const openSearch = () => {
    modal?.classList.remove('hidden');
    setResultsMessage('Type to search talks, events, publications and pages.');
    setTimeout(() => input?.focus(), 40);
  };
  const closeSearch = () => modal?.classList.add('hidden');

  document.getElementById('open-search-desktop')?.addEventListener('click', openSearch);
  document.getElementById('open-search-mobile')?.addEventListener('click', openSearch);
  document.getElementById('close-search')?.addEventListener('click', closeSearch);
  modal?.addEventListener('click', (e) => {
    if (e.target === modal) closeSearch();
  });

  window.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (modal?.classList.contains('hidden')) openSearch();
      else closeSearch();
    } else if (e.key === 'Escape') {
      closeSearch();
      if (drawer && !drawer.classList.contains('hidden')) setDrawer(false);
    }
  });
}
