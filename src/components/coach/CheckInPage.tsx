/**
 * CheckInPage — Coach check-ins view inside /coach (?view=check-ins).
 *
 * Composes: weekly planned-vs-actual bar, morning readiness card (when no
 * check-in yet), plan deviation cards, correction proposals, check-in
 * narrative, deep FIT analysis, recommendation + acknowledgment, and intake
 * interview gate.
 *
 * Follow-up questions hand off to the unified /coach Chat view via
 * `onAskAboutCheckIn` instead of maintaining a separate chat box.
 */

import { useCallback, useEffect, useState } from 'react';
import { Stack, Text, Center, Loader, Paper, Group, Button } from '@mantine/core';
import { useNavigate } from 'react-router-dom';
import { ChatCircleDots, Sparkle } from '@phosphor-icons/react';
import { useAuth } from '../../contexts/AuthContext.jsx';
import { supabase } from '../../lib/supabase';
import { fetchPlannedSessions } from '../../lib/calendar/readPlannedSessions';
import { weekRangeKeys, getTodayString } from '../../utils/dateUtils';
import { useCoachCheckIn } from '../../hooks/useCoachCheckIn';
import { useDeviations } from '../../hooks/useDeviations';
import CheckInNarrative from './CheckInNarrative';
import CheckInWeekBar from './CheckInWeekBar';
import CheckInRecommendationCard from './CheckInRecommendation';
import CheckInAcknowledgment from './CheckInAcknowledgment';
import CorrectionProposalCard from './CorrectionProposalCard';
import DeepRideAnalysis from './DeepRideAnalysis';
import DeviationCard from './DeviationCard';
import FatigueCheckinCard from './FatigueCheckinCard';
import IntakeInterview from './IntakeInterview';
import type { PersonaId, DecisionType } from '../../types/checkIn';
import type { AdjustmentOption, CoachPersona } from '../../lib/training/types';

interface CheckInPageProps {
  plannedWorkouts?: any[];
  activities?: any[];
  ftp?: number | null;
  /** Hand off a follow-up question to the unified /coach Chat view. */
  onAskAboutCheckIn?: (prompt: string, checkInId: string) => void;
}

export default function CheckInPage({
  plannedWorkouts: plannedProp,
  activities: activitiesProp,
  ftp: ftpProp,
  onAskAboutCheckIn,
}: CheckInPageProps) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const userId = user?.id;
  const {
    currentCheckIn,
    pendingProposal,
    loading,
    persona,
    hasCompletedIntake,
    makeDecision,
    applyProposalDecision,
    markSeen,
    currentDecision,
    savePersona,
    requestCheckIn,
    generating,
    generateError,
  } = useCoachCheckIn(userId);

  const {
    deviations,
    resolveDeviation,
    resolving: deviationResolving,
  } = useDeviations(userId);

  const [showIntake, setShowIntake] = useState(false);

  // Self-fetch current week's live calendar + activities + FTP when mounted
  // directly inside /coach (where TrainingDashboard isn't passing them down).
  const needsWeekFetch = plannedProp === undefined || activitiesProp === undefined || ftpProp === undefined;
  const [fetchedPlanned, setFetchedPlanned] = useState<any[]>([]);
  const [fetchedActivities, setFetchedActivities] = useState<any[]>([]);
  const [fetchedFtp, setFetchedFtp] = useState<number | null>(null);

  const loadWeekData = useCallback(async () => {
    if (!userId || !needsWeekFetch) return;
    try {
      const week = weekRangeKeys(getTodayString());
      if (!week) return;
      const startIso = new Date(`${week.startKey}T00:00:00`).toISOString();
      const [plannedRows, activitiesRes, profileRes] = await Promise.all([
        fetchPlannedSessions(userId, { from: week.startKey, to: week.endKeyInclusive }),
        supabase
          .from('activities')
          .select('id, start_date, start_date_local, rss, tss, moving_time, average_watts, effective_power, normalized_power, average_heartrate, type, sport_type, is_hidden, duplicate_of')
          .eq('user_id', userId)
          .is('duplicate_of', null)
          .or('is_hidden.eq.false,is_hidden.is.null')
          .gte('start_date', startIso)
          .order('start_date', { ascending: false }),
        supabase
          .from('user_profiles')
          .select('ftp')
          .eq('id', userId)
          .maybeSingle(),
      ]);
      setFetchedPlanned(plannedRows || []);
      setFetchedActivities(activitiesRes.data || []);
      setFetchedFtp(profileRes.data?.ftp ?? null);
    } catch (err) {
      console.warn('CheckInPage week load failed:', err);
    }
  }, [userId, needsWeekFetch]);

  useEffect(() => {
    loadWeekData();
  }, [loadWeekData]);

  useEffect(() => {
    if (!needsWeekFetch) return;
    const onUpdated = () => { loadWeekData(); };
    window.addEventListener('training-plan-updated', onUpdated);
    window.addEventListener('training-plan-activated', onUpdated);
    return () => {
      window.removeEventListener('training-plan-updated', onUpdated);
      window.removeEventListener('training-plan-activated', onUpdated);
    };
  }, [needsWeekFetch, loadWeekData]);

  const plannedWorkouts = plannedProp ?? fetchedPlanned;
  const activities = activitiesProp ?? fetchedActivities;
  const ftp = ftpProp !== undefined ? ftpProp : fetchedFtp;

  const handleDeviationResolve = (deviationId: string, option: AdjustmentOption) => {
    resolveDeviation(deviationId, option);
  };

  // Show intake interview if user hasn't completed it
  useEffect(() => {
    if (!loading && !hasCompletedIntake && userId) {
      setShowIntake(true);
    }
  }, [loading, hasCompletedIntake, userId]);

  // Mark check-in as seen when viewed
  useEffect(() => {
    if (currentCheckIn && !currentCheckIn.seen) {
      markSeen(currentCheckIn.id);
    }
  }, [currentCheckIn, markSeen]);

  const handleIntakeComplete = (personaId: PersonaId) => {
    savePersona(personaId, 'intake');
    setShowIntake(false);
  };

  const handleDecision = async (decision: DecisionType, summary: string) => {
    if (!currentCheckIn) return;
    const mutation = currentCheckIn.recommendation?.planned_mutation ?? null;
    await makeDecision(currentCheckIn.id, decision, summary, mutation);
  };

  const handleAskFollowUp = () => {
    if (!currentCheckIn) return;
    const prompt = currentCheckIn.recommendation
      ? 'Walk me through your latest check-in recommendation and what happens if I adjust it.'
      : 'Let’s talk through my latest check-in and what I should focus on next.';
    if (onAskAboutCheckIn) {
      onAskAboutCheckIn(prompt, currentCheckIn.id);
    } else {
      navigate(`/coach?q=${encodeURIComponent(prompt)}`);
    }
  };

  if (loading) {
    return (
      <Center py="xl">
        <Loader size="sm" color="var(--color-teal)" />
      </Center>
    );
  }

  // Intake interview gate
  if (showIntake && userId) {
    return (
      <IntakeInterview
        opened={showIntake}
        onComplete={handleIntakeComplete}
        userId={userId}
      />
    );
  }

  // No check-in available
  if (!currentCheckIn) {
    return (
      <Stack gap="lg" pb={{ base: 64, sm: 0 }}>
        {/* Morning readiness check-in */}
        <FatigueCheckinCard />

        {/* Deviation cards (shown even without a check-in) */}
        {deviations.map(dev => (
          <DeviationCard
            key={dev.id}
            deviation={dev}
            persona={(persona || 'pragmatist') as CoachPersona}
            daysToQuality={2}
            swapFeasible={true}
            isNearRace={false}
            onResolve={handleDeviationResolve}
            resolving={deviationResolving}
          />
        ))}

        {/* Correction proposal (proactive TFI adjustment) */}
        {pendingProposal && (
          <CorrectionProposalCard
            proposal={pendingProposal}
            onDecision={applyProposalDecision}
          />
        )}

        <Paper
          p="xl"
          withBorder
          style={{
            borderRadius: 0,
            borderColor: 'var(--tribos-border-default)',
            textAlign: 'center',
          }}
        >
          <Stack align="center" gap="sm">
            <Sparkle size={32} color="var(--color-teal)" style={{ opacity: 0.5 }} />
            <Text size="lg" fw={600}>No check-in yet</Text>
            <Text size="sm" c="dimmed" maw={400}>
              Your coaching check-in will appear here after your next synced activity,
              or you can request one now based on your latest training.
            </Text>
            {generateError && (
              <Text size="sm" c="red">{generateError}</Text>
            )}
            <Button
              variant="outline"
              color="teal"
              leftSection={<Sparkle size={16} />}
              loading={generating}
              onClick={requestCheckIn}
              style={{ borderRadius: 0 }}
            >
              Request Check-In
            </Button>
          </Stack>
        </Paper>
      </Stack>
    );
  }

  return (
    <Stack gap="lg" pb={{ base: 64, sm: 0 }}>
      {/* Header */}
      <Group justify="space-between">
        <Text size="xs" fw={700} tt="uppercase" ff="monospace" c="dimmed">
          Coach Check-In
        </Text>
        <Group gap="sm">
          <Button
            variant="subtle"
            size="xs"
            color="teal"
            leftSection={<Sparkle size={14} />}
            loading={generating}
            onClick={requestCheckIn}
            style={{ borderRadius: 0 }}
          >
            New Check-In
          </Button>
          <Text size="xs" c="dimmed">
            {new Date(currentCheckIn.created_at).toLocaleDateString('en-US', {
              weekday: 'short',
              month: 'short',
              day: 'numeric',
            })}
          </Text>
        </Group>
      </Group>
      {generateError && (
        <Text size="sm" c="red">{generateError}</Text>
      )}

      {/* Week bar — live data from the training calendar */}
      <CheckInWeekBar
        plannedWorkouts={plannedWorkouts}
        activities={activities}
        ftp={ftp}
      />

      {/* Plan deviation cards */}
      {deviations.map(dev => (
        <DeviationCard
          key={dev.id}
          deviation={dev}
          persona={(persona || 'pragmatist') as CoachPersona}
          daysToQuality={2}
          swapFeasible={true}
          isNearRace={false}
          onResolve={handleDeviationResolve}
          resolving={deviationResolving}
        />
      ))}

      {/* Correction proposal (proactive TFI adjustment) */}
      {pendingProposal && (
        <CorrectionProposalCard
          proposal={pendingProposal}
          onDecision={applyProposalDecision}
        />
      )}

      {/* Coaching narrative + deviation callout */}
      <CheckInNarrative
        narrative={currentCheckIn.narrative}
        deviationCallout={currentCheckIn.deviation_callout}
        nextSessionPurpose={currentCheckIn.next_session_purpose}
        personaId={currentCheckIn.persona_id as PersonaId}
      />

      {/* Deep FIT-driven session analysis (lazy, hides itself if no FIT data) */}
      {currentCheckIn.activity_id && (
        <DeepRideAnalysis activityId={currentCheckIn.activity_id} />
      )}

      {/* Recommendation card (if any) */}
      {currentCheckIn.recommendation && (
        <CheckInRecommendationCard
          recommendation={currentCheckIn.recommendation}
          onDecision={handleDecision}
          existingDecision={currentDecision?.decision as DecisionType | null ?? null}
        />
      )}

      {/* Acknowledgment (after decision) */}
      {currentDecision && (
        <CheckInAcknowledgment
          personaId={currentCheckIn.persona_id as PersonaId}
          decision={currentDecision.decision as DecisionType}
        />
      )}

      {/* Hand off follow-up questions to the unified /coach Chat */}
      <Paper
        p="md"
        withBorder
        style={{ borderRadius: 0, borderColor: 'var(--tribos-border-default)' }}
      >
        <Group justify="space-between" align="center" gap="sm" wrap="wrap">
          <Text size="sm" c="dimmed">
            Questions about this check-in or want to adjust the week?
          </Text>
          <Button
            size="xs"
            color="dark"
            radius={0}
            leftSection={<ChatCircleDots size={15} />}
            onClick={handleAskFollowUp}
          >
            Ask in Chat →
          </Button>
        </Group>
      </Paper>
    </Stack>
  );
}
