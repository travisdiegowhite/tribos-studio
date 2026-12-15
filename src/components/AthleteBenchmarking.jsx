import { useMemo, useState } from 'react';
import { Badge, Box, Group, SegmentedControl, Stack, Table, Text, Tooltip } from '@mantine/core';
import { StatRow, SubHeading, kicker, mono } from './train/progressUi.jsx';
import {
  PROFILE_DURATIONS,
  RIDER_TYPES,
  bestPowerProfile,
  classifyRiderType,
  powerPercentile,
} from '../utils/riderType';

/**
 * Athlete Benchmarking Component
 *
 * Compares athlete's power outputs to:
 * - Age/gender-based percentiles
 * - Rider type classifications
 * - Professional/amateur benchmarks
 *
 * Uses published cycling performance data and power profiling research.
 */

/**
 * Get category label from W/kg for FTP
 */
function getFTPCategory(wkg) {
  // Role colours only: the top tiers in signal, the middle in ink, the rest muted.
  if (wkg >= 5.8) return { category: 'World Class', color: 'signal' };
  if (wkg >= 5.0) return { category: 'Elite', color: 'signal' };
  if (wkg >= 4.2) return { category: 'Competitive', color: 'ink' };
  if (wkg >= 3.5) return { category: 'Trained', color: 'ink' };
  if (wkg >= 2.8) return { category: 'Recreational', color: 'easy' };
  return { category: 'Untrained', color: 'gray' };
}

/**
 * Athlete Benchmarking Component
 */
const AthleteBenchmarking = ({ activities, ftp, weight, gender = 'male', age = 30 }) => {
  const [viewMode, setViewMode] = useState('percentiles');

  // Build power profile from activities
  const analysis = useMemo(() => {
    if (!activities || activities.length === 0 || !weight) return null;

    // All-time measured bests, with the set FTP standing in for 60 min.
    // The power duration curve reads the same profile for its rider type.
    const powerProfile = bestPowerProfile(activities, ftp);
    const durations = PROFILE_DURATIONS;

    // Calculate percentiles for each duration
    const percentiles = {};
    const wkgProfile = {};

    for (const d of durations) {
      if (powerProfile[d]) {
        wkgProfile[d] = Math.round((powerProfile[d] / weight) * 100) / 100;
        percentiles[d] = Math.round(powerPercentile(wkgProfile[d], d, gender, age));
      }
    }

    // Determine rider type
    const riderType = classifyRiderType(powerProfile, weight);
    const riderTypeData = riderType ? RIDER_TYPES[riderType] : null;

    // FTP category
    const ftpWkg = ftp ? ftp / weight : (powerProfile[3600] / weight);
    const ftpCategory = getFTPCategory(ftpWkg);

    // Average percentile
    const percentileValues = Object.values(percentiles).filter(p => p > 0);
    const avgPercentile = percentileValues.length > 0
      ? Math.round(percentileValues.reduce((a, b) => a + b, 0) / percentileValues.length)
      : 0;

    return {
      powerProfile,
      wkgProfile,
      percentiles,
      riderType,
      riderTypeData,
      ftpCategory,
      avgPercentile,
    };
  }, [activities, ftp, weight, gender, age]);

  if (!analysis) {
    return (
      <Box>
        <SubHeading>Benchmarking</SubHeading>
        <Text size="sm" style={{ color: 'var(--color-text-secondary)' }}>
          Enter your weight in Settings to see how you compare to other cyclists.
        </Text>
      </Box>
    );
  }

  const DURATIONS = [
    { duration: 5, label: '5 seconds (sprint)' },
    { duration: 60, label: '1 minute (anaerobic)' },
    { duration: 300, label: '5 minutes (VO2max)' },
    { duration: 1200, label: '20 minutes (threshold)' },
    { duration: 3600, label: '60 minutes (FTP)' },
  ];

  return (
    <Box>
      <SubHeading
        aside={
          <SegmentedControl
            size="xs"
            radius={0}
            value={viewMode}
            onChange={setViewMode}
            data={[
              { label: 'Percentiles', value: 'percentiles' },
              { label: 'Profile', value: 'profile' },
            ]}
          />
        }
      >
        Benchmarking
      </SubHeading>

      <StatRow
        minWidth={150}
        stats={[
          {
            label: 'Rider type',
            value: (analysis.riderTypeData?.name || 'Unknown').toUpperCase(),
            note: analysis.riderTypeData?.description,
          },
          { label: 'FTP category', value: `${analysis.wkgProfile[3600] || '--'} W/kg`, note: analysis.ftpCategory.category },
          {
            label: 'Overall',
            value: `Top ${100 - analysis.avgPercentile}%`,
            note: `of ${gender === 'female' ? 'female' : 'male'} cyclists`,
          },
        ]}
      />

      {viewMode === 'percentiles' ? (
        <Box mt="md">
          <Text style={kicker} mb={4}>Power percentiles by duration</Text>
          <Box style={{ borderTop: '1px solid var(--color-border)' }}>
            {DURATIONS.map(({ duration, label }) => {
              const pct = analysis.percentiles[duration] || 0;
              return (
                <Box key={duration} style={{ borderBottom: '1px solid var(--color-border)', padding: '8px 0' }}>
                  <Group justify="space-between" wrap="nowrap" mb={6}>
                    <Box style={{ minWidth: 0 }}>
                      <Text size="sm" fw={600}>{label}</Text>
                      <Text style={{ ...mono, fontSize: 12, color: 'var(--color-text-muted)' }}>
                        {analysis.powerProfile[duration] || '--'}W · {analysis.wkgProfile[duration] || '--'} W/kg
                      </Text>
                    </Box>
                    <Text style={{ ...mono, fontSize: 14, fontWeight: 700, color: pct >= 85 ? 'var(--color-signal-text)' : undefined }}>
                      Top {100 - pct}%
                    </Text>
                  </Group>
                  <Box style={{ height: 6, backgroundColor: 'var(--color-bg-secondary)' }}>
                    <Box style={{ height: 6, width: `${pct}%`, backgroundColor: pct >= 85 ? 'var(--color-signal)' : 'var(--color-ink)' }} />
                  </Box>
                </Box>
              );
            })}
          </Box>
        </Box>
      ) : (
        <Stack gap="md" mt="md">
          {analysis.riderTypeData && (
            <>
              <Box>
                <Text style={kicker} mb={4}>Strengths</Text>
                <Text size="sm">{analysis.riderTypeData.strengths.join(' · ')}</Text>
              </Box>
              <Box>
                <Text style={kicker} mb={4}>Areas to improve</Text>
                <Text size="sm">{analysis.riderTypeData.weaknesses.join(' · ')}</Text>
              </Box>
            </>
          )}

          <Box>
            <Text style={kicker} mb={4}>FTP benchmark categories (W/kg)</Text>
            <Table.ScrollContainer minWidth={320}>
              <Table size="sm" withRowBorders style={{ fontFamily: 'var(--font-mono)' }}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Category</Table.Th>
                  <Table.Th>Male</Table.Th>
                  <Table.Th>Female</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {[
                  { cat: 'World Class', male: '5.8+', female: '5.0+' },
                  { cat: 'Elite', male: '5.0-5.8', female: '4.3-5.0' },
                  { cat: 'Competitive', male: '4.2-5.0', female: '3.6-4.3' },
                  { cat: 'Trained', male: '3.5-4.2', female: '3.0-3.6' },
                  { cat: 'Recreational', male: '2.8-3.5', female: '2.4-3.0' },
                  { cat: 'Untrained', male: '<2.8', female: '<2.4' },
                ].map(row => (
                  <Table.Tr key={row.cat} style={row.cat === analysis.ftpCategory.category ? { fontWeight: 700 } : undefined}>
                    <Table.Td>{row.cat}</Table.Td>
                    <Table.Td>{row.male}</Table.Td>
                    <Table.Td>{row.female}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
            </Table.ScrollContainer>
          </Box>
        </Stack>
      )}

      <Text size="xs" c="var(--color-text-muted)" mt="md">
        Benchmarks based on Hunter/Coggan power profiling. Percentiles adjusted for age and gender.
      </Text>
    </Box>
  );
};

/**
 * Get color based on percentile
 */
function getPercentileColor(percentile) {
  // Role ramps: top 15% in signal, above median in ink, the rest easy / muted.
  if (!percentile) return 'gray';
  if (percentile >= 85) return 'signal';
  if (percentile >= 50) return 'ink';
  if (percentile >= 30) return 'easy';
  return 'gray';
}

/**
 * Compact percentile badge
 */
export function PercentileBadge({ wkg, duration = 3600, gender = 'male', age = 30 }) {
  const percentile = powerPercentile(wkg, duration, gender, age);
  if (!percentile) return null;

  return (
    <Tooltip label={`Top ${100 - Math.round(percentile)}% of ${gender} cyclists`}>
      <Badge color={getPercentileColor(percentile)} variant="light" size="sm">
        Top {100 - Math.round(percentile)}%
      </Badge>
    </Tooltip>
  );
}

export default AthleteBenchmarking;
