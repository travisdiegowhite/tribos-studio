/**
 * DayAvailabilityModal — block, time-cap, or free up a specific date (or
 * multi-day range) directly from the training calendar, with an immediate
 * preview of how the training week adjusts.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Badge,
  Box,
  Button,
  Chip,
  Divider,
  Group,
  Modal,
  NumberInput,
  Paper,
  SegmentedControl,
  Stack,
  Switch,
  Text,
  TextInput,
} from '@mantine/core';
import {
  ArrowCounterClockwise,
  ArrowRight,
  ArrowsLeftRight,
  CalendarCheck,
  CalendarX,
  Clock,
  SkipForward,
  Sparkle,
} from '@phosphor-icons/react';
import { expandDateRange } from '../../../api/utils/availability.js';
import {
  computeAvailabilityRebalance,
  formatShortDate,
  type AvailabilityChangeKind,
  type RebalanceAction,
  type RebalanceInputEntry,
  type RebalancePlan,
  type RebalancePreferences,
} from '../../lib/calendar/availabilityRebalance';
import type {
  AvailabilityStatus,
  DateOverride,
  DayAvailability,
  ResolvedAvailability,
} from '../../types/training';

export const BLOCK_REASONS = [
  'Work / Busy',
  'Travel',
  'Legs need rest',
  'Feeling ill',
  'Weather',
] as const;

const CAP_PRESETS = [30, 45, 60, 90] as const;

type ModalMode = 'block' | 'cap' | 'free';

export interface DayAvailabilitySubmitPayload {
  dates: string[];
  mode: ModalMode | 'reset';
  status: AvailabilityStatus;
  maxDurationMinutes: number | null;
  notes: string | null;
  applyRebalance: boolean;
  askCoach: boolean;
  plan: RebalancePlan;
}

export interface DayAvailabilityModalProps {
  opened: boolean;
  /** YYYY-MM-DD of the clicked calendar day. */
  dateKey: string | null;
  todayKey: string;
  currentAvailability: ResolvedAvailability | null;
  weeklyAvailability: DayAvailability[];
  dateOverrides: Map<string, DateOverride>;
  preferences?: RebalancePreferences | null;
  entries: RebalanceInputEntry[];
  /** Inclusive date range `entries` was loaded for; the rebalancer stays inside it. */
  knownRange?: { from: string; to: string } | null;
  onClose: () => void;
  onSubmit: (payload: DayAvailabilitySubmitPayload) => Promise<void> | void;
}

function buildReasonText(chip: string | null, note: string): string | null {
  const trimmed = note.trim();
  if (chip && trimmed) return `${chip} — ${trimmed}`;
  return chip || trimmed || null;
}

function ActionRow({ action }: { action: RebalanceAction }) {
  if (action.kind === 'move') {
    return (
      <Group gap={8} wrap="nowrap" align="flex-start">
        <ArrowRight size={14} style={{ marginTop: 3, flexShrink: 0, color: 'var(--color-teal)' }} />
        <Box style={{ minWidth: 0 }}>
          <Text size="xs" fw={600}>
            Move {action.entryTitle}: {formatShortDate(action.fromDate)} → {formatShortDate(action.toDate)}
          </Text>
          {action.restEntryId && (
            <Text size="xs" c="dimmed">
              The rest day on {formatShortDate(action.toDate)} moves to {formatShortDate(action.fromDate)}
            </Text>
          )}
          <Text size="xs" c="dimmed">{action.reason}</Text>
        </Box>
      </Group>
    );
  }
  if (action.kind === 'swap') {
    return (
      <Group gap={8} wrap="nowrap" align="flex-start">
        <ArrowsLeftRight size={14} style={{ marginTop: 3, flexShrink: 0, color: 'var(--color-teal)' }} />
        <Box style={{ minWidth: 0 }}>
          <Text size="xs" fw={600}>
            Swap {action.entryATitle} ({formatShortDate(action.dateA)}) ↔ {action.entryBTitle} ({formatShortDate(action.dateB)})
          </Text>
          <Text size="xs" c="dimmed">{action.reason}</Text>
        </Box>
      </Group>
    );
  }
  if (action.kind === 'shorten') {
    return (
      <Group gap={8} wrap="nowrap" align="flex-start">
        <Clock size={14} style={{ marginTop: 3, flexShrink: 0, color: 'var(--color-signal)' }} />
        <Box style={{ minWidth: 0 }}>
          <Text size="xs" fw={600}>
            Shorten {action.entryTitle}: {action.fromDurationMin}m → {action.toDurationMin}m
            {action.toLoad != null && action.fromLoad != null
              ? ` (${Math.round(action.fromLoad)} → ${Math.round(action.toLoad)} RSS)`
              : ''}
          </Text>
          <Text size="xs" c="dimmed">{action.reason}</Text>
        </Box>
      </Group>
    );
  }
  return (
    <Group gap={8} wrap="nowrap" align="flex-start">
      <SkipForward size={14} style={{ marginTop: 3, flexShrink: 0, color: 'var(--mantine-color-red-5)' }} />
      <Box style={{ minWidth: 0 }}>
        <Text size="xs" fw={600}>
          Skip {action.entryTitle} ({formatShortDate(action.date)})
        </Text>
        <Text size="xs" c="dimmed">{action.reason}</Text>
      </Box>
    </Group>
  );
}

export function DayAvailabilityModal({
  opened,
  dateKey,
  todayKey,
  currentAvailability,
  weeklyAvailability,
  dateOverrides,
  preferences,
  entries,
  knownRange = null,
  onClose,
  onSubmit,
}: DayAvailabilityModalProps) {
  const weeklyStatus = currentAvailability?.weeklyStatus ?? currentAvailability?.status ?? 'available';
  const isCurrentlyBlocked = currentAvailability?.status === 'blocked';

  const defaultMode: ModalMode = isCurrentlyBlocked ? 'free' : 'block';

  const [mode, setMode] = useState<ModalMode>(defaultMode);
  const [reasonChip, setReasonChip] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [capMinutes, setCapMinutes] = useState<number>(45);
  const [useRange, setUseRange] = useState(false);
  const [endDate, setEndDate] = useState<string>('');
  const [busy, setBusy] = useState(false);

  // Read through a ref so the reset below runs only when the modal opens or
  // its date changes. TrainingCalendar builds `currentAvailability` afresh on
  // every render, so with it in the deps any calendar re-render (a reload, a
  // rotation, a coach change) wiped what the athlete was typing.
  const currentAvailabilityRef = useRef(currentAvailability);
  currentAvailabilityRef.current = currentAvailability;

  // Reset form state each time the modal opens for a date.
  useEffect(() => {
    if (!opened || !dateKey) return;
    const currentAvailability = currentAvailabilityRef.current;
    const blockedNow = currentAvailability?.status === 'blocked';
    const cappedNow =
      currentAvailability?.isOverride &&
      !blockedNow &&
      currentAvailability?.maxDurationMinutes != null;

    setMode(cappedNow ? 'cap' : blockedNow ? 'free' : 'block');
    setCapMinutes(currentAvailability?.maxDurationMinutes ?? 45);

    const existingNote = currentAvailability?.isOverride ? (currentAvailability.notes ?? '') : '';
    const matchingChip = BLOCK_REASONS.find((r) => existingNote === r || existingNote.startsWith(`${r} — `)) ?? null;
    setReasonChip(matchingChip);
    if (matchingChip && existingNote.startsWith(`${matchingChip} — `)) {
      setNote(existingNote.slice(matchingChip.length + 3));
    } else if (matchingChip) {
      setNote('');
    } else {
      setNote(existingNote);
    }

    setUseRange(false);
    setEndDate(dateKey);
    setBusy(false);
  }, [opened, dateKey]);

  const targetDates = useMemo(() => {
    if (!dateKey) return [];
    if (!useRange || !endDate || endDate < dateKey) return [dateKey];
    return expandDateRange(dateKey, endDate, 21);
  }, [dateKey, useRange, endDate]);

  const combinedReason = buildReasonText(mode === 'block' ? reasonChip : null, note);

  const nextStatus: AvailabilityStatus =
    mode === 'block' ? 'blocked' : 'available';
  const nextCap: number | null = mode === 'cap' ? Math.max(15, Math.min(360, Number(capMinutes) || 45)) : null;

  // Compute the hypothetical overrides map so the rebalance preview reflects
  // the exact post-save availability before the user confirms.
  const previewPlan = useMemo<RebalancePlan | null>(() => {
    if (!dateKey || targetDates.length === 0) return null;
    const nextOverrides = new Map(dateOverrides);
    for (const d of targetDates) {
      nextOverrides.set(d, {
        date: d,
        status: nextStatus,
        isOverride: true,
        maxDurationMinutes: nextCap,
        notes: combinedReason,
      });
    }
    const changeKind: AvailabilityChangeKind = mode;
    return computeAvailabilityRebalance({
      entries,
      changedDates: targetDates,
      changeKind,
      reason: combinedReason,
      maxDurationMinutes: nextCap,
      weeklyAvailability,
      dateOverrides: nextOverrides,
      preferences,
      todayKey,
      knownRange,
    });
  }, [
    dateKey,
    targetDates,
    dateOverrides,
    nextStatus,
    nextCap,
    combinedReason,
    mode,
    entries,
    weeklyAvailability,
    preferences,
    todayKey,
    knownRange,
  ]);

  if (!dateKey) return null;

  const dateLabel = formatShortDate(dateKey);
  const rangeLabel = targetDates.length > 1
    ? `${formatShortDate(targetDates[0])} – ${formatShortDate(targetDates[targetDates.length - 1])} (${targetDates.length} days)`
    : dateLabel;

  const handleAction = async (applyRebalance: boolean, askCoach: boolean) => {
    if (!previewPlan) return;
    setBusy(true);
    try {
      await onSubmit({
        dates: targetDates,
        mode,
        status: nextStatus,
        maxDurationMinutes: nextCap,
        notes: combinedReason,
        applyRebalance,
        askCoach,
        plan: previewPlan,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleReset = async () => {
    setBusy(true);
    try {
      const nextOverrides = new Map(dateOverrides);
      for (const d of targetDates) nextOverrides.delete(d);
      const resetPlan = computeAvailabilityRebalance({
        entries,
        changedDates: targetDates,
        changeKind: 'reset',
        weeklyAvailability,
        dateOverrides: nextOverrides,
        preferences,
        todayKey,
        knownRange,
      });
      await onSubmit({
        dates: targetDates,
        mode: 'reset',
        status: weeklyStatus,
        maxDurationMinutes: null,
        notes: null,
        applyRebalance: resetPlan.actions.length > 0,
        askCoach: false,
        plan: resetPlan,
      });
    } finally {
      setBusy(false);
    }
  };

  const hasActions = (previewPlan?.actions.length ?? 0) > 0;
  const recommendCoach = Boolean(previewPlan?.recommendCoach);

  const primaryVerb =
    mode === 'block'
      ? targetDates.length > 1 ? `Block ${targetDates.length} Days` : 'Block Day'
      : mode === 'cap'
        ? `Set ${nextCap}m Cap`
        : targetDates.length > 1 ? `Free Up ${targetDates.length} Days` : 'Free Up Day';

  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={
        <Group gap="xs">
          <Text fw={700} size="sm">{dateLabel}</Text>
          {currentAvailability?.isOverride ? (
            <Badge size="xs" variant="light" color={isCurrentlyBlocked ? 'red' : 'teal'}>
              Custom override
            </Badge>
          ) : (
            <Badge size="xs" variant="light" color={weeklyStatus === 'blocked' ? 'red' : 'gray'}>
              Usually {weeklyStatus}
            </Badge>
          )}
        </Group>
      }
      centered
      size="md"
    >
      <Stack gap="md">
        <SegmentedControl
          fullWidth
          size="xs"
          value={mode}
          onChange={(v) => setMode(v as ModalMode)}
          data={[
            {
              value: 'block',
              label: (
                <Group gap={4} justify="center" wrap="nowrap">
                  <CalendarX size={13} />
                  <span>Block</span>
                </Group>
              ),
            },
            {
              value: 'cap',
              label: (
                <Group gap={4} justify="center" wrap="nowrap">
                  <Clock size={13} />
                  <span>Time cap</span>
                </Group>
              ),
            },
            {
              value: 'free',
              label: (
                <Group gap={4} justify="center" wrap="nowrap">
                  <CalendarCheck size={13} />
                  <span>{weeklyStatus === 'blocked' ? 'Free up' : 'Open'}</span>
                </Group>
              ),
            },
          ]}
        />

        {/* Mode-specific controls */}
        {mode === 'block' && (
          <Stack gap={6}>
            <Text size="xs" fw={600}>Why? (helps shape how the plan adjusts)</Text>
            <Group gap={6}>
              {BLOCK_REASONS.map((r) => (
                <Chip
                  key={r}
                  size="xs"
                  checked={reasonChip === r}
                  onChange={(checked) => setReasonChip(checked ? r : null)}
                >
                  {r}
                </Chip>
              ))}
            </Group>
            <TextInput
              size="xs"
              placeholder="Optional note, e.g. late work meeting"
              value={note}
              maxLength={100}
              onChange={(e) => setNote(e.currentTarget.value)}
            />
          </Stack>
        )}

        {mode === 'cap' && (
          <Stack gap={8}>
            <Text size="xs" fw={600}>Max training time available</Text>
            <Group gap={6}>
              {CAP_PRESETS.map((mins) => (
                <Chip
                  key={mins}
                  size="xs"
                  checked={capMinutes === mins}
                  onChange={(checked) => {
                    if (checked) setCapMinutes(mins);
                  }}
                >
                  {mins}m
                </Chip>
              ))}
            </Group>
            <Group gap="xs" align="flex-end">
              <NumberInput
                label="Custom minutes"
                size="xs"
                min={15}
                max={360}
                step={5}
                w={120}
                value={capMinutes}
                onChange={(val) => setCapMinutes(Number(val) || 45)}
              />
              <TextInput
                label="Note (optional)"
                size="xs"
                style={{ flex: 1 }}
                placeholder="e.g. lunch window only"
                value={note}
                maxLength={100}
                onChange={(e) => setNote(e.currentTarget.value)}
              />
            </Group>
          </Stack>
        )}

        {mode === 'free' && (
          <Stack gap={6}>
            <Text size="xs" c="dimmed">
              {weeklyStatus === 'blocked'
                ? 'This weekday is usually blocked in your weekly settings. Freeing it up opens just this date for training.'
                : 'Mark this date open and remove any block or time cap.'}
            </Text>
            <TextInput
              size="xs"
              placeholder="Optional note, e.g. took Friday off work"
              value={note}
              maxLength={100}
              onChange={(e) => setNote(e.currentTarget.value)}
            />
          </Stack>
        )}

        {/* Multi-day range toggle */}
        <Box>
          <Group justify="space-between" align="center">
            <Switch
              size="xs"
              label="Apply across multiple days (e.g. travel)"
              checked={useRange}
              onChange={(e) => {
                const checked = e.currentTarget.checked;
                setUseRange(checked);
                if (checked && (!endDate || endDate < dateKey)) {
                  setEndDate(dateKey);
                }
              }}
            />
          </Group>
          {useRange && (
            <Group gap="xs" mt="xs" align="center">
              <Text size="xs" c="dimmed">Through:</Text>
              <TextInput
                type="date"
                size="xs"
                min={dateKey}
                value={endDate}
                aria-label="End date for range"
                onChange={(e) => setEndDate(e.currentTarget.value)}
              />
              {targetDates.length > 1 && (
                <Badge size="xs" variant="light" color="gray">
                  {targetDates.length} days
                </Badge>
              )}
            </Group>
          )}
        </Box>

        <Divider />

        {/* Live Plan Adjustment Preview */}
        {previewPlan && (
          <Stack gap="xs" data-testid="rebalance-preview">
            <Group justify="space-between" align="center">
              <Text size="xs" fw={700} tt="uppercase" c="dimmed">
                Plan impact · {rangeLabel}
              </Text>
              {hasActions && (
                <Badge size="xs" variant="light" color="teal">
                  {previewPlan.actions.length} change{previewPlan.actions.length === 1 ? '' : 's'}
                </Badge>
              )}
            </Group>

            {hasActions ? (
              <Paper p="sm" radius={0} withBorder style={{ borderColor: 'var(--color-border)' }}>
                <Stack gap={8}>
                  {previewPlan.actions.map((action, idx) => (
                    <ActionRow key={idx} action={action} />
                  ))}
                </Stack>
              </Paper>
            ) : (
              <Text size="xs" c="dimmed">{previewPlan.summary}</Text>
            )}

            {recommendCoach && previewPlan.coachReason && (
              <Alert
                color="teal"
                variant="light"
                icon={<Sparkle size={16} />}
                p="xs"
              >
                <Text size="xs">{previewPlan.coachReason}</Text>
              </Alert>
            )}
          </Stack>
        )}

        {/* Footer Actions */}
        <Group justify="space-between" align="center" wrap="wrap" gap="xs">
          <Box>
            {currentAvailability?.isOverride && (
              <Button
                variant="subtle"
                size="xs"
                color="gray"
                leftSection={<ArrowCounterClockwise size={13} />}
                disabled={busy}
                onClick={handleReset}
              >
                Reset to weekly
              </Button>
            )}
          </Box>

          <Group gap="xs" justify="flex-end">
            {hasActions && (
              <Button
                variant="subtle"
                size="xs"
                color="gray"
                disabled={busy}
                onClick={() => handleAction(false, false)}
              >
                {mode === 'block' ? 'Block only' : mode === 'cap' ? 'Cap only' : 'Free up only'}
              </Button>
            )}

            <Button
              variant={recommendCoach ? 'filled' : 'light'}
              color="teal"
              size="xs"
              leftSection={<Sparkle size={13} />}
              disabled={busy}
              onClick={() => handleAction(false, true)}
            >
              {hasActions ? 'Save & Ask Coach' : 'Ask Coach'}
            </Button>

            <Button
              variant={recommendCoach && hasActions ? 'light' : 'filled'}
              color={mode === 'block' && !hasActions ? 'red' : 'teal'}
              size="xs"
              loading={busy}
              onClick={() => handleAction(hasActions, false)}
            >
              {hasActions ? `${primaryVerb} & Adjust` : primaryVerb}
            </Button>
          </Group>
        </Group>
      </Stack>
    </Modal>
  );
}

export default DayAvailabilityModal;
