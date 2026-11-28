/**
 * RoadReportReview — admin list of roads where 3+ riders agree on the
 * surface (road_comfort_consensus). OpenStreetMap does not allow automated
 * edits, so each row links to the OSM editor for someone with an OSM
 * account to check the road and edit it by hand.
 */
import { useEffect, useState } from 'react';
import { Alert, Anchor, Loader, Paper, Stack, Table, Text, Title } from '@mantine/core';
import { fetchReviewQueue, type ReviewItem } from '../../utils/roadCorrectionsApi';

const SURFACE_LABEL = { paved: 'Paved', gravel: 'Gravel', unpaved: 'Dirt' } as const;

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
          Surfaces at least 3 riders agree on. Our routes already use them. Check each road (imagery, a ride) before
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
                <Table.Th>Reports</Table.Th>
                <Table.Th>Last report</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {items.map((it) => (
                <Table.Tr key={it.osmWayId}>
                  <Table.Td>
                    <Anchor href={`https://www.openstreetmap.org/way/${it.osmWayId}`} target="_blank" rel="noopener noreferrer">
                      {it.osmWayId}
                    </Anchor>
                  </Table.Td>
                  <Table.Td>{SURFACE_LABEL[it.value] ?? it.value}</Table.Td>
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
