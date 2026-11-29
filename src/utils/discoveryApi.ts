/**
 * discoveryApi — the browser's calls into /api/route-discovery (Phase 3
 * item 6). Search and public collections work signed out; curating and
 * reporting need a session.
 */
import { supabase } from '../lib/supabase';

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
  if (requireSession && !auth.Authorization) throw new Error('Sign in first.');
  const response = await fetch(`${getApiBaseUrl()}/api/route-discovery`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...auth },
    body: JSON.stringify(body),
  });
  const json = (await response.json().catch(() => ({}))) as T & { error?: string; message?: string };
  if (!response.ok) throw new Error(json?.error || json?.message || `Request failed (${response.status})`);
  return json;
}

export type DiscoverSurface = 'any' | 'paved' | 'gravel';
export type DiscoverClimb = 'any' | 'flat' | 'rolling' | 'hilly';
export type DistanceFit = 'great' | 'good' | 'far' | null;

export interface RouteComfortAtLevel {
  level: number;
  within_pct: number;
  passes: boolean;
}

export interface DiscoveredRoute {
  id: string;
  name: string;
  description: string | null;
  distance_km: number | null;
  elevation_gain_m: number | null;
  surface: 'paved' | 'gravel' | 'mixed' | null;
  climb: 'flat' | 'rolling' | 'hilly' | null;
  sport: 'cycling' | 'running';
  route_type: string | null;
  comfort: RouteComfortAtLevel | null;
  fit: DistanceFit;
  distance_away_km: number | null;
  thumb_polyline: string | null;
  /** In a collection: the curator's note. */
  note?: string | null;
  /** In the curator's own collection: false while the route isn't public. */
  listed?: boolean;
}

export interface DiscoverQuery {
  center: [number, number];
  radius_km?: number;
  sport?: 'cycling' | 'running';
  target_km?: number | null;
  surface?: DiscoverSurface;
  climb?: DiscoverClimb;
  comfort_level?: number;
  limit?: number;
}

export interface SearchResult {
  routes: DiscoveredRoute[];
  total: number;
  comfort_level: number;
}

export function searchPublicRoutes(q: DiscoverQuery): Promise<SearchResult> {
  return post<SearchResult>({ action: 'search', ...q });
}

export interface RouteCollection {
  id: string;
  name: string;
  description: string | null;
  visibility: 'private' | 'public';
  curator: string;
  route_count: number;
  is_owner: boolean;
  hidden: boolean;
  updated_at?: string;
  /** my_collections with a routeId: this collection already holds it. */
  has_route?: boolean;
}

export interface CollectionDetail extends RouteCollection {
  routes: DiscoveredRoute[];
}

export async function collectionsNear(center: [number, number], radius_km?: number): Promise<RouteCollection[]> {
  const res = await post<{ collections: RouteCollection[] }>({ action: 'collections_near', center, radius_km });
  return res.collections ?? [];
}

export async function getCollection(collectionId: string, comfort_level?: number): Promise<CollectionDetail> {
  const res = await post<{ collection: CollectionDetail }>({ action: 'collection_get', collectionId, comfort_level });
  return res.collection;
}

export async function myCollections(routeId?: string | null): Promise<RouteCollection[]> {
  const res = await post<{ collections: RouteCollection[] }>({ action: 'my_collections', routeId: routeId ?? undefined }, true);
  return res.collections ?? [];
}

export interface CollectionInput {
  id?: string;
  name: string;
  description?: string | null;
  visibility: 'private' | 'public';
}

export async function saveCollection(collection: CollectionInput): Promise<RouteCollection> {
  const res = await post<{ collection: RouteCollection }>({ action: 'collection_save', collection }, true);
  return res.collection;
}

export async function deleteCollection(collectionId: string): Promise<void> {
  await post({ action: 'collection_delete', collectionId }, true);
}

export async function addToCollection(collectionId: string, routeId: string, note?: string): Promise<void> {
  await post({ action: 'collection_add', collectionId, routeId, note }, true);
}

export async function removeFromCollection(collectionId: string, routeId: string): Promise<void> {
  await post({ action: 'collection_remove', collectionId, routeId }, true);
}

export async function moveInCollection(collectionId: string, routeId: string, direction: 'up' | 'down'): Promise<void> {
  await post({ action: 'collection_move', collectionId, routeId, direction }, true);
}

export async function setCollectionNote(collectionId: string, routeId: string, note: string): Promise<void> {
  await post({ action: 'collection_note', collectionId, routeId, note }, true);
}

export type ReportReason = 'unsafe' | 'private_place' | 'spam' | 'inappropriate' | 'wrong_info' | 'other';

export const REPORT_REASON_LABELS: Record<ReportReason, string> = {
  unsafe: 'Unsafe roads or directions',
  private_place: 'Crosses private land or shows a home',
  spam: 'Spam or advertising',
  inappropriate: 'Offensive name or notes',
  wrong_info: 'Wrong distance, surface or details',
  other: 'Something else',
};

export async function reportContent(input: {
  targetKind: 'route' | 'collection';
  targetId: string;
  reason: ReportReason;
  note?: string;
}): Promise<{ hidden: boolean }> {
  return post<{ hidden: boolean }>({ action: 'report', ...input }, true);
}

export interface ReviewItem {
  target_kind: 'route' | 'collection';
  target_id: string;
  name: string;
  count: number;
  reasons: Partial<Record<ReportReason, number>>;
  notes: string[];
  hidden: boolean;
  last_reported_at: string;
}

export async function fetchDiscoverReviewQueue(): Promise<ReviewItem[]> {
  const res = await post<{ queue: ReviewItem[] }>({ action: 'review_queue' }, true);
  return res.queue ?? [];
}

export async function resolveDiscoverReport(
  targetKind: 'route' | 'collection',
  targetId: string,
  decision: 'restore' | 'keep_hidden' | 'hide',
): Promise<void> {
  await post({ action: 'review_resolve', targetKind, targetId, decision }, true);
}
