import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { currentStamp } from '../tools/stamp.js';

test('sw.js is stamped for the current files (if this fails: npm run stamp)', () => {
  const { wanted, found } = currentStamp();
  assert.equal(found, wanted);
});
test('every script the app uses is kept for offline use', () => {
  const root = new URL('..', import.meta.url);
  const { files } = currentStamp();
  for (const f of readdirSync(root).filter(f => f.endsWith('.js') && f !== 'sw.js')) assert.ok(files.includes(f), f);
});
