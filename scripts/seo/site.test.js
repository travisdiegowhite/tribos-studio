import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PAGES, SITE, siteJsonLd } from './site.mjs';
import { renderPage, sitemapXml } from './build-seo.mjs';

const shell = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');
const vercel = JSON.parse(readFileSync(resolve(process.cwd(), 'vercel.json'), 'utf8'));

describe('static SEO pages', () => {
  it('every non-shell page has a vercel rewrite placed before the SPA catch-all', () => {
    const rewrites = vercel.rewrites.map((r) => [r.source, r.destination]);
    const catchAll = rewrites.findIndex(([s]) => s === '/((?!api/).*)');
    expect(catchAll).toBeGreaterThan(-1);
    for (const page of PAGES.filter((p) => p.path !== '/')) {
      const i = rewrites.findIndex(([s, d]) => s === page.path && d === `/${page.file}`);
      expect(i, `missing rewrite ${page.path} -> /${page.file}`).toBeGreaterThan(-1);
      expect(i, `${page.path} rewrite must come before the catch-all`).toBeLessThan(catchAll);
    }
  });

  it('renders title, canonical and readable text into the shell', () => {
    const page = PAGES.find((p) => p.path === '/ride/new');
    const html = renderPage(shell, page);
    expect(html).toContain(`<link data-rh="true" rel="canonical" href="${SITE}/ride/new" />`);
    expect(html).toContain('<h1>Free bike route builder</h1>');
    expect(html.match(/<title>/g)).toHaveLength(1);
    // The app still boots from the same entry.
    expect(html).toContain('src="/src/main.jsx"');
  });

  it('gives the shell no canonical, since every SPA URL is served it', () => {
    const html = renderPage(shell, PAGES.find((p) => p.path === '/'));
    expect(html).not.toContain('rel="canonical"');
    expect(html).not.toContain('og:url');
  });

  it('keeps the structured data honest: no ratings or reviews', () => {
    const json = JSON.stringify(siteJsonLd());
    expect(json).not.toMatch(/aggregateRating|review/i);
  });

  it('lists every page on the www host in the sitemap', () => {
    const xml = sitemapXml(PAGES, '2026-01-01');
    for (const p of PAGES) expect(xml).toContain(`<loc>${SITE}${p.path}</loc>`);
    expect(xml).not.toContain('https://tribos.studio');
  });
});
