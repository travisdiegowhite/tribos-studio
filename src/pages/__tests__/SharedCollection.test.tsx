import { render, screen, fireEvent } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, it, expect, vi } from 'vitest';

vi.mock('../../components/SEO', () => ({ default: () => null }));
vi.mock('../../contexts/AuthContext.jsx', () => ({ useAuth: () => ({ user: null }) }));
vi.mock('../../features/route-builder-v2/telemetry/trackRb2', () => ({ trackRb2: vi.fn() }));
vi.mock('../../utils/discoveryApi', async (orig) => ({
  ...(await orig<typeof import('../../utils/discoveryApi')>()),
  getCollection: vi.fn(),
}));

import SharedCollection from '../SharedCollection';
import { getCollection } from '../../utils/discoveryApi';

function renderPage() {
  return render(
    <MantineProvider>
      <MemoryRouter initialEntries={['/c/c1']}>
        <Routes>
          <Route path="/c/:collectionId" element={<SharedCollection />} />
          <Route path="/r/:routeId" element={<div data-testid="route-page" />} />
        </Routes>
      </MemoryRouter>
    </MantineProvider>,
  );
}

describe('SharedCollection', () => {
  it('shows the curator, description and routes, and opens a route page', async () => {
    vi.mocked(getCollection).mockResolvedValue({
      id: 'c1', name: 'Front Range gravel', description: 'Our shop rides', visibility: 'public', curator: 'Bike Shop',
      route_count: 1, is_owner: false, hidden: false,
      routes: [{ id: 'r1', name: 'Lefthand', description: null, distance_km: 40, elevation_gain_m: 500, surface: 'gravel', climb: 'rolling', sport: 'cycling', route_type: null, comfort: null, fit: null, distance_away_km: null, thumb_polyline: null }],
    });
    renderPage();
    expect(await screen.findByText('Front Range gravel')).toBeInTheDocument();
    expect(screen.getByText(/Curated by Bike Shop · 1 route/)).toBeInTheDocument();
    expect(screen.getByText('Our shop rides')).toBeInTheDocument();
    expect(screen.queryByTestId('shared-collection-report')).toBeNull();
    fireEvent.click(screen.getByTestId('rb2-public-route-open-r1'));
    expect(await screen.findByTestId('route-page')).toBeInTheDocument();
  });

  it('says when a collection is not available', async () => {
    vi.mocked(getCollection).mockRejectedValue(new Error('Collection not found.'));
    renderPage();
    expect(await screen.findByText('Collection not available')).toBeInTheDocument();
  });
});
