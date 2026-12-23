import test from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../logic.js';

const entry = (rating, details = '') => ({ rating, details, date: '2026-03-05' });
const dish = (name, me, gio = null) => ({ id: L.newId(), name, me, gio });
const place = (name, lat = null, lon = null, dishes = []) => ({ id: L.newId(), name, lat, lon, dishes });
const here = { lat: 42.3251, lon: -72.6412, accuracy: 20 };
const north = m => here.lat + m / 111195;

test('distance is right for a known pair (Boston to New York, about 306 km)', () => {
  const d = L.distanceMeters({ lat: 42.3601, lon: -71.0589 }, { lat: 40.7128, lon: -74.006 });
  assert.ok(Math.abs(d - 306000) < 1500, d);
});
test('nearby: inside 150 m yes, outside no, nearest first, three at most', () => {
  const rs = [140, 160, 10, 50, 90].map(m => place(`${m}`, north(m), here.lon));
  assert.deepEqual(L.nearby(rs, here).map(r => r.name), ['10', '50', '90']);
  assert.deepEqual(L.nearby([rs[1]], here), []);
  assert.equal(L.nearby([rs[0]], here).length, 1);
});
test('nearby: ignores places with no spot, no reading, or a hopelessly vague reading', () => {
  const at = place('A', here.lat, here.lon);
  assert.deepEqual(L.nearby([place('B')], here), []);
  assert.deepEqual(L.nearby([at], null), []);
  assert.deepEqual(L.nearby([at], { ...here, accuracy: 5000 }), []);
});
test('restaurants sort by distance, then A to Z for those without a spot', () => {
  const rs = [place('Zed'), place('Far', north(5000), here.lon), place('apple'), place('Near', north(10), here.lon)];
  assert.deepEqual(L.sortRestaurants(rs, here).map(r => r.name), ['Near', 'Far', 'apple', 'Zed']);
  assert.deepEqual(L.sortRestaurants(rs, null).map(r => r.name), ['apple', 'Far', 'Near', 'Zed']);
});
test('distances read naturally', () => {
  assert.equal(L.formatDistance(1), '50 ft');
  assert.equal(L.formatDistance(100), '350 ft');
  assert.equal(L.formatDistance(1609.344), '1.0 mi');
  assert.equal(L.formatDistance(32187), '20 mi');
});
test('verdicts and groups: warnings first', () => {
  const g = entry('great'), b = entry('bad');
  assert.equal(L.verdict(dish('a', b)), 'skip');
  assert.equal(L.verdict(dish('a', null, b)), 'skip');
  assert.equal(L.verdict(dish('a', g, b)), 'split');
  assert.equal(L.verdict(dish('a', g, g)), 'great');
  const groups = L.groupDishes([dish('Soup', g), dish('Quiche', b), dish('Fries', b), dish('Pie', b, g)]);
  assert.deepEqual(groups.map(x => [x.kind, x.dishes.map(d => d.name)]),
    [['skip', ['Fries', 'Quiche']], ['split', ['Pie']], ['great', ['Soup']]]);
});
test('entry date moves only when the rating changes', () => {
  const old = entry('bad', 'sogy');
  assert.equal(L.makeEntry('bad', ' soggy ', old, '2026-12-22').date, '2026-03-05');
  assert.equal(L.makeEntry('bad', ' soggy ', old, '2026-12-22').details, 'soggy');
  assert.equal(L.makeEntry('great', 'better', old, '2026-12-22').date, '2026-12-22');
  assert.equal(L.makeEntry(null, 'x', old), null);
});
test('today uses the local date, even late in the evening', () => {
  assert.equal(L.today(new Date(2026, 11, 22, 23, 30)), '2026-12-22');
});
test('search ignores accents, capitals and curly quotes, and looks in details', () => {
  const rs = [place('Rosie’s Café', null, null, [dish('Quiche', entry('bad', 'Soggy crust')), dish('Soup', entry('great'))]),
    place('Moe', null, null, [dish('Crêpe', entry('great'))])];
  assert.equal(L.search(rs, "rosie's cafe")[0].dishes.length, 2);
  assert.equal(L.search(rs, 'rosies')[0].restaurant.name, 'Rosie’s Café');
  assert.deepEqual(L.search(rs, 'SOGGY')[0].dishes.map(d => d.name), ['Quiche']);
  assert.equal(L.search(rs, 'crepe')[0].restaurant.name, 'Moe');
  assert.deepEqual(L.search(rs, '  '), []);
  assert.deepEqual(L.search(rs, 'taco'), []);
});
test('same-name check ignores case and the item being edited', () => {
  const a = dish('Quiche', entry('bad'));
  assert.equal(L.findByName([a], ' quiche '), a);
  assert.equal(L.findByName([a], 'quiche', a.id), undefined);
});
test('a backup comes back exactly the same', () => {
  const data = { ...L.emptyData(), changes: 4, restaurants: [
    place('Rosie’s', 42.1, -72.5, [dish('Quiche “special” 🥧', entry('bad', 'line 1\nline 2'), entry('great'))]), place('Moe')] };
  const back = L.readBackup(L.backupText(data, '2026-12-22'));
  assert.deepEqual(back, { savedOn: '2026-12-22', data });
});
test('bad backups are refused with a clear message', () => {
  const wrap = data => JSON.stringify({ app: 'deja-chew', data });
  assert.throws(() => L.readBackup('hello'), /complete/);
  assert.throws(() => L.readBackup('null'), /isn’t a Déjà Chew/);
  assert.throws(() => L.readBackup('{"app":"other"}'), /isn’t a Déjà Chew/);
  assert.throws(() => L.readBackup(wrap({ version: 99, restaurants: [] })), /newer/);
  const ok = dish('Q', entry('bad'));
  for (const r of [
    { ...place('A'), name: '' }, place('A', 999, 0), place('A', 10, null),
    place('A', null, null, [dish('Q', null)]), place('A', null, null, [dish('Q', entry('meh'))]),
    place('A', null, null, [ok, ok]),
  ]) assert.throws(() => L.readBackup(wrap({ version: 1, restaurants: [r] })), /damaged/);
});

test('reads a spot from the ways Google and Apple Maps give it', () => {
  const near = (text, lat = 42.36127, lon = -71.05695) => {
    const s = L.readSpot(text);
    assert.ok(Math.abs(s.lat - lat) < 0.0001 && Math.abs(s.lon - lon) < 0.0001, text + ' -> ' + JSON.stringify(s));
  };
  near('42.36127, -71.05695'); near(' (42.36127,-71.05695)\n'); near('42.36127 -71.05695');
  near('42°21\'40.6"N 71°03\'25.0"W'); near('42°21’40.6”N, 71°03’25.0”W');
  near('https://www.google.com/maps/place/X/@42.3700,-71.0700,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d42.36127!4d-71.05695!16s');
  near('https://www.google.com/maps/search/?api=1&query=42.36127%2C-71.05695');
  near('https://maps.google.com/?q=42.36127,-71.05695');
  near('https://maps.apple.com/place?address=41&coordinate=42.36127,-71.05695&name=X');
  near('-33.85678, 151.21530', -33.85678, 151.2153);
});
test('refuses anything that does not hold the place itself', () => {
  assert.equal(L.readSpot('https://maps.app.goo.gl/AbC123xyz').problem, 'short link');
  for (const t of ['41 Union St, Boston, MA 02108', 'Rosie', '(413) 555-0123', '95.12345, 10.12345', '0.0000, 0.0000', '42.36127', '',
    'https://www.google.com/maps/@42.37000,-71.07000,17z']) assert.equal(L.readSpot(t).problem, 'none', t);
});
