// Vercel API Route: POST /api/billing-checkout
// Creates a Stripe Checkout Session for the Tribos Coached subscription
// ($5/month standard, $49/year annual, or $4/month for grandfathered beta accounts).

import { setupCors } from './utils/cors.js';
import { requireAuth } from './utils/auth.js';
import { rateLimitByUser } from './utils/rateLimit.js';
import { getSupabaseAdmin } from './utils/supabaseAdmin.js';
import { getUserEntitlement } from './utils/entitlements.js';
import {
  getStripeClient,
  resolveCoachedPriceId,
  buildSafeReturnUrl,
} from './utils/stripeClient.js';
import { withApiObservability } from './utils/serverSentry.js';

async function billingCheckoutHandler(req, res) {
  if (setupCors(req, res)) {
    return;
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const user = await requireAuth(req, res);
  if (!user) return;

  const rateLimited = await rateLimitByUser(req, res, user.id, 'billing-checkout', 10, 15);
  if (rateLimited) return;

  const stripe = getStripeClient();
  if (!stripe) {
    return res.status(503).json({
      error: 'Billing checkout is not configured yet.',
      code: 'BILLING_NOT_CONFIGURED',
    });
  }

  try {
    const { interval = 'month', returnPath = '/settings' } = req.body || {};
    const normalizedInterval = interval === 'year' ? 'year' : 'month';

    const entitlement = await getUserEntitlement(user.id);
    const priceId = resolveCoachedPriceId({
      interval: normalizedInterval,
      isGrandfatheredBeta: entitlement.isGrandfatheredBeta,
    });

    if (!priceId) {
      return res.status(503).json({
        error: 'Selected billing plan is not configured yet.',
        code: 'PRICE_NOT_CONFIGURED',
      });
    }

    const supabase = getSupabaseAdmin();
    let customerId = entitlement.stripeCustomerId;

    if (!customerId) {
      const customer = await stripe.customers.create({
        email: user.email || undefined,
        metadata: { user_id: user.id },
      });
      customerId = customer.id;

      await supabase
        .from('user_entitlements')
        .upsert(
          {
            user_id: user.id,
            stripe_customer_id: customerId,
          },
          { onConflict: 'user_id' }
        );
    }

    const successUrl = buildSafeReturnUrl(req, `${returnPath}${returnPath.includes('?') ? '&' : '?'}billing=success`);
    const cancelUrl = buildSafeReturnUrl(req, `${returnPath}${returnPath.includes('?') ? '&' : '?'}billing=canceled`);

    const session = await stripe.checkout.sessions.create({
      mode: 'subscription',
      customer: customerId,
      client_reference_id: user.id,
      line_items: [{ price: priceId, quantity: 1 }],
      allow_promotion_codes: true,
      success_url: successUrl,
      cancel_url: cancelUrl,
      metadata: {
        user_id: user.id,
        billing_interval: normalizedInterval,
        grandfathered_beta: entitlement.isGrandfatheredBeta ? 'true' : 'false',
      },
      subscription_data: {
        metadata: {
          user_id: user.id,
        },
      },
    });

    return res.status(200).json({
      url: session.url,
      sessionId: session.id,
    });
  } catch (err) {
    console.error('[billing-checkout] Error creating checkout session:', err?.message || err);
    return res.status(500).json({
      error: 'Could not start checkout. Please try again.',
    });
  }
}

export default withApiObservability('billing.checkout', billingCheckoutHandler);
