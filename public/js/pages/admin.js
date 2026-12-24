/**
 * admin.js — Admin dashboard at /admin/ (login, tabbed CRUD, settings, tools).
 *
 * Endpoints (all same-origin, cookie session via `credentials: 'same-origin'`):
 *   POST /api/admin/login { password }        -> { ok, expires_at }
 *   POST /api/admin/logout                    -> { ok }
 *   GET  /api/admin/me                        -> { authenticated, expires_at } | 401
 *   GET/POST /api/admin/<resource>            -> { items, series? } | 201 { item }
 *   PUT  /api/admin/<resource>/:id            -> { item }
 *   DELETE /api/admin/<resource>/:id          -> { ok, id }
 *   GET/PUT /api/admin/settings               -> { items, settings } | { ok, updated, items, settings }
 *   POST /api/admin/search-index              -> { ok, count }
 *
 * Security: every piece of server data (titles, slugs, names, error messages)
 * is inserted with `textContent` / DOM APIs — never `innerHTML`.
 */

import { ApiError, apiDelete, apiGet, apiPost, apiPut } from '../api.js';
import {
  PUBLICATION_KIND_LABELS,
  clear,
  el,
  formatDate,
  formatDateRange,
  formatDateTime,
  setHidden,
} from './shared.js';

const IST_OFFSET_MINUTES = 330;

function pad2(n) {
  return String(n).padStart(2, '0');
}

/** Parse a date-ish string into a Date (bare dates and naive datetimes = IST). */
function parseDateish(value) {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (raw === '') return null;
  let candidate = raw;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    candidate = `${raw}T00:00:00+05:30`;
  } else if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?$/.test(raw)) {
    candidate = `${raw.replace(' ', 'T')}+05:30`;
  }
  const d = new Date(candidate);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Format a stored date/datetime as an IST `datetime-local` value. */
function toIstLocal(value) {
  const d = parseDateish(value);
  if (!d) return '';
  const shifted = new Date(d.getTime() + IST_OFFSET_MINUTES * 60 * 1000);
  const year = shifted.getUTCFullYear();
  if (!Number.isFinite(year) || year < 1000 || year > 9999) return '';
  return `${year}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}T${pad2(
    shifted.getUTCHours()
  )}:${pad2(shifted.getUTCMinutes())}`;
}

/** Convert an IST `datetime-local` value back to an ISO string with +05:30. */
function fromIstLocal(value) {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (raw === '') return null;
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::(\d{2}))?$/.exec(raw);
  if (!m) return raw;
  return `${m[1]}T${m[2]}:${m[3] || '00'}+05:30`;
}

function clampText(value, max) {
  const text = typeof value === 'string' ? value : String(value ?? '');
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function errorText(error) {
  if (error instanceof ApiError && typeof error.message === 'string' && error.message !== '') {
    return error.message;
  }
  return 'Something went wrong. Please try again.';
}

function setStatus(node, message, state) {
  if (!node) return;
  node.textContent = message ? String(message) : '';
  if (state === 'ok' || state === 'error') node.setAttribute('data-state', state);
  else node.removeAttribute('data-state');
}

function showFormError(node, message) {
  if (!node) return;
  node.textContent = message ? String(message) : '';
  node.hidden = !message;
}

function clearFormError(node) {
  showFormError(node, '');
}

function hint(text) {
  return el('p', { className: 'admin-hint', text });
}

/* -------------------------------------------------------------------------- */
/* Field builder                                                              */
/* -------------------------------------------------------------------------- */

let fieldSeq = 0;

const ASSET_PROVIDER_OPTIONS = [
  { value: '', label: 'None' },
  { value: 'external', label: 'External URL (https://…)' },
  { value: 'static', label: 'Static path (/assets/…)' },
];

function assetProviderSpec(name, label) {
  return {
    name,
    label,
    type: 'select',
    options: ASSET_PROVIDER_OPTIONS,
    hint: 'External = full https:// URL; static = /assets/… path. Leave both provider and ref blank for no asset.',
  };
}

function writeControl(spec, control, value) {
  if (spec.type === 'checkbox') {
    control.checked = spec.flagStrings
      ? value === '1' || value === 1 || value === true
      : Boolean(value);
    return;
  }
  if (spec.type === 'datetime') {
    control.value = toIstLocal(value);
    return;
  }
  if (spec.type === 'date') {
    const local = toIstLocal(value);
    control.value = local ? local.slice(0, 10) : '';
    return;
  }
  if (spec.type === 'select') {
    const str = value === null || value === undefined ? '' : String(value);
    const hasOption = Array.from(control.options).some((opt) => opt.value === str);
    if (hasOption) {
      control.value = str;
    } else if (str !== '') {
      // Keep an unmatched stored value selectable so saving does not silently clear it.
      control.appendChild(el('option', { text: `#${str} (not in list)`, attrs: { value: str } }));
      control.value = str;
    } else {
      const first = control.options.length > 0 ? control.options[0].value : '';
      control.value = first;
    }
    return;
  }
  control.value = value === null || value === undefined ? '' : String(value);
}

function readControl(spec, control) {
  if (spec.type === 'checkbox') {
    if (spec.flagStrings) return control.checked ? '1' : '0';
    return control.checked;
  }
  if (spec.type === 'select') {
    const v = control.value;
    if (v === '') return null;
    if (spec.valueType === 'int') {
      const n = Number(v);
      return Number.isSafeInteger(n) ? n : v;
    }
    return v;
  }
  if (spec.type === 'datetime') {
    return control.value ? fromIstLocal(control.value) : null;
  }
  if (spec.type === 'date') {
    return control.value ? control.value.trim() : null;
  }
  if (spec.type === 'number') {
    const raw = control.value.trim();
    if (raw === '') return null;
    return /^-?\d+$/.test(raw) ? Number(raw) : raw;
  }
  return control.value.trim();
}

function buildField(spec, initial) {
  const id = `admin-field-${++fieldSeq}`;
  const wrap = el('div', { className: spec.full ? 'field admin-grid__full' : 'field' });
  let control;
  let label = null;

  if (spec.type === 'checkbox') {
    label = el('label', { className: 'admin-check', attrs: { for: id } });
    control = el('input', { attrs: { id, type: 'checkbox', name: spec.name } });
    label.append(control, el('span', { text: spec.label }));
    wrap.appendChild(label);
  } else {
    label = el('label', { className: 'field__label', text: spec.label, attrs: { for: id } });
    wrap.appendChild(label);
    if (spec.type === 'textarea') {
      control = el('textarea', { className: 'textarea', attrs: { id, name: spec.name } });
      control.rows = spec.rows || 4;
    } else if (spec.type === 'select') {
      control = el('select', { className: 'select', attrs: { id, name: spec.name } });
      for (const opt of spec.options || []) {
        control.appendChild(el('option', { text: opt.label, attrs: { value: opt.value } }));
      }
    } else {
      const type =
        spec.type === 'datetime'
          ? 'datetime-local'
          : spec.type === 'date'
            ? 'date'
            : spec.type === 'number'
              ? 'number'
              : spec.type === 'url'
                ? 'url'
                : 'text';
      control = el('input', { className: 'input', attrs: { id, name: spec.name, type } });
      if (spec.placeholder) control.placeholder = spec.placeholder;
      if (spec.maxLength) control.maxLength = spec.maxLength;
      if (spec.step !== undefined) control.step = spec.step;
      if (spec.min !== undefined) control.min = spec.min;
    }
    wrap.appendChild(control);
  }

  if (spec.required) control.required = true;
  if (spec.hint) wrap.appendChild(el('p', { className: 'field__hint', text: spec.hint }));

  writeControl(spec, control, initial);

  /**
   * Read the current value. When a date/datetime field still shows the stored
   * value (exact to the input's minute/day precision), send back the original
   * stored string so seconds/offset/time-of-day are not silently rewritten.
   */
  function read() {
    if (typeof initial === 'string' && initial.trim() !== '') {
      if (spec.type === 'datetime' && toIstLocal(initial) === control.value) return initial;
      if (spec.type === 'date' && toIstLocal(initial).slice(0, 10) === control.value) return initial;
    }
    return readControl(spec, control);
  }

  return {
    wrap,
    control,
    get: read,
    set: (value) => writeControl(spec, control, value),
  };
}

function buildFields(grid, specs, initial) {
  const entries = [];
  for (const spec of specs) {
    const field = buildField(spec, initial ? initial[spec.name] : undefined);
    grid.appendChild(field.wrap);
    entries.push({ spec, ...field });
  }
  return entries;
}

/* -------------------------------------------------------------------------- */
/* Field specs                                                                */
/* -------------------------------------------------------------------------- */

const SESSION_FIELD_SPECS = [
  { name: 'kind', label: 'Kind', placeholder: 'talk', maxLength: 32, hint: 'Lowercase letters, digits and hyphens (e.g. talk, contest, screening).' },
  { name: 'title', label: 'Title', required: true, maxLength: 300 },
  { name: 'speaker_name', label: 'Speaker name', maxLength: 200 },
  { name: 'starts_at', label: 'Starts at (IST)', type: 'datetime' },
  { name: 'venue', label: 'Venue', maxLength: 300 },
  { name: 'abstract_md', label: 'Abstract (Markdown)', type: 'textarea', full: true, rows: 4 },
  { name: 'youtube_id', label: 'YouTube video ID or URL', maxLength: 300 },
  assetProviderSpec('slides_provider', 'Slides provider'),
  { name: 'slides_ref', label: 'Slides URL / path', placeholder: 'https://… or /assets/…', maxLength: 2048 },
  { name: 'sort_order', label: 'Sort order', type: 'number', step: '1' },
];

function seriesOptions(list) {
  const options = [{ value: '', label: 'None' }];
  for (const s of Array.isArray(list) ? list : []) {
    if (!s || typeof s !== 'object' || s.id === undefined || s.id === null) continue;
    const name = typeof s.name === 'string' && s.name.trim() ? s.name.trim() : String(s.id);
    const slug = typeof s.slug === 'string' && s.slug.trim() ? ` (${s.slug.trim()})` : '';
    options.push({ value: String(s.id), label: `${name}${slug}` });
  }
  return options;
}

function eventOptions(list) {
  const options = [{ value: '', label: 'None' }];
  for (const ev of Array.isArray(list) ? list : []) {
    if (!ev || typeof ev !== 'object' || ev.id === undefined || ev.id === null) continue;
    const title = typeof ev.title === 'string' && ev.title.trim() ? ev.title.trim() : String(ev.id);
    const slug = typeof ev.slug === 'string' && ev.slug.trim() ? ` (${ev.slug.trim()})` : '';
    options.push({ value: String(ev.id), label: `${title}${slug}` });
  }
  return options;
}

const COLLECTION_OPTIONS = [
  { value: 'mathzine', label: 'mathzine' },
  { value: 'axiomathica', label: 'axiomathica' },
];

const KIND_OPTIONS = [
  { value: 'issue', label: 'issue' },
  { value: 'question', label: 'question' },
  { value: 'solutions', label: 'solutions' },
  { value: 'sample', label: 'sample' },
];

const RESOURCE_SPECS = {
  events: {
    endpoint: 'admin/events',
    singular: 'event',
    plural: 'events',
    newTitle: 'New event',
    itemTitle: 'event',
    fields: (state) => [
      { name: 'slug', label: 'Slug', required: true, maxLength: 96, placeholder: 'pi-week-2026', hint: 'Lowercase letters, digits and single hyphens (max 96).' },
      { name: 'title', label: 'Title', required: true, maxLength: 300 },
      { name: 'edition_year', label: 'Edition year', type: 'number', required: true, step: '1', min: '1900', placeholder: '2026' },
      { name: 'series_id', label: 'Series', type: 'select', options: seriesOptions(state.series), valueType: 'int' },
      { name: 'starts_at', label: 'Starts at (IST)', type: 'datetime' },
      { name: 'ends_at', label: 'Ends at (IST)', type: 'datetime' },
      { name: 'venue', label: 'Venue', maxLength: 300 },
      { name: 'summary_md', label: 'Summary (Markdown)', type: 'textarea', full: true, rows: 6 },
      { name: 'registration_url', label: 'Registration URL', type: 'url', full: true, placeholder: 'https://…' },
      assetProviderSpec('poster_provider', 'Poster provider'),
      { name: 'poster_ref', label: 'Poster URL / path', placeholder: 'https://… or /assets/…', maxLength: 2048 },
      { name: 'featured', label: 'Featured on home', type: 'checkbox' },
      { name: 'is_draft', label: 'Draft (hidden from public pages and search)', type: 'checkbox' },
    ],
    extra: (grid, item) => {
      const editor = createSessionsEditor(grid, item && Array.isArray(item.sessions) ? item.sessions : []);
      return () => ({ sessions: editor.getSessions() });
    },
    title: (item) => (typeof item.title === 'string' && item.title.trim() ? item.title.trim() : '(untitled event)'),
    meta: (item) => {
      const parts = [];
      if (item.slug) parts.push(String(item.slug));
      if (item.series_name) parts.push(String(item.series_name));
      if (item.edition_year !== undefined && item.edition_year !== null) parts.push(String(item.edition_year));
      parts.push(formatDateRange(item.starts_at, item.ends_at));
      if (item.featured) parts.push('Featured');
      if (item.is_draft) parts.push('DRAFT');
      const count = Array.isArray(item.sessions) ? item.sessions.length : 0;
      parts.push(`${count} session${count === 1 ? '' : 's'}`);
      return parts;
    },
  },

  talks: {
    endpoint: 'admin/talks',
    singular: 'talk',
    plural: 'talks',
    newTitle: 'New talk',
    itemTitle: 'talk',
    loadData: async (api) => {
      const data = await apiGet('admin/talks');
      let events = [];
      try {
        const evData = await apiGet('admin/events');
        events = evData && Array.isArray(evData.items) ? evData.items : [];
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) throw err;
        events = [];
      }
      return {
        items: data && Array.isArray(data.items) ? data.items : [],
        series: data && Array.isArray(data.series) ? data.series : [],
        events,
      };
    },
    fields: (state) => [
      { name: 'slug', label: 'Slug', required: true, maxLength: 96, placeholder: 'basel-problem', hint: 'Lowercase letters, digits and single hyphens (max 96).' },
      { name: 'title', label: 'Title', required: true, maxLength: 300 },
      { name: 'speaker_name', label: 'Speaker name', required: true, maxLength: 200 },
      { name: 'speaker_affiliation', label: 'Speaker affiliation', maxLength: 200 },
      { name: 'series_id', label: 'Series', type: 'select', options: seriesOptions(state.series), valueType: 'int' },
      { name: 'event_id', label: 'Linked event', type: 'select', options: eventOptions(state.events), valueType: 'int' },
      { name: 'delivered_on', label: 'Delivered on', type: 'date' },
      { name: 'venue', label: 'Venue', maxLength: 300 },
      { name: 'abstract_md', label: 'Abstract (Markdown)', type: 'textarea', full: true, rows: 6 },
      { name: 'youtube_id', label: 'YouTube video ID or URL', maxLength: 300 },
      assetProviderSpec('slides_provider', 'Slides provider'),
      { name: 'slides_ref', label: 'Slides URL / path', placeholder: 'https://… or /assets/…', maxLength: 2048 },
      { name: 'is_draft', label: 'Draft (hidden from public pages and search)', type: 'checkbox' },
    ],
    title: (item) => (typeof item.title === 'string' && item.title.trim() ? item.title.trim() : '(untitled talk)'),
    meta: (item) => {
      const parts = [];
      if (item.slug) parts.push(String(item.slug));
      if (item.series_name) parts.push(String(item.series_name));
      if (item.speaker_name) parts.push(String(item.speaker_name));
      if (item.delivered_on) parts.push(formatDate(item.delivered_on));
      if (item.is_draft) parts.push('DRAFT');
      return parts;
    },
  },

  publications: {
    endpoint: 'admin/publications',
    singular: 'publication',
    plural: 'publications',
    newTitle: 'New publication',
    itemTitle: 'publication',
    fields: () => [
      { name: 'collection', label: 'Collection', type: 'select', required: true, options: COLLECTION_OPTIONS },
      { name: 'kind', label: 'Kind', type: 'select', required: true, options: KIND_OPTIONS },
      { name: 'year', label: 'Year', type: 'number', required: true, step: '1', min: '1900', placeholder: '2026' },
      { name: 'title', label: 'Title', required: true, maxLength: 300 },
      assetProviderSpec('file_provider', 'File provider'),
      { name: 'file_ref', label: 'File URL / path', placeholder: 'https://… or /assets/…', maxLength: 2048, hint: 'Provider and file ref are both required.' },
      { name: 'sort_order', label: 'Sort order', type: 'number', step: '1' },
    ],
    title: (item) => (typeof item.title === 'string' && item.title.trim() ? item.title.trim() : '(untitled publication)'),
    meta: (item) => {
      const parts = [];
      if (item.collection) parts.push(String(item.collection));
      if (item.year !== undefined && item.year !== null) parts.push(String(item.year));
      parts.push(PUBLICATION_KIND_LABELS[item.kind] || (item.kind ? String(item.kind) : ''));
      if (item.file_ref) parts.push(clampText(item.file_ref, 80));
      return parts;
    },
  },

  team: {
    endpoint: 'admin/team',
    singular: 'team member',
    plural: 'team members',
    newTitle: 'New team member',
    itemTitle: 'member',
    defaults: { category: 'core', is_current_year: false },
    fields: () => [
      { name: 'academic_year', label: 'Academic year', required: true, maxLength: 7, placeholder: '2025-26', hint: 'Consecutive year like 2024-25.' },
      { name: 'category', label: 'Category', maxLength: 32, placeholder: 'core', hint: 'Lowercase letters, digits and hyphens (e.g. core, team).' },
      { name: 'name', label: 'Name', required: true, maxLength: 200 },
      { name: 'role', label: 'Role', required: true, maxLength: 200 },
      { name: 'blurb', label: 'Blurb', type: 'textarea', full: true, rows: 3 },
      assetProviderSpec('photo_provider', 'Photo provider'),
      { name: 'photo_ref', label: 'Photo URL / path', placeholder: 'https://… or /assets/…', maxLength: 2048 },
      { name: 'sort_order', label: 'Sort order', type: 'number', step: '1' },
      { name: 'is_current_year', label: 'Current academic year roster', type: 'checkbox' },
    ],
    title: (item) => (typeof item.name === 'string' && item.name.trim() ? item.name.trim() : '(unnamed member)'),
    meta: (item) => {
      const parts = [];
      if (item.academic_year) parts.push(String(item.academic_year));
      parts.push(item.is_current_year ? 'Current year' : '');
      if (item.category) parts.push(String(item.category));
      if (item.role) parts.push(String(item.role));
      if (item.sort_order !== undefined && item.sort_order !== null) parts.push(`#${item.sort_order}`);
      return parts;
    },
  },

  announcements: {
    endpoint: 'admin/announcements',
    singular: 'announcement',
    plural: 'announcements',
    newTitle: 'New announcement',
    itemTitle: 'announcement',
    fields: () => [
      { name: 'title', label: 'Title', required: true, maxLength: 300 },
      { name: 'body_md', label: 'Body (Markdown)', type: 'textarea', full: true, rows: 5 },
      { name: 'cta_label', label: 'Button label', maxLength: 120 },
      { name: 'cta_url', label: 'Button URL', type: 'url', placeholder: 'https://…' },
      { name: 'published_at', label: 'Published at (IST)', type: 'datetime', hint: 'Leave blank to publish immediately on create.' },
      { name: 'expires_at', label: 'Expires at (IST)', type: 'datetime', hint: 'Leave blank for no expiry.' },
      { name: 'pinned', label: 'Pinned (show first)', type: 'checkbox' },
    ],
    title: (item) => (typeof item.title === 'string' && item.title.trim() ? item.title.trim() : '(untitled announcement)'),
    meta: (item) => {
      const parts = [];
      if (item.pinned) parts.push('Pinned');
      if (item.published_at) parts.push(`Published ${formatDateTime(item.published_at)}`);
      if (item.expires_at) parts.push(`Expires ${formatDateTime(item.expires_at)}`);
      if (item.cta_label) parts.push(`Button: ${String(item.cta_label)}`);
      return parts;
    },
  },
};

/* -------------------------------------------------------------------------- */
/* Sessions editor (events)                                                   */
/* -------------------------------------------------------------------------- */

function createSessionsEditor(grid, initialSessions) {
  const root = el('div', { className: 'admin-grid__full' });
  const head = el('div', { className: 'admin-panel__head' });
  head.appendChild(el('h4', { className: 'admin-form__title', text: 'Sessions' }));
  const addBtn = el('button', {
    className: 'btn btn--secondary btn--sm',
    text: 'Add session',
    attrs: { type: 'button' },
  });
  head.appendChild(addBtn);
  const list = el('div', { className: 'admin-form__fields' });
  root.append(head, list);
  grid.appendChild(root);

  const rows = [];

  function renumber() {
    rows.forEach((row, i) => {
      const titleEl = row.card.querySelector('.admin-form__title');
      if (titleEl) titleEl.textContent = `Session ${i + 1}`;
    });
  }

  function addRow(data) {
    const card = el('div', { className: 'admin-form' });
    const rowHead = el('div', { className: 'admin-panel__head' });
    rowHead.appendChild(el('h5', { className: 'admin-form__title', text: 'Session' }));
    const removeBtn = el('button', {
      className: 'btn btn--ghost btn--sm',
      text: 'Remove',
      attrs: { type: 'button' },
    });
    rowHead.appendChild(removeBtn);
    const rowGrid = el('div', { className: 'admin-grid' });
    const initial = data && typeof data === 'object' ? data : { kind: 'talk' };
    const entries = buildFields(rowGrid, SESSION_FIELD_SPECS, initial);
    card.append(rowHead, rowGrid);

    const row = { card, entries };
    removeBtn.addEventListener('click', () => {
      const index = rows.indexOf(row);
      if (index >= 0) rows.splice(index, 1);
      if (card.isConnected) card.remove();
      renumber();
    });
    rows.push(row);
    list.appendChild(card);
    renumber();
  }

  addBtn.addEventListener('click', () => addRow(null));
  for (const s of Array.isArray(initialSessions) ? initialSessions : []) addRow(s);

  return {
    getSessions() {
      return rows.map((row) => {
        const out = {};
        for (const entry of row.entries) out[entry.spec.name] = entry.get();
        return out;
      });
    },
  };
}

/* -------------------------------------------------------------------------- */
/* Init                                                                       */
/* -------------------------------------------------------------------------- */

function init() {
  if (typeof document === 'undefined') return;

  const loginView = document.getElementById('login-view');
  const workspaceView = document.getElementById('workspace-view');
  if (!loginView || !workspaceView) return;

  const loginForm = document.getElementById('login-form');
  const passwordInput = document.getElementById('login-password');
  const loginSubmit = document.getElementById('login-submit');
  const loginError = document.getElementById('login-error');
  const logoutBtn = document.getElementById('logout-btn');
  const tabsEl = document.getElementById('admin-tabs');

  const panelNames = ['events', 'talks', 'publications', 'team', 'announcements', 'settings'];
  let currentTab = 'events';

  function clearLoginError() {
    if (loginError) {
      loginError.textContent = '';
      loginError.hidden = true;
    }
    if (passwordInput) passwordInput.removeAttribute('aria-invalid');
  }

  function showLoginError(message) {
    if (loginError) {
      loginError.textContent = message;
      loginError.hidden = false;
    }
    if (passwordInput) passwordInput.setAttribute('aria-invalid', 'true');
  }

  /* ---- Tabs ------------------------------------------------------------- */

  function tabButtons() {
    if (!tabsEl) return [];
    return Array.from(tabsEl.querySelectorAll('button.tab[data-tab]'));
  }

  function tabPanel(name) {
    return document.querySelector(`[data-panel="${name}"]`);
  }

  function syncTabs(name) {
    const buttons = tabButtons();
    for (const button of buttons) {
      const isActive = button.getAttribute('data-tab') === name;
      button.setAttribute('aria-selected', isActive ? 'true' : 'false');
      button.setAttribute('tabindex', isActive ? '0' : '-1');
    }
    for (const panelName of panelNames) {
      const panel = tabPanel(panelName);
      if (panel) setHidden(panel, panelName !== name);
    }
  }

  function revealTabData(name) {
    if (name === 'settings') {
      if (!settingsCtrl.loaded) settingsCtrl.load();
      return;
    }
    const ctrl = resourceCtls[name];
    if (!ctrl) return;
    if (!ctrl.loaded) ctrl.loadList();
    else ctrl.loadList({ quiet: true });
  }

  function activateTab(name, { focus = false } = {}) {
    if (!panelNames.includes(name)) return;
    currentTab = name;
    syncTabs(name);
    if (focus) {
      const button = tabButtons().find((b) => b.getAttribute('data-tab') === name);
      if (button) button.focus();
    }
    revealTabData(name);
  }

  if (tabsEl) {
    const buttons = tabButtons();
    buttons.forEach((button, index) => {
      button.addEventListener('click', () => {
        const name = button.getAttribute('data-tab') || '';
        if (name) activateTab(name);
      });
      button.addEventListener('keydown', (event) => {
        const keys = ['ArrowRight', 'ArrowLeft', 'Home', 'End'];
        if (!keys.includes(event.key)) return;
        event.preventDefault();
        let nextIndex = index;
        if (event.key === 'ArrowRight') nextIndex = (index + 1) % buttons.length;
        else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + buttons.length) % buttons.length;
        else if (event.key === 'Home') nextIndex = 0;
        else if (event.key === 'End') nextIndex = buttons.length - 1;
        const next = buttons[nextIndex];
        const name = next ? next.getAttribute('data-tab') : '';
        if (name) activateTab(name, { focus: true });
      });
    });
  }

  /* ---- Auth / view switching -------------------------------------------- */

  function resetWorkspace() {
    for (const ctrl of Object.values(resourceCtls)) ctrl.reset();
    settingsCtrl.reset();
    const searchStatus = document.getElementById('search-index-status');
    setStatus(searchStatus, '', '');
    const searchBtn = document.getElementById('search-index-btn');
    if (searchBtn) searchBtn.disabled = false;
    currentTab = 'events';
    syncTabs('events');
  }

  function showLogin(message) {
    resetWorkspace();
    setHidden(workspaceView, true);
    setHidden(loginView, false);
    if (passwordInput) passwordInput.value = '';
    clearLoginError();
    if (message) showLoginError(message);
    if (loginSubmit) {
      loginSubmit.disabled = false;
      loginSubmit.textContent = 'Sign in';
    }
    if (passwordInput) {
      try {
        passwordInput.focus();
      } catch {
        /* ignore */
      }
    }
  }

  function showWorkspace() {
    clearLoginError();
    setHidden(loginView, true);
    setHidden(workspaceView, false);
    syncTabs(currentTab);
    revealTabData(currentTab);
  }

  function handleAuthError(error) {
    if (error instanceof ApiError && error.status === 401) {
      showLogin('Your session has expired. Please sign in again.');
      return true;
    }
    return false;
  }

  /* ---- Resource controllers --------------------------------------------- */

  function createResource(name, spec) {
    const panel = tabPanel(name);
    const newBtn = document.getElementById(`${name}-new`);
    const statusEl = document.getElementById(`${name}-status`);
    const listEl = document.getElementById(`${name}-list`);
    const form = panel ? panel.querySelector(`form[data-admin-form="${name}"]`) : null;
    const fieldsEl = form ? form.querySelector('[data-form-fields]') : null;
    const formTitleEl = form ? form.querySelector('[data-form-title]') : null;
    const formErrorEl = form ? form.querySelector('[data-form-error]') : null;
    const submitBtn = form ? form.querySelector('[data-form-submit]') : null;
    const cancelBtn = form ? form.querySelector('[data-form-cancel]') : null;
    const defaultSubmitText = submitBtn ? submitBtn.textContent : 'Save';
    const defaultFormTitle = formTitleEl ? formTitleEl.textContent : spec.newTitle;

    const state = {
      items: [],
      series: [],
      events: [],
      loaded: false,
      loading: false,
      inflight: null,
      busy: false,
      generation: 0,
      editingId: null,
      entries: [],
      extraValues: null,
    };

    function closeForm() {
      state.editingId = null;
      state.entries = [];
      state.extraValues = null;
      if (fieldsEl) clear(fieldsEl);
      clearFormError(formErrorEl);
      if (form) setHidden(form, true);
      if (submitBtn) submitBtn.disabled = false;
      if (cancelBtn) cancelBtn.disabled = false;
    }

    function openForm(item) {
      if (!form || !fieldsEl) return;
      clearFormError(formErrorEl);
      clear(fieldsEl);
      state.editingId = item && item.id !== undefined && item.id !== null ? item.id : null;

      const initial = item || spec.defaults || {};
      const grid = el('div', { className: 'admin-grid' });
      state.entries = buildFields(grid, spec.fields(state), initial);
      state.extraValues = spec.extra ? spec.extra(grid, item) : null;
      fieldsEl.appendChild(grid);

      if (formTitleEl) formTitleEl.textContent = state.editingId !== null ? `Edit ${spec.itemTitle}` : defaultFormTitle;
      if (submitBtn) submitBtn.textContent = defaultSubmitText;
      setHidden(form, false);
      try {
        form.scrollIntoView({ block: 'nearest' });
      } catch {
        /* ignore */
      }
      const first = grid.querySelector('input, select, textarea');
      if (first) {
        try {
          first.focus({ preventScroll: true });
        } catch {
          /* ignore */
        }
      }
    }

    function readValues() {
      const values = {};
      for (const entry of state.entries) values[entry.spec.name] = entry.get();
      if (state.extraValues) Object.assign(values, state.extraValues());
      return values;
    }

    function renderRow(item) {
      const row = el('div', { className: 'admin-row' });
      const main = el('div', { className: 'admin-row__main' });
      main.appendChild(el('p', { className: 'admin-row__title', text: spec.title(item) }));
      const metaText = (spec.meta(item) || [])
        .filter((part) => typeof part === 'string' && part.trim() !== '')
        .join(' · ');
      if (metaText) main.appendChild(el('p', { className: 'admin-row__meta', text: metaText }));

      const actions = el('div', { className: 'admin-row__actions' });
      const editBtn = el('button', {
        className: 'btn btn--secondary btn--sm',
        text: 'Edit',
        attrs: { type: 'button' },
      });
      editBtn.addEventListener('click', () => openForm(item));
      const deleteBtn = el('button', {
        className: 'btn btn--ghost btn--sm',
        text: 'Delete',
        attrs: { type: 'button' },
      });
      deleteBtn.addEventListener('click', () => removeItem(item, deleteBtn));
      actions.append(editBtn, deleteBtn);

      row.append(main, actions);
      return row;
    }

    function renderList() {
      if (!listEl) return;
      clear(listEl);
      if (state.items.length === 0) {
        listEl.appendChild(hint(`No ${spec.plural} yet.`));
        return;
      }
      for (const item of state.items) {
        if (!item || typeof item !== 'object') continue;
        listEl.appendChild(renderRow(item));
      }
    }

    async function loadList({ quiet = false } = {}) {
      if (state.loading) return state.inflight ? state.inflight : false;
      state.loading = true;
      const generation = state.generation;
      if (!quiet) setStatus(statusEl, 'Loading…', '');
      const run = (async () => {
        try {
          const data = spec.loadData ? await spec.loadData() : await apiGet(spec.endpoint);
          if (generation !== state.generation) return false;
          state.items = data && Array.isArray(data.items) ? data.items : [];
          state.series = data && Array.isArray(data.series) ? data.series : [];
          state.events = data && Array.isArray(data.events) ? data.events : [];
          state.loaded = true;
          renderList();
          if (!quiet) setStatus(statusEl, '', '');
          return true;
        } catch (error) {
          if (generation !== state.generation) return false;
          if (handleAuthError(error)) return false;
          const message = errorText(error);
          state.loaded = false;
          if (listEl) {
            clear(listEl);
            listEl.appendChild(hint(`Could not load ${spec.plural}.`));
          }
          setStatus(statusEl, `Could not load ${spec.plural}: ${message}`, 'error');
          return false;
        } finally {
          if (generation === state.generation) {
            state.loading = false;
            state.inflight = null;
          }
        }
      })();
      state.inflight = run;
      return run;
    }

    async function removeItem(item, button) {
      if (state.busy) return;
      const label = spec.title(item);
      let confirmed = false;
      try {
        confirmed = window.confirm(`Delete “${label}”? This cannot be undone.`);
      } catch {
        confirmed = false;
      }
      if (!confirmed) return;
      state.busy = true;
      const generation = state.generation;
      if (button) button.disabled = true;
      try {
        await apiDelete(`${spec.endpoint}/${encodeURIComponent(String(item.id))}`);
        if (generation !== state.generation) return;
        if (state.editingId === item.id) closeForm();
        const ok = await loadList({ quiet: true });
        if (ok) setStatus(statusEl, `Deleted ${spec.singular} “${label}”.`, 'ok');
      } catch (error) {
        if (generation !== state.generation) return;
        if (handleAuthError(error)) return;
        setStatus(statusEl, `Delete failed: ${errorText(error)}`, 'error');
      } finally {
        if (generation === state.generation) state.busy = false;
        if (button && button.isConnected) button.disabled = false;
      }
    }

    if (newBtn) {
      newBtn.addEventListener('click', async () => {
        if (!state.loaded) await loadList();
        openForm(null);
      });
    }

    if (cancelBtn) {
      cancelBtn.addEventListener('click', () => closeForm());
    }

    if (form) {
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (state.busy) return;
        clearFormError(formErrorEl);
        const wasEditing = state.editingId !== null;
        const editingId = state.editingId;
        let payload;
        try {
          payload = readValues();
        } catch (error) {
          showFormError(formErrorEl, errorText(error));
          return;
        }
        state.busy = true;
        const generation = state.generation;
        if (submitBtn) submitBtn.disabled = true;
        if (cancelBtn) cancelBtn.disabled = true;
        setStatus(statusEl, wasEditing ? 'Saving…' : 'Creating…', '');
        try {
          let result;
          if (wasEditing) {
            result = await apiPut(`${spec.endpoint}/${encodeURIComponent(String(editingId))}`, payload);
          } else {
            result = await apiPost(spec.endpoint, payload);
          }
          if (generation !== state.generation) return;
          closeForm();
          const ok = await loadList({ quiet: true });
          if (ok) {
            let message = `${wasEditing ? 'Updated' : 'Created'} ${spec.singular} “${payload.title || payload.name || payload.slug || ''}”.`;
            if (result && result.search_index_refreshed === false) {
              message += ' Search index will refresh on the next rebuild.';
            }
            setStatus(statusEl, message, 'ok');
          }
        } catch (error) {
          if (generation !== state.generation) return;
          setStatus(statusEl, '', '');
          if (handleAuthError(error)) return;
          showFormError(formErrorEl, errorText(error));
        } finally {
          if (generation === state.generation) state.busy = false;
          if (submitBtn && submitBtn.isConnected) submitBtn.disabled = false;
          if (cancelBtn && cancelBtn.isConnected) cancelBtn.disabled = false;
        }
      });
    }

    return {
      get loaded() {
        return state.loaded;
      },
      loadList,
      closeForm,
      reset() {
        state.generation += 1;
        state.loading = false;
        state.inflight = null;
        state.busy = false;
        closeForm();
        state.loaded = false;
        state.items = [];
        state.series = [];
        state.events = [];
        if (listEl) clear(listEl);
        setStatus(statusEl, '', '');
      },
    };
  }

  const resourceCtls = {};
  for (const [name, spec] of Object.entries(RESOURCE_SPECS)) {
    resourceCtls[name] = createResource(name, spec);
  }

  /* ---- Settings --------------------------------------------------------- */

  const SETTINGS_LABELS = {
    site_name: 'Site name',
    contact_email: 'Contact email',
    alumni_contact_email: 'Alumni contact email',
    current_academic_year: 'Current academic year',
    instagram_handle: 'Instagram handle',
    alumni_page_url: 'Alumni page URL',
    social_instagram: 'Instagram URL',
    social_youtube: 'YouTube URL',
    social_discord: 'Discord URL',
    axiomathica_registration_url: 'Axiomathica registration URL',
    axiomathica_registration_open: 'Axiomathica registration open',
    axiomathica_year: 'Axiomathica year',
    axiomathica_exam_date: 'Axiomathica exam date',
    axiomathica_exam_venue: 'Axiomathica exam venue',
    axiomathica_fee: 'Axiomathica fee',
    axiomathica_registration_label: 'Axiomathica registration button label',
  };

  const SETTINGS_HINTS = {
    current_academic_year: 'Consecutive academic year, e.g. 2024-25. Drives the default roster on /about/.',
    axiomathica_registration_open: 'Checked stores 1 (registration CTA shown); unchecked stores 0.',
    axiomathica_registration_url: 'Full https:// form URL.',
    axiomathica_exam_date: 'Date string such as 2026-03-01.',
    social_instagram: 'Full https:// URL.',
    social_youtube: 'Full https:// URL.',
    social_discord: 'Full https:// URL.',
    alumni_page_url: 'Full https:// URL.',
    contact_email: 'Email address shown on the contact routes.',
    alumni_contact_email: 'Email address shown on the alumni page.',
  };

  const SETTINGS_ORDER = [
    'site_name',
    'contact_email',
    'alumni_contact_email',
    'current_academic_year',
    'instagram_handle',
    'alumni_page_url',
    'social_instagram',
    'social_youtube',
    'social_discord',
    'axiomathica_registration_open',
    'axiomathica_year',
    'axiomathica_registration_url',
    'axiomathica_registration_label',
    'axiomathica_exam_date',
    'axiomathica_exam_venue',
    'axiomathica_fee',
  ];

  const settingsForm = document.getElementById('settings-form');
  const settingsFields = document.getElementById('settings-fields');
  const settingsError = document.getElementById('settings-error');
  const settingsSubmit = document.getElementById('settings-submit');
  const settingsStatus = document.getElementById('settings-status');

  const settingsCtrl = {
    loaded: false,
    loading: false,
    busy: false,
    generation: 0,
    entries: [],
    load() {
      if (this.loading) return;
      this.loading = true;
      const generation = this.generation;
      setStatus(settingsStatus, 'Loading…', '');
      clearFormError(settingsError);
      apiGet('admin/settings')
        .then((data) => {
          if (generation !== this.generation) return;
          const settings = {};
          if (data && data.settings && typeof data.settings === 'object' && !Array.isArray(data.settings)) {
            for (const [key, value] of Object.entries(data.settings)) settings[key] = value;
          } else if (data && Array.isArray(data.items)) {
            for (const row of data.items) {
              if (row && typeof row.key === 'string') settings[row.key] = row.value;
            }
          }
          this.loaded = true;
          this.render(settings);
          setStatus(settingsStatus, '', '');
        })
        .catch((error) => {
          if (generation !== this.generation) return;
          if (handleAuthError(error)) return;
          setStatus(settingsStatus, `Could not load settings: ${errorText(error)}`, 'error');
        })
        .finally(() => {
          if (generation === this.generation) this.loading = false;
        });
    },
    render(settings) {
      if (!settingsFields) return;
      clear(settingsFields);
      this.entries = [];
      const allKeys = Object.keys(settings);
      const ordered = SETTINGS_ORDER.filter((key) => allKeys.includes(key));
      const rest = allKeys.filter((key) => !SETTINGS_ORDER.includes(key)).sort();
      const keys = ordered.concat(rest);

      if (keys.length === 0) {
        settingsFields.appendChild(hint('No settings found in site_settings.'));
        if (settingsSubmit) settingsSubmit.disabled = true;
        return;
      }
      if (settingsSubmit) settingsSubmit.disabled = false;

      const grid = el('div', { className: 'admin-grid' });
      for (const key of keys) {
        const raw = settings[key];
        const value = raw === null || raw === undefined ? '' : String(raw);
        const spec = {
          name: key,
          label: SETTINGS_LABELS[key] || key,
          type: 'text',
          full: true,
          maxLength: 2000,
          hint: SETTINGS_HINTS[key] || (SETTINGS_LABELS[key] ? '' : `site_settings key: ${key}`),
        };
        if (key === 'axiomathica_registration_open') {
          spec.type = 'checkbox';
          spec.flagStrings = true;
        } else if (
          key.endsWith('_url') ||
          key === 'social_instagram' ||
          key === 'social_youtube' ||
          key === 'social_discord'
        ) {
          spec.type = 'url';
          spec.placeholder = 'https://…';
        } else if (key.endsWith('_email')) {
          spec.type = 'text';
          spec.placeholder = 'name@example.org';
        }
        const field = buildField(spec, value);
        grid.appendChild(field.wrap);
        this.entries.push({ key, get: field.get, set: field.set, control: field.control });
      }
      settingsFields.appendChild(grid);
    },
    reset() {
      this.generation += 1;
      this.loading = false;
      this.busy = false;
      this.loaded = false;
      this.entries = [];
      if (settingsFields) clear(settingsFields);
      clearFormError(settingsError);
      setStatus(settingsStatus, '', '');
      if (settingsSubmit) settingsSubmit.disabled = false;
    },
  };

  if (settingsForm) {
    settingsForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (settingsCtrl.busy) return;
      clearFormError(settingsError);
      const payload = {};
      for (const entry of settingsCtrl.entries) payload[entry.key] = entry.get();
      if (Object.keys(payload).length === 0) {
        showFormError(settingsError, 'No settings to save.');
        return;
      }
      settingsCtrl.busy = true;
      const generation = settingsCtrl.generation;
      if (settingsSubmit) settingsSubmit.disabled = true;
      setStatus(settingsStatus, 'Saving…', '');
      try {
        const res = await apiPut('admin/settings', payload);
        if (generation !== settingsCtrl.generation) return;
        if (res && res.settings && typeof res.settings === 'object' && !Array.isArray(res.settings)) {
          for (const entry of settingsCtrl.entries) {
            if (Object.prototype.hasOwnProperty.call(res.settings, entry.key)) {
              entry.set(res.settings[entry.key]);
            }
          }
        }
        const updated = res && Number.isFinite(Number(res.updated)) ? Number(res.updated) : Object.keys(payload).length;
        setStatus(settingsStatus, `Saved ${updated} setting${updated === 1 ? '' : 's'}.`, 'ok');
      } catch (error) {
        if (generation !== settingsCtrl.generation) return;
        setStatus(settingsStatus, '', '');
        if (handleAuthError(error)) return;
        showFormError(settingsError, errorText(error));
      } finally {
        if (generation === settingsCtrl.generation) {
          settingsCtrl.busy = false;
          if (settingsSubmit) settingsSubmit.disabled = settingsCtrl.entries.length === 0;
        }
      }
    });
  }

  /* ---- Search index rebuild --------------------------------------------- */

  const searchIndexBtn = document.getElementById('search-index-btn');
  const searchIndexStatus = document.getElementById('search-index-status');
  if (searchIndexBtn) {
    searchIndexBtn.addEventListener('click', async () => {
      if (searchIndexBtn.disabled) return;
      searchIndexBtn.disabled = true;
      setStatus(searchIndexStatus, 'Rebuilding search index…', '');
      try {
        const res = await apiPost('admin/search-index');
        const count = res && res.count !== undefined && Number.isFinite(Number(res.count)) ? Number(res.count) : null;
        const message = count === null ? 'Search index rebuilt.' : `Search index rebuilt: ${count} row${count === 1 ? '' : 's'} indexed.`;
        setStatus(searchIndexStatus, message, 'ok');
      } catch (error) {
        if (handleAuthError(error)) return;
        setStatus(searchIndexStatus, `Rebuild failed: ${errorText(error)}`, 'error');
      } finally {
        if (searchIndexBtn.isConnected) searchIndexBtn.disabled = false;
      }
    });
  }

  /* ---- Login / logout --------------------------------------------------- */

  if (passwordInput) {
    passwordInput.addEventListener('input', () => clearLoginError());
  }

  if (loginForm) {
    loginForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      clearLoginError();
      const password = passwordInput ? passwordInput.value : '';
      if (!password) {
        showLoginError('Enter the admin password.');
        if (passwordInput) passwordInput.focus();
        return;
      }
      if (loginSubmit) {
        loginSubmit.disabled = true;
        loginSubmit.textContent = 'Signing in…';
      }
      try {
        await apiPost('admin/login', { password });
        if (loginSubmit) loginSubmit.textContent = 'Sign in';
        if (passwordInput) passwordInput.value = '';
        showWorkspace();
      } catch (error) {
        let message = errorText(error);
        if (error instanceof ApiError && error.status === 429) {
          const retry = error.payload && Number(error.payload.retry_after);
          if (Number.isFinite(retry) && retry > 0) {
            const minutes = Math.max(1, Math.ceil(retry / 60));
            message = `Too many failed login attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`;
          }
        } else if (error instanceof ApiError && error.status === 413) {
          message =
            (error.payload && (error.payload.error || error.payload.message)) ||
            'Request is too large. Please shorten the input and try again.';
        } else if (error instanceof ApiError && error.status === 503) {
          message = 'Admin login is unavailable right now.';
        }
        showLoginError(message);
        if (loginSubmit) {
          loginSubmit.disabled = false;
          loginSubmit.textContent = 'Sign in';
        }
        if (passwordInput) {
          try {
            passwordInput.focus();
            passwordInput.select();
          } catch {
            /* ignore */
          }
        }
      }
    });
  }

  if (logoutBtn) {
    logoutBtn.addEventListener('click', async () => {
      logoutBtn.disabled = true;
      try {
        await apiPost('admin/logout');
      } catch {
        /* always return to the login view */
      } finally {
        logoutBtn.disabled = false;
      }
      showLogin();
    });
  }

  /* ---- Initial session check -------------------------------------------- */

  syncTabs('events');

  (async () => {
    try {
      const me = await apiGet('admin/me');
      if (me && me.authenticated === true) {
        showWorkspace();
      } else {
        showLogin();
      }
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        showLogin();
      } else {
        showLogin('Could not check your session. Check your connection and sign in again.');
      }
    }
  })();
}

init();
