/**
 * ReportModal — report a public route or collection. Three reports from
 * different riders hide it from Discover until an admin reviews it.
 */
import { useState } from 'react';
import { Button, Group, Modal, Radio, Stack, Text, Textarea } from '@mantine/core';
import { REPORT_REASON_LABELS, reportContent, type ReportReason } from '../../../../utils/discoveryApi';
import { trackRb2 } from '../../telemetry/trackRb2';

export interface ReportTarget {
  kind: 'route' | 'collection';
  id: string;
  name: string;
}

export interface ReportModalProps {
  target: ReportTarget | null;
  onClose: () => void;
  /** Test seam. */
  submit?: typeof reportContent;
}

export function ReportModal({ target, onClose, submit = reportContent }: ReportModalProps) {
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [note, setNote] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    setReason(null);
    setNote('');
    setState('idle');
    setError(null);
    onClose();
  };

  const send = async () => {
    if (!target || !reason) return;
    setState('sending');
    try {
      await submit({ targetKind: target.kind, targetId: target.id, reason, note: note.trim() || undefined });
      setState('sent');
      trackRb2('content_reported', { kind: target.kind, reason });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setState('error');
    }
  };

  return (
    <Modal opened={!!target} onClose={close} title={target ? `Report “${target.name}”` : 'Report'} centered>
      {state === 'sent' ? (
        <Stack gap="sm">
          <Text size="sm" data-testid="rb2-report-sent">
            Thanks. We’ll take a look. If other riders report it too, it’s hidden from Discover until we do.
          </Text>
          <Group justify="flex-end">
            <Button onClick={close}>Done</Button>
          </Group>
        </Stack>
      ) : (
        <Stack gap="sm">
          <Radio.Group value={reason} onChange={(v) => setReason(v as ReportReason)} label="What’s wrong?">
            <Stack gap={6} mt={6}>
              {(Object.keys(REPORT_REASON_LABELS) as ReportReason[]).map((r) => (
                <Radio key={r} value={r} label={REPORT_REASON_LABELS[r]} data-testid={`rb2-report-reason-${r}`} />
              ))}
            </Stack>
          </Radio.Group>
          <Textarea
            label="Anything to add? (optional)"
            maxLength={300}
            autosize
            minRows={2}
            value={note}
            onChange={(e) => setNote(e.currentTarget.value)}
          />
          {state === 'error' && (
            <Text size="sm" c="pink">
              {error ?? 'Couldn’t send the report.'}
            </Text>
          )}
          <Group justify="flex-end">
            <Button variant="default" onClick={close}>
              Cancel
            </Button>
            <Button onClick={send} disabled={!reason} loading={state === 'sending'} data-testid="rb2-report-send">
              Send report
            </Button>
          </Group>
        </Stack>
      )}
    </Modal>
  );
}

export default ReportModal;
