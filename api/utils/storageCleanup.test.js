import { describe, it, expect, vi } from 'vitest';
import { removeStoragePrefix } from './storageCleanup.js';

/** A fake bucket: `tree` maps a folder path to its entries. */
function fakeStorage(tree, { removeError = null } = {}) {
  const removed = [];
  const list = vi.fn(async (prefix, { limit, offset }) => ({
    data: (tree[prefix] || []).slice(offset, offset + limit),
    error: null,
  }));
  const remove = vi.fn(async (keys) => {
    if (removeError) return { error: { message: removeError } };
    removed.push(...keys);
    return { error: null };
  });
  return { supabase: { storage: { from: () => ({ list, remove }) } }, removed, list, remove };
}

describe('removeStoragePrefix', () => {
  it('removes the FIT files saved under garmin/<userId>', async () => {
    const { supabase, removed } = fakeStorage({
      'garmin/u1': [{ id: 'o1', name: 'a1.fit' }, { id: 'o2', name: 'a2.fit' }],
    });
    const result = await removeStoragePrefix(supabase, 'garmin-fit', 'garmin/u1');
    expect(result).toEqual({ removed: 2, error: null });
    expect(removed).toEqual(['garmin/u1/a1.fit', 'garmin/u1/a2.fit']);
  });

  it('pages past 1,000 objects and removes them in batches', async () => {
    const files = Array.from({ length: 2500 }, (_, i) => ({ id: `o${i}`, name: `a${i}.fit` }));
    const { supabase, removed, remove } = fakeStorage({ 'garmin/u1': files });
    const result = await removeStoragePrefix(supabase, 'garmin-fit', 'garmin/u1');
    expect(result.removed).toBe(2500);
    expect(new Set(removed).size).toBe(2500);
    expect(remove).toHaveBeenCalledTimes(3);
  });

  it('walks into sub-folders', async () => {
    const { supabase, removed } = fakeStorage({
      u1: [{ id: null, name: 'bike-1' }],
      'u1/bike-1': [{ id: 'p1', name: 'photo.jpg' }],
    });
    await removeStoragePrefix(supabase, 'gear-photos', 'u1');
    expect(removed).toEqual(['u1/bike-1/photo.jpg']);
  });

  it('reports a failed remove instead of throwing', async () => {
    const { supabase } = fakeStorage({ 'garmin/u1': [{ id: 'o1', name: 'a1.fit' }] }, { removeError: 'denied' });
    expect(await removeStoragePrefix(supabase, 'garmin-fit', 'garmin/u1')).toEqual({ removed: 0, error: 'denied' });
  });
});
