import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Coordinate } from '../../../types/geo';

const fetchRoadCorrections = vi.fn();
const reportRoadCorrection = vi.fn();
const withdrawRoadCorrection = vi.fn();
vi.mock('../../../utils/roadCorrectionsApi', () => ({
  fetchRoadCorrections: (...a: unknown[]) => fetchRoadCorrections(...a),
  reportRoadCorrection: (...a: unknown[]) => reportRoadCorrection(...a),
  withdrawRoadCorrection: (...a: unknown[]) => withdrawRoadCorrection(...a),
}));

import { useRoadCorrections } from '../useRoadCorrections';

const line: Coordinate[] = [[-105.27, 40.01], [-105.26, 40.012], [-105.25, 40.015]];
const geometry = { coordinates: line };
const consensus = { osmWayId: 9, kind: 'surface', value: 'gravel', geometry: line, source: 'consensus', reportCount: 3 };

beforeEach(() => {
  vi.useRealTimers();
  fetchRoadCorrections.mockReset().mockResolvedValue([consensus]);
  reportRoadCorrection.mockReset().mockResolvedValue({ agreeing: 1, threshold: 3 });
  withdrawRoadCorrection.mockReset().mockResolvedValue(undefined);
});

describe('useRoadCorrections', () => {
  it('loads corrections for the route area and exposes hooks', async () => {
    const { result } = renderHook(() => useRoadCorrections(geometry, null));
    await waitFor(() => expect(result.current.corrections).toHaveLength(1), { timeout: 3000 });
    expect(result.current.hooks).not.toBeNull();
    expect(result.current.key).not.toBe('');
    expect(fetchRoadCorrections).toHaveBeenCalledTimes(1);
  });

  it('applies the rider’s own report at once and withdraws it', async () => {
    const { result } = renderHook(() => useRoadCorrections(geometry, 'u1'));
    await waitFor(() => expect(result.current.corrections).toHaveLength(1), { timeout: 3000 });
    const before = result.current.key;
    // The server returns the rider's report on the reload that follows.
    fetchRoadCorrections.mockResolvedValue([{ ...consensus, value: 'paved', source: 'own', reportCount: null }, consensus]);
    await act(async () => {
      await result.current.report({ osmWayId: 9, kind: 'surface', value: 'paved', geometry: line as Array<[number, number]> });
    });
    expect(result.current.corrections.some((c) => c.source === 'own' && c.value === 'paved')).toBe(true);
    await waitFor(() => expect(fetchRoadCorrections).toHaveBeenCalledTimes(2));
    expect(result.current.corrections.some((c) => c.source === 'own' && c.value === 'paved')).toBe(true);
    expect(result.current.key).not.toBe(before);
    fetchRoadCorrections.mockResolvedValue([consensus]);
    await act(async () => {
      await result.current.withdraw(9, 'surface');
    });
    expect(result.current.corrections.some((c) => c.source === 'own')).toBe(false);
  });

  it('is empty without a route and when the read fails', async () => {
    const empty = renderHook(() => useRoadCorrections(null));
    expect(empty.result.current.hooks).toBeNull();
    fetchRoadCorrections.mockRejectedValue(new Error('down'));
    const failed = renderHook(() => useRoadCorrections(geometry));
    await new Promise((r) => setTimeout(r, 1200));
    expect(failed.result.current.corrections).toEqual([]);
  });
});
