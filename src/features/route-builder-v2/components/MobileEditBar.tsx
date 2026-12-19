/**
 * MobileEditBar — Route Builder 2.0's one-row editing bar (phone and desktop).
 *
 * It replaced EditToolbar, a row of ten icon buttons with hover tooltips.
 * On a phone those tooltips never show and the row didn't fit: the buttons
 * were squeezed to 18px and the rider couldn't tell freehand from
 * snap-to-roads. This bar keeps the two things done constantly (undo, redo),
 * puts the drawing mode in words on a chip — magenta when it's freehand —
 * and moves the rest into a labelled ⋯ menu.
 *
 * The mode chip merges the snap toggle and the routing profile: pick a
 * profile to snap to roads with it, or Freehand for straight lines.
 *
 * Desktop uses the same bar (`variant="desktop"`, 2026-12): 36px controls
 * with shortcut tooltips and the route's summary (`trailing`) on the right.
 * It replaced a column of an icon toolbar, a hint and the stats card that
 * covered the top-left of the map.
 *
 * On desktop the ⋯ menu is gone (2026-12): riders couldn't find Clear route
 * at the bottom of it. The shape tools have their own labelled Shape menu,
 * and Start over is a button. Colour by traffic was a copy of the Layers
 * panel's Traffic switch, and miles/km moved to the Layers panel. Phones
 * keep the ⋯ menu, where there's no room for more buttons.
 */

import type { ReactNode } from 'react';
import { Box, Menu, Text, Tooltip, UnstyledButton } from '@mantine/core';
import {
  ArrowUUpLeft,
  ArrowUUpRight,
  ArrowsLeftRight,
  ArrowUDownLeft,
  ArrowsInLineHorizontal,
  CaretDown,
  Check,
  DotsThree,
  Path,
  Pencil,
  RoadHorizon,
  Ruler,
  Scissors,
  TrafficSignal,
  Trash,
} from '@phosphor-icons/react';
import { RB2, RB2_FONT, RB2_ROLE } from './brand';
import { ROUTE_PROFILE_OPTIONS, RUN_ROUTE_PROFILE_OPTIONS } from './routeProfileOptions';
import { isRunProfile } from '../../../utils/runProfiles';

/** Signal fill for the freehand chip; text on it comes from the theme. */
const SIGNAL = 'var(--color-signal, #FF3DB8)';
const ON_SIGNAL = 'var(--tribos-on-signal, #0A0A14)';

export interface MobileEditBarProps {
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  snapEnabled: boolean;
  onSetSnap: (snap: boolean) => void;
  routeProfile: string;
  onChangeProfile: (profile: string) => void;
  onReverse: () => void;
  canReverse: boolean;
  onCloseLoop: () => void;
  canCloseLoop: boolean;
  onOutAndBack: () => void;
  canOutAndBack: boolean;
  /** Omitted when there's no route to clip. */
  onToggleClipMode?: () => void;
  clipMode?: boolean;
  /** Omitted when there's no route to colour. */
  onToggleStress?: () => void;
  stressActive?: boolean;
  unitsImperial: boolean;
  onToggleUnits: () => void;
  onClear: () => void;
  canClear: boolean;
  /** 'desktop': smaller controls, shortcut tooltips, and the Shape menu and Start over in place of ⋯. */
  variant?: 'phone' | 'desktop';
  /** Desktop: shown at the bar's right end (the route's stats and Save). */
  trailing?: ReactNode;
}

const cardStyle: React.CSSProperties = {
  backgroundColor: RB2.cardBg,
  // Flat with an ink edge: the design system has no shadows, and the edge
  // holds the controls apart from any basemap.
  border: RB2_ROLE.edge,
  // The bar spans the map; only its controls take taps.
  pointerEvents: 'auto',
};

const chipText: React.CSSProperties = {
  fontFamily: RB2_FONT.mono,
  fontSize: 12,
  fontWeight: 700,
  letterSpacing: '0.06em',
  textTransform: 'uppercase',
  whiteSpace: 'nowrap',
  color: 'inherit',
};

export function MobileEditBar({
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  snapEnabled,
  onSetSnap,
  routeProfile,
  onChangeProfile,
  onReverse,
  canReverse,
  onCloseLoop,
  canCloseLoop,
  onOutAndBack,
  canOutAndBack,
  onToggleClipMode,
  clipMode = false,
  onToggleStress,
  stressActive = false,
  unitsImperial,
  onToggleUnits,
  onClear,
  canClear,
  variant = 'phone',
  trailing,
}: MobileEditBarProps) {
  const desktop = variant === 'desktop';
  const size = desktop ? 36 : 44;
  const profileOptions: ReadonlyArray<{ value: string; label: string }> = isRunProfile(routeProfile)
    ? RUN_ROUTE_PROFILE_OPTIONS
    : ROUTE_PROFILE_OPTIONS;
  const profileLabel =
    profileOptions.find((p) => p.value === routeProfile)?.label ?? profileOptions[0].label;
  const freehand = !snapEnabled;

  const pickProfile = (value: string) => {
    if (freehand) onSetSnap(true);
    if (value !== routeProfile) onChangeProfile(value);
  };

  const moreMenu = (
    <Menu position={desktop ? 'bottom-start' : 'bottom-end'} withinPortal shadow="md" radius={0} width={240}>
      <Menu.Target>
        <UnstyledButton
          data-testid="rb2-more-menu"
          aria-label="More route tools"
          style={{
            ...cardStyle,
            width: size,
            height: size,
            flexShrink: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: RB2.textPrimary,
          }}
        >
          <DotsThree size={22} weight="bold" />
        </UnstyledButton>
      </Menu.Target>
      <Menu.Dropdown>
        <Menu.Item
          data-testid="rb2-more-reverse"
          leftSection={<ArrowsLeftRight size={16} />}
          disabled={!canReverse}
          onClick={onReverse}
        >
          Reverse direction
        </Menu.Item>
        <Menu.Item
          data-testid="rb2-more-close-loop"
          leftSection={<ArrowUDownLeft size={16} />}
          disabled={!canCloseLoop}
          onClick={onCloseLoop}
        >
          Back to start
        </Menu.Item>
        <Menu.Item
          data-testid="rb2-more-out-and-back"
          leftSection={<ArrowsInLineHorizontal size={16} />}
          disabled={!canOutAndBack}
          onClick={onOutAndBack}
        >
          Out and back
        </Menu.Item>
        {(onToggleClipMode || onToggleStress) && <Menu.Divider />}
        {onToggleClipMode && (
          <Menu.Item
            data-testid="rb2-more-clip"
            leftSection={<Scissors size={16} />}
            rightSection={clipMode ? <Check size={14} /> : null}
            onClick={onToggleClipMode}
          >
            Clip a spur
          </Menu.Item>
        )}
        {onToggleStress && (
          <Menu.Item
            data-testid="rb2-more-traffic"
            leftSection={<TrafficSignal size={16} />}
            rightSection={stressActive ? <Check size={14} /> : null}
            onClick={onToggleStress}
          >
            Colour by traffic
          </Menu.Item>
        )}
        <Menu.Item
          data-testid="rb2-more-units"
          leftSection={<Ruler size={16} />}
          onClick={onToggleUnits}
        >
          {unitsImperial ? 'Use kilometres' : 'Use miles'}
        </Menu.Item>
        <Menu.Divider />
        <Menu.Item
          data-testid="rb2-more-clear"
          leftSection={<Trash size={16} />}
          disabled={!canClear}
          onClick={onClear}
          style={{ color: canClear ? RB2.coral : undefined }}
        >
          Start over
        </Menu.Item>
      </Menu.Dropdown>
    </Menu>
  );

  // Desktop: the shape tools under a labelled menu…
  const shapeAvailable = canReverse || canCloseLoop || canOutAndBack || !!onToggleClipMode;
  const shapeMenu = (
    <Menu position="bottom-start" withinPortal radius={0} width={240}>
      <Menu.Target>
        <UnstyledButton
          data-testid="rb2-shape-menu"
          aria-label="Shape the route"
          disabled={!shapeAvailable}
          style={{
            ...cardStyle,
            height: size,
            padding: '0 8px',
            flexShrink: 0,
            display: 'flex',
            alignItems: 'center',
            gap: 4,
            color: shapeAvailable ? RB2.textPrimary : RB2.textDisabled,
            cursor: shapeAvailable ? 'pointer' : 'not-allowed',
          }}
        >
          <Path size={16} />
          <Text component="span" style={chipText}>
            Shape
          </Text>
          <CaretDown size={10} style={{ flexShrink: 0 }} />
        </UnstyledButton>
      </Menu.Target>
      <Menu.Dropdown style={{ border: RB2_ROLE.edge }}>
        <Menu.Label>Shape the route</Menu.Label>
        <Menu.Item
          data-testid="rb2-shape-reverse"
          leftSection={<ArrowsLeftRight size={16} />}
          disabled={!canReverse}
          onClick={onReverse}
        >
          Reverse direction
        </Menu.Item>
        <Menu.Item
          data-testid="rb2-shape-close-loop"
          leftSection={<ArrowUDownLeft size={16} />}
          disabled={!canCloseLoop}
          onClick={onCloseLoop}
        >
          Back to start
        </Menu.Item>
        <Menu.Item
          data-testid="rb2-shape-out-and-back"
          leftSection={<ArrowsInLineHorizontal size={16} />}
          disabled={!canOutAndBack}
          onClick={onOutAndBack}
        >
          Out and back
        </Menu.Item>
        {onToggleClipMode && (
          <>
            <Menu.Divider />
            <Menu.Item
              data-testid="rb2-shape-clip"
              leftSection={<Scissors size={16} />}
              rightSection={clipMode ? <Check size={14} /> : null}
              onClick={onToggleClipMode}
            >
              Clip a spur
            </Menu.Item>
          </>
        )}
      </Menu.Dropdown>
    </Menu>
  );

  // …and Start over, always in view. Clearing is one undo step
  // (useRouteHistory watches the store), and the page offers that undo.
  const startOver = (
    <Tooltip label="Clear the route and start again — you can undo it" position="bottom" withinPortal disabled={!canClear}>
      <UnstyledButton
        data-testid="rb2-start-over"
        aria-label="Start over: clear the route"
        disabled={!canClear}
        onClick={onClear}
        style={{
          ...cardStyle,
          height: size,
          padding: '0 8px',
          flexShrink: 0,
          display: 'flex',
          alignItems: 'center',
          gap: 4,
          color: canClear ? RB2.textPrimary : RB2.textDisabled,
          cursor: canClear ? 'pointer' : 'not-allowed',
        }}
      >
        <Trash size={16} />
        <Text component="span" style={chipText}>
          Start over
        </Text>
      </UnstyledButton>
    </Tooltip>
  );

  return (
    <Box
      data-testid={desktop ? 'rb2-desktop-edit-bar' : 'rb2-mobile-edit-bar'}
      style={{
        display: 'flex',
        alignItems: 'stretch',
        gap: 6,
        width: '100%',
        pointerEvents: 'none',
        // Desktop: the summary wraps under the tools rather than off the map.
        flexWrap: desktop ? 'wrap' : 'nowrap',
      }}
    >
      <Box style={{ ...cardStyle, display: 'flex', flexShrink: 0 }}>
        <IconButton
          label="Undo"
          shortcut={desktop ? '⌘Z' : undefined}
          size={size}
          testid="rb2-undo-button"
          disabled={!canUndo}
          onClick={onUndo}
        >
          <ArrowUUpLeft size={20} />
        </IconButton>
        <Box style={{ width: 1, backgroundColor: RB2.border }} />
        <IconButton
          label="Redo"
          shortcut={desktop ? '⌘⇧Z' : undefined}
          size={size}
          testid="rb2-redo-button"
          disabled={!canRedo}
          onClick={onRedo}
        >
          <ArrowUUpRight size={20} />
        </IconButton>
      </Box>

      <Menu position="bottom-start" withinPortal shadow="md" radius={0} width={240}>
        <Menu.Target>
          <UnstyledButton
            data-testid="rb2-mode-chip"
            data-mode={freehand ? 'freehand' : 'snap'}
            aria-label={
              freehand
                ? 'Drawing freehand: straight lines. Change drawing mode'
                : `Snapping to roads: ${profileLabel}. Change drawing mode`
            }
            style={{
              ...cardStyle,
              minWidth: 0,
              flex: '0 1 auto',
              height: size,
              padding: '0 10px',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              backgroundColor: freehand ? SIGNAL : RB2.cardBg,
              borderColor: freehand ? SIGNAL : RB2.border,
              color: freehand ? ON_SIGNAL : RB2.textPrimary,
            }}
          >
            {freehand ? <Pencil size={16} weight="bold" /> : <RoadHorizon size={16} />}
            <Text
              component="span"
              style={{ ...chipText, overflow: 'hidden', textOverflow: 'ellipsis' }}
            >
              {freehand ? 'Freehand' : profileLabel}
            </Text>
            <CaretDown size={12} style={{ flexShrink: 0 }} />
          </UnstyledButton>
        </Menu.Target>
        <Menu.Dropdown>
          <Menu.Label>Snap to roads</Menu.Label>
          {profileOptions.map((p) => (
            <Menu.Item
              key={p.value}
              data-testid={`rb2-mode-profile-${p.value}`}
              leftSection={
                !freehand && p.value === routeProfile ? <Check size={14} /> : <Box style={{ width: 14 }} />
              }
              onClick={() => pickProfile(p.value)}
            >
              {p.label}
            </Menu.Item>
          ))}
          <Menu.Divider />
          <Menu.Item
            data-testid="rb2-mode-freehand"
            leftSection={freehand ? <Check size={14} /> : <Box style={{ width: 14 }} />}
            onClick={() => {
              if (!freehand) onSetSnap(false);
            }}
          >
            Freehand — straight lines
          </Menu.Item>
        </Menu.Dropdown>
      </Menu>

      {desktop && shapeMenu}
      {desktop && startOver}
      {/* Pushes the last item right. Its negative margin takes back the
          extra gap an empty spacer adds, so the desktop bar stays on one
          row at 1280 px with the chat open. */}
      <Box style={{ flex: 1, minWidth: 0, marginLeft: -6 }} />
      {desktop ? trailing : moreMenu}
    </Box>
  );
}

function IconButton({
  label,
  shortcut,
  size = 44,
  testid,
  disabled,
  onClick,
  children,
}: {
  label: string;
  /** Desktop: named in a tooltip. */
  shortcut?: string;
  size?: number;
  testid: string;
  disabled: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  const button = (
    <UnstyledButton
      data-testid={testid}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      style={{
        width: size,
        height: size,
        flexShrink: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        color: disabled ? RB2.textDisabled : RB2.textPrimary,
      }}
    >
      {children}
    </UnstyledButton>
  );
  return shortcut ? (
    <Tooltip label={`${label} (${shortcut})`} position="bottom" withinPortal disabled={disabled}>
      {button}
    </Tooltip>
  ) : (
    button
  );
}

export default MobileEditBar;
