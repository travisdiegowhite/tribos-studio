/**
 * OnboardingModal — Unified onboarding flow (v2).
 *
 * 11 screens: Welcome → 6 questions → Connect Device → Fitness Baseline → Coach Reveal → Ready
 *
 * Questions serve dual purpose:
 *   - Profile data (experience_level, primary_goal, weekly_hours, terrain) → user_profiles
 *   - Persona classification signals → api/onboarding-complete → user_coach_settings
 *
 * On Screen 9, calls /api/onboarding-complete which:
 *   1. Classifies persona from Q3+Q5 (with Q1+Q2+Q4 as context)
 *   2. Generates a personalized opening message via Claude
 *   3. Saves all profile + persona data
 *   4. Saves opening message to coach_conversations
 *   5. Sends welcome email
 */

import { useState, useEffect, useCallback } from 'react';
import {
  Anchor,
  Modal,
  Stepper,
  Button,
  Group,
  Text,
  Stack,
  Paper,
  Title,
  ThemeIcon,
  SimpleGrid,
  Badge,
  Box,
  NumberInput,
  Select,
  Divider,
  Radio,
  Progress,
  Chip,
  SegmentedControl,
  TextInput,
} from '@mantine/core';
import { DateInput } from '@mantine/dates';
import { ConnectWithStravaButton, STRAVA_ORANGE } from './StravaBranding';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext.jsx';
import { useUserPreferences } from '../contexts/UserPreferencesContext.jsx';
import { supabase } from '../lib/supabase';
import { stravaService } from '../utils/stravaService';
import { garminService } from '../utils/garminService';
import GarminConsentModal from './settings/GarminConsentModal.jsx';
import { wahooService } from '../utils/wahooService';
import { PERSONAS } from '../data/coachingPersonas';
import {
  CaretLeft,
  CaretRight,
  Check,
  Heartbeat,
  Path,
  Rocket,
  Target,
  Watch,
  Sparkle,
} from '@phosphor-icons/react';
import { minBirthYear, maxBirthYear } from '../utils/athleteAge';
import { profileFromMix } from '../utils/sportProfile';
import {
  markOnboardingSeen,
  readOnboardingDraft,
  writeOnboardingDraft,
  clearOnboardingDraft,
} from '../utils/onboardingState';

// ── Question definitions ──────────────────────────────────────

const ONBOARDING_QUESTIONS = [
  {
    id: 'experience',
    title: 'How would you describe yourself as a cyclist?',
    options: [
      { value: 'beginner', label: 'Just getting started', description: 'New to structured training' },
      { value: 'intermediate', label: 'Recreational rider', description: 'Riding regularly, no race goals' },
      { value: 'advanced', label: 'Competitive amateur', description: 'Racing or event-focused' },
      { value: 'racer', label: 'Returning rider', description: 'Coming back after a break' },
    ],
  },
  {
    id: 'goal',
    title: 'What are you training for this season?',
    options: [
      { value: 'event', label: 'A specific event', description: 'Race, gran fondo, or target ride' },
      { value: 'fitness', label: 'General fitness', description: 'Build base, stay healthy' },
      { value: 'performance', label: 'Getting faster', description: 'Push my limits and chase speed' },
      { value: 'comeback', label: 'Getting back into it', description: 'Returning from injury or time off' },
    ],
    hasEventFollowUp: true,
  },
  {
    id: 'coaching_style',
    title: 'When you miss a workout, what\'s most helpful to hear?',
    options: [
      { value: 'hammer_competitor', label: 'Push me to make it up', description: 'I need accountability' },
      { value: 'scientist', label: 'Explain why it matters', description: 'Help me understand the impact' },
      { value: 'encourager', label: 'Tell me it\'s okay', description: 'And help me move forward' },
      { value: 'pragmatist', label: 'Just adjust the plan', description: 'No lecture needed' },
    ],
  },
  {
    id: 'hours',
    title: 'How many hours per week can you realistically train?',
    options: [
      { value: '3.5', label: 'Under 5 hours', description: null },
      { value: '6.5', label: '5\u20138 hours', description: null },
      { value: '10', label: '8\u201312 hours', description: null },
      { value: '14', label: '12+ hours', description: null },
    ],
  },
  {
    id: 'coach_role',
    title: 'What does a good coach do for you?',
    options: [
      { value: 'hammer_competitor', label: 'Pushes me beyond what I\'d do alone', description: null },
      { value: 'scientist', label: 'Gives me the data and lets me decide', description: null },
      { value: 'encourager', label: 'Keeps me motivated and consistent', description: null },
      { value: 'pragmatist', label: 'Keeps things simple and tells me what to do', description: null },
    ],
  },
  {
    id: 'terrain',
    title: 'What kind of riding do you do?',
    isMultiSelect: true,
    options: [
      { value: 'road', label: 'Road' },
      { value: 'gravel', label: 'Gravel' },
      { value: 'mountain', label: 'Mountain' },
      { value: 'mixed', label: 'Mixed' },
    ],
    optional: true,
  },
];

const HOURS_TO_TSS = { '3.5': 100, '6.5': 250, '10': 450, '14': 650 };

// Total stepper steps: 0-9 are Stepper.Step, 10 is Stepper.Completed
const TOTAL_STEPS = 10;

// Screen index of "Connect Your Device" — where a resumed wizard lands.
const CONNECT_STEP = 7;

function OnboardingModal({ opened, onClose }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { updateUnitsPreference } = useUserPreferences();
  const [garminConsentOpen, setGarminConsentOpen] = useState(false);

  // Resume state stashed before a device-connect OAuth round trip (see
  // utils/onboardingState.js). Read once; the lazy initialisers below seed
  // from it so the athlete lands back on the connect screen with their
  // answers intact. LifecycleOverlays only mounts this with a user present.
  const [draft] = useState(() => readOnboardingDraft(user?.id));
  const [active, setActive] = useState(draft ? CONNECT_STEP : 0);
  const [loading, setLoading] = useState(false);

  // Fitness baseline (existing)
  const [ftp, setFtp] = useState(draft?.ftp ?? null);
  const [birthYear, setBirthYear] = useState(draft?.birthYear ?? null);
  const [unitsPreference, setUnitsPreference] = useState(draft?.unitsPreference ?? 'imperial');
  // Sports trained: 'cycling' | 'running' | 'both'. Primary defaults to
  // cycling for 'both'; the athlete can change it in Settings.
  const [sportMix, setSportMix] = useState(draft?.sportMix ?? 'cycling');

  // Device connections (existing). The provider the athlete just came back
  // from is shown as connected immediately; checkConnections confirms.
  const [stravaConnected, setStravaConnected] = useState(draft?.pendingProvider === 'strava');
  const [garminConnected, setGarminConnected] = useState(draft?.pendingProvider === 'garmin');
  const [wahooConnected, setWahooConnected] = useState(draft?.pendingProvider === 'wahoo');

  // Question answers
  const [answers, setAnswers] = useState(draft?.answers ?? {});
  const [targetEventName, setTargetEventName] = useState(draft?.targetEventName ?? '');
  const [targetEventDate, setTargetEventDate] = useState(
    draft?.targetEventDate ? new Date(draft.targetEventDate) : null,
  );
  const [selectedTerrain, setSelectedTerrain] = useState(draft?.selectedTerrain ?? []);

  // Coach reveal (screen 9)
  const [classifying, setClassifying] = useState(false);
  const [classificationResult, setClassificationResult] = useState(null);

  // Check device connection status on mount
  useEffect(() => {
    const checkConnections = async () => {
      if (!user) return;
      try {
        const [stravaStatus, garminStatus, wahooStatus] = await Promise.all([
          stravaService.getConnectionStatus().catch(() => ({ connected: false })),
          garminService.getConnectionStatus().catch(() => ({ connected: false })),
          wahooService.getConnectionStatus().catch(() => ({ connected: false })),
        ]);
        setStravaConnected(stravaStatus.connected);
        setGarminConnected(garminStatus.connected);
        setWahooConnected(wahooStatus.connected);
      } catch (err) {
        console.error('Error checking connections:', err);
      }
    };
    if (opened) checkConnections();
  }, [user, opened]);

  // Device connection handlers. Each leaves the page, so stash the wizard
  // first — synchronously, and for Garmin before the awaited URL fetch so a
  // thrown error cannot skip it.
  const stashDraft = useCallback(
    (pendingProvider) => {
      writeOnboardingDraft(user?.id, {
        active: CONNECT_STEP,
        answers,
        targetEventName,
        targetEventDate: targetEventDate ? targetEventDate.toISOString() : null,
        selectedTerrain,
        ftp,
        birthYear,
        unitsPreference,
        sportMix,
        pendingProvider,
      });
    },
    [user, answers, targetEventName, targetEventDate, selectedTerrain, ftp, birthYear, unitsPreference, sportMix],
  );
  const handleConnectStrava = () => {
    stashDraft('strava');
    window.location.href = stravaService.getAuthorizationUrl();
  };
  // Garmin requires the data-transfer notice and consent before OAuth
  // (Agreement §4.5), the same modal Settings shows.
  const handleConnectGarmin = () => {
    if (!garminService.isConfigured()) return;
    setGarminConsentOpen(true);
  };
  const handleGarminConsented = async () => {
    setGarminConsentOpen(false);
    stashDraft('garmin');
    await garminService.recordDataConsent();
    window.location.href = await garminService.getAuthorizationUrl();
  };
  const handleConnectWahoo = () => {
    if (!wahooService.isConfigured()) return;
    stashDraft('wahoo');
    window.location.href = wahooService.getAuthorizationUrl();
  };
  const anyProviderConnected = stravaConnected || garminConnected || wahooConnected;
  const connectedProvider = stravaConnected ? 'strava' : garminConnected ? 'garmin' : wahooConnected ? 'wahoo' : null;

  const handleAnswer = useCallback((questionId, value) => {
    setAnswers((prev) => ({ ...prev, [questionId]: value }));
  }, []);

  const canAdvance = useCallback(() => {
    if (active === 0) return true;
    if (active >= 1 && active <= 6) {
      const q = ONBOARDING_QUESTIONS[active - 1];
      if (q.isMultiSelect || q.optional) return true;
      return !!answers[q.id];
    }
    if (active === 7 || active === 8) return true;
    if (active === 9) return !!classificationResult;
    return true;
  }, [active, answers, classificationResult]);

  // Fire classification + onboarding-complete on entering Screen 9
  const handleClassification = useCallback(async () => {
    if (classificationResult || classifying) return;
    setClassifying(true);

    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error('No session');

      const controller = new AbortController();
      // Two Claude calls at `medium` effort (persona + opening message); on
      // timeout the coach silently falls back to pragmatist.
      const timeout = setTimeout(() => controller.abort(), 30000);

      const res = await fetch('/api/onboarding-complete', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        signal: controller.signal,
        body: JSON.stringify({
          experience_level: answers.experience || null,
          primary_goal: answers.goal || null,
          target_event_name: targetEventName || null,
          target_event_date: targetEventDate ? targetEventDate.toISOString().split('T')[0] : null,
          weekly_hours_available: answers.hours ? parseFloat(answers.hours) : null,
          weekly_tss_estimate: answers.hours ? HOURS_TO_TSS[answers.hours] || null : null,
          preferred_terrain: selectedTerrain.length > 0 ? selectedTerrain : null,
          ftp: ftp || null,
          birth_year: birthYear || null,
          units_preference: unitsPreference,
          coaching_style_answer: answers.coaching_style || null,
          coach_role_answer: answers.coach_role || null,
          sports: profileFromMix(sportMix).sports,
          primary_sport: profileFromMix(sportMix).primarySport,
        }),
      });

      clearTimeout(timeout);
      if (!res.ok) throw new Error('API failed');

      const data = await res.json();
      setClassificationResult(data);
    } catch (err) {
      console.error('Onboarding classification error:', err);
      setClassificationResult({
        persona: 'pragmatist',
        personaName: 'The Pragmatist',
        openingMessage: 'Good to meet you. Let\u2019s figure out what matters most and build from there.',
        confidence: 0.5,
        secondary: null,
      });
    } finally {
      setClassifying(false);
    }
  }, [answers, targetEventName, targetEventDate, selectedTerrain, ftp, birthYear, unitsPreference, sportMix, classificationResult, classifying]);

  useEffect(() => {
    if (active === 9 && !classificationResult && !classifying) {
      handleClassification();
    }
  }, [active, classificationResult, classifying, handleClassification]);

  const handleComplete = useCallback(async () => {
    // Clear the draft synchronously, before any await: Settings' auto-open
    // of the Import Wizard checks for a draft, and the "Import your ride
    // history" card navigates there right after this.
    clearOnboardingDraft(user?.id);
    setLoading(true);
    try {
      await supabase
        .from('user_profiles')
        .upsert({ id: user.id, onboarding_completed: true });
    } catch (err) {
      console.error('Error completing onboarding:', err);
    } finally {
      // Finished (or at least reached the end): don't show this browser the
      // wizard again even if the upsert failed — the DB check in
      // LifecycleOverlays still governs other browsers.
      markOnboardingSeen(user.id);
      setLoading(false);
      onClose();
    }
  }, [user, onClose]);

  // Explicit exit. Only an explicit skip (or completion) retires the wizard
  // in this browser; an interrupted one comes back on the next load.
  const handleSkip = useCallback(() => {
    clearOnboardingDraft(user?.id);
    markOnboardingSeen(user.id);
    onClose();
  }, [user, onClose]);

  // Fast-path onboarding: save units + sport profile and mark onboarding
  // complete immediately so riders can jump straight into routes or training
  // without sitting through the 6-question coach intake.
  const handleQuickStart = useCallback(async () => {
    clearOnboardingDraft(user?.id);
    setLoading(true);
    try {
      const sportProfile = profileFromMix(sportMix);
      await Promise.all([
        updateUnitsPreference(unitsPreference),
        supabase.from('user_profiles').upsert({
          id: user.id,
          units_preference: unitsPreference,
          onboarding_completed: true,
        }),
        supabase.from('user_sport_profiles').upsert(
          {
            user_id: user.id,
            ...sportProfile,
          },
          { onConflict: 'user_id' }
        ),
      ]);
    } catch (err) {
      console.error('Error completing quick onboarding:', err);
    } finally {
      markOnboardingSeen(user.id);
      setLoading(false);
      onClose();
    }
  }, [user, sportMix, unitsPreference, updateUnitsPreference, onClose]);

  const nextStep = () => {
    if (active < TOTAL_STEPS) setActive((prev) => prev + 1);
  };
  const prevStep = () => {
    if (active > 0) setActive((prev) => prev - 1);
  };

  // Render a question screen (Screens 1-6)
  const renderQuestion = (questionIndex) => {
    const baseQ = ONBOARDING_QUESTIONS[questionIndex];
    if (!baseQ) return null;

    const isRunner = sportMix === 'running';
    const isBoth = sportMix === 'both';

    let title = baseQ.title;
    let options = baseQ.options;
    if (baseQ.id === 'experience' && (isRunner || isBoth)) {
      title = isRunner
        ? 'How would you describe yourself as a runner?'
        : 'How would you describe yourself as an athlete?';
      options = baseQ.options.map((opt) => {
        if (opt.value === 'intermediate') {
          return isRunner
            ? { ...opt, label: 'Recreational runner', description: 'Running regularly, no race goals' }
            : { ...opt, label: 'Recreational athlete', description: 'Training regularly, no race goals' };
        }
        if (opt.value === 'racer') {
          return { ...opt, label: isRunner ? 'Returning runner' : 'Returning athlete' };
        }
        return opt;
      });
    } else if (baseQ.id === 'goal' && isRunner) {
      options = baseQ.options.map((opt) =>
        opt.value === 'event' ? { ...opt, description: 'Race, marathon, or target event' } : opt
      );
    } else if (baseQ.id === 'terrain' && (isRunner || isBoth)) {
      title = isRunner
        ? 'What kind of terrain do you run on?'
        : 'What kind of terrain do you train on?';
      if (isRunner) {
        options = baseQ.options.map((opt) =>
          opt.value === 'mountain' ? { ...opt, label: 'Trail' } : opt
        );
      }
    }

    const q = { ...baseQ, title, options };

    return (
      <Stack gap="lg" py="md">
        <Box>
          <Text size="xs" fw={700} tt="uppercase" ff="monospace" c="dimmed" mb={4}>
            Question {questionIndex + 1} of 6
          </Text>
          <Progress value={((questionIndex + 1) / 6) * 100} size="xs" color="var(--color-teal)" />
        </Box>

        <Title order={4} style={{ color: 'var(--color-text-primary)' }}>
          {q.title}
        </Title>

        {q.isMultiSelect ? (
          <Stack gap="sm">
            <Chip.Group multiple value={selectedTerrain} onChange={setSelectedTerrain}>
              <Group gap="sm">
                {q.options.map((opt) => (
                  <Chip
                    key={opt.value}
                    value={opt.value}
                    color="teal"
                    variant="outline"
                    size="md"
                    styles={{ label: { cursor: 'pointer' } }}
                  >
                    {opt.label}
                  </Chip>
                ))}
              </Group>
            </Chip.Group>
            <Text size="xs" c="dimmed">Pick all that apply, or skip this one.</Text>
          </Stack>
        ) : (
          <Radio.Group
            value={answers[q.id] || ''}
            onChange={(value) => handleAnswer(q.id, value)}
          >
            <Stack gap="sm">
              {q.options.map((opt) => (
                <Paper
                  key={opt.value}
                  p="sm"
                  withBorder
                  style={{
                    borderRadius: 0,
                    cursor: 'pointer',
                    borderColor: answers[q.id] === opt.value ? 'var(--color-teal)' : undefined,
                  }}
                  onClick={() => handleAnswer(q.id, opt.value)}
                >
                  <Radio
                    value={opt.value}
                    label={
                      <Box>
                        <Text size="sm" fw={500}>{opt.label}</Text>
                        {opt.description && <Text size="xs" c="dimmed">{opt.description}</Text>}
                      </Box>
                    }
                    styles={{ radio: { cursor: 'pointer' }, label: { cursor: 'pointer' } }}
                  />
                </Paper>
              ))}
            </Stack>
          </Radio.Group>
        )}

        {q.hasEventFollowUp && answers.goal === 'event' && (
          <Paper p="md" withBorder style={{ borderRadius: 0, borderColor: 'var(--color-teal-border)' }}>
            <Stack gap="sm">
              <Text size="xs" fw={600} tt="uppercase" c="dimmed">Event details (optional)</Text>
              <TextInput
                label="Event name"
                placeholder={sportMix === 'running' ? 'e.g., Boulderthon' : 'e.g., Boulder Roubaix'}
                value={targetEventName}
                onChange={(e) => setTargetEventName(e.currentTarget.value)}
                styles={{ input: { borderRadius: 0 } }}
              />
              <DateInput
                label="Event date"
                placeholder="Pick a date"
                value={targetEventDate}
                onChange={setTargetEventDate}
                minDate={new Date()}
                styles={{ input: { borderRadius: 0 } }}
                clearable
              />
            </Stack>
          </Paper>
        )}
      </Stack>
    );
  };

  return (
    <>
    <Modal
      opened={opened}
      onClose={handleSkip}
      size="lg"
      title={
        <Group gap="sm">
          <ThemeIcon color="teal" variant="light" size="lg">
            <Rocket size={20} />
          </ThemeIcon>
          <Text fw={600} size="lg">Welcome to tribos.studio</Text>
          <Badge color="gray" variant="light">Beta</Badge>
        </Group>
      }
      closeOnClickOutside={false}
      withCloseButton={!classifying}
    >
      <Stepper
        active={active}
        color="teal"
        size="xs"
        mb="xl"
        styles={{ steps: { display: 'none' } }}
      >
        {/* Screen 0: Welcome */}
        <Stepper.Step>
          <Stack gap="lg" py="md">
            <Title order={3} style={{ color: 'var(--color-text-primary)' }}>
              Quick setup — pick your basics
            </Title>

            <Text style={{ color: 'var(--color-text-secondary)' }}>
              Jump straight in now, or spend two minutes setting up your AI coach and training profile.
            </Text>

            <SimpleGrid cols={{ base: 1, xs: 2 }} spacing="md">
              <Stack gap={6}>
                <Text size="sm" fw={600} style={{ color: 'var(--color-text-primary)' }}>
                  I train for
                </Text>
                <SegmentedControl
                  aria-label="Sports you train"
                  value={sportMix}
                  onChange={setSportMix}
                  data={[
                    { value: 'cycling', label: 'Cycling' },
                    { value: 'running', label: 'Running' },
                    { value: 'both', label: 'Both' },
                  ]}
                />
              </Stack>

              <Stack gap={6}>
                <Text size="sm" fw={600} style={{ color: 'var(--color-text-primary)' }}>
                  Units
                </Text>
                <SegmentedControl
                  aria-label="Preferred units"
                  value={unitsPreference}
                  onChange={setUnitsPreference}
                  data={[
                    { value: 'imperial', label: 'Miles / ft' },
                    { value: 'metric', label: 'km / m' },
                  ]}
                />
              </Stack>
            </SimpleGrid>

            <Paper p="md" style={{ backgroundColor: 'var(--color-bg-secondary)' }}>
              <Stack gap="xs">
                {[
                  'Route Builder, comfort overlays, and device export stay free forever',
                  'Connect Garmin, Strava, or Wahoo anytime from Settings',
                  'Personalize your AI coach now or whenever you open Coach',
                ].map((text) => (
                  <Group gap="xs" key={text} wrap="nowrap" align="flex-start">
                    <Check size={16} color="var(--color-text-muted)" style={{ marginTop: 2, flexShrink: 0 }} />
                    <Text size="sm" style={{ color: 'var(--color-text-primary)' }}>{text}</Text>
                  </Group>
                ))}
              </Stack>
            </Paper>
          </Stack>
        </Stepper.Step>

        {/* Screens 1-6: Questions */}
        {ONBOARDING_QUESTIONS.map((_, idx) => (
          <Stepper.Step key={idx}>
            {renderQuestion(idx)}
          </Stepper.Step>
        ))}

        {/* Screen 7: Connect Device */}
        <Stepper.Step>
          <Stack gap="lg" py="md">
            <Box>
              <Title order={3} style={{ color: 'var(--color-text-primary)' }} mb="xs">
                Connect Your Device
              </Title>
              <Text style={{ color: 'var(--color-text-secondary)' }}>
                Sync your activities to unlock training insights. No device yet? No problem — your
                coach and training plans work without it.
              </Text>
            </Box>

            <SimpleGrid cols={1} spacing="sm">
              <Paper p="md" withBorder style={{ borderColor: stravaConnected ? 'var(--color-teal)' : 'var(--tribos-border)', backgroundColor: stravaConnected ? 'var(--color-ink-subtle)' : 'var(--color-bg-secondary)' }}>
                <Group justify="space-between">
                  <Group gap="sm">
                    <ThemeIcon size="lg" style={{ backgroundColor: `${STRAVA_ORANGE}20` }}>
                      <Heartbeat size={20} color={STRAVA_ORANGE} />
                    </ThemeIcon>
                    <Box>
                      <Text fw={500} style={{ color: 'var(--color-text-primary)' }}>Strava</Text>
                      <Text size="xs" style={{ color: 'var(--color-text-muted)' }}>Import rides and activities</Text>
                    </Box>
                  </Group>
                  {stravaConnected ? (
                    <Badge color="green" leftSection={<Check size={12} />}>Connected</Badge>
                  ) : (
                    <ConnectWithStravaButton onClick={handleConnectStrava} />
                  )}
                </Group>
              </Paper>

              <Paper p="md" withBorder style={{ borderColor: garminConnected ? 'var(--color-teal)' : 'var(--tribos-border)', backgroundColor: garminConnected ? 'var(--color-ink-subtle)' : 'var(--color-bg-secondary)' }}>
                <Group justify="space-between">
                  <Group gap="sm">
                    <ThemeIcon size="lg" color="blue" variant="light"><Watch size={20} /></ThemeIcon>
                    <Box>
                      <Text fw={500} style={{ color: 'var(--color-text-primary)' }}>Garmin</Text>
                      <Text size="xs" style={{ color: 'var(--color-text-muted)' }}>Auto-sync from your Garmin device</Text>
                    </Box>
                  </Group>
                  {garminConnected ? (
                    <Badge color="green" leftSection={<Check size={12} />}>Connected</Badge>
                  ) : (
                    <Button size="xs" variant="light" color="blue" onClick={handleConnectGarmin}>Connect</Button>
                  )}
                </Group>
              </Paper>

              <Paper p="md" withBorder style={{ borderColor: wahooConnected ? 'var(--color-teal)' : 'var(--tribos-border)', backgroundColor: wahooConnected ? 'var(--color-ink-subtle)' : 'var(--color-bg-secondary)' }}>
                <Group justify="space-between">
                  <Group gap="sm">
                    <ThemeIcon size="lg" color="cyan" variant="light"><Watch size={20} /></ThemeIcon>
                    <Box>
                      <Text fw={500} style={{ color: 'var(--color-text-primary)' }}>Wahoo</Text>
                      <Text size="xs" style={{ color: 'var(--color-text-muted)' }}>Sync with Wahoo devices</Text>
                    </Box>
                  </Group>
                  {wahooConnected ? (
                    <Badge color="green" leftSection={<Check size={12} />}>Connected</Badge>
                  ) : (
                    <Button size="xs" variant="light" color="cyan" onClick={handleConnectWahoo}>Connect</Button>
                  )}
                </Group>
              </Paper>
            </SimpleGrid>

            <Text size="xs" style={{ color: 'var(--color-text-muted)' }}>
              You can always connect devices later in Settings.
            </Text>
          </Stack>
        </Stepper.Step>

        {/* Screen 8: Fitness Baseline */}
        <Stepper.Step>
          <Stack gap="lg" py="md">
            <Box>
              <Title order={3} style={{ color: 'var(--color-text-primary)' }} mb="xs">
                Fitness Baseline
              </Title>
              <Text style={{ color: 'var(--color-text-secondary)' }}>
                Help us calibrate your training zones and display preferences.
              </Text>
            </Box>

            <Select
              label="Units Preference"
              description="How should we display distances and speeds?"
              value={unitsPreference}
              onChange={setUnitsPreference}
              data={[
                { value: 'metric', label: 'Metric (km, kg)' },
                { value: 'imperial', label: 'Imperial (mi, lbs)' },
              ]}
            />

            {sportMix !== 'running' && (
              <NumberInput
                label="FTP (Functional Threshold Power)"
                description="Your 1-hour max sustainable power in watts. Leave blank if unsure."
                placeholder="e.g., 250"
                value={ftp || ''}
                onChange={(val) => setFtp(val || null)}
                min={50}
                max={600}
                suffix=" W"
              />
            )}

            <NumberInput
              label="Birth Year"
              description="Tunes how fast we assume fitness builds and fatigue clears, and unlocks masters-specific recovery guidance from 40. The year is all we need — we never ask for the date."
              placeholder="e.g., 1984"
              value={birthYear || ''}
              onChange={(val) => setBirthYear(val || null)}
              min={minBirthYear()}
              max={maxBirthYear()}
              allowDecimal={false}
              thousandSeparator={false}
              hideControls
            />

            <Paper p="sm" style={{ backgroundColor: 'var(--color-bg-secondary)' }}>
              <Text size="xs" style={{ color: 'var(--color-text-muted)' }}>
                {sportMix === 'running' ? (
                  <>
                    <strong>Tip:</strong> You can set threshold pace and heart rate zones anytime
                    in Settings, or let us estimate them from your synced runs.
                  </>
                ) : (
                  <>
                    <strong>Tip:</strong> If you don&apos;t know your FTP, you can set it later.
                    We can also estimate it from your ride data once you&apos;ve connected a device.
                  </>
                )}
              </Text>
            </Paper>
          </Stack>
        </Stepper.Step>

        {/* Screen 9: Coach Reveal */}
        <Stepper.Step>
          <Stack gap="lg" py="xl">
            {classifying && (
              <Stack align="center" gap="lg" py="xl">
                <Sparkle size={40} color="var(--color-teal)" />
                <Text size="lg" fw={600} style={{ color: 'var(--color-text-primary)' }}>
                  Setting up your coach...
                </Text>
                <Progress value={100} size="xs" color="var(--color-teal)" animated w="60%" />
              </Stack>
            )}

            {classificationResult && !classifying && (
              <Stack gap="lg">
                <Text size="xs" fw={700} tt="uppercase" ff="monospace" c="dimmed">
                  Your Coach
                </Text>

                <Box>
                  <Title order={2} style={{ color: 'var(--color-text-primary)' }}>
                    {classificationResult.personaName || PERSONAS[classificationResult.persona]?.name || 'The Pragmatist'}
                  </Title>
                  <Text size="sm" c="dimmed" mt={4}>
                    &ldquo;{PERSONAS[classificationResult.persona]?.philosophy || ''}&rdquo;
                  </Text>
                </Box>

                {classificationResult.confidence < 0.75 && classificationResult.secondary && (
                  <Text size="xs" c="dimmed">
                    You also have some {PERSONAS[classificationResult.secondary]?.name} in you — you can explore this in Settings.
                  </Text>
                )}

                <Divider />

                <Paper
                  p="md"
                  style={{
                    backgroundColor: 'var(--color-bg-secondary)',
                    borderLeft: '3px solid var(--color-teal)',
                  }}
                >
                  <Text
                    size="sm"
                    style={{
                      color: 'var(--color-text-primary)',
                      lineHeight: 1.7,
                      fontStyle: 'italic',
                    }}
                  >
                    {classificationResult.openingMessage}
                  </Text>
                </Paper>
              </Stack>
            )}
          </Stack>
        </Stepper.Step>

        {/* Screen 10: You're Ready */}
        <Stepper.Completed>
          <Stack gap="lg" py="md" align="center">
            <ThemeIcon size={80} radius="xl" color="teal" variant="light">
              <Check size={40} />
            </ThemeIcon>

            <Title order={3} ta="center" style={{ color: 'var(--color-text-primary)' }}>
              You&apos;re all set{user?.user_metadata?.full_name ? `, ${user.user_metadata.full_name.split(' ')[0]}` : ''}.
            </Title>

            <Text ta="center" size="sm" style={{ color: 'var(--color-text-secondary)' }}>
              Your coach is ready. Here&apos;s what to do next:
            </Text>

            <SimpleGrid cols={{ base: 1, xs: anyProviderConnected ? 3 : 2 }} spacing="md" style={{ width: '100%' }}>
              <Paper
                p="md"
                withBorder
                style={{ backgroundColor: 'var(--color-bg-secondary)', cursor: 'pointer' }}
                onClick={handleComplete}
              >
                <Stack gap="xs" align="center">
                  <ThemeIcon size="lg" color="teal" variant="light">
                    <Sparkle size={20} />
                  </ThemeIcon>
                  <Text size="sm" fw={500} ta="center" style={{ color: 'var(--color-text-primary)' }}>
                    See your TODAY screen
                  </Text>
                </Stack>
              </Paper>

              {anyProviderConnected && (
                // Connecting stores tokens but imports nothing; without this
                // the athlete lands on an empty TODAY and has to find the
                // Import Wizard in Settings on their own. ?connected= makes
                // Settings open it.
                <Paper
                  p="md"
                  withBorder
                  style={{ backgroundColor: 'var(--color-bg-secondary)', cursor: 'pointer' }}
                  onClick={async () => {
                    await handleComplete();
                    navigate(`/settings?tab=integrations&connected=${connectedProvider}`);
                  }}
                >
                  <Stack gap="xs" align="center">
                    <ThemeIcon size="lg" color="teal" variant="light">
                      <Watch size={20} />
                    </ThemeIcon>
                    <Text size="sm" fw={500} ta="center" style={{ color: 'var(--color-text-primary)' }}>
                      Import your ride history
                    </Text>
                  </Stack>
                </Paper>
              )}

              <Paper
                p="md"
                withBorder
                style={{ backgroundColor: 'var(--color-bg-secondary)', cursor: 'pointer' }}
                onClick={async () => { await handleComplete(); navigate('/train?tab=calendar&browse=1'); }}
              >
                <Stack gap="xs" align="center">
                  <ThemeIcon size="lg" color="gray" variant="light">
                    <Heartbeat size={20} />
                  </ThemeIcon>
                  <Text size="sm" fw={500} ta="center" style={{ color: 'var(--color-text-primary)' }}>
                    Browse training plans
                  </Text>
                </Stack>
              </Paper>
            </SimpleGrid>

            <Text size="xs" style={{ color: 'var(--color-text-muted)' }}>
              Use the feedback button (bottom right) to send suggestions or report issues!
            </Text>
          </Stack>
        </Stepper.Completed>
      </Stepper>

      {/* Navigation buttons */}
      {active < TOTAL_STEPS && (
        <>
          <Divider mb="md" />
          <Group justify="space-between">
            <Group gap="xs">
              {active > 0 && active <= 9 && (
                <Button
                  variant="subtle"
                  onClick={prevStep}
                  leftSection={<CaretLeft size={16} />}
                  disabled={active === 9 && classifying}
                >
                  Back
                </Button>
              )}
              {active > 0 && active < 9 && (
                <Anchor
                  component="button"
                  type="button"
                  size="xs"
                  onClick={handleSkip}
                  style={{ color: 'var(--color-text-muted)' }}
                >
                  Skip for now
                </Anchor>
              )}
            </Group>

            {active === 0 ? (
              <Group gap="xs" justify="flex-end" wrap="wrap" style={{ width: '100%' }}>
                <Button
                  variant="outline"
                  color="dark"
                  radius={0}
                  onClick={nextStep}
                  disabled={loading}
                >
                  Personalize Coach (2 min)
                </Button>
                <Button
                  onClick={handleQuickStart}
                  rightSection={<CaretRight size={16} />}
                  color="teal"
                  radius={0}
                  loading={loading}
                >
                  Save &amp; Start
                </Button>
              </Group>
            ) : active < 9 ? (
              <Button
                onClick={nextStep}
                rightSection={<CaretRight size={16} />}
                color="teal"
                disabled={!canAdvance()}
              >
                {active === 8 ? 'Meet Your Coach' : 'Next'}
              </Button>
            ) : active === 9 ? (
              <Button
                onClick={nextStep}
                rightSection={<CaretRight size={16} />}
                color="teal"
                disabled={!classificationResult || classifying}
              >
                Sounds good
              </Button>
            ) : null}
          </Group>
        </>
      )}
    </Modal>
    <GarminConsentModal
      opened={garminConsentOpen}
      onClose={() => setGarminConsentOpen(false)}
      onConsent={handleGarminConsented}
      zIndex={400}
    />
    </>
  );
}

export default OnboardingModal;
