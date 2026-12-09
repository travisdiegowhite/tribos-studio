import { render, screen, fireEvent } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { describe, it, expect, vi } from 'vitest';
import { useState } from 'react';
import { ControlRail, type RailItem } from '../ControlRail';

function makeItems(): RailItem[] {
  return [
    { id: 'layers', label: 'Layers', icon: <span>L</span>, panel: <div>LAYERS PANEL</div>, badge: 2 },
    {
      id: 'waypoints',
      label: 'Waypoints',
      icon: <span>W</span>,
      panel: <div>WAYPOINTS PANEL</div>,
      disabled: true,
    },
  ];
}

function Harness() {
  const [openId, setOpenId] = useState<string | null>(null);
  return (
    <MantineProvider>
      <ControlRail items={makeItems()} openId={openId} onOpenChange={setOpenId} />
    </MantineProvider>
  );
}

describe('ControlRail', () => {
  it('renders an icon button per item and no flyout when closed', () => {
    render(<Harness />);
    expect(screen.getByTestId('rb2-rail-layers')).toBeInTheDocument();
    expect(screen.getByTestId('rb2-rail-waypoints')).toBeInTheDocument();
    expect(screen.queryByTestId('rb2-rail-flyout')).toBeNull();
  });

  it('opens a flyout on click and closes it on re-click', () => {
    render(<Harness />);
    fireEvent.click(screen.getByTestId('rb2-rail-layers'));
    expect(screen.getByTestId('rb2-rail-flyout')).toBeInTheDocument();
    expect(screen.getByText('LAYERS PANEL')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('rb2-rail-layers'));
    expect(screen.queryByTestId('rb2-rail-flyout')).toBeNull();
  });

  it('closes the flyout via the close button', () => {
    render(<Harness />);
    fireEvent.click(screen.getByTestId('rb2-rail-layers'));
    fireEvent.click(screen.getByTestId('rb2-rail-flyout-close'));
    expect(screen.queryByTestId('rb2-rail-flyout')).toBeNull();
  });

  it('does not open a disabled item', () => {
    render(<Harness />);
    fireEvent.click(screen.getByTestId('rb2-rail-waypoints'));
    expect(screen.queryByTestId('rb2-rail-flyout')).toBeNull();
  });

  it('renders a badge for active counts', () => {
    render(
      <MantineProvider>
        <ControlRail items={makeItems()} openId={null} onOpenChange={vi.fn()} />
      </MantineProvider>,
    );
    expect(screen.getByText('2')).toBeInTheDocument();
  });
});

describe('ControlRail floating', () => {
  function renderOpen(floating: boolean) {
    return render(
      <MantineProvider>
        <ControlRail items={makeItems()} openId="layers" onOpenChange={vi.fn()} floating={floating} />
      </MantineProvider>,
    );
  }

  it('pushes the content beside it by default', () => {
    renderOpen(false);
    expect(screen.getByTestId('rb2-rail-flyout')).not.toHaveStyle({ position: 'absolute' });
  });

  it('opens over the content beside the rail on a narrow window', () => {
    renderOpen(true);
    const flyout = screen.getByTestId('rb2-rail-flyout');
    expect(flyout).toHaveStyle({ position: 'absolute', left: '64px' });
    expect(flyout).toHaveAttribute('data-floating', 'true');
  });
});

describe('ControlRail groups', () => {
  function groupItems(opts: { routeless?: boolean } = {}): RailItem[] {
    const needsRoute = !!opts.routeless;
    return [
      { id: 'layers', label: 'Layers', icon: <span>L</span>, panel: <div>LAYERS PANEL</div> },
      {
        id: 'plan',
        label: 'Plan',
        icon: <span>P</span>,
        children: [
          { id: 'search', label: 'Search', icon: <span />, panel: <div>SEARCH PANEL</div> },
          { id: 'discover', label: 'Discover', icon: <span />, panel: <div>DISCOVER PANEL</div> },
        ],
      },
      {
        id: 'route',
        label: 'Route',
        icon: <span>R</span>,
        children: [
          { id: 'waypoints', label: 'Waypoints', icon: <span />, panel: <div>WAYPOINTS PANEL</div>, disabled: needsRoute, badge: 5 },
          { id: 'cues', label: 'Cues', icon: <span />, panel: <div>CUES PANEL</div>, disabled: needsRoute },
        ],
      },
      {
        id: 'rideday',
        label: 'Ride day',
        icon: <span>D</span>,
        children: [{ id: 'weather', label: 'Weather', icon: <span>W</span>, panel: <div>WEATHER PANEL</div> }],
      },
    ];
  }

  function GroupHarness({ items, initial = null }: { items: RailItem[]; initial?: string | null }) {
    const [openId, setOpenId] = useState<string | null>(initial);
    return (
      <MantineProvider>
        <ControlRail items={items} openId={openId} onOpenChange={setOpenId} />
        <output data-testid="open-id">{openId ?? ''}</output>
      </MantineProvider>
    );
  }

  it('names every item in words, not only on hover', () => {
    render(<GroupHarness items={groupItems()} />);
    expect(screen.getByTestId('rb2-rail-plan')).toHaveTextContent('Plan');
    expect(screen.getByTestId('rb2-rail-layers')).toHaveTextContent('Layers');
  });

  it('a group opens on its first tab and the open id names that panel', () => {
    render(<GroupHarness items={groupItems()} />);
    fireEvent.click(screen.getByTestId('rb2-rail-plan'));
    expect(screen.getByTestId('open-id')).toHaveTextContent('search');
    expect(screen.getByText('SEARCH PANEL')).toBeInTheDocument();
    expect(screen.getByTestId('rb2-rail-tab-search')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('rb2-rail-flyout')).toHaveTextContent('Plan');
  });

  it('switches tabs within the group', () => {
    render(<GroupHarness items={groupItems()} />);
    fireEvent.click(screen.getByTestId('rb2-rail-plan'));
    fireEvent.click(screen.getByTestId('rb2-rail-tab-discover'));
    expect(screen.getByText('DISCOVER PANEL')).toBeInTheDocument();
    expect(screen.queryByText('SEARCH PANEL')).toBeNull();
    expect(screen.getByTestId('rb2-rail-plan')).toHaveAttribute('aria-pressed', 'true');
  });

  it('reopens a group on the tab last used', () => {
    render(<GroupHarness items={groupItems()} />);
    fireEvent.click(screen.getByTestId('rb2-rail-plan'));
    fireEvent.click(screen.getByTestId('rb2-rail-tab-discover'));
    fireEvent.click(screen.getByTestId('rb2-rail-layers'));
    fireEvent.click(screen.getByTestId('rb2-rail-plan'));
    expect(screen.getByTestId('open-id')).toHaveTextContent('discover');
  });

  it('opening a child by id shows its group with that tab', () => {
    render(<GroupHarness items={groupItems()} initial="discover" />);
    expect(screen.getByTestId('rb2-rail-plan')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('DISCOVER PANEL')).toBeInTheDocument();
  });

  it('a group whose panels all need a route is disabled until there is one', () => {
    render(<GroupHarness items={groupItems({ routeless: true })} />);
    const route = screen.getByTestId('rb2-rail-route');
    expect(route).toBeDisabled();
    fireEvent.click(route);
    expect(screen.queryByTestId('rb2-rail-flyout')).toBeNull();
  });

  it('a disabled tab cannot be picked', () => {
    const items = groupItems();
    items[2].children![1] = { ...items[2].children![1], disabled: true };
    render(<GroupHarness items={items} />);
    fireEvent.click(screen.getByTestId('rb2-rail-route'));
    const cues = screen.getByTestId('rb2-rail-tab-cues');
    expect(cues).toBeDisabled();
    fireEvent.click(cues);
    expect(screen.getByTestId('open-id')).toHaveTextContent('waypoints');
  });

  it('a group of one shows as that panel', () => {
    render(<GroupHarness items={groupItems()} />);
    expect(screen.queryByTestId('rb2-rail-rideday')).toBeNull();
    fireEvent.click(screen.getByTestId('rb2-rail-weather'));
    expect(screen.getByText('WEATHER PANEL')).toBeInTheDocument();
    expect(screen.queryByRole('tablist')).toBeNull();
  });

  it('shows a tab badge', () => {
    render(<GroupHarness items={groupItems()} initial="waypoints" />);
    expect(screen.getByTestId('rb2-rail-tab-waypoints')).toHaveTextContent('5');
  });
});
