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
 * Exact OSM tags (`refineWithOsm`): the routing data buckets speed limits
 * (BRouter reports 35 and 40 mph both as 60 km/h) and can miss a tag. Once
 * the card has looked up the real OSM way, its exact `maxspeed` and `lanes`
 * are laid over the stretch's own tags and run through the same classifier
 * with the same corrections. The verdict (swatch, title, class) stays the
 * route check's so the card and the strip agree; the reasons use the exact
 * values, and a line says so when the exact class differs.

 * Stretches: BRouter reports one row per OSM way, and its rows split again
 * wherever any tag changes, including its environmental estimates
 * (`estimated_noise_class` …). Consecutive BRouter pieces whose rider-facing
 * facts are identical (`stretchFactsKey`) merge into one stretch, so a click
 * highlights the whole run the card describes. Two different real OSM ways
 * (Overpass, positive ids) never merge: a correction attaches to a real way
 * by its id, while BRouter pieces match corrections by the stored line.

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
import { bikeSpaceFor, comfortClassForTags, speedReason, REASONS, type BikeSpaceSource, type ComfortClassResult, type ComfortExtras } from './comfortClass';
import { bikeSpaceGaps, withLikelyBikeSpace } from './bikeSpaceGaps';
import { classifyComfortSegment, type SegmentStatus, type SegmentTone } from './comfortValidator';
import { facilityForTags, ltsForTags, maxspeedForTags, type FacilityKind, type Lts } from './trafficStress';
import { inferSurface, type SurfaceInference } from './surfaceInference';
import { parseMaxspeedKph } from './trafficStress';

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
  /** The corrections the class was computed with, so exact tags get the same. */
  extras?: ComfortExtras | null;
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

/**
 * The card's "Bike space": OSM's own reading, except where the comfort class
 * rests on something OSM doesn't say (riders' shoulder reports, or a lane or
 * shoulder mapped on the same road either side).
 */
function cardFacility(tags: Record<string, string>, extras: ComfortExtras | null): FacilityKind {
  const own = facilityForTags(tags);
  const { facility, source } = bikeSpaceFor(tags, extras ?? undefined);
  if (source !== 'likely' && source !== 'reported') return own;
  if (own === 'protected' || own === 'trail' || own === 'lane') return own;
  return facility === 'separated' ? own : facility;
}

/** Where the card's bike-space reading came from (null for paths and unmatched). */
export function bikeSpaceSource(stretch: InspectedStretch): BikeSpaceSource | null {
  return stretch.comfort?.bikeSpace ?? null;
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

  // Same inference as the route check (classifyRouteSegments), so the card
  // and the strip agree.
  const likely = bikeSpaceGaps(coordinates, matched);
  const extrasMemo = new Map<TaggedWay, ComfortExtras | null>();
  const extrasFor = (way: TaggedWay) => {
    if (!extrasMemo.has(way)) {
      extrasMemo.set(way, withLikelyBikeSpace(options.extrasForWay?.(way), likely.get(way)) ?? null);
    }
    return extrasMemo.get(way)!;
  };
  const classMemo = new Map<TaggedWay, ComfortClassResult | null>();
  const classFor = (way: TaggedWay | null) => {
    if (!way) return null;
    if (!classMemo.has(way)) {
      classMemo.set(way, comfortClassForTags(way.tags, extrasFor(way) ?? undefined));
    }
    return classMemo.get(way)!;
  };

  const stretches: InspectedStretch[] = [];
  const keys: string[] = [];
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
    const next: InspectedStretch = {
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
      facility: way ? cardFacility(way.tags, extrasFor(way)) : 'unknown',
      surface: way ? (options.surfaceForWay?.(way) ?? inferSurface(way.tags)) : NO_SURFACE,
      lanes: parseLanes(way),
      extras: way ? extrasFor(way) : null,
    };
    const key = stretchFactsKey(next);
    if (last && canMerge(last.way, way) && keys[keys.length - 1] === key) {
      last.endIdx = i;
      last.end_m += lengths[i];
      last.length_m += lengths[i];
      continue;
    }
    stretches.push(next);
    keys.push(key);
  }

  return { level, total_m: acc, offsets_m, stretches };
}

/** Only BRouter pieces (synthetic ids) merge; see the header. */
function canMerge(a: TaggedWay | null, b: TaggedWay | null): boolean {
  return !!a && !!b && a.id <= 0 && b.id <= 0;
}

/**
 * Everything the card and the strip say about a stretch. Two neighbouring
 * pieces with the same key read identically, so they are one stretch.
 */
export function stretchFactsKey(s: InspectedStretch): string {
  const c = s.comfort;
  const t = s.way?.tags;
  return JSON.stringify([
    c?.cls ?? null,
    c?.confidence ?? null,
    c?.worstCaseCls ?? null,
    c?.speedMph ?? null,
    c?.reasons ?? null,
    s.status,
    s.tone,
    s.lts,
    s.facility,
    s.surface.category,
    s.surface.evidence,
    s.surface.detail,
    s.lanes,
    maxspeedForTags(t),
    s.name,
    s.extras ?? null,
  ]);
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
// Exact OSM tags
// ---------------------------------------------------------------------------

/** The tags `refineWithOsm` takes from the real OSM way: the ones routing data buckets or drops. */
export const EXACT_TAG_KEYS = ['maxspeed', 'lanes'] as const;

/**
 * BRouter's maxspeed buckets (lookups.dat) as the posted limits each one
 * covers, in mph. A routing-data speed is one of these bucket values, not a
 * posted limit.
 */
export const BROUTER_SPEED_BUCKETS_MPH: Readonly<Record<string, string>> = {
  '10': '5',
  '20': '10–15',
  '30': '20',
  '40': '25',
  '50': '30',
  '60': '35–40',
  '70': '45',
  '80': '50',
  '90': '55',
  '100': '60–65',
  '110': '70',
  '120': '75',
  '130': '80',
};

/** True when `way` came from BRouter (synthetic id), whose speeds are buckets. */
function fromRoutingData(way: TaggedWay | null | undefined): boolean {
  return !!way && way.id <= 0;
}

/**
 * The OSM way the lookup found, when it's the same kind of road as the
 * stretch. A lookup that landed on a sidewalk or a parallel street says
 * nothing about the road the route check classified.
 */
function sameRoad(stretch: InspectedStretch, osmWay: TaggedWay | null | undefined): osmWay is TaggedWay {
  if (!osmWay || !stretch.way || osmWay === stretch.way) return false;
  const a = stretch.way.tags?.highway;
  const b = osmWay.tags?.highway;
  return !!a && a === b;
}

export interface ExactRefinement {
  /** The class with OSM's exact speed limit and lanes. */
  comfort: ComfortClassResult;
  /** Which exact tags differed from the routing data. */
  changed: Array<(typeof EXACT_TAG_KEYS)[number]>;
}

/**
 * The stretch's class with the real OSM way's exact `maxspeed` and `lanes`
 * laid over the tags the route check used, with the same corrections. Null
 * when there's nothing to refine: no lookup yet, a different road, or the
 * exact tags say what the routing data said. Pure.
 */
/**
 * The looked-up way's limit. A lookup has no direction of travel, so a way
 * with only per-direction limits gives one only when the routing data had
 * none; otherwise the routing data's travelled-direction value stands.
 */
function exactTag(
  key: (typeof EXACT_TAG_KEYS)[number],
  osmTags: Record<string, string>,
  own: Record<string, string>,
): string | null {
  if (key !== 'maxspeed') return osmTags[key] || null;
  if (osmTags.maxspeed) return osmTags.maxspeed;
  return maxspeedForTags(own) ? null : maxspeedForTags(osmTags);
}

export function refineWithOsm(
  stretch: InspectedStretch,
  osmWay: TaggedWay | null | undefined,
): ExactRefinement | null {
  if (!stretch.comfort || !sameRoad(stretch, osmWay)) return null;
  const base = stretch.way!.tags;
  const tags: Record<string, string> = { ...base };
  const changed: ExactRefinement['changed'] = [];
  for (const key of EXACT_TAG_KEYS) {
    const exact = exactTag(key, osmWay.tags, base);
    if (!exact || exact === base[key]) continue;
    // The same limit in a different spelling ("50 mph" vs BRouter's 80) is
    // only a change when it parses to a different speed.
    if (key === 'maxspeed' && base.maxspeed && parseMaxspeedKph(exact) != null) {
      const a = parseMaxspeedKph(exact);
      const b = parseMaxspeedKph(base.maxspeed);
      if (a != null && b != null && Math.abs(a - b) < 0.5) continue;
    }
    tags[key] = exact;
    changed.push(key);
  }
  if (changed.length === 0) return null;
  const comfort = comfortClassForTags(tags, stretch.extras ?? undefined);
  return comfort ? { comfort, changed } : null;
}

export interface StretchFacts {
  /** What the speed-limit cell shows; null when no source has one. */
  maxspeed: string | null;
  /** True when it's a routing-data bucket, not a posted limit. */
  maxspeedApprox: boolean;
  lanes: string | null;
}

/**
 * Speed limit and lanes for the card: the real OSM way's exact tags when the
 * lookup found the same road, else the tags the route check used (a
 * routing-data speed marked approximate). Pure.
 */
export function stretchFacts(stretch: InspectedStretch, osmWay: TaggedWay | null | undefined): StretchFacts {
  const own = stretch.way?.tags ?? {};
  const exact = sameRoad(stretch, osmWay) || (osmWay && !stretch.way) ? osmWay!.tags : null;
  const exactSpeed = exact ? exactTag('maxspeed', exact, own) : null;
  const ownSpeed = maxspeedForTags(own);
  return {
    maxspeed: exactSpeed ?? ownSpeed,
    maxspeedApprox: !exactSpeed && !!ownSpeed && fromRoutingData(stretch.way) && /^\d+$/.test(ownSpeed),
    lanes: exact?.lanes || own.lanes || null,
  };
}

/** "About 35–40 mph" / "About 60 km/h" for a routing-data bucket; null if it isn't one. */
export function approxSpeedText(bucket: string, imperial: boolean): string | null {
  if (!/^\d+$/.test(bucket)) return null;
  if (!imperial) return `About ${bucket} km/h`;
  const mph = BROUTER_SPEED_BUCKETS_MPH[bucket];
  return mph ? `About ${mph} mph` : null;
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
  dataExact: 'Speed and lanes from OpenStreetMap',
  bikeSpaceUnmappedLine:
    'OpenStreetMap doesn’t say whether this road has a shoulder or bike lane here. The route check counts it as none until it’s mapped or riders report one.',
  bikeSpaceLikelyLine:
    'OpenStreetMap maps bike space on this road on both sides of this stretch but not on it, so the route check counts it as carrying through.',
  exactUnknownLine:
    'The route check didn’t have this speed limit, so the strip shows the stretch as unknown and doesn’t count it toward your comfort limits.',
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

/** "class 3 at the posted 40 mph" style line when the exact tags move the class. */
function exactDiffersLine(exact: ExactRefinement, checkCls: ComfortClass): string {
  const posted = exact.comfort.speedMph != null && exact.changed.includes('maxspeed')
    ? `At the posted ${speedReason(exact.comfort.speedMph)}`
    : 'With the exact lane count';
  const why = exact.changed.includes('maxspeed')
    ? 'reads speed limits in steps'
    : 'had a different lane count';
  return `${posted} this is class ${exact.comfort.cls}. The route check ${why} and counts it as class ${checkCls}.`;
}

/**
 * Plain-language "why" for one stretch at the rider's level. `osmWay` is the
 * real OSM way once the card has looked it up (see `refineWithOsm`).
 */
export function explainStretch(
  stretch: InspectedStretch,
  level: ComfortLevel,
  osmWay: TaggedWay | null = null,
): StretchExplanation {
  return withBikeSpaceLine(explainChecked(stretch, level, osmWay));
}

/** Says when the bike-space reading isn't OSM's own (not mapped, or likely). */
function withBikeSpaceLine(e: StretchExplanation): StretchExplanation {
  const r = e.reasons;
  const line =
    r.includes(REASONS.noBikeSpaceMapped) || r.includes(REASONS.noShoulderMapped)
      ? INSPECTION_COPY.bikeSpaceUnmappedLine
      : r.includes(REASONS.laneLikely) || r.includes(REASONS.shoulderLikely)
        ? INSPECTION_COPY.bikeSpaceLikelyLine
        : null;
  return line ? { ...e, lines: [...e.lines, line] } : e;
}

function explainChecked(
  stretch: InspectedStretch,
  level: ComfortLevel,
  osmWay: TaggedWay | null,
): StretchExplanation {
  const base = explainFromCheck(stretch, level);
  const exact = refineWithOsm(stretch, osmWay);
  const c = stretch.comfort;
  if (!exact || !c || c.cls === 'X') return base;
  const e = exact.comfort;
  const reasons = e.reasons.filter((r) => r !== REASONS.speedNotMapped);

  if (stretch.status === 'unknown') {
    if (e.confidence === 'unknown') {
      // OSM has no limit either; only the lanes improved.
      return { ...base, reasons };
    }
    const levelsAbove = Math.max(0, numeric(e.cls) - level);
    return {
      title: levelsAbove > 0 || numeric(e.cls) < level
        ? levelsAboveText(levelsAbove)
        : INSPECTION_COPY.atLevelTitle,
      classLine: `Comfort class ${e.cls} · ${CLASS_DESCRIPTIONS[e.cls]}`,
      reasons,
      lines: [INSPECTION_COPY.exactUnknownLine],
      dataNote: INSPECTION_COPY.dataExact,
      levelsAbove,
    };
  }

  if (e.cls === c.cls) return { ...base, reasons, dataNote: INSPECTION_COPY.dataExact };
  return {
    ...base,
    reasons,
    lines: [...base.lines, exactDiffersLine(exact, c.cls)],
    dataNote: INSPECTION_COPY.dataExact,
  };
}

/** The explanation from the route check's own data. */
function explainFromCheck(stretch: InspectedStretch, level: ComfortLevel): StretchExplanation {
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
