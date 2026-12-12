/**
 * Public-page facts for crawlers: what search engines and AI agents read
 * before (or instead of) running our JavaScript.
 *
 * The app is a client-rendered SPA, so every URL used to answer with the same
 * empty shell ("Loading tribos.studio..."). Google renders JS eventually, but
 * most AI crawlers (GPTBot, ClaudeBot, PerplexityBot, OAI-SearchBot) do not —
 * they saw nothing. `build-seo.mjs` writes one static HTML file per page below,
 * with real title/description/canonical/JSON-LD in <head> and a plain-HTML
 * summary inside #root. React's createRoot() replaces #root on mount, and the
 * head tags carry `data-rh` so Helmet swaps them when a page sets its own.
 *
 * Keep each page's `body` a faithful summary of what that page actually shows.
 * Text a crawler sees that the rendered page doesn't is cloaking.
 *
 * Adding a page: add it here AND a rewrite in vercel.json (the test in
 * scripts/seo/site.test.js fails until both exist).
 */

export const SITE = 'https://www.tribos.studio';
export const OG_IMAGE = `${SITE}/og-image.png`;

const ROUTE_BUILDER_SUMMARY = `
<p>Pick a start, a distance and how much traffic you're comfortable with.
tribos draws the route, checks every road on it against your comfort level, and
shows each stretch that goes above it. Export to GPX, TCX or FIT for a Garmin,
Wahoo or other head unit. The route builder is free and needs no account.</p>`;

const COMFORT_LEVELS_HTML = `
<h2>Five comfort levels</h2>
<ul>
  <li><strong>1 · Calm</strong>: paths and the quietest streets.</li>
  <li><strong>2 · Easy</strong>: quiet roads and bike lanes.</li>
  <li><strong>3 · Steady</strong>: busier roads are fine when there's room for you.</li>
  <li><strong>4 · Confident</strong>: fast roads are fine with a shoulder.</li>
  <li><strong>5 · Direct</strong>: the most direct way on roads open to bikes.</li>
</ul>`;

const FEATURES_HTML = `
<h2>What's in tribos</h2>
<ul>
  <li><strong>Routes</strong>: describe the ride or draw it. Road, gravel or quiet lanes, shaped to the session, then exported as GPX, TCX or FIT for your head unit.</li>
  <li><strong>Calendar</strong>: pick a plan and it fills your calendar. Races and your own rides sit alongside it, and you can move anything.</li>
  <li><strong>Coach</strong>: ask it anything. It reads your real rides, moves sessions when your week changes and leaves a note saying why.</li>
  <li><strong>Sync</strong>: connect Strava, Garmin or Wahoo once. Every ride lands on its own, with power, heart rate and the route.</li>
  <li><strong>Progress</strong>: fitness, fatigue and form from the stress of each ride, plus power curves and the rides that moved them.</li>
  <li><strong>Garage</strong>: your bikes and their parts, with wear tracked from the miles you actually ride.</li>
</ul>`;

/** Every public page with its own static HTML. `path` '/' is the shell itself. */
export const PAGES = [
  {
    path: '/',
    file: 'index.html',
    title: 'tribos.studio · Free bike route builder for quieter roads',
    description:
      'Plan bike routes on roads you would actually ride. Pick your comfort with traffic and tribos checks every road on the route. Free, no account needed. Training plans, an AI coach and Strava, Garmin and Wahoo sync when you want them.',
    changefreq: 'weekly',
    priority: '1.0',
    body: `
<h1>Routes on roads you'd actually ride.</h1>
${ROUTE_BUILDER_SUMMARY}
<p><a href="/ride/new">Open the route builder</a> or <a href="/auth?mode=signup">create a free account</a> to save routes and sync your rides.</p>
${COMFORT_LEVELS_HTML}
${FEATURES_HTML}
<h2>How it fits together</h2>
<ol>
  <li><strong>Connect your rides.</strong> Link Strava, Garmin or Wahoo, and tribos learns what your fitness actually is.</li>
  <li><strong>Set a goal.</strong> A race, an event or just getting fitter. Pick a plan, or ask the coach to build the next few weeks around your life.</li>
  <li><strong>Ride today's session.</strong> Each morning tribos shows the workout, with one tap to build a route for it. Ride it, it syncs, and the plan adjusts.</li>
</ol>`,
  },
  {
    path: '/ride/new',
    file: 'seo/ride-new.html',
    title: 'Free bike route builder · Draw a route, check every road · tribos.studio',
    description:
      'Draw a road or gravel bike route and see the comfort class, traffic, speed limit and surface of every road on it. Export GPX, TCX or FIT. Free, no account needed.',
    changefreq: 'weekly',
    priority: '0.9',
    body: `
<h1>Free bike route builder</h1>
${ROUTE_BUILDER_SUMMARY}
<h2>Check every road</h2>
<p>Click any stretch of the route to see why it's there: the road's name, its
comfort class, traffic, speed limit, surface and traffic stress. A comfort
strip shows the whole route mile by mile: within your comfort, above it, or not
mapped well enough to say.</p>
${COMFORT_LEVELS_HTML}
<h2>Also in the builder</h2>
<ul>
  <li>Road, gravel and running routes, drawn by hand or described to the AI route builder.</li>
  <li>Elevation profile with climbs, and a surface, gradient and traffic-stress overlay.</li>
  <li>Best wind: when to start, and which way round a loop, from the forecast.</li>
  <li>Split a long route into days, with places to stay near each stop.</li>
  <li>Lay a structured workout onto the route to see where each interval falls.</li>
</ul>`,
  },
  {
    path: '/learn/metrics',
    file: 'seo/learn-metrics.html',
    title: 'Cycling training metrics calculator · tribos.studio',
    description:
      'Try three cycling training metrics with your own numbers: Execution Fidelity Index (EFI), Terrain-Weighted Load (TWL) and Time-Constrained Adaptation Score (TCAS).',
    changefreq: 'monthly',
    priority: '0.5',
    body: `
<h1>Training metrics calculator</h1>
<p>Try the training metrics tribos uses, with your own numbers:</p>
<ul>
  <li><strong>Execution Fidelity Index (EFI)</strong>: how faithfully you execute planned workouts. Volume accuracy, intensity zone matching and session consistency in one 0–100 score.</li>
  <li><strong>Terrain-Weighted Load (TWL)</strong>: ride stress adjusted for climbing rate, gradient variability and altitude, the cost that terrain-blind load scores miss.</li>
  <li><strong>Time-Constrained Adaptation Score (TCAS)</strong>: how efficiently you turn the training hours you have into real fitness.</li>
</ul>`,
  },
  {
    path: '/support',
    file: 'seo/support.html',
    title: 'Support · tribos.studio',
    description:
      'Get help with tribos.studio: account access, Strava, Garmin, Wahoo and COROS connections, and technical support.',
    changefreq: 'monthly',
    priority: '0.4',
    body: `
<h1>Support</h1>
<p>Help with your tribos.studio account, connecting Strava, Garmin, Wahoo or COROS, and anything that isn't working.</p>`,
  },
  {
    path: '/privacy',
    file: 'seo/privacy.html',
    title: 'Privacy Policy · tribos.studio',
    description:
      'How tribos.studio collects, uses and protects your personal information and ride data.',
    changefreq: 'monthly',
    priority: '0.3',
    body: `
<h1>Privacy Policy</h1>
<p>How tribos.studio collects, uses and protects your personal information and ride data.</p>`,
  },
  {
    path: '/terms',
    file: 'seo/terms.html',
    title: 'Terms of Service · tribos.studio',
    description:
      'The terms of service for tribos.studio, including account use and your responsibilities.',
    changefreq: 'monthly',
    priority: '0.3',
    body: `
<h1>Terms of Service</h1>
<p>The terms for using tribos.studio, including account use and your responsibilities.</p>`,
  },
];

/** Links every static page carries, so a crawler can find the rest of the site. */
export const NAV_LINKS = [
  ['/', 'Home'],
  ['/ride/new', 'Route builder'],
  ['/learn/metrics', 'Training metrics'],
  ['/support', 'Support'],
  ['/privacy', 'Privacy'],
  ['/terms', 'Terms'],
];

/** Site-wide JSON-LD. No ratings or reviews: we have none to show. */
export function siteJsonLd() {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': `${SITE}/#organization`,
        name: 'tribos.studio',
        url: `${SITE}/`,
        logo: `${SITE}/tribos-logo.png`,
      },
      {
        '@type': 'WebSite',
        '@id': `${SITE}/#website`,
        name: 'tribos.studio',
        url: `${SITE}/`,
        publisher: { '@id': `${SITE}/#organization` },
      },
      {
        '@type': 'WebApplication',
        '@id': `${SITE}/#app`,
        name: 'tribos.studio',
        url: `${SITE}/`,
        applicationCategory: 'SportsApplication',
        operatingSystem: 'Web',
        description:
          'A bike route builder that checks every road against how much traffic you are comfortable with, plus training plans, an AI coach and Strava, Garmin and Wahoo sync.',
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
        featureList: [
          'Bike route builder with a comfort check on every road',
          'Five comfort levels from Calm to Direct',
          'GPX, TCX and FIT export',
          'AI route generation',
          'Training calendar and plans',
          'AI coach that reads your rides',
          'Strava, Garmin and Wahoo sync',
          'Bike and component wear tracking',
        ],
        image: OG_IMAGE,
        publisher: { '@id': `${SITE}/#organization` },
      },
    ],
  };
}

/** One page's entry, for app code that wants the same title and description. */
export function pageFor(path) {
  return PAGES.find((p) => p.path === path);
}
