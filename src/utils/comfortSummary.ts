/**
 * The comfort check per level that Discover ranks by (Phase 3 item 6,
 * `routes.comfort_summary`, migration 143).
 *
 * Computed in the owner's browser from the same corridor ways as the comfort
 * strip (roadAttributes.fetchCorridorWays, cached), at every level 1–5, so a
 * rider at any level can be shown how much of a public route fits them.
 * "Passes" uses the same rules as the AI limits gate: the validator's pass,
 * and no more than 20% of the route matched to no mapped road. The server
 * stores what the owner sends (api/utils/routePrivacy.js
 * normalizeComfortSummary); a viewer's builder re-checks the route when it's
 * opened, so the comfort strip always shows the truth.
 */
import type { Coordinate } from '../types/geo';
import type { TaggedWay } from './wayTags';
import { validateComfortRoute, type ValidateOptions } from './comfortValidator';
import { ROUTE_LIMIT_RULES } from './routeLimits';
import type { ComfortLevel } from './comfortLevels';

export interface ComfortSummaryLevel {
  within_pct: number;
  passes: boolean;
}

export interface ComfortSummary {
  v: 1;
  levels: Partial<Record<'1' | '2' | '3' | '4' | '5', ComfortSummaryLevel>>;
  unknown_pct: number;
  computed_at: string;
}

const LEVELS: ComfortLevel[] = [1, 2, 3, 4, 5];

/** Null when there's no road data to check against. */
export function summarizeComfort(
  coordinates: ReadonlyArray<Coordinate>,
  ways: ReadonlyArray<TaggedWay>,
  extrasForWay?: ValidateOptions['extrasForWay'],
  now: Date = new Date(),
): ComfortSummary | null {
  if (!coordinates || coordinates.length < 2 || !ways || ways.length === 0) return null;
  const levels: ComfortSummary['levels'] = {};
  let unknown_pct = 0;
  for (const level of LEVELS) {
    const v = validateComfortRoute(coordinates, ways, { level, extrasForWay });
    if (!v) return null;
    const unmatched_m = v.segments.reduce((sum, s) => (s.confidence === 'unmatched' ? sum + s.length_m : sum), 0);
    const tooMuchUnmatched = v.total_m > 0 && unmatched_m / v.total_m > ROUTE_LIMIT_RULES.maxUnmatchedShare;
    levels[String(level) as '1'] = {
      within_pct: Math.round(v.withinPct * 10) / 10,
      passes: v.passes && !tooMuchUnmatched,
    };
    unknown_pct = Math.round(v.unknownPct * 10) / 10;
  }
  return { v: 1, levels, unknown_pct, computed_at: now.toISOString() };
}

/** A summary's line for the rider's level, e.g. "Comfort 3 · 94% fits". */
export function comfortChipText(comfort: { level: number; within_pct: number; passes: boolean } | null): string {
  if (!comfort) return 'Comfort not checked';
  return `Comfort ${comfort.level} · ${Math.round(comfort.within_pct)}% fits`;
}
