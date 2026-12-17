/**
 * Shared availability resolution for both server (`api/`) and client (`src/`).
 *
 * Combines recurring weekly defaults (`user_day_availability`) with per-date
 * overrides (`user_date_overrides`) so the calendar UI, deterministic
 * rebalancer, AI Coach prompt, `generate_block`, and plan/arc generators all
 * agree on whether a specific date is blocked, freed up, preferred, or
 * time-capped.
 *
 * Pure module — no Supabase, no browser APIs, UTC date arithmetic on
 * YYYY-MM-DD keys so time zones and DST never shift a day-of-week lookup.
 */

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const SHORT_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * Day of week (0 = Sunday .. 6 = Saturday) for a YYYY-MM-DD key, in UTC.
 * Returns null if the string is not a valid ISO date key.
 */
export function dayOfWeekFromDateKey(dateKey) {
  if (typeof dateKey !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return null;
  const ms = Date.parse(`${dateKey}T00:00:00Z`);
  if (Number.isNaN(ms)) return null;
  return new Date(ms).getUTCDay();
}

/** Add whole days to a YYYY-MM-DD key in UTC. */
export function shiftDateKey(dateKey, days) {
  const ms = Date.parse(`${dateKey}T00:00:00Z`);
  if (Number.isNaN(ms)) return dateKey;
  return new Date(ms + days * 86_400_000).toISOString().slice(0, 10);
}

/** Expand an inclusive [startDate, endDate] range of YYYY-MM-DD keys. */
export function expandDateRange(startDate, endDate, maxDays = 60) {
  if (!startDate) return [];
  const end = endDate && endDate >= startDate ? endDate : startDate;
  const out = [];
  let cursor = startDate;
  while (cursor <= end && out.length < maxDays) {
    out.push(cursor);
    cursor = shiftDateKey(cursor, 1);
  }
  return out;
}

/** Resolve status string from either frontend shape or DB row shape. */
function extractStatus(entry) {
  if (!entry) return 'available';
  if (entry.status === 'blocked' || entry.status === 'preferred' || entry.status === 'available') {
    return entry.status;
  }
  if (entry.is_blocked === true) return 'blocked';
  if (entry.is_preferred === true) return 'preferred';
  return 'available';
}

/**
 * Normalize weekly availability from either frontend `DayAvailability[]`
 * or DB `user_day_availability` rows into a Map keyed by dayOfWeek (0..6).
 */
export function normalizeWeeklyAvailability(input) {
  const map = new Map();
  if (!Array.isArray(input)) return map;
  for (const row of input) {
    if (!row) continue;
    const dow = typeof row.dayOfWeek === 'number' ? row.dayOfWeek : row.day_of_week;
    if (typeof dow !== 'number' || dow < 0 || dow > 6) continue;
    map.set(dow, {
      dayOfWeek: dow,
      status: extractStatus(row),
      maxDurationMinutes: row.maxDurationMinutes ?? row.max_duration_minutes ?? null,
      notes: row.notes ?? null,
    });
  }
  return map;
}

/**
 * Normalize date overrides from a Map, plain object, or array of DB / frontend
 * rows into a Map<YYYY-MM-DD, NormalizedOverride>.
 */
export function normalizeDateOverrides(input) {
  const map = new Map();
  if (!input) return map;

  const pushEntry = (dateKey, raw) => {
    if (typeof dateKey !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || !raw) return;
    map.set(dateKey, {
      date: dateKey,
      status: extractStatus(raw),
      isOverride: true,
      maxDurationMinutes: raw.maxDurationMinutes ?? raw.max_duration_minutes ?? null,
      notes: raw.notes ?? null,
    });
  };

  if (input instanceof Map) {
    for (const [k, v] of input.entries()) pushEntry(k, v);
    return map;
  }
  if (Array.isArray(input)) {
    for (const row of input) {
      if (!row) continue;
      const dateKey = row.date ?? row.specific_date;
      pushEntry(dateKey, row);
    }
    return map;
  }
  if (typeof input === 'object') {
    for (const [k, v] of Object.entries(input)) pushEntry(k, v);
  }
  return map;
}

/**
 * Resolve effective availability for a specific YYYY-MM-DD date.
 * Date overrides win over weekly defaults, while also reporting `weeklyStatus`
 * so UI and coach context can tell when an athlete freed up a normally-blocked
 * day or capped a normally-open day.
 */
export function resolveDateAvailability(dateKey, weeklyAvailability, dateOverrides) {
  const weeklyMap = weeklyAvailability instanceof Map
    ? weeklyAvailability
    : normalizeWeeklyAvailability(weeklyAvailability);
  const overrideMap = dateOverrides instanceof Map
    ? dateOverrides
    : normalizeDateOverrides(dateOverrides);

  const dow = dayOfWeekFromDateKey(dateKey);
  const weekly = dow != null ? weeklyMap.get(dow) : null;
  const weeklyStatus = weekly?.status || 'available';

  const override = overrideMap.get(dateKey);
  if (override) {
    return {
      date: dateKey,
      status: override.status,
      isOverride: true,
      weeklyStatus,
      maxDurationMinutes: override.maxDurationMinutes ?? null,
      notes: override.notes ?? null,
    };
  }

  return {
    date: dateKey,
    status: weeklyStatus,
    isOverride: false,
    weeklyStatus,
    maxDurationMinutes: weekly?.maxDurationMinutes ?? null,
    notes: weekly?.notes ?? null,
  };
}

/**
 * Convenience check for whether a specific YYYY-MM-DD date is blocked under
 * combined weekly + override availability.
 */
export function isDateBlocked(dateKey, availability) {
  if (!availability) return false;
  return resolveDateAvailability(
    dateKey,
    availability.weeklyAvailability,
    availability.dateOverrides,
  ).status === 'blocked';
}

/**
 * Build the ATHLETE'S TRAINING SCHEDULE / AVAILABILITY prompt block for the
 * AI Coach, combining recurring weekly defaults with upcoming per-date
 * overrides (blocks, freed-up days, and time caps).
 *
 * Returns null when the athlete has no weekly rules, no upcoming overrides,
 * and no relevant preferences configured.
 */
export function formatAvailabilityForCoach(availability, todayKey = null, horizonDays = 42) {
  if (!availability) return null;

  const weeklyMap = normalizeWeeklyAvailability(availability.weeklyAvailability);
  const overrideMap = normalizeDateOverrides(availability.dateOverrides);
  const prefs = availability.preferences || {};

  const today = todayKey || new Date().toISOString().slice(0, 10);
  const horizonEnd = shiftDateKey(today, horizonDays);

  const upcomingOverrides = Array.from(overrideMap.values())
    .filter((o) => o.date >= today && o.date <= horizonEnd)
    .sort((a, b) => a.date.localeCompare(b.date));

  const hasWeeklyRules = Array.from(weeklyMap.values()).some(
    (d) => d.status !== 'available' || d.maxDurationMinutes != null,
  );
  const hasPrefs = Boolean(
    prefs.maxWorkoutsPerWeek || prefs.preferWeekendLongRides || prefs.preferWeekendLongRuns,
  );

  if (!hasWeeklyRules && upcomingOverrides.length === 0 && !hasPrefs && weeklyMap.size === 0) {
    return null;
  }

  const availLines = [];
  const blockedDays = [];
  const preferredDays = [];
  for (let d = 0; d < 7; d++) {
    const entry = weeklyMap.get(d) || { status: 'available', maxDurationMinutes: null };
    let line = `  ${DAY_NAMES[d]}: ${entry.status.toUpperCase()}`;
    if (entry.maxDurationMinutes) line += ` (max ${entry.maxDurationMinutes} min)`;
    availLines.push(line);
    if (entry.status === 'blocked') blockedDays.push(DAY_NAMES[d]);
    if (entry.status === 'preferred') preferredDays.push(DAY_NAMES[d]);
  }

  const overrideLines = upcomingOverrides.map((o) => {
    const dow = dayOfWeekFromDateKey(o.date);
    const shortDay = dow != null ? SHORT_DAYS[dow] : '';
    const weekly = dow != null ? (weeklyMap.get(dow)?.status || 'available') : 'available';
    let label;
    if (o.status === 'blocked') {
      label = 'BLOCKED';
    } else if (o.maxDurationMinutes && o.status !== 'preferred') {
      label = weekly === 'blocked'
        ? `AVAILABLE (freed up — usually blocked, max ${o.maxDurationMinutes} min)`
        : `MAX ${o.maxDurationMinutes} min`;
    } else if (o.status === 'available' && weekly === 'blocked') {
      label = 'AVAILABLE (freed up — usually blocked)';
    } else if (o.status === 'preferred') {
      label = o.maxDurationMinutes
        ? `PREFERRED (override, max ${o.maxDurationMinutes} min)`
        : 'PREFERRED (override)';
    } else {
      label = 'AVAILABLE (override)';
    }
    const noteSuffix = o.notes ? ` — ${String(o.notes).slice(0, 100)}` : '';
    return `  ${o.date} (${shortDay}): ${label}${noteSuffix}`;
  });

  let block = `=== ATHLETE'S TRAINING SCHEDULE / AVAILABILITY ===
The athlete's usual weekly availability:

${availLines.join('\n')}`;

  if (blockedDays.length > 0) block += `\nUSUAL BLOCKED DAYS: ${blockedDays.join(', ')}`;
  if (preferredDays.length > 0) block += `\nPREFERRED DAYS (prioritize key workouts here): ${preferredDays.join(', ')}`;
  if (prefs.maxWorkoutsPerWeek) block += `\nMax workouts per week: ${prefs.maxWorkoutsPerWeek}`;
  if (prefs.preferWeekendLongRides) block += `\nPrefers long rides on weekends: Yes`;
  if (prefs.preferWeekendLongRuns) block += `\nPrefers long runs on weekends: Yes`;

  if (overrideLines.length > 0) {
    block += `\n\nSPECIFIC DATE OVERRIDES (these override the usual weekly schedule above):
${overrideLines.join('\n')}`;
  }

  block += `\n\nIMPORTANT: When creating training plans, rebalancing weeks, or recommending workouts:
- NEVER schedule workouts on blocked days (check SPECIFIC DATE OVERRIDES first — a date override wins over the usual weekly day)
- A date marked AVAILABLE (freed up) IS open for training even if that weekday is usually blocked
- Respect MAX duration caps on time-limited dates (shorten the session or swap a shorter workout onto that day)
- Pay attention to WHY a date is blocked: "Work / Busy" or "Travel" means preserve key workouts on other days when safe; "Feeling ill" or "Legs need rest" means dial back load rather than cramming missed intensity onto adjacent days
- Place key workouts (intervals, long rides/runs) on preferred days when possible
- generate_block skips blocked dates automatically, so shape weekly_pattern for usual days and adjust specific dates around overrides if needed`;

  return block;
}
