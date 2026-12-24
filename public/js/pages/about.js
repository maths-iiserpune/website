/**
 * about.js — Team roster academic-year switcher on /about/.
 *
 * Loads GET /api/team?year=YYYY-YY and renders the roster. Clicking a tab
 * updates aria-selected, syncs `?year=` via `history.replaceState`, and
 * refetches with a stale-response guard. All member text is untrusted.
 */

import { getTeam, ApiError } from '../api.js';
import { avatarFor } from '../assets.js';
import {
  clear,
  currentParams,
  isAbortError,
  isAcademicYear,
  replaceUrl,
  safeMediaUrl,
  setHidden,
} from './shared.js';

function cleanText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function buildMemberCard(member) {
  const card = document.createElement('article');
  card.className = 'card card--padded';

  const person = document.createElement('div');
  person.className = 'person';

  const name = typeof member.name === 'string' ? member.name : '';
  const img = document.createElement('img');
  img.className = 'avatar';
  img.src = safeMediaUrl(member.photo_url) || avatarFor(null, null, name);
  img.alt = '';
  img.width = 48;
  img.height = 48;
  img.loading = 'lazy';
  person.appendChild(img);

  const meta = document.createElement('div');
  meta.className = 'person__meta';

  const nameEl = document.createElement('span');
  nameEl.className = 'person__name';
  nameEl.textContent = name;
  meta.appendChild(nameEl);

  const roleEl = document.createElement('span');
  roleEl.className = 'person__affil';
  roleEl.textContent = typeof member.role === 'string' ? member.role : '';
  meta.appendChild(roleEl);

  person.appendChild(meta);
  card.appendChild(person);

  const blurb = typeof member.blurb === 'string' ? member.blurb.trim() : '';
  if (blurb) {
    const p = document.createElement('p');
    p.className = 'card__text card__text--full';
    p.textContent = blurb;
    card.appendChild(p);
  }

  return card;
}

function init() {
  if (typeof document === 'undefined') return;

  const tabsEl = document.querySelector('[data-team-years]');
  const yearLabelEl = document.querySelector('[data-team-year-label]');
  const loadingEl = document.querySelector('[data-team-loading]');
  const listEl = document.querySelector('[data-team-list]');
  const emptyEl = document.querySelector('[data-team-empty]');
  const errorEl = document.querySelector('[data-team-error]');
  const errorMessageEl = document.querySelector('[data-team-error-message]');
  const panelEl = document.getElementById('team-panel');

  if (!listEl || !tabsEl) return;

  let requestSeq = 0;
  let controller = null;

  function tabButtons() {
    return Array.from(tabsEl.querySelectorAll('button[data-year]'));
  }

  function findTab(year) {
    return tabButtons().find((button) => button.getAttribute('data-year') === year) || null;
  }

  function setActiveTab(year) {
    const buttons = tabButtons();
    let activeButton = null;
    for (const button of buttons) {
      const isActive = button.getAttribute('data-year') === year;
      button.setAttribute('aria-selected', isActive ? 'true' : 'false');
      button.classList.toggle('is-active', isActive);
      if (isActive) activeButton = button;
    }
    if (activeButton && panelEl) {
      const id = activeButton.id;
      if (id) panelEl.setAttribute('aria-labelledby', id);
    }
  }

  function ensureTab(year) {
    if (!isAcademicYear(year)) return null;
    const existing = findTab(year);
    if (existing) return existing;

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'tab';
    button.setAttribute('role', 'tab');
    button.id = `team-tab-${year}`;
    button.setAttribute('aria-selected', 'false');
    button.setAttribute('aria-controls', 'team-panel');
    button.setAttribute('data-year', year);
    button.textContent = year;
    button.addEventListener('click', onTabClick);
    // Keep tabs in descending academic-year order (YYYY-YY sorts lexically).
    const tabs = tabButtons();
    const next = tabs.find((tab) => (tab.getAttribute('data-year') || '') < year) || null;
    tabsEl.insertBefore(button, next);
    return button;
  }

  function showLoading() {
    setHidden(loadingEl, false);
    setHidden(listEl, true);
    setHidden(emptyEl, true);
    setHidden(errorEl, true);
  }

  function showError(error) {
    clear(listEl);
    setHidden(listEl, true);
    setHidden(emptyEl, true);
    if (errorMessageEl) {
      errorMessageEl.textContent =
        error instanceof ApiError && error.status === 400
          ? 'That academic year is not available. Pick another year from the tabs.'
          : 'We couldn\u2019t load this team roster right now. Please try again in a moment.';
    }
    setHidden(errorEl, false);
  }

  function renderRoster(data, requestedYear) {
    const items = data && Array.isArray(data.items)
      ? data.items.filter((item) => item && typeof item === 'object')
      : [];
    const academicYearRaw = cleanText(data && data.academic_year);
    const academicYear = isAcademicYear(academicYearRaw) ? academicYearRaw : requestedYear;

    if (academicYear) {
      ensureTab(academicYear);
      setActiveTab(academicYear);
      if (yearLabelEl) yearLabelEl.textContent = `${academicYear} Team`;
    } else if (yearLabelEl) {
      yearLabelEl.textContent = 'Team';
    }

    clear(listEl);

    if (items.length === 0) {
      setHidden(listEl, true);
      setHidden(emptyEl, false);
      return;
    }

    for (const member of items) {
      listEl.appendChild(buildMemberCard(member));
    }
    setHidden(emptyEl, true);
    setHidden(listEl, false);
  }

  async function load(year, { updateUrl = false } = {}) {
    requestSeq += 1;
    const seq = requestSeq;
    if (controller) {
      try {
        controller.abort();
      } catch {
        /* ignore */
      }
    }
    controller = typeof AbortController === 'function' ? new AbortController() : null;
    const signal = controller ? controller.signal : undefined;

    const validYear = isAcademicYear(year) ? year : '';
    if (validYear) {
      ensureTab(validYear);
      setActiveTab(validYear);
    }

    if (updateUrl) {
      const url = validYear
        ? `/about/?${new URLSearchParams({ year: validYear }).toString()}`
        : '/about/';
      replaceUrl(url);
    }

    showLoading();

    const params = validYear ? { year: validYear } : {};
    try {
      const data = await getTeam(params, signal ? { signal } : undefined);
      if (seq !== requestSeq) return;
      renderRoster(data, validYear);
    } catch (error) {
      if (isAbortError(error) || seq !== requestSeq) return;
      showError(error);
    } finally {
      if (seq === requestSeq) {
        setHidden(loadingEl, true);
      }
    }
  }

  function onTabClick(event) {
    const button = event.currentTarget;
    if (!button) return;
    const year = button.getAttribute('data-year') || '';
    if (!isAcademicYear(year)) return;
    load(year, { updateUrl: true });
  }

  // Wire the existing tabs.
  for (const button of tabButtons()) {
    button.addEventListener('click', onTabClick);
  }

  // Initial year from the URL when valid, otherwise let the API pick the default.
  const initialRaw = (currentParams().get('year') || '').trim();
  const initialYear = isAcademicYear(initialRaw) ? initialRaw : null;

  if (initialYear) {
    load(initialYear, { updateUrl: false });
  } else {
    // Drop an invalid/non-empty `?year=` so the URL matches the default roster;
    // a request with no `year` param at all leaves the URL untouched.
    if (initialRaw !== '') replaceUrl('/about/');
    load('', { updateUrl: false });
  }
}

init();
