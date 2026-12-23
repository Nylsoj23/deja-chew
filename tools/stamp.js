// Gives sw.js a version made from the app's files. Run before every publish: npm run stamp
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const at = f => fileURLToPath(new URL('../' + f, import.meta.url));
const LINE = /const VERSION = '[^']*';/;

export function currentStamp() {
  const sw = readFileSync(at('sw.js'), 'utf8');
  const files = [...sw.match(/const FILES = \[([\s\S]*?)\];/)[1].matchAll(/'([^']+)'/g)]
    .map(m => m[1]).filter(f => f !== './');
  const hash = createHash('sha256').update(sw.replace(LINE, ''));
  for (const f of files) hash.update(f).update(readFileSync(at(f)));
  return { wanted: hash.digest('hex').slice(0, 10), found: sw.match(LINE)[0].split("'")[1], files };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { wanted } = currentStamp();
  writeFileSync(at('sw.js'), readFileSync(at('sw.js'), 'utf8').replace(LINE, `const VERSION = '${wanted}';`));
  console.log('Stamped', wanted);
}
