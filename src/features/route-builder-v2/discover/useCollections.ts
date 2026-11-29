/**
 * useCollections — route collections in the Discover panel (Phase 3 item 6).
 * Any rider can curate one; clubs and shops are rider accounts. Public
 * collections near the searched place load for everyone; "Your
 * collections" and every edit need a session. Every write reports: a failed
 * one leaves `error` set for the panel to show.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import * as api from '../../../utils/discoveryApi';
import type { CollectionDetail, CollectionInput, RouteCollection } from '../../../utils/discoveryApi';
import { trackRb2 } from '../telemetry/trackRb2';

export interface UseCollectionsOptions {
  enabled: boolean;
  center: [number, number] | null;
  signedIn: boolean;
  comfortLevel: number;
  /** Test seam. */
  client?: typeof api;
}

export interface UseCollectionsReturn {
  near: RouteCollection[];
  mine: RouteCollection[];
  open: CollectionDetail | null;
  loading: boolean;
  error: string | null;
  openCollection: (id: string | null) => Promise<void>;
  save: (input: CollectionInput) => Promise<RouteCollection | null>;
  remove: (id: string) => Promise<boolean>;
  addRoute: (collectionId: string, routeId: string) => Promise<boolean>;
  removeRoute: (collectionId: string, routeId: string) => Promise<boolean>;
  moveRoute: (collectionId: string, routeId: string, direction: 'up' | 'down') => Promise<boolean>;
  setNote: (collectionId: string, routeId: string, note: string) => Promise<boolean>;
  /** The rider's collections, marking which already hold `routeId`. */
  loadMine: (routeId?: string | null) => Promise<RouteCollection[]>;
}

const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function useCollections({ enabled, center, signedIn, comfortLevel, client = api }: UseCollectionsOptions): UseCollectionsReturn {
  const [near, setNear] = useState<RouteCollection[]>([]);
  const [mine, setMine] = useState<RouteCollection[]>([]);
  const [open, setOpen] = useState<CollectionDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const centerKey = center ? `${center[0].toFixed(2)},${center[1].toFixed(2)}` : '';
  const centerRef = useRef(center);
  centerRef.current = center;
  const openIdRef = useRef<string | null>(null);

  useEffect(() => {
    const c = centerRef.current;
    if (!enabled || !c) return;
    let cancelled = false;
    client
      .collectionsNear(c)
      .then((list) => !cancelled && setNear(list))
      .catch(() => !cancelled && setNear([]));
    return () => {
      cancelled = true;
    };
  }, [enabled, centerKey, client]);

  const loadMine = useCallback(
    async (routeId?: string | null) => {
      if (!signedIn) return [];
      try {
        const list = await client.myCollections(routeId);
        setMine(list);
        return list;
      } catch (e) {
        setError(messageOf(e));
        return [];
      }
    },
    [signedIn, client],
  );

  useEffect(() => {
    if (enabled && signedIn) void loadMine();
  }, [enabled, signedIn, loadMine]);

  const openCollection = useCallback(
    async (id: string | null) => {
      openIdRef.current = id;
      if (!id) {
        setOpen(null);
        return;
      }
      setLoading(true);
      try {
        const detail = await client.getCollection(id, comfortLevel);
        if (openIdRef.current === id) setOpen(detail);
        setError(null);
      } catch (e) {
        setError(messageOf(e));
      } finally {
        setLoading(false);
      }
    },
    [client, comfortLevel],
  );

  /** Run a write; on success refresh what it touched. */
  const write = useCallback(
    async (fn: () => Promise<unknown>, collectionId?: string): Promise<boolean> => {
      try {
        await fn();
        setError(null);
        await loadMine();
        if (collectionId && openIdRef.current === collectionId) await openCollection(collectionId);
        return true;
      } catch (e) {
        setError(messageOf(e));
        return false;
      }
    },
    [loadMine, openCollection],
  );

  const save = useCallback(
    async (input: CollectionInput) => {
      try {
        const saved = await client.saveCollection(input);
        setError(null);
        if (!input.id) trackRb2('collection_created', { visibility: input.visibility });
        await loadMine();
        if (openIdRef.current === saved.id) await openCollection(saved.id);
        return saved;
      } catch (e) {
        setError(messageOf(e));
        return null;
      }
    },
    [client, loadMine, openCollection],
  );

  const remove = useCallback(
    async (id: string) => {
      const ok = await write(() => client.deleteCollection(id));
      if (ok && openIdRef.current === id) void openCollection(null);
      return ok;
    },
    [client, write, openCollection],
  );

  const addRoute = useCallback(
    async (collectionId: string, routeId: string) => {
      const ok = await write(() => client.addToCollection(collectionId, routeId), collectionId);
      if (ok) trackRb2('collection_item_added', {});
      return ok;
    },
    [client, write],
  );
  const removeRoute = useCallback(
    (collectionId: string, routeId: string) => write(() => client.removeFromCollection(collectionId, routeId), collectionId),
    [client, write],
  );
  const moveRoute = useCallback(
    (collectionId: string, routeId: string, direction: 'up' | 'down') =>
      write(() => client.moveInCollection(collectionId, routeId, direction), collectionId),
    [client, write],
  );
  const setNote = useCallback(
    (collectionId: string, routeId: string, note: string) =>
      write(() => client.setCollectionNote(collectionId, routeId, note), collectionId),
    [client, write],
  );

  return { near, mine, open, loading, error, openCollection, save, remove, addRoute, removeRoute, moveRoute, setNote, loadMine };
}

export default useCollections;
