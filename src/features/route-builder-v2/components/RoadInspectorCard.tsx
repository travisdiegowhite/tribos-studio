/**
 * RoadInspectorCard — "Why this road" (Phase 3). What we know about the
 * stretch of route the rider clicked: its comfort class and why, speed,
 * lanes, bike space, traffic stress, surface and grade, and where the data
 * comes from. Corrections (a later step) render in `footer`.
 *
 * Floating card on desktop, bottom sheet on mobile. Flat, no shadow.
 */
import { useEffect, useMemo, type ReactNode } from 'react';
import { Box, Loader, Text, UnstyledButton } from '@mantine/core';
import { X } from '@phosphor-icons/react';
import { RB2, RB2_FONT } from './brand';
import { COMFORT_TONE_COLORS } from '../../../utils/mapPalette';
import { explainStretch, stretchFacts, approxSpeedText } from '../../../utils/roadInspection';
import { parseMaxspeedKph, LTS_LABELS } from '../../../utils/trafficStress';
import type { FacilityKind } from '../../../utils/trafficStress';
import type { ComfortLevel } from '../../../utils/comfortLevels';
import type { RoadSelection } from '../../../hooks/route-builder/useRoadInspector';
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
  footer,
}: RoadInspectorCardProps) {
  const { stretch, osm } = selection;
  const isRun = sport === 'running';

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
            {formatLength(stretch.length_m, isImperial)} · from {formatAt(stretch.start_m, isImperial)}
          </Text>
        </Box>
        <UnstyledButton onClick={onClose} aria-label="Close road details" data-testid="rb2-road-inspector-close" style={{ width: 28, height: 28, margin: -6, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <X size={16} color={RB2.textSecondary} />
        </UnstyledButton>
      </Box>

      {!isRun && (
        <Box style={{ marginTop: 8 }}>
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
        {!isRun && <Fact label="Bike space" value={FACILITY_LABELS[stretch.facility]} />}
        {!isRun && <Fact label="Traffic stress" value={LTS_LABELS[stretch.lts]} />}
        <Fact label="Surface" value={surfaceText} testId="rb2-road-inspector-surface" />
        {grade && (
          <Fact label="Grade" value={formatGrade(grade)} testId="rb2-road-inspector-grade" />
        )}
      </Box>

      <Box style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 6, flexWrap: 'wrap' }}>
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
