/**
 * RoadInspectorCard — "Why this road" (Phase 3). What we know about the
 * stretch of route the rider clicked: its comfort class and why, speed,
 * lanes, bike space, traffic stress, surface and grade, and where the data
 * comes from. Corrections (a later step) render in `footer`.
 *
 * When the route's turn cues name the road, the card is about the whole
 * road from turn to turn: its name and length on top, then its parts (one
 * per change of facts), each with its own class, speed and lanes. The part
 * in focus (the clicked one, or one the rider picks) gets the full details
 * and the corrections.
 *
 * Floating card on desktop, bottom sheet on mobile. Flat, no shadow.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Box, Loader, Text, UnstyledButton } from '@mantine/core';
import { X } from '@phosphor-icons/react';
import { RB2, RB2_FONT } from './brand';
import { COMFORT_TONE_COLORS } from '../../../utils/mapPalette';
import { explainStretch, stretchFacts, approxSpeedText } from '../../../utils/roadInspection';
import { parseMaxspeedKph, LTS_LABELS } from '../../../utils/trafficStress';
import type { FacilityKind } from '../../../utils/trafficStress';
import type { ComfortLevel } from '../../../utils/comfortLevels';
import type { RoadSelection, SelectedRoad } from '../../../hooks/route-builder/useRoadInspector';
import type { ElevationPoint } from '../../../hooks/route-builder';
import { sectionMetrics } from './ElevationPanel';
import { computeGradeSegmentation } from './elevationGrade';
import { roadNameAt } from '../../../utils/roadInspection';

export const FACILITY_LABELS: Record<FacilityKind, string> = {
  protected: 'Protected bike lane or path',
  lane: 'Bike lane',
  shoulder: 'Shoulder',
  shared: 'Shared lane markings',
  trail: 'Path',
  none: 'None mapped',
  unknown: 'Unknown',
};

/**
 * "Bike space", saying where it came from when it isn't OSM's own tag:
 * riders' reports, or bike space mapped on the same road either side.
 */
export function bikeSpaceLabel(stretch: { facility: FacilityKind; comfort: { bikeSpace?: string } | null }): string {
  const src = stretch.comfort?.bikeSpace;
  const base = FACILITY_LABELS[stretch.facility];
  if (stretch.facility === 'none') return src === 'tagged' ? 'None' : src === 'reported' ? 'None (riders)' : base;
  if (src === 'likely') return `${base} (likely)`;
  if (src === 'reported' && stretch.facility === 'shoulder') return `${base} (riders)`;
  return base;
}

const SURFACE_LABELS = {
  paved: 'Paved',
  gravel: 'Gravel',
  unpaved: 'Dirt or unpaved',
  unknown: 'Not mapped',
} as const;

export interface RoadInspectorCardProps {
  selection: RoadSelection;
  level: ComfortLevel;
  sport?: 'cycling' | 'running';
  profile?: ElevationPoint[] | null;
  cues?: ReadonlyArray<{ distance_km: number; streetNames?: string[] }> | null;
  isImperial?: boolean;
  isMobile?: boolean;
  onClose: () => void;
  onZoom?: () => void;
  /** Ask the Route Coach to route around the inspected road stretch. */
  onAskCoachAvoid?: (roadName: string, start_m: number) => void;
  /** Put another part of the road in focus. */
  onFocusPart?: (index: number) => void;
  /** Correction controls (Part 2). */
  footer?: ReactNode;
}

function formatLength(m: number, imperial: boolean): string {
  if (imperial) {
    const mi = m / 1609.344;
    return mi < 0.2 ? `${Math.round(m * 3.28084)} ft` : `${mi.toFixed(1)} mi`;
  }
  return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`;
}

function formatAt(m: number, imperial: boolean): string {
  return imperial ? `${(m / 1609.344).toFixed(1)} mi` : `${(m / 1000).toFixed(1)} km`;
}

/**
 * "1.7% avg · 10.6% max". The max is the steepest climbing grade inside the
 * stretch, so it's left off when the road doesn't climb (a descent read
 * "0.0% max") or when no profile point falls inside a short stretch; the
 * elevation panel follows the same 1% rule.
 */
export function formatGrade(grade: { avg_grade_pct: number; max_grade_pct: number }): string {
  const avg = `${grade.avg_grade_pct.toFixed(1)}% avg`;
  const showMax = grade.max_grade_pct >= 1 && grade.max_grade_pct >= grade.avg_grade_pct;
  return showMax ? `${avg} · ${grade.max_grade_pct.toFixed(1)}% max` : avg;
}

function formatSpeed(maxspeed: string | null | undefined, imperial: boolean, approx = false): string {
  if (!maxspeed) return 'Not mapped';
  // A routing-data bucket covers several posted limits; say so.
  if (approx) return approxSpeedText(maxspeed, imperial) ?? maxspeed;
  const kph = parseMaxspeedKph(maxspeed);
  if (kph == null) return maxspeed;
  if (/mph/i.test(maxspeed)) return maxspeed.replace(/\s*mph/i, ' mph');
  return imperial ? `${Math.round((kph / 1.609344) / 5) * 5} mph` : `${Math.round(kph)} km/h`;
}

/** Rows shown before "Show all": enough for most roads between turns. */
export const PARTS_SHOWN = 6;

/** One row of the road's parts list: neighbouring parts that read the same. */
export interface PartRow {
  /** Indices into `road.parts`. */
  indices: number[];
  length_m: number;
  tone: RoadSelection['stretch']['tone'];
  /** "0.7 mi · class 4 · 45 mph · 2–4 lanes". */
  text: string;
}

/**
 * The road's parts as list rows. Neighbouring parts with the same class and
 * speed limit share a row, with their lanes as a range: a busy road gains
 * and drops a turn lane at every junction, and a row per lane change hid
 * the road in its own list.
 */
export function partRows(road: Pick<SelectedRoad, 'parts' | 'ways'>, imperial: boolean, isRun = false): PartRow[] {
  const rows: Array<PartRow & { key: string; head: string[]; lanes: number[] }> = [];
  road.parts.forEach((part, i) => {
    const head: string[] = [];
    let lanes: number | null = null;
    if (isRun) {
      head.push(SURFACE_LABELS[part.surface.category].toLowerCase());
    } else if (!part.comfort) {
      head.push('no road data');
    } else {
      const f = stretchFacts(part, road.ways[i] ?? null);
      head.push(`class ${part.comfort.cls}`);
      head.push(f.maxspeed ? formatSpeed(f.maxspeed, imperial, f.maxspeedApprox).replace(/^About /, 'about ') : 'speed not mapped');
      const n = Number.parseInt(f.lanes ?? '', 10);
      if (Number.isFinite(n) && n > 0) lanes = n;
    }
    const key = `${part.tone}|${head.join('|')}`;
    const last = rows[rows.length - 1];
    if (last && last.key === key) {
      last.indices.push(i);
      last.length_m += part.length_m;
      if (lanes != null) last.lanes.push(lanes);
      return;
    }
    rows.push({ key, head, indices: [i], length_m: part.length_m, tone: part.tone, text: '', lanes: lanes != null ? [lanes] : [] });
  });
  return rows.map(({ indices, length_m, tone, head, lanes }) => {
    const bits = [formatLength(length_m, imperial), ...head];
    if (lanes.length > 0) {
      const lo = Math.min(...lanes);
      const hi = Math.max(...lanes);
      bits.push(lo === hi ? `${lo} ${lo === 1 ? 'lane' : 'lanes'}` : `${lo}–${hi} lanes`);
    }
    return { indices, length_m, tone, text: bits.join(' · ') };
  });
}

function RoadParts({
  road,
  rows,
  onFocusPart,
}: {
  road: SelectedRoad;
  rows: PartRow[];
  onFocusPart?: (index: number) => void;
}) {
  const [all, setAll] = useState(false);
  const focusRow = rows.findIndex((r) => r.indices.includes(road.focus));
  const shown = all || focusRow >= PARTS_SHOWN ? rows.length : Math.min(PARTS_SHOWN, rows.length);
  return (
    <Box data-testid="rb2-road-inspector-parts" style={{ marginTop: 8 }}>
      <Text style={{ fontFamily: RB2_FONT.mono, fontSize: 11, letterSpacing: '0.06em', textTransform: 'uppercase', color: RB2.textTertiary }}>
        Along this road · {rows.length} parts
      </Text>
      {rows.slice(0, shown).map((row, r) => {
        const focused = r === focusRow;
        // A row of several parts opens on its longest one.
        const target = row.indices.reduce((best, i) => (road.parts[i].length_m > road.parts[best].length_m ? i : best), row.indices[0]);
        return (
          <UnstyledButton
            key={`${road.parts[row.indices[0]].start_m}`}
            data-testid="rb2-road-inspector-part"
            aria-pressed={focused}
            aria-label={`Part ${r + 1}: ${row.text}`}
            onClick={() => {
              if (!focused) onFocusPart?.(target);
            }}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              width: '100%',
              minHeight: 28,
              padding: '2px 6px',
              borderLeft: `3px solid ${focused ? RB2.textPrimary : 'transparent'}`,
              background: focused ? RB2.border : 'transparent',
            }}
          >
            <span aria-hidden style={{ width: 10, height: 10, background: COMFORT_TONE_COLORS[row.tone] ?? COMFORT_TONE_COLORS.unknown, display: 'inline-block', flex: 'none' }} />
            <Text style={{ fontFamily: RB2_FONT.mono, fontSize: 12, fontWeight: focused ? 700 : 400, color: RB2.textPrimary, textAlign: 'left' }}>
              {row.text}
            </Text>
          </UnstyledButton>
        );
      })}
      {shown < rows.length && (
        <UnstyledButton
          onClick={() => setAll(true)}
          data-testid="rb2-road-inspector-parts-more"
          style={{ fontFamily: RB2_FONT.mono, fontSize: 11, textDecoration: 'underline', color: RB2.textPrimary, minHeight: 28, paddingLeft: 9 }}
        >
          Show all {rows.length} parts
        </UnstyledButton>
      )}
    </Box>
  );
}

/** One fact in the two-column grid: label over value. Two columns keep the
 *  whole card, corrections included, inside a laptop-height map. */
function Fact({ label, value, testId }: { label: string; value: string; testId?: string }) {
  return (
    <Box style={{ padding: '4px 0', borderTop: `1px solid ${RB2.border}`, minWidth: 0 }}>
      <Text style={{ fontFamily: RB2_FONT.mono, fontSize: 11, lineHeight: 1.3, letterSpacing: '0.06em', textTransform: 'uppercase', color: RB2.textTertiary }}>
        {label}
      </Text>
      <Text data-testid={testId} style={{ fontFamily: RB2_FONT.body, fontSize: 13, lineHeight: 1.3, color: RB2.textPrimary }}>
        {value}
      </Text>
    </Box>
  );
}

export function RoadInspectorCard({
  selection,
  level,
  sport = 'cycling',
  profile = null,
  cues = null,
  isImperial = false,
  isMobile = false,
  onClose,
  onZoom,
  onAskCoachAvoid,
  onFocusPart,
  footer,
}: RoadInspectorCardProps) {
  const { stretch, osm } = selection;
  const road = selection.road ?? null;
  const multiPart = !!road && road.parts.length > 1;
  const isRun = sport === 'running';
  const rows = useMemo(() => (road ? partRows(road, isImperial, isRun) : []), [road, isImperial, isRun]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Facts prefer the real OSM way (exact speed, name) and fall back to the
  // tags the comfort check used.
  const tags = osm.way?.tags ?? stretch.way?.tags ?? {};
  const facts = stretchFacts(stretch, osm.way);
  const name =
    osm.way?.tags?.name ||
    osm.way?.tags?.ref ||
    road?.name ||
    stretch.name ||
    roadNameAt(cues, (stretch.start_m + stretch.length_m / 2) / 1000) ||
    (tags.highway ? `Unnamed ${tags.highway.replace(/_/g, ' ')}` : 'Unnamed road');
  const why = explainStretch(stretch, level, osm.way);
  const grade = useMemo(() => {
    if (!profile || profile.length < 2) return null;
    const seg = computeGradeSegmentation(profile);
    return sectionMetrics(profile, seg?.gradesPct ?? null, stretch.start_m / 1000, stretch.end_m / 1000);
  }, [profile, stretch.start_m, stretch.end_m]);

  const surfaceText = (() => {
    const s = stretch.surface;
    if (s.category === 'unknown') return SURFACE_LABELS.unknown;
    if (s.evidence === 'rider') return `${SURFACE_LABELS[s.category]} (riders report)`;
    if (s.evidence === 'surface') return SURFACE_LABELS[s.category];
    return `${SURFACE_LABELS[s.category]} (likely, from ${s.detail})`;
  })();

  const toneColor = COMFORT_TONE_COLORS[stretch.tone] ?? COMFORT_TONE_COLORS.unknown;
  const osmId = osm.way && osm.way.id > 0 ? osm.way.id : null;

  return (
    <Box
      data-testid="rb2-road-inspector"
      role="dialog"
      aria-label={`Road details: ${name}`}
      style={{
        backgroundColor: RB2.cardBg,
        border: `1px solid ${RB2.textPrimary}`,
        borderRadius: 0,
        width: isMobile ? '100%' : 340,
        // Desktop: as tall as the column it sits in (the map's height), and
        // it scrolls only past that. A fixed share of the window let the
        // corrections fall below the map.
        maxHeight: isMobile ? '60dvh' : '100%',
        minHeight: 0,
        overflowY: 'auto',
        padding: '12px 14px',
      }}
    >
      <Box style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
        <Box style={{ minWidth: 0 }}>
          <Text data-testid="rb2-road-inspector-name" style={{ fontFamily: RB2_FONT.heading, fontWeight: 800, fontSize: 16, color: RB2.textPrimary }}>
            {name}
          </Text>
          <Text style={{ fontFamily: RB2_FONT.mono, fontSize: 11, color: RB2.textTertiary }}>
            {road
              ? `${formatLength(road.length_m, isImperial)} · from ${formatAt(road.start_m, isImperial)} to ${formatAt(road.end_m, isImperial)}`
              : `${formatLength(stretch.length_m, isImperial)} · from ${formatAt(stretch.start_m, isImperial)}`}
          </Text>
        </Box>
        <UnstyledButton onClick={onClose} aria-label="Close road details" data-testid="rb2-road-inspector-close" style={{ width: 28, height: 28, margin: -6, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <X size={16} color={RB2.textSecondary} />
        </UnstyledButton>
      </Box>

      {rows.length > 1 && <RoadParts road={road!} rows={rows} onFocusPart={onFocusPart} />}

      {multiPart && (
        <Text data-testid="rb2-road-inspector-part-heading" style={{ fontFamily: RB2_FONT.mono, fontSize: 11, letterSpacing: '0.06em', textTransform: 'uppercase', color: RB2.textTertiary, marginTop: 10 }}>
          This part · {formatLength(stretch.length_m, isImperial)} · from {formatAt(stretch.start_m, isImperial)}
        </Text>
      )}

      {!isRun && (
        <Box style={{ marginTop: multiPart ? 4 : 8 }}>
          <Box style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span aria-hidden style={{ width: 12, height: 12, background: toneColor, display: 'inline-block', flex: 'none' }} />
            <Text data-testid="rb2-road-inspector-title" style={{ fontFamily: RB2_FONT.body, fontWeight: 700, fontSize: 14, color: RB2.textPrimary }}>
              {why.title}
            </Text>
          </Box>
          {why.classLine && (
            <Text data-testid="rb2-road-inspector-class" style={{ fontFamily: RB2_FONT.body, fontSize: 13, color: RB2.textSecondary, marginTop: 4 }}>
              {why.classLine}
            </Text>
          )}
          {why.reasons.length > 0 && (
            <Text style={{ fontFamily: RB2_FONT.mono, fontSize: 12, color: RB2.textPrimary, marginTop: 2 }}>
              {why.reasons.join(' · ')}
            </Text>
          )}
          {why.lines.map((l) => (
            <Text key={l} style={{ fontFamily: RB2_FONT.body, fontSize: 12, color: RB2.textSecondary, marginTop: 4 }}>
              {l}
            </Text>
          ))}
        </Box>
      )}

      <Box data-testid="rb2-road-inspector-facts" style={{ marginTop: 8, display: 'grid', gridTemplateColumns: '1fr 1fr', columnGap: 12 }}>
        {!isRun && <Fact label="Speed limit" value={formatSpeed(facts.maxspeed, isImperial, facts.maxspeedApprox)} testId="rb2-road-inspector-speed" />}
        {!isRun && <Fact label="Lanes" value={facts.lanes ?? 'Not mapped'} testId="rb2-road-inspector-lanes" />}
        {!isRun && <Fact label="Bike space" value={bikeSpaceLabel(stretch)} testId="rb2-road-inspector-bike-space" />}
        {!isRun && <Fact label="Traffic stress" value={LTS_LABELS[stretch.lts]} />}
        <Fact label="Surface" value={surfaceText} testId="rb2-road-inspector-surface" />
        {grade && (
          <Fact label="Grade" value={formatGrade(grade)} testId="rb2-road-inspector-grade" />
        )}
      </Box>

      <Box style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 6, flexWrap: 'wrap' }}>
        {!isRun &&
          onAskCoachAvoid &&
          (stretch.tone === 'flagged' || stretch.tone === 'blocked') && (
            <UnstyledButton
              data-testid="rb2-road-inspector-route-around"
              onClick={() => onAskCoachAvoid(name, stretch.start_m)}
              style={{
                fontFamily: RB2_FONT.mono,
                fontSize: 11,
                fontWeight: 700,
                letterSpacing: '0.04em',
                textTransform: 'uppercase',
                backgroundColor: 'var(--color-accent, #2B2BFF)',
                color: '#FFFFFF',
                border: `1px solid ${RB2.textPrimary}`,
                padding: '4px 8px',
                minHeight: 28,
                display: 'inline-flex',
                alignItems: 'center',
              }}
            >
              Ask coach to route around
            </UnstyledButton>
          )}
        {onZoom && (
          <UnstyledButton onClick={onZoom} style={{ fontFamily: RB2_FONT.mono, fontSize: 11, textDecoration: 'underline', color: RB2.textPrimary, minHeight: 28, display: 'inline-flex', alignItems: 'center' }}>
            Zoom to
          </UnstyledButton>
        )}
        {osmId != null && (
          <Text
            component="a"
            href={`https://www.openstreetmap.org/way/${osmId}`}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="rb2-road-inspector-osm"
            style={{ fontFamily: RB2_FONT.mono, fontSize: 11, textDecoration: 'underline', color: RB2.textPrimary }}
          >
            Open in OpenStreetMap
          </Text>
        )}
        {osm.status === 'loading' && <Loader size={12} />}
      </Box>

      {footer}

      <Text style={{ fontFamily: RB2_FONT.mono, fontSize: 10, color: RB2.textTertiary, marginTop: 6 }}>
        {isRun ? 'Road data © OpenStreetMap contributors' : `${why.dataNote} · © OpenStreetMap contributors`}
      </Text>
    </Box>
  );
}

export default RoadInspectorCard;
