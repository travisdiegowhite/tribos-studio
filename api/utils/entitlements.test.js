import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  computeEffectiveEntitlement,
  getUserEntitlement,
  requireEntitlement,
  isBillingEnforcementEnabled,
} from './entitlements.js';

function makeRes() {
  return {
    statusCode: 0,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

function makeSupabase(row, error = null) {
  return {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: row, error }),
        }),
      }),
    }),
  };
}

describe('computeEffectiveEntitlement', () => {
  const now = new Date('2026-06-15T12:00:00Z');

  it('defaults to free when no row exists', () => {
    const ent = computeEffectiveEntitlement(null, now);
    expect(ent.tier).toBe('free');
    expect(ent.isCoached).toBe(false);
    expect(ent.isGrandfatheredBeta).toBe(false);
  });

  it('treats active, trialing, and past_due coached rows as isCoached', () => {
    for (const status of ['active', 'trialing', 'past_due']) {
      const ent = computeEffectiveEntitlement({ tier: 'coached', status }, now);
      expect(ent.isCoached).toBe(true);
      expect(ent.tier).toBe('coached');
    }
  });

  it('treats canceled coached rows as free when trial is expired', () => {
    const ent = computeEffectiveEntitlement(
      { tier: 'coached', status: 'canceled', trial_ends_at: '2026-06-01T00:00:00Z' },
      now
    );
    expect(ent.isCoached).toBe(false);
    expect(ent.tier).toBe('free');
  });

  it('grants coached access during an active beta transition trial', () => {
    const ent = computeEffectiveEntitlement(
      {
        tier: 'free',
        status: 'active',
        is_grandfathered_beta: true,
        trial_ends_at: '2026-07-01T00:00:00Z',
      },
      now
    );
    expect(ent.isCoached).toBe(true);
    expect(ent.trialActive).toBe(true);
    expect(ent.isGrandfatheredBeta).toBe(true);
  });
});

describe('requireEntitlement', () => {
  const prevEnforce = process.env.ENFORCE_BILLING_GATES;

  beforeEach(() => {
    delete process.env.ENFORCE_BILLING_GATES;
  });

  afterEach(() => {
    if (prevEnforce === undefined) delete process.env.ENFORCE_BILLING_GATES;
    else process.env.ENFORCE_BILLING_GATES = prevEnforce;
  });

  it('defaults ENFORCE_BILLING_GATES to false and lets free users through', async () => {
    expect(isBillingEnforcementEnabled()).toBe(false);
    const res = makeRes();
    const ent = await requireEntitlement({}, res, 'user-1', 'coach', makeSupabase(null));
    expect(ent).not.toBeNull();
    expect(ent.isCoached).toBe(false);
    expect(res.statusCode).toBe(0);
  });

  it('blocks free users with 402 UPGRADE_REQUIRED when ENFORCE_BILLING_GATES=true', async () => {
    process.env.ENFORCE_BILLING_GATES = 'true';
    const res = makeRes();
    const ent = await requireEntitlement({}, res, 'user-1', 'coach', makeSupabase(null));
    expect(ent).toBeNull();
    expect(res.statusCode).toBe(402);
    expect(res.body.code).toBe('UPGRADE_REQUIRED');
    expect(res.body.upgradeUrl).toBe('/pricing');
  });

  it('allows coached users through when ENFORCE_BILLING_GATES=true', async () => {
    process.env.ENFORCE_BILLING_GATES = 'true';
    const res = makeRes();
    const ent = await requireEntitlement(
      {},
      res,
      'user-2',
      'coach',
      makeSupabase({ tier: 'coached', status: 'active', billing_interval: 'year' })
    );
    expect(ent).not.toBeNull();
    expect(ent.isCoached).toBe(true);
    expect(res.statusCode).toBe(0);
  });

  it('fails soft to free if the table does not exist yet', async () => {
    const ent = await getUserEntitlement('user-3', makeSupabase(null, { code: '42P01', message: 'missing' }));
    expect(ent.tier).toBe('free');
    expect(ent.isCoached).toBe(false);
  });
});
