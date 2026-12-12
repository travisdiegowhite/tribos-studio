import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { describe, expect, it, vi } from 'vitest';
import { CORRECTION_COPY, RoadCorrectionControls, asksForShoulder, savedMessage } from '../RoadCorrectionControls';

function renderControls(props: Partial<React.ComponentProps<typeof RoadCorrectionControls>> = {}) {
  const all = {
    osmStatus: 'found' as 'loading' | 'found' | 'none' | 'error',
    signedIn: true,
    own: null,
    onReport: vi.fn().mockResolvedValue({ agreeing: 1, threshold: 3 }),
    onWithdraw: vi.fn().mockResolvedValue(undefined),
    onSignIn: vi.fn(),
    ...props,
  };
  render(
    <MantineProvider>
      <RoadCorrectionControls {...all} />
    </MantineProvider>,
  );
  return all;
}

describe('savedMessage', () => {
  it('counts down to the 3-rider threshold', () => {
    expect(savedMessage(1, 3)).toMatch(/once 2 more riders agree/);
    expect(savedMessage(2, 3)).toMatch(/once one more rider agrees/);
    expect(savedMessage(3, 3)).toMatch(/everyone sees this now/);
  });

  it('copy has no absolutes', () => {
    const ABSOLUTES = /\b(never|always|guarantee[sd]?|guaranteed)\b/i;
    for (const s of [...Object.values(CORRECTION_COPY), savedMessage(1, 3), savedMessage(2, 3), savedMessage(3, 3)]) {
      expect(s).not.toMatch(ABSOLUTES);
    }
  });
});

describe('RoadCorrectionControls', () => {
  it('reports a surface and offers undo', async () => {
    const p = renderControls();
    fireEvent.click(screen.getByTestId('rb2-correct-surface-gravel'));
    await waitFor(() => expect(screen.getByTestId('rb2-road-corrections-message')).toHaveTextContent('2 more riders'));
    expect(p.onReport).toHaveBeenCalledWith('surface', 'gravel');
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(p.onWithdraw).toHaveBeenCalledWith('surface'));
  });

  it('asks about the shoulder on ride roads only', async () => {
    renderControls();
    expect(screen.queryByTestId('rb2-correct-shoulder-yes')).toBeNull();
    cleanup();
    const p = renderControls({
      showShoulder: true,
      own: { surface: null, surfaceSource: null, felt: null, feltSource: null, shoulder: 'no', shoulderSource: 'own' },
    });
    expect(screen.getByTestId('rb2-correct-shoulder-no')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByTestId('rb2-correct-shoulder-yes'));
    await waitFor(() => expect(p.onReport).toHaveBeenCalledWith('shoulder', 'yes'));
    expect(screen.getByRole('button', { name: 'Has a rideable shoulder' })).toBeInTheDocument();
  });

  it('asks about the shoulder first on a fast road with none mapped, until the rider answers', () => {
    const p = renderControls({ showShoulder: true, shoulderAsk: true });
    const ask = screen.getByTestId('rb2-road-corrections-shoulder-ask');
    expect(ask).toHaveTextContent(CORRECTION_COPY.shoulderAsk);
    expect(ask).toContainElement(screen.getByTestId('rb2-correct-shoulder-yes'));
    fireEvent.click(screen.getByTestId('rb2-correct-shoulder-yes'));
    expect(p.onReport).toHaveBeenCalledWith('shoulder', 'yes');
    cleanup();
    renderControls({
      showShoulder: true,
      shoulderAsk: true,
      own: { surface: null, surfaceSource: null, felt: null, feltSource: null, shoulder: 'yes', shoulderSource: 'own' },
    });
    expect(screen.queryByTestId('rb2-road-corrections-shoulder-ask')).toBeNull();
    expect(screen.getByTestId('rb2-correct-shoulder-yes')).toHaveAttribute('aria-pressed', 'true');
  });

  it('asks only where no bike space is mapped and the road rates 4 or 5', () => {
    expect(asksForShoulder({ cls: 5, bikeSpace: 'unmapped' })).toBe(true);
    expect(asksForShoulder({ cls: 4, bikeSpace: 'unmapped' })).toBe(true);
    expect(asksForShoulder({ cls: 3, bikeSpace: 'unmapped' })).toBe(false);
    expect(asksForShoulder({ cls: 5, bikeSpace: 'tagged' })).toBe(false);
    expect(asksForShoulder({ cls: 4, bikeSpace: 'likely' })).toBe(false);
    expect(asksForShoulder({ cls: 'X', bikeSpace: 'unmapped' })).toBe(false);
    expect(asksForShoulder(null)).toBe(false);
  });

  it('asks a guest to sign in instead of reporting', () => {
    const p = renderControls({ signedIn: false });
    fireEvent.click(screen.getByTestId('rb2-correct-felt-harder'));
    expect(p.onSignIn).toHaveBeenCalled();
    expect(p.onReport).not.toHaveBeenCalled();
    expect(screen.getByTestId('rb2-road-corrections-signin')).toBeInTheDocument();
  });

  it('marks the rider’s own current answer', () => {
    renderControls({ own: { surface: 'paved', surfaceSource: 'own', felt: 'harder', feltSource: 'consensus' } });
    expect(screen.getByTestId('rb2-correct-surface-paved')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('rb2-correct-felt-harder')).toHaveAttribute('aria-pressed', 'false');
  });

  it('says so when the road can’t be identified, and on a failed save', async () => {
    renderControls({ osmStatus: 'none' });
    expect(screen.getByTestId('rb2-road-corrections')).toHaveTextContent('Couldn’t identify this road');
  });

  it('shows a failure message', async () => {
    renderControls({ onReport: vi.fn().mockRejectedValue(new Error('x')) });
    fireEvent.click(screen.getByTestId('rb2-correct-felt-easier'));
    await waitFor(() => expect(screen.getByTestId('rb2-road-corrections-message')).toHaveTextContent('didn’t save'));
  });

  it('says OpenStreetMap did not answer and offers a retry', () => {
    const onRetryLookup = vi.fn();
    renderControls({ osmStatus: 'error', onRetryLookup });
    expect(screen.getByText(CORRECTION_COPY.unreachable)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('rb2-road-corrections-retry'));
    expect(onRetryLookup).toHaveBeenCalled();
    expect(screen.queryByText(CORRECTION_COPY.unidentified)).toBeNull();
  });

  it('names each felt answer against what was shown, and sizes chips to 28px', () => {
    renderControls();
    expect(screen.getByRole('button', { name: 'Easier than shown' })).toBe(screen.getByTestId('rb2-correct-felt-easier'));
    expect(screen.getByRole('button', { name: 'Harder than shown' })).toHaveTextContent('Harder');
    expect(screen.getByTestId('rb2-correct-surface-gravel').style.minHeight).toBe('28px');
  });
});
