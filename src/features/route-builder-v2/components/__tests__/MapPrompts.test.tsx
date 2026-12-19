import { render, screen, fireEvent } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter } from 'react-router-dom';
import { describe, it, expect, vi } from 'vitest';
import { EmptyState, FirstPointHint, NOTE_COLORS } from '../EmptyState';
import { RouteClearedToast } from '../RouteClearedToast';
import { UnitsToggle } from '../UnitsToggle';

function wrap(node: React.ReactNode) {
  return render(
    <MantineProvider>
      <MemoryRouter>{node}</MemoryRouter>
    </MantineProvider>,
  );
}

describe('EmptyState (the hand note)', () => {
  it('names both ways in and lets clicks through to the map', () => {
    wrap(<EmptyState />);
    const note = screen.getByTestId('rb2-empty-state');
    expect(note).toHaveTextContent(/click anywhere to start your route/i);
    expect(note).toHaveTextContent(/tell the coach/i);
    expect(note.style.pointerEvents).toBe('none');
    expect(screen.queryByTestId('rb2-empty-state-guest-note')).toBeNull();
  });

  it('gives guests the no-account line and a working link to /welcome', () => {
    wrap(<EmptyState isGuest />);
    expect(screen.getByTestId('rb2-empty-state-guest-note')).toHaveTextContent(/no account needed/i);
    const link = screen.getByRole('link', { name: /what is tribos/i });
    expect(link).toHaveAttribute('href', '/welcome');
    expect(link.style.pointerEvents).toBe('auto');
  });

  it('turns light over a dark map', () => {
    wrap(<EmptyState onDarkMap />);
    const note = screen.getByTestId('rb2-empty-state');
    expect(note).toHaveAttribute('data-on-dark-map', 'true');
    // A dark halo, as the dark map's own labels have (#1A1A1A).
    expect(NOTE_COLORS.dark.halo).toBe('#1A1A1A');
    expect(note.style.textShadow).toMatch(/1a1a1a|26, 26, 26/i);
  });
});

describe('FirstPointHint', () => {
  it('says what the next click does, without catching it', () => {
    wrap(<FirstPointHint />);
    const hint = screen.getByTestId('rb2-first-point-hint');
    expect(hint).toHaveTextContent(/start set/i);
    expect(hint).toHaveTextContent(/click the next point/i);
    expect(hint.style.pointerEvents).toBe('none');
  });
});

describe('RouteClearedToast', () => {
  it('says the route was cleared and offers Undo', () => {
    const onUndo = vi.fn();
    wrap(<RouteClearedToast onUndo={onUndo} />);
    expect(screen.getByRole('status')).toHaveTextContent('Route cleared');
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(onUndo).toHaveBeenCalledTimes(1);
  });

  it('gets a white edge over a dark map', () => {
    wrap(<RouteClearedToast onUndo={vi.fn()} onDarkMap />);
    expect(screen.getByTestId('rb2-route-cleared-toast').style.border).toMatch(/white|#fff|255, 255, 255/i);
  });
});

describe('UnitsToggle', () => {
  it('marks the current unit and switches on click', () => {
    const onChange = vi.fn();
    wrap(<UnitsToggle imperial onChange={onChange} />);
    expect(screen.getByTestId('rb2-units-mi')).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('rb2-units-km')).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(screen.getByTestId('rb2-units-km'));
    expect(onChange).toHaveBeenCalledWith(false);
  });
});
