/**
 * RoadCorrectionControls — "Something off?" in the road inspector (Phase 3).
 * A rider says what the road is made of, how it felt against what we
 * showed, or (ride roads, migration 147) whether it has a rideable
 * shoulder. Their answer applies to their routes at once; everyone sees it
 * once 3 riders agree (road_comfort_reports, migration 141).
 */
import { useState, type ReactNode } from 'react';
import { Box, Text, UnstyledButton } from '@mantine/core';
import { RB2, RB2_FONT } from './brand';
import type { ComfortClassResult } from '../../../utils/comfortClass';
import type { CorrectionKind, CorrectionValue, FeltValue, ShoulderValue, SurfaceValue, WayCorrection } from '../../../utils/roadCorrections';

export const CORRECTION_COPY = {
  heading: 'Something off?',
  surfaceLabel: 'Surface is',
  feltLabel: 'It felt',
  shoulderLabel: 'Shoulder',
  shoulderAsk: 'No shoulder is mapped here, so it’s counted as none. Ridden it? Tell us if there’s room to ride.',
  signIn: 'Sign in to correct this road',
  unidentified: 'Couldn’t identify this road in OpenStreetMap, so it can’t be corrected here.',
  unreachable: 'Couldn’t reach OpenStreetMap to identify this road.',
  retry: 'Try again',
  identifying: 'Finding this road in OpenStreetMap…',
  failed: 'That didn’t save. Try again in a moment.',
  undo: 'Undo',
} as const;

const SURFACE_OPTIONS: Array<{ value: SurfaceValue; label: string }> = [
  { value: 'paved', label: 'Paved' },
  { value: 'gravel', label: 'Gravel' },
  { value: 'unpaved', label: 'Dirt' },
];
// Short labels so each answer fits on one line beside its label; the
// accessible name and tooltip say what they're measured against.
const FELT_OPTIONS: Array<{ value: FeltValue; label: string; full: string }> = [
  { value: 'easier', label: 'Easier', full: 'Easier than shown' },
  { value: 'as_shown', label: 'About right', full: 'About right' },
  { value: 'harder', label: 'Harder', full: 'Harder than shown' },
];

const SHOULDER_OPTIONS: Array<{ value: ShoulderValue; label: string; full: string }> = [
  { value: 'yes', label: 'Rideable', full: 'Has a rideable shoulder' },
  { value: 'no', label: 'None', full: 'No rideable shoulder' },
];

/**
 * Ask about the shoulder first when a road rates class 4 or 5 and nobody
 * has mapped its bike space: a rideable shoulder is often what's missing.
 */
export function asksForShoulder(comfort: Pick<ComfortClassResult, 'cls' | 'bikeSpace'> | null | undefined): boolean {
  return !!comfort && comfort.bikeSpace === 'unmapped' && comfort.cls !== 'X' && comfort.cls >= 4;
}

/** Label column width, so the two answer rows line up. */
const LABEL_PX = 76;

/** "Saved. Your routes use this now; it's shown to everyone once 2 more riders agree." */
export function savedMessage(agreeing: number, threshold: number): string {
  const more = threshold - agreeing;
  if (more <= 0) return `Saved. ${agreeing} riders agree, so everyone sees this now.`;
  return `Saved. Your routes use this now; it’s shown to everyone once ${more === 1 ? 'one more rider agrees' : `${more} more riders agree`}.`;
}

export interface RoadCorrectionControlsProps {
  osmStatus: 'loading' | 'found' | 'none' | 'error';
  /** Ask OpenStreetMap again after it didn't answer. */
  onRetryLookup?: () => void;
  signedIn: boolean;
  /** The rider's own current answers for this way. */
  own: WayCorrection | null;
  onReport: (kind: CorrectionKind, value: CorrectionValue) => Promise<{ agreeing: number; threshold: number }>;
  /** Ask about the shoulder (roads a bike rides with traffic; not paths or runs). */
  showShoulder?: boolean;
  /**
   * The road's class rests on a shoulder nobody has mapped: ask first, above
   * the other questions (hidden once the rider has answered).
   */
  shoulderAsk?: boolean;
  onWithdraw: (kind: CorrectionKind) => Promise<void>;
  onSignIn: () => void;
}

function Chip({
  label,
  full,
  active,
  disabled,
  onClick,
  testId,
}: {
  label: string;
  /** Longer name for screen readers and the tooltip, when the label is short. */
  full?: string;
  active: boolean;
  disabled: boolean;
  onClick: () => void;
  testId: string;
}) {
  return (
    <UnstyledButton
      onClick={onClick}
      disabled={disabled}
      aria-pressed={active}
      aria-label={full}
      title={full}
      data-testid={testId}
      style={{
        minHeight: 28,
        display: 'inline-flex',
        alignItems: 'center',
        padding: '0 8px',
        border: `1px solid ${active ? RB2.textPrimary : RB2.border}`,
        backgroundColor: active ? RB2.textPrimary : RB2.cardBg,
        color: active ? RB2.textInverse : RB2.textSecondary,
        fontFamily: RB2_FONT.mono,
        fontSize: 11,
        opacity: disabled ? 0.6 : 1,
      }}
    >
      {label}
    </UnstyledButton>
  );
}

export function RoadCorrectionControls({
  osmStatus,
  signedIn,
  own,
  onReport,
  onWithdraw,
  onSignIn,
  onRetryLookup,
  showShoulder = false,
  shoulderAsk = false,
}: RoadCorrectionControlsProps) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [lastKind, setLastKind] = useState<CorrectionKind | null>(null);

  // A label and its answers on one line.
  const answerRow = (text: string, chips: ReactNode) => (
    <Box style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 6 }}>
      <Text
        style={{
          width: LABEL_PX,
          flexShrink: 0,
          fontFamily: RB2_FONT.mono,
          fontSize: 11,
          letterSpacing: '0.06em',
          textTransform: 'uppercase',
          color: RB2.textTertiary,
        }}
      >
        {text}
      </Text>
      <Box style={{ display: 'flex', gap: 6, flexWrap: 'wrap', minWidth: 0 }}>{chips}</Box>
    </Box>
  );

  const answeredShoulder = own?.shoulderSource === 'own';
  const asking = showShoulder && shoulderAsk && !answeredShoulder;

  const submit = async (kind: CorrectionKind, value: CorrectionValue) => {
    if (!signedIn) {
      onSignIn();
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const r = await onReport(kind, value);
      setMessage(savedMessage(r.agreeing, r.threshold));
      setLastKind(kind);
    } catch {
      setMessage(CORRECTION_COPY.failed);
      setLastKind(null);
    } finally {
      setBusy(false);
    }
  };

  const undo = async () => {
    if (!lastKind) return;
    setBusy(true);
    try {
      await onWithdraw(lastKind);
      setMessage(null);
      setLastKind(null);
    } catch {
      setMessage(CORRECTION_COPY.failed);
    } finally {
      setBusy(false);
    }
  };

  const shoulderRow = answerRow(
    CORRECTION_COPY.shoulderLabel,
    SHOULDER_OPTIONS.map((o) => (
      <Chip
        key={o.value}
        label={o.label}
        full={o.full}
        active={own?.shoulderSource === 'own' && own.shoulder === o.value}
        disabled={busy}
        onClick={() => void submit('shoulder', o.value)}
        testId={`rb2-correct-shoulder-${o.value}`}
      />
    )),
  );

  return (
    <Box data-testid="rb2-road-corrections" style={{ marginTop: 8, paddingTop: 8, borderTop: `1px solid ${RB2.textPrimary}` }}>
      <Box style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <Text style={{ fontFamily: RB2_FONT.body, fontWeight: 700, fontSize: 13, color: RB2.textPrimary }}>
          {CORRECTION_COPY.heading}
        </Text>
        {osmStatus === 'found' && !signedIn && (
          <UnstyledButton
            onClick={onSignIn}
            data-testid="rb2-road-corrections-signin"
            style={{ fontFamily: RB2_FONT.body, fontSize: 12, textDecoration: 'underline', color: RB2.textPrimary }}
          >
            {CORRECTION_COPY.signIn}
          </UnstyledButton>
        )}
      </Box>
      {osmStatus === 'error' ? (
        <Box data-testid="rb2-road-corrections-unreachable" style={{ marginTop: 4 }}>
          <Text style={{ fontFamily: RB2_FONT.body, fontSize: 12, color: RB2.textSecondary }}>{CORRECTION_COPY.unreachable}</Text>
          {onRetryLookup && (
            <UnstyledButton
              onClick={onRetryLookup}
              data-testid="rb2-road-corrections-retry"
              style={{ fontFamily: RB2_FONT.body, fontSize: 12, textDecoration: 'underline', color: RB2.textPrimary, marginTop: 2 }}
            >
              {CORRECTION_COPY.retry}
            </UnstyledButton>
          )}
        </Box>
      ) : osmStatus === 'none' ? (
        <Text style={{ fontFamily: RB2_FONT.body, fontSize: 12, color: RB2.textSecondary, marginTop: 4 }}>{CORRECTION_COPY.unidentified}</Text>
      ) : osmStatus === 'loading' ? (
        <Text style={{ fontFamily: RB2_FONT.body, fontSize: 12, color: RB2.textSecondary, marginTop: 4 }}>{CORRECTION_COPY.identifying}</Text>
      ) : (
        <>
          {asking && (
            <Box data-testid="rb2-road-corrections-shoulder-ask" style={{ marginTop: 4, paddingLeft: 8, borderLeft: `3px solid ${RB2.textPrimary}` }}>
              <Text style={{ fontFamily: RB2_FONT.body, fontSize: 12, color: RB2.textPrimary }}>{CORRECTION_COPY.shoulderAsk}</Text>
              {shoulderRow}
            </Box>
          )}
          {answerRow(
            CORRECTION_COPY.surfaceLabel,
            SURFACE_OPTIONS.map((o) => (
              <Chip
                key={o.value}
                label={o.label}
                active={own?.surfaceSource === 'own' && own.surface === o.value}
                disabled={busy}
                onClick={() => void submit('surface', o.value)}
                testId={`rb2-correct-surface-${o.value}`}
              />
            )),
          )}
          {answerRow(
            CORRECTION_COPY.feltLabel,
            FELT_OPTIONS.map((o) => (
              <Chip
                key={o.value}
                label={o.label}
                full={o.full}
                active={own?.feltSource === 'own' && own.felt === o.value}
                disabled={busy}
                onClick={() => void submit('comfort', o.value)}
                testId={`rb2-correct-felt-${o.value}`}
              />
            )),
          )}
          {showShoulder && !asking && shoulderRow}
          {message && (
            <Box style={{ display: 'flex', gap: 8, alignItems: 'baseline', marginTop: 6 }}>
              <Text role="status" data-testid="rb2-road-corrections-message" style={{ fontFamily: RB2_FONT.body, fontSize: 12, color: RB2.textSecondary }}>
                {message}
              </Text>
              {lastKind && (
                <UnstyledButton onClick={() => void undo()} disabled={busy} style={{ fontFamily: RB2_FONT.mono, fontSize: 11, textDecoration: 'underline', color: RB2.textPrimary }}>
                  {CORRECTION_COPY.undo}
                </UnstyledButton>
              )}
            </Box>
          )}
        </>
      )}
    </Box>
  );
}

export default RoadCorrectionControls;
