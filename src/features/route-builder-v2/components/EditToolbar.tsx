/**
 * EditToolbar — Route Builder 2.0 undo / redo controls.
 *
 * A compact two-button group floated on the map. Backed by useRouteHistory,
 * so it steps through every kind of route change (map drag, AI edit,
 * generation, GPX import, clear) — not just one subsystem's edits. Buttons
 * disable at the ends of the history; keyboard shortcuts (⌘/Ctrl+Z, ⌘/Ctrl+
 * Shift+Z) are wired by the page.
 */

import { Box, Menu, Tooltip, UnstyledButton } from '@mantine/core';
import {
  ArrowUUpLeft,
  ArrowUUpRight,
  ArrowsLeftRight,
  ArrowUDownLeft,
  ArrowsInLineHorizontal,
  RoadHorizon,
  Pencil,
  Path,
  Scissors,
  Trash,
  Check,
} from '@phosphor-icons/react';
import { RB2, RB2_FONT } from './brand';
import { isRunProfile } from '../../../utils/runProfiles';

export const ROUTE_PROFILE_OPTIONS = [
  { value: 'road', label: 'Road' },
  { value: 'gravel', label: 'Gravel' },
  { value: 'mountain', label: 'Mountain' },
  { value: 'commuting', label: 'Commute' },
  { value: 'walking', label: 'Walking' },
] as const;

/** Shown instead while the route is a run (multisport phase 2). */
export const RUN_ROUTE_PROFILE_OPTIONS = [
  { value: 'run', label: 'Road & Path' },
  { value: 'trail_run', label: 'Trail' },
] as const;

export interface EditToolbarProps {
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  /** When provided, renders a reverse-route button after undo/redo. */
  onReverse?: () => void;
  canReverse?: boolean;
  /** When provided, renders a "back to start" (close-the-loop) button. */
  onCloseLoop?: () => void;
  canCloseLoop?: boolean;
  /** When provided, renders an "out and back" (ride back the same way) button. */
  onOutAndBack?: () => void;
  canOutAndBack?: boolean;
  /** When provided, renders a snap-to-roads ↔ freehand toggle. */
  onToggleSnap?: () => void;
  /** Whether road-snapping is currently on (drives the toggle icon). */
  snapEnabled?: boolean;
  /** When provided (with onChangeProfile), renders a routing-profile menu. */
  routeProfile?: string;
  onChangeProfile?: (profile: string) => void;
  /** When provided, renders a units toggle (MI/KM). */
  onToggleUnits?: () => void;
  /** Whether imperial units are currently active (drives the toggle label). */
  unitsImperial?: boolean;
  /** When provided, renders a "clip tangent" toggle button. */
  onToggleClipMode?: () => void;
  /** Whether clip mode is currently active (drives pressed styling). */
  clipMode?: boolean;
  /** When provided, renders an always-visible clear-route button. */
  onClear?: () => void;
  /** Whether there's anything to clear (disables the button when false). */
  canClear?: boolean;
  /** When provided, renders a TRAFFIC chip that colours the map by traffic stress. */
  onToggleStress?: () => void;
  /** Whether the traffic-stress overlay is currently shown (pressed styling). */
  stressActive?: boolean;
}

export function EditToolbar({
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onReverse,
  canReverse = false,
  onCloseLoop,
  canCloseLoop = false,
  onOutAndBack,
  canOutAndBack = false,
  onToggleSnap,
  snapEnabled = true,
  routeProfile = 'road',
  onChangeProfile,
  onToggleUnits,
  unitsImperial = false,
  onToggleClipMode,
  clipMode = false,
  onClear,
  canClear = false,
  onToggleStress,
  stressActive = false,
}: EditToolbarProps) {
  // The profile list follows the sport: a run never switches to a bike profile here.
  const profileOptions: ReadonlyArray<{ value: string; label: string }> = isRunProfile(routeProfile)
    ? RUN_ROUTE_PROFILE_OPTIONS
    : ROUTE_PROFILE_OPTIONS;
  const profileLabel =
    profileOptions.find((p) => p.value === routeProfile)?.label ?? profileOptions[0].label;
  return (
    <Box
      data-testid="rb2-edit-toolbar"
      style={{
        display: 'flex',
        backgroundColor: RB2.cardBg,
        border: `1px solid ${RB2.border}`,
        boxShadow: RB2.shadowCard,
      }}
    >
      <ToolbarButton
        label="Undo"
        shortcut="⌘Z"
        testid="rb2-undo-button"
        disabled={!canUndo}
        onClick={onUndo}
      >
        <ArrowUUpLeft size={18} />
      </ToolbarButton>
      <Box style={{ width: 1, backgroundColor: RB2.border }} />
      <ToolbarButton
        label="Redo"
        shortcut="⌘⇧Z"
        testid="rb2-redo-button"
        disabled={!canRedo}
        onClick={onRedo}
      >
        <ArrowUUpRight size={18} />
      </ToolbarButton>
      {onReverse && (
        <>
          <Box style={{ width: 1, backgroundColor: RB2.border }} />
          <ToolbarButton
            label="Reverse direction"
            shortcut="flip start/end"
            testid="rb2-reverse-button"
            disabled={!canReverse}
            onClick={onReverse}
          >
            <ArrowsLeftRight size={18} />
          </ToolbarButton>
        </>
      )}
      {onCloseLoop && (
        <>
          <Box style={{ width: 1, backgroundColor: RB2.border }} />
          <ToolbarButton
            label="Back to start"
            shortcut="close the loop"
            testid="rb2-close-loop-button"
            disabled={!canCloseLoop}
            onClick={onCloseLoop}
          >
            <ArrowUDownLeft size={18} />
          </ToolbarButton>
          {onOutAndBack && (
            <ToolbarButton
              label="Out and back"
              shortcut="ride back the same way"
              testid="rb2-out-and-back-button"
              disabled={!canOutAndBack}
              onClick={onOutAndBack}
            >
              <ArrowsInLineHorizontal size={18} />
            </ToolbarButton>
          )}
        </>
      )}
      {onToggleSnap && (
        <>
          <Box style={{ width: 1, backgroundColor: RB2.border }} />
          <ToolbarButton
            label={snapEnabled ? 'Snapping to roads' : 'Freehand drawing'}
            shortcut={snapEnabled ? 'switch to freehand' : 'switch to snap-to-roads'}
            testid="rb2-snap-toggle"
            disabled={false}
            onClick={onToggleSnap}
          >
            {snapEnabled ? <RoadHorizon size={18} /> : <Pencil size={18} />}
          </ToolbarButton>
        </>
      )}
      {onChangeProfile && snapEnabled && (
        <>
          <Box style={{ width: 1, backgroundColor: RB2.border }} />
          <Menu position="bottom" withinPortal shadow="md">
            <Menu.Target>
              <UnstyledButton
                data-testid="rb2-profile-menu"
                aria-label={`Routing profile: ${profileLabel}`}
                style={{
                  width: 38,
                  height: 34,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: RB2.textSecondary,
                  cursor: 'pointer',
                }}
              >
                <Path size={18} />
              </UnstyledButton>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Label>Routing profile</Menu.Label>
              {profileOptions.map((p) => (
                <Menu.Item
                  key={p.value}
                  data-testid={`rb2-profile-${p.value}`}
                  leftSection={
                    p.value === routeProfile ? <Check size={14} /> : <Box style={{ width: 14 }} />
                  }
                  onClick={() => onChangeProfile(p.value)}
                >
                  {p.label}
                </Menu.Item>
              ))}
            </Menu.Dropdown>
          </Menu>
        </>
      )}
      {onToggleUnits && (
        <>
          <Box style={{ width: 1, backgroundColor: RB2.border }} />
          <ToolbarButton
            label={`Units: ${unitsImperial ? 'miles' : 'kilometers'}`}
            shortcut={`switch to ${unitsImperial ? 'km' : 'mi'}`}
            testid="rb2-units-toggle"
            disabled={false}
            onClick={onToggleUnits}
          >
            <span
              style={{
                fontFamily: RB2_FONT.mono,
                fontSize: 11,
                fontWeight: 600,
                letterSpacing: '0.06em',
              }}
            >
              {unitsImperial ? 'MI' : 'KM'}
            </span>
          </ToolbarButton>
        </>
      )}
      {onToggleClipMode && (
        <>
          <Box style={{ width: 1, backgroundColor: RB2.border }} />
          <ToolbarButton
            label={clipMode ? 'Clipping tangents — click a spur' : 'Clip tangent'}
            shortcut={clipMode ? 'click a spur to remove it' : 'remove out-and-back spurs'}
            testid="rb2-clip-toggle"
            disabled={false}
            onClick={onToggleClipMode}
            active={clipMode}
          >
            <Scissors size={18} />
          </ToolbarButton>
        </>
      )}
      {onToggleStress && (
        <>
          <Box style={{ width: 1, backgroundColor: RB2.border }} />
          <ToolbarButton
            label={stressActive ? 'Traffic stress shown' : 'Show traffic stress'}
            shortcut={stressActive ? 'back to the plain line' : 'colour the route by how busy each road is'}
            testid="rb2-stress-toggle"
            disabled={false}
            onClick={onToggleStress}
            active={stressActive}
            wide
          >
            <span
              style={{
                fontFamily: RB2_FONT.mono,
                fontSize: 11,
                fontWeight: 600,
                letterSpacing: '0.06em',
              }}
            >
              TRAFFIC
            </span>
          </ToolbarButton>
        </>
      )}
      {onClear && (
        <>
          <Box style={{ width: 1, backgroundColor: RB2.border }} />
          <ToolbarButton
            label="Clear route"
            shortcut="wipe the map"
            testid="rb2-clear-button"
            disabled={!canClear}
            onClick={onClear}
            danger
          >
            <Trash size={18} />
          </ToolbarButton>
        </>
      )}
    </Box>
  );
}

function ToolbarButton({
  label,
  shortcut,
  testid,
  disabled,
  onClick,
  children,
  danger = false,
  active = false,
  wide = false,
}: {
  label: string;
  shortcut: string;
  testid: string;
  disabled: boolean;
  onClick: () => void;
  children: React.ReactNode;
  danger?: boolean;
  active?: boolean;
  /** Text chips need more than the 38px icon slot. */
  wide?: boolean;
}) {
  const color = disabled
    ? RB2.textDisabled
    : active
      ? RB2.teal
      : danger
        ? RB2.coral
        : RB2.textSecondary;
  return (
    <Tooltip label={`${label} (${shortcut})`} position="bottom" withinPortal disabled={disabled}>
      <UnstyledButton
        data-testid={testid}
        onClick={onClick}
        disabled={disabled}
        aria-label={label}
        aria-pressed={active}
        style={{
          width: wide ? undefined : 38,
          padding: wide ? '0 10px' : undefined,
          height: 34,
          // Never squeeze a button to fit: the row scrolls instead.
          flexShrink: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color,
          backgroundColor: active ? RB2.bgSecondary : undefined,
          cursor: disabled ? 'default' : 'pointer',
        }}
      >
        {children}
      </UnstyledButton>
    </Tooltip>
  );
}

export default EditToolbar;
