/**
 * submitChatMessage — chat dispatch for Route Builder 2.0.
 *
 * PR-4B rewire: the default edit dispatch is now `applyAIEditViaCoach`,
 * which POSTs to the conversational `/api/route-coach` endpoint. The
 * previous default (`replicatedEditLogic.applyAIEdit`, the keyword
 * classifier) stays in place for v1's `/route-builder` edit panel.
 *
 * Cold-start detection (regex on the user's phrasing) still runs first
 * and opens the form panel. Everything else goes through the endpoint.
 */
import { applyAIEditViaCoach } from './applyAIEditViaCoach';
import type {
  ChatAction,
  ChatMessage,
  ChatPhase,
  RouteComfortSnapshot,
  RouteOptionSummary,
} from './types';
import type { RouteCheckpoint } from './editCheckpoints';
import { trackRb2 } from '../telemetry/trackRb2';
import { formatDistance, formatElevation } from '../../../utils/units';
import { ROUTE_LIMITS_COPY, comfortAsk, fitToComfortLabel } from '../../../utils/routeLimits';

export interface FormPanelControl {
  expand: () => void;
}

interface ConversationTurn {
  role: 'user' | 'assistant';
  content: string;
}

type ApplyAIEditImpl = typeof applyAIEditViaCoach;

/** Outcome of a chat-driven fresh-route generation (RB1's NL builder). */
export type GenerateOutcome =
  | {
      ok: true;
      /** Stats of the applied (best) route. */
      distance_km: number;
      elevation_gain_m: number;
      name?: string;
      /** % of the route on roads the rider has ridden before, when available. */
      familiarity_percent?: number | null;
      /** Measured gravel+unpaved share (%) of the applied route, when known. */
      gravel_actual_pct?: number | null;
      /** Requested gravel share (%), when the rider stated one. */
      gravel_target_pct?: number | null;
      /** True when the applied route's gravel share missed the ask by a wide margin. */
      gravel_shortfall?: boolean;
      /** Where the gravel is when the ask was missed: search radius + best heading. */
      gravel_sparse?: { radius_km: number; direction_label: string | null } | null;
      /**
       * All generated candidates (applied one first) when alternatives exist.
       * Indexes line up with the `aiSuggestions` store.
       */
      options?: RouteOptionSummary[];
      /** Every route shown met the rider's limits (routeLimits.ts). */
      limits_checked?: boolean;
      /**
       * No route met every limit, so the closest was built and shown anyway.
       * The reply says what it missed and, for a comfort miss, asks whether
       * to fit it to the rider's comfort level.
       */
      limits_missed?: {
        /** The failed checks' lines, e.g. "42 mi (asked 50 mi)". */
        misses: string[];
        /** The rider's level when the route missed it; null otherwise. */
        comfort_level: number | null;
        /** A comfort loop can be tried for this ask ("Fit to Comfort N"). */
        comfort_fix: boolean;
      };
    }
  | {
      ok: false;
      /** 'limits_none_met': routes were built but none met the rider's limits. */
      reason: 'no_start' | 'guest_cap' | 'limits_none_met' | string;
      /** For limits_none_met: what the closest missed. */
      summary?: string;
    };

export interface SubmitChatMessageArgs {
  input: string;
  hasRoute: boolean;
  routeId: string | null;
  conversationHistory: ConversationTurn[];
  /** Render distances/climbing in the rider's units (mi/ft vs km/m). */
  isImperial?: boolean;
  /**
   * Rider-controlled plan link. When false ("just riding"), the coach
   * endpoint omits training-plan/fitness context and treats the route as a
   * standalone ride. Defaults to true (previous behavior).
   */
  planAware?: boolean;
  append: (msg: Omit<ChatMessage, 'id' | 'timestamp'>) => void;
  setProcessing: (b: boolean) => void;
  markRefused: () => void;
  /**
   * Staged-progress callback. This function owns the terminal `null`;
   * 'rerouting'/'measuring' arrive from the edit dispatch mid-turn.
   */
  onPhase?: (phase: ChatPhase | null) => void;
  /**
   * Fired when a chat edit changed the route (full or partial apply) —
   * carries the pre-edit checkpoint for the Keep/Revert review UI.
   * Never fired for restore turns or conversational replies.
   */
  onEditOutcome?: (outcome: {
    previous: RouteCheckpoint;
    next: { distance_km: number; elevation_gain_m: number };
    partial: boolean;
  }) => void;
  formPanelControl: FormPanelControl;
  /** Persists the completed user/assistant pair. Owned by `useChatSession`. */
  persistTurn?: (userText: string, assistantText: string) => Promise<void>;
  /** Test seam — defaults to the real `applyAIEditViaCoach`. */
  applyAIEditImpl?: ApplyAIEditImpl;
  /**
   * Generate a fresh route from the prompt (RB1's NL builder, wired by the
   * page). When provided, build/create phrasing — or any prompt while no route
   * exists — generates instead of just opening the form. `opts.sport` asks
   * the page to switch the builder to that sport first.
   */
  onGenerateFromPrompt?: (
    prompt: string,
    opts?: { sport?: 'cycling' | 'running' },
  ) => Promise<GenerateOutcome>;
  /** The builder's sport. A ride ask while it's on Run switches to cycling. */
  sport?: 'cycling' | 'running';
  /** Current route's Comfort 1–5 validation summary, forwarded to the Route Coach. */
  comfortSnapshot?: RouteComfortSnapshot | null;
}

const COLD_START_PATTERN =
  /\b(build|generate|make|create)\b[\s\S]*\b(ride|loop|route)\b/i;

/**
 * The rider is asking for a ride. Routes are rides unless the rider picked
 * Run, so a ride ask while the builder is on Run switches it back and builds
 * the ride, rather than the coach asking whether they meant a run.
 */
const RIDE_ASK_PATTERN = /\b(rides?|riding|bikes?|biking|cycling)\b/i;

/**
 * A bare yes to the coach's offer ("yes", "sure, go ahead", "ok please").
 * Only a whole short reply counts: "yes but make it 70 miles" is a new ask.
 */
const AFFIRMATIVE_REPLY =
  /^(?:yes|yeah|yep|yup|sure|ok(?:ay)?|please|do it|go (?:for it|ahead)|sounds good|let'?s do it|fit it)(?:[\s,!.]+(?:yes|please|thanks|thank you|do it|go ahead|sure))*[\s!.]*$/i;

export function isAffirmativeReply(text: string): boolean {
  return AFFIRMATIVE_REPLY.test(text.trim());
}

/** "Uses roads above Comfort 1" → "uses roads above Comfort 1", to sit mid-sentence. */
function lowerFirst(text: string): string {
  return text ? text.charAt(0).toLowerCase() + text.slice(1) : text;
}

export async function submitChatMessage(args: SubmitChatMessageArgs): Promise<void> {
  const {
    input,
    hasRoute,
    routeId,
    conversationHistory,
    isImperial = false,
    planAware = true,
    append,
    setProcessing,
    markRefused,
    onPhase,
    onEditOutcome,
    formPanelControl,
    persistTurn,
    applyAIEditImpl = applyAIEditViaCoach,
    onGenerateFromPrompt,
    sport = 'cycling',
    comfortSnapshot = null,
  } = args;

  const fmtKm = (km: number) => formatDistance(km, isImperial);
  const fmtM = (m: number) => formatElevation(m, isImperial);

  const trimmed = input.trim();
  if (!trimmed) return;

  append({ role: 'user', text: trimmed });
  trackRb2('chat_message_submitted', { input_length: trimmed.length });

  // Generate a fresh route when the user asks to build/create one, or whenever
  // there's no route yet (nothing to edit). Mirrors RB1's NL builder. A ride
  // asked for on Run is a new route too: the switch clears the run.
  const switchToRide = sport === 'running' && RIDE_ASK_PATTERN.test(trimmed);
  const wantsGenerate = switchToRide || COLD_START_PATTERN.test(trimmed) || !hasRoute;
  if (wantsGenerate && onGenerateFromPrompt) {
    setProcessing(true);
    onPhase?.('generating');
    try {
      const result = switchToRide
        ? await onGenerateFromPrompt(trimmed, { sport: 'cycling' })
        : await onGenerateFromPrompt(trimmed);
      if (switchToRide) trackRb2('chat_sport_switched', { to: 'cycling' });
      const switchedNote = switchToRide ? 'Switched to a ride. ' : '';
      if (result.ok && result.limits_missed) {
        // Built and shown, then asked: the closest route is on the map; say
        // what it missed and offer to fit it to the rider's comfort level.
        const lm = result.limits_missed;
        const gravelNote =
          typeof result.gravel_actual_pct === 'number' ? `, ~${result.gravel_actual_pct}% gravel` : '';
        const misses = lm.misses.map(lowerFirst).join('; ');
        const fit = lm.comfort_level != null && lm.comfort_fix;
        const ask =
          lm.comfort_level == null
            ? ' Want me to tweak it?'
            : fit
              ? ` ${comfortAsk(lm.comfort_level)}`
              : ' The comfort check under the map shows where.';
        const assistantText = `${switchedNote}Built you a ${fmtKm(result.distance_km)} route — ${fmtM(result.elevation_gain_m)} climbing${gravelNote}. It doesn't meet everything you asked for: ${misses}.${ask}`;
        const actions: ChatAction[] | undefined = fit
          ? [
              { id: 'comfort-fit', label: fitToComfortLabel(lm.comfort_level as number) },
              { id: 'keep', label: ROUTE_LIMITS_COPY.keepRoute },
            ]
          : undefined;
        append({ role: 'assistant', text: assistantText, ...(actions ? { actions } : {}) });
        trackRb2('chat_route_generated', {
          input_length: trimmed.length,
          distance_km: result.distance_km,
          elevation_gain_m: result.elevation_gain_m,
          limits_missed: true,
          comfort_missed: lm.comfort_level != null,
        });
        if (persistTurn) await persistTurn(trimmed, assistantText);
      } else if (result.ok) {
        const familiarityNote =
          typeof result.familiarity_percent === 'number' && result.familiarity_percent > 0
            ? ` (${result.familiarity_percent}% on roads you've ridden)`
            : '';
        const gravelNote =
          typeof result.gravel_actual_pct === 'number'
            ? `, ~${result.gravel_actual_pct}% gravel`
            : '';
        const appliedStats = `${fmtKm(result.distance_km)}, ${fmtM(result.elevation_gain_m)} climbing${gravelNote}`;
        // Own a missed gravel ask instead of offering to "tweak" it.
        const shortfallNote = result.gravel_shortfall
          ? (() => {
              // An explicit "N% gravel" is quoted back; a plain "gravel loop"
              // named no number, so none is invented.
              const short =
                typeof result.gravel_target_pct === 'number'
                  ? ` That's short of the ~${result.gravel_target_pct}% you asked for.`
                  : " That's not much gravel.";
              const where = result.gravel_sparse
                ? ` Gravel is thin within ${fmtKm(result.gravel_sparse.radius_km)} of your start${
                    result.gravel_sparse.direction_label
                      ? `; the most is ${result.gravel_sparse.direction_label.toLowerCase()}`
                      : ''
                  }.`
                : '';
              return `${short}${where} Try "more gravel", or start further out.`;
            })()
          : '';
        const hasAlternatives = (result.options?.length ?? 0) > 1;
        const limitsNote = result.limits_checked
          ? hasAlternatives
            ? ' Each one met your limits.'
            : ' It met your limits.'
          : '';

        if (hasAlternatives && result.options) {
          const heading = result.options[0].direction_label
            ? ` heading ${result.options[0].direction_label.toLowerCase()}`
            : '';
          const appliedName = result.name ? ` '${result.name}'` : ' the best match';
          const assistantText = `${switchedNote}Planned ${result.options.length} routes${heading} — applied${appliedName} (${appliedStats})${familiarityNote}.${limitsNote} Tap a card to switch.${shortfallNote}`;
          append({
            role: 'assistant',
            text: assistantText,
            kind: 'route-options',
            options: result.options,
            selectedOptionIndex: 0,
          });
          trackRb2('chat_route_options_shown', {
            input_length: trimmed.length,
            count: result.options.length,
            distance_km: result.distance_km,
            elevation_gain_m: result.elevation_gain_m,
          });
          if (persistTurn) {
            // Cards are session-only — persist a readable per-option summary
            // so rehydrated threads still show what was offered.
            const optionLines = result.options
              .map((o) => {
                const og =
                  typeof o.gravel_actual_pct === 'number' ? `, ~${o.gravel_actual_pct}% gravel` : '';
                return `${o.index + 1}) ${o.name} — ${fmtKm(o.distance_km)}, ${fmtM(o.elevation_gain_m)} climbing${og}`;
              })
              .join('  ');
            await persistTurn(trimmed, `${assistantText} ${optionLines}`);
          }
        } else {
          const assistantText = result.gravel_shortfall
            ? `${switchedNote}Built you a ${fmtKm(result.distance_km)} route — ${fmtM(result.elevation_gain_m)} climbing${gravelNote}${familiarityNote}.${shortfallNote}`
            : `${switchedNote}Built you a ${fmtKm(result.distance_km)} route — ${fmtM(result.elevation_gain_m)} climbing${gravelNote}${familiarityNote}.${limitsNote} Want me to tweak it?`;
          append({ role: 'assistant', text: assistantText });
          trackRb2('chat_route_generated', {
            input_length: trimmed.length,
            distance_km: result.distance_km,
            elevation_gain_m: result.elevation_gain_m,
          });
          if (persistTurn) await persistTurn(trimmed, assistantText);
        }
      } else if (result.reason === 'limits_none_met') {
        const text = `None of the routes met your limits. ${result.summary ?? ''} You can show the closest anyway, try a comfort loop, or loosen a limit.`.replace(/\s+/g, ' ').trim();
        append({ role: 'assistant', text });
        trackRb2('chat_route_generation_failed', { failure_reason: 'limits_none_met' });
        if (persistTurn) await persistTurn(trimmed, text);
      } else if (result.reason === 'guest_cap') {
        append({
          role: 'assistant',
          kind: 'refusal',
          text: "You've used today's free generations. Create a free account to keep generating routes.",
        });
        trackRb2('chat_route_generation_failed', { failure_reason: 'guest_cap' });
      } else if (result.reason === 'no_start') {
        append({
          role: 'assistant',
          kind: 'refusal',
          text: 'I need a starting point — open the form to set one, then I can build it.',
        });
        formPanelControl.expand();
        markRefused();
        trackRb2('chat_route_generation_failed', { failure_reason: 'no_start' });
      } else {
        append({
          role: 'assistant',
          text: "Couldn't generate that — want to try the form instead?",
        });
        formPanelControl.expand();
        trackRb2('chat_route_generation_failed', {
          failure_reason: String(result.reason).slice(0, 200),
        });
      }
    } catch (e) {
      const errName = e instanceof Error ? e.name : 'unknown';
      append({ role: 'assistant', text: "Couldn't generate that — want to try the form instead?" });
      formPanelControl.expand();
      trackRb2('chat_error', { error_name: errName });
    } finally {
      setProcessing(false);
      onPhase?.(null);
    }
    return;
  }

  // Cold start without a generator wired (legacy / tests) — open the form.
  if (COLD_START_PATTERN.test(trimmed)) {
    append({
      role: 'assistant',
      text: 'Let me set up the form for you — adjust the details and click Generate.',
    });
    formPanelControl.expand();
    trackRb2('chat_cold_start_triggered', { input_length: trimmed.length });
    return;
  }

  if (!hasRoute) {
    append({
      role: 'assistant',
      kind: 'refusal',
      text: 'No route to edit yet — generate one first by typing something like "build me a 2 hour ride".',
    });
    markRefused();
    trackRb2('chat_edit_failed', {
      input_length: trimmed.length,
      failure_reason: 'no_current_route',
    });
    return;
  }

  setProcessing(true);
  onPhase?.('thinking');
  try {
    const result = await applyAIEditImpl(
      trimmed,
      conversationHistory,
      routeId,
      planAware,
      isImperial,
      {
        onPhase: (phase) => onPhase?.(phase),
        ...(comfortSnapshot ? { comfort: comfortSnapshot } : {}),
      },
    );
    if (result.ok) {
      // Suffix the stats only when the route actually changed; otherwise
      // the prose stands alone (clarifying question, refusal, etc.).
      const assistantText = result.routeChanged
        ? `${result.assistantText} Now ${fmtKm(result.distance_km)}, ${fmtM(result.elevation_gain_m)} climbing.`
        : result.assistantText;
      append({ role: 'assistant', text: assistantText });
      trackRb2(result.routeChanged ? 'chat_edit_applied' : 'chat_message_received', {
        input_length: trimmed.length,
        distance_km: result.distance_km,
        elevation_gain_m: result.elevation_gain_m,
        route_changed: result.routeChanged,
      });
      if (result.routeChanged && result.previousCheckpoint) {
        onEditOutcome?.({
          previous: result.previousCheckpoint,
          next: {
            distance_km: result.distance_km,
            elevation_gain_m: result.elevation_gain_m,
          },
          partial: !!result.partialApplied,
        });
      }
      if (persistTurn) {
        await persistTurn(trimmed, assistantText);
      }
    } else if (result.failureKind === 'auth') {
      // Guest or expired session — invite them to create a free account while
      // keeping their route on the map, rather than showing a raw error + Retry.
      append({
        role: 'assistant',
        text: "Create a free account to refine routes with the Coach. Your route stays right here while you sign up.",
        actions: [{ id: 'sign-in', label: 'Create free account' }],
      });
      trackRb2('chat_auth_required', { input_length: trimmed.length });
    } else if (result.failureKind === 'infra') {
      // Server/network outage — not the rider's phrasing. Plain sentence,
      // Retry button, and no "try different words" hints.
      append({
        role: 'assistant',
        kind: 'error',
        text: result.reason,
        retryText: trimmed,
      });
      trackRb2('chat_infra_error', {
        input_length: trimmed.length,
        failure_reason: result.reason.slice(0, 200),
      });
    } else {
      append({
        role: 'assistant',
        kind: 'refusal',
        text: `Couldn't make that change — ${result.reason}. Want to try something else?`,
      });
      markRefused();
      trackRb2('chat_edit_failed', {
        input_length: trimmed.length,
        failure_reason: result.reason.slice(0, 200),
      });
    }
  } catch (e) {
    const errName = e instanceof Error ? e.name : 'unknown';
    append({ role: 'assistant', kind: 'error', text: 'Hit an error.', retryText: trimmed });
    trackRb2('chat_error', { error_name: errName });
  } finally {
    setProcessing(false);
    onPhase?.(null);
  }
}
