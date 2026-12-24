/**
 * nav.js — Shared site shell (header, mobile slide-over drawer, footer).
 *
 * Mount contract (zero duplicated header/footer markup in page HTML):
 *   - If the page contains `[data-site-header]`, that element is REPLACED
 *     in place by the whole header fragment: `<a class="skip-link">` followed
 *     by `<header class="site-header">`.
 *   - If the page contains `[data-site-footer]`, that element is REPLACED
 *     in place by `<footer class="site-footer">`.
 *   - If a mount is absent, the header fragment is inserted at the top of
 *     <body> and the footer at the end of <body>.
 *   - If a `.site-header` already exists (idempotent re-run or hand-written
 *     shell), it is kept and a missing `.skip-link` is inserted before it.
 *   - The drawer (`#site-drawer`) is appended to <body> once.
 *
 * Usage in any page:
 *   <script type="module" src="/js/nav.js"></script>
 * Auto-runs on import; `initNav()` is exported for idempotent manual use.
 *
 * Keyboard: Ctrl+K / Cmd+K dispatches `site:search` on `document` and
 * navigates to `/search/` (unless already there).
 */

const EMAIL = 'maths@sac.iiserpune.ac.in';

// Placeholder social links (single source for drawer + footer).
// TODO(Slice 5/6): drive from site_settings once admin settings land.
const SOCIALS = [
  {
    id: 'instagram',
    label: 'Instagram',
    handle: '@mathclub.iiserpune',
    href: 'https://www.instagram.com/mathclub.iiserpune/',
  },
  {
    id: 'youtube',
    label: 'YouTube',
    handle: 'Maths Club IISER Pune',
    href: 'https://www.youtube.com/channel/UCLw5n4g1J-SV6fQPmo2D0Yg',
  },
  {
    id: 'discord',
    label: 'Discord',
    handle: 'Club server',
    href: 'https://discord.gg/CXbvCFsJm7',
  },
];

const NAV_LINKS = [
  { id: 'events', label: 'Events', href: '/events/' },
  { id: 'talks', label: 'Talks', href: '/talks/' },
  { id: 'axiomathica', label: 'Axiomathica', href: '/axiomathica/' },
  { id: 'mathzine', label: 'Mathzine', href: '/mathzine/' },
  { id: 'about', label: 'About', href: '/about/' },
];

const YEAR = new Date().getFullYear();

/* --------------------------------------------------------------------------
   Small helpers
   -------------------------------------------------------------------------- */

function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Inline crest (mirrors /assets/logo.svg, decorative inside branded links). */
const CREST_SVG = `
<svg class="brand__crest" viewBox="0 0 64 64" fill="none" aria-hidden="true" focusable="false">
  <circle cx="32" cy="32" r="28" stroke="#1D4E89" stroke-width="2.5"/>
  <path d="M20 24.5h24" stroke="#0F1B2D" stroke-width="3.2" stroke-linecap="round"/>
  <path d="M26.5 24.5c0 8.5-1.2 13.8-3.2 17.5" stroke="#0F1B2D" stroke-width="3.2" stroke-linecap="round"/>
  <path d="M38 24.5v13.2c0 2.6 1.5 3.8 4.3 3.3" stroke="#0F1B2D" stroke-width="3.2" stroke-linecap="round"/>
  <circle cx="51.8" cy="12.2" r="3.4" fill="#0F766E" stroke="#FFFFFF" stroke-width="2"/>
</svg>`.trim();

const ICONS = {
  search: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.6-3.6"/></svg>`,
  menu: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="M4 7h16M4 12h16M4 17h16"/></svg>`,
  close: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6 6 18"/></svg>`,
  instagram: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.2" cy="6.8" r="0.9" fill="currentColor" stroke="none"/></svg>`,
  youtube: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="2.5" y="5.5" width="19" height="13" rx="4"/><path d="m10 9.5 4.5 2.5L10 14.5z" fill="currentColor" stroke="none"/></svg>`,
  discord: `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M8 6.5c2.6-1 5.4-1 8 0l2.6 1.8c1 2.8 1.4 5.6 1 8.4-1.3 1.4-2.9 2.2-4.6 2.6l-1-1.9"/><path d="M8 6.5 5.4 8.3c-1 2.8-1.4 5.6-1 8.4 1.3 1.4 2.9 2.2 4.6 2.6l1-1.9"/><path d="M9.2 12.4c1.8.9 3.8.9 5.6 0"/><circle cx="9.4" cy="13.4" r="0.6" fill="currentColor" stroke="none"/><circle cx="14.6" cy="13.4" r="0.6" fill="currentColor" stroke="none"/></svg>`,
};

function socialHref(item) {
  // Static allowlisted https URLs only.
  return /^https:\/\//.test(item.href) ? item.href : '#';
}

/* --------------------------------------------------------------------------
   Static markup builders (all static strings; esc() for dynamic values)
   -------------------------------------------------------------------------- */

function headerMarkup() {
  const desktopLinks = NAV_LINKS.map(
    (link) =>
      `<li><a class="site-nav__link" href="${esc(link.href)}" data-nav-id="${esc(link.id)}">${esc(link.label)}</a></li>`
  ).join('');

  return `
<a class="skip-link" href="#main-content">Skip to content</a>
<header class="site-header">
  <div class="container site-header__inner">
    <a class="brand" href="/" aria-label="Maths Club, IISER Pune — home">
      ${CREST_SVG}
      <span class="brand__name">Maths Club</span>
    </a>
    <nav class="site-nav" aria-label="Primary">
      <ul class="site-nav__list">${desktopLinks}</ul>
    </nav>
    <div class="site-header__actions">
      <a class="search-trigger" href="/search/" data-search-trigger aria-label="Search the site (Ctrl+K)">
        ${ICONS.search}
        <span>Search</span>
        <kbd class="search-trigger__kbd" aria-hidden="true">Ctrl&nbsp;K</kbd>
      </a>
      <div class="site-header__mobile-actions">
        <a class="icon-btn" href="/search/" aria-label="Search">
          ${ICONS.search}
        </a>
        <button type="button" class="icon-btn" data-drawer-toggle aria-label="Open menu" aria-expanded="false" aria-controls="site-drawer">
          ${ICONS.menu}
        </button>
      </div>
    </div>
  </div>
</header>`.trim();
}

function drawerMarkup() {
  const links = NAV_LINKS.map(
    (link) =>
      `<li><a class="drawer__link" href="${esc(link.href)}" data-nav-id="${esc(link.id)}">${esc(link.label)}</a></li>`
  ).join('');

  const socialLinks = SOCIALS.map(
    (item) =>
      `<li><a class="drawer__social-link" href="${esc(socialHref(item))}" target="_blank" rel="noopener noreferrer" aria-label="${esc(item.label)}: ${esc(item.handle)}" title="${esc(item.label)} — ${esc(item.handle)}">${ICONS[item.id] || ''}</a></li>`
  ).join('');

  return `
<div class="drawer" id="site-drawer" data-drawer hidden>
  <div class="drawer__backdrop" data-drawer-close></div>
  <aside class="drawer__panel" role="dialog" aria-modal="true" aria-label="Site navigation">
    <div class="drawer__head">
      <a class="brand" href="/" aria-label="Maths Club, IISER Pune — home">
        ${CREST_SVG}
        <span class="brand__name">Maths Club</span>
      </a>
      <button type="button" class="icon-btn" data-drawer-close aria-label="Close menu">
        ${ICONS.close}
      </button>
    </div>
    <nav aria-label="Mobile">
      <ul class="drawer__nav">
        ${links}
        <li><a class="drawer__link drawer__link--utility" href="/search/" data-nav-id="search">Search</a></li>
      </ul>
    </nav>
    <div class="drawer__foot">
      <a class="drawer__email" href="mailto:${esc(EMAIL)}">${esc(EMAIL)}</a>
      <ul class="drawer__socials" aria-label="Social links">${socialLinks}</ul>
    </div>
  </aside>
</div>`.trim();
}

function footerMarkup() {
  const exploreLinks = NAV_LINKS.map(
    (link) => `<li><a href="${esc(link.href)}">${esc(link.label)}</a></li>`
  ).join('');

  const socialLinks = SOCIALS.map(
    (item) =>
      `<li><a href="${esc(socialHref(item))}" target="_blank" rel="noopener noreferrer" aria-label="${esc(item.label)}: ${esc(item.handle)}">${esc(item.label)}</a></li>`
  ).join('');

  return `
<footer class="site-footer" data-site-footer-root>
  <div class="container">
    <div class="site-footer__grid">
      <div class="site-footer__brand">
        <a class="brand" href="/" aria-label="Maths Club, IISER Pune — home">
          ${CREST_SVG}
          <span class="brand__name">Maths Club</span>
        </a>
        <p class="site-footer__blurb">
          The student mathematics club of IISER Pune. We run problem-solving contests,
          student and invited talks, the Axiomathica olympiad, and publish Mathzine.
        </p>
      </div>
      <div>
        <h2 class="site-footer__heading">Explore</h2>
        <ul class="site-footer__list">
          ${exploreLinks}
          <li><a href="/search/">Search the archive</a></li>
        </ul>
      </div>
      <div>
        <h2 class="site-footer__heading">Contact</h2>
        <ul class="site-footer__list">
          <li><a href="mailto:${esc(EMAIL)}">${esc(EMAIL)}</a></li>
        </ul>
        <address class="site-footer__address">
          Maths Club, Students' Activity Centre<br>
          IISER Pune, Dr. Homi Bhabha Road<br>
          Pashan, Pune 411008, Maharashtra
        </address>
      </div>
      <div>
        <h2 class="site-footer__heading">Follow</h2>
        <ul class="site-footer__list">${socialLinks}</ul>
      </div>
    </div>
    <div class="site-footer__bottom">
      <p>&copy; ${esc(YEAR)} Maths Club, IISER Pune</p>
      <p>Activities archive &middot; ${esc(EMAIL)}</p>
    </div>
  </div>
</footer>`.trim();
}

/* --------------------------------------------------------------------------
   Mounting
   -------------------------------------------------------------------------- */

function htmlToElement(markup) {
  const template = document.createElement('template');
  template.innerHTML = String(markup).trim();
  return template.content.firstElementChild;
}

/** Parse trusted static markup into a live DocumentFragment (ALL sibling roots). */
function htmlToFragment(markup) {
  const template = document.createElement('template');
  template.innerHTML = String(markup).trim();
  return template.content;
}

const SKIP_LINK_MARKUP = '<a class="skip-link" href="#main-content">Skip to content</a>';

/** Ensure a `.skip-link` precedes an already-present header (idempotent). */
function ensureSkipLink(header) {
  const existingSkip = document.querySelector('.skip-link');
  const headerParent = header && header.parentNode;
  if (existingSkip) {
    // Keep a single skip-link, but make sure it sits before the header.
    if (
      existingSkip.parentNode === headerParent &&
      header &&
      existingSkip.compareDocumentPosition(header) & Node.DOCUMENT_POSITION_PRECEDING
    ) {
      headerParent.insertBefore(existingSkip, header);
    }
    return;
  }
  const skip = htmlToElement(SKIP_LINK_MARKUP);
  if (!skip) return;
  if (headerParent) headerParent.insertBefore(skip, header);
  else document.body.insertBefore(skip, document.body.firstChild);
}

function mountHeader() {
  const existing = document.querySelector('.site-header');
  if (existing) {
    ensureSkipLink(existing);
    return existing;
  }

  // headerMarkup() has TWO sibling roots (.skip-link + header); mount the
  // whole fragment so the header is not dropped.
  const fragment = htmlToFragment(headerMarkup());
  const header = fragment.querySelector('.site-header');
  if (header && document.querySelector('.skip-link')) {
    // Avoid duplicate skip-links when the page already provides one.
    const dup = fragment.querySelector('.skip-link');
    if (dup) dup.remove();
  }
  const mount = document.querySelector('[data-site-header]');
  if (mount) {
    mount.replaceWith(fragment);
  } else {
    document.body.insertBefore(fragment, document.body.firstChild);
  }
  // The element reference stays live after the fragment is inserted.
  return header || document.querySelector('.site-header');
}

function mountFooter() {
  const existing = document.querySelector('.site-footer');
  if (existing) return existing;

  const footer = htmlToElement(footerMarkup());
  if (!footer) return null;
  const mount = document.querySelector('[data-site-footer]');
  if (mount) {
    mount.replaceWith(footer);
  } else {
    document.body.appendChild(footer);
  }
  return footer;
}

function mountDrawer() {
  const existing = document.getElementById('site-drawer');
  if (existing) return existing;
  const drawer = htmlToElement(drawerMarkup());
  if (!drawer) return null;
  document.body.appendChild(drawer);
  return drawer;
}

/* --------------------------------------------------------------------------
   Active link marking
   -------------------------------------------------------------------------- */

function normalizePath(pathname) {
  let p = String(pathname || '/');
  if (p.length > 1) p = p.replace(/\/+$/, '');
  return p;
}

function isActive(href, pathname) {
  const target = normalizePath(href);
  const current = normalizePath(pathname);
  if (target === '/') return current === '/';
  return current === target || current.startsWith(`${target}/`);
}

function markActiveLinks() {
  const path = normalizePath(window.location.pathname);
  document.querySelectorAll('[data-nav-id]').forEach((link) => {
    const id = link.getAttribute('data-nav-id');
    const entry = NAV_LINKS.find((item) => item.id === id);
    const active = entry ? isActive(entry.href, path) : id === 'search' && isActive('/search/', path);
    link.classList.toggle('is-active', active);
    if (active) {
      link.setAttribute('aria-current', 'page');
    } else {
      link.removeAttribute('aria-current');
    }
  });
}

/* --------------------------------------------------------------------------
   Drawer controller (focus move + trap, ESC, backdrop, scroll lock)
   -------------------------------------------------------------------------- */

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function setupDrawer(drawer) {
  const toggle = document.querySelector('[data-drawer-toggle]');
  const panel = drawer.querySelector('.drawer__panel');
  if (!toggle || !panel) return;

  const reduceMotion =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const closeDelay = reduceMotion ? 0 : 260;

  let isOpen = false;
  let closeTimer = null;
  let lastFocus = null;

  const focusables = () =>
    Array.from(panel.querySelectorAll(FOCUSABLE)).filter(
      (el) => el.offsetParent !== null || el === document.activeElement
    );

  function onKeydown(event) {
    if (!isOpen) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      closeDrawer();
      return;
    }
    if (event.key !== 'Tab') return;

    const items = focusables();
    if (items.length === 0) {
      event.preventDefault();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;

    if (event.shiftKey) {
      if (active === first || !panel.contains(active)) {
        event.preventDefault();
        last.focus();
      }
    } else if (active === last || !panel.contains(active)) {
      event.preventDefault();
      first.focus();
    }
  }

  function closeDrawer({ restoreFocus = true } = {}) {
    if (!isOpen) return;
    isOpen = false;
    drawer.classList.remove('is-open');
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-label', 'Open menu');
    document.body.classList.remove('drawer-open');
    document.removeEventListener('keydown', onKeydown, true);

    if (closeTimer) clearTimeout(closeTimer);
    closeTimer = setTimeout(() => {
      if (!isOpen) drawer.hidden = true;
    }, closeDelay);

    if (restoreFocus && lastFocus && typeof lastFocus.focus === 'function') {
      lastFocus.focus();
    }
  }

  function openDrawer() {
    if (isOpen) return;
    if (closeTimer) {
      clearTimeout(closeTimer);
      closeTimer = null;
    }
    lastFocus = document.activeElement;
    isOpen = true;
    drawer.hidden = false;
    // Next frame so the transition runs from the initial state.
    requestAnimationFrame(() => {
      drawer.classList.add('is-open');
    });
    toggle.setAttribute('aria-expanded', 'true');
    toggle.setAttribute('aria-label', 'Close menu');
    document.body.classList.add('drawer-open');
    document.addEventListener('keydown', onKeydown, true);

    const closeBtn = panel.querySelector('[data-drawer-close]');
    const target = closeBtn || panel.querySelector(FOCUSABLE);
    if (target) target.focus();
  }

  toggle.addEventListener('click', () => {
    if (isOpen) closeDrawer();
    else openDrawer();
  });

  drawer.addEventListener('click', (event) => {
    const closer = event.target.closest('[data-drawer-close]');
    if (closer) {
      event.preventDefault();
      closeDrawer();
      return;
    }
    // Tapping a link inside the drawer closes it (navigation handles the rest).
    const link = event.target.closest('a[href]');
    if (link) closeDrawer({ restoreFocus: false });
  });

  // Close automatically if viewport grows past the desktop breakpoint.
  if (typeof window.matchMedia === 'function') {
    const mq = window.matchMedia('(min-width: 760px)');
    const onChange = (event) => {
      if (event.matches) closeDrawer({ restoreFocus: false });
    };
    if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onChange);
    else if (typeof mq.addListener === 'function') mq.addListener(onChange);
  }

  drawer.__closeDrawer = closeDrawer;
}

/* --------------------------------------------------------------------------
   Search keyboard shortcut: Ctrl+K / Cmd+K → /search/
   -------------------------------------------------------------------------- */

function setupSearchShortcut() {
  if (document.documentElement.dataset.searchShortcutBound === 'true') return;
  document.documentElement.dataset.searchShortcutBound = 'true';

  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented) return;
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    if (event.key.toLowerCase() !== 'k') return;

    event.preventDefault();
    document.dispatchEvent(new CustomEvent('site:search', { bubbles: true }));

    const isSearchPage = /^\/search(\/|$)/.test(normalizePath(window.location.pathname));
    // Always route to /search/. When already there, the page's own listener
    // (bound to `site:search`) may focus its input without reloading.
    if (!isSearchPage) {
      window.location.assign('/search/');
    }
  });
}

/* --------------------------------------------------------------------------
   Public init
   -------------------------------------------------------------------------- */

let initialized = false;

/**
 * Inject (or refresh) the shared header, drawer, and footer.
 * Idempotent: safe to call after DOMContentLoaded or on import.
 */
export function initNav() {
  if (typeof document === 'undefined' || !document.body) return;

  const header = mountHeader();
  const footer = mountFooter();
  const drawer = mountDrawer();

  if (!document.querySelector('.site-header')) {
    console.warn('[nav] site header failed to mount; check [data-site-header] markup.');
  }

  // Guard event wiring so re-calls don't duplicate listeners.
  if (!initialized) {
    initialized = true;
    if (drawer) setupDrawer(drawer);
    setupSearchShortcut();
  }

  markActiveLinks();

  // Let pages run layout-dependent work once the shell is in place.
  document.dispatchEvent(
    new CustomEvent('site:nav-ready', {
      bubbles: true,
      detail: { header, footer, drawer },
    })
  );
}

function autoRun() {
  if (typeof document === 'undefined') return;
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initNav, { once: true });
  } else {
    initNav();
  }
}

autoRun();

export { NAV_LINKS, SOCIALS, EMAIL };
