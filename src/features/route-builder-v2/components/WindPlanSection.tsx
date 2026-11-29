/**
 * WindPlanSection — "Best wind" in the Weather panel (Phase 3 item 3): the
 * best start in the 5-day forecast and, for a loop, which way round to ride
 * it, with the best start on each day. Cycling only.
 */
import { Box, Button, Loader, Text, UnstyledButton } from '@mantine/core';
import { RB2, RB2_FONT } from './brand';
import { WIND_PLANNER_COPY, directionLabel, windPhrase, type WindOption } from '../../../utils/windPlanner';
import type { UseWindPlannerReturn } from '../../../hooks/route-builder/useWindPlanner';

function optionLine(o: WindOption): string {
  return `${o.label} · ${directionLabel(o.direction)} · ${windPhrase(o.wind.avgHead_kmh)}${o.rainLikely ? ' · rain likely' : ''}`;
}

const labelStyle = {
  fontFamily: RB2_FONT.mono,
  fontSize: 10,
  letterSpacing: '0.08em',
  textTransform: 'uppercase' as const,
  color: RB2.textTertiary,
};

export function WindPlanSection({ planner }: { planner: UseWindPlannerReturn }) {
  const { status, plan, advice, worthSuggesting, find, apply } = planner;
  return (
    <Box mt={12} pt={10} style={{ borderTop: `1px solid ${RB2.border}` }} data-testid="rb2-wind-plan">
      <Text style={labelStyle}>Best wind</Text>
      {status === 'idle' && (
        <Button
          mt={6}
          size="xs"
          variant="outline"
          color="dark"
          radius={0}
          onClick={() => void find()}
          data-testid="rb2-wind-find"
        >
          {WIND_PLANNER_COPY.find}
        </Button>
      )}
      {status === 'loading' && (
        <Box mt={6} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <Loader size={12} />
          <Text style={{ fontFamily: RB2_FONT.body, fontSize: 12, color: RB2.textSecondary }}>{WIND_PLANNER_COPY.finding}</Text>
        </Box>
      )}
      {status === 'unavailable' && (
        <Text mt={6} data-testid="rb2-wind-unavailable" style={{ fontFamily: RB2_FONT.body, fontSize: 12, color: RB2.textSecondary }}>
          {WIND_PLANNER_COPY.unavailable}
        </Text>
      )}
      {status === 'too_far' && (
        <Text mt={6} data-testid="rb2-wind-too-far" style={{ fontFamily: RB2_FONT.body, fontSize: 12, color: RB2.textSecondary }}>
          {WIND_PLANNER_COPY.tooFar}
        </Text>
      )}
      {status === 'ready' && plan && (
        <>
          <Text mt={6} data-testid="rb2-wind-advice" style={{ fontFamily: RB2_FONT.body, fontSize: 13, color: RB2.textPrimary }}>
            {advice}
          </Text>
          {worthSuggesting && (
            <Box mt={6} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <Text style={{ fontFamily: RB2_FONT.mono, fontSize: 11, color: RB2.textSecondary }}>{optionLine(plan.best)}</Text>
              <Button size="xs" radius={0} color="dark" onClick={() => void apply(plan.best)} data-testid="rb2-wind-use-best">
                {WIND_PLANNER_COPY.use}
              </Button>
            </Box>
          )}
          {plan.bestPerDay.length > 1 && (
            <Box mt={10}>
              <Text style={labelStyle}>{WIND_PLANNER_COPY.perDay}</Text>
              {plan.bestPerDay.map((o) => (
                <UnstyledButton
                  key={o.dayKey}
                  onClick={() => void apply(o)}
                  data-testid={`rb2-wind-day-${o.dayKey}`}
                  title={`Plan this start: ${optionLine(o)}`}
                  style={{
                    display: 'block',
                    width: '100%',
                    textAlign: 'left',
                    padding: '4px 0',
                    borderTop: `1px solid ${RB2.border}`,
                    fontFamily: RB2_FONT.mono,
                    fontSize: 11,
                    color: o === plan.best ? RB2.textPrimary : RB2.textSecondary,
                    fontWeight: o === plan.best ? 700 : 400,
                  }}
                >
                  {optionLine(o)}
                </UnstyledButton>
              ))}
            </Box>
          )}
        </>
      )}
    </Box>
  );
}

export default WindPlanSection;
