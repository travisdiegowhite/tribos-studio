import { render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { describe, it, expect } from 'vitest';
import { RB2DesktopLayout } from '../RB2DesktopLayout';

function renderLayout(props: Partial<Parameters<typeof RB2DesktopLayout>[0]> = {}) {
  return render(
    <MantineProvider>
      <RB2DesktopLayout
        left={<div>RAIL</div>}
        topBar={<div>TOP BAR</div>}
        mapArea={<div>MAP</div>}
        elevation={<div>ELEVATION</div>}
        chat={<div>CHAT</div>}
        {...props}
      />
    </MantineProvider>,
  );
}

describe('RB2DesktopLayout', () => {
  it('renders all region slots', () => {
    renderLayout();
    expect(screen.getByTestId('rb2-desktop-layout')).toBeInTheDocument();
    expect(screen.getByText('RAIL')).toBeInTheDocument();
    expect(screen.getByText('TOP BAR')).toBeInTheDocument();
    expect(screen.getByText('MAP')).toBeInTheDocument();
    expect(screen.getByText('ELEVATION')).toBeInTheDocument();
    expect(screen.getByText('CHAT')).toBeInTheDocument();
  });

  it('omits optional slots when not provided', () => {
    renderLayout({ topBar: undefined, elevation: undefined, chat: undefined });
    expect(screen.queryByText('TOP BAR')).toBeNull();
    expect(screen.queryByText('ELEVATION')).toBeNull();
    expect(screen.queryByText('CHAT')).toBeNull();
    // Required slots still render.
    expect(screen.getByText('RAIL')).toBeInTheDocument();
    expect(screen.getByText('MAP')).toBeInTheDocument();
  });

  it('lets taps in the top bar\'s gaps through to the map', () => {
    renderLayout();
    expect(screen.getByTestId('rb2-desktop-top-bar')).toHaveStyle({ pointerEvents: 'none' });
  });
});

describe('RB2DesktopLayout map region', () => {
  it('keeps what is drawn over the map inside the map', () => {
    renderLayout();
    const slot = screen.getByTestId('rb2-desktop-top-bar');
    // The slot is the map's box less a margin, and the map region clips it.
    expect(slot).toHaveStyle({ top: '12px', bottom: '12px', left: '12px', right: '12px' });
    expect(slot.parentElement).toHaveStyle({ overflow: 'hidden' });
  });
});
