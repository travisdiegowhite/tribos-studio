import { Box, Text, Tooltip } from '@mantine/core';
import HandTick from '../ui/HandTick.jsx';
import { isSkippedSession } from '../../../api/utils/sessionSkipped.js';
import { getTodayString, toDateKey, weekRangeKeys } from '../../utils/dateUtils';

const DAY_LETTERS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const mono = { fontFamily: 'var(--font-mono)' };

function addDays(key, n) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/**
 * The week, day by day: what the plan asked (outline, the "planned" role) and
 * what was done (ink fill), Monday to Sunday, with today marked — plus the
 * week's stress against plan, and where the plan expected you to be by today.
 *
 * Same week and same rules as WeekSummaryGrid above it: date keys, rest days
 * and deliberately skipped sessions carry no planned load.
 */
export function buildWeekDays(plannedWorkouts, byDay, todayKey = getTodayString()) {
  const week = weekRangeKeys(todayKey);
  if (!week) return { days: [], planned: 0, done: 0, plannedByToday: 0 };
  const days = DAY_LETTERS.map((label, i) => {
    const key = addDays(week.startKey, i);
    return { key, label, planned: 0, done: Math.round(byDay?.[key] || 0), sessions: 0, completed: 0, isToday: key === todayKey, isPast: key < todayKey };
  });
  const index = new Map(days.map((d) => [d.key, d]));
  for (const w of plannedWorkouts || []) {
    const day = index.get(toDateKey(w.scheduled_date));
    if (!day || w.workout_type === 'rest') continue;
    if (w.completed !== true && isSkippedSession(w)) continue;
    day.planned += Number(w.target_rss ?? w.target_tss) || 0;
    day.sessions += 1;
    if (w.completed === true) day.completed += 1;
  }
  const planned = days.reduce((s, d) => s + d.planned, 0);
  const done = days.reduce((s, d) => s + d.done, 0);
  const plannedByToday = days.filter((d) => d.key <= todayKey).reduce((s, d) => s + d.planned, 0);
  return { days, planned, done, plannedByToday };
}

function WeekDayStrip({ plannedWorkouts, byDay }) {
  const { days, planned, done, plannedByToday } = buildWeekDays(plannedWorkouts, byDay);
  if (days.length === 0) return null;
  const scale = Math.max(1, ...days.map((d) => Math.max(d.planned, d.done)));
  const BAR_H = 48;
  const meterMax = Math.max(planned, done, 1);

  return (
    <Box mt={14} data-testid="week-day-strip">
      <Box style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 6 }}>
        {days.map((d) => {
          const plannedH = Math.round((d.planned / scale) * BAR_H);
          const doneH = Math.round((d.done / scale) * BAR_H);
          const allDone = d.sessions > 0 && d.completed === d.sessions;
          const label = [
            `${d.label}`,
            d.planned ? `planned ${Math.round(d.planned)} RSS` : 'nothing planned',
            d.done ? `done ${d.done} RSS` : d.isPast ? 'nothing logged' : null,
          ].filter(Boolean).join(' · ');
          return (
            <Tooltip key={d.key} label={label} withArrow>
              <Box data-testid={`week-day-${d.key}`} aria-label={label} style={{ minWidth: 0 }}>
                <Box
                  style={{
                    position: 'relative',
                    height: BAR_H,
                    borderBottom: '1px solid var(--color-border)',
                    display: 'flex',
                    alignItems: 'flex-end',
                    justifyContent: 'center',
                  }}
                >
                  {/* Planned: an outline to fill. */}
                  {d.planned > 0 && (
                    <Box
                      style={{
                        position: 'absolute',
                        bottom: 0,
                        left: '50%',
                        width: 'min(30px, 60%)',
                        transform: 'translateX(-50%)',
                        height: Math.max(plannedH, 2),
                        border: '1.5px solid var(--color-easy)',
                        borderBottom: 'none',
                      }}
                    />
                  )}
                  {/* Done: ink, drawn over the outline. */}
                  {d.done > 0 && (
                    <Box
                      style={{
                        position: 'absolute',
                        bottom: 0,
                        left: '50%',
                        width: 'min(16px, 34%)',
                        transform: 'translateX(-50%)',
                        height: Math.max(doneH, 2),
                        backgroundColor: 'var(--color-ink)',
                      }}
                    />
                  )}
                </Box>
                <Box style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 3, marginTop: 4, minHeight: 16 }}>
                  <Text
                    style={{
                      ...mono,
                      fontSize: 11,
                      fontWeight: d.isToday ? 700 : 400,
                      color: d.isToday ? 'var(--color-text-primary)' : 'var(--color-text-muted)',
                      textDecoration: d.isToday ? 'underline' : 'none',
                      textUnderlineOffset: 3,
                    }}
                  >
                    {d.label}
                  </Text>
                  {allDone && <HandTick size={11} />}
                </Box>
                <Text style={{ ...mono, fontSize: 10, color: 'var(--color-text-secondary)', textAlign: 'center' }}>
                  {d.planned > 0 ? `${d.done}/${Math.round(d.planned)}` : d.done > 0 ? String(d.done) : '·'}
                </Text>
              </Box>
            </Tooltip>
          );
        })}
      </Box>

      {planned > 0 && (
        <Box mt={12} data-testid="week-stress-meter">
          <Box style={{ position: 'relative', height: 8, backgroundColor: 'var(--color-bg-secondary)' }}>
            <Box style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${Math.min(100, (done / meterMax) * 100)}%`, backgroundColor: 'var(--color-ink)' }} />
            {plannedByToday > 0 && plannedByToday < planned && (
              <Box
                aria-hidden
                style={{ position: 'absolute', top: -3, bottom: -3, width: 2, left: `calc(${(plannedByToday / meterMax) * 100}% - 1px)`, backgroundColor: 'var(--color-easy)' }}
              />
            )}
          </Box>
          <Text style={{ ...mono, fontSize: 11, color: 'var(--color-text-secondary)', marginTop: 4 }}>
            {Math.round(done)} of {Math.round(planned)} RSS this week
            {plannedByToday > 0 && plannedByToday < planned ? ` · ${Math.round(plannedByToday)} planned through today (the tick)` : ''}
          </Text>
        </Box>
      )}
    </Box>
  );
}

export default WeekDayStrip;
