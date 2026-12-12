# Search engines and AI agents: how tribos gets found

Last reviewed 2026-12-12.

## What a crawler saw before this work

Checked against production on 2026-12-11:

| Problem | Effect |
|---|---|
| Every URL answered with the same empty SPA shell ("Loading tribos.studio...") | Crawlers that don't run JavaScript (GPTBot, ClaudeBot, PerplexityBot, OAI-SearchBot, most link-preview bots) saw no content at all. Google renders JS, but later and less reliably. |
| Cloudflare's **managed robots.txt** is prepended to ours | It disallows ClaudeBot, GPTBot, Google-Extended, Applebot-Extended, CCBot, meta-externalagent and others, and sets `Content-Signal: ai-train=no`. |
| Cloudflare firewall answers **GPTBot and PerplexityBot with 403** | Perplexity cannot read the site at all, so it cannot cite it. |
| Title and description described a "training app" | Out of date since the routing pivot. |
| `og:image` was an SVG | Threads, Facebook, X and iMessage don't show SVG previews, so shared links had no image. |
| Canonical URLs and the sitemap used `https://tribos.studio` | The apex answers **307** (temporary) to `www`. A canonical that points at a redirect is ignored. |
| JSON-LD claimed a 4.8★ rating from 150 ratings | Made up. Fabricated review markup risks a Google manual action. Removed. |
| JSON-LD `SearchAction` pointed at `/routes/list` | That page doesn't exist. Removed. |
| Unknown URLs answered 200 with the home shell | Soft 404s in Search Console. NotFound now sets `noindex`. |

## How it works now

- **`scripts/seo/site.mjs`** is the one list of public pages: title, description, sitemap priority and a plain-HTML summary of each page. It also holds the site JSON-LD (Organization, WebSite, WebApplication). The app's `SEO.jsx` imports the same data, so static and rendered pages agree.
- **`scripts/seo/build-seo.mjs`** runs after `vite build`. For each page it writes an HTML file with real head tags and the summary inside `#root`, and it writes `dist/sitemap.xml`.
  - `/` is the shell itself (`dist/index.html`).
  - The others go to `dist/seo/*.html` and are served by explicit rewrites in `vercel.json`, placed before the SPA catch-all.
- **React still boots normally.** `createRoot()` replaces `#root` on mount. The head tags carry `data-rh`, so Helmet replaces them when a page sets its own, with no duplicates. Visitors without JS get the text, because a `<noscript>` style hides the loader.
- **The shell has no canonical or `og:url`.** Every SPA URL (`/r/:id`, `/today`, …) is served the shell, and a canonical there would mark them all as copies of the home page.
- **`public/llms.txt`** is a plain-language summary for AI agents ([llmstxt.org](https://llmstxt.org)).
- **`public/og-image.png`** (1200×630) is the link preview image.
- `scripts/seo/site.test.js` fails if a page has no rewrite, or if a rating or review creeps back into the JSON-LD.

**Adding a public page:** add it to `PAGES` in `site.mjs` and add its rewrite to `vercel.json`. Keep the `body` a faithful summary of what the page shows; text that only crawlers see is cloaking.

## Dashboard steps (not in code)

These need a person with the accounts. The first two matter most.

1. **Cloudflare: let AI crawlers in.** Under the domain's Security/Bots and AI Crawl Control settings (names move around):
   - Stop blocking **PerplexityBot** (currently a 403) and the other retrieval crawlers: OAI-SearchBot, ChatGPT-User, Claude-SearchBot, Claude-User, Perplexity-User. These are the bots that fetch pages to answer a question and cite them.
   - Decide on the **training** crawlers (GPTBot, ClaudeBot, Google-Extended, Applebot-Extended, CCBot). Blocking them keeps tribos out of what future models know. For a product that wants to be recommended, allowing them is usually the better trade. It's a business call.
   - Turn off Cloudflare's **managed robots.txt**, or change it to match that decision. Otherwise it keeps prepending the Disallow blocks above our file. Check the live file afterwards.
2. **Search consoles.**
   - Verify `www.tribos.studio` in **Google Search Console** and **Bing Webmaster Tools**, and submit `https://www.tribos.studio/sitemap.xml` to both.
   - Bing matters beyond Bing: ChatGPT search and Copilot draw on its index.
   - Then use URL Inspection on `/` and `/ride/new` to request indexing.
3. **Vercel: make the apex redirect permanent.** `tribos.studio` → `www` is a 307 today. Set the domain redirect to 308 (permanent) in the project's Domains settings.
4. **Purge the Cloudflare cache** after deploying, per the caching rules in CLAUDE.md.

### Checking it from a terminal

```bash
curl -s https://www.tribos.studio/robots.txt | head -40
```

```bash
curl -s -o /dev/null -w "%{http_code}\n" -A "PerplexityBot/1.0" https://www.tribos.studio/
```

```bash
curl -s https://www.tribos.studio/ride/new | grep -o "<h1>[^<]*"
```

## Next phases

1. **Shared routes (`/r/:id`).** Every public route is a page that could rank for searches like "40 mile gravel loop from Boulder", and today crawlers and link previews see the home shell. This needs a server-rendered head: route name, distance, climbing, a thumbnail `og:image`, and `noindex` unless `visibility = 'public'` (unlisted must never be indexed). It also needs a sitemap of public routes. The public-route API doesn't return visibility to the browser today, so this belongs server-side (a Vercel function or middleware), not in `SharedRoute.tsx`.
2. **Pages that answer questions.** AI answers cite pages that answer the question directly. Candidates:
   - how tribos rates a road (comfort classes, traffic stress, what "not mapped well enough to say" means);
   - the five comfort levels;
   - finding quiet roads for cycling;
   - an FAQ.

   Each goes in `PAGES` as a real React page, not crawler-only text.
3. **Be mentioned elsewhere.** AI assistants recommend what other sites talk about: cycling subreddits and forums, AlternativeTo, Product Hunt, gravel and bikepacking communities.
4. **Real 404s.** Unknown URLs still answer 200. A Vercel middleware could return 404 for paths the router doesn't know.
