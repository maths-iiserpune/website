/**
 * math.js — Safe rich-text rendering for Markdown abstracts and KaTeX math.
 *
 * Pipeline:
 *   1. Escape ALL HTML in the input (nothing raw is trusted).
 *   2. Render a restricted Markdown subset on the escaped text
 *      (headings h2–h4, paragraphs, **bold**, *italic*, `code`, fenced code,
 *       http/https links, lists, blockquotes, hr).
 *   3. If KaTeX's auto-render (`window.renderMathInElement`, loaded from the
 *      jsDelivr CDN) is available, typeset $$…$$ (display) and $…$ (inline).
 *      Otherwise fail gracefully and keep the readable plain text.
 */

/** Escape the five HTML-significant characters. */
export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const PH_OPEN = '\uE000';
const PH_CLOSE = '\uE001';
const PH_RE = /\uE000(\d+)\uE001/g;

/** Protect code spans and math spans from inline formatting. */
function protectInline(text, store) {
  const stash = (value) => {
    store.push(value);
    return `${PH_OPEN}${store.length - 1}${PH_CLOSE}`;
  };

  // Inline code first, so ** and $ inside `code` stay literal.
  let out = text.replace(/`([^`\n]+)`/g, (_m, code) => stash(`<code>${code}</code>`));

  // Display math $$...$$ (can span lines within a paragraph/block).
  out = out.replace(/\$\$([\s\S]+?)\$\$/g, (m, inner) => {
    const trimmed = inner.trim();
    return trimmed ? stash(`$$${trimmed}$$`) : m;
  });

  // Inline math $...$ — no whitespace immediately inside delimiters,
  // so prices like "$5 and $10" are not misread as math.
  out = out.replace(/\$(?!\$)([^\s$][^$\n]*?[^\s$]|[^\s$])\$(?!\$)/g, (m, inner) => {
    return stash(`$${inner.trim()}$`);
  });

  return out;
}

function emphasis(text) {
  let out = text;
  // Bold **text**
  out = out.replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>');
  // Italic *text* (only asterisk form; underscores are reserved for math/subscripts)
  out = out.replace(/(^|[^*])\*([^*\s\n](?:[^*\n]*?[^*\s\n])?)\*(?!\*)/g, '$1<em>$2</em>');
  return out;
}

function links(text, store) {
  // [label](https://…) — scheme restricted to http/https after HTML escaping.
  // The generated anchor is stashed as a placeholder so `emphasis()` never
  // sees `*` characters inside href/label and cannot corrupt the URL.
  return text.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (match, label, url) => {
    // Entity-encoded ampersands are valid in href attributes.
    const href = url.replace(/"/g, '%22').replace(/</g, '%3C').replace(/>/g, '%3E');
    // Emphasis runs on the label before placeholders are expanded, so `*`
    // inside a stashed code/math span stays literal; expansion then restores
    // those protected spans inside the anchor.
    const richLabel = restoreInline(emphasis(label), store);
    store.push(
      `<a href="${href}" target="_blank" rel="noopener noreferrer nofollow">${richLabel}</a>`
    );
    return `${PH_OPEN}${store.length - 1}${PH_CLOSE}`;
  });
}

function formatInline(text, store) {
  const protectedText = protectInline(text, store);
  const withLinks = links(protectedText, store);
  return emphasis(withLinks);
}

function restoreInline(text, store) {
  return text.replace(PH_RE, (_m, idx) => store[Number(idx)] ?? '');
}

/**
 * Render the limited, safe Markdown subset to an HTML string.
 * Input HTML is escaped first; output contains only tags this function creates.
 * @param {string} mdText
 * @returns {string}
 */
export function renderMarkdown(mdText) {
  const source = String(mdText ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/\u0000/g, '')
    // Neutralize private-use placeholder characters so user text cannot spoof them.
    .replace(/[\uE000\uE001]/g, '');

  const escaped = escapeHtml(source);
  const lines = escaped.split('\n');
  const html = [];
  const inlineStore = [];

  let i = 0;
  let paragraph = [];

  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    const joined = paragraph
      .map((line) => formatInline(line.trim(), inlineStore))
      .filter((line) => line.length > 0)
      .join('<br>');
    if (joined) html.push(`<p>${joined}</p>`);
    paragraph = [];
  };

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // Blank line → paragraph break
    if (!trimmed) {
      flushParagraph();
      i += 1;
      continue;
    }

    // Fenced code block
    const fence = trimmed.match(/^```\s*([\w-]*)\s*$/);
    if (fence) {
      flushParagraph();
      const codeLines = [];
      i += 1;
      while (i < lines.length && !/^```\s*$/.test(lines[i].trim())) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1; // consume closing fence (or run past end)
      const langClass = fence[1] ? ` class="language-${escapeHtml(fence[1])}"` : '';
      html.push(`<pre><code${langClass}>${codeLines.join('\n')}</code></pre>`);
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      flushParagraph();
      html.push('<hr>');
      i += 1;
      continue;
    }

    // Heading (# … ######) — clamped to h2–h4 so page h1 stays unique.
    const heading = trimmed.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (heading) {
      flushParagraph();
      const level = Math.min(4, Math.max(2, heading[1].length + 1));
      const content = restoreInline(emphasis(formatInline(heading[2], inlineStore)), inlineStore);
      html.push(`<h${level}>${content}</h${level}>`);
      i += 1;
      continue;
    }

    // Blockquote (consecutive "> " lines)
    if (/^&gt;\s?/.test(trimmed)) {
      flushParagraph();
      const quoteLines = [];
      while (i < lines.length && /^&gt;\s?/.test(lines[i].trim())) {
        quoteLines.push(lines[i].trim().replace(/^&gt;\s?/, ''));
        i += 1;
      }
      const inner = quoteLines
        .map((q) => formatInline(q, inlineStore))
        .filter(Boolean)
        .join('<br>');
      html.push(`<blockquote><p>${restoreInline(inner, inlineStore)}</p></blockquote>`);
      continue;
    }

    // Unordered list
    if (/^[-*+]\s+/.test(trimmed)) {
      flushParagraph();
      const items = [];
      while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
        const content = lines[i].trim().replace(/^[-*+]\s+/, '');
        items.push(`<li>${formatInline(content, inlineStore)}</li>`);
        i += 1;
      }
      html.push(`<ul>${restoreInline(items.join(''), inlineStore)}</ul>`);
      continue;
    }

    // Ordered list
    if (/^\d+[.)]\s+/.test(trimmed)) {
      flushParagraph();
      const items = [];
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
        const content = lines[i].trim().replace(/^\d+[.)]\s+/, '');
        items.push(`<li>${formatInline(content, inlineStore)}</li>`);
        i += 1;
      }
      html.push(`<ol>${restoreInline(items.join(''), inlineStore)}</ol>`);
      continue;
    }

    // Otherwise accumulate paragraph lines
    paragraph.push(line);
    i += 1;
  }

  flushParagraph();
  return restoreInline(html.join('\n'), inlineStore);
}

/** Typeset math inside `el` using KaTeX auto-render if the CDN script loaded. */
export function typesetMath(el) {
  if (!el) return false;
  const renderer =
    (typeof window !== 'undefined' && typeof window.renderMathInElement === 'function'
      ? window.renderMathInElement
      : null) ||
    (typeof globalThis !== 'undefined' && typeof globalThis.renderMathInElement === 'function'
      ? globalThis.renderMathInElement
      : null);
  if (!renderer) return false;
  try {
    renderer(el, {
      delimiters: [
        { left: '$$', right: '$$', display: true },
        { left: '$', right: '$', display: false },
      ],
      throwOnError: false,
      errorColor: '#B45309',
      ignoredTags: ['script', 'noscript', 'style', 'textarea', 'pre', 'code', 'option'],
      processEscapes: true,
    });
    return true;
  } catch (err) {
    console.warn('[math] KaTeX render failed; leaving escaped text in place.', err);
    return false;
  }
}

/**
 * Render Markdown into an element safely, then typeset KaTeX math if available.
 * @param {Element|null} el
 * @param {string} mdText
 * @returns {Element|null}
 */
export function renderRichText(el, mdText) {
  if (!el) return el;
  el.classList.add('prose');
  el.innerHTML = renderMarkdown(mdText);
  typesetMath(el);
  return el;
}

/**
 * Load KaTeX CSS + auto-render JS from jsDelivr (allowed by CSP) once,
 * then call `onReady`. Safe to call repeatedly.
 * @param {() => void} [onReady]
 * @returns {Promise<boolean>}
 */
let katexPromise = null;
export function loadKatex(onReady) {
  if (typeof document === 'undefined') return Promise.resolve(false);
  if (window.renderMathInElement) {
    if (typeof onReady === 'function') onReady();
    return Promise.resolve(true);
  }
  if (!katexPromise) {
    const cssHref = 'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/katex.min.css';
    const jsSrc = 'https://cdn.jsdelivr.net/npm/katex@0.16.11/dist/contrib/auto-render.min.js';
    katexPromise = new Promise((resolve) => {
      if (!document.querySelector(`link[rel="stylesheet"][href="${cssHref}"]`)) {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = cssHref;
        document.head.appendChild(link);
      }
      // On failure, clear the memoized promise so a later call can retry.
      const fail = () => {
        katexPromise = null;
        resolve(false);
      };
      const succeed = () => {
        const ok = Boolean(window.renderMathInElement);
        if (!ok) katexPromise = null;
        resolve(ok);
      };
      let existing = document.querySelector(`script[src="${jsSrc}"]`);
      // A script that previously errored will never fire load/error again: drop it.
      if (existing && existing.dataset.katexState === 'error') {
        existing.remove();
        existing = null;
      }
      if (existing) {
        if (existing.dataset.katexState === 'loaded') {
          succeed();
          return;
        }
        existing.addEventListener('load', succeed, { once: true });
        existing.addEventListener('error', fail, { once: true });
        return;
      }
      const script = document.createElement('script');
      script.src = jsSrc;
      script.async = true;
      script.crossOrigin = 'anonymous';
      script.addEventListener(
        'load',
        () => {
          script.dataset.katexState = 'loaded';
          succeed();
        },
        { once: true }
      );
      script.addEventListener(
        'error',
        () => {
          script.dataset.katexState = 'error';
          fail();
        },
        { once: true }
      );
      document.head.appendChild(script);
    });
  }
  return katexPromise.then((ok) => {
    if (ok && typeof onReady === 'function') onReady();
    return ok;
  });
}
