/**
 * GET /sitemap.xml — XML sitemap of static pages and all published
 * event/talk detail URLs.
 *
 * Base URL: `context.env.SITE_URL` when set (trailing slash stripped),
 * otherwise the request origin.
 * Response: application/xml; charset=utf-8
 */
import { listSitemapEntries } from '../lib/db.js';
import { escapeXml } from '../lib/validate.js';

const STATIC_PATHS = ['/', '/events', '/talks', '/axiomathica', '/mathzine', '/about', '/search'];

function baseUrl(context) {
  const configured = context.env && context.env.SITE_URL;
  if (typeof configured === 'string') {
    const trimmed = configured.trim().replace(/\/+$/, '');
    if (/^https?:\/\/[^/\s]+/i.test(trimmed)) return trimmed;
  }
  return new URL(context.request.url).origin;
}

function urlEntry(loc, lastmod = null) {
  const parts = [`    <loc>${escapeXml(loc)}</loc>`];
  if (lastmod) {
    // Normalize `YYYY-MM-DD HH:MM:SS` or ISO strings to W3C datetime.
    const d = new Date(String(lastmod).replace(' ', 'T') + (/[zZ]|[+-]\d{2}:?\d{2}$/.test(String(lastmod)) ? '' : 'Z'));
    if (!Number.isNaN(d.getTime())) parts.push(`    <lastmod>${escapeXml(d.toISOString())}</lastmod>`);
  }
  return `  <url>\n${parts.join('\n')}\n  </url>`;
}

export async function onRequestGet(context) {
  const base = baseUrl(context);

  let entries = { events: [], talks: [] };
  try {
    entries = await listSitemapEntries(context.env.DB);
  } catch (error) {
    // Sitemap should still be servable for static pages if D1 is unavailable.
    console.error('sitemap: failed to load detail URLs:', error && error.message ? error.message : String(error));
  }

  const urls = STATIC_PATHS.map((p) => urlEntry(`${base}${p}`));
  for (const event of entries.events) {
    if (event && event.slug) urls.push(urlEntry(`${base}/events/${encodeURIComponent(event.slug)}`, event.updated_at));
  }
  for (const talk of entries.talks) {
    if (talk && talk.slug) urls.push(urlEntry(`${base}/talks/${encodeURIComponent(talk.slug)}`, talk.updated_at));
  }

  const xml =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    `${urls.join('\n')}\n` +
    `</urlset>\n`;

  return new Response(xml, {
    status: 200,
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
