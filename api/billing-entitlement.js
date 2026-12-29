// Vercel API Route: GET /api/billing-entitlement
// Returns the authenticated user's current tier, billing status, beta flag,
// and whether server billing gates are currently enforced.

import { setupCors } from './utils/cors.js';
import { requireAuth } from './utils/auth.js';
import { getUserEntitlement } from './utils/entitlements.js';

export default async function handler(req, res) {
  if (setupCors(req, res)) {
    return;
  }

  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const user = await requireAuth(req, res);
  if (!user) return;

  const entitlement = await getUserEntitlement(user.id);

  return res.status(200).json({
    tier: entitlement.tier,
    status: entitlement.status,
    isCoached: entitlement.isCoached,
    isGrandfatheredBeta: entitlement.isGrandfatheredBeta,
    billingInterval: entitlement.billingInterval,
    currentPeriodEnd: entitlement.currentPeriodEnd,
    cancelAtPeriodEnd: entitlement.cancelAtPeriodEnd,
    trialEndsAt: entitlement.trialEndsAt,
    trialActive: entitlement.trialActive,
    hasStripeCustomer: Boolean(entitlement.stripeCustomerId),
    enforcementEnabled: entitlement.enforcementEnabled,
    pricingConfigured: entitlement.pricingConfigured,
  });
}
