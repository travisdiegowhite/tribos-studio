-- Migration 149: User billing entitlements for Tribos Coached tier
--
-- Single source of truth for subscription status, Stripe customer/subscription
-- mapping, trial windows, and grandfathered beta pricing eligibility.
-- Writes happen exclusively server-side via SUPABASE_SERVICE_KEY (Stripe
-- webhooks, checkout customer bootstrap, admin beta seed). Authenticated
-- clients have read-only access to their own row via RLS.

CREATE TABLE IF NOT EXISTS public.user_entitlements (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  tier TEXT NOT NULL DEFAULT 'free' CHECK (tier IN ('free', 'coached')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'trialing', 'past_due', 'canceled', 'incomplete')),
  billing_interval TEXT CHECK (billing_interval IN ('month', 'year')),
  stripe_customer_id TEXT UNIQUE,
  stripe_subscription_id TEXT UNIQUE,
  stripe_price_id TEXT,
  current_period_end TIMESTAMPTZ,
  cancel_at_period_end BOOLEAN NOT NULL DEFAULT FALSE,
  trial_ends_at TIMESTAMPTZ,
  is_grandfathered_beta BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE public.user_entitlements IS
  'Subscription tier, Stripe IDs, trial window, and grandfathered beta flag per user. Server-managed via Stripe webhooks.';

CREATE INDEX IF NOT EXISTS idx_user_entitlements_active_coached
  ON public.user_entitlements (user_id)
  WHERE tier = 'coached' AND status IN ('active', 'trialing', 'past_due');

CREATE OR REPLACE FUNCTION public.touch_user_entitlements_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_user_entitlements_updated_at ON public.user_entitlements;
CREATE TRIGGER trg_user_entitlements_updated_at
  BEFORE UPDATE ON public.user_entitlements
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_user_entitlements_updated_at();

ALTER TABLE public.user_entitlements ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.user_entitlements FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.user_entitlements FROM authenticated;
GRANT SELECT ON public.user_entitlements TO authenticated;

DROP POLICY IF EXISTS "Users can view own entitlement" ON public.user_entitlements;
CREATE POLICY "Users can view own entitlement"
  ON public.user_entitlements
  FOR SELECT
  TO authenticated
  USING ((SELECT auth.uid()) = user_id);
