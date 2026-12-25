#!/usr/bin/env node
/**
 * Seed grandfathered beta accounts in public.user_entitlements.
 *
 * Marks every existing auth.users account created before the cutoff date as
 * `is_grandfathered_beta = true` (qualifying them for the $4/month beta rate)
 * and optionally grants a transition trial window (`--trial-days=N`, default 30)
 * so existing beta riders experience zero disruption when ENFORCE_BILLING_GATES
 * is enabled.
 *
 * Dry-run by default. Pass `--apply` to write to Supabase.
 *
 * Usage:
 *   node scripts/seed-grandfathered-beta.mjs
 *   node scripts/seed-grandfathered-beta.mjs --cutoff=2026-06-01T00:00:00Z --trial-days=30 --apply
 */

import { createClient } from '@supabase/supabase-js';

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const cutoffArg = args.find((a) => a.startsWith('--cutoff='))?.split('=')[1];
const trialDaysArg = args.find((a) => a.startsWith('--trial-days='))?.split('=')[1];

const cutoffIso = cutoffArg || new Date().toISOString();
const cutoffMs = Date.parse(cutoffIso);
if (Number.isNaN(cutoffMs)) {
  console.error(`Invalid --cutoff ISO date: ${cutoffIso}`);
  process.exit(1);
}

const trialDays = trialDaysArg !== undefined ? Number(trialDaysArg) : 30;
if (!Number.isFinite(trialDays) || trialDays < 0 || trialDays > 365) {
  console.error(`Invalid --trial-days value (0..365): ${trialDaysArg}`);
  process.exit(1);
}

const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_KEY;
if (!supabaseUrl || !serviceKey) {
  console.error('Missing SUPABASE_URL (or VITE_SUPABASE_URL) and SUPABASE_SERVICE_KEY.');
  process.exit(1);
}

const supabase = createClient(supabaseUrl, serviceKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

async function listAllUsers() {
  const users = [];
  let page = 1;
  const perPage = 200;
  while (true) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage });
    if (error) throw error;
    const batch = data?.users || [];
    users.push(...batch);
    if (batch.length < perPage) break;
    page += 1;
  }
  return users;
}

async function main() {
  const allUsers = await listAllUsers();
  const eligible = allUsers.filter((u) => u.created_at && Date.parse(u.created_at) <= cutoffMs);
  const trialEndsAt = trialDays > 0
    ? new Date(Date.now() + trialDays * 24 * 60 * 60 * 1000).toISOString()
    : null;

  console.log(`Mode: ${apply ? 'APPLY' : 'DRY-RUN (pass --apply to write)'}`);
  console.log(`Cutoff: ${cutoffIso}`);
  console.log(`Total auth users: ${allUsers.length} | Eligible beta users: ${eligible.length}`);
  console.log(`Transition trial_ends_at: ${trialEndsAt || 'none'}`);

  if (!apply) {
    console.log('\nSample eligible users (first 10):');
    for (const u of eligible.slice(0, 10)) {
      console.log(`  - ${u.id} (${u.email || 'no-email'}, created ${u.created_at})`);
    }
    return;
  }

  let updated = 0;
  for (const user of eligible) {
    const { data: existing } = await supabase
      .from('user_entitlements')
      .select('user_id, trial_ends_at, tier')
      .eq('user_id', user.id)
      .maybeSingle();

    const row = {
      user_id: user.id,
      is_grandfathered_beta: true,
    };
    // Only set trial_ends_at if user does not already have an active paid tier
    // or a later trial end date.
    if (
      trialEndsAt
      && existing?.tier !== 'coached'
      && (!existing?.trial_ends_at || Date.parse(existing.trial_ends_at) < Date.parse(trialEndsAt))
    ) {
      row.trial_ends_at = trialEndsAt;
    }

    const { error } = await supabase
      .from('user_entitlements')
      .upsert(row, { onConflict: 'user_id' });

    if (error) {
      console.error(`Failed for ${user.id}:`, error.message);
    } else {
      updated += 1;
    }
  }

  console.log(`\nDone. Seeded ${updated}/${eligible.length} grandfathered beta entitlements.`);
}

main().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
