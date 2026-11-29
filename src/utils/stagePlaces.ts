/**
 * stagePlaces — lodging, camping and resupply near each day's end of a
 * multi-day route (stagePlanner.ts). One Overpass query per break, on the
 * stretch of route ±window around it, instead of one box over the whole
 * route (which can time out on a long diagonal). Run only when the rider
 * asks ("Find places to stay"). A failed window is reported for that break;
 * the others carry on.
 */
import type { Coordinate } from '../types/geo';
import { sliceCoordsByDistance3D } from './lineSlice';
import type { StagePlace } from './stagePlanner';

export const STAGE_PLACE_CATEGORIES = ['lodging', 'camping', 'groceries', 'water'] as const;

interface RawPoi {
  id: string | number;
  category: string;
  name?: string | null;
  lat: number;
  lon: number;
  routeDistanceKm: number;
  offRouteDistanceM: number;
  openingHours?: string | null;
  website?: string | null;
}

export type QueryPois = (coords: number[][], categories: string[]) => Promise<RawPoi[]>;

export interface BreakPlaces {
  /** Index of the break. */
  index: number;
  places: StagePlace[];
  failed: boolean;
}

const defaultQuery: QueryPois = async (coords, categories) => {
  const { queryPOIsAlongRoute } = await import('./routePOIService.js');
  return (await queryPOIsAlongRoute(coords as [number, number][], categories)) as RawPoi[];
};

const CATEGORY_LABEL: Record<string, string> = {
  lodging: 'Lodging',
  camping: 'Camping',
  groceries: 'Groceries',
  water: 'Water',
};

/** Places around each break, with km along the whole route. */
export async function findPlacesNearBreaks(
  coords: ReadonlyArray<Coordinate | readonly number[]>,
  breaks_km: ReadonlyArray<number>,
  windows_km: ReadonlyArray<number>,
  query: QueryPois = defaultQuery,
): Promise<BreakPlaces[]> {
  const out: BreakPlaces[] = [];
  for (let i = 0; i < breaks_km.length; i++) {
    const w = windows_km[i] ?? 10;
    // Resupply is listed over the last part of the day, so look further back.
    const from_km = Math.max(0, breaks_km[i] - w * 2);
    const to_km = breaks_km[i] + w;
    const slice = sliceCoordsByDistance3D(coords, from_km * 1000, to_km * 1000);
    if (slice.length < 2) {
      out.push({ index: i, places: [], failed: false });
      continue;
    }
    try {
      const raw = await query(slice, [...STAGE_PLACE_CATEGORIES]);
      out.push({
        index: i,
        failed: false,
        places: (raw ?? []).map((p) => ({
          id: String(p.id),
          name: (p.name && String(p.name).trim()) || CATEGORY_LABEL[p.category] || 'Place',
          category: p.category,
          lat: p.lat,
          lon: p.lon,
          km: from_km + p.routeDistanceKm,
          offRoute_m: p.offRouteDistanceM,
          openingHours: p.openingHours ?? null,
          website: p.website ?? null,
        })),
      });
    } catch {
      out.push({ index: i, places: [], failed: true });
    }
  }
  return out;
}
