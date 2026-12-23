import test from 'node:test';
import assert from 'node:assert/strict';
import { load, save } from '../storage.js';
import { emptyData } from '../logic.js';

const MAIN = 'deja-chew.notes', SPARE = MAIN + '.previous', DAMAGED = MAIN + '.damaged';
function fakeStore(init = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
}
const withPlace = name => ({ ...emptyData(), restaurants: [{ id: name, name, lat: null, lon: null, dishes: [] }] });

test('first run starts empty', () => {
  assert.deepEqual(load(fakeStore()), { data: emptyData(), status: 'ok' });
});
test('save then load, with the previous version kept as a spare', () => {
  const s = fakeStore();
  save(withPlace('A'), s); save(withPlace('B'), s);
  assert.equal(load(s).data.restaurants[0].name, 'B');
  assert.equal(JSON.parse(s.getItem(SPARE)).restaurants[0].name, 'A');
});
test('damaged notes: falls back to the spare and keeps the damaged text', () => {
  const s = fakeStore({ [MAIN]: '{"versi', [SPARE]: JSON.stringify(withPlace('A')) });
  const got = load(s);
  assert.equal(got.status, 'recovered');
  assert.equal(got.data.restaurants[0].name, 'A');
  assert.equal(s.getItem(DAMAGED), '{"versi');
});
test('saving after a recovery does not replace the good spare with the damaged copy', () => {
  const s = fakeStore({ [MAIN]: '{"versi', [SPARE]: JSON.stringify(withPlace('A')) });
  save(withPlace('B'), s);
  assert.equal(JSON.parse(s.getItem(SPARE)).restaurants[0].name, 'A');
});
test('both copies damaged: says so and sets the text aside', () => {
  const s = fakeStore({ [MAIN]: 'x', [SPARE]: 'y' });
  assert.equal(load(s).status, 'damaged');
  assert.equal(s.getItem(DAMAGED), 'x');
});
test('invalid notes are never written over good ones', () => {
  const s = fakeStore();
  save(withPlace('A'), s);
  assert.throws(() => save({ version: 1, restaurants: [{ name: '' }] }, s));
  assert.equal(load(s).data.restaurants[0].name, 'A');
});
test('a full phone raises an error and leaves the old notes alone', () => {
  const s = fakeStore();
  save(withPlace('A'), s);
  const full = { getItem: s.getItem, setItem: () => { throw new Error('QuotaExceededError'); } };
  assert.throws(() => save(withPlace('B'), full));
  assert.equal(load(s).data.restaurants[0].name, 'A');
});
