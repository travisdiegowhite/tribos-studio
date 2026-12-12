/**
 * roadCorrectionsApi — the browser's calls into /api/road-comfort-reports.
 * Reads work signed out (consensus only); reports need a session.
 */
import { supabase } from '../lib/supabase';
import type { CorrectionKind, CorrectionValue, RoadCorrection, ShoulderValue, SurfaceValue } from './roadCorrections';

const getApiBaseUrl = () => {
  if (typeof window !== 'undefined' && (import.meta as { env?: { PROD?: boolean } }).env?.PROD) return '';
  return 'http://localhost:3000';
};

async function authHeader(): Promise<Record<string, string>> {
  try {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    return session ? { Authorization: `Bearer ${session.access_token}` } : {};
  } catch {
    return {};
  }
}

async function post<T>(body: Record<string, unknown>, requireSession = false): Promise<T> {
  const auth = await authHeader();
  if (requireSession && !auth.Authorization) throw new Error('Sign in to correct a road.');
  const response = await fetch(`${getApiBaseUrl()}/api/road-comfort-reports`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...auth },
    body: JSON.stringify(body),
  });
  const json = (await response.json().catch(() => ({}))) as T & { error?: string; message?: string };
  if (!response.ok) throw new Error(json?.error || json?.message || `Request failed (${response.status})`);
  return json;
}

export interface Bbox {
  minLng: number;
  minLat: number;
  maxLng: number;
  maxLat: number;
}

export async function fetchRoadCorrections(bbox: Bbox): Promise<RoadCorrection[]> {
  const res = await post<{ consensus?: RoadCorrection[]; own?: RoadCorrection[] }>({ action: 'for_bbox', bbox });
  return [...(res.own ?? []), ...(res.consensus ?? [])];
}

export interface ReportInput {
  osmWayId: number;
  kind: CorrectionKind;
  value: CorrectionValue;
  geometry: Array<[number, number]>;
  routeId?: string | null;
}

export async function reportRoadCorrection(input: ReportInput): Promise<{ agreeing: number; threshold: number }> {
  return post<{ agreeing: number; threshold: number }>({ action: 'report', ...input }, true);
}

export async function withdrawRoadCorrection(osmWayId: number, kind: CorrectionKind): Promise<void> {
  await post({ action: 'withdraw', osmWayId, kind }, true);
}

export interface ReviewItem {
  osmWayId: number;
  /** Older servers sent surface rows only, without a kind. */
  kind?: 'surface' | 'shoulder';
  value: SurfaceValue | ShoulderValue;
  reportCount: number;
  lastReportedAt: string;
  center: [number, number];
  editUrl: string;
}

/** Admin only: surface and shoulder consensus to check by hand in OpenStreetMap. */
export async function fetchReviewQueue(): Promise<ReviewItem[]> {
  const res = await post<{ items?: ReviewItem[] }>({ action: 'review_queue' }, true);
  return res.items ?? [];
}
