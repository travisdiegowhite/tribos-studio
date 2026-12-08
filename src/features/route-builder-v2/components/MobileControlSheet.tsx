/**
 * MobileControlSheet — Route Builder 2.0 mobile bottom bar + sheet.
 *
 * The map stays the hero. Collapsed, only the bar shows: a peek row (the
 * route's stats and Save, or a "plan a route" prompt before there is one)
 * over a row of tabs. Tapping a tab raises its sheet; tapping the active tab,
 * the ✕, or swiping the handle down collapses it. One section is open at a
 * time. Controlled by the page so it can open a section programmatically
 * (e.g. Build on a chat cold-start).
 *
 * Sheets come in two heights: `half` leaves the top of the map visible (so a
 * layer toggle can be seen taking effect) and can be swiped up to full;
 * `full` is for forms and the chat. A section can live under another tab
 * (`parentId`): it has no button of its own and lights its parent's.
 *
 * The page must end above the app's fixed bottom nav (AppShell); this bar
 * sits at the page's bottom edge. The peek row grows when it carries the
 * route's elevation sparkline, so map overlays (controls, cards) clear the
 * bar through `mobileBarBottom()`, which reads the CSS variable the page
 * sets to the bar's current height (MOBILE_BAR_HEIGHT if unset).
 */

import { useRef, useState, type ReactNode } from 'react';
import { Box, Text, UnstyledButton } from '@mantine/core';
import { X } from '@phosphor-icons/react';
import { RB2, RB2_FONT } from './brand';
import { MAP_INSET_ATTR } from '../../../utils/mapFitPadding';

/** Peek row height. */
export const MOBILE_PEEK_HEIGHT = 48;
/** Peek row height with the elevation sparkline under the stats. */
export const MOBILE_PEEK_PROFILE_HEIGHT = 64;
/** Tab row height (the global mobile rule makes every button ≥ 44px). */
export const MOBILE_TABS_HEIGHT = 48;
/** The collapsed bar with a plain peek row: the fallback overlays clear. */
export const MOBILE_BAR_HEIGHT = MOBILE_PEEK_HEIGHT + MOBILE_TABS_HEIGHT;
/** CSS variable the page sets to the collapsed bar's current height. */
export const MOBILE_BAR_VAR = '--rb2-mobile-bar';
/** `bottom` for a map overlay that sits `gap_px` above the collapsed bar. */
export function mobileBarBottom(gap_px = 8): string {
  return `calc(var(${MOBILE_BAR_VAR}, ${MOBILE_BAR_HEIGHT}px) + ${gap_px}px)`;
}

/** Room kept above a full sheet for the edit row over the map. */
const TOP_ROW_CLEARANCE = 60;

/** Drag distance (px) on the handle that counts as a swipe. */
const SWIPE_PX = 40;

export type MobileSheetSize = 'half' | 'full';

export interface MobileSheetTab {
  id: string;
  label: string;
  icon?: ReactNode;
  content: ReactNode;
  /** Optional count badge on the tab (e.g. active layers). */
  badge?: number;
  /**
   * Content owns the full panel height and its own scrolling (no sheet
   * padding/scroll) — for chat-style layouts with a pinned input.
   */
  fillContent?: boolean;
  /** Height when opened. Default 'full'. */
  size?: MobileSheetSize;
  /**
   * Lives under another tab: no button of its own, and its parent's button
   * stays lit while it's open.
   */
  parentId?: string;
  /** Rendered in the sheet header, after the title (a sub-switch, a picker). */
  headerExtra?: ReactNode;
}

export interface MobileControlSheetProps {
  tabs: MobileSheetTab[];
  /** Active tab id, or null when collapsed. Controlled by the page. */
  activeId: string | null;
  onActiveChange: (id: string | null) => void;
  /** The peek row's content (stats + Save, or a call to action). */
  peek?: ReactNode;
  /**
   * Stacked directly above the open sheet or the bar (an error toast). A full
   * sheet gives up the height it needs rather than being covered by it.
   */
  notice?: ReactNode;
  /** Peek row height: MOBILE_PEEK_HEIGHT, or MOBILE_PEEK_PROFILE_HEIGHT with a sparkline. */
  peekHeight?: number;
}

export function MobileControlSheet({
  tabs,
  activeId,
  onActiveChange,
  peek,
  notice,
  peekHeight = MOBILE_PEEK_HEIGHT,
}: MobileControlSheetProps) {
  const active = tabs.find((t) => t.id === activeId) ?? null;
  const litId = active?.parentId ?? active?.id ?? null;
  const stripTabs = tabs.filter((t) => !t.parentId);

  // A half sheet can be swiped up to full; reset whenever the section changes.
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const size: MobileSheetSize =
    active && (active.size === 'half' && expandedId !== active.id) ? 'half' : 'full';

  const dragStartY = useRef<number | null>(null);
  const onHandleDown = (e: React.PointerEvent) => {
    dragStartY.current = e.clientY;
  };
  const onHandleUp = (e: React.PointerEvent) => {
    const start = dragStartY.current;
    dragStartY.current = null;
    if (start == null || !active) return;
    const dy = e.clientY - start;
    if (dy > SWIPE_PX) {
      // Down: a full sheet that started as half drops back to half; else close.
      if (size === 'full' && active.size === 'half') setExpandedId(null);
      else onActiveChange(null);
    } else if (dy < -SWIPE_PX && size === 'half') {
      setExpandedId(active.id);
    }
  };

  const select = (id: string) => {
    setExpandedId(null);
    onActiveChange(litId === id ? null : id);
  };

  return (
    <Box
      data-testid="rb2-mobile-sheet"
      style={{
        position: 'absolute',
        inset: 0,
        // The edit row stays reachable: the stack (notice, sheet, bar) fits
        // below it, and a notice takes its height from the sheet.
        paddingTop: TOP_ROW_CLEARANCE,
        boxSizing: 'border-box',
        zIndex: 30,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'flex-end',
        // The empty space above the sheet belongs to the map.
        pointerEvents: 'none',
      }}
    >
      {notice}
      {active && (
        <Box
          data-testid="rb2-mobile-sheet-panel"
          {...{ [MAP_INSET_ATTR]: 'bottom' }}
          data-size={size}
          style={{
            // Full takes everything under the edit row; half shows a band of map.
            height: size === 'full' ? `calc(100% - ${MOBILE_TABS_HEIGHT}px)` : '46%',
            minHeight: 0,
            flexShrink: 1,
            backgroundColor: RB2.bgBase,
            borderTop: `1px solid ${RB2.textPrimary}`,
            display: 'flex',
            flexDirection: 'column',
            pointerEvents: 'auto',
          }}
        >
          <Box
            data-testid="rb2-mobile-sheet-handle"
            onPointerDown={onHandleDown}
            onPointerUp={onHandleUp}
            onPointerCancel={() => {
              dragStartY.current = null;
            }}
            style={{
              flexShrink: 0,
              borderBottom: `1px solid ${RB2.border}`,
              touchAction: 'none',
              backgroundColor: RB2.cardBg,
            }}
          >
            <Box
              aria-hidden
              style={{ width: 36, height: 4, backgroundColor: RB2.border, margin: '6px auto 0' }}
            />
            <Box
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: '0 4px 0 12px',
                minHeight: 44,
              }}
            >
              <Text
                style={{
                  fontFamily: RB2_FONT.heading,
                  fontSize: 13,
                  fontWeight: 700,
                  letterSpacing: '0.1em',
                  textTransform: 'uppercase',
                  color: RB2.textPrimary,
                  flexShrink: 0,
                }}
              >
                {active.label}
              </Text>
              <Box style={{ flex: 1, minWidth: 0, display: 'flex', justifyContent: 'flex-end' }}>
                {active.headerExtra}
              </Box>
              <UnstyledButton
                data-testid="rb2-mobile-sheet-close"
                aria-label={`Close ${active.label}`}
                onClick={() => onActiveChange(null)}
                style={{
                  width: 44,
                  height: 44,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                <X size={18} color={RB2.textTertiary} />
              </UnstyledButton>
            </Box>
          </Box>
          <Box
            data-testid="rb2-mobile-sheet-content"
            style={
              active.fillContent
                ? {
                    flex: 1,
                    minHeight: 0,
                    overflow: 'hidden',
                    display: 'flex',
                    flexDirection: 'column',
                  }
                : {
                    flex: 1,
                    minHeight: 0,
                    overflowY: 'auto',
                    padding: 12,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }
            }
          >
            {active.content}
          </Box>
        </Box>
      )}

      {/* Peek row — hidden while a sheet is open (the sheet has its own header). */}
      {!active && peek && (
        <Box
          data-testid="rb2-mobile-peek"
          {...{ [MAP_INSET_ATTR]: 'bottom' }}
          style={{
            height: peekHeight,
            flexShrink: 0,
            backgroundColor: RB2.cardBg,
            borderTop: `1px solid ${RB2.textPrimary}`,
            display: 'flex',
            alignItems: 'center',
            pointerEvents: 'auto',
          }}
        >
          {peek}
        </Box>
      )}

      {/* Tab strip — always visible */}
      <Box
        role="tablist"
        aria-label="Route builder tools"
        // A fitted route lands above the bar (and the sheet, when open).
        {...{ [MAP_INSET_ATTR]: 'bottom' }}
        style={{
          height: MOBILE_TABS_HEIGHT,
          flexShrink: 0,
          display: 'flex',
          backgroundColor: RB2.bgSecondary,
          borderTop: `1px solid ${RB2.border}`,
          pointerEvents: 'auto',
        }}
      >
        {stripTabs.map((tab) => {
          const isActive = tab.id === litId;
          return (
            <UnstyledButton
              key={tab.id}
              data-testid={`rb2-mobile-tab-${tab.id}`}
              role="tab"
              aria-label={tab.label}
              aria-selected={isActive}
              aria-pressed={isActive}
              onClick={() => select(tab.id)}
              style={{
                position: 'relative',
                flex: 1,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 1,
                padding: '0 2px',
                borderTop: `2px solid ${isActive ? RB2.textPrimary : 'transparent'}`,
                backgroundColor: isActive ? RB2.cardBg : 'transparent',
                color: isActive ? RB2.textPrimary : RB2.textSecondary,
              }}
            >
              {tab.icon}
              <Text
                style={{
                  fontFamily: RB2_FONT.mono,
                  fontSize: 10,
                  fontWeight: isActive ? 700 : 400,
                  letterSpacing: '0.06em',
                  textTransform: 'uppercase',
                  whiteSpace: 'nowrap',
                }}
              >
                {tab.label}
              </Text>
              {tab.badge != null && tab.badge > 0 && (
                <Box
                  style={{
                    position: 'absolute',
                    top: 3,
                    left: 'calc(50% + 8px)',
                    minWidth: 16,
                    height: 16,
                    padding: '0 4px',
                    backgroundColor: RB2.textPrimary,
                    color: RB2.textInverse,
                    fontFamily: RB2_FONT.mono,
                    fontSize: 10,
                    lineHeight: '16px',
                    textAlign: 'center',
                  }}
                >
                  {tab.badge}
                </Box>
              )}
            </UnstyledButton>
          );
        })}
      </Box>
    </Box>
  );
}

export default MobileControlSheet;
