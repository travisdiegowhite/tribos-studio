#!/usr/bin/env node
/**
 * Post-build: give every public page crawler-readable HTML and write the
 * sitemap. Runs after `vite build` (see package.json "build"). Page data and
 * the reasons live in ./site.mjs.
 *
 * Usage: node scripts/seo/build-seo.mjs [distDir]
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NAV_LINKS, OG_IMAGE, PAGES, SITE, siteJsonLd } from './site.mjs';

const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * Head tags for one page. `data-rh` lets Helmet replace them on mount.
 *
 * The '/' page is the shell, and the shell is ALSO what every other SPA URL
 * gets through the catch-all rewrite (/r/:id, /today, …). A canonical or
 * og:url there would tell Google that every shared route is a duplicate of
 * the home page, so the shell carries neither; Landing's Helmet adds them.
 */
export function headTags(page) {
  const url = `${SITE}${page.path}`;
  const isShell = page.path === '/';
  const t = esc(page.title);
  const d = esc(page.description);
  return [
    `<title>${t}</title>`,
    `<meta data-rh="true" name="description" content="${d}" />`,
    ...(isShell ? [] : [`<link data-rh="true" rel="canonical" href="${url}" />`]),
    `<meta data-rh="true" property="og:type" content="website" />`,
    `<meta data-rh="true" property="og:site_name" content="tribos.studio" />`,
    ...(isShell ? [] : [`<meta data-rh="true" property="og:url" content="${url}" />`]),
    `<meta data-rh="true" property="og:title" content="${t}" />`,
    `<meta data-rh="true" property="og:description" content="${d}" />`,
    `<meta data-rh="true" property="og:image" content="${OG_IMAGE}" />`,
    `<meta data-rh="true" property="og:image:width" content="1200" />`,
    `<meta data-rh="true" property="og:image:height" content="630" />`,
    `<meta data-rh="true" name="twitter:card" content="summary_large_image" />`,
    `<meta data-rh="true" name="twitter:title" content="${t}" />`,
    `<meta data-rh="true" name="twitter:description" content="${d}" />`,
    `<meta data-rh="true" name="twitter:image" content="${OG_IMAGE}" />`,
    `<script data-rh="true" type="application/ld+json">${JSON.stringify(siteJsonLd()).replace(/</g, '\\u003c')}</script>`,
  ].join('\n    ');
}

/** The readable page a crawler (or a visitor without JS) gets inside #root. */
export function staticBody(page) {
  const nav = NAV_LINKS.map(([href, label]) => `<a href="${href}">${esc(label)}</a>`).join(' · ');
  return `<div class="seo-static">
      <nav aria-label="tribos.studio">${nav}</nav>
      <main>${page.body}
      </main>
    </div>`;
}

const SEO_START = '<!-- seo:head -->';
const SEO_END = '<!-- /seo:head -->';
const ROOT_MARK = '<div id="root">';

/** Render one page's HTML from the built shell. Pure, so it is testable. */
export function renderPage(shell, page) {
  const a = shell.indexOf(SEO_START);
  const b = shell.indexOf(SEO_END);
  if (a < 0 || b < a) throw new Error(`index.html is missing the ${SEO_START} … ${SEO_END} block`);
  if (!shell.includes(ROOT_MARK)) throw new Error('index.html is missing <div id="root">');
  const head = `${SEO_START}\n    ${headTags(page)}\n    ${SEO_END}`;
  return (shell.slice(0, a) + head + shell.slice(b + SEO_END.length)).replace(
    ROOT_MARK,
    `${ROOT_MARK}\n    ${staticBody(page)}`,
  );
}

export function sitemapXml(pages, lastmod) {
  const urls = pages
    .map(
      (p) => `  <url>
    <loc>${SITE}${p.path}</loc>
    <lastmod>${lastmod}</lastmod>
    <changefreq>${p.changefreq}</changefreq>
    <priority>${p.priority}</priority>
  </url>`,
    )
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>
`;
}

function main() {
  const here = dirname(fileURLToPath(import.meta.url));
  const dist = resolve(process.argv[2] || join(here, '..', '..', 'dist'));
  const shell = readFileSync(join(dist, 'index.html'), 'utf8');
  for (const page of PAGES) {
    const out = join(dist, page.file);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, renderPage(shell, page));
  }
  writeFileSync(join(dist, 'sitemap.xml'), sitemapXml(PAGES, new Date().toISOString().slice(0, 10)));
  console.log(`[seo] wrote ${PAGES.length} pages + sitemap.xml to ${dist}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
