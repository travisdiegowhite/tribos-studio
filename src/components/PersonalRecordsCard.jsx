import { useMemo } from 'react';
import { Box, Group, Stack, Text } from '@mantine/core';
import HandTick from './ui/HandTick.jsx';
import { StatRow, SubHeading, kicker, mono } from './train/progressUi.jsx';

/**
 * Records for one sport: lifetime bests, and the ones set in the last 30 days.
 * Exported for tests.
 */
export function computeRecords(items, { isRun = false, formatDistance, formatElevation, now = new Date() } = {}) {
  if (!items || items.length === 0) return null;
  const Noun = isRun ? 'run' : 'ride';

  // Supports both activities and routes table formats.
  const getDistance = (r) => r.distance_km || (r.distance ? r.distance / 1000 : 0);
  const getElevation = (r) => r.elevation_gain_m || r.total_elevation_gain || 0;
  const getDuration = (r) => r.duration_seconds || r.moving_time || r.elapsed_time || 0;
  const getPower = (r) => r.average_watts || 0;
  const getDate = (r) => r.recorded_at || r.start_date || r.created_at;
  const top = (list, get) => [...list].filter((r) => get(r) > 0).sort((a, b) => get(b) - get(a))[0];

  const longest = top(items, getDistance);
  const mostElevation = top(items, getElevation);
  // Runs have no power record (multisport phase 4).
  const highestPower = isRun ? null : top(items, getPower);
  const longestDuration = top(items, getDuration);

  const since = new Date(now);
  since.setDate(since.getDate() - 30);
  const recent = (r) => r && new Date(getDate(r)) >= since;

  const recentPRs = [];
  if (recent(longest)) recentPRs.push({ type: `Longest ${Noun}`, value: formatDistance(getDistance(longest)) });
  if (recent(mostElevation)) recentPRs.push({ type: 'Most climbing', value: formatElevation(getElevation(mostElevation)) });
  if (recent(highestPower)) recentPRs.push({ type: 'Highest avg power', value: `${Math.round(getPower(highestPower))}W` });

  const lifetime = [
    longest && { label: `Longest ${Noun}`, value: formatDistance(getDistance(longest)) },
    mostElevation && { label: 'Most climbing', value: formatElevation(getElevation(mostElevation)) },
    highestPower && { label: 'Avg power PR', value: `${Math.round(getPower(highestPower))}W` },
    longestDuration && { label: 'Longest duration', value: formatDuration(getDuration(longestDuration)) },
  ].filter(Boolean);

  return { recentPRs, lifetime };
}

/**
 * Personal Records Card: one card for every sport the athlete does.
 * Rides and runs used to be two cards both titled "Personal records";
 * now each sport is a group under one heading.
 */
const PersonalRecordsCard = ({ rides = [], runs = [], formatDistance, formatElevation }) => {
  const groups = useMemo(() => {
    const opts = { formatDistance, formatElevation };
    return [
      { key: 'ride', label: 'Rides', records: computeRecords(rides, { ...opts, isRun: false }) },
      { key: 'run', label: 'Runs', records: computeRecords(runs, { ...opts, isRun: true }) },
    ].filter((g) => g.records);
  }, [rides, runs, formatDistance, formatElevation]);

  if (groups.length === 0) {
    return (
      <Box data-testid="personal-records">
        <SubHeading>Personal records</SubHeading>
        <Text size="sm" c="var(--color-text-secondary)">Complete some activities to see your PRs.</Text>
      </Box>
    );
  }

  // With one sport the card reads as before; with two, each line says which.
  const both = groups.length > 1;
  const recentPRs = groups.flatMap((g) =>
    g.records.recentPRs.map((pr) => ({ ...pr, sport: g.key === 'run' ? 'Run' : 'Ride' })),
  );

  return (
    <Box data-testid="personal-records">
      <SubHeading
        aside={
          recentPRs.length > 0 ? (
            <Text style={{ ...mono, fontSize: 12, color: 'var(--color-signal-text)' }}>
              {recentPRs.length} new PR{recentPRs.length > 1 ? 's' : ''} this month
            </Text>
          ) : null
        }
      >
        Personal records
      </SubHeading>

      {recentPRs.length > 0 ? (
        <Box mb="sm" style={{ borderTop: '1px solid var(--color-border)' }}>
          {recentPRs.slice(0, 4).map((pr) => (
            <Group key={`${pr.sport}-${pr.type}`} justify="space-between" wrap="nowrap" style={{ borderBottom: '1px solid var(--color-border)', padding: '6px 0' }}>
              <Group gap="xs" wrap="nowrap">
                <HandTick size={16} title="New this month" />
                <Text size="sm" fw={600}>
                  {both && !/ride|run/i.test(pr.type) ? `${pr.sport} · ${pr.type.toLowerCase()}` : pr.type}
                </Text>
              </Group>
              <Text style={{ ...mono, fontSize: 14, fontWeight: 700 }}>{pr.value}</Text>
            </Group>
          ))}
        </Box>
      ) : (
        <Text size="sm" c="var(--color-text-secondary)" mb="sm">
          No new PRs this month. Keep pushing.
        </Text>
      )}

      <Stack gap="sm">
        {groups.map((g) =>
          g.records.lifetime.length > 0 ? (
            <Box key={g.key} data-testid={`personal-records-${g.key}`}>
              <Text style={kicker} mb={4}>
                {both ? `${g.label} · lifetime bests` : 'Lifetime bests'}
              </Text>
              <StatRow stats={g.records.lifetime} minWidth={120} />
            </Box>
          ) : null,
        )}
      </Stack>
    </Box>
  );
};

// Helper to format duration
function formatDuration(seconds) {
  if (!seconds) return '-';
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  return `${minutes}m`;
}

export default PersonalRecordsCard;
