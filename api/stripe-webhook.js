// Vercel API Route: POST /api/stripe-webhook
// Verifies Stripe webhook signatures against raw request bytes and keeps
// public.user_entitlements in sync with Stripe subscription lifecycle events.

import { getSupabaseAdmin } from './utils/supabaseAdmin.js';
import { getStripeClient } from './utils/stripeClient.js';
import { captureServerError, flushServerSentry } from './utils/serverSentry.js';

export const config = {
  api: {
    bodyParser: false,
  },
};

function readRawBody(req) {
  if (typeof req.rawBody === 'string' || Buffer.isBuffer(req.rawBody)) {
    return Promise.resolve(Buffer.isBuffer(req.rawBody) ? req.rawBody : Buffer.from(req.rawBody, 'utf8'));
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

const VALID_DB_STATUSES = new Set(['active', 'trialing', 'past_due', 'canceled', 'incomplete']);
const ACTIVE_COACHED_STATUSES = new Set(['active', 'trialing', 'past_due']);

export function normalizeStripeStatus(stripeStatus) {
  if (VALID_DB_STATUSES.has(stripeStatus)) return stripeStatus;
  if (stripeStatus === 'unpaid' || stripeStatus === 'incomplete_expired' || stripeStatus === 'paused') {
    return 'canceled';
  }
  return 'incomplete';
}

export function extractPeriodEndIso(subscription) {
  const unix = subscription?.current_period_end
    ?? subscription?.items?.data?.[0]?.current_period_end
    ?? null;
  if (!unix || !Number.isFinite(Number(unix))) return null;
  return new Date(Number(unix) * 1000).toISOString();
}

export function extractBillingInterval(subscription) {
  const interval = subscription?.items?.data?.[0]?.price?.recurring?.interval
    ?? subscription?.plan?.interval
    ?? null;
  return interval === 'year' ? 'year' : interval === 'month' ? 'month' : null;
}

async function resolveUserId(supabase, { metadataUserId, clientReferenceId, customerId, subscriptionId }) {
  if (metadataUserId) return metadataUserId;
  if (clientReferenceId) return clientReferenceId;

  if (subscriptionId) {
    const { data } = await supabase
      .from('user_entitlements')
      .select('user_id')
      .eq('stripe_subscription_id', subscriptionId)
      .maybeSingle();
    if (data?.user_id) return data.user_id;
  }

  if (customerId) {
    const { data } = await supabase
      .from('user_entitlements')
      .select('user_id')
      .eq('stripe_customer_id', customerId)
      .maybeSingle();
    if (data?.user_id) return data.user_id;
  }

  return null;
}

export async function processStripeEvent(event, { stripe, supabase }) {
  const obj = event.data?.object || {};

  if (event.type === 'checkout.session.completed') {
    if (obj.mode && obj.mode !== 'subscription') {
      return { ignored: true };
    }
    const customerId = typeof obj.customer === 'string' ? obj.customer : obj.customer?.id || null;
    const subscriptionId = typeof obj.subscription === 'string' ? obj.subscription : obj.subscription?.id || null;
    const userId = await resolveUserId(supabase, {
      metadataUserId: obj.metadata?.user_id,
      clientReferenceId: obj.client_reference_id,
      customerId,
      subscriptionId,
    });
    if (!userId) {
      console.warn('[stripe-webhook] checkout.session.completed missing user_id', obj.id);
      return { ignored: true };
    }

    let sub = null;
    if (subscriptionId && stripe?.subscriptions?.retrieve) {
      try {
        sub = await stripe.subscriptions.retrieve(subscriptionId);
      } catch (err) {
        console.warn('[stripe-webhook] Could not retrieve subscription on checkout:', err?.message);
      }
    }

    const status = sub ? normalizeStripeStatus(sub.status) : 'active';
    const interval = sub
      ? extractBillingInterval(sub)
      : (obj.metadata?.billing_interval === 'year' ? 'year' : 'month');
    const priceId = sub?.items?.data?.[0]?.price?.id || null;

    const { error } = await supabase
      .from('user_entitlements')
      .upsert(
        {
          user_id: userId,
          tier: ACTIVE_COACHED_STATUSES.has(status) ? 'coached' : 'free',
          status,
          billing_interval: interval,
          stripe_customer_id: customerId,
          stripe_subscription_id: subscriptionId,
          stripe_price_id: priceId,
          current_period_end: sub ? extractPeriodEndIso(sub) : null,
          cancel_at_period_end: Boolean(sub?.cancel_at_period_end),
        },
        { onConflict: 'user_id' }
      );
    if (error) throw error;
    return { handled: true, userId, status };
  }

  if (event.type === 'customer.subscription.created' || event.type === 'customer.subscription.updated') {
    const customerId = typeof obj.customer === 'string' ? obj.customer : obj.customer?.id || null;
    const subscriptionId = obj.id || null;
    const userId = await resolveUserId(supabase, {
      metadataUserId: obj.metadata?.user_id,
      customerId,
      subscriptionId,
    });
    if (!userId) {
      console.warn(`[stripe-webhook] ${event.type} could not map to a user`, subscriptionId);
      return { ignored: true };
    }

    const status = normalizeStripeStatus(obj.status);
    const { error } = await supabase
      .from('user_entitlements')
      .upsert(
        {
          user_id: userId,
          tier: ACTIVE_COACHED_STATUSES.has(status) ? 'coached' : 'free',
          status,
          billing_interval: extractBillingInterval(obj),
          stripe_customer_id: customerId,
          stripe_subscription_id: subscriptionId,
          stripe_price_id: obj.items?.data?.[0]?.price?.id || null,
          current_period_end: extractPeriodEndIso(obj),
          cancel_at_period_end: Boolean(obj.cancel_at_period_end),
        },
        { onConflict: 'user_id' }
      );
    if (error) throw error;
    return { handled: true, userId, status };
  }

  if (event.type === 'customer.subscription.deleted') {
    const customerId = typeof obj.customer === 'string' ? obj.customer : obj.customer?.id || null;
    const subscriptionId = obj.id || null;
    const userId = await resolveUserId(supabase, {
      metadataUserId: obj.metadata?.user_id,
      customerId,
      subscriptionId,
    });
    if (!userId) {
      console.warn('[stripe-webhook] customer.subscription.deleted could not map to a user', subscriptionId);
      return { ignored: true };
    }

    const { error } = await supabase
      .from('user_entitlements')
      .upsert(
        {
          user_id: userId,
          tier: 'free',
          status: 'canceled',
          stripe_customer_id: customerId,
          stripe_subscription_id: subscriptionId,
          cancel_at_period_end: false,
          current_period_end: extractPeriodEndIso(obj),
        },
        { onConflict: 'user_id' }
      );
    if (error) throw error;
    return { handled: true, userId, status: 'canceled' };
  }

  if (event.type === 'invoice.payment_failed') {
    const customerId = typeof obj.customer === 'string' ? obj.customer : obj.customer?.id || null;
    const subscriptionId = typeof obj.subscription === 'string' ? obj.subscription : obj.subscription?.id || null;
    const userId = await resolveUserId(supabase, { customerId, subscriptionId });
    if (!userId) return { ignored: true };

    const { error } = await supabase
      .from('user_entitlements')
      .update({ status: 'past_due' })
      .eq('user_id', userId);
    if (error) throw error;
    return { handled: true, userId, status: 'past_due' };
  }

  return { ignored: true };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const stripe = getStripeClient();
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!stripe || !webhookSecret) {
    console.error('[stripe-webhook] Stripe or STRIPE_WEBHOOK_SECRET not configured');
    return res.status(503).json({ error: 'Stripe webhook not configured' });
  }

  const signature = req.headers['stripe-signature'];
  if (!signature) {
    return res.status(400).json({ error: 'Missing stripe-signature header' });
  }

  let event;
  try {
    const rawBody = await readRawBody(req);
    event = stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
  } catch (err) {
    console.error('[stripe-webhook] Signature verification failed:', err?.message || err);
    return res.status(400).json({ error: 'Invalid Stripe webhook signature' });
  }

  try {
    const supabase = getSupabaseAdmin();
    const result = await processStripeEvent(event, { stripe, supabase });
    return res.status(200).json({ received: true, ...result });
  } catch (err) {
    captureServerError(err, {
      tag: 'billing.stripe_webhook_failed',
      extra: { eventType: event?.type || null, eventId: event?.id || null },
    });
    await flushServerSentry(1500);
    return res.status(500).json({ error: 'Webhook processing failed' });
  }
}
