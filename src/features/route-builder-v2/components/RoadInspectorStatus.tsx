/**
 * RoadInspectorStatus — what a click on the route shows before (or instead
 * of) the "Why this road" card: that road data is loading, or that it
 * couldn't be loaded, with a retry. Clicks used to do nothing in both cases.
 */
import { useEffect } from 'react';
import { Box, Loader, Text, UnstyledButton } from '@mantine/core';
import { X } from '@phosphor-icons/react';
import { RB2, RB2_FONT } from './brand';
import type { InspectStatus } from '../../../hooks/route-builder/useRoadInspector';

export const INSPECT_STATUS_COPY = {
  loading: 'Loading road data…',
  failed: 'Couldn’t load road data for this route.',
  failedHint: 'The road data service may be busy. Try again in a moment.',
  retry: 'Try again',
} as const;

export interface RoadInspectorStatusProps {
  status: InspectStatus;
  isMobile?: boolean;
  onRetry: () => void;
  onClose: () => void;
}

export function RoadInspectorStatus({ status, isMobile = false, onRetry, onClose }: RoadInspectorStatusProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  if (status.state === 'idle') return null;
  return (
    <Box
      data-testid="rb2-road-inspector-status"
      role="status"
      aria-live="polite"
      style={{
        backgroundColor: RB2.cardBg,
        border: `1px solid ${RB2.textPrimary}`,
        borderRadius: 0,
        width: isMobile ? '100%' : 340,
        padding: '10px 14px',
        display: 'flex',
        alignItems: 'flex-start',
        gap: 10,
      }}
    >
      {status.state === 'loading' ? (
        <>
          <Loader size={14} color="dark" style={{ marginTop: 2 }} />
          <Text style={{ flex: 1, fontFamily: RB2_FONT.body, fontSize: 13, color: RB2.textPrimary }}>{INSPECT_STATUS_COPY.loading}</Text>
        </>
      ) : (
        <Box style={{ flex: 1 }}>
          <Text style={{ fontFamily: RB2_FONT.body, fontWeight: 700, fontSize: 13, color: RB2.textPrimary }}>{INSPECT_STATUS_COPY.failed}</Text>
          <Text style={{ fontFamily: RB2_FONT.body, fontSize: 12, color: RB2.textSecondary, marginTop: 2 }}>{INSPECT_STATUS_COPY.failedHint}</Text>
          <UnstyledButton
            onClick={onRetry}
            data-testid="rb2-road-inspector-retry"
            style={{ fontFamily: RB2_FONT.body, fontSize: 12, textDecoration: 'underline', color: RB2.textPrimary, marginTop: 2, minHeight: 28, display: 'inline-flex', alignItems: 'center' }}
          >
            {INSPECT_STATUS_COPY.retry}
          </UnstyledButton>
        </Box>
      )}
      <UnstyledButton onClick={onClose} aria-label="Close" data-testid="rb2-road-inspector-status-close" style={{ width: 28, height: 28, margin: -6, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <X size={14} color={RB2.textSecondary} />
      </UnstyledButton>
    </Box>
  );
}

export default RoadInspectorStatus;
