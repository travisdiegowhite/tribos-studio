/**
 * roadInspection — "Why this road" (docs/ROUTE-BUILDER-COMPETITIVE-PLAN.md
 * §4 item 2, Phase 3). Splits a route into stretches, one per matched way,
 * and says what we know about each: comfort class, speed, lanes, bike
 * space, traffic stress, surface, and why it is or isn't within the rider's
 * level.
 *
 * It adds no classification of its own: every value comes from the same
 * functions the comfort check, stress and surface layers use
 * (`matchRouteWays`, `comfortClassForTags`, `classifyComfortSegment`,
 * `ltsForTags`, `facilityForTags`, `inferSurface`), so the inspector always
 * agrees with the strip and the map.
 *
 * Copy rule: no absolutes in anything a rider reads (`allInspectionCopy` is
 * grepped by the test).
 *
 * Pure. Browser and Node.
 */

import type { Coordinate } from '../types/geo';
import type { TaggedWay } from './wayTags';
import { haversineMeters } from './distanceUnits';
import { matchRouteWays } from './surfaceOverlay.js';
import { CLASS_DESCRIPTIONS, levelsAboveText, type ComfortClass, type ComfortLevel } from './comfortLevels';
import { comfortClassForTags, REASONS, type ComfortClassResult, type ComfortExtras } from './comfortClass';
import { classifyComfortSegment, type SegmentStatus, type SegmentTone } from './comfortValidator';
import { facilityForTags, ltsForTags, type FacilityKind, type Lts } from './trafficStress';
import { inferSurface, type SurfaceInference } from './surfaceInference';

export interface InspectedStretch {
  /** Position in `RouteInspection.stretches`. */
  index: number;
  /** First and last coordinate segment index. */
  startIdx: number;
  endIdx: number;
  start_m: number;
  end_m: number;
  length_m: number;
  /** The matched way; null where no mapped road matched. */
  way: TaggedWay | null;
  /** OSM `name` (or `ref`) when the way carries one. */
  name: string | null;
  comfort: ComfortClassResult | null;
  status: SegmentStatus;
  tone: SegmentTone;
  lts: Lts;
  facility: FacilityKind;
  surface: SurfaceInference;
  /** Lanes as tagged; null when not mapped. */
  lanes: number | null;
}

export interface RouteInspection {
  level: ComfortLevel;
  total_m: number;
  /** Cumulative distance at the start of each coordinate segment. */
  offsets_m: number[];
  stretches: InspectedStretch[];
}

export interface InspectionOptions {
  /** Per-way overrides (rider corrections, conflated data). */
  extrasForWay?: (way: TaggedWay) => ComfortExtras | null | undefined;
  /** Per-way surface override (rider corrections). */
  surfaceForWay?: (way: TaggedWay) => SurfaceInference | null | undefined;
}

const NO_SURFACE: SurfaceInference = { category: 'unknown', confidence: 0, evidence: 'none', detail: '' };

function wayName(way: TaggedWay | null): string | null {
  const t = way?.tags;
  if (!t) return null;
  return t.name || t.ref || null;
}

function parseLanes(way: TaggedWay | null): number | null {
  const n = Number.parseInt(way?.tags?.lanes ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * Inspect a route. Null when the geometry is unusable or no way data
 * matched at all (the caller shows "no road data", never a pass).
 */
export function buildRouteInspection(
  coordinates: ReadonlyArray<Coordinate>,
  ways: ReadonlyArray<TaggedWay>,
  level: ComfortLevel,
  options: InspectionOptions = {},
): RouteInspection | null {
  if (!Array.isArray(coordinates) || coordinates.length < 2) return null;
  const matched = matchRouteWays(coordinates, ways) as Array<TaggedWay | null> | null;
  if (!matched) return null;

  const offsets_m: number[] = [];
  const lengths: number[] = [];
  let acc = 0;
  for (let i = 1; i < coordinates.length; i++) {
    const a = coordinates[i - 1];
    const b = coordinates[i];
    const len = haversineMeters(a[1], a[0], b[1], b[0]);
    offsets_m.push(acc);
    lengths.push(len);
    acc += len;
  }

  const classMemo = new Map<TaggedWay, ComfortClassResult | null>();
  const classFor = (way: TaggedWay | null) => {
    if (!way) return null;
    if (!classMemo.has(way)) {
      classMemo.set(way, comfortClassForTags(way.tags, options.extrasForWay?.(way) ?? undefined));
    }
    return classMemo.get(way)!;
  };

  const stretches: InspectedStretch[] = [];
  for (let i = 0; i < lengths.length; i++) {
    const way = matched[i] ?? null;
    const last = stretches[stretches.length - 1];
    if (last && last.way === way) {
      last.endIdx = i;
      last.end_m += lengths[i];
      last.length_m += lengths[i];
      continue;
    }
    const comfort = classFor(way);
    const seg = classifyComfortSegment(comfort, level, lengths[i]);
    stretches.push({
      index: stretches.length,
      startIdx: i,
      endIdx: i,
      start_m: offsets_m[i],
      end_m: offsets_m[i] + lengths[i],
      length_m: lengths[i],
      way,
      name: wayName(way),
      comfort,
      status: seg.status,
      tone: seg.tone,
      lts: way ? ltsForTags(way.tags) : 0,
      facility: way ? facilityForTags(way.tags) : 'unknown',
      surface: way ? (options.surfaceForWay?.(way) ?? inferSurface(way.tags)) : NO_SURFACE,
      lanes: parseLanes(way),
    });
  }

  return { level, total_m: acc, offsets_m, stretches };
}

/** The stretch covering `distance_m` from the start (clamped to the route). */
export function stretchAt(inspection: RouteInspection, distance_m: number): InspectedStretch | null {
  const list = inspection.stretches;
  if (list.length === 0) return null;
  const d = Math.min(Math.max(distance_m, 0), inspection.total_m);
  let lo = 0;
  let hi = list.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (list[mid].start_m <= d) lo = mid;
    else hi = mid - 1;
  }
  return list[lo];
}

export interface RoutePosition {
  /** Coordinate segment index. */
  segmentIdx: number;
  /** Distance along the route, metres. */
  distance_m: number;
  /** How far the point is from the line, metres. */
  offRoute_m: number;
  /** The nearest point on the line. */
  coordinate: Coordinate;
}

/**
 * Where on the route a point (a click) falls: the nearest point on the line
 * and its distance from the start. Local flat projection per segment, which
 * is accurate to well under a metre at route scale.
 */
export function positionOnRoute(
  coordinates: ReadonlyArray<Coordinate>,
  point: Coordinate,
): RoutePosition | null {
  if (!Array.isArray(coordinates) || coordinates.length < 2) return null;
  const mPerDegLat = 111_320;
  const mPerDegLng = 111_320 * Math.cos((point[1] * Math.PI) / 180);
  let best: RoutePosition | null = null;
  let along = 0;
  for (let i = 1; i < coordinates.length; i++) {
    const a = coordinates[i - 1];
    const b = coordinates[i];
    const ax = (a[0] - point[0]) * mPerDegLng;
    const ay = (a[1] - point[1]) * mPerDegLat;
    const bx = (b[0] - point[0]) * mPerDegLng;
    const by = (b[1] - point[1]) * mPerDegLat;
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / len2)) : 0;
    const px = ax + t * dx;
    const py = ay + t * dy;
    const off = Math.hypot(px, py);
    const segLen = haversineMeters(a[1], a[0], b[1], b[0]);
    if (!best || off < best.offRoute_m) {
      best = {
        segmentIdx: i - 1,
        distance_m: along + t * segLen,
        offRoute_m: off,
        coordinate: [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])],
      };
    }
    along += segLen;
  }
  return best;
}

/** A road name from the turn cues: the street of the last cue at or before `km`. */
export function roadNameAt(
  cues: ReadonlyArray<{ distance_km: number; streetNames?: string[] }> | null | undefined,
  km: number,
): string | null {
  if (!cues || cues.length === 0) return null;
  let name: string | null = null;
  for (const cue of cues) {
    if (cue.distance_km > km + 1e-6) break;
    const n = cue.streetNames?.find((s) => s && s.trim());
    if (n) name = n.trim();
  }
  return name;
}

// ---------------------------------------------------------------------------
// Copy
// ---------------------------------------------------------------------------

export const INSPECTION_COPY = {
  unmatchedTitle: 'Road not confirmed',
  unmatchedLine: 'No mapped road matched this stretch, so the route check doesn’t count it as within your comfort.',
  closedTitle: 'Closed to bikes',
  closedLine: 'Mapped as closed to bikes. The route check counts it against the route.',
  atLevelTitle: 'At your comfort level',
  speedUnknownTitle: 'Speed limit not mapped',
  flaggedLine: 'Allowed as a short stretch. Avoid main roads, or a different start, may find another way.',
  overLine: 'More than your comfort allows. The route check counts it against the route.',
  dataTagged: 'Speed and road type from OpenStreetMap',
  dataAssumed: 'Speed assumed from the road type in OpenStreetMap',
  dataUnknown: 'Speed limit not mapped in OpenStreetMap',
  dataUnmatched: 'No mapped road matched here',
} as const;

export interface StretchExplanation {
  title: string;
  /** "Comfort class 2 · Quiet connectors and bike lanes". Null when unmatched. */
  classLine: string | null;
  /** What the class rests on: "bike lane · 30 mph". */
  reasons: string[];
  lines: string[];
  dataNote: string;
  levelsAbove: number;
}

function numeric(cls: ComfortClass): number {
  return cls === 'X' ? 6 : cls;
}

/** Plain-language "why" for one stretch at the rider's level. */
export function explainStretch(stretch: InspectedStretch, level: ComfortLevel): StretchExplanation {
  const c = stretch.comfort;
  if (!c) {
    return {
      title: INSPECTION_COPY.unmatchedTitle,
      classLine: null,
      reasons: [],
      lines: [INSPECTION_COPY.unmatchedLine],
      dataNote: INSPECTION_COPY.dataUnmatched,
      levelsAbove: 0,
    };
  }
  const classLine = `Comfort class ${c.cls} · ${CLASS_DESCRIPTIONS[c.cls]}`;
  const dataNote =
    c.confidence === 'tagged'
      ? INSPECTION_COPY.dataTagged
      : c.confidence === 'assumed'
        ? INSPECTION_COPY.dataAssumed
        : INSPECTION_COPY.dataUnknown;

  if (c.cls === 'X') {
    return { title: INSPECTION_COPY.closedTitle, classLine, reasons: c.reasons, lines: [INSPECTION_COPY.closedLine], dataNote, levelsAbove: 0 };
  }

  const levelsAbove = Math.max(0, numeric(c.cls) - level);

  if (stretch.status === 'unknown') {
    const worst = c.worstCaseCls;
    return {
      title: INSPECTION_COPY.speedUnknownTitle,
      classLine,
      // The title already says it.
      reasons: c.reasons.filter((r) => r !== REASONS.speedNotMapped),
      lines: [
        `It could be a quiet lane or a faster road: class ${c.cls} at the usual speed for this road type, up to class ${worst} if it’s fast. The route check flags it rather than counting it as within your comfort.`,
      ],
      dataNote,
      levelsAbove,
    };
  }

  if (stretch.status === 'free') {
    const title = stretch.tone === 'at' ? INSPECTION_COPY.atLevelTitle : levelsAboveText(0);
    const lines =
      c.confidence === 'unknown'
        ? [`Speed limit not mapped, but even a fast version of this road stays within Comfort ${level}.`]
        : [`Class ${c.cls} roads are within Comfort ${level}.`];
    return { title, classLine, reasons: c.reasons, lines, dataNote, levelsAbove: 0 };
  }

  return {
    title: levelsAboveText(levelsAbove),
    classLine,
    reasons: c.reasons,
    lines: [stretch.status === 'flagged' ? INSPECTION_COPY.flaggedLine : INSPECTION_COPY.overLine],
    dataNote,
    levelsAbove,
  };
}

/** Every fixed string the inspector shows (for the no-absolutes copy test). */
export function allInspectionCopy(): string[] {
  return Object.values(INSPECTION_COPY);
}
