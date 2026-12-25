/**
 * about.js — Ported /about/ page (M3 design).
 *
 * Loads GET /api/team (no `year`) for the default roster, then probes the
 * preceding academic years so the switcher only offers years that actually
 * have a roster. Clicking a year refetches `GET /api/team?year=YYYY-YY`,
 * keeps `?year=` in the URL, and guards against stale responses.
 *
 * All member text is untrusted (escaped); photos fall back to a monogram via
 * `teamCard()`.
 */

import { getTeam, ApiError } from '../api.js';
import { initShell } from '../nav.js';
import { initStackSheets } from '../stack.js?v=2';
import {
  clear,
  currentParams,
  isAbortError,
  isAcademicYear,
  replaceUrl,
  safeMediaUrl,
} from './shared.js';
import { clean, errorNote, note, teamCard } from './ui.js';

const PROBE_YEARS = 4;

/** `2024-25` -> `2023-24` (returns null when malformed or out of range). */
function previousYear(year) {
  if (!isAcademicYear(year)) return null;
  const start = Number(year.slice(0, 4));
  const prev = start - 1;
  const label = `${prev}-${String(prev + 1).slice(-2)}`;
  return isAcademicYear(label) ? label : null;
}

function sortByYearDesc(years) {
  return years.slice().sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
}

function init() {
  if (typeof document === 'undefined') return;

  initShell({ activePage: 'about', chapterLabel: 'About' });

  const filtersEl = document.getElementById('year-filters');
  const gridEl = document.getElementById('team-grid');
  const labelEl = document.getElementById('team-year-label');
  const photoEl = document.getElementById('team-group-photo');

  if (!gridEl) {
    initStackSheets();
    return;
  }

  const availableYears = new Map(); // year -> { items, payload }
  let activeYear = '';
  let requestSeq = 0;
  let controller = null;

  const renderPills = () => {
    if (!filtersEl) return;
    clear(filtersEl);
    for (const year of sortByYearDesc(Array.from(availableYears.keys()))) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'filter-pill';
      button.setAttribute('data-active', year === activeYear ? 'true' : 'false');
      button.innerHTML = `<span class="font-mono-tabular">${year}</span>`;
      button.addEventListener('click', () => {
        if (activeYear === year) return;
        activeYear = year;
        renderPills();
        replaceUrl(`/about/?${new URLSearchParams({ year }).toString()}`);
        load(year);
      });
      filtersEl.appendChild(button);
    }
  };

  const buildPhotoPlaceholder = (year) => {
    const box = document.createElement('div');
    box.className = 'team-group-photo__placeholder';

    const svgNS = 'http://www.w3.org/2000/svg';
    const icon = document.createElementNS(svgNS, 'svg');
    icon.setAttribute('class', 'icon');
    icon.setAttribute('viewBox', '0 0 24 24');
    icon.setAttribute('fill', 'none');
    icon.setAttribute('stroke', 'currentColor');
    icon.setAttribute('stroke-width', '1.6');
    icon.setAttribute('stroke-linecap', 'round');
    icon.setAttribute('stroke-linejoin', 'round');
    icon.setAttribute('aria-hidden', 'true');

    const rect = document.createElementNS(svgNS, 'rect');
    rect.setAttribute('x', '3');
    rect.setAttribute('y', '5');
    rect.setAttribute('width', '18');
    rect.setAttribute('height', '14');
    rect.setAttribute('rx', '2.5');
    const circle = document.createElementNS(svgNS, 'circle');
    circle.setAttribute('cx', '8.5');
    circle.setAttribute('cy', '10');
    circle.setAttribute('r', '1.5');
    const path = document.createElementNS(svgNS, 'path');
    path.setAttribute('d', 'm21 15-4.5-4.5a1.6 1.6 0 0 0-2.3 0L6 19');
    icon.append(rect, circle, path);

    const title = document.createElement('p');
    title.className = 'team-group-photo__placeholder-title';
    title.textContent = `${year} Team Photo`;

    const noteEl = document.createElement('p');
    noteEl.className = 'team-group-photo__placeholder-note';
    noteEl.textContent = 'Group photo slot · Ready for R2 upload';

    box.append(icon, title, noteEl);
    return box;
  };

  const renderGroupPhoto = (year, payload) => {
    if (!photoEl) return;
    clear(photoEl);
    if (!year) {
      photoEl.hidden = true;
      return;
    }

    const rawUrl =
      payload?.group_photo_url ??
      payload?.photo_url ??
      payload?.group_photo?.url ??
      payload?.meta?.group_photo_url ??
      null;
    // Note: safeMediaUrl() allows same-origin `/assets/...` today.
    // Once R2 storage delivery + CSP `img-src` in public/_headers are set up,
    // extend safeMediaUrl() (or allowlist the R2 origin here) to render remote photos.
    const photoUrl = safeMediaUrl(rawUrl);
    const captionText = clean(
      payload?.group_photo_caption ?? payload?.group_photo?.caption
    );
    const altText =
      clean(payload?.group_photo_alt ?? payload?.group_photo?.alt) ||
      `Maths Club IISER Pune team, ${year}`;

    const frame = document.createElement('div');
    frame.className = 'team-group-photo__frame';

    const caption = document.createElement('figcaption');
    caption.className = 'team-group-photo__caption';
    const left = document.createElement('span');
    left.textContent = captionText || `Academic year ${year}`;
    const right = document.createElement('span');

    if (photoUrl) {
      const img = document.createElement('img');
      img.src = photoUrl;
      img.alt = altText;
      img.loading = 'lazy';
      img.decoding = 'async';
      right.textContent = `Maths Club · ${year}`;
      img.addEventListener('error', () => {
        clear(frame);
        frame.appendChild(buildPhotoPlaceholder(year));
        left.textContent = `Academic year ${year}`;
        right.textContent = 'Upload pending';
      });
      frame.appendChild(img);
    } else {
      frame.appendChild(buildPhotoPlaceholder(year));
      right.textContent = 'Upload pending';
    }

    caption.append(left, right);
    photoEl.append(frame, caption);
    photoEl.hidden = false;
  };

  const renderRoster = (year, items) => {
    clear(gridEl);
    if (labelEl) labelEl.textContent = year ? `${year} roster · ${items.length} ${items.length === 1 ? 'member' : 'members'}` : '';
    if (!year) {
      note(gridEl, 'No team roster is available yet.');
      return;
    }
    if (items.length === 0) {
      note(gridEl, 'No roster has been archived for this academic year.');
      return;
    }
    for (const member of items) gridEl.appendChild(teamCard(member));
  };

  const showError = (error) => {
    if (error instanceof ApiError && error.status === 400) {
      note(gridEl, 'That academic year is not available. Pick another year from the tabs.');
      return;
    }
    errorNote(gridEl, 'We couldn’t load the team roster right now. Please try again in a moment.');
  };

  async function load(year) {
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

    note(gridEl, 'Loading team roster…');

    try {
      const data = await getTeam(year ? { year } : {}, signal ? { signal } : undefined);
      if (seq !== requestSeq) return;
      const items = Array.isArray(data?.items)
        ? data.items.filter((item) => item && typeof item === 'object')
        : [];
      const resolved = clean(data?.academic_year);
      if (isAcademicYear(resolved)) {
        activeYear = resolved;
        availableYears.set(resolved, { items, payload: data });
        renderPills();
      }
      renderGroupPhoto(activeYear, data);
      renderRoster(activeYear, items);
    } catch (error) {
      if (isAbortError(error) || seq !== requestSeq) return;
      showError(error);
    }
  }

  (async () => {
    note(gridEl, 'Loading team roster…');
    try {
      const data = await getTeam();
      const items = Array.isArray(data?.items)
        ? data.items.filter((item) => item && typeof item === 'object')
        : [];
      const current = clean(data?.academic_year);
      const initialYear = isAcademicYear(current) ? current : '';

      availableYears.set(initialYear || '', { items, payload: data });
      activeYear = initialYear;

      // Probe previous academic years in parallel; only keep non-empty rosters.
      const candidates = [];
      let cursor = previousYear(initialYear);
      for (let i = 0; i < PROBE_YEARS && cursor; i += 1) {
        candidates.push(cursor);
        cursor = previousYear(cursor);
      }
      const results = await Promise.allSettled(
        candidates.map((year) => getTeam({ year }).then((res) => ({ year, res })))
      );
      for (const result of results) {
        if (result.status !== 'fulfilled') continue;
        const { year, res } = result.value;
        const list = Array.isArray(res?.items)
          ? res.items.filter((item) => item && typeof item === 'object')
          : [];
        if (list.length > 0) availableYears.set(year, { items: list, payload: res });
        else availableYears.delete(year);
      }

      // Apply `?year=` from the URL when it is valid and archived.
      const requested = (currentParams().get('year') || '').trim();
      if (
        isAcademicYear(requested) &&
        requested !== activeYear &&
        availableYears.has(requested)
      ) {
        activeYear = requested;
        clear(gridEl);
        renderPills();
        await load(activeYear);
      } else {
        renderPills();
        renderGroupPhoto(activeYear, data);
        renderRoster(activeYear, items);
      }
    } catch (error) {
      if (!isAbortError(error)) showError(error);
    } finally {
      initStackSheets();
    }
  })();
}

init();
