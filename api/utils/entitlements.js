// Server-side entitlement lookup & feature gating for Tribos Coached tier.
//
// Feature-flagged via ENFORCE_BILLING_GATES=true (defaults to false).
// When ENFORCE_BILLING_GATES is unset or !== 'true', requireEntitlement()
// never blocks requests so Phase 1 can deploy safely before Stripe prices
// are configured and beta users are grandfathered.

import { getSupabaseAdmin } from './supabaseAdmin.js';

const ACTIVE_SUBSCRIPTION_STATUSES = new Set(['active', 'trialing', 'past_due']);

export function isBillingEnforcementEnabled() {
  return process.env.ENFORCE_BILLING_GATES === 'true';
}

export function isStripeConfigured() {
  return Boolean(
    process.env.STRIPE_SECRET_KEY
    && process.env.STRIPE_PRICE_COACHED_MONTHLY
  );
}

/**
 * Derive normalized entitlement flags from a raw user_entitlements row.
 */
export function computeEffectiveEntitlement(row, now = new Date()) {
  const tier = row?.tier === 'coached' ? 'coached' : 'free';
  const status = row?.status || 'active';
  const trialEndsAt = row?.trial_ends_at || null;
  const trialActive = Boolean(trialEndsAt && new Date(trialEndsAt).getTime() > now.getTime());
  const paidActive = tier === 'coached' && ACTIVE_SUBSCRIPTION_STATUSES.has(status);
  const isCoached = paidActive || trialActive;

  return {
    tier: isCoached ? 'coached' : 'free',
    rawTier: tier,
    status,
    isCoached,
    isGrandfatheredBeta: Boolean(row?.is_grandfathered_beta),
    billingInterval: row?.billing_interval || null,
    stripeCustomerId: row?.stripe_customer_id || null,
    stripeSubscriptionId: row?.stripe_subscription_id || null,
    currentPeriodEnd: row?.current_period_end || null,
    cancelAtPeriodEnd: Boolean(row?.cancel_at_period_end),
    trialEndsAt,
    trialActive,
    enforcementEnabled: isBillingEnforcementEnabled(),
    pricingConfigured: isStripeConfigured(),
  };
}

/**
 * Fetch a user's entitlement from public.user_entitlements.
 * Missing rows (or pre-migration environments while gates are off) resolve cleanly
 * to the default free entitlement.
 */
export async function getUserEntitlement(userId, supabase = null) {
  if (!userId) {
    return computeEffectiveEntitlement(null);
  }

  const db = supabase || getSupabaseAdmin();
  try {
    const { data, error } = await db
      .from('user_entitlements')
      .select(
        'tier, status, billing_interval, stripe_customer_id, stripe_subscription_id, '
        + 'stripe_price_id, current_period_end, cancel_at_period_end, trial_ends_at, is_grandfathered_beta'
      )
      .eq('user_id', userId)
      .maybeSingle();

    if (error) {
      // 42P01 / PGRST205: table not yet migrated in this environment.
      if (error.code !== '42P01' && error.code !== 'PGRST205') {
        console.warn('[entitlements] lookup failed (defaulting to free):', error.message || error.code);
      }
      return computeEffectiveEntitlement(null);
    }

    return computeEffectiveEntitlement(data || null);
  } catch (err) {
    console.warn('[entitlements] unexpected error (defaulting to free):', err?.message || err);
    return computeEffectiveEntitlement(null);
  }
}

/**
 * Enforce Coached entitlement on a server endpoint.
 *
 * When ENFORCE_BILLING_GATES !== 'true', always allows the request and returns
 * the user's entitlement object (useful for tier-aware AI quota limits).
 * When enabled and the user is not Coached, responds 402 and returns null.
 */
export async function requireEntitlement(req, res, userId, feature = 'coach', supabase = null) {
  const entitlement = await getUserEntitlement(userId, supabase);

  if (!isBillingEnforcementEnabled() || entitlement.isCoached) {
    return entitlement;
  }

  res.status(402).json({
    success: false,
    code: 'UPGRADE_REQUIRED',
    feature,
    upgradeUrl: '/pricing',
    error: 'This feature is part of Tribos Coached ($5/month or $49/year). Upgrade to unlock AI coaching and structured training plans.',
  });
  return null;
}
