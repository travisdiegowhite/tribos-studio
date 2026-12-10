import { fireEvent, render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { describe, expect, it, vi } from 'vitest';
import { ComfortLevelPicker } from '../ComfortLevelPicker';

function renderPicker(level: 1 | 2 | 3 | 4 | 5, onChange = vi.fn()) {
  render(
    <MantineProvider>
      <ComfortLevelPicker level={level} onChange={onChange} />
    </MantineProvider>,
  );
  return onChange;
}

describe('ComfortLevelPicker', () => {
  it('shows the five levels and what the current one means', () => {
    renderPicker(3);
    for (const name of ['Calm', 'Easy', 'Steady', 'Confident', 'Direct']) expect(screen.getByText(name)).toBeInTheDocument();
    expect(screen.getByTestId('rb2-comfort-picker-headline')).toHaveTextContent('Comfort 3 · Busier roads are fine');
  });

  it('reports a new level, and not the one already chosen', () => {
    const onChange = renderPicker(3);
    fireEvent.click(screen.getByText('Easy'));
    expect(onChange).toHaveBeenCalledWith(2);
    onChange.mockClear();
    fireEvent.click(screen.getByText('Steady'));
    expect(onChange).not.toHaveBeenCalled();
  });
});
