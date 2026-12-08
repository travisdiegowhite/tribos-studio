/**
 * MobileEditBar — Route Builder 2.0's one-row editing bar for phones.
 *
 * The desktop EditToolbar is a row of ten icon buttons with hover tooltips.
 * On a phone those tooltips never show and the row didn't fit: the buttons
 * were squeezed to 18px and the rider couldn't tell freehand from
 * snap-to-roads. This bar keeps the two things done constantly (undo, redo),
 * puts the drawing mode in words on a chip — magenta when it's freehand —
 * and moves the rest into a labelled ⋯ menu.
 *
 * The mode chip merges the snap toggle and the routing profile: pick a
 * profile to snap to roads with it, or Freehand for straight lines.
 */

import { Box, Menu, Text, UnstyledButton } from '@mantine/core';
import {
  ArrowUUpLeft,
  ArrowUUpRight,
  ArrowsLeftRight,
  ArrowUDownLeft,
  ArrowsInLineHorizontal,
  CaretDown,
  Check,
  DotsThree,
  Pencil,
  RoadHorizon,
  Ruler,
  Scissors,
  TrafficSignal,
  Trash,
} from '@phosphor-icons/react';
import { RB2, RB2_FONT } from './brand';
import { ROUTE_PROFILE_OPTIONS, RUN_ROUTE_PROFILE_OPTIONS } from './EditToolbar';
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
}

const cardStyle: React.CSSProperties = {
  backgroundColor: RB2.cardBg,
  border: `1px solid ${RB2.border}`,
  boxShadow: RB2.shadowCard,
  // The bar spans the map; only its controls take taps.
  pointerEvents: 'auto',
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
}: MobileEditBarProps) {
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

  return (
    <Box
      data-testid="rb2-mobile-edit-bar"
      style={{ display: 'flex', alignItems: 'stretch', gap: 6, width: '100%', pointerEvents: 'none' }}
    >
      <Box style={{ ...cardStyle, display: 'flex', flexShrink: 0 }}>
        <IconButton label="Undo" testid="rb2-undo-button" disabled={!canUndo} onClick={onUndo}>
          <ArrowUUpLeft size={20} />
        </IconButton>
        <Box style={{ width: 1, backgroundColor: RB2.border }} />
        <IconButton label="Redo" testid="rb2-redo-button" disabled={!canRedo} onClick={onRedo}>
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
              height: 44,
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
              style={{
                fontFamily: RB2_FONT.mono,
                fontSize: 12,
                fontWeight: 700,
                letterSpacing: '0.06em',
                textTransform: 'uppercase',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                color: 'inherit',
              }}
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

      <Box style={{ flex: 1 }} />

      <Menu position="bottom-end" withinPortal shadow="md" radius={0} width={240}>
        <Menu.Target>
          <UnstyledButton
            data-testid="rb2-more-menu"
            aria-label="More route tools"
            style={{
              ...cardStyle,
              width: 44,
              height: 44,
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
            Clear route
          </Menu.Item>
        </Menu.Dropdown>
      </Menu>
    </Box>
  );
}

function IconButton({
  label,
  testid,
  disabled,
  onClick,
  children,
}: {
  label: string;
  testid: string;
  disabled: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <UnstyledButton
      data-testid={testid}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      style={{
        width: 44,
        height: 44,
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
}

export default MobileEditBar;
