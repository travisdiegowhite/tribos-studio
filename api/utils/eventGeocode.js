/**
 * Town-level geocoding for event_catalog: match `city, state` against the US
 * Census Gazetteer (places, then county subdivisions). Pure: the caller loads
 * the Gazetteer text (scripts/geocode-event-catalog.mjs) and decides what to
 * write. No network, no API key, the same answer every run.
 *
 * County subdivisions matter in New England, where most towns are MCDs and
 * are not Census "places" at all.
 *
 * City strings in the catalog are hand-written, so a few shapes recur:
 *   "Chesterfield (Pocahontas SP)"  → Chesterfield, then the parenthetical
 *   "Abbeville / Greenwood"         → Abbeville (the start town), then Greenwood
 *   "St. George" / "Saint George"   → the same key
 *   "Huson (Missoula)"              → Huson, else Missoula
 */

/** LSAD words the Gazetteer appends to names ("Emporia city", "Lyons town", "Abanda CDP"). */
const LSAD_SUFFIX =
  /\s+(?:CDP|CCD|city and borough|consolidated government|unified government|metropolitan government|metro government|urban county|charter township|municipality|borough|township|plantation|village|town|city|gore|grant|location|purchase|comunidad|zona urbana|UT|unorganized territory)(?:\s*\(balance\))?$/;

/** A normalized lookup key: case, accents, punctuation and St./Mt./Ft. folded. */
export function placeKey(name) {
  let s = String(name ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
  s = s.replace(/\(balance\)/g, '');
  s = s.replace(/\bste\.?\s+/g, 'sainte ');
  s = s.replace(/\bst\.?\s+/g, 'saint ');
  s = s.replace(/\bmt\.?\s+/g, 'mount ');
  s = s.replace(/\bft\.?\s+/g, 'fort ');
  s = s.replace(/['’.]/g, '');
  s = s.replace(/[-\s]+/g, ' ').trim();
  return s;
}

/** "Emporia city" → "Emporia"; "Nashville-Davidson metropolitan government (balance)" → "Nashville-Davidson". */
export function stripLsad(name) {
  // Case-sensitive on purpose: Gazetteer suffixes are lowercase, so
  // "Charles Town city" keeps its "Town".
  return String(name ?? '').trim().replace(LSAD_SUFFIX, '').trim();
}

/** Words in a parenthetical that name a park, forest or county rather than a town. */
const NOT_A_TOWN = /\bCo\.|\b(?:SP|SF|NF|NWR|NRA|State Park|State Forest|National Forest|County|Park|Resort|Center|Farm|start|Headlands|Ranch|Gorge|Plains|Coast)\b/i;

/**
 * Town names to try for a catalog city, best first.
 * "Rapidan (Locust Hill Farm)" → ["Rapidan"]; "Maui (Lahaina/Kapalua)" → ["Maui", "Lahaina", "Kapalua"].
 */
export function cityCandidates(city) {
  const raw = String(city ?? '').trim();
  if (!raw) return [];
  const out = [];
  const push = (s) => {
    const t = s.replace(/\s+/g, ' ').trim();
    if (t && !out.includes(t)) out.push(t);
  };
  const parens = [...raw.matchAll(/\(([^)]*)\)/g)].map((m) => m[1]);
  const outside = raw.replace(/\([^)]*\)/g, ' ');
  // "A / B" and point-to-point "A → B": the start town first.
  for (const part of outside.split(/\s*(?:\/|→|->)\s*/)) push(part.replace(/\s+(?:area|start)$/i, ''));
  for (const p of parens) {
    for (const piece of p.split(/\s*[/,]\s*/)) {
      if (!NOT_A_TOWN.test(piece)) push(piece);
    }
  }
  return out;
}

/**
 * Parse a Gazetteer national file (tab-separated, header row). Works for both
 * the places and county-subdivision files: both carry USPS, NAME, INTPTLAT,
 * INTPTLONG and ALAND; places also carry FUNCSTAT.
 * Returns rows { state, name, key, lat, lng, aland, active }.
 */
export function parseGazetteer(text, source) {
  const lines = String(text).split(/\r?\n/);
  const header = (lines.shift() ?? '').split('\t').map((h) => h.trim());
  const col = (n) => header.indexOf(n);
  const iState = col('USPS');
  const iName = col('NAME');
  const iLat = col('INTPTLAT');
  const iLng = col('INTPTLONG');
  const iLand = col('ALAND');
  const iFunc = col('FUNCSTAT');
  if ([iState, iName, iLat, iLng].some((i) => i < 0)) {
    throw new Error(`Gazetteer ${source}: unexpected header ${header.join(',')}`);
  }
  const rows = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    const f = line.split('\t');
    const name = stripLsad(f[iName]);
    const lat = Number(f[iLat]);
    const lng = Number(f[iLng]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    rows.push({
      state: f[iState].trim(),
      name,
      key: placeKey(name),
      lat,
      lng,
      aland: Number(f[iLand]) || 0,
      // FUNCSTAT A = active government (an incorporated city or town).
      active: iFunc >= 0 ? f[iFunc].trim() === 'A' : false,
      source,
    });
  }
  return rows;
}

/**
 * Build a lookup from Gazetteer rows: `${state}|${key}` → best row.
 * Places beat county subdivisions; an incorporated place beats a CDP of the
 * same name; then the larger land area wins. Ambiguous names are counted so
 * the report can say how many matches were a judgment call.
 */
export function buildIndex(placeRows, cousubRows = []) {
  const index = new Map();
  const rank = (r) => (r.source === 'place' ? 2 : 0) + (r.active ? 1 : 0);
  const better = (a, b) => rank(a) - rank(b) || a.aland - b.aland;
  const dupes = new Set();
  for (const r of [...placeRows, ...cousubRows]) {
    if (!r.key) continue;
    const k = `${r.state}|${r.key}`;
    const cur = index.get(k);
    if (!cur) index.set(k, r);
    else {
      if (cur.source === r.source) dupes.add(k);
      if (better(r, cur) > 0) index.set(k, r);
    }
  }
  return { index, ambiguous: dupes };
}

/**
 * Geocode one event. Returns { lat, lng, matched, via } or null when nothing
 * matched. Coordinates are rounded to 4 decimals (~10 m): a town centroid is
 * all this is, and it keeps the SQL readable.
 */
export function geocodeEvent(event, idx) {
  const { index, ambiguous } = idx;
  for (const candidate of cityCandidates(event.city)) {
    // "Heber City" is "Heber" in the Gazetteer, and "Boise" is "Boise City".
    const base = placeKey(candidate);
    const keys = [base, base.endsWith(' city') ? base.slice(0, -5) : `${base} city`];
    const k = keys.map((key) => `${event.state}|${key}`).find((key) => index.has(key));
    const hit = k ? index.get(k) : null;
    if (hit) {
      return {
        lat: Math.round(hit.lat * 1e4) / 1e4,
        lng: Math.round(hit.lng * 1e4) / 1e4,
        matched: candidate,
        via: hit.source,
        ambiguous: ambiguous.has(k),
      };
    }
  }
  return null;
}

/** SQL-quote a text literal. */
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;

/**
 * UPDATE statements for a set of geocoded events. Only fills NULL rows, so a
 * hand fix made later is never overwritten by re-running the migration.
 */
export function geocodeSql(results) {
  return results
    .map(
      (r) =>
        `UPDATE public.event_catalog SET lat = ${r.lat}, lng = ${r.lng} WHERE id = ${q(r.id)} AND lat IS NULL;`,
    )
    .join('\n');
}
