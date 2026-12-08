/**
 * ErrorState — Route Builder 2.0 error toast.
 *
 * Dismissable error banner shown when a hook surfaces a failure.
 */

import { Box, Text, UnstyledButton } from '@mantine/core';
import { Warning, X } from '@phosphor-icons/react';
import { RB2, RB2_FONT } from './brand';

export interface ErrorStateProps {
  message: string;
  onDismiss: () => void;
  /**
   * In normal flow instead of floating over the map bottom. Phones stack it
   * directly above the open sheet or the bottom bar (MobileControlSheet's
   * `notice`), so it never covers a sheet's content or controls.
   */
  inline?: boolean;
}

export function ErrorState({ message, onDismiss, inline = false }: ErrorStateProps) {
  return (
    <Box
      data-testid="rb2-error-state"
      role="alert"
      style={{
        ...(inline
          ? { position: 'relative', margin: '0 8px 8px', pointerEvents: 'auto' }
          : {
              position: 'absolute',
              bottom: 16,
              left: '50%',
              transform: 'translateX(-50%)',
              width: 'max-content',
            }),
        backgroundColor: RB2.cardBg,
        border: `1px solid ${RB2.coral}`,
        borderTop: `3px solid ${RB2.coral}`,
        borderRadius: 0,
        padding: inline ? '0 0 0 12px' : '10px 14px',
        boxShadow: RB2.shadowOverlay,
        display: 'flex',
        alignItems: inline ? 'center' : 'flex-start',
        gap: 10,
        maxWidth: inline ? undefined : 'min(480px, calc(100% - 16px))',
        zIndex: 40,
      }}
    >
      <Warning size={16} color={RB2.coral} weight="fill" />
      <Text
        style={{
          fontFamily: RB2_FONT.body,
          fontSize: 13,
          color: RB2.textPrimary,
          flex: 1,
          lineHeight: 1.4,
          padding: inline ? '8px 0' : undefined,
        }}
      >
        {message}
      </Text>
      <UnstyledButton
        data-testid="rb2-error-dismiss"
        onClick={onDismiss}
        aria-label="Dismiss error"
        style={
          inline
            ? { width: 40, height: 40, minHeight: 40, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }
            : { padding: 2 }
        }
      >
        <X size={14} color={RB2.textTertiary} />
      </UnstyledButton>
    </Box>
  );
}

export default ErrorState;
