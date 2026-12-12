import { useMemo, useState } from 'react';
import { Box, Group, SegmentedControl, Stack, Text, Tooltip } from '@mantine/core';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RechartsTooltip,
  ResponsiveContainer,
  ReferenceLine,
} from 'recharts';
import { SubHeading, TONE, kicker, mono, tooltipStyle, useChartColors } from './train/progressUi.jsx';

/**
 * Power Duration Curve Component
 * Displays best power outputs across all durations
 * Compares current period to previous periods
 */
// Durations on the curve: the FIT parser's measured keys (fitParser.js
// calculatePowerCurveSummary) plus 90m and 2h, which only the estimate fills.
const STANDARD_DURATIONS = [
  { seconds: 5, label: '5s', name: 'Peak Sprint' },
  { seconds: 10, label: '10s', name: 'Sprint' },
  { seconds: 30, label: '30s', name: 'Anaerobic' },
  { seconds: 60, label: '1m', name: '1 Minute' },
  { seconds: 120, label: '2m', name: '2 Minutes' },
  { seconds: 300, label: '5m', name: '5 Minutes' },
  { seconds: 600, label: '10m', name: '10 Minutes' },
  { seconds: 1200, label: '20m', name: '20 Minutes' },
  { seconds: 1800, label: '30m', name: '30 Minutes' },
  { seconds: 3600, label: '60m', name: '60 Minutes' },
  { seconds: 5400, label: '90m', name: '90 Minutes' },
  { seconds: 7200, label: '2h', name: '2 Hours' },
];

/** A ride's measured best for `seconds`, from power_curve_summary ('300s' or '300'). */
export function measuredBest(activity, seconds) {
  const pcs = activity?.power_curve_summary;
  if (!pcs || typeof pcs !== 'object') return null;
  const v = Number(pcs[`${seconds}s`] ?? pcs[String(seconds)]);
  return Number.isFinite(v) && v > 0 ? v : null;
}

export function hasMeasuredCurve(activities) {
  return (activities || []).some((a) => {
    const pcs = a?.power_curve_summary;
    return pcs && typeof pcs === 'object' && Object.keys(pcs).length > 0;
  });
}

/**
 * Best power at each duration across `activities`, as { [seconds]: watts }
 * (0 = nothing). `realOnly` uses measured bests and nothing else; otherwise
 * each ride's average/max feeds a simple decay estimate.
 *
 * The result is made non-increasing with duration: whoever held X watts for
 * an hour held at least X for every shorter span, so a longer best is a floor
 * under every shorter one. Points with no data stay 0 rather than borrowing.
 */
export function bestPowerCurve(activities, durations, { realOnly = false } = {}) {
  const bests = Object.fromEntries(durations.map((d) => [d, 0]));
  for (const activity of activities || []) {
    const avgWatts = activity.average_watts || 0;
    const maxWatts = activity.max_watts || avgWatts * 1.5;
    const duration = activity.moving_time || 0;
    for (const seconds of durations) {
      let watts = 0;
      if (realOnly) {
        watts = measuredBest(activity, seconds) || 0;
      } else if (duration >= seconds && avgWatts > 0) {
        const factor = Math.pow(seconds / duration, 0.07);
        watts = avgWatts + (maxWatts - avgWatts) * Math.max(0, 1 - factor);
      }
      if (watts > bests[seconds]) bests[seconds] = Math.round(watts);
    }
  }
  const sorted = [...durations].sort((x, y) => x - y);
  let floor = 0;
  for (let i = sorted.length - 1; i >= 0; i--) {
    const d = sorted[i];
    if (bests[d] > 0) {
      bests[d] = Math.max(bests[d], floor);
      floor = bests[d];
    }
  }
  return bests;
}

const PowerDurationCurve = ({ activities, ftp, weight }) => {
  const [timeRange, setTimeRange] = useState('90'); // 42, 90, 365, all
  const CHART = useChartColors();


  // Calculate best efforts for each duration
  const powerCurveData = useMemo(() => {
    if (!activities || activities.length === 0) return { current: [], previous: [], bests: {}, usingRealData: false };

    // Filter by time range
    const days = timeRange === 'all' ? 9999 : parseInt(timeRange);
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - days);

    const previousCutoff = new Date();
    previousCutoff.setDate(previousCutoff.getDate() - (days * 2));

    // Filter activities with power data
    const currentActivities = activities.filter(a => {
      const actDate = new Date(a.start_date);
      return actDate >= cutoffDate && a.average_watts > 0;
    });

    const previousActivities = activities.filter(a => {
      const actDate = new Date(a.start_date);
      return actDate >= previousCutoff && actDate < cutoffDate && a.average_watts > 0;
    });

    // Measured best efforts (power_curve_summary) when any ride in either
    // window has them; the avg/max decay estimate only when none do. Mixing
    // the two drew a curve whose 15s "best" sat under its measured 30s — the
    // FIT parser never writes 15s, 8m, 90m or 2h, so those were always guesses.
    const realOnly = hasMeasuredCurve(currentActivities) || hasMeasuredCurve(previousActivities);
    const durations = STANDARD_DURATIONS.map((d) => d.seconds);
    const currentResult = { bests: bestPowerCurve(currentActivities, durations, { realOnly }) };
    const previousResult = { bests: bestPowerCurve(previousActivities, durations, { realOnly }) };
    const currentBests = currentResult.bests;
    const previousBests = previousResult.bests;
    const usingRealData = realOnly;

    // Build chart data
    const chartData = STANDARD_DURATIONS.map(({ seconds, label, name }) => {
      const current = currentBests[seconds] || null;
      const previous = previousBests[seconds] || null;
      const improvement = current && previous ? current - previous : null;

      return {
        duration: label,
        durationSeconds: seconds,
        name,
        current,
        previous,
        improvement,
        currentWkg: current && weight ? (current / weight).toFixed(2) : null,
        previousWkg: previous && weight ? (previous / weight).toFixed(2) : null,
      };
    }).filter(d => d.current !== null || d.previous !== null);

    // Calculate key metrics
    const bests = {
      sprint5s: currentBests[5],
      sprint30s: currentBests[30],
      oneMin: currentBests[60],
      fiveMin: currentBests[300],
      twentyMin: currentBests[1200],
      sixtyMin: currentBests[3600],
    };

    return { current: chartData, bests, usingRealData };
  }, [activities, timeRange, weight]);

  // Determine rider type based on power profile
  const riderType = useMemo(() => {
    const { bests } = powerCurveData;
    if (!bests.fiveMin || !bests.oneMin) return null;

    const fiveToOneRatio = bests.fiveMin / bests.oneMin;
    const twentyToFiveRatio = bests.twentyMin ? bests.twentyMin / bests.fiveMin : 0;

    if (bests.sprint5s && bests.sprint5s / bests.fiveMin > 2.2) {
      return { type: 'Sprinter', description: 'Explosive power specialist' };
    } else if (fiveToOneRatio < 0.75) {
      return { type: 'Pursuiter', description: 'Strong in 3-5 minute efforts' };
    } else if (twentyToFiveRatio > 0.9) {
      return { type: 'Time Trialist', description: 'Excellent sustained power' };
    } else if (bests.sixtyMin && bests.sixtyMin / bests.fiveMin > 0.8) {
      return { type: 'Climber', description: 'Strong endurance climber' };
    } else {
      return { type: 'All-Rounder', description: 'Balanced power profile' };
    }
  }, [powerCurveData]);

  // Custom tooltip: flat, ruled, numbers in Courier
  const CustomTooltip = ({ active, payload }) => {
    if (!active || !payload || payload.length === 0) return null;
    const data = payload[0].payload;

    return (
      <Box style={tooltipStyle} p={8}>
        <Text size="xs" fw={700} mb={4}>{data.name}</Text>
        {data.current && (
          <Group justify="space-between" gap="md" wrap="nowrap">
            <Text size="xs" c="var(--color-text-secondary)">Current</Text>
            <Text size="xs" fw={700} style={mono}>
              {data.current}W {data.currentWkg && `(${data.currentWkg} W/kg)`}
            </Text>
          </Group>
        )}
        {data.previous && (
          <Group justify="space-between" gap="md" wrap="nowrap">
            <Text size="xs" c="var(--color-text-muted)">Previous</Text>
            <Text size="xs" style={{ ...mono, color: 'var(--color-text-muted)' }}>{data.previous}W</Text>
          </Group>
        )}
        {data.improvement !== null && data.improvement !== 0 && (
          <Text size="xs" style={{ ...mono, color: data.improvement > 0 ? TONE.neutral : TONE.warn }}>
            {data.improvement > 0 ? '+' : ''}{data.improvement}W
          </Text>
        )}
      </Box>
    );
  };

  if (!powerCurveData.current || powerCurveData.current.length === 0) {
    return (
      <Box>
        <SubHeading>Power duration curve</SubHeading>
        <Text size="sm" style={{ color: 'var(--color-text-secondary)' }}>
          No power data available. Connect a power meter to see your power duration curve.
        </Text>
      </Box>
    );
  }

  const axisTick = { fontSize: 11, fill: CHART.axis, fontFamily: 'var(--font-mono)' };

  return (
    <Box>
      <SubHeading
        aside={
          <SegmentedControl
            size="xs"
            radius={0}
            value={timeRange}
            onChange={setTimeRange}
            styles={{ label: { fontFamily: 'var(--font-mono)' } }}
            data={[
              { label: '42D', value: '42' },
              { label: '90D', value: '90' },
              { label: '1Y', value: '365' },
              { label: 'ALL', value: 'all' },
            ]}
          />
        }
      >
        Power duration curve
      </SubHeading>

      <Group gap="sm" mb="sm" wrap="wrap">
        {riderType && (
          <Text style={{ ...mono, fontSize: 12, border: '1px solid var(--color-ink)', padding: '1px 6px' }}>
            {riderType.type.toUpperCase()}
          </Text>
        )}
        {!powerCurveData.usingRealData && (
          <Tooltip
            multiline
            w={240}
            label="Estimated from each ride's average and max power. Upload activities with full power data (FIT files) for true best-effort numbers."
          >
            <Text style={{ ...mono, fontSize: 12, color: 'var(--color-text-muted)', border: '1px dashed var(--color-border)', padding: '1px 6px' }}>
              ESTIMATED
            </Text>
          </Tooltip>
        )}
      </Group>

      {/* The gloss leads: what this chart is, before the term-heavy numbers. */}
      <Text size="xs" c="var(--color-text-secondary)" mb="sm">
        Your best efforts at each duration, across recent rides — a snapshot of what
        you can do from a few seconds to an hour.
      </Text>

      {/* Key power numbers */}
      <Box
        mb="md"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(84px, 1fr))',
          borderTop: '1px solid var(--color-border)',
          borderBottom: '1px solid var(--color-border)',
        }}
      >
        <PowerMetricCard label="5s" value={powerCurveData.bests.sprint5s} weight={weight} />
        <PowerMetricCard label="1m" value={powerCurveData.bests.oneMin} weight={weight} />
        <PowerMetricCard label="5m" value={powerCurveData.bests.fiveMin} weight={weight} />
        <PowerMetricCard label="20m" value={powerCurveData.bests.twentyMin} weight={weight} ftp={ftp} />
        <PowerMetricCard label="60m" value={powerCurveData.bests.sixtyMin} weight={weight} />
        <PowerMetricCard label="FTP" value={ftp} weight={weight} isFtp />
      </Box>

      {/* Power curve: current period in signal (effort), previous dashed */}
      <ResponsiveContainer width="100%" height={280}>
        <LineChart data={powerCurveData.current} margin={{ top: 5, right: 12, left: 0, bottom: 5 }}>
          <CartesianGrid strokeDasharray="3 3" stroke={CHART.grid} vertical={false} />
          <XAxis dataKey="duration" tick={axisTick} stroke={CHART.baseline} />
          <YAxis
            tick={axisTick}
            stroke={CHART.baseline}
            width={44}
            label={{ value: 'Watts', angle: -90, position: 'insideLeft', style: { textAnchor: 'middle', fill: CHART.axis, fontSize: 11 } }}
          />
          <RechartsTooltip content={<CustomTooltip />} />

          {ftp && (
            <ReferenceLine
              y={ftp}
              stroke={CHART.fitness}
              strokeDasharray="5 5"
              label={{ value: `FTP ${ftp}W`, position: 'right', fill: CHART.fitness, fontSize: 11 }}
            />
          )}

          <Line
            type="monotone"
            dataKey="previous"
            stroke={CHART.future}
            strokeWidth={1}
            strokeDasharray="3 3"
            dot={false}
            name="Previous"
          />
          <Line
            type="monotone"
            dataKey="current"
            stroke={CHART.fatigue}
            strokeWidth={2}
            dot={{ fill: CHART.fatigue, r: 2.5 }}
            activeDot={{ r: 4, fill: CHART.fatigue }}
            name="Current"
          />
        </LineChart>
      </ResponsiveContainer>

      {riderType && (
        <Text size="sm" mt="sm" c="var(--color-text-secondary)">
          <Text span fw={700} c="var(--color-text-primary)">{riderType.type}</Text>
          {' — '}{riderType.description}
        </Text>
      )}

      <Text size="xs" style={{ color: 'var(--color-text-muted)' }} mt="xs">
        Best efforts at each duration. The dashed line is the previous period, for comparison.
      </Text>
    </Box>
  );
};

// One cell of the key-power row: label, Courier watts, W/kg.
function PowerMetricCard({ label, value, weight, ftp, isFtp }) {
  const cell = { padding: '8px 8px 8px 0', minWidth: 0 };
  if (!value) {
    return (
      <Box style={cell}>
        <Text style={kicker}>{label}</Text>
        <Text style={{ ...mono, fontSize: 16, color: 'var(--color-text-muted)' }}>--</Text>
      </Box>
    );
  }

  const wkg = weight ? (value / weight).toFixed(2) : null;
  const ftpPercentage = ftp && !isFtp ? Math.round((value / ftp) * 100) : null;

  return (
    <Tooltip
      label={
        <Stack gap={2}>
          <Text size="xs">{value}W</Text>
          {wkg && <Text size="xs">{wkg} W/kg</Text>}
          {ftpPercentage && <Text size="xs">{ftpPercentage}% of FTP</Text>}
        </Stack>
      }
    >
      <Box style={cell}>
        <Text style={kicker}>{label}</Text>
        <Text style={{ ...mono, fontSize: 16, fontWeight: 700 }}>{value}W</Text>
        {wkg && <Text style={{ ...mono, fontSize: 11, color: 'var(--color-text-muted)' }}>{wkg} W/kg</Text>}
      </Box>
    </Tooltip>
  );
}

export default PowerDurationCurve;
