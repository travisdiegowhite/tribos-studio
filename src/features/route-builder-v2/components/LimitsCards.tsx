/**
 * The two limit cards above the comfort strip (Phase 3 item 4):
 *
 * - LimitsResultCard: the applied AI route's checklist — "Meets your
 *   limits", or "Doesn't meet your limits" for a route shown anyway.
 * - LimitsMissCard: no generated route met the limits. The closest is
 *   normally on the map already (`shown`): the card says what it missed and
 *   asks — fit it to the rider's comfort level (a non-AI comfort loop),
 *   change the limits, or keep it. For a stand-in route that isn't shown,
 *   it offers the closest anyway instead.
 */
import { Box, Button, Group, Loader, Text } from '@mantine/core';
import { RB2, RB2_FONT } from './brand';
import { LimitsChecklist } from './LimitsChecklist';
import {
  ROUTE_LIMITS_COPY,
  comfortAsk,
  fitToComfortLabel,
  type LimitResult,
} from '../../../utils/routeLimits';

const card = {
  background: 'var(--color-bg, #FFFFFF)',
  border: '1px solid var(--color-rule, #D6D6E0)',
  padding: '8px 10px',
};
const label = {
  fontFamily: RB2_FONT.mono,
  fontSize: 10,
  letterSpacing: '0.08em',
  textTransform: 'uppercase' as const,
  color: RB2.textTertiary,
};

export function LimitsResultCard({ result, offLimits }: { result: LimitResult; offLimits: boolean }) {
  return (
    <Box data-testid="rb2-limits-result" data-off-limits={offLimits ? 'true' : 'false'} style={card}>
      <Text style={{ ...label, color: offLimits ? 'var(--color-signal-text, #C4007A)' : RB2.textTertiary, marginBottom: 4 }}>
        {offLimits ? ROUTE_LIMITS_COPY.doesNotMeet : ROUTE_LIMITS_COPY.meets}
      </Text>
      <LimitsChecklist result={result} compact />
    </Box>
  );
}

export interface LimitsMissCardProps {
  closest: LimitResult;
  comfortLoopEligible: boolean;
  comfortLoopStatus: 'idle' | 'running' | 'none';
  onShowClosest: () => void;
  onTryComfortLoop: () => void;
  onChangeLimits?: () => void;
  /** The closest route is already on the map: ask about it instead. */
  shown?: boolean;
  /** Level the comfort check ran at, for "Fit to Comfort N". */
  comfortLevel?: number | null;
  /** "Keep this route" (shown routes only). */
  onKeep?: () => void;
}

export function LimitsMissCard(props: LimitsMissCardProps) {
  if (props.shown) return <LimitsAskCard {...props} />;
  const {
    closest,
    comfortLoopEligible,
    comfortLoopStatus,
    onShowClosest,
    onTryComfortLoop,
    onChangeLimits,
  } = props;
  return (
    <Box data-testid="rb2-limits-miss" style={{ ...card, border: `1px solid ${RB2.textPrimary}` }}>
      <Text style={{ fontFamily: RB2_FONT.body, fontWeight: 700, fontSize: 13, color: RB2.textPrimary }}>
        {ROUTE_LIMITS_COPY.noneMet}
      </Text>
      <Text style={{ ...label, marginTop: 6, marginBottom: 2 }}>Closest route</Text>
      <LimitsChecklist result={closest} compact />
      <Group gap={6} mt={8} wrap="wrap">
        <Button size="xs" radius={0} variant="outline" color="dark" onClick={onShowClosest} data-testid="rb2-limits-show-closest">
          {ROUTE_LIMITS_COPY.showClosest}
        </Button>
        {comfortLoopEligible && (
          <Button
            size="xs"
            radius={0}
            color="dark"
            onClick={onTryComfortLoop}
            disabled={comfortLoopStatus === 'running'}
            leftSection={comfortLoopStatus === 'running' ? <Loader size={10} /> : undefined}
            data-testid="rb2-limits-comfort-loop"
          >
            {ROUTE_LIMITS_COPY.tryComfortLoop}
          </Button>
        )}
        {onChangeLimits && (
          <Button size="xs" radius={0} variant="subtle" color="dark" onClick={onChangeLimits} data-testid="rb2-limits-change">
            {ROUTE_LIMITS_COPY.changeLimits}
          </Button>
        )}
      </Group>
      {comfortLoopStatus === 'none' && (
        <Text role="status" mt={6} style={{ fontFamily: RB2_FONT.body, fontSize: 12, color: RB2.textSecondary }}>
          {ROUTE_LIMITS_COPY.comfortLoopNone}
        </Text>
      )}
    </Box>
  );
}

/**
 * The closest route is on the map and missed a limit. Says what it missed and
 * asks; when it missed the rider's comfort level and a comfort loop fits the
 * ask, the first offer is to fit it to that level.
 */
function LimitsAskCard({
  closest,
  comfortLoopEligible,
  comfortLoopStatus,
  onTryComfortLoop,
  onChangeLimits,
  comfortLevel,
  onKeep,
}: LimitsMissCardProps) {
  const comfortMissed = closest.checks.some((c) => c.kind === 'comfort' && !c.ok);
  const canFit = comfortMissed && comfortLoopEligible && comfortLevel != null;
  return (
    <Box data-testid="rb2-limits-ask" style={{ ...card, border: `1px solid ${RB2.textPrimary}` }}>
      <Text style={{ fontFamily: RB2_FONT.body, fontWeight: 700, fontSize: 13, color: RB2.textPrimary }}>
        {ROUTE_LIMITS_COPY.shownMiss}
      </Text>
      <Box mt={6}>
        <LimitsChecklist result={closest} compact />
      </Box>
      {canFit && (
        <Text mt={6} style={{ fontFamily: RB2_FONT.body, fontSize: 12, color: RB2.textPrimary }}>
          {comfortAsk(comfortLevel as number)}
        </Text>
      )}
      <Group gap={6} mt={8} wrap="wrap">
        {canFit && (
          <Button
            size="xs"
            radius={0}
            color="dark"
            onClick={onTryComfortLoop}
            disabled={comfortLoopStatus === 'running'}
            leftSection={comfortLoopStatus === 'running' ? <Loader size={10} /> : undefined}
            data-testid="rb2-limits-fit-comfort"
          >
            {fitToComfortLabel(comfortLevel as number)}
          </Button>
        )}
        {onChangeLimits && (
          <Button size="xs" radius={0} variant="subtle" color="dark" onClick={onChangeLimits} data-testid="rb2-limits-change">
            {ROUTE_LIMITS_COPY.changeLimits}
          </Button>
        )}
        {onKeep && (
          <Button size="xs" radius={0} variant="outline" color="dark" onClick={onKeep} data-testid="rb2-limits-keep">
            {ROUTE_LIMITS_COPY.keepRoute}
          </Button>
        )}
      </Group>
      {comfortLoopStatus === 'none' && (
        <Text role="status" mt={6} style={{ fontFamily: RB2_FONT.body, fontSize: 12, color: RB2.textSecondary }}>
          {ROUTE_LIMITS_COPY.comfortLoopNone}
        </Text>
      )}
    </Box>
  );
}
