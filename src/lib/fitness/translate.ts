/**
 * Static Translation Layer
 *
 * Pure functions mapping metric values to plain-language status labels and colors.
 * Runs client-side synchronously on every render. No API calls, no side effects.
 */
import type { MetricTranslation } from './types';

/** CTL (Fitness) — long-term training load */
export function translateCTL(ctl: number): MetricTranslation {
  if (ctl >= 86) return { label: 'High performance', color: 'gold' };
  if (ctl >= 66) return { label: 'Strong & consistent', color: 'teal' };
  if (ctl >= 46) return { label: 'Solid fitness', color: 'teal' };
  if (ctl >= 26) return { label: 'Building your base', color: 'orange' };
  return { label: 'Just getting started', color: 'muted' };
}

/** ATL (Fatigue) — short-term training load, relative to CTL */
export function translateATL(atl: number, ctl: number): MetricTranslation {
  const ratio = ctl > 0 ? atl / ctl : 1;
  if (ratio > 1.20) return { label: 'Deep fatigue — watch it', color: 'coral' };
  if (ratio > 1.05) return { label: 'Feeling the work', color: 'orange' };
  if (ratio >= 0.85) return { label: 'Good training load', color: 'teal' };
  return { label: 'Legs are fresh', color: 'teal' };
}

/** TSB (Form) — fitness minus fatigue. Bands are the spec §5 zones (single
 * authority: src/utils/formBands.js) — keep cuts in lockstep. */
export function translateTSB(tsb: number): MetricTranslation {
  if (tsb > 20) return { label: 'Too fresh — fitness fading', color: 'orange' };
  if (tsb >= 10) return { label: 'Fresh — race ready', color: 'gold' };
  if (tsb >= -5) return { label: 'Coasting', color: 'muted' };
  if (tsb >= -30) return { label: 'Optimal training load', color: 'teal' };
  return { label: 'Overloaded — dug in deep', color: 'coral' };
}

/** Trend direction — CTL trajectory over 4 weeks */
export interface TrendTranslation extends MetricTranslation {
  direction: 'building' | 'peaking' | 'maintaining' | 'recovering';
  subtitle: string;
}

export function translateTrend(ctlDeltaPct: number, ctl: number): TrendTranslation {
  const absDelta = Math.abs(ctlDeltaPct);
  const deltaStr = `${absDelta < 1 ? '<1' : Math.round(absDelta)}%`;

  if (ctlDeltaPct > 8) {
    return {
      direction: 'building',
      label: 'Building',
      color: 'teal',
      subtitle: `Fitness up ${deltaStr} over 4 weeks`,
    };
  }
  if (ctlDeltaPct > 2) {
    return {
      direction: 'maintaining',
      label: 'Maintaining',
      color: 'gold',
      subtitle: `Fitness steady — up ${deltaStr}`,
    };
  }
  if (ctlDeltaPct >= -2) {
    return {
      direction: 'maintaining',
      label: 'Maintaining',
      color: 'gold',
      subtitle: 'Fitness holding steady',
    };
  }
  return {
    direction: 'recovering',
    label: 'Recovering',
    color: 'orange',
    subtitle: `Fitness down ${deltaStr} — absorbing load`,
  };
}

/** RSS (Last Activity) — single session training stress, sport-aware */
export function translateTSS(tss: number, sport?: 'cycling' | 'running' | 'other' | null): MetricTranslation {
  if (tss > 200) return { label: 'Epic — rest incoming', color: 'coral' };
  if (tss > 150) return { label: 'Big day', color: 'orange' };
  if (tss > 100) return { label: 'Solid effort', color: 'orange' };
  if (tss > 50) {
    const label = sport === 'cycling' ? 'Productive ride' : sport === 'running' ? 'Productive run' : 'Productive session';
    return { label, color: 'teal' };
  }
  const label = sport === 'cycling' ? 'Easy spin' : sport === 'running' ? 'Easy jog' : 'Easy session';
  return { label, color: 'teal' };
}

/** Map translation color tokens to CSS variable names */
export function colorToVar(color: MetricTranslation['color']): string {
  const map: Record<string, string> = {
    teal: 'var(--color-teal)',
    orange: 'var(--color-orange)',
    gold: 'var(--color-gold)',
    coral: 'var(--color-coral)',
    muted: 'var(--color-text-muted)',
  };
  return map[color] || 'var(--color-text-muted)';
}
