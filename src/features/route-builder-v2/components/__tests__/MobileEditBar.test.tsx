import { render, screen, fireEvent } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { describe, it, expect, vi } from 'vitest';
import { MobileEditBar, type MobileEditBarProps } from '../MobileEditBar';

function renderBar(props: Partial<MobileEditBarProps> = {}) {
  const all: MobileEditBarProps = {
    canUndo: true,
    canRedo: false,
    onUndo: vi.fn(),
    onRedo: vi.fn(),
    snapEnabled: true,
    onSetSnap: vi.fn(),
    routeProfile: 'road',
    onChangeProfile: vi.fn(),
    onReverse: vi.fn(),
    canReverse: true,
    onCloseLoop: vi.fn(),
    canCloseLoop: false,
    onOutAndBack: vi.fn(),
    canOutAndBack: true,
    unitsImperial: true,
    onToggleUnits: vi.fn(),
    onClear: vi.fn(),
    canClear: true,
    ...props,
  };
  render(
    <MantineProvider>
      <MobileEditBar {...all} />
    </MantineProvider>,
  );
  return all;
}

describe('MobileEditBar', () => {
  it('names the routing profile on the mode chip while snapping', () => {
    renderBar({ routeProfile: 'gravel' });
    const chip = screen.getByTestId('rb2-mode-chip');
    expect(chip).toHaveTextContent('Gravel');
    expect(chip).toHaveAttribute('data-mode', 'snap');
  });

  it('says FREEHAND on the chip, in words, while drawing freehand', () => {
    renderBar({ snapEnabled: false });
    const chip = screen.getByTestId('rb2-mode-chip');
    expect(chip).toHaveTextContent('Freehand');
    expect(chip).toHaveAttribute('data-mode', 'freehand');
    expect(chip).toHaveAccessibleName(/freehand/i);
  });

  it('picking a profile from freehand turns snapping back on with that profile', async () => {
    const p = renderBar({ snapEnabled: false, routeProfile: 'road' });
    fireEvent.click(screen.getByTestId('rb2-mode-chip'));
    fireEvent.click(await screen.findByTestId('rb2-mode-profile-gravel'));
    expect(p.onSetSnap).toHaveBeenCalledWith(true);
    expect(p.onChangeProfile).toHaveBeenCalledWith('gravel');
  });

  it('picking the current profile from freehand only turns snapping on', async () => {
    const p = renderBar({ snapEnabled: false, routeProfile: 'road' });
    fireEvent.click(screen.getByTestId('rb2-mode-chip'));
    fireEvent.click(await screen.findByTestId('rb2-mode-profile-road'));
    expect(p.onSetSnap).toHaveBeenCalledWith(true);
    expect(p.onChangeProfile).not.toHaveBeenCalled();
  });

  it('Freehand in the mode menu switches snapping off', async () => {
    const p = renderBar();
    fireEvent.click(screen.getByTestId('rb2-mode-chip'));
    fireEvent.click(await screen.findByTestId('rb2-mode-freehand'));
    expect(p.onSetSnap).toHaveBeenCalledWith(false);
  });

  it('offers only run profiles for a run', async () => {
    renderBar({ routeProfile: 'run' });
    expect(screen.getByTestId('rb2-mode-chip')).toHaveTextContent('Road & Path');
    fireEvent.click(screen.getByTestId('rb2-mode-chip'));
    expect(await screen.findByTestId('rb2-mode-profile-trail_run')).toBeInTheDocument();
    expect(screen.queryByTestId('rb2-mode-profile-gravel')).not.toBeInTheDocument();
  });

  it('undo and redo are full-size buttons that respect their disabled state', () => {
    const p = renderBar();
    fireEvent.click(screen.getByTestId('rb2-undo-button'));
    fireEvent.click(screen.getByTestId('rb2-redo-button'));
    expect(p.onUndo).toHaveBeenCalledTimes(1);
    expect(p.onRedo).not.toHaveBeenCalled();
    expect(screen.getByTestId('rb2-undo-button').style.width).toBe('44px');
  });

  it('the ⋯ menu carries the rest, labelled', async () => {
    const p = renderBar({ onToggleStress: vi.fn(), stressActive: true });
    fireEvent.click(screen.getByTestId('rb2-more-menu'));
    fireEvent.click(await screen.findByTestId('rb2-more-reverse'));
    expect(p.onReverse).toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('rb2-more-menu'));
    expect(await screen.findByTestId('rb2-more-units')).toHaveTextContent('Use kilometres');
    expect(screen.getByTestId('rb2-more-close-loop')).toBeDisabled();
    expect(screen.getByTestId('rb2-more-traffic')).toBeInTheDocument();
    // No route → no clip item.
    expect(screen.queryByTestId('rb2-more-clip')).not.toBeInTheDocument();
    expect(screen.getByTestId('rb2-more-clear')).toHaveTextContent('Start over');
    fireEvent.click(screen.getByTestId('rb2-more-clear'));
    expect(p.onClear).toHaveBeenCalled();
  });

  describe('desktop', () => {
    it('has no ⋯ menu: Shape and Start over are on the bar, and the trailing slot follows', () => {
      renderBar({ variant: 'desktop', trailing: <div data-testid="trailing-slot" /> });
      expect(screen.queryByTestId('rb2-more-menu')).not.toBeInTheDocument();
      expect(screen.getByTestId('rb2-shape-menu')).toHaveTextContent('Shape');
      expect(screen.getByTestId('rb2-start-over')).toHaveTextContent('Start over');
      expect(screen.getByTestId('trailing-slot')).toBeInTheDocument();
    });

    it('Start over clears in one click', () => {
      const p = renderBar({ variant: 'desktop' });
      fireEvent.click(screen.getByRole('button', { name: /start over/i }));
      expect(p.onClear).toHaveBeenCalledTimes(1);
    });

    it('Start over is disabled with nothing on the map', () => {
      const p = renderBar({ variant: 'desktop', canClear: false });
      const button = screen.getByTestId('rb2-start-over');
      expect(button).toBeDisabled();
      fireEvent.click(button);
      expect(p.onClear).not.toHaveBeenCalled();
    });

    it('the Shape menu holds reverse, back to start, out and back and clip', async () => {
      const onToggleClipMode = vi.fn();
      const p = renderBar({ variant: 'desktop', onToggleClipMode });
      fireEvent.click(screen.getByTestId('rb2-shape-menu'));
      fireEvent.click(await screen.findByTestId('rb2-shape-reverse'));
      expect(p.onReverse).toHaveBeenCalled();

      fireEvent.click(screen.getByTestId('rb2-shape-menu'));
      expect(await screen.findByTestId('rb2-shape-close-loop')).toBeDisabled();
      fireEvent.click(screen.getByTestId('rb2-shape-out-and-back'));
      expect(p.onOutAndBack).toHaveBeenCalled();

      fireEvent.click(screen.getByTestId('rb2-shape-menu'));
      fireEvent.click(await screen.findByTestId('rb2-shape-clip'));
      expect(onToggleClipMode).toHaveBeenCalled();
    });

    it('the Shape menu is off when no shape tool applies', () => {
      renderBar({ variant: 'desktop', canReverse: false, canCloseLoop: false, canOutAndBack: false });
      expect(screen.getByTestId('rb2-shape-menu')).toBeDisabled();
    });

    it('units and traffic colouring are not on the desktop bar (they live in Layers)', () => {
      renderBar({ variant: 'desktop', onToggleStress: vi.fn() });
      expect(screen.queryByTestId('rb2-more-units')).not.toBeInTheDocument();
      expect(screen.queryByTestId('rb2-more-traffic')).not.toBeInTheDocument();
    });
  });
});
