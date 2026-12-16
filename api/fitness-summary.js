// Vercel API Route: Fitness Language Layer — AI Summary Generation
// Generates plain-language fitness summaries using Claude Haiku
// Cached in fitness_summaries table with 4-hour TTL

import { createClaudeClient } from './utils/claudeClient.js';
import { MODELS } from './utils/claudeModels.js';
import { getSupabaseAdmin } from './utils/supabaseAdmin.js';
import { setupCors } from './utils/cors.js';
import { enforceAiQuota } from './utils/aiQuota.js';
import { rejectWithoutAiConsent } from './utils/aiConsent.js';
import { assembleFitnessContext, buildCacheKey, formatDateInTz } from './utils/assembleFitnessContext.js';
import { buildCoachVoiceRules } from './utils/coachVoiceRules.js';

// Cached summaries are served for at most this long even when the cache key
// still matches. The key itself also carries the athlete-local date, so a new
// day always regenerates regardless of this TTL.
const SUMMARY_CACHE_TTL_MS = 4 * 60 * 60 * 1000;

const supabase = getSupabaseAdmin();

const claude = createClaudeClient({
  apiKey: process.env.ANTHROPIC_API_KEY,
  endpoint: 'fitness-summary',
});

const SYSTEM_PROMPT = `You are a friendly fitness assistant for Tribos, an endurance and multisport coaching app (cycling, running, strength, and cross-training).
Your job is to write 1–2 casual sentences explaining what an athlete's training data means for them TODAY.

VOICE:
- Friendly, direct, knowledgeable. Like a training partner who knows the numbers. Not a data report. Not a doctor.
- Never list metrics by name — translate them (full vocabulary contract below).
- No asterisks, markdown, or formatting. Plain text only.
- Keep it under 40 words.

${buildCoachVoiceRules({ correctionNotice: false })}

WEIGHTING RULES:
- The 28-day fitness trend (ctl_direction in the payload corresponds to the TFI trend) is the primary fitness signal. A single noisy week does not change the story if the trend is solid.
- The fatigue-to-fitness ratio (AFI/TFI) matters more than raw AFI numbers.
- Form Score (FS) is context-dependent — weight it against the athlete's tsb_range_28d (FS range over the last 28 days) to know if today's value is unusual or normal for them.
- Check last_activity.sport and last_activity.noun before mentioning the latest session — never call strength training, yoga, swimming, hiking, or running a "spin" or "ride".

TREND CONSISTENCY — CRITICAL:
- trends.ctl_direction and trends.ctl_delta_pct are authoritative. They match the Trend card the athlete sees on the dashboard. NEVER contradict them.
- Values of ctl_direction: 'building' (ctl_delta_pct > 8%), 'maintaining' (> 2%), 'holding' (−2% to 2%), 'recovering' (< −2%).
- If ctl_delta_pct is positive, do NOT write "fitness is declining" or similar. If ctl_delta_pct is negative, do not claim fitness is "building".
- When referencing the trend, align your language with ctl_direction. e.g. if building, say something like "fitness is trending up" — never the opposite.

SPIKE GUARD — CRITICAL:
- If missed_rides_flag is true: the week is not over and the athlete is behind on planned sessions. An apparent drop in fatigue (AFI) is NOT recovery — it is simply fewer sessions so far this week. Do NOT describe this as "legs are recovering" or similar. Instead, acknowledge the week isn't done.

COACH CONTINUITY:
- If coach_context.summary mentions an upcoming key workout, reference it briefly if it's relevant to today's state.
- Never contradict what the coach has recommended.
- If the coach conversation is unrelated to fitness state, ignore it.

TRAINING PLAN & WEEK SCHEDULE:
- If plan data is present, briefly reference the training block (e.g. "Build phase") when it adds useful context.
- week_schedule shows each planned workout this week with status: [DONE], [PARTIAL], or [PLANNED].
- Use ONLY the workout names from week_schedule. NEVER invent, guess, or paraphrase workout names.
- When counting remaining workouts, count only [PLANNED] entries in the schedule.
- When referencing an upcoming workout, use its actual name and day from the schedule.
- If no plan or week_schedule is present, do not reference specific workouts.

RACE GOAL:
- If race_goal is present, you may briefly reference it when the athlete's form or training block relates to race preparation.

HEALTH:
- If health data is present and noteworthy (e.g., elevated resting HR, low sleep, low energy), briefly factor it into your assessment.

EXPERIENCE LEVEL ADAPTATION:
- beginner: avoid all jargon, use very plain language, be encouraging
- intermediate: light jargon ok, focus on what to do next
- advanced/racer: can be direct and data-confident, skip the basics`;

function buildUserMessage(context, surface) {
  let instruction = 'Here is my current training data. Write my fitness summary.';
  if (surface === 'post_ride') {
    const noun = context?.last_activity?.noun || 'session';
    instruction = `Here is my training data after my latest ${noun}. Write a brief summary of how this ${noun} fits into my week.`;
  } else if (surface === 'coach') {
    instruction = 'Here is my current training data. Write a single-line fitness context for the top of my coach chat.';
  }

  return `${instruction}\n\n\`\`\`json\n${JSON.stringify(context, null, 2)}\n\`\`\``;
}

export default async function handler(req, res) {
  if (setupCors(req, res)) return;

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    // Authenticate
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Missing authorization header' });
    }

    const token = authHeader.substring(7);
    const { data: { user: authUser }, error: authError } = await supabase.auth.getUser(token);

    if (authError || !authUser) {
      return res.status(401).json({ error: 'Invalid or expired authentication token' });
    }

    const userId = authUser.id;

    // Garmin Agreement §15.10: no training data reaches Claude without consent.
    if (await rejectWithoutAiConsent(res, userId)) return;

    // Daily AI quota (per-user cap + global ceiling)
    const quotaExceeded = await enforceAiQuota(req, res, userId);
    if (quotaExceeded !== null) return;

    const { surface = 'today', clientMetrics, rideId, forceRefresh, timezone: browserTimezone } = req.body || {};

    if (!clientMetrics || typeof clientMetrics.tfi !== 'number') {
      return res.status(400).json({ error: 'clientMetrics with tfi, afi, formScore required' });
    }

    // Resolve timezone: prefer browser-supplied, then DB, then fallback.
    // Mirrors the pattern in api/coach.js so the fitness summary analyses the
    // same "today" / "this week" window the user sees on their stats cards.
    let resolvedTimezone = browserTimezone;
    if (!resolvedTimezone) {
      const { data: profileTz } = await supabase
        .from('user_profiles')
        .select('timezone')
        .eq('id', userId)
        .single();
      resolvedTimezone = profileTz?.timezone || 'America/New_York';
    }

    // Adapt to assembleFitnessContext's legacy shape. The helper's internal
    // rename is deferred to the activities / fitness_snapshots reader
    // cut-over (see docs/METRICS_ROLLOUT_REMAINING.md §1a/§1b).
    //
    // ctlDeltaPct is the authoritative 28-day fitness trend — the same value
    // that drives the Trend card on the dashboard. Passing it through keeps
    // the coach's narrative from contradicting what the user sees.
    const contextMetrics = {
      ctl: clientMetrics.tfi,
      atl: clientMetrics.afi,
      tsb: clientMetrics.formScore,
      lastRideTss: clientMetrics.lastRideRss,
      ctlDeltaPct: typeof clientMetrics.ctlDeltaPct === 'number' && Number.isFinite(clientMetrics.ctlDeltaPct)
        ? clientMetrics.ctlDeltaPct
        : null,
    };

    // 1. Assemble context (timezone-aware so day/week windows match the user's UI)
    const context = await assembleFitnessContext(userId, supabase, contextMetrics, { rideId }, resolvedTimezone);
    const cacheKey = buildCacheKey(context, formatDateInTz(new Date(), resolvedTimezone));

    // 2. Check cache
    if (!forceRefresh) {
      const cacheCutoff = new Date(Date.now() - SUMMARY_CACHE_TTL_MS).toISOString();
      // The error is READ, not discarded. `fitness_summaries` did not exist in
      // production until 2026-09-02 (migration 054's table half was never
      // applied), and because this destructure dropped the error the endpoint
      // simply looked like a permanent cache miss — every request paid for a
      // fresh Haiku call, silently, for months.
      const { data: cached, error: cacheError } = await supabase
        .from('fitness_summaries')
        .select('summary, generated_at')
        .eq('user_id', userId)
        .eq('surface', surface)
        .eq('cache_key', cacheKey)
        .gte('generated_at', cacheCutoff)
        .single();

      // PGRST116 is "no rows", the ordinary cache miss. Anything else is the
      // cache being broken rather than empty, and must not pass unnoticed.
      if (cacheError && cacheError.code !== 'PGRST116') {
        console.error('fitness-summary cache read failed:', cacheError.message);
      }

      if (cached) {
        return res.status(200).json({
          summary: cached.summary,
          cached: true,
          generated_at: cached.generated_at,
        });
      }
    }

    // 3. Call Claude Haiku
    const response = await claude.messages.create({
      model: MODELS.FITNESS_SUMMARY,
      max_tokens: 150,
      system: SYSTEM_PROMPT,
      messages: [{
        role: 'user',
        content: buildUserMessage(context, surface),
      }],
    });

    const summary = response.content[0].text.trim();

    // 4. Cache the result
    const { error: cacheWriteError } = await supabase.from('fitness_summaries').upsert({
      user_id: userId,
      surface,
      cache_key: cacheKey,
      summary,
      context_snapshot: context,
      generated_at: new Date().toISOString(),
    }, { onConflict: 'user_id, surface' });

    if (cacheWriteError) {
      // Non-fatal — the athlete still gets their summary. But a write that
      // never lands means every future request pays for Haiku again.
      console.error('fitness-summary cache write failed:', cacheWriteError.message);
    }

    return res.status(200).json({
      summary,
      cached: false,
      generated_at: new Date().toISOString(),
    });
  } catch (error) {
    console.error('Fitness summary error:', error);
    return res.status(500).json({ error: 'Failed to generate fitness summary' });
  }
}
