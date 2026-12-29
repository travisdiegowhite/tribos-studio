// Shared Stripe SDK singleton and price resolution for Tribos billing endpoints.

import Stripe from 'stripe';

let stripeSingleton = null;

export function getStripeClient() {
  const secretKey = process.env.STRIPE_SECRET_KEY;
  if (!secretKey) return null;

  if (!stripeSingleton) {
    stripeSingleton = new Stripe(secretKey);
  }
  return stripeSingleton;
}

/**
 * Resolve the Stripe Price ID for the requested billing interval, honoring
 * the grandfathered $4/month beta price when applicable.
 */
export function resolveCoachedPriceId({ interval = 'month', isGrandfatheredBeta = false } = {}) {
  if (interval === 'year') {
    return process.env.STRIPE_PRICE_COACHED_ANNUAL || null;
  }
  if (isGrandfatheredBeta && process.env.STRIPE_PRICE_COACHED_BETA_MONTHLY) {
    return process.env.STRIPE_PRICE_COACHED_BETA_MONTHLY;
  }
  return process.env.STRIPE_PRICE_COACHED_MONTHLY || null;
}

/**
 * Resolve the canonical app origin for Stripe Checkout & Portal return URLs.
 * Restricts return paths to relative app routes so open redirects are impossible.
 */
export function buildSafeReturnUrl(req, returnPath = '/settings') {
  const configured = process.env.APP_URL || process.env.VITE_APP_URL;
  const originHeader = req.headers?.origin;
  const allowedOrigin = (
    originHeader
    && (
      originHeader === 'https://tribos.studio'
      || originHeader === 'https://www.tribos.studio'
      || /^https?:\/\/localhost(:\d+)?$/.test(originHeader)
      || /^https:\/\/[a-z0-9-]+-[a-z0-9-]+\.vercel\.app$/.test(originHeader)
    )
  ) ? originHeader : null;

  const base = (allowedOrigin || configured || 'https://tribos.studio').replace(/\/+$/, '');
  const safePath = (typeof returnPath === 'string' && returnPath.startsWith('/') && !returnPath.startsWith('//'))
    ? returnPath
    : '/settings';

  return `${base}${safePath}`;
}
