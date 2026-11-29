/**
 * DiscoverReportReview — admin queue of reported public routes and
 * collections (Phase 3 item 6, content_reports). Three reports from
 * different riders hide a target from Discover; here an admin restores it,
 * keeps it hidden, or hides one with fewer reports. Hidden routes keep their
 * share link: this is about being listed, not about deleting anyone's work.
 */
import { useCallback, useEffect, useState } from 'react';
import { Alert, Anchor, Badge, Button, Group, Loader, Paper, Stack, Table, Text, Title } from '@mantine/core';
import {
  REPORT_REASON_LABELS,
  fetchDiscoverReviewQueue,
  resolveDiscoverReport,
  type ReportReason,
  type ReviewItem,
} from '../../utils/discoveryApi';

export default function DiscoverReportReview() {
  const [items, setItems] = useState<ReviewItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    setError(null);
    fetchDiscoverReviewQueue()
      .then(setItems)
      .catch((err: Error) => setError(err.message));
  }, []);

  useEffect(() => load(), [load]);

  const decide = async (item: ReviewItem, decision: 'restore' | 'keep_hidden' | 'hide') => {
    setBusy(item.target_id);
    try {
      await resolveDiscoverReport(item.target_kind, item.target_id, decision);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Paper p="lg" withBorder radius={0}>
      <Stack>
        <Title order={4}>Discover reports</Title>
        <Text size="sm" c="dimmed">
          Public routes and collections riders reported. Three reports from different riders hide one from Discover
          until you decide. The share link keeps working either way.
        </Text>
        {error && <Alert color="gray">{error}</Alert>}
        {!items && !error && <Loader size="sm" />}
        {items && items.length === 0 && <Text size="sm">Nothing to review.</Text>}
        {items && items.length > 0 && (
          <Table data-testid="discover-report-table">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>What</Table.Th>
                <Table.Th>Reports</Table.Th>
                <Table.Th>Why</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {items.map((item) => (
                <Table.Tr key={`${item.target_kind}:${item.target_id}`}>
                  <Table.Td>
                    <Anchor href={item.target_kind === 'route' ? `/r/${item.target_id}` : `/c/${item.target_id}`} target="_blank" rel="noreferrer">
                      {item.name}
                    </Anchor>
                    <Text size="xs" c="dimmed">
                      {item.target_kind === 'route' ? 'Route' : 'Collection'}
                      {item.hidden ? ' · hidden from Discover' : ''}
                    </Text>
                  </Table.Td>
                  <Table.Td>{item.count}</Table.Td>
                  <Table.Td>
                    <Group gap={4}>
                      {Object.entries(item.reasons).map(([reason, n]) => (
                        <Badge key={reason} variant="outline" color="gray" radius={0}>
                          {REPORT_REASON_LABELS[reason as ReportReason] ?? reason} · {n}
                        </Badge>
                      ))}
                    </Group>
                    {item.notes.slice(0, 3).map((note, i) => (
                      <Text key={i} size="xs" mt={4}>
                        “{note}”
                      </Text>
                    ))}
                  </Table.Td>
                  <Table.Td>
                    <Group gap={4} wrap="nowrap">
                      <Button size="compact-xs" variant="default" loading={busy === item.target_id} onClick={() => void decide(item, 'restore')}>
                        Restore
                      </Button>
                      <Button size="compact-xs" loading={busy === item.target_id} onClick={() => void decide(item, item.hidden ? 'keep_hidden' : 'hide')}>
                        {item.hidden ? 'Keep hidden' : 'Hide'}
                      </Button>
                    </Group>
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
