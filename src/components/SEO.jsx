import { Helmet } from '@dr.pogodin/react-helmet';
import PropTypes from 'prop-types';
import { OG_IMAGE, SITE, pageFor, siteJsonLd } from '../../scripts/seo/site.mjs';

export { pageFor };

/**
 * SEO component for managing meta tags, OpenGraph, Twitter Cards, and structured data
 * Optimized for cycling training platform with focus on organic search and social sharing
 */
export default function SEO({
  title = 'tribos.studio · Free bike route builder for quieter roads',
  description = 'Plan bike routes on roads you would actually ride. Pick your comfort with traffic and tribos checks every road on the route. Free, no account needed.',
  keywords = 'cycling training app, cycling routes, bike training planner, cycling analytics, strava sync, garmin connect, cycling performance',
  image = OG_IMAGE,
  url = `${SITE}/`,
  type = 'website',
  structuredData = null,
  noindex = false,
}) {
  const siteName = 'tribos.studio';
  const twitterHandle = '@tribosstudio'; // Update with actual handle if available

  return (
    <Helmet>
      {/* Primary Meta Tags */}
      <title>{title}</title>
      <meta name="title" content={title} />
      <meta name="description" content={description} />
      <meta name="keywords" content={keywords} />
      {noindex && <meta name="robots" content="noindex, nofollow" />}

      {/* Canonical URL (none on noindex pages: a 404 or an embed is not a
          copy of the home page) */}
      {!noindex && <link rel="canonical" href={url} />}

      {/* OpenGraph / Facebook / LinkedIn */}
      <meta property="og:type" content={type} />
      <meta property="og:url" content={url} />
      <meta property="og:title" content={title} />
      <meta property="og:description" content={description} />
      <meta property="og:image" content={image} />
      <meta property="og:site_name" content={siteName} />
      <meta property="og:locale" content="en_US" />

      {/* Twitter / X */}
      <meta property="twitter:card" content="summary_large_image" />
      <meta property="twitter:url" content={url} />
      <meta property="twitter:title" content={title} />
      <meta property="twitter:description" content={description} />
      <meta property="twitter:image" content={image} />
      {twitterHandle && <meta property="twitter:site" content={twitterHandle} />}

      {/* Instagram / Threads Meta Tags */}
      <meta property="og:image:width" content="1200" />
      <meta property="og:image:height" content="630" />
      <meta property="og:image:alt" content={title} />

      {/* Structured Data (JSON-LD) */}
      {structuredData && (
        <script type="application/ld+json">
          {JSON.stringify(structuredData)}
        </script>
      )}
    </Helmet>
  );
}

SEO.propTypes = {
  title: PropTypes.string,
  description: PropTypes.string,
  keywords: PropTypes.string,
  image: PropTypes.string,
  url: PropTypes.string,
  type: PropTypes.string,
  structuredData: PropTypes.object,
  noindex: PropTypes.bool,
};

/**
 * Site-wide structured data (Organization, WebSite, WebApplication). The one
 * copy lives in scripts/seo/site.mjs so the static pages crawlers read and the
 * rendered app say the same thing. It carries no ratings or reviews: putting
 * made-up ones here (as an earlier version did) risks a Google manual action.
 */
export function getSiteSchema() {
  return siteJsonLd();
}

/**
 * Helper function to generate breadcrumb structured data
 */
export function getBreadcrumbSchema(items) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: item.url,
    })),
  };
}
