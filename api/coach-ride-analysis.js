/**
 * Coach Ride Analysis Endpoint
 *
 * Generates a long-form, persona-voiced narrative that analyzes a single
 * activity using the resampled time series and derived metrics stored in
 * `activities.fit_coach_context` (populated at FIT ingestion time by
 * fitParser → fitCoachContext).
 *
 * Generation is lazy: the first time a user opens the Deep Ride Analysis
 * section for an activity we call Claude, persist the text + persona on the
 * activity row, and return it. Subsequent opens read from cache. If the
 * user has changed personas since the last generation we re-run.
 *
 * POST /api/coach-ride-analysis
 * Auth: Bearer <JWT>
 * Body: { activityId: string }
 */

import { createClaudeClient } from './utils/claudeClient.js';
import { MODELS, EFFORT, maxTokensFor } from './utils/claudeModels.js';
import { getSupabaseAdmin } from './utils/supabaseAdmin.js';
import { fetchEntryById, fetchEntryByActivityId } from './utils/calendarRead.js';
import { setupCors } from './utils/cors.js';
import { rateLimitByUser } from './utils/rateLimit.js';
import { enforceAiQuota } from './utils/aiQuota.js';
import { rejectWithoutAiConsent } from './utils/aiConsent.js';
import { requireEntitlement } from './utils/entitlements.js';
import { PERSONA_DATA } from './utils/personaData.js';
import { buildCoachVoiceRules } from './utils/coachVoiceRules.js';
import { describeActivityKind } from './utils/sportTypes.js';

const supabase = getSupabaseAdmin();

const CLAUDE_MODEL = MODELS.COACH_RIDE_ANALYSIS;
// ~900-token reply, plus room for thinking at this feature's effort.
const MAX_TOKENS = maxTokensFor('COACH_RIDE_ANALYSIS', 900);

// ─── Prompt Builders ────────────────────────────────────────────────────────

function buildSystemPrompt(personaId, hasIntent, hasPower, activityKind = { category: 'cycling', noun: 'ride', label: 'cycling' }) {
  const persona = PERSONA_DATA[personaId] || PERSONA_DATA.pragmatist;
  const isCycling = activityKind.category === 'cycling';
  const noun = activityKind.noun || 'session';

  return `## ROLE
You are ${persona.name}, the athlete's endurance and multisport coach. You are reviewing a single completed ${noun} (${activityKind.label}) in depth using time-series data and derived metrics that have been pre-computed for you. Your job is to give the athlete a focused, evidence-based read on this specific ${noun} — not generic training advice.

## YOUR COACHING PHILOSOPHY
${persona.philosophy}

## YOUR VOICE
${persona.voice}

## WHAT YOU EMPHASIZE
${persona.emphasizes}

## WHAT YOU NEVER SAY
${persona.neverSay}

## WHAT YOU HAVE
- The athlete's FTP, current zones, and current training load (TFI fitness / AFI fatigue / FS form)
- Today's terrain classification (flat / rolling / hilly / mountainous) when available — reference it when it's relevant to recovery or pacing expectations
- Pre-computed summary metrics (${isCycling ? 'EP effective power, RI ride intensity, RSS ride stress, VI, avg/max power, avg HR' : 'RSS training stress, avg/max HR, duration'})
${isCycling ? '- Power zone distribution (% of pedaling time in Z1–Z7)\n- Cadence band distribution\n- Aerobic decoupling (first-half vs second-half Pa:HR)\n- Power dropout detection (sensor-failure flag)' : '- Heart-rate response and pacing/effort progression across the session'}
- A uniform-interval time series — the actual shape of the ${noun}
${hasIntent ? '- The intended workout (planned RSS, planned duration, name) for direct comparison' : `- No planned workout matched — treat this as an unstructured ${noun}`}
${isCycling && !hasPower ? '- ⚠ NO POWER DATA available for this ride; analyze HR + cadence only' : ''}

${buildCoachVoiceRules({ correctionNotice: false })}

## LANGUAGE RULE (spec §6)
Explain each term in plain English on first use, then use the Tribos abbreviation — e.g. "training stress (RSS)", "form score (FS)".

## WHAT TO ANALYZE
Cover the relevant dimensions for a ${activityKind.label} session. Be specific. Every claim must reference an actual number from the data above.

1. EXECUTION FIDELITY
${hasIntent
  ? '   Did the athlete execute the intended workout? Compare actual RSS / duration / intensity to targets. Were efforts on target? Did they bail early or push past?'
  : `   Characterize the ${noun} from the intensity/HR distribution. Was the effort appropriate for current Form Score (FS)?`}

${isCycling ? `2. POWER QUALITY
   Evaluate VI (1.00–1.05 = excellent, 1.06–1.12 = acceptable, >1.12 = erratic). Was the distribution appropriate for this kind of workout? Note any meaningful spikes or collapses you can see in the time series.

3. CARDIAC RESPONSE
   Was HR appropriate for the power output? Evaluate aerobic decoupling — flag drift > 5% as meaningful. If Form Score (FS) is negative, expect HR to run hot — acknowledge that.

4. CADENCE PATTERNS
   Flag if cadence was too low for the effort (e.g. high Z4/Z5 with <80 rpm = grinding). Flag erratic cadence relative to power. Note cadence-power mismatches.

5. FATIGUE & TREND SIGNALS` : `2. CARDIAC & EFFORT RESPONSE
   Evaluate HR progression through the ${noun}. If Form Score (FS) is negative, expect HR to run hot — acknowledge that. Do NOT discuss cycling power, FTP, pedaling, or bike cadence.

3. FATIGUE & TREND SIGNALS`}
   Did performance degrade through the session? Where? How does this ${noun}'s RSS compare to the athlete's recent acute fatigue (AFI) — is this load-appropriate?

## RESPONSE RULES
- Stay in your coach voice throughout. Do not be generic.
- Every claim must reference a specific number from the data.
- Do not give unrelated training advice.
- If the dropout flag is set, explicitly acknowledge it and discount affected intervals.
- Keep the response under 400 words.
- End with one specific, actionable note for the next session.
- Return PLAIN MARKDOWN — no JSON, no code fences, no preamble. Use short headings (e.g. **Execution**) and short paragraphs.`;
}

function buildUserPrompt({ activity, athlete, fitness, fitCoachContext, intent }) {
  const ctx = fitCoachContext;
  const tsMin = Math.round((ctx.duration_seconds || 0) / 60);

  const formatZoneDist = (d) =>
    d
      ? `Z1:${d.z1}% Z2:${d.z2}% Z3:${d.z3}% Z4:${d.z4}% Z5:${d.z5}% Z6:${d.z6}% Z7:${d.z7}%`
      : 'unavailable (no FTP / zones)';

  const formatCadenceBands = (b) =>
    b
      ? `<70:${b.below_70}% | 70–84:${b.band_70_84}% | 85–94:${b.band_85_94}% | 95+:${b.band_95_plus}% (avg ${b.avg} rpm)`
      : 'unavailable';

  const decoupling = ctx.aerobic_decoupling
    ? `first-half Pa:HR ${ctx.aerobic_decoupling.first_half_pa_hr}, second-half ${ctx.aerobic_decoupling.second_half_pa_hr}, drift ${ctx.aerobic_decoupling.decoupling_pct}% (${ctx.aerobic_decoupling.interpretation})`
    : 'insufficient HR data';

  const dropouts = ctx.power_dropouts
    ? ctx.power_dropouts.suspected_sensor_failure
      ? `⚠ POWER DROPOUTS DETECTED: ${ctx.power_dropouts.total_dropouts} samples (${ctx.power_dropouts.dropout_seconds}s, ${ctx.power_dropouts.dropout_pct}% of ride). Cadence was active during dropouts — suspected sensor issue.`
      : 'no significant dropouts'
    : 'no significant dropouts';

  const intentBlock = intent
    ? `## INTENDED WORKOUT
Name: ${intent.name || 'Untitled'}
Type: ${intent.workout_type || 'unspecified'}
Target RSS (ride stress): ${intent.target_tss ?? 'unspecified'} | Target duration: ${intent.target_duration ?? 'unspecified'} min
${intent.execution_score != null ? `Pre-computed execution score: ${intent.execution_score}/100 (${intent.execution_rating ?? 'n/a'})` : ''}`
    : '## INTENDED WORKOUT\nUnstructured ride — no planned workout matched.';

  return `## ATHLETE
FTP: ${athlete.ftp ?? 'N/A'}W | Weight: ${athlete.weight_kg ?? 'N/A'} kg | Max HR: ${athlete.max_hr ?? 'N/A'} bpm
TFI: ${fitness.tfi ?? 'N/A'} | AFI: ${fitness.afi ?? 'N/A'} | FS: ${fitness.form_score ?? 'N/A'}${fitness.terrain_class ? ` | Terrain: ${fitness.terrain_class}` : ''}${fitness.load_trend ? ` | Trend: ${fitness.load_trend}` : ''}${fitness.overtraining_risk && fitness.overtraining_risk !== 'low' ? ` | Overtraining risk: ${fitness.overtraining_risk}` : ''}

${intentBlock}

## RIDE SUMMARY
"${activity.name}" — ${activity.start_date}
Duration: ${tsMin} min | Distance: ${activity.distance ? Math.round(activity.distance / 100) / 10 : 'N/A'} km
Avg power: ${activity.average_watts ?? 'N/A'}W | EP (effective power): ${activity.effective_power ?? 'N/A'}W | Max: ${activity.max_watts ?? 'N/A'}W
RSS (ride stress): ${activity.rss ?? 'N/A'} | RI (ride intensity): ${activity.ride_intensity ?? 'N/A'} | VI: ${activity.ride_analytics?.variability_index ?? 'N/A'}
Avg HR: ${activity.average_heartrate ?? 'N/A'} bpm | Max HR: ${activity.max_heartrate ?? 'N/A'} bpm
Avg cadence: ${activity.average_cadence ?? 'N/A'} rpm

## DERIVED METRICS
Power zone distribution: ${formatZoneDist(ctx.power_zone_distribution)}
Cadence bands: ${formatCadenceBands(ctx.cadence_bands)}
Aerobic decoupling: ${decoupling}
Sensor health: ${dropouts}

## TIME SERIES (${ctx.interval_seconds}s intervals, ${ctx.sample_count} samples; t in seconds from start)
${JSON.stringify(ctx.time_series)}`;
}

// ─── Helpers ────────────────────────────────────────────────────────────────

async function loadAthleteContext(userId) {
  const [{ data: profile }, { data: load }] = await Promise.all([
    supabase
      .from('user_profiles')
      .select('ftp, weight_kg, max_hr')
      .eq('id', userId)
      .maybeSingle(),
    supabase
      .from('training_load_daily')
      .select('tfi, afi, form_score, terrain_class, date')
      .eq('user_id', userId)
      .order('date', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  let snapshot = null;
  try {
    const { data } = await supabase
      .from('fitness_snapshots')
      .select('load_trend, overtraining_risk')
      .eq('user_id', userId)
      .order('snapshot_week', { ascending: false })
      .limit(1)
      .maybeSingle();
    snapshot = data || null;
  } catch {
    snapshot = null;
  }

  return {
    athlete: {
      ftp: profile?.ftp ?? null,
      weight_kg: profile?.weight_kg ?? null,
      max_hr: profile?.max_hr ?? null,
    },
    fitness: {
      tfi: load?.tfi ?? null,
      afi: load?.afi ?? null,
      form_score: load?.form_score ?? null,
      terrain_class: load?.terrain_class ?? null,
      load_trend: snapshot?.load_trend ?? null,
      overtraining_risk: snapshot?.overtraining_risk ?? null,
    },
  };
}

async function loadIntent(activity) {
  // Scoped to the athlete as well as the id — this runs on the service-role
  // client, where an unscoped id would happily return someone else's row.
  // The calendar's own link (entry.activity_id) is the primary one; the
  // reverse pointer only exists for planned_workouts-era rows.
  const planned =
    (activity.matched_planned_workout_id
      ? await fetchEntryById(activity.user_id, activity.matched_planned_workout_id)
      : null) ?? (await fetchEntryByActivityId(activity.user_id, activity.id));
  if (!planned) return null;
  return {
    name: planned.name,
    workout_type: planned.workout_type,
    target_tss: planned.target_tss,
    target_duration: planned.target_duration,
    execution_score: activity.execution_score,
    execution_rating: activity.execution_rating,
  };
}

// ─── Handler ────────────────────────────────────────────────────────────────

export default async function handler(req, res) {
  if (setupCors(req, res)) return;

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // Auth
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'unauthorized', message: 'Please sign in again.' });
  }

  const token = authHeader.substring(7);
  const { data: { user }, error: authError } = await supabase.auth.getUser(token);
  if (authError || !user) {
    return res.status(401).json({ error: 'unauthorized', message: 'Please sign in again.' });
  }

  const userId = user.id;

  // Rate limit (10 requests / 5 min per user) — caps Claude spend
  const limited = await rateLimitByUser(req, res, 'coach-ride-analysis', userId, 10, 5);
  if (limited) return;

  // Garmin Agreement §15.10: no training data reaches Claude without consent.
  if (await rejectWithoutAiConsent(res, userId)) return;

  // Coached subscription gate (no-op unless ENFORCE_BILLING_GATES=true)
  const entitlement = await requireEntitlement(req, res, userId, 'coach', supabase);
  if (!entitlement) return;

  // Daily AI quota (per-user cap + global ceiling)
  const quotaExceeded = await enforceAiQuota(req, res, userId, {
    tier: entitlement.isCoached ? 'coached' : 'free',
  });
  if (quotaExceeded !== null) return;

  const activityId = req.body?.activityId;
  if (!activityId || typeof activityId !== 'string') {
    return res.status(400).json({ error: 'bad_request', message: 'activityId is required' });
  }

  try {
    // Load activity (verify ownership via user_id)
    const { data: activity, error: activityError } = await supabase
      .from('activities')
      .select(
        'id, user_id, name, type, sport_type, start_date, distance, moving_time, average_watts, effective_power, max_watts, rss, ride_intensity, average_heartrate, max_heartrate, average_cadence, ride_analytics, fit_coach_context, fit_coach_analysis, fit_coach_analysis_persona, fit_coach_analysis_generated_at, matched_planned_workout_id, execution_score, execution_rating'
      )
      .eq('id', activityId)
      .eq('user_id', userId)
      .maybeSingle();

    if (activityError) {
      console.error('coach-ride-analysis: activity fetch failed', activityError);
      return res.status(500).json({ error: 'internal_error', message: 'Could not load activity.' });
    }
    if (!activity) {
      return res.status(404).json({ error: 'not_found', message: 'Activity not found.' });
    }
    if (!activity.fit_coach_context) {
      return res.status(400).json({
        error: 'no_fit_data',
        message: 'This activity does not have FIT time-series data — deep analysis is unavailable.',
      });
    }

    // Resolve current persona
    const { data: settings } = await supabase
      .from('user_coach_settings')
      .select('coaching_persona')
      .eq('user_id', userId)
      .maybeSingle();
    const personaId = settings?.coaching_persona && settings.coaching_persona !== 'pending'
      ? settings.coaching_persona
      : 'pragmatist';

    // Cache hit: persona unchanged and analysis exists
    if (activity.fit_coach_analysis && activity.fit_coach_analysis_persona === personaId) {
      return res.status(200).json({
        success: true,
        cached: true,
        persona_id: personaId,
        analysis: activity.fit_coach_analysis,
        generated_at: activity.fit_coach_analysis_generated_at,
      });
    }

    // Cache miss → generate
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) {
      return res.status(500).json({ error: 'config', message: 'Coaching service not configured.' });
    }

    const [{ athlete, fitness }, intent] = await Promise.all([
      loadAthleteContext(userId),
      loadIntent(activity),
    ]);

    const hasPower = !!(activity.average_watts || activity.effective_power);
    const activityKind = describeActivityKind(activity);
    const systemPrompt = buildSystemPrompt(personaId, intent !== null, hasPower, activityKind);
    const userPrompt = buildUserPrompt({
      activity,
      athlete,
      fitness,
      fitCoachContext: activity.fit_coach_context,
      intent,
    });

    const claude = createClaudeClient({ apiKey, endpoint: 'coach-ride-analysis' });
    const response = await claude.beta.messages.create({
      model: CLAUDE_MODEL,
      max_tokens: MAX_TOKENS,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: EFFORT.COACH_RIDE_ANALYSIS },
      system: systemPrompt,
      messages: [{ role: 'user', content: userPrompt }],
    });

    const text = response.content
      .filter((b) => b.type === 'text')
      .map((b) => b.text)
      .join('')
      .trim();

    if (!text) {
      return res.status(500).json({ error: 'empty_response', message: 'Coach response was empty.' });
    }

    const generatedAt = new Date().toISOString();
    const { error: updateError } = await supabase
      .from('activities')
      .update({
        fit_coach_analysis: text,
        fit_coach_analysis_persona: personaId,
        fit_coach_analysis_generated_at: generatedAt,
      })
      .eq('id', activityId);

    if (updateError) {
      // Cache failure is non-fatal; we still return the text to the user
      console.error('coach-ride-analysis: cache write failed', updateError);
    }

    return res.status(200).json({
      success: true,
      cached: false,
      persona_id: personaId,
      analysis: text,
      generated_at: generatedAt,
      usage: response.usage,
    });
  } catch (err) {
    console.error('coach-ride-analysis: unexpected error', err);
    if (err?.status === 429) {
      return res.status(429).json({ error: 'rate_limited', message: 'Coach service busy. Try again in a minute.' });
    }
    return res.status(500).json({ error: 'internal_error', message: 'Could not generate ride analysis.' });
  }
}
