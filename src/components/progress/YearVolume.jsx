import { useMemo, useState } from 'react';
import { Box, Group, SegmentedControl, Text } from '@mantine/core';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { StatRow, SubHeading, kicker, mono, tooltipStyle, useChartColors } from '../train/progressUi.jsx';
import { activityDateKey, getTodayString } from '../../utils/dateUtils';
import {
  cumulativeYearOverYear,
  pctChange,
  weeklyVolume,
  yearToDateComparison,
} from '../../utils/trainingVolume';

const KM_TO_MI = 0.621371;
const M_TO_FT = 3.28084;
const WEEKS = 26;

const METRICS = [
  { value: 'time', label: 'Hours' },
  { value: 'distance', label: 'Distance' },
  { value: 'load', label: 'Stress' },
];

/** Sport stack order and colours: ride ink, run cyan, other grey (validated pair, see the PR notes). */
const SPORTS = [
  { key: 'cycling', label: 'Ride', color: 'fitness' },
  { key: 'running', label: 'Run', color: 'bar' },
  { key: 'other', label: 'Other', color: 'future' },
];

const fmtInt = (n) => Math.round(n).toLocaleString('en-US');
const shortDay = (key) =>
  new Date(`${key}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

/**
 * "This year" on the Progress tab: year-to-date totals against the same date
 * last year, the year's running total against last year's, and the last 26
 * weeks of volume by sport.
 */
export default function YearVolume({ activities, loadOf, isImperial, sport = 'all' }) {
  const CHART = useChartColors();
  const [metric, setMetric] = useState('time');
  const todayKey = getTodayString();
  const year = Number(todayKey.slice(0, 4));

  // Distances arrive in km from the series helpers; show the rider's units.
  const unitScale = metric === 'distance' && isImperial ? KM_TO_MI : 1;
  const unit = metric === 'time' ? 'h' : metric === 'distance' ? (isImperial ? 'mi' : 'km') : 'RSS';
  const fmt = (v) => {
    if (v == null) return '--';
    const x = v * unitScale;
    if (metric === 'time') return `${x < 10 ? x.toFixed(1) : fmtInt(x)}h`;
    return `${fmtInt(x)}${metric === 'distance' ? ` ${unit}` : ''}`;
  };

  const ytd = useMemo(() => yearToDateComparison(activities, { todayKey }), [activities, todayKey]);
  const cumulative = useMemo(
    () => cumulativeYearOverYear(activities, { todayKey, metric, loadOf }),
    [activities, todayKey, metric, loadOf],
  );
  const weeks = useMemo(
    () => weeklyVolume(activities, { todayKey, weeks: WEEKS, metric, loadOf }),
    [activities, todayKey, metric, loadOf],
  );

  const sportsShown = SPORTS.filter((s) => weeks.some((w) => w[s.key] > 0));
  const stacked = sport === 'all' && sportsShown.length > 1;
  // Average of the full weeks only: the current week is still filling up.
  const fullWeeks = weeks.slice(0, -1).filter((w) => w.count > 0);
  const weekAvg = fullWeeks.length ? fullWeeks.reduce((s, w) => s + w.total, 0) / (weeks.length - 1) : 0;

  const today = cumulative.find((p) => p.date === todayKey) || cumulative.filter((p) => p.thisYear != null).pop();
  const versus = today ? pctChange(today.thisYear ?? 0, today.lastYear ?? 0) : null;
  const hasLastYear = cumulative.some((p) => (p.lastYear ?? 0) > 0);
  const lastYearTotal = cumulative.filter((p) => p.lastYear != null).pop()?.lastYear ?? 0;

  // A history that starts partway through last year makes any comparison
  // with it meaningless ("512% ahead" of three months). Say so instead.
  const firstKey = useMemo(() => {
    let min = null;
    for (const a of activities || []) {
      const k = activityDateKey(a);
      if (k && (min == null || k < min)) min = k;
    }
    return min;
  }, [activities]);
  const lastYearPartial = Boolean(firstKey && firstKey > `${year - 1}-01-15` && firstKey < `${year}-01-01`);

  const countWord = sport === 'running' ? 'Runs' : sport === 'cycling' ? 'Rides' : 'Activities';
  const compare = (now, before, render) => {
    const pct = lastYearPartial ? null : pctChange(now, before);
    if (pct == null) return undefined;
    return `${pct >= 0 ? '+' : ''}${pct}% · ${render(before)} by now in ${year - 1}`;
  };
  const distLabel = (m) => `${fmtInt((m / 1000) * (isImperial ? KM_TO_MI : 1))} ${isImperial ? 'mi' : 'km'}`;
  const elevLabel = (m) => `${fmtInt(m * (isImperial ? M_TO_FT : 1))} ${isImperial ? 'ft' : 'm'}`;
  const timeLabel = (s) => `${fmtInt(s / 3600)}h`;
  const stats = [
    { label: countWord, value: fmtInt(ytd.thisYear.count), note: compare(ytd.thisYear.count, ytd.lastYear.count, fmtInt) },
    { label: 'Distance', value: distLabel(ytd.thisYear.distance_m), note: compare(ytd.thisYear.distance_m, ytd.lastYear.distance_m, distLabel) },
    { label: 'Climbing', value: elevLabel(ytd.thisYear.elevation_m), note: compare(ytd.thisYear.elevation_m, ytd.lastYear.elevation_m, elevLabel) },
    { label: 'Moving time', value: timeLabel(ytd.thisYear.time_s), note: compare(ytd.thisYear.time_s, ytd.lastYear.time_s, timeLabel) },
  ];

  const axisTick = { fontSize: 11, fill: CHART.axis, fontFamily: 'var(--font-mono)' };
  // Month starts, for the cumulative chart's axis.
  const monthTicks = cumulative.filter((p) => p.date.endsWith('-01')).map((p) => p.day);
  const monthLabel = (day) =>
    new Date(`${cumulative[day]?.date ?? `${year}-01-01`}T12:00:00`).toLocaleDateString('en-US', { month: 'short' });

  const CumTooltip = ({ active, payload }) => {
    if (!active || !payload?.length) return null;
    const p = payload[0].payload;
    return (
      <Box style={tooltipStyle} p={8}>
        <Text size="xs" fw={700} mb={4}>{shortDay(p.date)}</Text>
        <Group justify="space-between" gap="md" wrap="nowrap">
          <Text size="xs" c="var(--color-text-secondary)">{year}</Text>
          <Text size="xs" fw={700} style={mono}>{p.thisYear == null ? '—' : fmt(p.thisYear)}</Text>
        </Group>
        {hasLastYear && (
          <Group justify="space-between" gap="md" wrap="nowrap">
            <Text size="xs" c="var(--color-text-secondary)">{year - 1}</Text>
            <Text size="xs" fw={700} style={mono}>{fmt(p.lastYear)}</Text>
          </Group>
        )}
      </Box>
    );
  };

  const WeekTooltip = ({ active, payload }) => {
    if (!active || !payload?.length) return null;
    const w = payload[0].payload;
    return (
      <Box style={tooltipStyle} p={8}>
        <Text size="xs" fw={700} mb={4}>Week of {shortDay(w.weekStart)}</Text>
        {stacked &&
          sportsShown.map((s) => (
            <Group key={s.key} justify="space-between" gap="md" wrap="nowrap">
              <Text size="xs" c="var(--color-text-secondary)">{s.label}</Text>
              <Text size="xs" style={mono}>{fmt(w[s.key])}</Text>
            </Group>
          ))}
        <Group justify="space-between" gap="md" wrap="nowrap">
          <Text size="xs" c="var(--color-text-secondary)">Total</Text>
          <Text size="xs" fw={700} style={mono}>{fmt(w.total)}</Text>
        </Group>
        <Text size="xs" c="var(--color-text-muted)" mt={2}>
          {w.count} {w.count === 1 ? 'session' : 'sessions'}
        </Text>
      </Box>
    );
  };

  return (
    <Box data-testid="year-volume">
      <StatRow stats={stats} minWidth={150} />

      <Group justify="flex-end" mt="md" mb={4}>
        <SegmentedControl
          data-testid="year-volume-metric"
          size="xs"
          radius={0}
          value={metric}
          onChange={setMetric}
          data={METRICS}
          styles={{ label: { fontFamily: 'var(--font-mono)' } }}
        />
      </Group>

      <SubHeading>{hasLastYear ? `${year} against ${year - 1}` : `${year} so far`}</SubHeading>
      {today && (
        <Text size="sm" mb={6} c="var(--color-text-secondary)">
          {fmt(today.thisYear)} so far
          {lastYearPartial
            ? `. Your ${year - 1} history starts ${shortDay(firstKey)}, so the two years don't compare yet.`
            : versus != null && today.lastYear > 0
              ? ` — ${Math.abs(versus)}% ${versus >= 0 ? 'ahead of' : 'behind'} ${year - 1} at this date (${fmt(today.lastYear)}), which finished at ${fmt(lastYearTotal)}.`
              : '.'}
        </Text>
      )}
      <ResponsiveContainer width="100%" height={200}>
        <LineChart data={cumulative} margin={{ top: 16, right: 64, left: 0, bottom: 0 }}>
          <CartesianGrid stroke={CHART.grid} vertical={false} />
          <XAxis
            dataKey="day"
            type="number"
            domain={[0, cumulative.length - 1]}
            ticks={monthTicks}
            tickFormatter={monthLabel}
            tick={axisTick}
            stroke={CHART.baseline}
          />
          <YAxis tick={axisTick} stroke={CHART.baseline} width={44} tickFormatter={(v) => fmtInt(v * unitScale)} />
          <Tooltip content={<CumTooltip />} cursor={{ stroke: CHART.axis, strokeDasharray: '2 2' }} />
          {hasLastYear && (
            <Line
              type="monotone"
              dataKey="lastYear"
              stroke={CHART.future}
              strokeWidth={2}
              strokeDasharray="5 4"
              dot={false}
              isAnimationActive={false}
              label={(props) =>
                props.index === cumulative.length - 1 || (cumulative[props.index + 1]?.lastYear == null && props.value != null) ? (
                  <text key="ly" x={props.x + 6} y={props.y + 4} fill={CHART.axis} fontSize={11} fontFamily="var(--font-mono)">
                    {year - 1}
                  </text>
                ) : null
              }
            />
          )}
          <Line
            type="monotone"
            dataKey="thisYear"
            stroke={CHART.fitness}
            strokeWidth={2}
            dot={false}
            isAnimationActive={false}
            label={(props) =>
              today && props.index === today.day ? (
                <g key="ty">
                  <circle cx={props.x} cy={props.y} r={4} fill={CHART.fitness} stroke={CHART.surface} strokeWidth={2} />
                  <text x={props.x - 8} y={props.y - 8} textAnchor="end" fill={CHART.axis} fontSize={11} fontWeight={700} fontFamily="var(--font-mono)">
                    {year}
                  </text>
                </g>
              ) : null
            }
          />
        </LineChart>
      </ResponsiveContainer>

      <Box mt="lg">
        <SubHeading
          aside={
            stacked ? (
              <Group gap="md" data-testid="year-volume-legend">
                {sportsShown.map((s) => (
                  <Group key={s.key} gap={6} wrap="nowrap">
                    <Box style={{ width: 10, height: 10, background: CHART[s.color] }} />
                    <Text style={{ ...kicker, fontSize: 10 }}>{s.label}</Text>
                  </Group>
                ))}
              </Group>
            ) : null
          }
        >
          Weekly volume · last {WEEKS} weeks
        </SubHeading>
        <ResponsiveContainer width="100%" height={170}>
          <BarChart data={weeks} margin={{ top: 8, right: 64, left: 0, bottom: 0 }} barCategoryGap="16%">
            <CartesianGrid stroke={CHART.grid} vertical={false} />
            <XAxis
              dataKey="weekStart"
              tickFormatter={shortDay}
              tick={axisTick}
              stroke={CHART.baseline}
              interval="preserveStartEnd"
              minTickGap={36}
            />
            <YAxis tick={axisTick} stroke={CHART.baseline} width={44} tickFormatter={(v) => fmtInt(v * unitScale)} />
            <Tooltip content={<WeekTooltip />} cursor={{ fill: CHART.grid }} />
            {weekAvg > 0 && (
              <ReferenceLine
                y={weekAvg}
                stroke={CHART.axis}
                strokeDasharray="3 3"
                label={{ value: `avg ${fmt(weekAvg)}`, position: 'right', fill: CHART.axis, fontSize: 10, fontFamily: 'var(--font-mono)' }}
              />
            )}
            {(stacked ? sportsShown : [{ key: 'total', color: sportsShown[0]?.color ?? 'fitness' }]).map((s) => (
              <Bar
                key={s.key}
                dataKey={s.key}
                stackId="v"
                fill={CHART[s.color]}
                // A surface-coloured edge keeps stacked segments apart.
                stroke={stacked ? CHART.surface : undefined}
                strokeWidth={stacked ? 1 : 0}
                isAnimationActive={false}
              />
            ))}
          </BarChart>
        </ResponsiveContainer>
        <Text style={{ ...mono, fontSize: 10, color: 'var(--color-text-muted)', marginTop: 4 }}>
          This week is still in progress · the average leaves it out
        </Text>
      </Box>
    </Box>
  );
}
