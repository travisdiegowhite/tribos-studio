/**
 * useRouteCoachController — Owns the AI Route Coach chat session, persona-voiced
 * opener, natural-language route candidate generation + hard-limit gating,
 * Keep/Revert edit review state, option switching, and mobile unread badge.
 */

import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { supabase } from '../../../lib/supabase';
import { useRouteBuilderStore } from '../../../stores/routeBuilderStore';
import {
  CHAT_HISTORY_WINDOW,
  clearCheckpoints,
  isAffirmativeReply,
  revertLastChatEdit,
  submitChatMessage,
  useChatSession,
  type ChatAction,
  type ChatMessage,
  type ChatPhase,
  type FormPanelControl,
  type RouteCheckpoint,
  type RouteComfortSnapshot,
} from '../chat';
import { STATIC_OPENING, STATIC_RUN_OPENING } from '../components/RouteBuilderHints';
import { generatePlannedRouteCandidates, type RouteCandidate } from '../../../utils/naturalLanguageRouteCandidates';
import { measureRouteSurface } from '../../../utils/roadAttributes';
import { limitsFromChat, ROUTE_LIMITS_COPY } from '../../../utils/routeLimits';
import { gateCandidates } from '../../../utils/routeLimitGate';
import { flatSpeedKmh } from '../../../utils/routeTargets.js';
import { formatDistance, formatElevation } from '../../../utils/units';
import { missedComfort, type UseAIGenerationReturn } from '../../../hooks/route-builder/useAIGeneration';
import { trackRb2 } from '../telemetry/trackRb2';
import type { ArrivalContext } from '../arrival/arrivalSession';
import type { ComfortLevel } from '../../../utils/comfortLevels';
import type { CorrectionHooks } from '../../../utils/roadCorrections';
import type { Coordinate } from '../../../types/geo';
import type { GenerateOutcome, RouteOptionSummary } from '../chat';
import type { TrafficTolerance } from '../../../utils/trafficStress';

export interface PendingEditReview {
  previous: RouteCheckpoint;
  next: { distance_km: number; elevation_gain_m: number };
  partial: boolean;
}

export interface UseRouteCoachControllerParams {
  userId: string | null;
  accessToken: string | null;
  routeIdFromUrl: string | undefined;
  isMobile: boolean;
  mobileTab: string | null;
  isImperial: boolean;
  sport: 'cycling' | 'running';
  isRun: boolean;
  hasWorkout: boolean;
  arrivalCtx: ArrivalContext | null;
  hasRouteForChat: boolean;
  routeStats: { distance_km?: number; elevation_gain_m?: number } | null;
  routeName: string;
  routeTypeFromStore: string | null;
  viewportCenter: Coordinate | null;
  userLocationCoord: Coordinate | null;
  weatherData: unknown;
  runThresholdPaceSec: number | null;
  trafficTolerance: TrafficTolerance | null;
  comfortLevel: ComfortLevel;
  routeAvoid: { unpaved: boolean; mainRoads: boolean } | null;
  generation: UseAIGenerationReturn;
  setAiSuggestions: (suggestions: unknown[]) => void;
  setRouteNameInStore: (name: string) => void;
  setRouteProfile: (profile: string) => void;
  setRouteStatsInStore: (updater: (prev: Record<string, unknown>) => Record<string, unknown>) => void;
  setGenerateExpanded: (expanded: boolean) => void;
  formControlRef: MutableRefObject<FormPanelControl>;
  correctionHooksRef: MutableRefObject<CorrectionHooks | null>;
  comfortSnapshotRef: MutableRefObject<RouteComfortSnapshot | null>;
}

export function useRouteCoachController({
  userId,
  accessToken,
  routeIdFromUrl,
  isMobile,
  mobileTab,
  isImperial,
  sport,
  isRun,
  hasWorkout,
  arrivalCtx,
  hasRouteForChat,
  routeStats,
  routeName,
  routeTypeFromStore,
  viewportCenter,
  userLocationCoord,
  weatherData,
  runThresholdPaceSec,
  trafficTolerance,
  comfortLevel,
  routeAvoid,
  generation,
  setAiSuggestions,
  setRouteNameInStore,
  setRouteProfile,
  setRouteStatsInStore,
  setGenerateExpanded,
  formControlRef,
  correctionHooksRef,
  comfortSnapshotRef,
}: UseRouteCoachControllerParams) {
  const [planAware, setPlanAware] = useState<boolean>(hasWorkout || !!arrivalCtx);
  const [chatPhase, setChatPhase] = useState<ChatPhase | null>(null);
  const [pendingEditReview, setPendingEditReview] = useState<PendingEditReview | null>(null);
  const [chatUnread, setChatUnread] = useState(0);
  const [chatGuestCap, setChatGuestCap] = useState(false);
  const [coachSignupOpen, setCoachSignupOpen] = useState(false);

  // Persona-voiced chat opener — fetched once per session. Falls back to
  // the static line on any error.
  const [opener, setOpener] = useState<ChatMessage>(STATIC_OPENING);
  const openerRouteReady = !!(routeIdFromUrl && routeStats?.distance_km);
  const openerFetchedWithRouteRef = useRef(false);

  useEffect(() => {
    if (!userId) return;
    if (openerRouteReady && openerFetchedWithRouteRef.current) return;
    if (openerRouteReady) openerFetchedWithRouteRef.current = true;
    let cancelled = false;
    (async () => {
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session?.access_token) return;
        const res = await fetch('/api/route-coach/opener', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify(
            openerRouteReady
              ? {
                  units: isImperial ? 'imperial' : 'metric',
                  routeSnapshot: {
                    distance_km: routeStats?.distance_km,
                    elevation_gain_m: routeStats?.elevation_gain_m,
                    name: routeName || null,
                    routeType: routeTypeFromStore ?? null,
                  },
                }
              : {},
          ),
        });
        if (!res.ok || cancelled) return;
        const { message } = await res.json();
        if (message && !cancelled) {
          setOpener({ id: 'opening', role: 'assistant', text: message, timestamp: 0 });
        }
      } catch {
        /* keep the static opener */
      }
    })();
    return () => { cancelled = true; };
    // routeStats/routeName intentionally read at fetch time only — the
    // effect refires solely on the ready flag flipping.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, openerRouteReady]);

  // A workout attached mid-session (picker or calendar arrival) re-links the
  // coach to the plan; the rider can still flip back to "just riding".
  useEffect(() => {
    if (hasWorkout || arrivalCtx) setPlanAware(true);
  }, [hasWorkout, arrivalCtx]);

  const handlePlanAwareChange = useCallback((next: boolean) => {
    setPlanAware(next);
    trackRb2('chat_plan_aware_toggled', { plan_aware: next });
  }, []);

  const chat = useChatSession({
    routeId: routeIdFromUrl ?? null,
    userId,
    openingMessage: isRun && opener === STATIC_OPENING ? STATIC_RUN_OPENING : opener,
  });

  // Candidates from the latest chat-driven generation, parallel to the
  // `aiSuggestions` store array (same order).
  const chatCandidatesRef = useRef<RouteCandidate[]>([]);
  const lastAppliedRef = useRef<unknown>(null);
  const surfaceCheckSeqRef = useRef(0);

  const appendChatMessage = chat.append;
  const runSurfaceCheck = useCallback(
    (candidate: RouteCandidate) => {
      if (candidate.surface_profile !== 'gravel') return;
      if (candidate.gravel_actual_pct != null) return;
      const geometry = candidate.snapshot.geometry;
      const seq = ++surfaceCheckSeqRef.current;
      void (async () => {
        try {
          const measured = await measureRouteSurface(geometry as Array<[number, number]>);
          if (seq !== surfaceCheckSeqRef.current) return;
          if (!measured || measured.summary.knownKm <= 0) return;
          const unpavedPct = measured.summary.gravelPct;
          appendChatMessage({
            role: 'assistant',
            text: `Surface check: ~${unpavedPct}% unpaved on this one.`,
          });
        } catch {
          /* fail-soft — the route works without the surface line */
        }
      })();
    },
    [appendChatMessage],
  );

  const applyCandidateExtras = useCallback(
    (candidate: RouteCandidate) => {
      if (candidate.name) setRouteNameInStore(candidate.name);
      if (candidate.surface_profile === 'gravel') setRouteProfile('gravel');
      setRouteStatsInStore((prev: Record<string, unknown>) => ({
        ...prev,
        familiarityScore:
          candidate.familiarity_percent != null
            ? { familiarityPercent: candidate.familiarity_percent }
            : null,
      }));
      runSurfaceCheck(candidate);
    },
    [setRouteNameInStore, setRouteProfile, setRouteStatsInStore, runSurfaceCheck],
  );

  // Auto-apply the first suggestion when generate() returns.
  useEffect(() => {
    const first = generation.suggestions[0];
    if (!first || first === lastAppliedRef.current) return;
    lastAppliedRef.current = first;
    generation.selectSuggestion(0);
    const chatCandidate = chatCandidatesRef.current[0];
    if (chatCandidate && chatCandidate.snapshot === first) {
      applyCandidateExtras(chatCandidate);
    }
    setGenerateExpanded(false);
  }, [generation, applyCandidateExtras, setGenerateExpanded]);

  const handleGenerateFromPrompt = useCallback(
    async (prompt: string, opts?: { sport?: 'cycling' | 'running' }): Promise<GenerateOutcome> => {
      const before = useRouteBuilderStore.getState();
      const placedStart = (before.waypoints?.[0]?.position ?? null) as [number, number] | null;
      if (opts?.sport && opts.sport !== before.sport) {
        trackRb2('sport_changed', { from: before.sport, to: opts.sport, via: 'chat' });
        before.setSport(opts.sport);
        generation.clearSuggestions();
      }
      const now = useRouteBuilderStore.getState();
      const routeProfile = now.routeProfile as string;
      const isRunNow = now.sport === 'running';
      try {
        const candidates = await generatePlannedRouteCandidates(prompt, {
          biasCoord: viewportCenter,
          userLocation: userLocationCoord ?? null,
          placedStart,
          weather: (weatherData as Record<string, unknown> | undefined) ?? undefined,
          profile: routeProfile,
          runThresholdPaceSec,
          trafficTolerance,
          comfortLevel: isRunNow ? null : comfortLevel,
          avoid: isRunNow ? null : routeAvoid ?? null,
          useIterativeBuilder: true,
          accessToken,
        });
        if (candidates.length === 0) return { ok: false, reason: 'no_routes' };

        const asked = candidates[0];
        const limits = limitsFromChat(
          prompt,
          {
            distance_km: asked.requested.distanceAsked ? asked.requested.distance_km : null,
            gravelTargetPct: asked.gravel_target_pct,
            climb_m: asked.requested.climb_m ?? null,
            climbMode: asked.requested.climbMode ?? null,
          },
          isRunNow ? null : comfortLevel,
        );
        const kmh = flatSpeedKmh({ goal: 'endurance', routeProfile, thresholdPaceSec: runThresholdPaceSec });
        const gated = await gateCandidates(
          candidates.map((c) => ({
            coordinates: c.snapshot.geometry,
            distance_km: c.snapshot.stats.distance_km,
            elevation_gain_m: c.snapshot.stats.elevation_gain_m,
            gravelPct: c.gravel_actual_pct,
            taggedWays: c.tagged_ways?.length ? c.tagged_ways : null,
            source: c,
          })),
          limits,
          {
            units: { imperial: isImperial },
            extrasForWay: correctionHooksRef.current?.extrasForWay,
            surfaceForWay: correctionHooksRef.current?.surfaceForWay,
          },
        );
        for (const g of gated) g.candidate.source.snapshot = { ...g.candidate.source.snapshot, limits: g.limits };
        const passing = candidates.filter((c) => c.snapshot.limits?.passes);
        trackRb2('ai_limits_checked', {
          path: 'chat',
          candidates: gated.length,
          passed: passing.length,
          misses: gated.flatMap((g) => g.limits.checks.filter((x) => !x.ok).map((x) => x.kind)).join(','),
        });
        clearCheckpoints();

        if (passing.length === 0) {
          const closest = gated[0].candidate.source;
          const targetKm = limits.distance_km ?? closest.requested.distance_km;
          const loopAsk = closest.snapshot.shape !== 'out_back' && closest.snapshot.shape !== 'point_to_point';
          const loopStart = (placedStart ?? userLocationCoord ?? viewportCenter ?? null) as
            | [number, number]
            | null;
          const loop =
            !isRunNow && loopAsk && loopStart
              ? {
                  start: [loopStart[0], loopStart[1]] as [number, number],
                  targetDistance_km: targetKm,
                  level: comfortLevel,
                  surface: (routeProfile === 'gravel' || routeProfile === 'mountain' ? 'gravel' : 'road') as
                    | 'gravel'
                    | 'road',
                  limits,
                  durationMinutes: kmh > 0 ? (targetKm / kmh) * 60 : 0,
                  kmh,
                }
              : null;
          generation.reportLimitMiss(closest.snapshot, loop, { shown: true, comfortLevel: limits.comfortLevel });
          chatCandidatesRef.current = [closest];
          setAiSuggestions([closest.snapshot]);
          trackRb2('ai_limits_none_met', { path: 'chat', candidates: gated.length, shown: true });
          const result = closest.snapshot.limits;
          const comfortMissed = missedComfort(result);
          return {
            ok: true,
            distance_km: closest.snapshot.stats.distance_km,
            elevation_gain_m: closest.snapshot.stats.elevation_gain_m,
            name: closest.name,
            familiarity_percent: closest.familiarity_percent,
            gravel_actual_pct: closest.gravel_actual_pct,
            gravel_target_pct: closest.gravel_target_pct,
            limits_missed: {
              misses: (result?.checks ?? []).filter((c) => !c.ok).map((c) => c.text),
              comfort_level: comfortMissed ? limits.comfortLevel : null,
              comfort_fix: comfortMissed && !!loop,
            },
          };
        }

        generation.clearSuggestions();
        chatCandidatesRef.current = passing;
        setAiSuggestions(passing.map((c) => c.snapshot));
        const candidatesShown = passing;
        const best = candidatesShown[0];
        const options: RouteOptionSummary[] | undefined =
          candidatesShown.length > 1
            ? candidatesShown.map((c, index) => ({
                index,
                name: c.name,
                distance_km: c.snapshot.stats.distance_km,
                elevation_gain_m: c.snapshot.stats.elevation_gain_m,
                direction_label: c.direction_label,
                familiarity_percent: c.familiarity_percent,
                surface_label: c.surface_profile === 'gravel' ? 'gravel-biased' : undefined,
                gravel_actual_pct: c.gravel_actual_pct,
                gravel_target_pct: c.gravel_target_pct,
                gravel_shortfall: c.gravel_shortfall,
                quiet_pct: c.stress_summary?.quietPct ?? null,
                bike_lane_pct: c.facility_summary?.facilityPct ?? null,
                rationale: c.rationale,
                limits: c.snapshot.limits,
              }))
            : undefined;
        return {
          ok: true,
          limits_checked: true,
          distance_km: best.snapshot.stats.distance_km,
          elevation_gain_m: best.snapshot.stats.elevation_gain_m,
          name: best.name,
          familiarity_percent: best.familiarity_percent,
          gravel_actual_pct: best.gravel_actual_pct,
          gravel_target_pct: best.gravel_target_pct,
          gravel_shortfall: best.gravel_shortfall,
          gravel_sparse: best.gravel_sparse,
          options,
        };
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        if (message === 'guest_generation_cap') {
          setChatGuestCap(true);
          return { ok: false, reason: 'guest_cap' };
        }
        return { ok: false, reason: message === 'NO_START' ? 'no_start' : message };
      }
    },
    [
      accessToken,
      viewportCenter,
      userLocationCoord,
      weatherData,
      runThresholdPaceSec,
      setAiSuggestions,
      comfortLevel,
      routeAvoid,
      isImperial,
      generation,
      trafficTolerance,
      correctionHooksRef,
    ],
  );

  const handleSelectRouteOption = useCallback(
    (messageId: string, index: number) => {
      const chosen = generation.selectSuggestion(index);
      if (!chosen) return;
      const candidate = chatCandidatesRef.current[index];
      if (candidate && candidate.snapshot === chosen) {
        applyCandidateExtras(candidate);
      }
      clearCheckpoints();
      setPendingEditReview(null);
      chat.updateMessage(messageId, { selectedOptionIndex: index });
      trackRb2('chat_route_option_selected', { option_index: index });
    },
    [generation, applyCandidateExtras, chat],
  );

  const handleKeepEdit = useCallback(() => {
    setPendingEditReview((p) => {
      if (p) trackRb2('chat_edit_kept', { partial: p.partial });
      return null;
    });
  }, []);

  const appendChatLine = chat.append;
  const handleRevertEdit = useCallback(() => {
    const restored = revertLastChatEdit();
    setPendingEditReview((p) => {
      if (p) trackRb2('chat_edit_reverted', { partial: p.partial });
      return null;
    });
    if (restored) {
      appendChatLine({
        role: 'assistant',
        text: `Reverted — back to ${formatDistance(restored.distance_km, isImperial)}, ${formatElevation(restored.elevation_gain_m, isImperial)} climbing.`,
      });
    }
  }, [appendChatLine, isImperial]);

  // Mobile unread badge: count coach replies landing while the Coach tab isn't open.
  const chatSeenCountRef = useRef(chat.messages.length);
  useEffect(() => {
    if (!isMobile) return;
    if (mobileTab === 'chat') {
      if (chatSeenCountRef.current !== chat.messages.length) {
        chatSeenCountRef.current = chat.messages.length;
      }
      setChatUnread((prev) => {
        if (prev > 0) trackRb2('chat_unread_badge_opened', { count: prev });
        return 0;
      });
      return;
    }
    const unseen = chat.messages
      .slice(chatSeenCountRef.current)
      .filter((m) => m.role === 'assistant' && m.id !== 'opening').length;
    setChatUnread(unseen);
  }, [chat.messages, mobileTab, isMobile]);

  // Clear comfort-fit/keep offer chips once limitMiss is settled (preserve sign-in CTAs).
  const chatUpdateMessage = chat.updateMessage;
  const chatMessages = chat.messages;
  useEffect(() => {
    if (generation.limitMiss) return;
    for (const m of chatMessages) {
      if (m.actions?.some((a) => a.id === 'comfort-fit' || a.id === 'keep')) {
        const remaining = m.actions.filter((a) => a.id !== 'comfort-fit' && a.id !== 'keep');
        chatUpdateMessage(m.id, { actions: remaining.length > 0 ? remaining : undefined });
      }
    }
  }, [generation.limitMiss, chatMessages, chatUpdateMessage]);

  const handleChatAction = useCallback(
    async (messageId: string, action: ChatAction, userText?: string) => {
      if (action.id === 'sign-in') {
        trackRb2('chat_auth_cta_clicked', {});
        setCoachSignupOpen(true);
        return;
      }
      chat.updateMessage(messageId, { actions: undefined });
      trackRb2('chat_limits_action', { action: action.id, typed: !!userText });
      if (action.id === 'keep') {
        generation.dismissLimitMiss();
        if (userText) chat.append({ role: 'user', text: userText });
        return;
      }
      const asked = userText ?? action.label;
      chat.append({ role: 'user', text: asked });
      chat.setProcessing(true);
      setChatPhase('generating');
      try {
        const outcome = await generation.tryComfortLoop();
        chatCandidatesRef.current = [];
        clearCheckpoints();
        setPendingEditReview(null);
        const reply = outcome.ok
          ? `Here's a loop that fits — ${formatDistance(outcome.snapshot.stats.distance_km, isImperial)}, ${formatElevation(outcome.snapshot.stats.elevation_gain_m, isImperial)} climbing. Want me to tweak it?`
          : ROUTE_LIMITS_COPY.comfortLoopNone;
        chat.append({ role: 'assistant', text: reply });
        await chat.persistTurn(asked, reply);
      } finally {
        chat.setProcessing(false);
        setChatPhase(null);
      }
    },
    [chat, generation, isImperial],
  );

  const handleChatSubmit = useCallback(
    (text: string) => {
      const last = [...chat.messages].reverse().find((m) => m.role === 'assistant');
      const offer = last?.actions?.[0];
      if (offer && last && isAffirmativeReply(text)) {
        void handleChatAction(last.id, offer, text.trim());
        return;
      }
      setPendingEditReview(null);
      const conversationHistory = chat.messages
        .filter((m) => m.id !== 'opening')
        .map((m) => ({ role: m.role, content: m.text }))
        .slice(-CHAT_HISTORY_WINDOW);
      void submitChatMessage({
        input: text,
        hasRoute: hasRouteForChat,
        routeId: routeIdFromUrl ?? null,
        conversationHistory,
        isImperial,
        planAware,
        append: chat.append,
        setProcessing: chat.setProcessing,
        markRefused: chat.markRefused,
        onPhase: setChatPhase,
        onEditOutcome: ({ previous, next, partial }) => {
          setPendingEditReview({
            previous,
            next,
            partial,
          });
        },
        formPanelControl: formControlRef.current,
        persistTurn: chat.persistTurn,
        onGenerateFromPrompt: handleGenerateFromPrompt,
        sport,
        comfortSnapshot: comfortSnapshotRef.current,
      });
    },
    [
      sport,
      handleChatAction,
      hasRouteForChat,
      routeIdFromUrl,
      isImperial,
      planAware,
      chat.messages,
      chat.append,
      chat.setProcessing,
      chat.markRefused,
      chat.persistTurn,
      handleGenerateFromPrompt,
      formControlRef,
      comfortSnapshotRef,
    ],
  );

  return {
    chat,
    planAware,
    handlePlanAwareChange,
    chatPhase,
    pendingEditReview,
    setPendingEditReview,
    chatUnread,
    chatGuestCap,
    setChatGuestCap,
    coachSignupOpen,
    setCoachSignupOpen,
    chatCandidatesRef,
    lastAppliedRef,
    handleSelectRouteOption,
    handleKeepEdit,
    handleRevertEdit,
    handleChatAction,
    handleChatSubmit,
  };
}
