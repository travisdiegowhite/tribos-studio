/**
 * StagePlanPanel — split the route into days (Phase 3 item 5): by number of
 * days (equal effort), km, climbing or hours per day; find places to stay
 * near each day's end; move a day's end; show a day on the map; export it.
 */
import { useEffect, useState } from 'react';
import { Box, Button, Group, Loader, Menu, NumberInput, SegmentedControl, Text, UnstyledButton } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { RB2, RB2_FONT } from './brand';
import { STAGE_COPY, type OvernightPreference, type StageMode, type StageSettings } from '../../../utils/stagePlanner';
import type { PlannedDay, UseStagePlanReturn } from '../../../hooks/route-builder/useStagePlan';

const MI = 1.609344;
const FT = 0.3048;

// Short enough for a phone's width (four segments in ~250px); the number
// field's label says "per day".
function modeOptions(isImperial: boolean): Array<{ value: StageMode; label: string }> {
  return [
    { value: 'days', label: 'Days' },
    { value: 'distance', label: isImperial ? 'Miles' : 'Km' },
    { value: 'climbing', label: 'Climb' },
    { value: 'time', label: 'Hours' },
  ];
}

const label = {
  fontFamily: RB2_FONT.mono,
  fontSize: 10,
  letterSpacing: '0.08em',
  textTransform: 'uppercase' as const,
  color: RB2.textTertiary,
};

function fmtKm(km: number, imperial: boolean): string {
  return imperial ? `${(km / MI).toFixed(0)} mi` : `${km.toFixed(0)} km`;
}
function fmtM(m: number, imperial: boolean): string {
  return imperial ? `${Math.round(m / FT).toLocaleString()} ft` : `${Math.round(m).toLocaleString()} m`;
}
function offRouteText(m: number, imperial: boolean): string {
  return imperial ? `${(m / 1609.344).toFixed(1)} mi` : `${(m / 1000).toFixed(1)} km`;
}
function fmtHours(seconds: number | null): string {
  if (seconds == null) return '';
  const h = Math.floor(seconds / 3600);
  const m = Math.round((seconds % 3600) / 60);
  return ` · ~${h}h ${String(m).padStart(2, '0')}m`;
}

/** The value the input shows/edits, in the rider's units. */
function toDisplay(mode: StageMode, value: number, imperial: boolean): number {
  if (mode === 'distance') return imperial ? Math.round(value / MI) : Math.round(value);
  if (mode === 'climbing') return imperial ? Math.round(value / FT) : Math.round(value);
  return value;
}
function fromDisplay(mode: StageMode, value: number, imperial: boolean): number {
  if (mode === 'distance') return imperial ? value * MI : value;
  if (mode === 'climbing') return imperial ? value * FT : value;
  return value;
}
const DEFAULT_VALUE: Record<StageMode, number> = { days: 2, distance: 100, climbing: 1500, time: 6 };

export interface StagePlanPanelProps {
  plan: UseStagePlanReturn;
  hasRoute: boolean;
  isImperial?: boolean;
  selectedDay: number | null;
  onSelectDay: (index: number | null) => void;
}

function DayCard({
  day,
  plan,
  isImperial,
  selected,
  onSelect,
}: {
  day: PlannedDay;
  plan: UseStagePlanReturn;
  isImperial: boolean;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <Box
      data-testid={`rb2-stage-day-${day.index}`}
      style={{ borderTop: `1px solid ${RB2.border}`, padding: '8px 0', background: selected ? 'var(--color-bg-secondary, #F3F3F6)' : undefined }}
    >
      <Group justify="space-between" gap={6} wrap="nowrap">
        <Text style={{ fontFamily: RB2_FONT.body, fontWeight: 700, fontSize: 13, color: RB2.textPrimary }}>
          Day {day.index + 1}
        </Text>
        <Text style={{ fontFamily: RB2_FONT.mono, fontSize: 11, color: RB2.textSecondary }}>
          {fmtKm(day.distance_km, isImperial)} · ↑ {fmtM(day.gain_m, isImperial)}
          {fmtHours(day.seconds)}
        </Text>
      </Group>
      {!day.isLast && (
        <Text data-testid={`rb2-stage-day-${day.index}-end`} style={{ fontFamily: RB2_FONT.body, fontSize: 12, color: RB2.textSecondary, marginTop: 2 }}>
          {day.place
            ? `Ends near ${day.place.name} (${day.place.category}, ${offRouteText(day.place.offRoute_m, isImperial)} off route)`
            : day.lookupFailed
              ? STAGE_COPY.placesFailed
              : plan.placesStatus === 'ready'
                ? STAGE_COPY.noPlace
                : `Ends at ${fmtKm(day.end_km, isImperial)}`}
        </Text>
      )}
      {day.resupply.length > 0 && (
        <Text style={{ fontFamily: RB2_FONT.mono, fontSize: 10, color: RB2.textTertiary, marginTop: 2 }}>
          Resupply: {day.resupply.map((p) => `${p.name} (${fmtKm(p.km, isImperial)})`).join(' · ')}
        </Text>
      )}
      <Group gap={10} mt={4}>
        <UnstyledButton onClick={onSelect} data-testid={`rb2-stage-day-${day.index}-show`} style={{ fontFamily: RB2_FONT.mono, fontSize: 11, textDecoration: 'underline', color: RB2.textPrimary }}>
          {selected ? 'Hide on map' : 'Show on map'}
        </UnstyledButton>
        {!day.isLast && (
          <Menu withinPortal position="bottom-start">
            <Menu.Target>
              <UnstyledButton data-testid={`rb2-stage-day-${day.index}-move`} style={{ fontFamily: RB2_FONT.mono, fontSize: 11, textDecoration: 'underline', color: RB2.textPrimary }}>
                Move end
              </UnstyledButton>
            </Menu.Target>
            <Menu.Dropdown>
              {day.options.map((p) => (
                <Menu.Item key={p.id} onClick={() => plan.moveEnd(day.index, p.km)}>
                  {p.name} · {fmtKm(p.km, isImperial)}
                </Menu.Item>
              ))}
              <Menu.Item onClick={() => plan.moveEnd(day.index, day.end_km - 5)}>5 km earlier</Menu.Item>
              <Menu.Item onClick={() => plan.moveEnd(day.index, day.end_km + 5)}>5 km later</Menu.Item>
            </Menu.Dropdown>
          </Menu>
        )}
        <Menu withinPortal position="bottom-start">
          <Menu.Target>
            <UnstyledButton data-testid={`rb2-stage-day-${day.index}-export`} style={{ fontFamily: RB2_FONT.mono, fontSize: 11, textDecoration: 'underline', color: RB2.textPrimary }}>
              Export
            </UnstyledButton>
          </Menu.Target>
          <Menu.Dropdown>
            {(['gpx', 'tcx', 'fit'] as const).map((f) => (
              <Menu.Item key={f} data-testid={`rb2-stage-day-${day.index}-export-${f}`} onClick={() => void plan.exportDay(day.index, f)}>
                {f.toUpperCase()}
              </Menu.Item>
            ))}
          </Menu.Dropdown>
        </Menu>
      </Group>
    </Box>
  );
}

export function StagePlanPanel({ plan, hasRoute, isImperial = false, selectedDay, onSelectDay }: StagePlanPanelProps) {
  const [mode, setMode] = useState<StageMode>(plan.settings.mode);
  const [value, setValue] = useState<number>(toDisplay(plan.settings.mode, plan.settings.value, isImperial));
  const [overnight, setOvernight] = useState<OvernightPreference>(plan.settings.overnight);
  const isTouchWidth = useMediaQuery('(max-width: 768px)') ?? false;

  useEffect(() => {
    setMode(plan.settings.mode);
    setValue(toDisplay(plan.settings.mode, plan.settings.value, isImperial));
    setOvernight(plan.settings.overnight);
  }, [plan.settings, isImperial]);

  if (!hasRoute) {
    return (
      <Box data-testid="rb2-stage-panel" p={12}>
        <Text style={{ fontFamily: RB2_FONT.body, fontSize: 13, color: RB2.textSecondary }}>Build or load a route to split it into days.</Text>
      </Box>
    );
  }

  const apply = (next: Partial<StageSettings> & { displayValue?: number }) => {
    const m = next.mode ?? mode;
    const v = next.displayValue ?? (next.mode && next.mode !== mode ? DEFAULT_VALUE[m] : value);
    const o = next.overnight ?? overnight;
    const display = next.mode && next.mode !== mode ? toDisplay(m, DEFAULT_VALUE[m], isImperial) : v;
    if (!(display > 0)) return;
    plan.split({ mode: m, value: fromDisplay(m, display, isImperial), overnight: o });
  };

  const unit =
    mode === 'days' ? 'days' : mode === 'distance' ? (isImperial ? 'mi per day' : 'km per day') : mode === 'climbing' ? (isImperial ? 'ft per day' : 'm per day') : 'hours per day';

  return (
    <Box data-testid="rb2-stage-panel" p={12}>
      <Text style={label}>Split into days</Text>
      <SegmentedControl
        mt={6}
        size="xs"
        fullWidth
        radius={0}
        value={mode}
        onChange={(v) => apply({ mode: v as StageMode })}
        data={modeOptions(isImperial)}
        data-testid="rb2-stage-mode"
      />
      <Group mt={8} gap={8} align="flex-end" wrap="nowrap">
        <NumberInput
          size="xs"
          radius={0}
          label={unit}
          min={mode === 'days' ? 1 : 0.5}
          max={mode === 'days' ? 30 : undefined}
          step={mode === 'days' ? 1 : mode === 'time' ? 0.5 : 10}
          value={value}
          onChange={(v) => setValue(Number(v) || 0)}
          onBlur={() => apply({ displayValue: value })}
          onKeyDown={(e) => {
            if (e.key === 'Enter') apply({ displayValue: value });
          }}
          data-testid="rb2-stage-value"
          // The phone keyboard steps the number; the tiny steppers didn't
          // fit the 44px touch-height inputs.
          hideControls={isTouchWidth}
          style={{ flex: 1 }}
        />
        <Button size="xs" radius={0} color="dark" onClick={() => apply({ displayValue: value })} data-testid="rb2-stage-split">
          Split
        </Button>
      </Group>
      {plan.stale && (
        <Text mt={8} role="status" style={{ fontFamily: RB2_FONT.body, fontSize: 12, color: RB2.textSecondary }}>
          {STAGE_COPY.routeChanged}
        </Text>
      )}
      {plan.active && plan.days.length === 1 && (
        <Text mt={8} style={{ fontFamily: RB2_FONT.body, fontSize: 12, color: RB2.textSecondary }}>
          {STAGE_COPY.oneDay}
        </Text>
      )}
      {plan.active && plan.days.length > 1 && (
        <>
          <Group mt={10} gap={8} align="flex-end">
            <SegmentedControl
              size="xs"
              radius={0}
              value={overnight}
              onChange={(v) => apply({ overnight: v as OvernightPreference, displayValue: value })}
              data={[
                { value: 'either', label: 'Any stay' },
                { value: 'lodging', label: 'Lodging' },
                { value: 'camping', label: 'Camping' },
              ]}
              data-testid="rb2-stage-overnight"
            />
            <Button
              size="xs"
              radius={0}
              variant="outline"
              color="dark"
              onClick={() => void plan.findPlaces()}
              disabled={plan.placesStatus === 'loading'}
              leftSection={plan.placesStatus === 'loading' ? <Loader size={10} /> : undefined}
              data-testid="rb2-stage-find-places"
            >
              {STAGE_COPY.findPlaces}
            </Button>
          </Group>
          <Box mt={8}>
            {plan.days.map((d) => (
              <DayCard
                key={d.index}
                day={d}
                plan={plan}
                isImperial={isImperial}
                selected={selectedDay === d.index}
                onSelect={() => onSelectDay(selectedDay === d.index ? null : d.index)}
              />
            ))}
          </Box>
          <Group justify="space-between" mt={6}>
            <Text style={{ fontFamily: RB2_FONT.mono, fontSize: 10, color: RB2.textTertiary }}>{STAGE_COPY.approxNote}</Text>
            <UnstyledButton onClick={plan.clear} data-testid="rb2-stage-clear" style={{ fontFamily: RB2_FONT.mono, fontSize: 11, textDecoration: 'underline', color: RB2.textSecondary }}>
              Clear split
            </UnstyledButton>
          </Group>
        </>
      )}
    </Box>
  );
}

export default StagePlanPanel;
