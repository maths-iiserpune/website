/**
 * talk-detail.js — M3 Talk detail page (/talks/:slug).
 *
 * Loads GET /api/talks/:slug and renders the header, metadata, abstract
 * (escape-first Markdown + KaTeX), click-to-load YouTube facade, validated
 * slides link and the series link. All API text is untrusted.
 */

import { getTalk, ApiError } from '../api.js';
import { initShell } from '../nav.js';
import { initStackSheets } from '../stack.js?v=2';
import { renderRichText } from '../math.js';
import {
  clear,
  createVideoFacade,
  errorMessageFor,
  externalLink,
  formatDateIfValid,
  getDetailSlug,
  isSafeSlug,
  setHidden,
  typesetWhenReady,
} from './shared.js';
import { clean } from './ui.js';

function appendMeta(dl, label, value) {
  if (!dl) return;
  const text = clean(value);
  if (!text) return;
  const item = document.createElement('div');
  item.className = 'detail-meta__item';
  const dt = document.createElement('dt');
  dt.textContent = label;
  const dd = document.createElement('dd');
  dd.textContent = text;
  item.append(dt, dd);
  dl.appendChild(item);
}

function init() {
  if (typeof document === 'undefined') return;

  initShell({ activePage: 'talks', chapterLabel: 'Talks' });

  const loadingEl = document.querySelector('[data-talk-loading]');
  const errorEl = document.querySelector('[data-talk-error]');
  const errorMessageEl = document.querySelector('[data-talk-error-message]');
  const contentEl = document.querySelector('[data-talk-content]');
  const seriesEl = document.querySelector('[data-talk-series]');
  const titleEl = document.querySelector('[data-talk-title]');
  const speakerEl = document.querySelector('[data-talk-speaker]');
  const affiliationEl = document.querySelector('[data-talk-affiliation]');
  const metaEl = document.querySelector('[data-talk-meta]');
  const abstractEl = document.querySelector('[data-talk-abstract]');
  const videoSection = document.querySelector('[data-talk-video-section]');
  const videoEl = document.querySelector('[data-talk-video]');
  const slidesSection = document.querySelector('[data-talk-slides-section]');
  const slidesEl = document.querySelector('[data-talk-slides]');
  const seriesLinkEl = document.querySelector('[data-talk-series-link]');

  if (!loadingEl && !errorEl && !contentEl && !titleEl) return;

  initStackSheets();

  const showError = (message, docTitle) => {
    setHidden(loadingEl, true);
    setHidden(contentEl, true);
    if (errorMessageEl) errorMessageEl.textContent = message;
    setHidden(errorEl, false);
    if (docTitle) document.title = docTitle;
  };

  const slug = getDetailSlug();
  if (!slug) {
    showError(
      'We couldn\u2019t find that talk. The link may be incomplete \u2014 browse all talks to find it.',
      'Talk not found \u2014 Maths Club IISER Pune'
    );
    return;
  }

  setHidden(loadingEl, false);
  setHidden(errorEl, true);
  setHidden(contentEl, true);

  getTalk(slug)
    .then((talk) => {
      if (!talk || typeof talk !== 'object') {
        showError(
          'We couldn\u2019t find that talk. Browse all talks to find another recording or abstract.',
          'Talk not found \u2014 Maths Club IISER Pune'
        );
        return;
      }

      const titleText = typeof talk.title === 'string' ? talk.title : '';

      if (titleEl) titleEl.textContent = titleText;
      document.title = `${titleText} \u2014 Talks \u2014 Maths Club IISER Pune`;

      // Series badge
      if (seriesEl) {
        const seriesName = clean(talk.series_name);
        if (seriesName) {
          seriesEl.textContent = seriesName;
          seriesEl.className = 'badge badge--cobalt';
          setHidden(seriesEl, false);
        } else {
          seriesEl.textContent = '';
          setHidden(seriesEl, true);
        }
      }

      // Speaker + affiliation
      const speakerName = clean(talk.speaker_name);
      if (speakerEl) speakerEl.textContent = speakerName;
      if (affiliationEl) {
        const affil = clean(talk.speaker_affiliation);
        if (affil) {
          affiliationEl.textContent = affil;
          setHidden(affiliationEl, false);
        } else {
          affiliationEl.textContent = '';
          setHidden(affiliationEl, true);
        }
      }

      // Meta
      if (metaEl) {
        clear(metaEl);
        const delivered = formatDateIfValid(talk.delivered_on);
        if (delivered) appendMeta(metaEl, 'Date', delivered);
        const venue = clean(talk.venue);
        if (venue) appendMeta(metaEl, 'Venue', venue);
        const seriesName = clean(talk.series_name);
        if (seriesName) appendMeta(metaEl, 'Series', seriesName);
      }

      // Abstract (escape-first Markdown -> KaTeX)
      if (abstractEl) {
        clear(abstractEl);
        const abstractMd = typeof talk.abstract_md === 'string' ? talk.abstract_md : '';
        if (abstractMd.trim() !== '') {
          renderRichText(abstractEl, abstractMd);
          typesetWhenReady(abstractEl);
        } else {
          abstractEl.classList.remove('prose');
          abstractEl.textContent = 'No abstract available.';
        }
      }

      // YouTube video facade (only for a valid 11-char id; loads youtube-nocookie on click)
      const facade = createVideoFacade(talk.youtube_id, titleText || 'this talk');
      if (facade && videoEl) {
        clear(videoEl);
        videoEl.appendChild(facade);
        setHidden(videoSection, false);
      } else {
        if (videoEl) clear(videoEl);
        setHidden(videoSection, true);
      }

      // Slides link (validated http(s) only)
      const slidesLink = externalLink(talk.slides_url, 'ihb ihb--tonal ihb--sm');
      if (slidesLink && slidesEl) {
        slidesEl.href = slidesLink.href;
        slidesEl.target = '_blank';
        slidesEl.rel = 'noopener noreferrer';
        slidesEl.innerHTML = `<span class="ihb__resting"><span class="ihb__dot"></span><span class="ihb__resting-label">Slides</span></span><span class="ihb__hover" aria-hidden="true">Slides ↗</span>`;
        setHidden(slidesSection, false);
      } else {
        setHidden(slidesSection, true);
      }

      // Series link
      if (seriesLinkEl) {
        const seriesSlug = clean(talk.series_slug);
        if (isSafeSlug(seriesSlug)) {
          const seriesName = clean(talk.series_name);
          seriesLinkEl.href = `/talks/?series=${encodeURIComponent(seriesSlug)}`;
          seriesLinkEl.textContent = `More from ${seriesName || 'this series'}`;
          setHidden(seriesLinkEl, false);
        } else {
          setHidden(seriesLinkEl, true);
        }
      }

      setHidden(loadingEl, true);
      setHidden(errorEl, true);
      setHidden(contentEl, false);
    })
    .catch((error) => {
      const isNotFound = error instanceof ApiError && error.status === 404;
      showError(
        errorMessageFor(error, {
          notFound: 'We couldn\u2019t find that talk. It may be unpublished or the link may have changed.',
          fallback: 'We couldn\u2019t load this talk right now. Please try again in a moment.',
        }),
        isNotFound ? 'Talk not found \u2014 Maths Club IISER Pune' : undefined
      );
    });
}

init();
