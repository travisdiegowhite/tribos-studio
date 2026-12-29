import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const constructEvent = vi.fn();
const retrieveSubscription = vi.fn();
const upsertMock = vi.fn();
const updateEqMock = vi.fn();
const lookupMaybeSingle = vi.fn();

vi.mock('./utils/stripeClient.js', () => ({
  getStripeClient: () => ({
    webhooks: { constructEvent },
    subscriptions: { retrieve: retrieveSubscription },
  }),
}));

vi.mock('./utils/supabaseAdmin.js', () => ({
  getSupabaseAdmin: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: lookupMaybeSingle,
        }),
      }),
      upsert: upsertMock,
      update: (vals) => ({
        eq: (col, val) => updateEqMock(vals, col, val),
      }),
    }),
  }),
}));

const webhookMod = await import('./stripe-webhook.js');
const handler = webhookMod.default;
const { processStripeEvent, normalizeStripeStatus } = webhookMod;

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

describe('stripe-webhook handler', () => {
  const prevSecret = process.env.STRIPE_WEBHOOK_SECRET;

  beforeEach(() => {
    process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test_123';
    constructEvent.mockReset();
    retrieveSubscription.mockReset();
    upsertMock.mockReset().mockResolvedValue({ error: null });
    updateEqMock.mockReset().mockResolvedValue({ error: null });
    lookupMaybeSingle.mockReset().mockResolvedValue({ data: null, error: null });
  });

  afterEach(() => {
    if (prevSecret === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
    else process.env.STRIPE_WEBHOOK_SECRET = prevSecret;
  });

  it('rejects non-POST with 405', async () => {
    const res = makeRes();
    await handler({ method: 'GET', headers: {} }, res);
    expect(res.statusCode).toBe(405);
  });

  it('rejects requests without stripe-signature header', async () => {
    const res = makeRes();
    await handler({ method: 'POST', headers: {}, rawBody: '{}' }, res);
    expect(res.statusCode).toBe(400);
  });

  it('rejects invalid Stripe webhook signatures with 400', async () => {
    constructEvent.mockImplementationOnce(() => {
      throw new Error('No signatures found matching the expected signature');
    });
    const res = makeRes();
    await handler(
      { method: 'POST', headers: { 'stripe-signature': 't=1,v1=bad' }, rawBody: '{}' },
      res
    );
    expect(res.statusCode).toBe(400);
    expect(upsertMock).not.toHaveBeenCalled();
  });

  it('activates coached tier on checkout.session.completed', async () => {
    retrieveSubscription.mockResolvedValueOnce({
      id: 'sub_123',
      status: 'active',
      cancel_at_period_end: false,
      items: {
        data: [
          {
            current_period_end: 1800000000,
            price: { id: 'price_monthly', recurring: { interval: 'month' } },
          },
        ],
      },
    });
    constructEvent.mockReturnValueOnce({
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_123',
          mode: 'subscription',
          customer: 'cus_123',
          subscription: 'sub_123',
          client_reference_id: 'user-abc',
          metadata: { user_id: 'user-abc', billing_interval: 'month' },
        },
      },
    });

    const res = makeRes();
    await handler(
      { method: 'POST', headers: { 'stripe-signature': 't=1,v1=ok' }, rawBody: '{}' },
      res
    );

    expect(res.statusCode).toBe(200);
    expect(upsertMock).toHaveBeenCalledTimes(1);
    const [row] = upsertMock.mock.calls[0];
    expect(row.user_id).toBe('user-abc');
    expect(row.tier).toBe('coached');
    expect(row.status).toBe('active');
    expect(row.billing_interval).toBe('month');
    expect(row.stripe_customer_id).toBe('cus_123');
    expect(row.stripe_subscription_id).toBe('sub_123');
  });

  it('downgrades user to free on customer.subscription.deleted', async () => {
    lookupMaybeSingle.mockResolvedValueOnce({ data: { user_id: 'user-del' }, error: null });
    const supabase = {
      from: () => ({
        select: () => ({ eq: () => ({ maybeSingle: lookupMaybeSingle }) }),
        upsert: upsertMock,
      }),
    };

    const result = await processStripeEvent(
      {
        type: 'customer.subscription.deleted',
        data: {
          object: {
            id: 'sub_old',
            customer: 'cus_old',
            status: 'canceled',
          },
        },
      },
      { stripe: {}, supabase }
    );

    expect(result).toEqual({ handled: true, userId: 'user-del', status: 'canceled' });
    const [row] = upsertMock.mock.calls[0];
    expect(row.tier).toBe('free');
    expect(row.status).toBe('canceled');
  });

  it('normalizes unpaid and paused Stripe statuses to canceled', () => {
    expect(normalizeStripeStatus('active')).toBe('active');
    expect(normalizeStripeStatus('past_due')).toBe('past_due');
    expect(normalizeStripeStatus('unpaid')).toBe('canceled');
    expect(normalizeStripeStatus('paused')).toBe('canceled');
  });
});
