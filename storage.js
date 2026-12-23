// The only file that reads or writes the saved notes.
import { emptyData, validate } from './logic.js';

const MAIN = 'deja-chew.notes';
const SPARE = 'deja-chew.notes.previous';
const DAMAGED = 'deja-chew.notes.damaged';

const read = (store, key) => {
  const text = store.getItem(key);
  if (text === null) return { missing: true };
  try { return { data: validate(JSON.parse(text)) }; } catch { return { broken: text }; }
};

/** status: 'ok', 'recovered' (used the spare copy) or 'damaged' (neither copy could be read). */
export function load(store = localStorage) {
  const main = read(store, MAIN);
  if (main.data) return { data: main.data, status: 'ok' };
  const spare = read(store, SPARE);
  if (main.missing && spare.missing) return { data: emptyData(), status: 'ok' };
  // Put unreadable notes aside before anything can overwrite them.
  const broken = main.broken ?? spare.broken;
  if (broken) try { store.setItem(DAMAGED, broken); } catch { /* full: the original stays in place */ }
  return spare.data
    ? { data: spare.data, status: 'recovered' }
    : { data: emptyData(), status: 'damaged' };
}

/** Saves, keeping the last good version as a spare. Throws if the phone refuses. */
export function save(data, store = localStorage) {
  const text = JSON.stringify(validate(data));
  const current = store.getItem(MAIN);
  if (current !== null && read(store, MAIN).data) store.setItem(SPARE, current);
  store.setItem(MAIN, text);
}
