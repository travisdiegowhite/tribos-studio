import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { PoweredByStrava } from '../StravaBranding';
import { theme } from '../../theme';

describe('PoweredByStrava contrast', () => {
  it('renders Strava orange on light scheme even when variant="light" is passed', () => {
    render(
      <MantineProvider forceColorScheme="light">
        <PoweredByStrava variant="light" />
      </MantineProvider>,
    );
    const label = screen.getByText('STRAVA');
    expect(label.style.color).toBe('rgb(252, 76, 2)');
  });

  it('renders white on dark scheme', () => {
    render(
      <MantineProvider forceColorScheme="dark">
        <PoweredByStrava variant="dark" />
      </MantineProvider>,
    );
    const label = screen.getByText('STRAVA');
    expect(label.style.color).toBe('rgb(255, 255, 255)');
  });
});

describe('theme filled button contrast', () => {
  it('assigns scheme-aware --tribos-on-ink text for filled dark and gray buttons', () => {
    const resolver = theme.variantColorResolver!;
    const darkResolved = resolver({ color: 'dark', theme: theme as never, variant: 'filled' });
    const grayResolved = resolver({ color: 'gray', theme: theme as never, variant: 'filled' });
    expect(darkResolved.color).toBe('var(--tribos-on-ink)');
    expect(grayResolved.color).toBe('var(--tribos-on-ink)');
  });
});
