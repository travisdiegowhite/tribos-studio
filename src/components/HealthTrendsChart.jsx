import { useMemo, useState } from 'react';
import { Text, Group, SegmentedControl, Stack, Tooltip, Box, UnstyledButton } from '@mantine/core';
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip as RechartsTooltip,
  ResponsiveContainer,
  ReferenceArea,
} from 'recharts';
import { SubHeading, kicker, mono, tooltipStyle, useChartColors } from './train/progressUi.jsx';
import { Heart, Heartbeat, Moon, Speedometer } from '@phosphor-icons/react';
import { useIsMobile } from '../hooks/useIsMobile';

// Metric configuration. Each metric gets its own row and its own scale: sleep
// (hours), HRV (ms), resting HR (bpm) and readiness (%) share no unit, and the
// old single chart put sleep on an 80-unit axis where it read as a flat line.
const METRICS = {
  sleep: {
    key: 'sleep_hours',
    label: 'Sleep',
    unit: 'h',
    icon: Moon,
    // A fixed healthy range, not a personal one.
    band: () => [7, 9],
    bandNote: '7–9 h shaded',
    decimals: 1,
  },
  hrv: {
    key: 'hrv',
    label: 'HRV',
    unit: 'ms',
    icon: Heartbeat,
    band: personalBand,
    bandNote: 'your normal range shaded · higher is better',
    decimals: 0,
  },
  rhr: {
    key: 'resting_hr',
    label: 'Resting HR',
    unit: 'bpm',
    icon: Heart,
    band: personalBand,
    bandNote: 'your normal range shaded · lower is better when fit',
    decimals: 0,
  },
  readiness: {
    key: 'readiness',
    label: 'Readiness',
    unit: '%',
    icon: Speedometer,
    band: () => null,
    bandNote: null,
    decimals: 0,
    domain: [0, 100],
  },
};

/** Mean ± 1 SD over the values shown: the athlete's own normal, or null with too few days. */
export function personalBand(values) {
  const v = values.filter((x) => Number.isFinite(x));
  if (v.length < 5) return null;
  const mean = v.reduce((a, b) => a + b, 0) / v.length;
  const sd = Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length);
  return [mean - sd, mean + sd];
}

const dayLabel = (key) =>
  new Date(`${String(key).slice(0, 10)}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

/**
 * Health Trends: sleep, HRV, resting HR and readiness as small multiples on
 * one time axis, each with its latest value, its average and a reference band.
 */
const HealthTrendsChart = ({ data, onOpenCheckIn }) => {
  const isMobile = useIsMobile();
  const [timeRange, setTimeRange] = useState('30');
  const CHART = useChartColors();
  const [syncId] = useState(() => `health-${Math.random().toString(36).slice(2, 8)}`);

  const chartData = useMemo(() => {
    if (!data || data.length === 0) return [];
    const days = parseInt(timeRange, 10);
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - days);
    const cutoffKey = `${cutoff.getFullYear()}-${String(cutoff.getMonth() + 1).padStart(2, '0')}-${String(cutoff.getDate()).padStart(2, '0')}`;
    return data
      .map((d) => ({ ...d, date: String(d.metric_date || d.recorded_date || '').slice(0, 10) }))
      // Date keys, not `new Date('YYYY-MM-DD')` (UTC midnight, a day early west of Greenwich).
      .filter((d) => d.date && d.date >= cutoffKey)
      .map((d) => ({
        date: d.date,
        sleep_hours: d.sleep_hours ?? null,
        hrv: d.hrv_ms ?? d.hrv_score ?? null,
        resting_hr: d.resting_hr ?? d.resting_heart_rate ?? null,
        readiness: d.readiness_score ?? null,
        source: d.source || 'manual',
      }))
      .sort((a, b) => (a.date < b.date ? -1 : 1));
  }, [data, timeRange]);

  const rows = useMemo(
    () =>
      Object.entries(METRICS)
        .map(([id, m]) => {
          const values = chartData.map((d) => d[m.key]).filter((v) => v != null && Number.isFinite(Number(v))).map(Number);
          if (values.length === 0) return null;
          const latest = [...chartData].reverse().find((d) => d[m.key] != null);
          const avg = values.reduce((a, b) => a + b, 0) / values.length;
          const band = m.band(values);
          // Own scale per row: the data and its band, padded, with a tick at each end.
          const lo = Math.min(...values, ...(band ? [band[0]] : []));
          const hi = Math.max(...values, ...(band ? [band[1]] : []));
          const pad = Math.max((hi - lo) * 0.12, m.decimals > 0 ? 0.2 : 1);
          const step = m.decimals > 0 ? 0.5 : 1;
          const domain = m.domain ?? [Math.floor((lo - pad) / step) * step, Math.ceil((hi + pad) / step) * step];
          return { id, m, latest, avg, band, count: values.length, domain };
        })
        .filter(Boolean),
    [chartData],
  );

  const garminDays = chartData.filter((d) => d.source === 'garmin').length;
  const garminPercent = chartData.length ? Math.round((garminDays / chartData.length) * 100) : 0;

  // Empty state
  if (chartData.length === 0 || rows.length === 0) {
    return (
      <Box>
        <SubHeading>Health</SubHeading>
        <Stack gap="xs" align="flex-start">
          <Text size="sm" style={{ color: 'var(--color-text-secondary)' }}>
            No health data recorded yet.
          </Text>
          <Text size="sm" style={{ color: 'var(--color-text-muted)' }}>
            Use the Body Check-in to log your daily health metrics, or connect Garmin for automatic sync.
          </Text>
          {onOpenCheckIn && (
            <UnstyledButton onClick={onOpenCheckIn} style={{ fontWeight: 700, textDecoration: 'underline', fontSize: 14 }}>
              Open body check-in
            </UnstyledButton>
          )}
        </Stack>
      </Box>
    );
  }

  const axisTick = { fontSize: 11, fill: CHART.axis, fontFamily: 'var(--font-mono)' };
  const fmt = (m, v) => (v == null ? '--' : Number(v).toFixed(m.decimals));

  return (
    <Box data-testid="health-trends">
      <SubHeading
        aside={
          <SegmentedControl
            size="xs"
            radius={0}
            styles={{ label: { fontFamily: 'var(--font-mono)' } }}
            value={timeRange}
            onChange={setTimeRange}
            data={[
              { label: '7d', value: '7' },
              { label: '30d', value: '30' },
              { label: '90d', value: '90' },
            ]}
          />
        }
      >
        Health
        {garminPercent > 0 && (
          <Tooltip label={`${garminDays} of ${chartData.length} days from Garmin`}>
            <Text component="span" style={{ ...mono, fontSize: 11, fontWeight: 400, color: 'var(--color-text-muted)', marginLeft: 8, textTransform: 'none' }}>
              {garminPercent}% Garmin
            </Text>
          </Tooltip>
        )}
      </SubHeading>

      <Box style={{ borderTop: '1px solid var(--color-border)' }}>
        {rows.map((row, i) => {
          const { m } = row;
          const Icon = m.icon;
          const last = i === rows.length - 1;
          const RowTooltip = ({ active, payload }) => {
            if (!active || !payload?.length) return null;
            const p = payload[0].payload;
            return (
              <Box style={tooltipStyle} p={6}>
                <Text size="xs" fw={700}>
                  {dayLabel(p.date)}
                  {p.source === 'garmin' && (
                    <Text component="span" style={{ ...mono, fontSize: 10, color: 'var(--color-text-muted)', marginLeft: 6 }}>GARMIN</Text>
                  )}
                </Text>
                <Text size="xs" style={mono}>
                  {m.label} {p[m.key] == null ? '—' : `${fmt(m, p[m.key])} ${m.unit}`}
                </Text>
              </Box>
            );
          };
          return (
            <Box
              key={row.id}
              data-testid={`health-row-${row.id}`}
              style={{
                display: 'grid',
                gridTemplateColumns: isMobile ? '1fr' : '170px 1fr',
                gap: isMobile ? 2 : 16,
                alignItems: 'center',
                padding: '10px 0',
                borderBottom: '1px solid var(--color-border)',
              }}
            >
              <Box>
                <Group gap={6} wrap="nowrap">
                  <Icon size={13} color="var(--color-text-muted)" />
                  <Text style={kicker}>{m.label}</Text>
                </Group>
                <Group gap={8} align="baseline" wrap="nowrap">
                  <Text style={{ ...mono, fontSize: 22, fontWeight: 700, color: 'var(--color-text-primary)' }}>
                    {fmt(m, row.latest?.[m.key])}
                    <Text component="span" style={{ ...mono, fontSize: 11, fontWeight: 400, color: 'var(--color-text-muted)' }}> {m.unit}</Text>
                  </Text>
                  <Text style={{ ...mono, fontSize: 11, color: 'var(--color-text-secondary)' }}>
                    avg {fmt(m, row.avg)}
                  </Text>
                </Group>
                {row.latest && (
                  <Text style={{ ...mono, fontSize: 10, color: 'var(--color-text-muted)' }}>latest {dayLabel(row.latest.date)}</Text>
                )}
              </Box>
              <Box>
                <ResponsiveContainer width="100%" height={last ? 86 : 64}>
                  <LineChart data={chartData} syncId={syncId} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
                    {row.band && (
                      <ReferenceArea y1={row.band[0]} y2={row.band[1]} fill={CHART.bar} fillOpacity={0.14} stroke="none" ifOverflow="hidden" />
                    )}
                    <XAxis
                      dataKey="date"
                      tickFormatter={dayLabel}
                      tick={last ? axisTick : false}
                      tickLine={last}
                      height={last ? 22 : 1}
                      interval="preserveStartEnd"
                      minTickGap={32}
                      stroke={CHART.baseline}
                    />
                    <YAxis
                      tick={axisTick}
                      stroke={CHART.baseline}
                      width={36}
                      domain={row.domain}
                      ticks={row.domain}
                      allowDecimals={m.decimals > 0}
                      tickFormatter={(v) => Number(v).toFixed(m.decimals)}
                    />
                    <RechartsTooltip content={<RowTooltip />} cursor={{ stroke: CHART.axis, strokeDasharray: '2 2' }} />
                    <Line
                      type="monotone"
                      dataKey={m.key}
                      stroke={CHART.fitness}
                      strokeWidth={2}
                      dot={chartData.length <= 31 ? { r: 2, fill: CHART.fitness, strokeWidth: 0 } : false}
                      activeDot={{ r: 4 }}
                      connectNulls
                      isAnimationActive={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </Box>
            </Box>
          );
        })}
      </Box>

      <Text size="xs" style={{ color: 'var(--color-text-muted)' }} mt="xs">
        {rows
          .filter((r) => r.band && r.m.bandNote)
          .map((r) => `${r.m.label}: ${r.m.bandNote}`)
          .join(' · ') || 'Hover a day to read it on every row.'}
      </Text>
    </Box>
  );
};

export default HealthTrendsChart;
