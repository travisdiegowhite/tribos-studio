import { useMemo, useState } from 'react';
import { Box, Text, Group, SegmentedControl } from '@mantine/core';
import {
  Bar,
  ComposedChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ReferenceArea,
  ReferenceLine,
} from 'recharts';
import { translateTSB } from '../lib/fitness/translate';
import { kicker, mono, useChartColors } from './train/progressUi.jsx';

/**
 * Projection days shown per range: the plan's future should never take more
 * of the chart than the history it continues (a 42-day projection on the 30D
 * view used to fill 60% of the plot).
 */
export const PROJECTION_DAYS = { 7: 7, 30: 14, 90: 35 };

/**
 * Form bands, from translateTSB's thresholds (src/lib/fitness/translate.ts) so
 * the chart and every sentence about form agree. `fill` names a CHART colour.
 */
export const FORM_BANDS = [
  { from: 20, to: Infinity, label: 'Too fresh', fill: 'future' },
  { from: 10, to: 20, label: 'Fresh', fill: 'highlight' },
  { from: -30, to: -5, label: 'Optimal', fill: 'bar' },
  { from: -Infinity, to: -30, label: 'Overloaded', fill: 'signal' },
];

const shortDate = (date) =>
  new Date(`${String(date).slice(0, 10)}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

/**
 * Rows for the panels: the history (server-preferred ctl/atl/tsb when the
 * caller gives them, else the client EWA), per-sport fitness, and the
 * projection joined to the last real day so the dashed lines continue the
 * solid ones.
 */
export function buildLoadChartRows({ data, range, fixedRange = false, forecast = null, sportSeries = null }) {
  if (!data || data.length === 0) return [];

  //   CTL_today = CTL_yesterday + (TSS_today - CTL_yesterday) / 42
  //   ATL_today = ATL_yesterday + (TSS_today - ATL_yesterday) / 7
  let ctl = 0;
  let atl = 0;
  const allDays = data.map((d) => {
    const prevCtl = ctl;
    const prevAtl = atl;
    if (d.ctl != null && d.atl != null) {
      ctl = d.ctl;
      atl = d.atl;
    } else {
      ctl = ctl + ((d.tss || 0) - ctl) / 42;
      atl = atl + ((d.tss || 0) - atl) / 7;
    }
    // TSB uses yesterday's CTL/ATL (freshness going into today)
    const tsb = d.tsb != null ? Math.round(d.tsb) : Math.round(prevCtl - prevAtl);
    return { ...d, date: String(d.date).slice(0, 10), tss: d.tss != null ? Math.round(d.tss) : null, ctl: Math.round(ctl), atl: Math.round(atl), tsb };
  });

  const days = parseInt(range, 10) || 30;
  const shown = fixedRange ? allDays : allDays.slice(-days);

  const bySport = new Map((sportSeries || []).map((r) => [String(r.date).slice(0, 10), r]));
  let rows = shown.map((d) => {
    const sp = bySport.get(d.date);
    return sp
      ? {
          ...d,
          rideCtl: sp.tfi_cycling != null ? Math.round(Number(sp.tfi_cycling)) : undefined,
          runCtl: sp.tfi_running != null ? Math.round(Number(sp.tfi_running)) : undefined,
        }
      : d;
  });

  if (!fixedRange && forecast && forecast.length > 0 && rows.length > 0) {
    const horizon = PROJECTION_DAYS[days] ?? 21;
    const last = rows[rows.length - 1];
    rows = [
      ...rows.slice(0, -1),
      { ...last, ctlF: last.ctl, atlF: last.atl, tsbF: last.tsb },
      ...forecast.slice(0, horizon).map((f) => ({
        date: String(f.date).slice(0, 10),
        ctlF: Math.round(f.ctl),
        atlF: Math.round(f.atl),
        tsbF: Math.round(f.tsb),
        plannedTss: f.load > 0 ? Math.round(f.load) : 0,
        projected: true,
      })),
    ];
  }
  return rows;
}

/** The readout's numbers for one row (a projected row reads its projection). */
export function readoutFor(row) {
  if (!row) return null;
  const p = Boolean(row.projected);
  return {
    date: row.date,
    projected: p,
    ctl: p ? row.ctlF : row.ctl,
    atl: p ? row.atlF : row.atl,
    tsb: p ? row.tsbF : row.tsb,
    stress: p ? row.plannedTss : row.tss,
  };
}

/** Nothing in the hover box: the readout above the chart carries the numbers. */
const NoTooltip = () => null;

/**
 * Training Load Chart — the performance-management chart in three synced
 * panels on one time axis: daily stress (bars, one per day), fitness and
 * fatigue (same unit, same axis), and form with its bands. The readout above
 * follows the cursor and rests on today.
 *
 * Optional, for the coach chat:
 *   fixedRange — plot every row given (the caller chose the dates) and hide
 *                the 7D/30D/90D toggle.
 *   onDayClick — called with the clicked row's `date` (YYYY-MM-DD).
 */
const TrainingLoadChart = ({
  data,
  fixedRange = false,
  onDayClick = /** @type {((date: string) => void) | null} */ (null),
  // Projection from the planned calendar: [{ date, ctl, atl, tsb, load }]
  // (src/lib/training/session/forecast.ts). Drawn dashed after today.
  forecast = null,
  // [{ date, label }] — races to mark on the time axis.
  markers = null,
  // [{ date, tfi_cycling, tfi_running }] — per-sport fitness (migration 133).
  sportSeries = null,
}) => {
  const [timeRange, setTimeRange] = useState('30');
  const [hoverIndex, setHoverIndex] = useState(null);
  const CHART = useChartColors();
  // One sync group per chart instance so two charts on a page don't drive each other.
  const [syncId] = useState(() => `load-${Math.random().toString(36).slice(2, 8)}`);

  const chartData = useMemo(
    () => buildLoadChartRows({ data, range: timeRange, fixedRange, forecast, sportSeries }),
    [data, timeRange, fixedRange, forecast, sportSeries],
  );

  const hasForecast = chartData.some((d) => d.projected);
  const hasSportLines = chartData.some((d) => d.rideCtl > 0) && chartData.some((d) => d.runCtl > 0);
  const lastRealIndex = (() => {
    for (let i = chartData.length - 1; i >= 0; i--) if (!chartData[i].projected) return i;
    return chartData.length - 1;
  })();
  const todayKey = chartData[lastRealIndex]?.date;
  const markerRows = (markers || [])
    .map((m) => ({ ...m, date: String(m.date).slice(0, 10) }))
    .filter((m) => chartData.some((d) => d.date === m.date));

  if (!chartData || chartData.length === 0) {
    return (
      <Box style={{ borderTop: '1px solid var(--color-border)', padding: '16px 0' }}>
        <Text style={{ color: 'var(--color-text-muted)' }}>
          No training data available. Import your rides and runs to see your training load.
        </Text>
      </Box>
    );
  }

  const shownIndex = hoverIndex != null && chartData[hoverIndex] ? hoverIndex : lastRealIndex;
  const readout = readoutFor(chartData[shownIndex]);
  const isResting = shownIndex === lastRealIndex && hoverIndex == null;
  const readoutDate = fixedRange && isResting ? shortDate(readout.date)
    : isResting ? 'Today'
    : `${shortDate(readout.date)}${readout.projected ? ' · projected' : ''}`;
  const formWord = readout.tsb != null ? translateTSB(readout.tsb).label : null;

  // Shared panel plumbing.
  const axisTick = { fontSize: 11, fill: CHART.axis, fontFamily: 'var(--font-mono)' };
  const margin = { top: 4, right: 12, left: 0, bottom: 0 };
  const onMove = (state) => {
    if (state && state.isTooltipActive && Number.isInteger(state.activeTooltipIndex)) {
      setHoverIndex(state.activeTooltipIndex);
    }
  };
  const panelEvents = {
    syncId,
    onMouseMove: onMove,
    onMouseLeave: () => setHoverIndex(null),
    onClick: onDayClick
      ? (e) => {
          const date = e?.activePayload?.[0]?.payload?.date;
          if (date) onDayClick(String(date).slice(0, 10));
        }
      : undefined,
    style: onDayClick ? { cursor: 'pointer' } : undefined,
  };
  const xAxis = (showTicks) => (
    <XAxis
      dataKey="date"
      tickFormatter={shortDate}
      tick={showTicks ? axisTick : false}
      tickLine={showTicks}
      height={showTicks ? 22 : 1}
      interval="preserveStartEnd"
      minTickGap={28}
      stroke={CHART.baseline}
    />
  );
  const cursor = { stroke: CHART.axis, strokeWidth: 1, strokeDasharray: '2 2' };
  const todayLine = hasForecast && todayKey ? (
    <ReferenceLine x={todayKey} stroke={CHART.axis} strokeWidth={1} />
  ) : null;
  const raceLines = (withLabel) =>
    markerRows.map((m) => (
      <ReferenceLine
        key={`${withLabel ? 'l' : 'a'}-${m.date}`}
        x={m.date}
        stroke={CHART.future}
        strokeDasharray="2 2"
        label={withLabel ? { value: m.label, position: 'insideTopRight', fill: CHART.axis, fontSize: 10, fontFamily: 'var(--font-mono)' } : undefined}
      />
    ));

  // Fitness/fatigue domain: start near the data, not at zero, so a month's
  // change is visible; per-sport lines can sit far below, so they count too.
  const loadValues = chartData
    .flatMap((d) => [d.ctl, d.atl, d.ctlF, d.atlF, d.rideCtl, d.runCtl])
    .filter((v) => Number.isFinite(v));
  const loadDomain = [Math.max(0, Math.floor((Math.min(...loadValues) * 0.85) / 10) * 10), 'auto'];

  // Form panel domain: always show the Optimal band, grow to fit the data.
  const formValues = chartData.flatMap((d) => [d.tsb, d.tsbF]).filter((v) => Number.isFinite(v));
  const formMin = Math.min(-35, Math.floor((Math.min(...formValues) - 5) / 5) * 5);
  const formMax = Math.max(25, Math.ceil((Math.max(...formValues) + 5) / 5) * 5);

  const READOUT = [
    { key: 'ctl', label: 'Fitness', value: readout.ctl, swatch: { borderTop: `2px solid ${CHART.fitness}` }, note: 'built over ~6 weeks' },
    { key: 'atl', label: 'Fatigue', value: readout.atl, swatch: { borderTop: `2px solid ${CHART.fatigue}` }, note: 'last 7–10 days' },
    {
      key: 'tsb',
      label: 'Form',
      value: readout.tsb == null ? null : `${readout.tsb > 0 ? '+' : ''}${readout.tsb}`,
      swatch: { borderTop: `2px dashed ${CHART.form}` },
      note: formWord,
    },
    {
      key: 'stress',
      label: readout.projected ? 'Planned stress' : 'Day stress',
      value: readout.stress ?? 0,
      swatch: { height: 8, width: 8, background: readout.projected ? CHART.future : CHART.bar },
      note: 'RSS',
    },
  ];

  return (
    <Box>
      <Group justify="space-between" align="flex-start" mb="sm" wrap="wrap" gap="xs">
        <Box>
          <Text style={{ ...kicker, marginBottom: 4 }} data-testid="load-readout-date">
            {readoutDate}
          </Text>
          <Group gap="lg" wrap="wrap" data-testid="load-readout">
            {READOUT.map((r) => (
              <Box key={r.key} style={{ minWidth: 86 }}>
                <Group gap={6} wrap="nowrap" align="center">
                  <Box style={{ width: r.swatch.width ?? 16, ...r.swatch }} />
                  <Text style={{ ...kicker, fontSize: 10 }}>{r.label}</Text>
                </Group>
                <Text style={{ ...mono, fontSize: 24, fontWeight: 700, lineHeight: 1.15, color: 'var(--color-text-primary)' }}>
                  {r.value ?? '--'}
                </Text>
                {r.note && (
                  <Text style={{ ...mono, fontSize: 10, color: 'var(--color-text-muted)' }}>{r.note}</Text>
                )}
              </Box>
            ))}
          </Group>
        </Box>
        {!fixedRange && (
          <SegmentedControl
            size="xs"
            radius={0}
            value={timeRange}
            onChange={setTimeRange}
            data={[
              { label: '7D', value: '7' },
              { label: '30D', value: '30' },
              { label: '90D', value: '90' },
            ]}
            styles={{ label: { fontFamily: 'var(--font-mono)' } }}
          />
        )}
      </Group>

      {/* Daily stress: one bar per day (an area drew hills across rest days). */}
      <ResponsiveContainer width="100%" height={84}>
        <ComposedChart data={chartData} margin={margin} barCategoryGap="18%" {...panelEvents}>
          <CartesianGrid stroke={CHART.grid} vertical={false} />
          {xAxis(false)}
          <YAxis tick={axisTick} stroke={CHART.baseline} width={36} tickCount={3} allowDecimals={false} />
          <Tooltip content={<NoTooltip />} cursor={{ fill: CHART.grid }} />
          <Bar dataKey="tss" fill={CHART.bar} name="Day stress" isAnimationActive={false} />
          {hasForecast && (
            <Bar dataKey="plannedTss" fill={CHART.future} fillOpacity={0.35} name="Planned stress" isAnimationActive={false} />
          )}
          {todayLine}
          {raceLines(false)}
        </ComposedChart>
      </ResponsiveContainer>

      {/* Fitness and fatigue share a unit, so they share an axis. */}
      <ResponsiveContainer width="100%" height={170}>
        <ComposedChart data={chartData} margin={margin} {...panelEvents}>
          <CartesianGrid stroke={CHART.grid} vertical={false} />
          {xAxis(false)}
          <YAxis tick={axisTick} stroke={CHART.baseline} width={36} allowDecimals={false} domain={loadDomain} />
          <Tooltip content={<NoTooltip />} cursor={cursor} />
          <Line type="monotone" dataKey="ctl" stroke={CHART.fitness} strokeWidth={2} dot={false} name="Fitness" isAnimationActive={false} />
          <Line type="monotone" dataKey="atl" stroke={CHART.fatigue} strokeWidth={2} dot={false} name="Fatigue" isAnimationActive={false} />
          {/* Arrays, not fragments: Recharts 2 only sees its direct children. */}
          {hasForecast && [
            <Line key="ctlF" type="monotone" dataKey="ctlF" stroke={CHART.fitness} strokeOpacity={0.55} strokeWidth={2} strokeDasharray="2 3" dot={false} connectNulls isAnimationActive={false} />,
            <Line key="atlF" type="monotone" dataKey="atlF" stroke={CHART.fatigue} strokeOpacity={0.55} strokeWidth={2} strokeDasharray="2 3" dot={false} connectNulls isAnimationActive={false} />,
          ]}
          {hasSportLines && [
            <Line key="rideCtl" type="monotone" dataKey="rideCtl" stroke={CHART.axis} strokeWidth={1} dot={false} name="Ride fitness" isAnimationActive={false} />,
            <Line key="runCtl" type="monotone" dataKey="runCtl" stroke={CHART.axis} strokeWidth={1} strokeDasharray="6 2 1 2" dot={false} name="Run fitness" isAnimationActive={false} />,
          ]}
          {todayLine}
          {raceLines(true)}
        </ComposedChart>
      </ResponsiveContainer>

      {/* Form, with the bands that give the number its meaning. */}
      <ResponsiveContainer width="100%" height={118}>
        <ComposedChart data={chartData} margin={{ ...margin, bottom: 4 }} {...panelEvents}>
          {FORM_BANDS.map((b) => (
            <ReferenceArea
              key={b.label}
              y1={Math.max(b.from, formMin)}
              y2={Math.min(b.to, formMax)}
              fill={CHART[b.fill]}
              fillOpacity={b.fill === 'future' ? 0.1 : 0.16}
              stroke="none"
              ifOverflow="hidden"
              label={{ value: b.label, position: 'insideRight', fill: CHART.axis, fontSize: 9, fontFamily: 'var(--font-mono)' }}
            />
          ))}
          {xAxis(true)}
          <YAxis tick={axisTick} stroke={CHART.baseline} width={36} domain={[formMin, formMax]} ticks={[-30, 0, 20].filter((t) => t >= formMin && t <= formMax)} />
          <Tooltip content={<NoTooltip />} cursor={cursor} />
          <ReferenceLine y={0} stroke={CHART.baseline} />
          <Line type="monotone" dataKey="tsb" stroke={CHART.form} strokeWidth={2} strokeDasharray="5 4" dot={false} name="Form" isAnimationActive={false} />
          {hasForecast && (
            <Line type="monotone" dataKey="tsbF" stroke={CHART.form} strokeOpacity={0.55} strokeWidth={2} strokeDasharray="2 3" dot={false} connectNulls isAnimationActive={false} />
          )}
          {todayLine}
          {raceLines(false)}
        </ComposedChart>
      </ResponsiveContainer>

      {(hasSportLines || hasForecast) && (
        <Group gap="lg" mt={8} wrap="wrap">
          {hasSportLines && (
            <>
              <Group gap={6} wrap="nowrap">
                <Box style={{ width: 18, borderTop: `1px solid ${CHART.axis}` }} />
                <Text style={{ ...mono, fontSize: 10, color: 'var(--color-text-secondary)' }}>Ride fitness</Text>
              </Group>
              <Group gap={6} wrap="nowrap">
                <Box style={{ width: 18, borderTop: `1px dashed ${CHART.axis}` }} />
                <Text style={{ ...mono, fontSize: 10, color: 'var(--color-text-secondary)' }}>Run fitness</Text>
              </Group>
            </>
          )}
          {hasForecast && (
            <Group gap={6} wrap="nowrap" data-testid="forecast-legend">
              <Box style={{ width: 18, borderTop: `2px dotted ${CHART.future}` }} />
              <Text style={{ ...mono, fontSize: 10, color: 'var(--color-text-secondary)' }}>
                Projected — if you train as planned (right of the today line)
              </Text>
            </Group>
          )}
        </Group>
      )}

      <Text style={{ ...mono, fontSize: 10, color: 'var(--color-text-muted)', marginTop: 6 }}>
        RSS = daily training stress · rides score from power, runs from pace or heart rate · hover a day to read it
      </Text>
    </Box>
  );
};

export default TrainingLoadChart;
