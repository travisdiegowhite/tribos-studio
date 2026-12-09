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
import { explainStretch } from '../../../utils/roadInspection';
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

function formatSpeed(maxspeed: string | undefined, imperial: boolean): string {
  if (!maxspeed) return 'Not mapped';
  const kph = parseMaxspeedKph(maxspeed);
  if (kph == null) return maxspeed;
  if (/mph/i.test(maxspeed)) return maxspeed.replace(/\s*mph/i, ' mph');
  return imperial ? `${Math.round((kph / 1.609344) / 5) * 5} mph` : `${Math.round(kph)} km/h`;
}

function Fact({ label, value, testId }: { label: string; value: string; testId?: string }) {
  return (
    <Box style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '4px 0', borderTop: `1px solid ${RB2.border}` }}>
      <Text style={{ fontFamily: RB2_FONT.mono, fontSize: 11, letterSpacing: '0.06em', textTransform: 'uppercase', color: RB2.textTertiary }}>
        {label}
      </Text>
      <Text data-testid={testId} style={{ fontFamily: RB2_FONT.body, fontSize: 13, color: RB2.textPrimary, textAlign: 'right' }}>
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
  const name =
    osm.way?.tags?.name ||
    osm.way?.tags?.ref ||
    stretch.name ||
    roadNameAt(cues, (stretch.start_m + stretch.length_m / 2) / 1000) ||
    (tags.highway ? `Unnamed ${tags.highway.replace(/_/g, ' ')}` : 'Unnamed road');
  const why = explainStretch(stretch, level);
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
        maxHeight: isMobile ? '60dvh' : '70vh',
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
        <Box style={{ marginTop: 10 }}>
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

      <Box style={{ marginTop: 10 }}>
        {!isRun && <Fact label="Speed limit" value={formatSpeed(tags.maxspeed, isImperial)} testId="rb2-road-inspector-speed" />}
        {!isRun && <Fact label="Lanes" value={tags.lanes ? tags.lanes : 'Not mapped'} />}
        {!isRun && <Fact label="Bike space" value={FACILITY_LABELS[stretch.facility]} />}
        {!isRun && <Fact label="Traffic stress" value={LTS_LABELS[stretch.lts]} />}
        <Fact label="Surface" value={surfaceText} testId="rb2-road-inspector-surface" />
        {grade && (
          <Fact
            label="Grade"
            value={`${grade.avg_grade_pct.toFixed(1)}% avg · ${grade.max_grade_pct.toFixed(1)}% max`}
          />
        )}
      </Box>

      <Box style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 10, flexWrap: 'wrap' }}>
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

      <Text style={{ fontFamily: RB2_FONT.mono, fontSize: 10, color: RB2.textTertiary, marginTop: 8 }}>
        {isRun ? 'Road data © OpenStreetMap contributors' : `${why.dataNote} · © OpenStreetMap contributors`}
      </Text>
    </Box>
  );
}

export default RoadInspectorCard;
