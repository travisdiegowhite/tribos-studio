/**
 * Remove every Storage object under a prefix (a "folder").
 *
 * Supabase Storage objects do not cascade with the auth row, so account
 * deletion has to remove them by hand. list() returns at most `limit` entries
 * per call and returns sub-folders as entries with no `id`, so this pages
 * through each folder and walks into sub-folders (to a small depth).
 *
 * Best-effort by design: it never throws. The caller logs the result and
 * carries on with the deletion.
 *
 * @param {object} supabase  service-role client (the shared singleton)
 * @param {string} bucket
 * @param {string} prefix    folder path with no leading or trailing slash
 * @returns {Promise<{ removed: number, error: string|null }>}
 */
const PAGE = 1000;
const MAX_DEPTH = 3;

async function listKeys(supabase, bucket, prefix, depth) {
  const keys = [];
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await supabase.storage.from(bucket).list(prefix, { limit: PAGE, offset });
    if (error) throw new Error(error.message);
    const entries = data || [];
    for (const entry of entries) {
      const path = `${prefix}/${entry.name}`;
      if (entry.id) keys.push(path);
      else if (depth < MAX_DEPTH) keys.push(...(await listKeys(supabase, bucket, path, depth + 1)));
    }
    if (entries.length < PAGE) break;
  }
  return keys;
}

export async function removeStoragePrefix(supabase, bucket, prefix) {
  try {
    const keys = await listKeys(supabase, bucket, prefix, 0);
    let removed = 0;
    for (let i = 0; i < keys.length; i += PAGE) {
      const batch = keys.slice(i, i + PAGE);
      const { error } = await supabase.storage.from(bucket).remove(batch);
      if (error) return { removed, error: error.message };
      removed += batch.length;
    }
    return { removed, error: null };
  } catch (err) {
    return { removed: 0, error: err?.message || String(err) };
  }
}
