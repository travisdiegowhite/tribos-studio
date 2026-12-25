import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext.jsx';

export interface BillingEntitlement {
  tier: 'free' | 'coached';
  status: 'active' | 'trialing' | 'past_due' | 'canceled' | 'incomplete';
  isCoached: boolean;
  isGrandfatheredBeta: boolean;
  billingInterval: 'month' | 'year' | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  trialEndsAt: string | null;
  trialActive: boolean;
  hasStripeCustomer: boolean;
  enforcementEnabled: boolean;
  pricingConfigured: boolean;
}

const DEFAULT_ENTITLEMENT: BillingEntitlement = {
  tier: 'free',
  status: 'active',
  isCoached: false,
  isGrandfatheredBeta: false,
  billingInterval: null,
  currentPeriodEnd: null,
  cancelAtPeriodEnd: false,
  trialEndsAt: null,
  trialActive: false,
  hasStripeCustomer: false,
  enforcementEnabled: false,
  pricingConfigured: false,
};

const entitlementCache = new Map<string, { data: BillingEntitlement; fetchedAt: number }>();
const CACHE_TTL_MS = 60_000;

async function getAccessToken(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  return data?.session?.access_token ?? null;
}

export function clearEntitlementCache(userId?: string) {
  if (userId) {
    entitlementCache.delete(userId);
  } else {
    entitlementCache.clear();
  }
}

export function useEntitlement() {
  const { user, isAuthenticated } = useAuth() as {
    user: { id: string } | null;
    isAuthenticated: boolean;
  };
  const userId = isAuthenticated ? user?.id ?? null : null;

  const cached = userId ? entitlementCache.get(userId) : undefined;
  const [entitlement, setEntitlement] = useState<BillingEntitlement>(
    cached?.data ?? DEFAULT_ENTITLEMENT
  );
  const [loading, setLoading] = useState<boolean>(Boolean(userId && !cached));
  const [checkoutLoading, setCheckoutLoading] = useState<boolean>(false);
  const [portalLoading, setPortalLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const fetchEntitlement = useCallback(async (force = false) => {
    if (!userId) {
      setEntitlement(DEFAULT_ENTITLEMENT);
      setLoading(false);
      return;
    }

    const hit = entitlementCache.get(userId);
    if (!force && hit && Date.now() - hit.fetchedAt < CACHE_TTL_MS) {
      setEntitlement(hit.data);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const token = await getAccessToken();
      if (!token) {
        setEntitlement(DEFAULT_ENTITLEMENT);
        return;
      }

      const res = await fetch('/api/billing-entitlement', {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        throw new Error(`Failed to load billing status (${res.status})`);
      }
      const data = (await res.json()) as BillingEntitlement;
      entitlementCache.set(userId, { data, fetchedAt: Date.now() });
      setEntitlement(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load billing status');
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    void fetchEntitlement(false);
  }, [fetchEntitlement]);

  const startCheckout = useCallback(
    async (interval: 'month' | 'year' = 'month', returnPath = '/settings') => {
      setCheckoutLoading(true);
      setError(null);
      try {
        const token = await getAccessToken();
        if (!token) {
          throw new Error('Sign in to start a Coached membership.');
        }

        const res = await fetch('/api/billing-checkout', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ interval, returnPath }),
        });

        const payload = await res.json().catch(() => ({}));
        if (!res.ok || !payload.url) {
          throw new Error(payload.error || 'Could not start checkout.');
        }

        window.location.assign(payload.url);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Could not start checkout.';
        setError(message);
        throw err;
      } finally {
        setCheckoutLoading(false);
      }
    },
    []
  );

  const openPortal = useCallback(async (returnPath = '/settings') => {
    setPortalLoading(true);
    setError(null);
    try {
      const token = await getAccessToken();
      if (!token) {
        throw new Error('Sign in to manage billing.');
      }

      const res = await fetch('/api/billing-portal', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ returnPath }),
      });

      const payload = await res.json().catch(() => ({}));
      if (!res.ok || !payload.url) {
        throw new Error(payload.error || 'Could not open billing portal.');
      }

      window.location.assign(payload.url);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not open billing portal.';
      setError(message);
      throw err;
    } finally {
      setPortalLoading(false);
    }
  }, []);

  const isLocked = entitlement.enforcementEnabled && !entitlement.isCoached;

  return {
    entitlement,
    loading,
    isCoached: entitlement.isCoached,
    enforcementEnabled: entitlement.enforcementEnabled,
    isLocked,
    checkoutLoading,
    portalLoading,
    error,
    startCheckout,
    openPortal,
    refresh: () => fetchEntitlement(true),
  };
}
