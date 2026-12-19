/**
 * ControlRail — Route Builder 2.0 desktop left activity rail.
 *
 * Replaces the always-open ~352px control sidebar with a thin rail of
 * labelled buttons. Clicking one opens a 320px flyout panel beside the rail;
 * clicking the active one again (or the flyout's close button) dismisses it.
 * At most one flyout is open at a time. On a wide window the flyout takes
 * its width from the map; with `floating` (narrow windows) it opens over the
 * map's left edge instead, so the map doesn't drop to a strip.
 *
 * An item with `children` is a group: its flyout shows a tab per child
 * (Plan → Search, Discover, Workout, Quick loop). `openId` always names the
 * panel that's showing — a child's id for a group — so the page can open a
 * panel directly (`'discover'`, `'routes'`) without knowing its group. A
 * group reopens on the tab the rider last used. A group left with one child
 * (a run hides the bike-only panels) shows as that child.
 *
 * Until 2026-12 the rail was 13 icon-only buttons named only on hover
 * (`docs/rb2-desktop-ux-audit-2026-12.md`, finding 12).
 *
 * The rail is purely presentational chrome: each item supplies its own
 * panel content. Items can be disabled (route-only panels before a route
 * exists) and badged with a count.
 */

import { useRef, type ReactNode } from 'react';
import { Box, Text, Tooltip, UnstyledButton } from '@mantine/core';
import { X } from '@phosphor-icons/react';
import { RB2, RB2_FONT, RB2_ROLE } from './brand';

export interface RailItem {
  id: string;
  label: string;
  icon: ReactNode;
  /** Flyout content. Omit to make the item a plain action (see onSelect). */
  panel?: ReactNode;
  disabled?: boolean;
  /** Small count badge (active layers, waypoint count). */
  badge?: number;
  /** Panels shown as tabs in this item's flyout. */
  children?: RailItem[];
}

export interface ControlRailProps {
  items: RailItem[];
  /** The panel showing (a child's id for a group), or null. Controlled by the page. */
  openId: string | null;
  onOpenChange: (next: string | null) => void;
  railWidth?: number;
  panelWidth?: number;
  /** Open the flyout over the content beside the rail instead of pushing it. */
  floating?: boolean;
}

export const RAIL_WIDTH = 64;
const PANEL_WIDTH = 320;
/** What a disabled tab says when hovered. */
export const NEEDS_ROUTE_HINT = 'Draw or load a route first';

/** An item as the rail shows it: a group of one is that one panel. */
function normalize(item: RailItem): RailItem {
  if (item.children && item.children.length === 1) return item.children[0];
  if (item.children && item.children.length === 0) return { ...item, children: undefined, disabled: true };
  return item;
}

function groupDisabled(item: RailItem): boolean {
  if (item.disabled) return true;
  return !!item.children && item.children.every((c) => c.disabled);
}

function firstEnabled(children: RailItem[]): RailItem | undefined {
  return children.find((c) => !c.disabled);
}

export function ControlRail({
  items: rawItems,
  openId,
  onOpenChange,
  railWidth = RAIL_WIDTH,
  panelWidth = PANEL_WIDTH,
  floating = false,
}: ControlRailProps) {
  const items = rawItems.map(normalize);
  // The tab each group last showed, so reopening a group lands there.
  const lastTab = useRef<Record<string, string>>({});

  const activeTop =
    openId == null
      ? null
      : (items.find((i) => i.id === openId || i.children?.some((c) => c.id === openId)) ?? null);
  const activeDisabled = activeTop ? groupDisabled(activeTop) : true;
  let activeChild: RailItem | null = null;
  if (activeTop?.children && !activeDisabled) {
    const named = activeTop.children.find((c) => c.id === openId && !c.disabled);
    activeChild = named ?? firstEnabled(activeTop.children) ?? null;
    if (activeChild) lastTab.current[activeTop.id] = activeChild.id;
  }
  const shown: RailItem | null = activeDisabled ? null : (activeChild ?? activeTop);

  const openItem = (item: RailItem) => {
    if (!item.children) {
      onOpenChange(item.id);
      return;
    }
    const remembered = item.children.find((c) => c.id === lastTab.current[item.id] && !c.disabled);
    const next = remembered ?? firstEnabled(item.children);
    if (next) onOpenChange(next.id);
  };

  return (
    <Box
      data-testid="rb2-control-rail"
      style={{
        display: 'flex',
        flexDirection: 'row',
        height: '100%',
        flexShrink: 0,
        position: floating ? 'relative' : undefined,
        // Above the map's top bar (25) when the panel floats over it.
        zIndex: floating ? 30 : undefined,
      }}
    >
      {/* The rail */}
      <Box
        component="nav"
        aria-label="Route tools"
        style={{
          width: railWidth,
          flexShrink: 0,
          backgroundColor: RB2.bgBase,
          borderRight: RB2_ROLE.rule,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'stretch',
          paddingTop: 6,
          gap: 2,
          overflowY: 'auto',
        }}
      >
        {items.map((item) => {
          const disabled = groupDisabled(item);
          const isActive = !disabled && activeTop?.id === item.id;
          return (
            <UnstyledButton
              key={item.id}
              data-testid={`rb2-rail-${item.id}`}
              onClick={() => {
                if (disabled) return;
                if (isActive) onOpenChange(null);
                else openItem(item);
              }}
              aria-pressed={isActive}
              disabled={disabled}
              title={disabled ? NEEDS_ROUTE_HINT : undefined}
              style={{
                position: 'relative',
                minHeight: 52,
                padding: '6px 2px',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 3,
                borderRadius: 0,
                // The open item is a filled accent block, like the active
                // tab in the app header.
                borderLeft: `3px solid ${isActive ? RB2_ROLE.accent : 'transparent'}`,
                backgroundColor: isActive ? RB2_ROLE.accent : 'transparent',
                color: disabled ? RB2.textDisabled : isActive ? RB2_ROLE.onAccent : RB2.textPrimary,
                cursor: disabled ? 'not-allowed' : 'pointer',
              }}
            >
              <Box style={{ position: 'relative', display: 'flex', lineHeight: 0 }}>
                {item.icon}
                {item.badge != null && item.badge > 0 && <Badge count={item.badge} corner />}
              </Box>
              <Text
                component="span"
                style={{
                  fontFamily: RB2_FONT.body,
                  fontSize: 11,
                  fontWeight: isActive ? 700 : 600,
                  lineHeight: 1.15,
                  textAlign: 'center',
                  color: 'inherit',
                  maxWidth: railWidth - 6,
                  overflowWrap: 'anywhere',
                }}
              >
                {item.label}
              </Text>
            </UnstyledButton>
          );
        })}
      </Box>

      {/* Flyout panel */}
      {activeTop && shown?.panel && (
        <Box
          data-testid="rb2-rail-flyout"
          data-floating={floating || undefined}
          data-panel={shown.id}
          style={{
            width: panelWidth,
            flexShrink: 0,
            height: '100%',
            ...(floating ? { position: 'absolute', top: 0, left: railWidth } : null),
            backgroundColor: RB2.bgBase,
            borderRight: RB2_ROLE.rule,
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          <Box
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '8px 6px 8px 12px',
              borderBottom: activeTop.children ? undefined : `1px solid ${RB2.border}`,
              flexShrink: 0,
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
              }}
            >
              {activeTop.label}
            </Text>
            <UnstyledButton
              data-testid="rb2-rail-flyout-close"
              onClick={() => onOpenChange(null)}
              aria-label={`Close ${activeTop.label}`}
              style={{
                width: 32,
                height: 32,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <X size={16} color={RB2.textTertiary} />
            </UnstyledButton>
          </Box>
          {activeTop.children && (
            <Box
              role="tablist"
              aria-label={activeTop.label}
              style={{
                display: 'flex',
                flexShrink: 0,
                padding: '0 8px',
                gap: 2,
                borderBottom: `1px solid ${RB2.border}`,
              }}
            >
              {activeTop.children.map((child) => {
                const selected = child.id === shown.id;
                const tab = (
                  <UnstyledButton
                    key={child.id}
                    role="tab"
                    data-testid={`rb2-rail-tab-${child.id}`}
                    aria-selected={selected}
                    disabled={child.disabled}
                    onClick={() => {
                      if (!child.disabled && !selected) onOpenChange(child.id);
                    }}
                    style={{
                      flex: '1 1 0',
                      minWidth: 0,
                      height: 34,
                      padding: '0 4px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 4,
                      marginBottom: -1,
                      borderBottom: `2px solid ${selected ? RB2.teal : 'transparent'}`,
                      fontFamily: RB2_FONT.body,
                      fontSize: 12,
                      fontWeight: selected ? 700 : 500,
                      color: child.disabled
                        ? RB2.textDisabled
                        : selected
                          ? RB2.textPrimary
                          : RB2.textSecondary,
                      cursor: child.disabled ? 'not-allowed' : 'pointer',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    <Text
                      component="span"
                      style={{
                        font: 'inherit',
                        color: 'inherit',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      {child.label}
                    </Text>
                    {child.badge != null && child.badge > 0 && <Badge count={child.badge} />}
                  </UnstyledButton>
                );
                return child.disabled ? (
                  <Tooltip key={child.id} label={NEEDS_ROUTE_HINT} withinPortal>
                    <Box style={{ flex: '1 1 0', minWidth: 0, display: 'flex' }}>{tab}</Box>
                  </Tooltip>
                ) : (
                  tab
                );
              })}
            </Box>
          )}
          <Box role={activeTop.children ? 'tabpanel' : undefined} style={{ flex: 1, overflowY: 'auto', padding: 12 }}>
            {shown.panel}
          </Box>
        </Box>
      )}
    </Box>
  );
}

function Badge({ count, corner = false }: { count: number; corner?: boolean }) {
  return (
    <Box
      component="span"
      style={{
        ...(corner ? { position: 'absolute', top: -6, right: -10 } : null),
        minWidth: 14,
        height: 14,
        padding: '0 3px',
        backgroundColor: RB2.teal,
        color: RB2_ROLE.onInk,
        borderRadius: 0,
        fontFamily: RB2_FONT.mono,
        fontSize: 9,
        fontWeight: 700,
        lineHeight: '14px',
        textAlign: 'center',
      }}
    >
      {count}
    </Box>
  );
}

export default ControlRail;
