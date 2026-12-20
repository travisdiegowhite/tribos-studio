/**
 * ChatDock — Route Builder 2.0 desktop docked chat.
 *
 * The desktop chat surface (mobile uses the MobileControlSheet "Coach"
 * tab). Renders in-flow as a right-hand region of the page layout.
 * Two states:
 *   - open:      header + ChatBody, fixed width (default 360)
 *   - collapsed: slim vertical rail with a launcher button
 *
 * Collapse state is controlled by the page so the layout region width can
 * track it. Reuses ChatBody for the message list + input.
 */

import { type ReactNode } from 'react';
import { Box, Text, UnstyledButton } from '@mantine/core';
import { ChatCircle, CaretRight } from '@phosphor-icons/react';
import { RB2, RB2_FONT, RB2_ROLE } from './brand';
import { ChatBody, type ChatBodyProps } from './ChatBody';
import { trackRb2 } from '../telemetry/trackRb2';
import type { ChatMessage } from '../chat/types';

export interface ChatDockProps {
  collapsed: boolean;
  onCollapsedChange: (next: boolean) => void;
  messages: ChatMessage[];
  isProcessing: boolean;
  exampleHint: readonly string[];
  showAfterRefuseHint: boolean;
  onSubmit: (text: string) => void;
  /** Selects a generated route option card (messageId, option index). */
  onSelectOption?: (messageId: string, index: number) => void;
  /** Render stats in the rider's units. */
  isImperial?: boolean;
  /** Plan link mode + setter — renders the Training plan / Just riding toggle. */
  planAware?: boolean;
  onPlanAwareChange?: (next: boolean) => void;
  /** Focus the input on mount / after turns (desktop default true). */
  autoFocus?: boolean;
  /** Coach persona display name above coach replies. */
  personaName?: string;
  /** Stage of the in-flight turn for progress copy. */
  processingPhase?: import('../chat/types').ChatPhase | null;
  /** One-tap edit chips above the input. */
  quickActions?: readonly { id: string; label: string; phrase: string }[];
  /** Resubmit a failed message without retyping. */
  onRetry?: (text: string) => void;
  /** A one-tap reply under a coach bubble. */
  onAction?: ChatBodyProps['onAction'];
  /** False while the persisted thread loads. */
  hydrated?: boolean;
  /** Optional content rendered between the title bar and the message list
   *  (e.g. the GenerateBar chips). */
  header?: ReactNode;
  /** Rendered in the title bar beside the collapse button (the persona picker). */
  headerExtra?: ReactNode;
  /** Open width in px. */
  width?: number;
}

const RAIL_WIDTH = 48;

export function ChatDock({
  collapsed,
  onCollapsedChange,
  messages,
  isProcessing,
  exampleHint,
  showAfterRefuseHint,
  onSubmit,
  onSelectOption,
  isImperial,
  planAware,
  onPlanAwareChange,
  autoFocus = true,
  personaName,
  processingPhase,
  quickActions,
  onRetry,
  onAction,
  hydrated,
  header,
  headerExtra,
  width = 360,
}: ChatDockProps) {
  if (collapsed) {
    return (
      <Box
        data-testid="rb2-chat-dock-rail"
        style={{
          width: RAIL_WIDTH,
          height: '100%',
          backgroundColor: RB2.navDark,
          borderLeft: `2px solid ${RB2.teal}`,
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        {/* The whole strip opens the chat: the button used to be just its
            20 px of text (desktop audit, finding 15). */}
        <UnstyledButton
          data-testid="rb2-chat-dock-expand"
          onClick={() => {
            onCollapsedChange(false);
            trackRb2('chat_opened', {});
          }}
          aria-label="Open coach chat"
          style={{
            flex: 1,
            width: '100%',
            paddingTop: 12,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'flex-start',
            gap: 8,
            color: RB2.textInverse,
          }}
        >
          {/* currentColor: the ink icon was invisible on the dark strip. */}
          <ChatCircle size={20} color="currentColor" weight="duotone" />
          <Text
            style={{
              fontFamily: RB2_FONT.heading,
              fontSize: 11,
              fontWeight: 700,
              letterSpacing: '0.12em',
              textTransform: 'uppercase',
              writingMode: 'vertical-rl',
              transform: 'rotate(180deg)',
            }}
          >
            Coach Chat
          </Text>
        </UnstyledButton>
      </Box>
    );
  }

  return (
    <Box
      data-testid="rb2-chat-dock"
      style={{
        width,
        height: '100%',
        backgroundColor: RB2.cardBg,
        borderLeft: RB2_ROLE.rule,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
      }}
    >
      {/* Header: the coach is the lime block (the design system's
          "coach block"), so the right side reads as the coach at a glance. */}
      <Box
        data-testid="rb2-chat-dock-header"
        style={{
          padding: '10px 12px',
          backgroundColor: RB2_ROLE.highlight,
          color: RB2_ROLE.onHighlight,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          borderBottom: RB2_ROLE.rule,
          flexShrink: 0,
        }}
      >
        <Box style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <ChatCircle size={14} color="currentColor" weight="duotone" />
          <Text
            style={{
              fontFamily: RB2_FONT.heading,
              fontSize: 13,
              fontWeight: 700,
              letterSpacing: '0.1em',
              textTransform: 'uppercase',
            }}
          >
            Coach Chat
          </Text>
        </Box>
        <Box style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
          {headerExtra}
          <UnstyledButton
            data-testid="rb2-chat-dock-collapse"
            onClick={() => {
              onCollapsedChange(true);
              trackRb2('chat_minimized', {});
            }}
            aria-label="Collapse coach chat"
            style={{ padding: 4, color: 'inherit' }}
          >
            <CaretRight size={16} color="currentColor" />
          </UnstyledButton>
        </Box>
      </Box>
      {header}
      <ChatBody
        fillHeight
        messages={messages}
        isProcessing={isProcessing}
        exampleHint={exampleHint}
        showAfterRefuseHint={showAfterRefuseHint}
        onSubmit={onSubmit}
        onSelectOption={onSelectOption}
        isImperial={isImperial}
        planAware={planAware}
        onPlanAwareChange={onPlanAwareChange}
        autoFocus={autoFocus}
        personaName={personaName}
        processingPhase={processingPhase}
        quickActions={quickActions}
        onRetry={onRetry}
        onAction={onAction}
        hydrated={hydrated}
      />
    </Box>
  );
}

export default ChatDock;
