/**
 * assets.js — Deterministic, cohesive geometric SVG art for placeholders:
 *  - 16:9 editorial posters for events/talks without images
 *  - Monogram avatars for team members without photos
 *  - URL resolution for the (provider, ref) storage contract
 *
 * Palette matches public/css/tokens.css (cool editorial paper, light only).
 */

const PALETTE = {
  paper: '#F4F7FB',
  surface: '#FFFFFF',
  tint: '#E9F0F8',
  border: '#D6E0EC',
  ink: '#0F1B2D',
  muted: '#4A5D78',
  cobalt: '#1D4E89',
  cobaltLight: '#6E94BF',
  cobaltTint: '#DCE8F5',
  teal: '#0F766E',
  tealLight: '#7FB3AC',
  tealTint: '#DDEFEC',
  warn: '#B45309',
  warnTint: '#F6E7D2',
};

const SERIF = "Georgia, 'Times New Roman', serif";
const MONO = "ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace";
const SANS = "system-ui, -apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

/** FNV-1a 32-bit hash → unsigned int. */
function hashString(input) {
  const str = String(input ?? '');
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Mulberry32 PRNG → () => float in [0, 1). */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function toDataUri(svg) {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function pick(rand, list) {
  return list[Math.floor(rand() * list.length) % list.length];
}

function round(n) {
  return Math.round(n * 100) / 100;
}

/** Coerce an option to a finite integer dimension, clamped, else fallback. */
function toDimension(value, fallback, min, max) {
  const n = Number(value);
  if (value === null || value === undefined || value === '' || !Number.isFinite(n)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, Math.round(n)));
}

/* --------------------------------------------------------------------------
   Geometric poster (16:9, viewBox 800x450)
   -------------------------------------------------------------------------- */

const GLYPHS = ['\u03C0', '\u2211', '\u222B', '\u221A', '\u03B8', '\u221E', 'e', '\u2202', '\u0394', '\u03C6'];

/**
 * Build a deterministic geometric poster as an SVG string.
 * @param {string} seed — slug, title or id; same seed → same poster
 * @param {{ label?: string, width?: number, height?: number }} [options]
 * @returns {string} inline SVG markup (no scripts, safe for innerHTML)
 */
export function posterMarkup(seed, options = {}) {
  const key = String(seed ?? 'maths-club');
  const rand = mulberry32(hashString(key) ^ 0x9e3779b9);
  // Numeric-coerce before SVG attribute interpolation (prevents attribute injection).
  const w = toDimension(options.width, 800, 320, 4000);
  const h = toDimension(options.height, 450, 200, 4000);

  // Two-tone scheme per seed: cobalt or teal accent on cool paper.
  const useTeal = rand() > 0.58;
  const accent = useTeal ? PALETTE.teal : PALETTE.cobalt;
  const accentSoft = useTeal ? PALETTE.tealLight : PALETTE.cobaltLight;
  const accentTint = useTeal ? PALETTE.tealTint : PALETTE.cobaltTint;

  const parts = [];

  // Paper ground
  parts.push(`<rect width="${w}" height="${h}" fill="${PALETTE.paper}"/>`);

  // Fine coordinate grid (very low opacity)
  const step = rand() > 0.5 ? 40 : 50;
  let gridPaths = '';
  for (let x = step; x < w; x += step) gridPaths += `M${x} 0V${h}`;
  for (let y = step; y < h; y += step) gridPaths += `M0 ${y}H${w}`;
  parts.push(
    `<path d="${gridPaths}" stroke="${PALETTE.ink}" stroke-opacity="0.045" stroke-width="1" fill="none"/>`
  );

  // Reserved right-hand motif area
  const cx = round(w * (0.66 + rand() * 0.1));
  const cy = round(h * (0.46 + rand() * 0.12));
  const variant = Math.floor(rand() * 4);
  const rotate = round((rand() - 0.5) * 24);

  const motif = [];
  if (variant === 0) {
    // Concentric rings + off-centre arc sector
    const rings = 4 + Math.floor(rand() * 3);
    for (let i = 1; i <= rings; i += 1) {
      const r = round(i * (26 + rand() * 6));
      const ink = i === 1 ? accent : i % 2 === 0 ? accentSoft : PALETTE.border;
      motif.push(
        `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${ink}" stroke-width="${i === 1 ? 2.5 : 1.25}"/>`
      );
    }
    const r0 = round(70 + rand() * 30);
    const r1 = round(r0 + 58 + rand() * 50);
    motif.push(
      `<path d="M${cx - r1} ${cy} A${r1} ${r1} 0 0 1 ${cx} ${cy - r1} L${cx} ${cy - r0} A${r0} ${r0} 0 0 0 ${cx - r0} ${cy} Z" fill="${accentTint}" fill-opacity="0.85" stroke="${accent}" stroke-width="1.5"/>`
    );
    motif.push(`<circle cx="${cx + round(r1 * 0.45)}" cy="${cy + round(r1 * 0.32)}" r="5" fill="${accent}"/>`);
  } else if (variant === 1) {
    // Dot lattice inside a thin card, with a rising curve
    const cols = 6;
    const rows = 5;
    const gap = 26;
    const x0 = round(cx - (cols * gap) / 2);
    const y0 = round(cy - (rows * gap) / 2);
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const isHot = (r + c) % 3 === 0;
        motif.push(
          `<circle cx="${x0 + c * gap}" cy="${y0 + r * gap}" r="${isHot ? 5 : 2.5}" fill="${isHot ? accent : PALETTE.muted}" fill-opacity="${isHot ? 0.85 : 0.35}"/>`
        );
      }
    }
    motif.push(
      `<rect x="${x0 - 22}" y="${y0 - 22}" width="${cols * gap + 44}" height="${rows * gap + 44}" rx="10" fill="none" stroke="${PALETTE.border}" stroke-width="1.5"/>`
    );
    motif.push(
      `<path d="M${x0 - 22} ${y0 + rows * gap + 6} C ${x0 + 60} ${y0 + 10}, ${x0 + 130} ${y0 + rows * gap - 10}, ${x0 + cols * gap + 22} ${y0 - 8}" fill="none" stroke="${accent}" stroke-width="2.5" stroke-linecap="round"/>`
    );
  } else if (variant === 2) {
    // Nested squares rotated slightly + diagonal hatch
    const base = 170 + rand() * 40;
    for (let i = 0; i < 4; i += 1) {
      const s = round(base - i * 34);
      motif.push(
        `<rect x="${round(cx - s / 2)}" y="${round(cy - s / 2)}" width="${s}" height="${s}" rx="${8 - i}" fill="${i === 0 ? accentTint : 'none'}" fill-opacity="0.9" stroke="${i === 0 ? accent : i % 2 ? accentSoft : PALETTE.border}" stroke-width="${i === 0 ? 2 : 1.25}"/>`
      );
    }
    motif.push(
      `<path d="M${cx - 20} ${cy + 20} L${cx + 24} ${cy - 24}" stroke="${PALETTE.ink}" stroke-width="2" stroke-linecap="round"/>`
    );
    motif.push(`<circle cx="${cx - 20}" cy="${cy + 20}" r="6" fill="${accent}"/>`);
    motif.push(`<circle cx="${cx + 24}" cy="${cy - 24}" r="6" fill="${PALETTE.surface}" stroke="${accent}" stroke-width="2.5"/>`);
  } else {
    // Sine-like wave family + axis
    const waves = 3;
    for (let i = 0; i < waves; i += 1) {
      const amp = round(26 + i * 16 + rand() * 8);
      const yBase = cy + (i - 1) * 44;
      const d = `M${cx - 150} ${yBase} C ${cx - 100} ${yBase - amp}, ${cx - 60} ${yBase + amp}, ${cx - 10} ${yBase} S ${cx + 80} ${yBase + amp}, ${cx + 140} ${yBase}`;
      motif.push(
        `<path d="${d}" fill="none" stroke="${i === 1 ? accent : i === 0 ? accentSoft : PALETTE.border}" stroke-width="${i === 1 ? 2.5 : 1.5}" stroke-linecap="round"/>`
      );
    }
    motif.push(
      `<path d="M${cx - 162} ${cy + 74}H${cx + 152}M${cx - 162} ${cy - 74}V${cy + 74}" stroke="${PALETTE.muted}" stroke-opacity="0.45" stroke-width="1.25" fill="none"/>`
    );
  }

  parts.push(`<g transform="rotate(${rotate} ${cx} ${cy})">${motif.join('')}</g>`);

  // Accent rule + kicker glyph
  const glyph = pick(rand, GLYPHS);
  parts.push(
    `<rect x="52" y="72" width="44" height="3" rx="1.5" fill="${accent}"/>`
  );
  parts.push(
    `<text x="52" y="${h - 128}" font-family="${SERIF}" font-size="148" font-style="italic" fill="${accent}" fill-opacity="0.16">${escapeXml(glyph)}</text>`
  );

  // Hairline frame
  parts.push(
    `<rect x="1" y="1" width="${w - 2}" height="${h - 2}" fill="none" stroke="${PALETTE.border}" stroke-width="2"/>`
  );

  // Optional short label (e.g. series name), safe escaped
  if (options.label) {
    const label = escapeXml(String(options.label).slice(0, 28).toUpperCase());
    parts.push(
      `<text x="52" y="106" font-family="${MONO}" font-size="15" letter-spacing="2.2" fill="${PALETTE.muted}">${label}</text>`
    );
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-hidden="true" focusable="false">${parts.join('')}</svg>`;
}

/** Geometric poster as a data URI (for <img src> / CSS). */
export function posterDataUri(seed, options = {}) {
  return toDataUri(posterMarkup(seed, options));
}

/* --------------------------------------------------------------------------
   Monogram avatars (1:1, viewBox 96x96)
   -------------------------------------------------------------------------- */

const MONOGRAM_SCHEMES = [
  { bg: '#DCE8F5', border: '#C4D6EA', fg: '#163C6B' }, // cobalt tint
  { bg: '#DDEFEC', border: '#BEDFD9', fg: '#0B5C56' }, // teal tint
  { bg: '#E9F0F8', border: '#D6E0EC', fg: '#0F1B2D' }, // cool tint
  { bg: '#F6E7D2', border: '#EBD3B4', fg: '#8F4107' }, // warn tint
  { bg: '#E4EDF7', border: '#B9C8DA', fg: '#1D4E89' }, // cobalt light
];

function initialsOf(name) {
  const words = String(name ?? '')
    .replace(/[^\p{L}\p{N}\s.-]/gu, ' ')
    .split(/[\s.-]+/)
    .filter(Boolean);
  if (words.length === 0) return 'MC';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[words.length - 1][0]).toUpperCase();
}

/**
 * Monogram avatar as an SVG string.
 * @param {string} name — full name; initials are derived
 * @param {{ rounded?: 'square' | 'circle' }} [options]
 */
export function monogramMarkup(name, options = {}) {
  const label = initialsOf(name);
  const scheme = MONOGRAM_SCHEMES[hashString(name) % MONOGRAM_SCHEMES.length];
  const shape =
    options.rounded === 'circle'
      ? `<circle cx="48" cy="48" r="46" fill="${scheme.bg}" stroke="${scheme.border}" stroke-width="2"/>`
      : `<rect x="2" y="2" width="92" height="92" rx="16" fill="${scheme.bg}" stroke="${scheme.border}" stroke-width="2"/>`;
  const fontSize = label.length > 2 ? 32 : 36;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96" width="96" height="96" role="img" aria-hidden="true" focusable="false">` +
    shape +
    `<text x="48" y="49" text-anchor="middle" dominant-baseline="central" font-family="${SANS}" font-size="${fontSize}" font-weight="600" letter-spacing="0.5" fill="${scheme.fg}">${escapeXml(label)}</text>` +
    `</svg>`
  );
}

/** Monogram avatar as a data URI. */
export function monogramDataUri(name, options = {}) {
  return toDataUri(monogramMarkup(name, options));
}

/* --------------------------------------------------------------------------
   Storage URL resolution — mirrors lib/storage.js rules exactly
   (safeExternalUrl + resolveStaticAsset + resolveAsset)
   -------------------------------------------------------------------------- */

const ASSET_CONTROL_OR_SPACE_RE = /[\u0000-\u0020\u007f]/;
const ASSET_MAX_REF_LENGTH = 2048;
// Mirrors STATIC_REF_RE in lib/storage.js: `?`, `#`, `%`, `\`, quotes excluded.
const STATIC_REF_RE = /^\/assets\/[A-Za-z0-9][A-Za-z0-9._~!$&'()*+,;=:@/-]*$/;
const STATIC_FORBIDDEN_RE = /(?:^|\/)\.{1,2}(?:\/|$)|\.\./;

function safeExternalUrl(url) {
  if (typeof url !== 'string') return null;
  const raw = url.trim();
  if (raw === '' || raw.length > ASSET_MAX_REF_LENGTH) return null;
  if (ASSET_CONTROL_OR_SPACE_RE.test(raw)) return null;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  // Reject embedded credentials (phishing vector); allow ports for dev hosts.
  if (parsed.username !== '' || parsed.password !== '') return null;
  if (!parsed.hostname) return null;
  return parsed.href;
}

function resolveStaticAsset(ref) {
  if (typeof ref !== 'string') return null;
  if (ref.length === 0 || ref.length > ASSET_MAX_REF_LENGTH) return null;
  if (ASSET_CONTROL_OR_SPACE_RE.test(ref)) return null;
  if (/[?#\\]/.test(ref)) return null;
  if (STATIC_FORBIDDEN_RE.test(ref)) return null;
  if (!STATIC_REF_RE.test(ref)) return null;
  // Disallow a bare directory (`/assets/` or `/assets/foo/`) as an asset URL.
  if (ref.endsWith('/')) return null;
  const rest = ref.slice('/assets/'.length).split('/');
  if (rest.some((seg) => seg === '' || seg === '.' || seg === '..')) return null;
  return ref;
}

/**
 * Resolve a (provider, ref) pair into a browser-usable URL, or null when
 * there is nothing safe to render (caller should fall back to poster/monogram).
 *
 * @param {'external'|'static'|'r2'|string|null|undefined} provider
 * @param {string|null|undefined} ref
 * @returns {string|null}
 */
export function resolveAssetUrl(provider, ref) {
  if (typeof provider !== 'string' || typeof ref !== 'string') return null;

  switch (provider) {
    case 'external':
      return safeExternalUrl(ref);
    case 'static':
      return resolveStaticAsset(ref);
    case 'r2':
      // R2 public delivery is not enabled in v1; keep the existing <img> onerror fallback.
      return null;
    default:
      return null;
  }
}

/** Convenience: external/static URL, otherwise a deterministic geometric poster. */
export function posterFor(provider, ref, seed = 'maths-club', options = {}) {
  return resolveAssetUrl(provider, ref) || posterDataUri(seed, options);
}

/** Convenience: resolved photo URL, otherwise a coordinates-based monogram avatar. */
export function avatarFor(provider, ref, name = 'Maths Club', options = {}) {
  return resolveAssetUrl(provider, ref) || monogramDataUri(name, options);
}

export const assetPalette = PALETTE;
