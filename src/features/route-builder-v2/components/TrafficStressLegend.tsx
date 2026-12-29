/**
 * TrafficStressLegend — Route Builder 2.0 traffic-stress color key.
 *
 * Maps the TrafficStressLayer's LTS bands to their colors, with the km on
 * each band when the layer has reported a summary. Sourced from the single
 * LTS_COLORS / LTS_LABELS tables in trafficStress.ts so the legend and the
 * rendered line never drift. Shown only while the stress layer is active.
 */

import { Box, Text } from '@mantine/core';
import { RB2, RB2_FONT } from './brand';
import { LTS_COLORS, LTS_LABELS, type Lts, type StressSummary } from '../../../utils/trafficStress';
import { COMFORT_TONE_COLORS } from '../../../utils/mapPalette';
import type { ComfortValidation, SegmentTone } from '../../../utils/comfortValidator';
import { convertDistance } from '../../../utils/units.jsx';

export interface TrafficStressLegendProps {
  /** When supplied, renders the Road Comfort (1–5) legend matching the map line. */
  comfortValidation?: ComfortValidation | null;
  summary?: StressSummary | null;
  isImperial?: boolean;
  isMobile?: boolean;
}

const BANDS: Lts[] = [1, 2, 3, 4];

function formatKm(km: number, isImperial: boolean): string {
  const value = isImperial ? (convertDistance.kmToMiles(km) as number) : km;
  const unit = isImperial ? 'mi' : 'km';
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${unit}`;
}

function toneMeters(validation: ComfortValidation): Record<SegmentTone, number> {
  const totals: Record<SegmentTone, number> = {
    within: 0,
    at: 0,
    flagged: 0,
    blocked: 0,
    unknown: 0,
  };
  for (const s of validation.segments) {
    totals[s.tone] = (totals[s.tone] ?? 0) + s.length_m;
  }
  return totals;
}

export function TrafficStressLegend({
  comfortValidation = null,
  summary = null,
  isImperial = false,
  isMobile = false,
}: TrafficStressLegendProps) {
  if (comfortValidation) {
    const mByTone = toneMeters(comfortValidation);
    const aboveM = mByTone.flagged + mByTone.blocked;
    const rows: Array<{ key: string; label: string; color: string; meters: number; dashed?: boolean }> = [
      { key: 'within', label: 'Within comfort', color: COMFORT_TONE_COLORS.within, meters: mByTone.within },
      { key: 'at', label: `At Comfort ${comfortValidation.level}`, color: COMFORT_TONE_COLORS.at, meters: mByTone.at },
      { key: 'flagged', label: 'Above comfort', color: COMFORT_TONE_COLORS.flagged, meters: aboveM },
      ...(mByTone.unknown > 0
        ? [{ key: 'unknown', label: 'Speed unmapped', color: COMFORT_TONE_COLORS.unknown, meters: mByTone.unknown, dashed: true }]
        : []),
    ];

    return (
      <Box
        data-testid="rb2-stress-legend"
        style={{
          backgroundColor: RB2.cardBg,
          border: `1px solid ${RB2.border}`,
          borderRadius: 0,
          padding: '10px 12px',
          boxShadow: RB2.shadowCard,
          width: isMobile ? '100%' : 320,
        }}
      >
        <Text
          style={{
            fontFamily: RB2_FONT.mono,
            fontSize: 10,
            letterSpacing: '0.12em',
            textTransform: 'uppercase',
            color: RB2.textTertiary,
            marginBottom: 6,
          }}
        >
          Road comfort · Comfort {comfortValidation.level}
        </Text>
        <Box style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 12px' }}>
          {rows.map((row) => (
            <Box key={row.key} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Box
                style={{
                  width: 12,
                  height: row.dashed ? 0 : 12,
                  borderTop: row.dashed ? `3px dashed ${row.color}` : undefined,
                  backgroundColor: row.dashed ? undefined : row.color,
                  flexShrink: 0,
                }}
              />
              <Text
                style={{
                  fontFamily: RB2_FONT.mono,
                  fontSize: 10,
                  letterSpacing: '0.04em',
                  color: RB2.textSecondary,
                  whiteSpace: 'nowrap',
                }}
              >
                {row.label} · {formatKm(row.meters / 1000, isImperial)}
              </Text>
            </Box>
          ))}
        </Box>
      </Box>
    );
  }

  return (
    <Box
      data-testid="rb2-stress-legend"
      style={{
        backgroundColor: RB2.cardBg,
        border: `1px solid ${RB2.border}`,
        borderRadius: 0,
        padding: '10px 12px',
        boxShadow: RB2.shadowCard,
        width: isMobile ? '100%' : 320,
      }}
    >
      <Text
        style={{
          fontFamily: RB2_FONT.mono,
          fontSize: 10,
          letterSpacing: '0.12em',
          textTransform: 'uppercase',
          color: RB2.textTertiary,
          marginBottom: 6,
        }}
      >
        Road comfort
      </Text>
      <Box style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 12px' }}>
        {BANDS.map((lts) => (
          <Box key={lts} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Box style={{ width: 12, height: 12, backgroundColor: LTS_COLORS[lts], flexShrink: 0 }} />
            <Text
              style={{
                fontFamily: RB2_FONT.mono,
                fontSize: 10,
                letterSpacing: '0.04em',
                color: RB2.textSecondary,
                whiteSpace: 'nowrap',
              }}
            >
              {LTS_LABELS[lts]}
              {summary ? ` · ${formatKm(summary.kmByLts[lts], isImperial)}` : ''}
            </Text>
          </Box>
        ))}
      </Box>
      {summary && summary.unknownPct > 0 && (
        <Text
          style={{
            fontFamily: RB2_FONT.mono,
            fontSize: 10,
            color: RB2.textTertiary,
            marginTop: 6,
          }}
        >
          {summary.unknownPct}% unmapped
        </Text>
      )}
    </Box>
  );
}

export default TrafficStressLegend;
