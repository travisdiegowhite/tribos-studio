/**
 * useRoadCorrections — rider road corrections near the active route
 * (Phase 3). Loads the 3-rider consensus for everyone and the rider's own
 * reports when signed in, and hands back the per-way hooks the comfort
 * check, surface layer and inspector apply (roadCorrections.ts). `key`
 * changes whenever the corrections do, so those re-run.
 *
 * Fail-soft: a failed read leaves the route exactly as the tags describe it.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Coordinate } from '../../types/geo';
import {
  bboxTiles,
  correctionHooks,
  type CorrectionHooks,
  type CorrectionKind,
  type RoadCorrection,
} from '../../utils/roadCorrections';
import {
  fetchRoadCorrections,
  reportRoadCorrection,
  withdrawRoadCorrection,
  type ReportInput,
} from '../../utils/roadCorrectionsApi';
import { fnv1a32, stableJson } from '../../utils/stableHash';

export const CORRECTIONS_DEBOUNCE_MS = 1000;

export interface UseRoadCorrectionsReturn {
  corrections: RoadCorrection[];
  hooks: CorrectionHooks | null;
  key: string;
  report: (input: ReportInput) => Promise<{ agreeing: number; threshold: number }>;
  withdraw: (osmWayId: number, kind: CorrectionKind) => Promise<void>;
}

function tileKey(coords: ReadonlyArray<Coordinate> | null | undefined): string {
  if (!coords || coords.length < 2) return '';
  return fnv1a32(stableJson(bboxTiles(coords).map((t) => [t.minLng, t.minLat, t.maxLng, t.maxLat].map((v) => Math.round(v * 1e3)))));
}

function dedupe(list: RoadCorrection[]): RoadCorrection[] {
  const seen = new Set<string>();
  const out: RoadCorrection[] = [];
  for (const c of list) {
    const k = `${c.source}:${c.kind}:${c.osmWayId}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(c);
  }
  return out;
}

export function useRoadCorrections(
  geometry: { coordinates: Coordinate[] } | null,
  userId: string | null = null,
): UseRoadCorrectionsReturn {
  const coords = geometry?.coordinates ?? null;
  const areaKey = tileKey(coords);
  const [corrections, setCorrections] = useState<RoadCorrection[]>([]);
  const coordsRef = useRef(coords);
  coordsRef.current = coords;
  const seqRef = useRef(0);

  const load = useCallback(async () => {
    const c = coordsRef.current;
    const seq = ++seqRef.current;
    const tiles = c ? bboxTiles(c) : [];
    if (tiles.length === 0) {
      setCorrections([]);
      return;
    }
    try {
      const lists = await Promise.all(tiles.map((t) => fetchRoadCorrections(t)));
      if (seq !== seqRef.current) return;
      setCorrections(dedupe(lists.flat()));
    } catch {
      if (seq === seqRef.current) setCorrections([]);
    }
  }, []);

  useEffect(() => {
    if (!areaKey) {
      seqRef.current++;
      setCorrections([]);
      return;
    }
    const timer = setTimeout(() => void load(), CORRECTIONS_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [areaKey, userId, load]);

  const report = useCallback(
    async (input: ReportInput) => {
      const result = await reportRoadCorrection(input);
      // Apply the rider's own answer at once; the reload brings consensus.
      setCorrections((prev) =>
        dedupe([
          { osmWayId: input.osmWayId, kind: input.kind, value: input.value, geometry: input.geometry, source: 'own' },
          ...prev.filter((c) => !(c.source === 'own' && c.kind === input.kind && c.osmWayId === input.osmWayId)),
        ]),
      );
      void load();
      return result;
    },
    [load],
  );

  const withdraw = useCallback(
    async (osmWayId: number, kind: CorrectionKind) => {
      await withdrawRoadCorrection(osmWayId, kind);
      setCorrections((prev) => prev.filter((c) => !(c.source === 'own' && c.kind === kind && c.osmWayId === osmWayId)));
      void load();
    },
    [load],
  );

  const key = useMemo(
    () =>
      corrections.length === 0
        ? ''
        : fnv1a32(stableJson(corrections.map((c) => [c.source, c.kind, c.osmWayId, c.value]).sort())),
    [corrections],
  );
  const hooks = useMemo(() => correctionHooks(corrections), [corrections]);

  return { corrections, hooks, key, report, withdraw };
}

export default useRoadCorrections;
