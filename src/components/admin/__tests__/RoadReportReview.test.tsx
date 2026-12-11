import { render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { describe, expect, it, vi } from 'vitest';

const fetchReviewQueue = vi.fn();
vi.mock('../../../utils/roadCorrectionsApi', () => ({ fetchReviewQueue: () => fetchReviewQueue() }));

import RoadReportReview from '../RoadReportReview';

describe('RoadReportReview', () => {
  it('lists agreed surfaces with an OSM editor link', async () => {
    fetchReviewQueue.mockResolvedValue([
      { osmWayId: 42, value: 'gravel', reportCount: 4, lastReportedAt: '2026-11-28T00:00:00Z', center: [-105, 40], editUrl: 'https://www.openstreetmap.org/edit?way=42' },
    ]);
    render(
      <MantineProvider>
        <RoadReportReview />
      </MantineProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('road-report-review')).toBeInTheDocument());
    expect(screen.getByText('Gravel')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open in OSM editor' })).toHaveAttribute('href', 'https://www.openstreetmap.org/edit?way=42');
  });

  it('lists agreed shoulders beside surfaces, with the tag to check', async () => {
    fetchReviewQueue.mockResolvedValue([
      { osmWayId: 42, kind: 'surface', value: 'paved', reportCount: 3, lastReportedAt: '2026-12-11T00:00:00Z', center: [-105, 40], editUrl: 'u' },
      { osmWayId: 42, kind: 'shoulder', value: 'yes', reportCount: 3, lastReportedAt: '2026-12-11T00:00:00Z', center: [-105, 40], editUrl: 'u' },
      { osmWayId: 43, kind: 'shoulder', value: 'no', reportCount: 4, lastReportedAt: '2026-12-11T00:00:00Z', center: [-105, 40], editUrl: 'u' },
    ]);
    render(
      <MantineProvider>
        <RoadReportReview />
      </MantineProvider>,
    );
    await waitFor(() => expect(screen.getByText('Rideable shoulder')).toBeInTheDocument());
    expect(screen.getByText('No rideable shoulder')).toBeInTheDocument();
    expect(screen.getByText('shoulder=no')).toBeInTheDocument();
    expect(screen.getByText('surface=paved')).toBeInTheDocument();
  });

  it('shows an empty state and errors', async () => {
    fetchReviewQueue.mockResolvedValue([]);
    const { unmount } = render(
      <MantineProvider>
        <RoadReportReview />
      </MantineProvider>,
    );
    await waitFor(() => expect(screen.getByText('Nothing to review yet.')).toBeInTheDocument());
    unmount();
    fetchReviewQueue.mockRejectedValue(new Error('Not available on this account'));
    render(
      <MantineProvider>
        <RoadReportReview />
      </MantineProvider>,
    );
    await waitFor(() => expect(screen.getByText('Not available on this account')).toBeInTheDocument());
  });
});
