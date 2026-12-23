// All the rules, with no screen or storage code, so they can be tested on their own.

export const VERSION = 1;
export const PEOPLE = ['me', 'gio'];
export const HERE_METERS = 150;       // how close counts as "at" a restaurant
export const MAX_SPOT_ACCURACY = 200; // don't remember a spot from a reading vaguer than this
export const REMIND_AFTER = 10;       // unsaved changes before the backup reminder shows

export const emptyData = () => ({ version: VERSION, lastBackup: null, changes: 0, restaurants: [] });

export const newId = () =>
  Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

/** Local calendar date as YYYY-MM-DD (toISOString would give tomorrow's date in the evening). */
export function today(d = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function monthYear(iso) {
  const [y, m] = iso.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
}

/** Lowercase, no accents, straight quotes: so "rosies cafe" finds "Rosie’s Café". */
export const fold = s =>
  s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/['’‘`]/g, '')
    .toLowerCase().replace(/\s+/g, ' ').trim();

const byName = (a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' });

// ---- Location ----

export const hasSpot = r => r.lat !== null && r.lon !== null;

export function distanceMeters(a, b) {
  const rad = x => (x * Math.PI) / 180;
  const s = Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(s)));
}

/**
 * Finds a position in text copied from Google or Apple Maps: "42.36127, -71.05695",
 * 42°21'40.6"N 71°03'25.0"W, or a full link to a place. Returns { lat, lon }, or
 * { problem: 'short link' | 'none' }. Short links hold no position, only a code for one.
 */
export function readSpot(text) {
  const t = text.trim();
  const ok = (a, b) => {
    const lat = Number(a), lon = Number(b);
    return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && (lat || lon) ? { lat, lon } : null;
  };
  const NUM = '(-?\\d{1,3}\\.\\d{3,})';
  const pair = (before, between, after = '') => {
    const m = t.match(new RegExp(before + NUM + between + NUM + after, 'i'));
    return m && ok(m[1], m[2]);
  };
  const dms = t.match(/(\d{1,2})°\s*(\d{1,2})['′’]\s*([\d.]+)["″”]\s*([NS])[\s,]+(\d{1,3})°\s*(\d{1,2})['′’]\s*([\d.]+)["″”]\s*([EW])/i);
  if (dms) {
    const deg = (d, m, s, side) => (Number(d) + m / 60 + s / 3600) * (/[SW]/i.test(side) ? -1 : 1);
    const spot = ok(deg(...dms.slice(1, 5)), deg(...dms.slice(5, 9)));
    if (spot) return spot;
  }
  // In a Google link, !3d/!4d is the place itself. The @ numbers are only the middle of the
  // screen, which can be blocks away, so they are deliberately not used.
  const spot = pair('^\\(?', '\\s*,?\\s+', '\\)?$') || pair('^\\(?', ',', '\\)?$')
    || pair('!3d', '!4d')
    || pair('[?&](?:q|query|ll|coordinate|destination)=', '(?:,|%2C)(?:\\+|%20)?');
  if (spot) return spot;
  return { problem: /maps\.app\.goo\.gl|goo\.gl\/maps|share\.google|maps\.apple\/p/i.test(t) ? 'short link' : 'none' };
}

/** Saved restaurants close enough to be where she is now, nearest first (three at most). */
export function nearby(restaurants, pos) {
  if (!pos || pos.accuracy > 1000) return [];
  const reach = Math.max(HERE_METERS, Math.min(pos.accuracy || 0, 300));
  return restaurants.filter(hasSpot)
    .map(r => ({ r, d: distanceMeters(pos, r) }))
    .filter(x => x.d <= reach)
    .sort((a, b) => a.d - b.d).slice(0, 3).map(x => x.r);
}

/** Nearest first when we know where she is; otherwise, and for places with no spot, A to Z. */
export function sortRestaurants(restaurants, pos) {
  const dist = r => (pos && hasSpot(r) ? distanceMeters(pos, r) : Infinity);
  return [...restaurants].sort((a, b) => {
    const da = dist(a), db = dist(b);
    return da === db ? byName(a, b) : da - db;
  });
}

export function formatDistance(m) {
  const feet = m * 3.28084;
  if (feet < 1000) return `${Math.max(50, Math.round(feet / 50) * 50)} ft`;
  const mi = m / 1609.344;
  return mi < 10 ? `${mi.toFixed(1)} mi` : `${Math.round(mi)} mi`;
}

// ---- Dishes ----

/** 'skip' (nobody liked it), 'split' (they disagree) or 'great'. */
export function verdict(dish) {
  const ratings = PEOPLE.map(p => dish[p]?.rating).filter(Boolean);
  if (ratings.every(r => r === 'bad')) return 'skip';
  return ratings.every(r => r === 'great') ? 'great' : 'split';
}

/** Warnings first, then disagreements, then the good ones. Empty groups are left out. */
export function groupDishes(dishes) {
  return ['skip', 'split', 'great']
    .map(kind => ({ kind, dishes: dishes.filter(d => verdict(d) === kind).sort(byName) }))
    .filter(g => g.dishes.length);
}

/** One person's half of a dish. The date only moves when the rating changes, not for a typo fix. */
export function makeEntry(rating, details, previous, date = today()) {
  if (!rating) return null;
  return {
    rating,
    details: details.trim(),
    date: previous && previous.rating === rating ? previous.date : date,
  };
}

export const findByName = (list, name, exceptId) =>
  list.find(x => x.id !== exceptId && fold(x.name) === fold(name));

/** Matches restaurant names, dish names and details. A name match brings all its dishes along. */
export function search(restaurants, query) {
  const q = fold(query);
  if (!q) return [];
  return [...restaurants].sort(byName).flatMap(r => {
    if (fold(r.name).includes(q)) return [{ restaurant: r, dishes: r.dishes }];
    const dishes = r.dishes.filter(d =>
      [d.name, ...PEOPLE.map(p => d[p]?.details || '')].some(t => fold(t).includes(q)));
    return dishes.length ? [{ restaurant: r, dishes }] : [];
  });
}

export const counts = data => ({
  restaurants: data.restaurants.length,
  dishes: data.restaurants.reduce((n, r) => n + r.dishes.length, 0),
});

// ---- Checking saved notes and backups ----

/** Returns a clean copy, or throws. Strict on purpose: never quietly drop part of someone's notes. */
export function validate(raw) {
  const need = (ok, what) => { if (!ok) throw new Error(what); };
  const isObj = x => x && typeof x === 'object' && !Array.isArray(x);
  const text = x => typeof x === 'string' && x.trim() !== '';
  const isDate = x => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x);
  need(isObj(raw), 'not notes');
  need(Number.isInteger(raw.version) && raw.version >= 1, 'no version');
  need(raw.version <= VERSION, 'newer version');
  need(Array.isArray(raw.restaurants), 'no restaurants');
  const seen = new Set();
  const id = x => { need(text(x) && !seen.has(x), 'bad id'); seen.add(x); return x; };
  const entry = e => {
    if (e === null || e === undefined) return null;
    need(isObj(e) && ['great', 'bad'].includes(e.rating), 'bad rating');
    need(typeof e.details === 'string' && isDate(e.date), 'bad entry');
    return { rating: e.rating, details: e.details, date: e.date };
  };
  return {
    version: VERSION,
    lastBackup: isDate(raw.lastBackup) ? raw.lastBackup : null,
    changes: Number.isInteger(raw.changes) && raw.changes >= 0 ? raw.changes : 0,
    restaurants: raw.restaurants.map(r => {
      need(isObj(r) && text(r.name) && Array.isArray(r.dishes), 'bad restaurant');
      const none = (r.lat ?? null) === null && (r.lon ?? null) === null;
      need(none || (Number.isFinite(r.lat) && Math.abs(r.lat) <= 90 &&
        Number.isFinite(r.lon) && Math.abs(r.lon) <= 180), 'bad spot');
      return {
        id: id(r.id), name: r.name, lat: none ? null : r.lat, lon: none ? null : r.lon,
        dishes: r.dishes.map(d => {
          need(isObj(d) && text(d.name), 'bad dish');
          const dish = { id: id(d.id), name: d.name, me: entry(d.me), gio: entry(d.gio) };
          need(dish.me || dish.gio, 'dish with no rating');
          return dish;
        }),
      };
    }),
  };
}

export const backupText = (data, date = today()) =>
  JSON.stringify({ app: 'deja-chew', savedOn: date, data }, null, 2);

/** Reads a backup, or throws an Error whose message can be shown as is. */
export function readBackup(textIn) {
  let raw;
  try { raw = JSON.parse(textIn); } catch {
    throw new Error('That isn’t a complete Déjà Chew backup. Nothing was changed.');
  }
  if (raw?.app !== 'deja-chew') throw new Error('That file isn’t a Déjà Chew backup. Nothing was changed.');
  try {
    return { savedOn: typeof raw.savedOn === 'string' ? raw.savedOn : null, data: validate(raw.data) };
  } catch (e) {
    throw new Error(e.message === 'newer version'
      ? 'That backup came from a newer version of Déjà Chew. Close and reopen the app, then try again.'
      : 'That backup is damaged, so it wasn’t used. Nothing was changed.');
  }
}
