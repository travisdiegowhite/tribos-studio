/**
 * Rider type from a power profile: the one classifier.
 *
 * The power duration curve and the benchmarking card used to run two
 * different rule sets on two different sets of bests (the curve's time
 * window vs all time), so one screen could call the same rider a
 * "Sprinter" and an "All-Rounder". Both now read `riderTypeFor`.
 *
 * Method (Hunter/Coggan power profiling): rank each duration's W/kg
 * against the benchmark table, then read the shape of those ranks. A
 * rider is a sprinter when the 5 s rank stands out, a pursuiter when 1 or
 * 5 min does, and threshold-led when FTP does (a climber if they're
 * light and strong for their weight, a time trialist otherwise). A flat
 * profile is an all-rounder. Ranks, not raw watts, so the answer doesn't
 * change with how big the rider is.
 */

export type PowerDuration = 5 | 60 | 300 | 1200 | 3600;
export type PowerProfile = Partial<Record<PowerDuration, number>>;
export type RiderTypeKey = 'sprinter' | 'pursuiter' | 'timeTrial' | 'climber' | 'allRounder';

export const PROFILE_DURATIONS: PowerDuration[] = [5, 60, 300, 1200, 3600];

/** W/kg at each level, for a male rider around 30. */
export const POWER_BENCHMARKS: Record<PowerDuration, Record<string, number>> = {
  5: { untrained: 9.0, recreational: 13.0, trained: 16.0, competitive: 19.0, elite: 22.0, worldClass: 25.0 },
  60: { untrained: 5.0, recreational: 6.5, trained: 7.5, competitive: 9.0, elite: 10.5, worldClass: 12.0 },
  300: { untrained: 3.0, recreational: 3.8, trained: 4.5, competitive: 5.3, elite: 6.0, worldClass: 6.8 },
  1200: { untrained: 2.5, recreational: 3.2, trained: 4.0, competitive: 4.7, elite: 5.5, worldClass: 6.2 },
  3600: { untrained: 2.0, recreational: 2.8, trained: 3.5, competitive: 4.2, elite: 5.0, worldClass: 5.8 },
};

const LEVELS = ['untrained', 'recreational', 'trained', 'competitive', 'elite', 'worldClass'];
const LEVEL_PERCENTILES = [10, 30, 50, 75, 90, 99];

/** Percentile (0–99) of a W/kg at a duration, adjusted for age and gender. */
export function powerPercentile(
  wkg: number | null | undefined,
  duration: number,
  gender: string = 'male',
  age: number = 30,
): number | null {
  const benchmarks = POWER_BENCHMARKS[duration as PowerDuration];
  if (!benchmarks || !wkg) return null;

  // Peak at ~28, -2% per 5 years after 35.
  const ageAdjustment = age > 35 ? 1 - ((age - 35) / 5) * 0.02 : 1.0;
  // Female benchmarks are typically 85–90% of male.
  const genderAdjustment = gender === 'female' ? 1.15 : 1.0;
  const adjusted = (wkg * genderAdjustment) / ageAdjustment;

  for (let i = 0; i < LEVELS.length; i++) {
    const level = benchmarks[LEVELS[i]];
    if (adjusted < level) {
      if (i === 0) return LEVEL_PERCENTILES[0] * (adjusted / level);
      const prev = benchmarks[LEVELS[i - 1]];
      const ratio = (adjusted - prev) / (level - prev);
      return LEVEL_PERCENTILES[i - 1] + ratio * (LEVEL_PERCENTILES[i] - LEVEL_PERCENTILES[i - 1]);
    }
  }
  return 99;
}

/** An activity's measured best power at a duration, from its stored power curve. */
export function measuredPower(activity: any, seconds: number): number | null {
  const pcs = activity?.power_curve_summary;
  if (!pcs || typeof pcs !== 'object') return null;
  const v = Number(pcs[`${seconds}s`] ?? pcs[String(seconds)]);
  return Number.isFinite(v) && v > 0 ? v : null;
}

/**
 * All-time best measured power at each profile duration. A set FTP stands
 * in for 60 min, since few riders have a true hour effort on record.
 */
export function bestPowerProfile(activities: any[] | null | undefined, ftp?: number | null): PowerProfile {
  const profile: PowerProfile = {};
  for (const a of activities || []) {
    for (const d of PROFILE_DURATIONS) {
      const v = measuredPower(a, d);
      if (v && (!profile[d] || v > (profile[d] as number))) profile[d] = Math.round(v);
    }
  }
  if (ftp && ftp > 0) profile[3600] = ftp;
  return profile;
}

/** Ranks closer together than this read as a flat profile. */
export const FLAT_SPREAD = 12;
/** Threshold-led riders at or under this weight, and at least CLIMBER_MIN_WKG, are climbers. */
export const CLIMBER_MAX_KG = 68;
export const CLIMBER_MIN_WKG = 3.5;

/**
 * Classify a profile. Needs weight, a sprint (5 s), a 5 min and a
 * threshold (FTP/60 min, else 95% of 20 min); returns null without them.
 */
export function classifyRiderType(profile: PowerProfile, weight: number | null | undefined): RiderTypeKey | null {
  if (!weight || weight <= 0) return null;
  const threshold = profile[3600] ?? (profile[1200] ? profile[1200] * 0.95 : undefined);
  if (!profile[5] || !profile[300] || !threshold) return null;

  // Shape only: compare the rider against themself at neutral age/gender,
  // so the type can't change with the demographic adjustment.
  const rank = (watts: number | undefined, d: PowerDuration) =>
    watts ? powerPercentile(watts / weight, d) : null;
  const ranks = {
    sprint: rank(profile[5], 5) as number,
    anaerobic: rank(profile[60], 60),
    vo2: rank(profile[300], 300) as number,
    threshold: rank(threshold, 3600) as number,
  };

  const short = Math.max(ranks.anaerobic ?? -Infinity, ranks.vo2);
  const values = [ranks.sprint, short, ranks.threshold];
  if (Math.max(...values) - Math.min(...values) < FLAT_SPREAD) return 'allRounder';

  if (ranks.sprint >= short && ranks.sprint >= ranks.threshold) return 'sprinter';
  if (short >= ranks.threshold) return 'pursuiter';
  return weight <= CLIMBER_MAX_KG && threshold / weight >= CLIMBER_MIN_WKG ? 'climber' : 'timeTrial';
}

export interface RiderTypeInfo {
  key: RiderTypeKey;
  name: string;
  description: string;
  strengths: string[];
  weaknesses: string[];
}

export const RIDER_TYPES: Record<RiderTypeKey, Omit<RiderTypeInfo, 'key'>> = {
  sprinter: {
    name: 'Sprinter',
    description: 'Explosive power specialist - dominates short efforts',
    strengths: ['Bunch sprints', 'Short climbs', 'Accelerations'],
    weaknesses: ['Long climbs', 'Time trials', 'High tempo racing'],
  },
  pursuiter: {
    name: 'Pursuiter',
    description: 'Strong in 1-5 minute efforts - punchy and aggressive',
    strengths: ['Medium climbs', 'Breakaways', 'Pursuit races'],
    weaknesses: ['Pure sprints', 'Multi-hour races'],
  },
  timeTrial: {
    name: 'Time Trialist',
    description: 'Excellent sustained power - specialist against the clock',
    strengths: ['Time trials', 'Long breakaways', 'Flat stages'],
    weaknesses: ['Pure sprints', 'Punchy climbs'],
  },
  climber: {
    name: 'Climber',
    description: 'High power-to-weight - excels on long ascents',
    strengths: ['Mountain stages', 'Long climbs', 'Grand tours'],
    weaknesses: ['Flat sprints', 'Crosswind stages'],
  },
  allRounder: {
    name: 'All-Rounder',
    description: 'Balanced power profile - competitive in most situations',
    strengths: ['Versatility', 'Stage races', 'One-day classics'],
    weaknesses: ['May lack specialization'],
  },
};

/** The rider type both the power curve and benchmarking show. */
export function riderTypeFor(
  activities: any[] | null | undefined,
  ftp: number | null | undefined,
  weight: number | null | undefined,
): RiderTypeInfo | null {
  const key = classifyRiderType(bestPowerProfile(activities, ftp), weight);
  return key ? { key, ...RIDER_TYPES[key] } : null;
}
