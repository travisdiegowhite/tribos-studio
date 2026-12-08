import type React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { describe, it, expect } from 'vitest';
import { useState } from 'react';
import { MobileControlSheet, mobileBarBottom, type MobileSheetTab } from '../MobileControlSheet';

const tabs: MobileSheetTab[] = [
  { id: 'build', label: 'Build', icon: <span>b</span>, content: <div data-testid="content-build">BUILD</div> },
  { id: 'discover', parentId: 'build', label: 'Build', content: <div data-testid="content-discover">DISCOVER</div> },
  { id: 'layers', label: 'Layers', icon: <span>l</span>, badge: 3, size: 'half', content: <div data-testid="content-layers">LAYERS</div> },
  { id: 'chat', label: 'Coach', icon: <span>c</span>, fillContent: true, content: <div data-testid="content-chat">CHAT</div> },
];

function Harness({
  initial = null as string | null,
  notice = null as React.ReactNode,
}: {
  initial?: string | null;
  notice?: React.ReactNode;
}) {
  const [active, setActive] = useState<string | null>(initial);
  return (
    <MantineProvider>
      <MobileControlSheet
        tabs={tabs}
        activeId={active}
        onActiveChange={setActive}
        peek={<div data-testid="peek-content">PEEK</div>}
        notice={notice}
      />
    </MantineProvider>
  );
}

describe('MobileControlSheet', () => {
  it('collapses by default — tab strip visible, no panel content', () => {
    render(<Harness />);
    expect(screen.getByTestId('rb2-mobile-tab-build')).toBeInTheDocument();
    expect(screen.getByTestId('rb2-mobile-tab-layers')).toBeInTheDocument();
    expect(screen.queryByTestId('rb2-mobile-sheet-panel')).not.toBeInTheDocument();
    expect(screen.queryByTestId('content-build')).not.toBeInTheDocument();
  });

  it('opens a tab on tap and shows its content', () => {
    render(<Harness />);
    fireEvent.click(screen.getByTestId('rb2-mobile-tab-build'));
    expect(screen.getByTestId('rb2-mobile-sheet-panel')).toBeInTheDocument();
    expect(screen.getByTestId('content-build')).toBeInTheDocument();
  });

  it('tapping the active tab collapses it again', () => {
    render(<Harness initial="build" />);
    expect(screen.getByTestId('content-build')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('rb2-mobile-tab-build'));
    expect(screen.queryByTestId('content-build')).not.toBeInTheDocument();
  });

  it('switches directly between tabs', () => {
    render(<Harness initial="build" />);
    fireEvent.click(screen.getByTestId('rb2-mobile-tab-layers'));
    expect(screen.queryByTestId('content-build')).not.toBeInTheDocument();
    expect(screen.getByTestId('content-layers')).toBeInTheDocument();
  });

  it('the close button collapses the sheet', () => {
    render(<Harness initial="layers" />);
    fireEvent.click(screen.getByTestId('rb2-mobile-sheet-close'));
    expect(screen.queryByTestId('rb2-mobile-sheet-panel')).not.toBeInTheDocument();
  });

  it('renders a badge count on a tab', () => {
    render(<Harness />);
    expect(screen.getByTestId('rb2-mobile-tab-layers')).toHaveTextContent('3');
  });

  it('fillContent tabs get an unpadded flex container that owns scrolling', () => {
    render(<Harness initial="chat" />);
    const content = screen.getByTestId('rb2-mobile-sheet-content');
    expect(content.style.overflow).toBe('hidden');
    expect(content.style.padding).toBe('');
  });

  it('normal tabs keep the padded scroll container', () => {
    render(<Harness initial="build" />);
    const content = screen.getByTestId('rb2-mobile-sheet-content');
    expect(content.style.overflowY).toBe('auto');
    expect(content.style.padding).toBe('12px');
  });

  it('the peek row shows while collapsed and gives way to an open sheet', () => {
    render(<Harness />);
    expect(screen.getByTestId('peek-content')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('rb2-mobile-tab-build'));
    expect(screen.queryByTestId('peek-content')).not.toBeInTheDocument();
  });

  it('a section under a parent has no button of its own and lights its parent', () => {
    render(<Harness initial="discover" />);
    expect(screen.queryByTestId('rb2-mobile-tab-discover')).not.toBeInTheDocument();
    expect(screen.getByTestId('content-discover')).toBeInTheDocument();
    expect(screen.getByTestId('rb2-mobile-tab-build')).toHaveAttribute('aria-selected', 'true');
    // Its parent's button closes it, as the lit tab.
    fireEvent.click(screen.getByTestId('rb2-mobile-tab-build'));
    expect(screen.queryByTestId('rb2-mobile-sheet-panel')).not.toBeInTheDocument();
  });

  it('a half sheet swipes up to full and back down, then closed', () => {
    render(<Harness initial="layers" />);
    const panel = () => screen.getByTestId('rb2-mobile-sheet-panel');
    const handle = () => screen.getByTestId('rb2-mobile-sheet-handle');
    expect(panel()).toHaveAttribute('data-size', 'half');
    fireEvent.pointerDown(handle(), { clientY: 300 });
    fireEvent.pointerUp(handle(), { clientY: 200 });
    expect(panel()).toHaveAttribute('data-size', 'full');
    fireEvent.pointerDown(handle(), { clientY: 200 });
    fireEvent.pointerUp(handle(), { clientY: 300 });
    expect(panel()).toHaveAttribute('data-size', 'half');
    fireEvent.pointerDown(handle(), { clientY: 300 });
    fireEvent.pointerUp(handle(), { clientY: 400 });
    expect(screen.queryByTestId('rb2-mobile-sheet-panel')).not.toBeInTheDocument();
  });

  it('a full sheet swipes down to close; a small drag does nothing', () => {
    render(<Harness initial="build" />);
    const handle = () => screen.getByTestId('rb2-mobile-sheet-handle');
    expect(screen.getByTestId('rb2-mobile-sheet-panel')).toHaveAttribute('data-size', 'full');
    fireEvent.pointerDown(handle(), { clientY: 300 });
    fireEvent.pointerUp(handle(), { clientY: 310 });
    expect(screen.getByTestId('rb2-mobile-sheet-panel')).toBeInTheDocument();
    fireEvent.pointerDown(handle(), { clientY: 300 });
    fireEvent.pointerUp(handle(), { clientY: 400 });
    expect(screen.queryByTestId('rb2-mobile-sheet-panel')).not.toBeInTheDocument();
  });

  it('renders a notice above the bar', () => {
    render(<Harness notice={<div data-testid="notice">oops</div>} />);
    expect(screen.getByTestId('notice')).toBeInTheDocument();
  });

  it('sizes the peek row from peekHeight', () => {
    render(
      <MantineProvider>
        <MobileControlSheet
          tabs={tabs}
          activeId={null}
          onActiveChange={() => {}}
          peek={<div>PEEK</div>}
          peekHeight={64}
        />
      </MantineProvider>,
    );
    expect(screen.getByTestId('rb2-mobile-peek')).toHaveStyle({ height: '64px' });
  });
});

describe('mobileBarBottom', () => {
  it('reads the bar height variable, falling back to the plain bar', () => {
    expect(mobileBarBottom()).toBe('calc(var(--rb2-mobile-bar, 96px) + 8px)');
    expect(mobileBarBottom(12)).toBe('calc(var(--rb2-mobile-bar, 96px) + 12px)');
  });
});
