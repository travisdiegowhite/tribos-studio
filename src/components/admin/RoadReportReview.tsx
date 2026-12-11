/**
 * RoadReportReview — admin list of roads where 3+ riders agree on the
 * surface or on whether there's a rideable shoulder (road_comfort_consensus). OpenStreetMap does not allow automated
 * edits, so each row links to the OSM editor for someone with an OSM
 * account to check the road and edit it by hand.
 */
import { useEffect, useState } from 'react';
import { Alert, Anchor, Loader, Paper, Stack, Table, Text, Title } from '@mantine/core';
import { fetchReviewQueue, type ReviewItem } from '../../utils/roadCorrectionsApi';

/** What riders said, and the OSM tag it suggests (checked by hand first). */
export function reviewText(it: Pick<ReviewItem, 'kind' | 'value'>): { said: string; tag: string } {
  if (it.kind === 'shoulder') {
    return it.value === 'yes'
      ? { said: 'Rideable shoulder', tag: 'shoulder=both (or left/right, as seen)' }
      : { said: 'No rideable shoulder', tag: 'shoulder=no' };
  }
  const surface = { paved: 'Paved', gravel: 'Gravel', unpaved: 'Dirt' } as Record<string, string>;
  const tag = { paved: 'surface=paved', gravel: 'surface=gravel', unpaved: 'surface=dirt' } as Record<string, string>;
  return { said: surface[it.value] ?? it.value, tag: tag[it.value] ?? '' };
}

export default function RoadReportReview() {
  const [items, setItems] = useState<ReviewItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchReviewQueue()
      .then((list) => {
        if (!cancelled) setItems(list);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <Paper p="lg" withBorder radius={0}>
      <Stack>
        <Title order={4}>Road reports to check in OpenStreetMap</Title>
        <Text size="sm" c="dimmed">
          Surfaces and shoulders at least 3 riders agree on. Our routes already use them. Check each road (imagery, a ride) before
          editing OSM by hand; automated edits are not allowed there.
        </Text>
        {error && <Alert color="gray">{error}</Alert>}
        {!items && !error && <Loader size="sm" />}
        {items && items.length === 0 && <Text size="sm">Nothing to review yet.</Text>}
        {items && items.length > 0 && (
          <Table data-testid="road-report-review" striped>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>OSM way</Table.Th>
                <Table.Th>Riders say</Table.Th>
                <Table.Th>Suggested tag</Table.Th>
                <Table.Th>Reports</Table.Th>
                <Table.Th>Last report</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {items.map((it) => (
                <Table.Tr key={`${it.kind ?? 'surface'}-${it.osmWayId}`}>
                  <Table.Td>
                    <Anchor href={`https://www.openstreetmap.org/way/${it.osmWayId}`} target="_blank" rel="noopener noreferrer">
                      {it.osmWayId}
                    </Anchor>
                  </Table.Td>
                  <Table.Td>{reviewText(it).said}</Table.Td>
                  <Table.Td>
                    <Text size="sm" ff="monospace">
                      {reviewText(it).tag}
                    </Text>
                  </Table.Td>
                  <Table.Td>{it.reportCount}</Table.Td>
                  <Table.Td>{new Date(it.lastReportedAt).toLocaleDateString()}</Table.Td>
                  <Table.Td>
                    <Anchor href={it.editUrl} target="_blank" rel="noopener noreferrer">
                      Open in OSM editor
                    </Anchor>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
      </Stack>
    </Paper>
  );
}
