import { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { Card, Text, Group, Badge, Stack, ActionIcon, Button, Paper, Box, Flex, Drawer, Collapse, UnstyledButton, Modal } from '@mantine/core';
import { notifications } from '@mantine/notifications';
import { useMediaQuery } from '@mantine/hooks';
import { supabase } from '../lib/supabase';
import { useAuth } from '../contexts/AuthContext';

// Either library: a run picked from the planner must resolve like a ride.
import { getAnyWorkoutById as getWorkoutById } from '../data/workoutLookup';
import { isStrengthSession } from '../../api/utils/entrySport.js';
import { resolvePlannedWorkoutShape } from '../lib/training/plannedWorkoutShape';
import { isSkippedSession } from '../../api/utils/sessionSkipped.js';
import { SkipSessionModal } from './training/SkipSessionModal';
import { useCoachCommandBar } from './coach';
import { formatLocalDate, addDays, parseLocalDate } from '../utils/dateUtils';
import { getCalendarRange } from '../lib/calendar/getCalendarRange';
import { moveEntry, swapEntries, createEntry, deleteEntry, updateEntry, setEntryStatus, countUpcomingClearable, clearUpcomingEntries } from '../lib/calendar/calendarMutations';
import { toPlannedWorkoutShapes } from '../lib/calendar/plannedWorkoutAdapter';
import { listPendingProposals, acceptProposal, rejectProposal, describeOp, explainReason } from '../lib/calendar/calendarProposals';
import RaceGoalModal from './RaceGoalModal';
import { useCrossTraining } from '../hooks/useCrossTraining';
import CrossTrainingModal from './CrossTrainingModal';
import { WorkoutModal } from './planner/WorkoutModal';
import MobileCalendarAgenda from './calendar/MobileCalendarAgenda';
import CalendarLegend from './calendar/CalendarLegend';
import CalendarDayCell from './calendar/CalendarDayCell';
import { CalendarHeader, ProposalStrip, HeldBar } from './calendar/CalendarBars';
import { DayAvailabilityModal } from './calendar/DayAvailabilityModal';
import {
  computeWeeklyChangeRebalance,
  executeRebalancePlan,
  formatShortDate,
} from '../lib/calendar/availabilityRebalance';
import { resolveDateAvailability } from '../../api/utils/availability.js';
import { useRunThresholds } from '../hooks/useRunThresholds';
import { WorkoutLibrarySidebar } from './planner/WorkoutLibrarySidebar';
import { Barbell, CalendarX, CaretDown, CaretRight, Cloud, CloudLightning, CloudRain, CloudSun, Heartbeat, Moon, PersonSimpleRun, PersonSimpleWalk, Snowflake, Sun, Trash, X } from '@phosphor-icons/react';
import { useWeatherForecast } from '../hooks/useWeatherForecast';
import { useRouteBuilderStore } from '../stores/routeBuilderStore';
import { formatTemperature } from '../utils/weather';
import { buildWorkoutRouteHref } from '../utils/workoutRouteHref';
import { useActivityAutoLink } from '../hooks/useActivityAutoLink';
import { useUserAvailability } from '../hooks/useUserAvailability';
import { useTrainingPlan } from '../hooks/useTrainingPlan';
import { AvailabilitySettings } from './settings/AvailabilitySettings';
import { useWorkoutAdaptations } from '../hooks/useWorkoutAdaptations';
import { AdaptationInsightsPanel } from './planner/AdaptationInsightsPanel';
import { AdaptationFeedbackModal } from './planner/AdaptationFeedbackModal';
import { shouldPromptForFeedback } from '../utils/adaptationTrigger';

/**
 * Enhanced Training Calendar Component
 * Displays monthly calendar with planned workouts, completed rides,
 * weekly summaries, race goals, and workout editing capabilities
 */
const TrainingCalendar = ({ activePlan, rides = [], formatDistance: formatDistanceProp, ftp, onPlanUpdated, isImperial = false, refreshKey = 0 }) => {
  const runThresholds = useRunThresholds();
  const todayKey = formatLocalDate(new Date());
  const { user } = useAuth();
  const navigate = useNavigate();

  // Weather forecast for calendar days
  const viewport = useRouteBuilderStore.getState().viewport;
  const { forecast: weatherForecast } = useWeatherForecast(
    viewport?.latitude ?? null,
    viewport?.longitude ?? null
  );

  // Map OpenWeatherMap icon codes to Phosphor icons
  const getWeatherIcon = (iconCode, size = 12) => {
    const code = iconCode?.slice(0, 2);
    const isNight = iconCode?.endsWith('n');
    switch (code) {
      case '01': return isNight ? <Moon size={size} /> : <Sun size={size} />;
      case '02': return isNight ? <Cloud size={size} /> : <CloudSun size={size} />;
      case '03': return <Cloud size={size} />;
      case '04': return <Cloud size={size} weight="fill" />;
      case '09': case '10': return <CloudRain size={size} />;
      case '11': return <CloudLightning size={size} />;
      case '13': return <Snowflake size={size} />;
      default: return <Cloud size={size} />;
    }
  };

  // Anchor = Monday of last week (rolling 4-week view starts here)
  const [anchorDate, setAnchorDate] = useState(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const dow = today.getDay(); // 0=Sun, 1=Mon...
    const daysBack = dow === 0 ? 13 : dow + 6; // back to last week's Monday
    const lastMonday = new Date(today);
    lastMonday.setDate(today.getDate() - daysBack);
    return lastMonday;
  });
  const [plannedWorkouts, setPlannedWorkouts] = useState([]);
  // The inclusive date range plannedWorkouts was loaded for. The availability
  // rebalancer only places sessions inside it: a day outside was never read,
  // so it would look open even if it held a race.
  const [plannedRange, setPlannedRange] = useState(null);
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [selectedWorkout, setSelectedWorkout] = useState(null);
  const [selectedDate, setSelectedDate] = useState(null);
  // True when the detail modal is open in "add to an empty day" mode.
  const [isAddMode, setIsAddMode] = useState(false);
  const [saving, setSaving] = useState(false);

  // "Clear planned sessions" state. clearCount is the number of upcoming
  // incomplete planned workouts the action will delete (fetched on open so the
  // confirm dialog shows an accurate total, not just the visible 4-week window).
  const [clearModalOpen, setClearModalOpen] = useState(false);
  const [clearCount, setClearCount] = useState(null);
  const [clearing, setClearing] = useState(false);

  // Race goals state
  const [raceGoals, setRaceGoals] = useState([]);
  // Tap-to-lift / tap-to-place. This is the primary gesture, not an alternative
  // to drag: HTML5 drag-and-drop does not fire on touch at all, so on a phone
  // or iPad dragging a session has never once worked.
  const [heldEntryId, setHeldEntryId] = useState(null);
  // The session the skip dialog is open for, or null.
  const [skipTarget, setSkipTarget] = useState(null);
  const { open: openCoach } = useCoachCommandBar();
  // Set when a placement lands on an occupied day — swap, or stack both?
  const [placePrompt, setPlacePrompt] = useState(null);
  // Coach changes the server withheld for the athlete to accept. Without this
  // the coach says "I've put that up for you to accept" and there is nothing
  // to accept it with — which is where the weekend swap went.
  const [proposals, setProposals] = useState([]);
  const [reviewing, setReviewing] = useState(null);
  const [deciding, setDeciding] = useState(false);
  const [raceGoalModalOpen, setRaceGoalModalOpen] = useState(false);
  const [selectedRaceGoal, setSelectedRaceGoal] = useState(null);

  // Cross-training state
  const { fetchActivities, activities: crossTrainingActivities } = useCrossTraining();
  const [crossTrainingModalOpen, setCrossTrainingModalOpen] = useState(false);
  const [crossTrainingDate, setCrossTrainingDate] = useState(null);

  // Modal planned workout state (mapped from raw Supabase row to PlannerWorkout shape)
  const [modalPlannedWorkout, setModalPlannedWorkout] = useState(null);
  const [modalWorkoutDef, setModalWorkoutDef] = useState(null);
  // Set when the profile is a stand-in (inferred / read from notes / steady
  // fallback) so the modal can say so under the chart.
  const [modalStructureNote, setModalStructureNote] = useState(null);

  // Drag and drop state
  const [draggedWorkout, setDraggedWorkout] = useState(null);
  const [dragOverDate, setDragOverDate] = useState(null);
  // True while a workout is being dragged out of the library sidebar (so the
  // calendar can highlight drop targets even though `draggedWorkout` — which
  // only tracks reschedule drags — is null).
  const [libraryDragActive, setLibraryDragActive] = useState(false);

  // Workout library sidebar (drag-to-add) state
  const isMobile = useMediaQuery('(max-width: 768px)');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileLibraryOpen, setMobileLibraryOpen] = useState(false);
  const [sidebarFilter, setSidebarFilter] = useState({
    category: null,
    searchQuery: '',
    difficulty: null,
  });
  // Mobile tap-to-assign: the library workout the user picked to drop on a day.
  const [selectedWorkoutId, setSelectedWorkoutId] = useState(null);

  // Helper to get plan start date (supports both old and new schema)
  const getPlanStartDate = (plan) => plan?.started_at || plan?.start_date;

  // Load planned workouts for current 4-week view.
  // User-scoped (not plan-scoped): the calendar shows ALL of the athlete's planned
  // workouts in range regardless of which plan they belong to, so coach adds, manual
  // adds, and any plan's workouts are always visible. refreshKey lets the parent force
  // a reload when workouts are added externally; activePlan?.id stays in deps so the
  // view also reloads when the active plan switches.
  useEffect(() => {
    if (!user?.id) return;
    loadPlannedWorkouts();
  }, [user?.id, activePlan?.id, anchorDate, refreshKey]);

  // Pending coach proposals. Polled on the same triggers as the calendar
  // rather than subscribed to: Realtime costs ~13 Postgres connections just
  // for being active (see CLAUDE.md), and a proposal appears in response to a
  // coach turn the athlete just took, not out of nowhere.
  const loadProposals = async () => {
    if (!user?.id) return;
    setProposals(await listPendingProposals(user.id));
  };

  useEffect(() => {
    if (!user?.id) return;
    loadProposals();
    // A coach turn on another surface (the command bar, Today) can create one,
    // and both already fire this event when they change the calendar.
    const onUpdate = () => loadProposals();
    window.addEventListener('training-plan-updated', onUpdate);
    return () => window.removeEventListener('training-plan-updated', onUpdate);
  }, [user?.id, refreshKey]);

  /** Accept a proposal, then say exactly what landed and what did not. */
  const decideProposal = async (proposal, accept) => {
    if (!user?.id) return;
    setDeciding(true);
    try {
      if (!accept) {
        const ok = await rejectProposal(user.id, proposal.id);
        notifications.show({
          title: ok ? 'Dismissed' : 'Could not dismiss that',
          message: ok ? 'Nothing on your calendar changed.' : 'Try again in a moment.',
          color: ok ? 'gray' : 'red',
        });
      } else {
        const result = await acceptProposal(user.id, proposal);
        const parts = [];
        if (result.applied > 0) parts.push(`${result.applied} change${result.applied === 1 ? '' : 's'} made`);
        // A skip is not a failure and not a success — the session was gone.
        if (result.skipped > 0) parts.push(`${result.skipped} skipped (no longer on your calendar)`);
        if (result.failed > 0) parts.push(`${result.failed} didn't go through`);
        notifications.show({
          title: result.failed > 0 ? 'Partly applied' : 'Applied',
          message: parts.join(' · ') || 'Nothing needed changing.',
          color: result.failed > 0 ? 'yellow' : 'teal',
          autoClose: 8000,
        });
        await loadPlannedWorkouts();
        if (onPlanUpdated) onPlanUpdated();
      }
      setReviewing(null);
      await loadProposals();
    } finally {
      setDeciding(false);
    }
  };

  // Auto-link completed cycling rides to planned workouts on the same day.
  useActivityAutoLink({
    userId: user?.id,
    activities: rides,
    plannedWorkouts,
    ftp,
    onLinked: () => {
      loadPlannedWorkouts();
      if (onPlanUpdated) onPlanUpdated();
    },
  });

  // Availability + reshuffle (calendar-first per-date overrides + weekly defaults)
  const [availabilitySettingsOpen, setAvailabilitySettingsOpen] = useState(false);
  const [reshufflePromptOpen, setReshufflePromptOpen] = useState(false);
  const [isReshuffling, setIsReshuffling] = useState(false);
  const [availabilityModalDate, setAvailabilityModalDate] = useState(null);
  const {
    weeklyAvailability,
    dateOverrides: rawDateOverrides,
    preferences: availabilityPreferences,
    loadAvailability,
    setDateOverride,
    setDateOverrideRange,
    removeDateOverride,
    removeDateOverrideRange,
    getAvailabilityForDate: hookGetAvailabilityForDate,
  } = useUserAvailability({ userId: user?.id, autoLoad: true });

  const dateOverrides = useMemo(
    () => (rawDateOverrides instanceof Map ? rawDateOverrides : new Map()),
    [rawDateOverrides],
  );

  const getAvailabilityForDate = useMemo(() => {
    if (typeof hookGetAvailabilityForDate === 'function') {
      return hookGetAvailabilityForDate;
    }
    return (date) => {
      const key = typeof date === 'string' ? date : formatLocalDate(date);
      return resolveDateAvailability(key, weeklyAvailability, dateOverrides);
    };
  }, [hookGetAvailabilityForDate, weeklyAvailability, dateOverrides]);

  // Fallback helper for any legacy callers; calendar rebalancing now runs
  // directly on calendar_entries via availabilityRebalance.ts.
  useTrainingPlan({ userId: user?.id, autoLoad: false });

  const openDayAvailabilityModal = (date) => {
    if (!date) return;
    const key = typeof date === 'string' ? date : formatLocalDate(date);
    setAvailabilityModalDate(key);
  };

  const handleDayAvailabilitySubmit = async (payload) => {
    if (!user?.id) return;
    const { dates, mode, status, maxDurationMinutes, notes, applyRebalance, askCoach, plan } = payload;

    // Snapshot previous overrides for these dates so Undo can restore them.
    const previousOverrides = dates.map((d) => ({
      date: d,
      prev: dateOverrides.get(d) ?? null,
    }));

    let saved = false;
    if (mode === 'reset') {
      saved = dates.length === 1
        ? await removeDateOverride(dates[0])
        : await removeDateOverrideRange(dates);
    } else if (dates.length === 1) {
      saved = await setDateOverride({
        date: dates[0],
        status,
        maxDurationMinutes,
        notes,
      });
    } else {
      saved = await setDateOverrideRange(dates, {
        status,
        maxDurationMinutes,
        notes,
      });
    }

    if (!saved) {
      notifications.show({
        title: 'Could not save availability',
        message: 'Please try again.',
        color: 'red',
      });
      return;
    }

    setAvailabilityModalDate(null);

    let rebalanceResult = null;
    if (applyRebalance && plan.actions.length > 0) {
      rebalanceResult = await executeRebalancePlan(user.id, plan);
      await loadPlannedWorkouts();
      if (onPlanUpdated) onPlanUpdated();
    }

    const restoreAll = async () => {
      if (rebalanceResult?.undo) {
        await rebalanceResult.undo();
      }
      for (const { date, prev } of previousOverrides) {
        if (prev) {
          await setDateOverride({
            date,
            status: prev.status,
            maxDurationMinutes: prev.maxDurationMinutes,
            notes: prev.notes,
          });
        } else {
          await removeDateOverride(date);
        }
      }
      await loadPlannedWorkouts();
      if (onPlanUpdated) onPlanUpdated();
    };

    const dateLabel = dates.length === 1
      ? formatShortDate(dates[0])
      : `${formatShortDate(dates[0])} – ${formatShortDate(dates[dates.length - 1])}`;

    const actionVerb =
      mode === 'reset'
        ? `Restored ${dateLabel} to weekly default`
        : mode === 'block'
          ? `Blocked ${dateLabel}`
          : mode === 'cap'
            ? `Capped ${dateLabel} to ${maxDurationMinutes}m`
            : `Freed up ${dateLabel}`;

    const rebalanceNote =
      rebalanceResult && rebalanceResult.applied > 0
        ? ` · adjusted ${rebalanceResult.applied} session${rebalanceResult.applied === 1 ? '' : 's'}`
        : '';
    // Every write reports, failures included: a partly applied rebalance used
    // to show the same teal success toast as a complete one.
    const failedCount = rebalanceResult?.failed ?? 0;
    const failedNote = failedCount > 0
      ? ` · ${failedCount} change${failedCount === 1 ? '' : 's'} failed`
      : '';

    notifications.show({
      title: `${actionVerb}${rebalanceNote}${failedNote}`,
      message: failedCount > 0
        ? 'Some sessions were not adjusted, so check those days. Tap to undo the rest.'
        : 'Tap to undo',
      color: failedCount > 0 ? 'yellow' : 'teal',
      autoClose: 7000,
      onClick: restoreAll,
    });

    if (askCoach && plan?.coachPrompt) {
      openCoach(plan.coachPrompt);
    }
  };

  // Adaptation insights + feedback (ported from the planner)
  const [adaptationsOpen, setAdaptationsOpen] = useState(false);
  const [feedbackModalOpen, setFeedbackModalOpen] = useState(false);
  const [selectedAdaptation, setSelectedAdaptation] = useState(null);
  const [weekSummary, setWeekSummary] = useState(null);
  const {
    adaptations,
    insights,
    loading: adaptationsLoading,
    fetchAdaptations,
    getWeekSummary,
    updateAdaptationFeedback,
    dismissInsight,
    applyInsight,
  } = useWorkoutAdaptations({ userId: user?.id });

  // The insights panel summarizes the *current* week (Monday of this week),
  // independent of the 4-week scroll anchor.
  const currentWeekStart = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const dow = today.getDay(); // 0=Sun, 1=Mon...
    const daysBack = dow === 0 ? 6 : dow - 1; // back to this week's Monday
    const monday = new Date(today);
    monday.setDate(today.getDate() - daysBack);
    return formatLocalDate(monday);
  }, []);

  // Fetch adaptations + week summary for the current week
  useEffect(() => {
    if (!user?.id) return;
    const weekEnd = new Date(currentWeekStart);
    weekEnd.setDate(weekEnd.getDate() + 14); // fetch 2 weeks
    fetchAdaptations({ weekStart: currentWeekStart, weekEnd: weekEnd.toISOString().split('T')[0] });
    getWeekSummary(currentWeekStart).then(setWeekSummary);
  }, [user?.id, currentWeekStart, fetchAdaptations, getWeekSummary]);

  // Auto-prompt for feedback on the first adaptation that needs it (but not
  // while the edit modal is open, so the two modals don't fight).
  useEffect(() => {
    if (adaptations.length === 0 || editModalOpen) return;
    const needsFeedback = adaptations.find(
      (a) => !a.userFeedback?.reason && shouldPromptForFeedback(a)
    );
    if (needsFeedback && !feedbackModalOpen) {
      setSelectedAdaptation(needsFeedback);
      setFeedbackModalOpen(true);
    }
  }, [adaptations, feedbackModalOpen, editModalOpen]);

  const adaptationsNeedingFeedback = useMemo(
    () => adaptations.filter((a) => !a.userFeedback?.reason && shouldPromptForFeedback(a)).length,
    [adaptations]
  );

  const handleAdaptationFeedback = async (reason, notes) => {
    if (!selectedAdaptation) return;
    await updateAdaptationFeedback(selectedAdaptation.id, { reason, notes });
    setFeedbackModalOpen(false);
    setSelectedAdaptation(null);
  };

  const handleViewAdaptation = (adaptation) => {
    setSelectedAdaptation(adaptation);
    setFeedbackModalOpen(true);
  };

  const handleDismissInsight = (insightId) => dismissInsight(insightId);

  const handleApplyInsight = async (insightId) => {
    const insight = insights.find((i) => i.id === insightId);
    if (!insight?.suggestedAction) return;
    await applyInsight(insightId);
  };

  const loadPlannedWorkouts = async () => {
    if (!user?.id) return;

    try {
      // Calculate date range for the 4-week rolling view
      const startDateStr = formatLocalDate(anchorDate);
      const endDateStr = formatLocalDate(addDays(anchorDate, 28));

      // Reads come from calendar_entries now, translated into the field names
      // this component already renders (see plannedWorkoutAdapter).
      //
      // WHY: a row in planned_workouts belongs to a PLAN, so anything outside
      // the plan's duration_weeks window cannot exist there. This athlete's
      // plan ends 2026-10-01 and their cyclocross season runs to 2026-12-05 —
      // eight of nine races, and all 32 sessions the coach generated around
      // them, fall outside it. In calendar_entries a row belongs to the
      // ATHLETE, keyed (user_id, date, slot), so a December race is just a row.
      //
      // This also un-splits the writers: the coach already writes
      // calendar_entries, so what it schedules now appears here rather than
      // succeeding invisibly in a table this surface never read.
      const range = await getCalendarRange(user.id, startDateStr, endDateStr);
      setPlannedWorkouts(toPlannedWorkoutShapes(range.entries, getPlanStartDate(activePlan)));
      setPlannedRange({ from: startDateStr, to: endDateStr });
    } catch (error) {
      console.error('Failed to load planned workouts:', error);
    }
  };

  // Load race goals for current month view
  useEffect(() => {
    if (!user?.id) return;
    loadRaceGoals();
  }, [user?.id, anchorDate]);

  const loadRaceGoals = async () => {
    try {
      // Calculate date range for the 4-week rolling view
      const startDateStr = formatLocalDate(anchorDate);
      const endDateStr = formatLocalDate(addDays(anchorDate, 28));

      console.log('Calendar loading race goals for range:', startDateStr, 'to', endDateStr);

      const { data, error } = await supabase
        .from('race_goals')
        .select('*')
        .eq('user_id', user.id)
        .gte('race_date', startDateStr)
        .lte('race_date', endDateStr)
        .order('race_date', { ascending: true });

      if (error) {
        throw error;
      }

      console.log('Calendar loaded race goals:', data?.length || 0, data);

      if (data) {
        setRaceGoals(data);
      }
    } catch (error) {
      console.error('Failed to load race goals:', error);
    }
  };

  // Races for a date, from calendar_entries first.
  //
  // Migration 115 copied every race_goals row into calendar_entries, so a
  // calendar reading BOTH tables renders each race twice — The Rad is in both
  // under different ids. calendar_entries is the calendar's source because it
  // is the only one that holds the nine cyclocross races the coach created;
  // race_goals is consulted only for a date calendar_entries doesn't cover, so
  // nothing that used to show up disappears.
  //
  // race_goals itself stays: the Race tab still owns priority, goal time,
  // target TFI and results. It just isn't a second calendar.
  const getRaceGoalForDate = (date) => {
    if (!date) return null;
    const dateStr = formatLocalDate(date);
    const entryRace = plannedWorkouts.find(
      (w) => w.entry_type === 'race' && w.scheduled_date === dateStr
    );
    if (entryRace) {
      // `details` holds what migration 115 (and raceEntrySync) copied from
      // race_goals — priority, distance, goals, route. Spread it so the chip
      // styles by real priority and so editing from here does not hand the
      // modal a race with every field blanked, which it would then save.
      return {
        ...(entryRace.details || {}),
        id: entryRace.id,
        name: entryRace.name,
        race_date: dateStr,
        race_type: entryRace.workout_type || entryRace.details?.race_type,
        notes: entryRace.notes,
      };
    }
    return raceGoals.find(r => r.race_date === dateStr);
  };

  // Load cross-training activities for current 4-week view
  useEffect(() => {
    if (!user?.id) return;

    const startDateStr = formatLocalDate(anchorDate);
    const endDateStr = formatLocalDate(addDays(anchorDate, 28));

    // Fetch activities using the hook
    fetchActivities(startDateStr, endDateStr).catch(err => {
      // Degrade gracefully (calendar still renders) but log the real error
      console.error('Error loading cross-training activities:', err);
    });
  }, [user?.id, anchorDate, fetchActivities]);

  // Open cross-training modal
  const openCrossTrainingModal = (date) => {
    setCrossTrainingDate(formatLocalDate(date));
    setCrossTrainingModalOpen(true);
  };

  // Open race goal modal
  const openRaceGoalModal = (raceGoal, date) => {
    setSelectedRaceGoal(raceGoal);
    setSelectedDate(date);
    setRaceGoalModalOpen(true);
  };

  // Navigate to the route builder with workout context. Opens RB2 (with the
  // interval overlay) when the user is in the v2 cohort, else the v1 builder.
  const handleCreateRoute = (e, workout, date) => {
    e.stopPropagation(); // Prevent opening edit modal
    const href = buildWorkoutRouteHref(workout, formatLocalDate(date));
    navigate(href);
  };

  // Get 28 days for the rolling 4-week view (always starts on a Monday)
  const getRolling4Weeks = () => {
    const days = [];
    for (let i = 0; i < 28; i++) {
      days.push(addDays(anchorDate, i));
    }
    return days;
  };

  // Every entry on a date, in slot order. User-scoped: match by scheduled_date
  // across all loaded workouts (no activePlan requirement).
  //
  // ALL of them, not the first. This used to be a `.find`, so a day drew one
  // session and silently hid the rest — every two-a-day since multisport
  // phase 3 (a ride + a run, a run + the coach's strength session) showed only
  // whichever entry loaded first. The rows were written; the calendar just
  // never drew them.
  const getWorkoutsForDate = (date) => {
    if (!date) return [];
    const dateStr = formatLocalDate(date);
    // Races render through getRaceGoalForDate, so exclude them here or a race
    // day draws twice — once as the race banner and once as a session chip.
    return plannedWorkouts
      .filter((w) => w.scheduled_date === dateStr && w.entry_type !== 'race')
      .sort((a, b) => (a.slot ?? 0) - (b.slot ?? 0));
  };

  // Get rides for a specific date
  const getRidesForDate = (date) => {
    if (!date) return [];

    // Use formatLocalDate to avoid timezone issues
    const dateStr = formatLocalDate(date);

    return rides.filter(ride => {
      const rideDate = new Date(ride.start_date || ride.recorded_at || ride.created_at);
      const rideDateStr = formatLocalDate(rideDate);
      return rideDateStr === dateStr;
    });
  };

  // Get cross-training activities for a specific date
  const getCrossTrainingForDate = (date) => {
    if (!date || !crossTrainingActivities) return [];

    const dateStr = formatLocalDate(date);
    return crossTrainingActivities.filter(activity => activity.activity_date === dateStr);
  };

  // Helper to get icon for cross-training category
  const getCrossTrainingIcon = (category) => {
    switch (category) {
      case 'strength': return <Barbell size={10} />;
      case 'flexibility': return <PersonSimpleWalk size={10} />;
      case 'cardio': return <PersonSimpleRun size={10} />;
      case 'recovery': return <PersonSimpleWalk size={10} />;
      default: return <Heartbeat size={10} />;
    }
  };

  // Navigate by 1 week
  const previousWeek = () => {
    setAnchorDate(prev => addDays(prev, -7));
  };

  const nextWeek = () => {
    setAnchorDate(prev => addDays(prev, 7));
  };

  // Reset to default rolling view (last week's Monday)
  const goToToday = () => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const dow = today.getDay();
    const daysBack = dow === 0 ? 13 : dow + 6;
    const lastMonday = new Date(today);
    lastMonday.setDate(today.getDate() - daysBack);
    setAnchorDate(lastMonday);
  };

  // The status a session had before a change, so undo puts back exactly
  // that, including a skip and its reason.
  const statusBefore = (workout) =>
    workout.completed ? 'done' : isSkippedSession(workout) ? 'skipped' : 'planned';
  const restoreStatus = (workout) => () =>
    setEntryStatus(user.id, workout.id, statusBefore(workout), { skippedReason: workout.skipped_reason ?? null });

  // Toggle workout completion. Ticking a skipped session marks it done.
  const toggleWorkoutCompletion = async (workout) => {
    if (!user?.id || !workout?.id) return;
    const next = workout.completed ? 'planned' : 'done';
    await runCalendarChange(
      () => setEntryStatus(user.id, workout.id, next),
      next === 'done' ? `Marked ${workout.name} done` : `${workout.name} is planned again`,
      restoreStatus(workout),
    );
  };

  // Skip a session on purpose. A skip is the athlete's decision, so it pins
  // (setEntryStatus does), and the coach can be asked to rebalance the week.
  const skipSession = async (workout, reason, askCoach) => {
    if (!user?.id || !workout?.id) return;
    setSkipTarget(null);
    setHeldEntryId(null);
    const ok = await runCalendarChange(
      () => setEntryStatus(user.id, workout.id, 'skipped', { skippedReason: reason }),
      `Skipped ${workout.name}`,
      restoreStatus(workout),
    );
    if (ok !== false && askCoach) {
      const day = parseLocalDate(workout.scheduled_date).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
      openCoach(
        `I'm skipping ${workout.name} on ${day}${reason ? ` (${reason})` : ''}. Can you adjust the rest of my week?`,
      );
    }
  };

  const unskipSession = async (workout) => {
    if (!user?.id || !workout?.id) return;
    setHeldEntryId(null);
    await runCalendarChange(
      () => setEntryStatus(user.id, workout.id, 'planned'),
      `${workout.name} is planned again`,
      restoreStatus(workout),
    );
  };

  // Map a raw Supabase workout row to PlannerWorkout shape for WorkoutModal.
  // The definition always carries a ridable structure: a library workout when
  // the row names one, otherwise a shape resolved from the row's type, length
  // and notes (see `resolvePlannedWorkoutShape`). Most arc/coach rows name no
  // library workout, and without this the modal showed a name and no profile.
  const mapToModalWorkout = (raw) => {
    if (!raw) return null;
    const shape = resolvePlannedWorkoutShape(raw);
    return {
      id: raw.id || '',
      planId: raw.plan_id || '',
      sportType: null,
      planPriority: 'primary',
      scheduledDate: raw.scheduled_date || '',
      workoutId: raw.workout_id || null,
      workoutType: raw.workout_type || null,
      name: raw.name || '',
      targetTSS: raw.target_rss ?? raw.target_tss ?? 0,
      targetDuration: raw.target_duration || 0,
      notes: raw.notes || '',
      completed: raw.completed || false,
      completedAt: raw.completed_at || null,
      activityId: raw.activity_id || null,
      actualTSS: raw.actual_rss ?? raw.actual_tss ?? null,
      actualDuration: raw.actual_duration || null,
      workout: shape?.workout ?? null,
      structureNote: shape?.note ?? null,
    };
  };

  // Open edit modal for a workout or date
  const openEditModal = (workout, date) => {
    setIsAddMode(false);
    setSelectedWorkout(workout);
    setSelectedDate(date);

    const mappedWorkout = mapToModalWorkout(workout);
    setModalPlannedWorkout(mappedWorkout);
    setModalWorkoutDef(mappedWorkout?.workout || null);
    setModalStructureNote(mappedWorkout?.structureNote || null);

    setEditModalOpen(true);
  };

  // A tap on a day in the mobile agenda: place a held session, drop a picked
  // library workout, or add one to an empty day. (Tapping a session card
  // opens it; the card's move button lifts it.)
  const handleMobileDayTap = (date) => {
    if (selectedWorkoutId) {
      handleAddFromLibrary(selectedWorkoutId, date);
      setSelectedWorkoutId(null);
      return;
    }
    if (heldEntryId) {
      const held = getWorkoutsForDate(date).find((w) => w.id === heldEntryId);
      if (held) {
        setHeldEntryId(null);
        openEditModal(held, date);
      } else {
        placeEntry(heldEntryId, date);
      }
      return;
    }
    if (getWorkoutsForDate(date).filter((w) => w.workout_type !== 'rest').length === 0) {
      openAddModal(date);
    }
  };

  // Open the detail modal in "add" mode for an empty day (pick a workout to add).
  const openAddModal = (date) => {
    setIsAddMode(true);
    setSelectedWorkout(null);
    setSelectedDate(date);
    setModalPlannedWorkout(null);
    setModalWorkoutDef(null);
    setModalStructureNote(null);
    setEditModalOpen(true);
  };

  // Save workout changes from WorkoutModal (receives camelCase updates).
  // No activePlan guard: an entry belongs to the athlete, not to a plan, so a
  // December session with no plan around it is as editable as tomorrow's.
  const handleModalSave = async (updates) => {
    if (!user?.id || !selectedWorkout?.id) return;

    const before = {
      target_load: selectedWorkout.target_rss ?? selectedWorkout.target_tss ?? null,
      target_duration_min: selectedWorkout.target_duration ?? null,
      notes: selectedWorkout.notes ?? null,
    };
    const patch = {
      target_load: updates.targetTSS ?? null,
      target_duration_min: updates.targetDuration ?? null,
      notes: updates.notes ?? null,
    };

    const ok = await runCalendarChange(
      () => updateEntry(user.id, selectedWorkout.id, patch),
      `Saved ${selectedWorkout.name}`,
      () => updateEntry(user.id, selectedWorkout.id, before),
    );
    if (ok) setEditModalOpen(false);
  };

  // Delete workout. This is the one destructive gesture on the calendar, so it
  // is also the one that most needs an undo — recreated on the same day from
  // the row as it was. The new row gets a new id; nothing on the calendar
  // addresses an entry by id across a delete, so that is invisible.
  const deleteWorkout = async () => {
    if (!user?.id || !selectedWorkout?.id) return;
    const gone = selectedWorkout;
    setSaving(true);
    try {
      const ok = await runCalendarChange(
        () => deleteEntry(user.id, gone.id),
        `Removed ${gone.name}`,
        () => createEntry(user.id, gone.scheduled_date, {
          type: gone.entry_type || 'workout',
          title: gone.name,
          workout_id: gone.workout_id,
          workout_type: gone.workout_type,
          target_load: gone.target_rss ?? gone.target_tss ?? null,
          target_duration_min: gone.target_duration ?? null,
          notes: gone.notes ?? null,
        }),
      );
      if (ok) setEditModalOpen(false);
    } finally {
      setSaving(false);
    }
  };

  // Open the "clear planned sessions" confirm dialog, fetching the exact count of
  // upcoming incomplete planned workouts (today onward) so the user sees what the
  // action will remove before confirming.
  const openClearModal = async () => {
    if (!user?.id) return;
    setClearCount(null);
    setClearModalOpen(true);
    try {
      setClearCount(await countUpcomingClearable(user.id, formatLocalDate(new Date())));
    } catch (error) {
      console.error('Failed to count planned workouts:', error);
      setClearCount(0);
    }
  };

  // Delete all upcoming incomplete planned workouts (today onward) for the user.
  // Completed sessions and past history are preserved, as are logged activities.
  const handleClearPlanned = async () => {
    if (!user?.id) return;
    setClearing(true);
    try {
      // No undo offered here, and deliberately: this is a bulk delete behind a
      // confirmation modal that names the count, and an undo toast that can
      // only restore rows it captured would be a worse promise than none.
      const ok = await runCalendarChange(
        () => clearUpcomingEntries(user.id, formatLocalDate(new Date())),
        'Calendar cleared',
      );
      if (ok) {
        setClearModalOpen(false);
        // Let other surfaces (dashboard, Today) refresh.
        window.dispatchEvent(new CustomEvent('training-plan-updated'));
      }
    } finally {
      setClearing(false);
    }
  };

  // Drag and drop handlers
  const handleDragStart = (e, workout, date) => {
    if (!workout || workout.workout_type === 'rest') {
      e.preventDefault();
      return;
    }
    setDraggedWorkout({ workout, sourceDate: date });
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', workout.id);
  };

  const handleDragOver = (e, date) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    // Highlight for both reschedule drags (draggedWorkout) and library drags.
    if (date && (draggedWorkout || libraryDragActive)) {
      // Use formatLocalDate for consistent date comparison
      setDragOverDate(formatLocalDate(date));
    }
  };

  const handleDragLeave = () => {
    setDragOverDate(null);
  };

  const handleDragEnd = () => {
    setDraggedWorkout(null);
    setDragOverDate(null);
  };

  // Add a workout from the library onto a day (drag-drop or mobile tap).
  // Replaces any existing workout on that day (matches prior planner behavior).
  const handleAddFromLibrary = async (workoutId, targetDate, overrides = null) => {
    // No plan required and no window to fall outside of. The two guards that
    // used to be here — `!activePlan` and the `duration_weeks` clamp — are why
    // a race in December could not be added: the athlete's plan ends
    // 2026-10-01 and their cyclocross season runs to 2026-12-05.
    if (!user || !targetDate) return;

    try {
      const workout = getWorkoutById(workoutId);
      if (!workout) return;

      const scheduledDate = formatLocalDate(targetDate);

      // ADDS, never REPLACES. The old code deleted whatever was on that day
      // first, because `UNIQUE (plan_id, scheduled_date)` made a second row
      // impossible — so adding a session silently destroyed the one already
      // there. Slots make a double day legitimate, so a second entry just
      // takes the next slot.
      const created = await createEntry(user.id, scheduledDate, {
        title: workout.name,
        workout_id: workoutId,
        workout_type: workout.category || null,
        target_load: overrides?.targetTSS ?? workout.targetTSS ?? null,
        target_duration_min: overrides?.duration ?? workout.duration ?? null,
        source: 'manual',
      });

      if (!created.success) {
        notifications.show({
          title: 'Could not add that workout',
          message: created.error || 'The change did not go through.',
          color: 'red',
        });
        return;
      }

      await loadPlannedWorkouts();
      if (onPlanUpdated) onPlanUpdated();

      notifications.show({
        title: `Added ${workout.name}`,
        message: `${formatDayLabel(scheduledDate)} · tap to undo`,
        color: 'teal',
        autoClose: 6000,
        onClick: async () => {
          const back = await deleteEntry(user.id, created.data.id);
          if (back?.success) {
            await loadPlannedWorkouts();
            if (onPlanUpdated) onPlanUpdated();
          }
        },
      });
    } catch (error) {
      console.error('Failed to add workout from library:', error);
      notifications.show({ title: 'Error', message: 'Failed to add workout', color: 'red' });
    }
  };

  // Add the workout chosen in the modal (empty-day add mode).
  const handleAddWorkoutFromModal = async (workoutId, overrides) => {
    if (!selectedDate) return;
    await handleAddFromLibrary(workoutId, selectedDate, overrides);
    setIsAddMode(false);
    setEditModalOpen(false);
  };

  // Swap an existing planned workout to a different library workout.
  const handleChangeWorkout = async (workoutId) => {
    if (!selectedWorkout?.id) return;
    const def = getWorkoutById(workoutId);
    if (!def) return;

    if (!user?.id) return;
    const targetRss = def.targetTSS || 0;
    const sport = def.sportType === 'running'
      ? 'running'
      : isStrengthSession({ workout_type: def.category, workout_id: workoutId }) ? 'other' : 'cycling';
    // The old structure belongs to the old workout. Leaving it in
    // details.prescription drew the previous intervals under the new name, so
    // drop it (keeping timing and race fields) and let the library workout be
    // the session.
    const prevDetails = selectedWorkout.details && typeof selectedWorkout.details === 'object'
      ? selectedWorkout.details
      : null;
    const nextDetails = prevDetails ? { ...prevDetails } : null;
    if (nextDetails) delete nextDetails.prescription;
    const before = {
      workout_id: selectedWorkout.workout_id,
      workout_type: selectedWorkout.workout_type,
      title: selectedWorkout.name,
      target_load: selectedWorkout.target_rss ?? selectedWorkout.target_tss ?? null,
      target_duration_min: selectedWorkout.target_duration ?? null,
      details: prevDetails,
      ...(selectedWorkout.sport ? { sport: selectedWorkout.sport } : {}),
    };

    const ok = await runCalendarChange(
      () => updateEntry(user.id, selectedWorkout.id, {
        workout_id: workoutId,
        workout_type: def.category,
        title: def.name,
        target_load: targetRss,
        target_duration_min: def.duration || 0,
        details: nextDetails && Object.keys(nextDetails).length > 0 ? nextDetails : null,
        sport,
      }),
      `Changed to ${def.name}`,
      () => updateEntry(user.id, selectedWorkout.id, before),
    );
    if (!ok) return;

    // Reflect the swap in the open modal so the profile/timeline update in place.
    const updatedRow = {
      ...selectedWorkout,
      workout_id: workoutId,
      workout_type: def.category,
      name: def.name,
      target_duration: def.duration || 0,
      target_tss: targetRss,
      target_rss: targetRss,
      details: nextDetails && Object.keys(nextDetails).length > 0 ? nextDetails : null,
      sport,
    };
    setSelectedWorkout(updatedRow);
    const mapped = mapToModalWorkout(updatedRow);
    setModalPlannedWorkout(mapped);
    setModalWorkoutDef(mapped?.workout || null);
    setModalStructureNote(mapped?.structureNote || null);
  };

  /**
   * Place the held (or dragged) entry on a day.
   *
   * This replaces 227 lines, most of which were the three-write
   * park/move/restore dance with rollback that `UNIQUE (plan_id,
   * scheduled_date)` forced on the old table: park the occupant on 1900-01-01,
   * move the dragged row in, move the occupant to the source date, and unwind
   * by hand if any step failed. On `calendar_entries` the key is
   * `(user_id, date, slot)`, so a swap is two plain updates and lives in
   * `swapEntries`.
   *
   * Also gone: the `!activePlan` return and the `duration_weeks` clamp. Those
   * are why a December race could not be placed — the athlete's plan ends
   * 2026-10-01 and their cyclocross season runs to 2026-12-05, so the calendar
   * refused every date past the plan's edge, silently for a tap and with a
   * "outside the plan duration" warning for a drag.
   */
  const placeEntry = async (entryId, targetDate, { sourceDate } = {}) => {
    if (!user?.id || !entryId || !targetDate) return;

    const targetKey = formatLocalDate(targetDate);
    const moving = plannedWorkouts.find((w) => w.id === entryId);
    if (!moving) return;
    if (moving.scheduled_date === targetKey) {
      setHeldEntryId(null);
      setDraggedWorkout(null);
      return;
    }

    // A day that already holds something is a question, not an error: did they
    // mean to swap the two, or to stack both on that day? Guessing either way
    // is how a weekend ends up wrong.
    const occupant = plannedWorkouts.find(
      (w) => w.scheduled_date === targetKey && w.entry_type !== 'race' && w.id !== entryId
    );
    if (occupant) {
      setPlacePrompt({ moving, occupant, targetKey, sourceDate });
      return;
    }

    await runCalendarChange(
      () => moveEntry(user.id, entryId, targetKey),
      `Moved ${moving.name} to ${formatDayLabel(targetKey)}`,
      () => moveEntry(user.id, entryId, moving.scheduled_date),
    );
    setHeldEntryId(null);
    setDraggedWorkout(null);
  };

  /** Run a mutation, report it, and offer an undo. Never silent either way. */
  const runCalendarChange = async (apply, successMessage, undo) => {
    const result = await apply();
    if (!result?.success) {
      notifications.show({
        title: 'Could not update the calendar',
        message: result?.error || 'The change did not go through.',
        color: 'red',
      });
      return false;
    }
    await loadPlannedWorkouts();
    if (onPlanUpdated) onPlanUpdated();
    notifications.show({
      title: successMessage,
      message: undo ? 'Tap to undo' : undefined,
      color: 'teal',
      autoClose: 6000,
      onClick: undo
        ? async () => {
            const back = await undo();
            if (back?.success) {
              await loadPlannedWorkouts();
              if (onPlanUpdated) onPlanUpdated();
            }
          }
        : undefined,
    });
    return true;
  };

  const formatDayLabel = (dateKey) => {
    const d = parseLocalDate(dateKey);
    return d
      ? d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
      : dateKey;
  };

  const handleDrop = async (e, targetDate) => {
    e.preventDefault();
    setDragOverDate(null);

    // Library drag-to-add tags its payload; a reschedule drag sets only text/plain.
    let libraryPayload = null;
    try {
      const raw = e.dataTransfer.getData('application/json');
      if (raw) libraryPayload = JSON.parse(raw);
    } catch {
      libraryPayload = null;
    }
    if (libraryPayload?.source === 'library' && libraryPayload.workoutId) {
      setLibraryDragActive(false);
      await handleAddFromLibrary(libraryPayload.workoutId, targetDate);
      return;
    }

    if (!draggedWorkout || !targetDate) {
      setDraggedWorkout(null);
      return;
    }
    await placeEntry(draggedWorkout.workout.id, targetDate, {
      sourceDate: draggedWorkout.sourceDate,
    });
  };

  // Format distance - use prop if provided, otherwise use isImperial to format
  const formatDistance = formatDistanceProp || ((km) => {
    if (!km) return isImperial ? '0 mi' : '0 km';
    if (isImperial) {
      return `${(km * 0.621371).toFixed(1)} mi`;
    }
    return `${km.toFixed(1)} km`;
  });

  const days = getRolling4Weeks();
  const rangeLabel = `${anchorDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} – ${addDays(anchorDate, 27).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;

  // Workout library sidebar (shared by the desktop rail and the mobile drawer).
  const librarySidebar = (
    <WorkoutLibrarySidebar
      filter={sidebarFilter}
      onFilterChange={(partial) => setSidebarFilter((prev) => ({ ...prev, ...partial }))}
      onDragStart={() => setLibraryDragActive(true)}
      onDragEnd={() => setLibraryDragActive(false)}
      onWorkoutTap={(workoutId) => {
        setSelectedWorkoutId(workoutId);
        setMobileLibraryOpen(false);
      }}
      isMobile={isMobile}
    />
  );

  return (
    <Stack gap="md">
      {/* The plan strip and week summary live in /train's PlanWeekCard above
          the tabs; this panel starts with what only the calendar knows. */}
      {/* Training Insights — collapsible, directly under the weekly summary */}
      {activePlan && (weekSummary || adaptations.length > 0 || insights.length > 0) && (
        <Paper p="md" withBorder>
          <UnstyledButton onClick={() => setAdaptationsOpen((o) => !o)} style={{ width: '100%' }}>
            <Group justify="space-between">
              <Group gap="xs">
                {adaptationsOpen ? <CaretDown size={16} /> : <CaretRight size={16} />}
                <Text fw={600} size="sm">Training Insights</Text>
                {adaptationsNeedingFeedback > 0 && (
                  <Badge color="terracotta" size="sm" variant="filled">
                    {adaptationsNeedingFeedback}
                  </Badge>
                )}
              </Group>
              <Text size="xs" c="dimmed">{adaptationsOpen ? 'Hide' : 'Show'}</Text>
            </Group>
          </UnstyledButton>
          <Collapse in={adaptationsOpen}>
            <Box mt="sm">
              <AdaptationInsightsPanel
                weekStart={currentWeekStart}
                adaptations={adaptations}
                insights={insights}
                weekSummary={weekSummary}
                onDismissInsight={handleDismissInsight}
                onApplyInsight={handleApplyInsight}
                onViewAdaptation={handleViewAdaptation}
                isLoading={adaptationsLoading}
              />
            </Box>
          </Collapse>
        </Paper>
      )}

      {/* Mobile tap-to-assign banner */}
      {isMobile && selectedWorkoutId && (
        <Paper p="xs" withBorder style={{ borderLeft: '3px solid var(--color-teal)' }}>
          <Group justify="space-between" wrap="nowrap">
            <Text size="sm" fw={500}>
              Tap a day to add {getWorkoutById(selectedWorkoutId)?.name || 'workout'}
            </Text>
            <ActionIcon variant="subtle" color="gray" onClick={() => setSelectedWorkoutId(null)}>
              <X size={16} />
            </ActionIcon>
          </Group>
        </Paper>
      )}

      {/* Calendar + workout library */}
      <Flex gap="md" align="flex-start">
        {/* Desktop library rail */}
        {!isMobile && sidebarOpen && (
          <Box
            style={{
              width: 280,
              flexShrink: 0,
              alignSelf: 'stretch',
              position: 'sticky',
              top: 80,
              height: 'calc(100vh - 120px)',
            }}
          >
            {librarySidebar}
          </Box>
        )}

        <Card style={{ flex: 1, minWidth: 0 }}>
        <CalendarHeader
          isMobile={isMobile}
          sidebarOpen={sidebarOpen}
          rangeLabel={rangeLabel}
          onToggleSidebar={() => setSidebarOpen((o) => !o)}
          onOpenMobileLibrary={() => setMobileLibraryOpen(true)}
          onOpenAvailability={() => setAvailabilitySettingsOpen(true)}
          onClear={openClearModal}
          onToday={goToToday}
          onPrevious={previousWeek}
          onNext={nextWeek}
        />

        {/* Coach changes waiting on the athlete.
            The server withholds a coach change when it touches more than one
            session, one the athlete already adjusted, or one already done —
            and the coach then tells them "I've put that up for you to accept".
            Until this banner existed that sentence was false: the proposal
            went into a table nothing read. */}
        <ProposalStrip proposals={proposals} onReview={setReviewing} />

        {/* Held bar — the whole tap-to-place model is invisible without it.
            Nothing else on screen tells the athlete a session is "picked up". */}
        <HeldBar
          heldWorkout={heldEntryId ? plannedWorkouts.find((w) => w.id === heldEntryId) ?? null : null}
          onUnskip={unskipSession}
          onSkip={setSkipTarget}
          onCancel={() => setHeldEntryId(null)}
        />

        <SkipSessionModal
          opened={!!skipTarget}
          sessionName={skipTarget?.name || 'this session'}
          dateLabel={
            skipTarget?.scheduled_date
              ? parseLocalDate(skipTarget.scheduled_date).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })
              : ''
          }
          onClose={() => setSkipTarget(null)}
          onSkip={(reason, askCoach) => skipSession(skipTarget, reason, askCoach)}
        />

        {/* Show info about no content yet */}
        {!activePlan && rides.length === 0 && plannedWorkouts.length === 0 && (
          <Text style={{ color: 'var(--color-text-muted)' }} ta="center" py="xl">
            No activities recorded yet. Connect a device or upload rides and runs to see them on the calendar.
          </Text>
        )}

        {/* Show calendar if there's a plan, any planned workouts, OR rides */}
        {(activePlan || rides.length > 0 || plannedWorkouts.length > 0) && (
          <>
            {isMobile ? (
              <MobileCalendarAgenda
                days={days}
                getAvailabilityForDate={getAvailabilityForDate}
                getWorkoutsForDate={getWorkoutsForDate}
                getRidesForDate={getRidesForDate}
                getRaceGoalForDate={getRaceGoalForDate}
                weatherForecast={weatherForecast}
                getWeatherIcon={getWeatherIcon}
                formatDistance={formatDistance}
                formatTemperature={formatTemperature}
                isImperial={isImperial}
                todayKey={todayKey}
                thresholdPaceSec={runThresholds.thresholdPaceSec}
                heldEntryId={heldEntryId}
                placing={!!heldEntryId || !!selectedWorkoutId}
                onOpenDayAvailability={openDayAvailabilityModal}
                onOpenSession={(workout, date) => {
                  // While placing, the tap belongs to the day.
                  if (heldEntryId || selectedWorkoutId) {
                    handleMobileDayTap(date);
                    return;
                  }
                  openEditModal(workout, date);
                }}
                onDayTap={handleMobileDayTap}
                onToggleDone={toggleWorkoutCompletion}
                onLift={setHeldEntryId}
                onOpenRace={openRaceGoalModal}
              />
            ) : (
            <>
            {/* Day Names */}
            <div style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(7, 1fr)',
              gap: '4px',
              marginBottom: '8px'
            }}>
              {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(day => (
                <Text key={day} size="xs" fw={600} style={{ color: 'var(--color-text-muted)' }} ta="center">
                  {day}
                </Text>
              ))}
            </div>

            {/* Calendar Grid */}
            <div style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(7, 1fr)',
              gap: '4px'
            }}>
              {days.map((date, index) => (
                <CalendarDayCell
                  key={index}
                  date={date}
                  index={index}
                  dayAvailability={date ? getAvailabilityForDate(date) : null}
                  dragOverDate={dragOverDate}
                  formatDistance={formatDistance}
                  ftp={ftp}
                  getCrossTrainingForDate={getCrossTrainingForDate}
                  getCrossTrainingIcon={getCrossTrainingIcon}
                  getRaceGoalForDate={getRaceGoalForDate}
                  getRidesForDate={getRidesForDate}
                  getWeatherIcon={getWeatherIcon}
                  getWorkoutsForDate={getWorkoutsForDate}
                  handleAddFromLibrary={handleAddFromLibrary}
                  handleCreateRoute={handleCreateRoute}
                  handleDragEnd={handleDragEnd}
                  handleDragLeave={handleDragLeave}
                  handleDragOver={handleDragOver}
                  handleDragStart={handleDragStart}
                  handleDrop={handleDrop}
                  heldEntryId={heldEntryId}
                  isImperial={isImperial}
                  onOpenDayAvailability={openDayAvailabilityModal}
                  openAddModal={openAddModal}
                  openCrossTrainingModal={openCrossTrainingModal}
                  openEditModal={openEditModal}
                  openRaceGoalModal={openRaceGoalModal}
                  placeEntry={placeEntry}
                  runThresholds={runThresholds}
                  selectedWorkoutId={selectedWorkoutId}
                  setHeldEntryId={setHeldEntryId}
                  setSelectedWorkoutId={setSelectedWorkoutId}
                  todayKey={todayKey}
                  toggleWorkoutCompletion={toggleWorkoutCompletion}
                  weatherForecast={weatherForecast}
                />
              ))}
            </div>
            </>
            )}

            <CalendarLegend onAddRace={() => openRaceGoalModal(null, null)} />
          </>
        )}
        </Card>
      </Flex>

      {/* Mobile workout library drawer */}
      <Drawer
        opened={isMobile && mobileLibraryOpen}
        onClose={() => setMobileLibraryOpen(false)}
        position="bottom"
        size="80%"
        title="Workout Library"
        padding={0}
      >
        <Box style={{ height: '70vh' }}>{librarySidebar}</Box>
      </Drawer>

      {/* Per-day availability modal (block / cap / free up / range + live rebalance preview) */}
      <DayAvailabilityModal
        opened={!!availabilityModalDate}
        dateKey={availabilityModalDate}
        todayKey={todayKey}
        currentAvailability={availabilityModalDate ? getAvailabilityForDate(availabilityModalDate) : null}
        weeklyAvailability={weeklyAvailability}
        dateOverrides={dateOverrides}
        preferences={availabilityPreferences}
        entries={plannedWorkouts}
        knownRange={plannedRange}
        onClose={() => setAvailabilityModalDate(null)}
        onSubmit={handleDayAvailabilitySubmit}
      />

      {/* Availability Settings Drawer */}
      <Drawer
        opened={availabilitySettingsOpen}
        onClose={() => setAvailabilitySettingsOpen(false)}
        title="Training Availability"
        position={isMobile ? 'bottom' : 'right'}
        size={isMobile ? '90%' : 'lg'}
      >
        <AvailabilitySettings
          userId={user?.id}
          onAvailabilityChange={async () => {
            if (typeof loadAvailability === 'function') {
              await loadAvailability();
            }
            if (plannedWorkouts.some((w) => w.scheduled_date >= todayKey && w.workout_type !== 'rest' && !w.completed)) {
              setReshufflePromptOpen(true);
            }
          }}
        />
      </Drawer>

      {/* Reshuffle prompt — appears when weekly availability changes with upcoming sessions */}
      {reshufflePromptOpen && (
        <Box
          style={{
            position: 'fixed',
            bottom: isMobile ? 'calc(76px + env(safe-area-inset-bottom, 0px))' : 20,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 1000,
            maxWidth: 420,
            width: '90%',
          }}
        >
          <Paper p="md" radius={0} withBorder style={{ borderColor: 'var(--color-ink)' }}>
            <Stack gap="xs">
              <Group gap="xs" wrap="nowrap">
                <CalendarX size={18} color="var(--mantine-color-terracotta-5)" />
                <Text size="sm" fw={500}>Your weekly availability changed</Text>
              </Group>
              <Text size="xs" c="dimmed">
                Would you like to rebalance upcoming sessions off newly blocked days?
              </Text>
              <Group gap="xs" justify="flex-end">
                <Button variant="subtle" size="xs" color="gray" onClick={() => setReshufflePromptOpen(false)}>
                  Not now
                </Button>
                <Button
                  variant="filled"
                  size="xs"
                  color="teal"
                  loading={isReshuffling}
                  onClick={async () => {
                    if (!user?.id) return;
                    setIsReshuffling(true);
                    try {
                      const plan = computeWeeklyChangeRebalance({
                        entries: plannedWorkouts,
                        weeklyAvailability,
                        dateOverrides,
                        preferences: availabilityPreferences,
                        todayKey,
                        knownRange: plannedRange,
                      });
                      setReshufflePromptOpen(false);

                      if (plan.actions.length === 0) {
                        notifications.show({
                          title: 'No Changes Needed',
                          message: 'All upcoming sessions already fit your schedule',
                          color: 'blue',
                        });
                        return;
                      }

                      const result = await executeRebalancePlan(user.id, plan);
                      await loadPlannedWorkouts();
                      if (onPlanUpdated) onPlanUpdated();

                      notifications.show({
                        title: `Updated ${result.applied} session${result.applied === 1 ? '' : 's'}`
                          + (result.failed > 0 ? ` · ${result.failed} couldn't be changed` : ''),
                        message: result.failed > 0
                          ? 'Some sessions are still on blocked days. Tap to undo the rest.'
                          : 'Tap to undo',
                        color: result.failed > 0 ? 'yellow' : 'teal',
                        autoClose: 7000,
                        onClick: async () => {
                          await result.undo();
                          await loadPlannedWorkouts();
                          if (onPlanUpdated) onPlanUpdated();
                        },
                      });
                    } finally {
                      setIsReshuffling(false);
                    }
                  }}
                >
                  Rebalance Schedule
                </Button>
              </Group>
            </Stack>
          </Paper>
        </Box>
      )}

      {/* Adaptation Feedback Modal (shared with planner) */}
      <AdaptationFeedbackModal
        adaptation={selectedAdaptation}
        opened={feedbackModalOpen}
        onClose={() => {
          setFeedbackModalOpen(false);
          setSelectedAdaptation(null);
        }}
        onSubmit={handleAdaptationFeedback}
      />

      {/* Workout Detail + Edit Modal (shared with planner) */}
      <WorkoutModal
        workout={modalWorkoutDef}
        plannedWorkout={modalPlannedWorkout}
        opened={editModalOpen}
        onClose={() => { setEditModalOpen(false); setIsAddMode(false); }}
        onSave={handleModalSave}
        onDelete={deleteWorkout}
        onChangeWorkout={handleChangeWorkout}
        onAddWorkout={handleAddWorkoutFromModal}
        isAdd={isAddMode}
        structureNote={modalStructureNote}
        entry={!isAddMode && selectedWorkout ? selectedWorkout : null}
        anchors={{ ftp, thresholdPaceSec: runThresholds.thresholdPaceSec }}
        scheduledDate={selectedDate ? formatLocalDate(selectedDate) : undefined}
      />

      {/* Review a coach proposal.
          Shows the change BEFORE → AFTER per operation, because "accept" is
          only a real decision if the athlete can see what they are accepting.
          Accepting pins every session it touches: an accepted change is a
          decision they made, so the coach's next edit to the same session has
          to ask again. */}
      <Modal
        opened={!!reviewing}
        onClose={() => setReviewing(null)}
        title="Your coach suggests"
        centered
        radius={0}
        size="lg"
      >
        {reviewing && (
          <Stack gap="sm">
            {reviewing.summary && <Text size="sm">{reviewing.summary}</Text>}
            <Text size="xs" c="dimmed">
              Waiting on you because it {explainReason(reviewing.reason_code)}.
            </Text>

            <Stack gap={6}>
              {(reviewing.ops ?? []).map((op, i) => (
                <Group
                  key={op.entry_id ? `${op.entry_id}-${i}` : `new-${i}`}
                  align="flex-start"
                  wrap="nowrap"
                  gap="sm"
                  p="xs"
                  style={{ border: '1px solid var(--color-border, #D9D2C5)' }}
                >
                  <Text
                    size="xs"
                    fw={600}
                    style={{
                      minWidth: 64,
                      color: 'var(--color-text-muted)',
                    }}
                  >
                    {op.op === 'set_status' ? 'status' : op.op}
                  </Text>
                  <Stack gap={2} style={{ minWidth: 0 }}>
                    <Text size="sm" fw={600}>{describeOp(op)}</Text>
                    {op.reason && <Text size="xs" c="dimmed">{op.reason}</Text>}
                  </Stack>
                </Group>
              ))}
            </Stack>

            <Group justify="flex-end" gap="xs" mt="xs">
              <Button
                variant="subtle"
                color="gray"
                radius={0}
                disabled={deciding}
                onClick={() => decideProposal(reviewing, false)}
              >
                Dismiss
              </Button>
              <Button
                color="teal"
                radius={0}
                loading={deciding}
                onClick={() => decideProposal(reviewing, true)}
              >
                Apply {(reviewing.ops ?? []).length === 1 ? 'it' : `all ${(reviewing.ops ?? []).length}`}
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>

      {/* Race Goal Modal */}
      <RaceGoalModal
        opened={raceGoalModalOpen}
        onClose={() => {
          setRaceGoalModalOpen(false);
          setSelectedRaceGoal(null);
        }}
        raceGoal={selectedRaceGoal}
        onSaved={() => {
          // Races render from calendar_entries first, so reload those too or
          // a deleted race stays on the grid until the next navigation.
          loadPlannedWorkouts();
          loadRaceGoals();
          if (onPlanUpdated) onPlanUpdated();
        }}
        isImperial={isImperial}
      />

      {/* Cross-Training Modal */}
      <CrossTrainingModal
        opened={crossTrainingModalOpen}
        onClose={() => {
          setCrossTrainingModalOpen(false);
          setCrossTrainingDate(null);
        }}
        selectedDate={crossTrainingDate}
        onSave={() => {
          // Refresh cross-training activities for current 4-week view
          fetchActivities(formatLocalDate(anchorDate), formatLocalDate(addDays(anchorDate, 28)));
        }}
      />

      {/* Clear planned sessions confirm */}
      {/* Placing onto an occupied day is a QUESTION, not an error.
          This is the case that broke the athlete's weekend: through the coach
          a swap counted as two edits, tripped the multi-entry rule, and landed
          in an approval queue with no accept button. Asked directly, it is one
          tap. */}
      <Modal
        opened={!!placePrompt}
        onClose={() => { setPlacePrompt(null); setHeldEntryId(null); setDraggedWorkout(null); }}
        title={placePrompt ? `${formatDayLabel(placePrompt.targetKey)} already has something` : ''}
        centered
        radius={0}
      >
        {placePrompt && (
          <Stack gap="sm">
            <Text size="sm" c="dimmed">
              {placePrompt.occupant.name} is on that day. What did you mean?
            </Text>

            <Button
              variant="default"
              radius={0}
              onClick={async () => {
                const { moving, occupant } = placePrompt;
                setPlacePrompt(null);
                await runCalendarChange(
                  () => swapEntries(user.id, moving.id, occupant.id),
                  `Swapped ${moving.name} and ${occupant.name}`,
                  () => swapEntries(user.id, moving.id, occupant.id),
                );
                setHeldEntryId(null);
                setDraggedWorkout(null);
              }}
              styles={{ inner: { justifyContent: 'flex-start' }, root: { height: 'auto', padding: 12 } }}
            >
              <Stack gap={2} align="flex-start">
                <Text fw={600} size="sm">Swap them</Text>
                <Text size="xs" c="dimmed">
                  {placePrompt.moving.name} to {formatDayLabel(placePrompt.targetKey)}, and{' '}
                  {placePrompt.occupant.name} to {formatDayLabel(placePrompt.moving.scheduled_date)}
                </Text>
              </Stack>
            </Button>

            <Button
              variant="default"
              radius={0}
              onClick={async () => {
                const { moving, targetKey } = placePrompt;
                const from = moving.scheduled_date;
                setPlacePrompt(null);
                await runCalendarChange(
                  () => moveEntry(user.id, moving.id, targetKey),
                  `Moved ${moving.name} to ${formatDayLabel(targetKey)}`,
                  () => moveEntry(user.id, moving.id, from),
                );
                setHeldEntryId(null);
                setDraggedWorkout(null);
              }}
              styles={{ inner: { justifyContent: 'flex-start' }, root: { height: 'auto', padding: 12 } }}
            >
              <Stack gap={2} align="flex-start">
                <Text fw={600} size="sm">
                  Put both on {formatDayLabel(placePrompt.targetKey)}
                </Text>
                <Text size="xs" c="dimmed">
                  A double day — {formatDayLabel(placePrompt.moving.scheduled_date)} becomes empty
                </Text>
              </Stack>
            </Button>

            <Button
              variant="subtle"
              color="gray"
              radius={0}
              onClick={() => { setPlacePrompt(null); setHeldEntryId(null); setDraggedWorkout(null); }}
            >
              Cancel
            </Button>
          </Stack>
        )}
      </Modal>

      <Modal
        opened={clearModalOpen}
        onClose={() => setClearModalOpen(false)}
        title="Clear planned sessions?"
        centered
      >
        <Stack gap="md">
          <Text size="sm" c="dimmed">
            {clearCount === null
              ? 'Checking your calendar…'
              : clearCount === 0
                ? 'There are no upcoming planned sessions to clear.'
                : `This removes ${clearCount} upcoming planned session${clearCount === 1 ? '' : 's'} from today onward. Completed sessions and past history are kept, and your logged activities are not affected.`}
          </Text>
          <Group justify="flex-end" gap="xs">
            <Button variant="subtle" color="gray" onClick={() => setClearModalOpen(false)} disabled={clearing}>
              Cancel
            </Button>
            <Button
              color="red"
              leftSection={<Trash size={16} />}
              onClick={handleClearPlanned}
              loading={clearing}
              disabled={clearCount === 0}
            >
              Clear {clearCount ? `${clearCount} session${clearCount === 1 ? '' : 's'}` : 'sessions'}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
};

export default TrainingCalendar;
