// Vercel API Route: POST /api/billing-portal
// Opens a Stripe Billing Portal session for an authenticated user to manage
// payment methods, switch intervals, download invoices, or cancel.

import { setupCors } from './utils/cors.js';
import { requireAuth } from './utils/auth.js';
import { rateLimitByUser } from './utils/rateLimit.js';
import { getUserEntitlement } from './utils/entitlements.js';
import { getStripeClient, buildSafeReturnUrl } from './utils/stripeClient.js';
import { withApiObservability } from './utils/serverSentry.js';

async function billingPortalHandler(req, res) {
  if (setupCors(req, res)) {
    return;
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const user = await requireAuth(req, res);
  if (!user) return;

  const rateLimited = await rateLimitByUser(req, res, user.id, 'billing-portal', 10, 15);
  if (rateLimited) return;

  const stripe = getStripeClient();
  if (!stripe) {
    return res.status(503).json({
      error: 'Billing portal is not configured yet.',
      code: 'BILLING_NOT_CONFIGURED',
    });
  }

  try {
    const entitlement = await getUserEntitlement(user.id);
    if (!entitlement.stripeCustomerId) {
      return res.status(404).json({
        error: 'No billing account found yet. Subscribe first to manage billing.',
        code: 'NO_CUSTOMER',
      });
    }

    const returnPath = req.body?.returnPath || '/settings';
    const portalSession = await stripe.billingPortal.sessions.create({
      customer: entitlement.stripeCustomerId,
      return_url: buildSafeReturnUrl(req, returnPath),
    });

    return res.status(200).json({ url: portalSession.url });
  } catch (err) {
    console.error('[billing-portal] Error creating portal session:', err?.message || err);
    return res.status(500).json({
      error: 'Could not open billing portal. Please try again.',
    });
  }
}

export default withApiObservability('billing.portal', billingPortalHandler);
