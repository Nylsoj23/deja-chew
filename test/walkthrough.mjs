// Walks through the whole app in Chrome, including things going wrong. Uses its own copy and pretend notes.
// Run: npm run walkthrough   (or one part: node test/walkthrough.mjs forms)
import { spawn, execSync } from 'node:child_process';
import { cpSync, readFileSync, writeFileSync, rmSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const APP = fileURLToPath(new URL('..', import.meta.url)), SELF = fileURLToPath(import.meta.url);
const PARTS = ['location', 'forms', 'backup', 'offline'], part = process.argv[2];
if (!part) {
  const codes = await Promise.all(PARTS.map(p => new Promise(done => {
    let out = ''; const c = spawn('node', [SELF, p]);
    c.stdout.on('data', d => out += d); c.stderr.on('data', d => out += d);
    c.on('close', code => { console.log(`\n== ${p}\n${out.trim()}`); done(code); });
  })));
  process.exit(codes.some(Boolean) ? 1 : 0);
}
const S = mkdtempSync(join(tmpdir(), 'deja-chew-')), site = S + '/site', prof = S + '/prof';
cpSync(APP, site, { recursive: true }); mkdirSync(prof);
const PORT = 3090 + PARTS.indexOf(part), DEBUG = 9330 + PARTS.indexOf(part), URL_ = `http://localhost:${PORT}/`;
const serve = () => spawn('node', [APP + 'tools/serve.js', PORT, site], { stdio: 'ignore' });
let server = serve();
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', '--remote-debugging-port=' + DEBUG, `--user-data-dir=${prof}`, '--window-size=375,812', 'about:blank'], { stdio: 'ignore' });
const wait = ms => new Promise(r => setTimeout(r, ms));
let t; for (let i = 0; i < 40 && !t; i++) { await wait(250); try { t = (await (await fetch(`http://127.0.0.1:${DEBUG}/json`)).json()).find(x => x.type === 'page'); } catch {} }
const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
let n = 0; const waiting = {}, errors = [];
ws.onmessage = m => { const d = JSON.parse(m.data); if (d.id) waiting[d.id]?.(d);
  if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description);
  if (d.method === 'Log.entryAdded' && d.params.entry.level === 'error') errors.push(d.params.entry.text + ' ' + (d.params.entry.url||'')); };
const cmd = (method, params = {}) => new Promise(r => { waiting[++n] = r; ws.send(JSON.stringify({ id: n, method, params })); });
const js = async e => { const r = await cmd('Runtime.evaluate', { expression: `(async()=>{${e}})()`, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception.description); return r.result.result.value; };
for (const d of ['Page', 'Runtime', 'Log', 'Network']) await cmd(d + '.enable');
await cmd('Page.addScriptToEvaluateOnNewDocument', { source: `
  window.wait=ms=>new Promise(r=>setTimeout(r,ms));
  window.tap=t=>{const x=[...document.querySelectorAll('button')].find(b=>b.textContent.includes(t)&&b.offsetParent);if(!x)throw new Error('no button: '+t);x.click()};
  window.type=(sel,v)=>{const e=document.querySelector(sel);e.value=v;e.dispatchEvent(new Event('input'))};
  window.txt=()=>document.getElementById('app').innerText; window.toastText=()=>document.getElementById('toast').textContent;` });
const open = async (u = URL_) => { await cmd('Page.navigate', { url: 'about:blank' }); await cmd('Page.navigate', { url: u }); await wait(900); };
const perm = s => cmd('Browser.setPermission', { permission: { name: 'geolocation' }, setting: s, origin: URL_.slice(0, -1) });
const at = (latitude, longitude, accuracy = 15) => cmd('Emulation.setGeolocationOverride', { latitude, longitude, accuracy });
const put = d => js(`localStorage.clear(); localStorage.setItem('deja-chew.notes', ${JSON.stringify(typeof d === 'string' ? d : JSON.stringify(d))})`);
let bad = 0, s = ''; const check = (name, ok, extra = '') => { if (!ok) bad++; console.log(ok ? 'PASS' : 'FAIL', name, ok ? '' : extra); };
const e = (rating, details = '') => ({ rating, details, date: '2026-03-05' });
const R = (id, lat, lon, dishes = []) => ({ id, name: id, lat, lon, dishes });
const base = { version: 1, lastBackup: null, changes: 0, restaurants: [R('Rosie', 42.3251, -72.6412, [{ id: 'q', name: 'Quiche', me: e('bad', 'soggy'), gio: null }]), R('Nextdoor', 42.3253, -72.6412), R('Faraway', 42.4, -72.6)] };
try {
  if (part === 'location') {
  await perm('granted'); await at(42.4, -72.6);
  await open(); await put(base); await open();
  check('one place close by is recognized on launch', (await js('return txt()')).includes('Looks like you’re at\n\nFaraway'), await js('return txt()'));
  await at(42.3252, -72.6412); 
  await js(`const r=Date.now; Date.now=()=>r()+200000; document.dispatchEvent(new Event('visibilitychange')); await wait(500)`);
  s = await js('return txt()');
  check('coming back later at a new place re-checks; two close by are offered', s.includes('Which one are you at?') && !s.includes('Looks like'), s);
  await at(42.3252, -72.6412, 5000); await open(); s = await js('return txt()');
  check('very rough location makes no claim', !/Looks like|Which one/.test(s) && s.includes('Rosie'), s);
  await js(`tap('Nextdoor'); tap('Update the spot'); await wait(100); tap('Replace'); await wait(500)`);
  check('rough reading is not saved as a spot', (await js(`return toastText()`)).includes('too rough') && (await js(`return localStorage['deja-chew.notes']`)).includes('42.3253'));
  await perm('denied'); await open(); s = await js('return txt()');
  await js(`tap('Rosie'); tap('Set the spot from Google Maps'); await wait(100); type('#spot','https://maps.app.goo.gl/abc'); tap('Save this spot')`);
  check('short Google link: explains, saves nothing', (await js('return txt()')).includes('doesn’t include the location'));
  await js(`type('#spot','41.40338, 2.17403'); await wait(50)`); check('pasted location: offers a map link to check', (await js(`return document.querySelector('.found a').href`)).endsWith('query=41.40338,2.17403') && await js(`return !document.querySelector('.found').hidden`));
  await js(`tap('Save this spot'); await wait(300)`); check('pasted location is saved, dishes untouched', await js(`const r=JSON.parse(localStorage['deja-chew.notes']).restaurants.find(x=>x.name==='Rosie'); return r.lat===41.40338&&r.lon===2.17403&&r.dishes.length===1&&document.querySelector('h1').textContent==='Rosie'`));
  await perm('granted'); await at(41.4035, 2.1741); await open(); check('later, at that spot, it is recognized', (await js('return txt()')).includes('Looks like you’re at\n\nRosie'), await js('return txt()'));
  await perm('denied'); await open(); s = await js('return txt()');
  check('location refused: explains, list still there', s.includes('Location is off') && s.includes('Rosie'), s);
  await js(`tap('New restaurant'); type('#name','Refused Diner'); tap('here now'); await wait(500)`);
  check('location refused: new restaurant still saved', (await js('return document.querySelector("h1").textContent')) === 'Refused Diner' && (await js('return toastText()')).startsWith('Saved. Location is turned off'));
  }
  if (part === 'forms') {
  await open(); await put({ ...base, restaurants: [...base.restaurants, R('Diner', null, null)] }); await open(); await js(`tap('Diner'); await wait(100)`);
  // form rules
  await js(`tap('Add a dish'); tap('Save')`); check('dish needs a name', (await js('return txt()')).includes('name of the dish first'));
  await js(`type('#name','Pie'); tap('Save')`); check('dish needs a rating', (await js('return txt()')).includes('at least one of you'));
  await js(`type('#details-gio','yum'); document.querySelectorAll('.rate.great')[0].click(); tap('Save')`); check('Gio details need a rating', (await js('return txt()')).includes('Gio’s details'));
  await js(`tap('Cancel'); await wait(100)`); check('leaving a half-written dish asks first', await js(`return document.getElementById('ask').open`));
  await js(`document.getElementById('ask-no').click(); await wait(100)`); check('staying keeps what was typed', (await js(`return document.getElementById('details-gio').value`)) === 'yum');
  await js(`document.querySelectorAll('.rate.great')[1].click(); type('#details-gio','<img src=x onerror=alert(1)> '+'long words '.repeat(300)+'W'.repeat(200)); tap('Save'); await wait(200)`);
  check('code-like and very long details show as plain text, no sideways scroll', await js(`return txt().includes('<img src=x') && document.documentElement.scrollWidth<=innerWidth`));
  await js(`tap('Add a dish'); type('#name','pie')`); check('same dish twice is pointed out', (await js('return txt()')).includes('You already have Pie here'));
  await js(`tap('Open it'); await wait(100)`); check('and opens the existing one', (await js('return document.querySelector("#name").value')) === 'Pie');
  await js(`tap('Delete dish'); await wait(100); document.getElementById('ask-yes').click(); await wait(300)`); check('delete dish', (await js('return txt()')).includes('No dishes yet'), await js('return txt()'));
  await js(`tap('Rename'); type('#name','Renamed Diner'); tap('Save'); await wait(300)`); check('rename', (await js('return document.querySelector("h1").textContent')) === 'Renamed Diner');
  await js(`tap('Delete restaurant'); await wait(100); document.getElementById('ask-yes').click(); await wait(300)`); s = await js('return txt()'); check('delete restaurant returns home', !s.includes('Renamed') && s.includes('All restaurants'), s);
  await js(`type('.search','SOGGY')`); s = await js('return txt()'); check('search finds words in details', s.includes('Quiche') && !s.includes('Faraway'), s);
  await js(`type('.search','taco')`); check('search with no match', (await js('return txt()')).includes('matches “taco.”'));
  }
  if (part === 'backup') {
  await open();
  // backup
  await put({ ...base, changes: 10 }); await open(); check('backup reminder after 10 changes', (await js('return txt()')).includes('10 changes since'));
  await js(`tap('Backup'); navigator.canShare=()=>true; navigator.share=async()=>{throw new DOMException('x','AbortError')}; tap('Save a backup'); await wait(200)`);
  check('closing the share sheet does not count as a backup', (await js('return txt()')).includes('haven’t made a backup'));
  await js(`navigator.share=async()=>{throw new DOMException('x','NotAllowedError')}; tap('Save a backup'); await wait(200)`); check('failed share offers copying', (await js('return txt()')).includes('Copy backup instead'));
  await js(`navigator.share=async d=>{window.top.name=await d.files[0].text()}; tap('Save a backup'); await wait(300)`);
  check('backup recorded and reminder cleared', (await js('return txt()')).includes('Last backup:') && (await js(`return JSON.parse(localStorage['deja-chew.notes']).changes`)) === 0);
  const file = await js('return window.name'); writeFileSync(S + '/b.json', file); writeFileSync(S + '/half.json', file.slice(0, 200));
  const pick = async f => { const doc = await cmd('DOM.getDocument'); const q = await cmd('DOM.querySelector', { nodeId: doc.result.root.nodeId, selector: 'input[type=file]' }); await cmd('DOM.setFileInputFiles', { files: [f], nodeId: q.result.nodeId }); await wait(300); };
  await js(`localStorage.clear()`); await open(URL_ + '#/settings');
  await pick(S + '/half.json'); check('half a backup file is refused', (await js('return toastText()')).includes('Nothing was changed'));
  await pick(S + '/b.json'); check('restore says what is inside', (await js(`return document.getElementById('ask-text').textContent`)).includes('3 restaurants and 1 dish'), await js(`return document.getElementById('ask-text').textContent`));
  await js(`document.getElementById('ask-yes').click(); await wait(300)`); check('restore brings everything back', JSON.stringify(JSON.parse(await js(`return localStorage['deja-chew.notes']`)).restaurants) === JSON.stringify(base.restaurants));
  // damage
  await js(`localStorage['deja-chew.notes']='{"ver'; localStorage['deja-chew.notes.previous']=${JSON.stringify(JSON.stringify(base))}`); await open(); s = await js('return txt()'); check('damaged notes: spare copy used, and says so', s.includes('Rosie') && s.includes('just before the last change'), s);
  await put(base); await open(); await js(`Storage.prototype.setItem=()=>{throw new Error('full')}; tap('New restaurant'); type('#name','X'); tap('not there'); await wait(200)`);
  check('phone full: says so and keeps the form', (await js('return toastText()')).includes('couldn’t save') && (await js('return document.querySelector("#name").value')) === 'X');
  // Safari tab
  const add = await cmd('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(navigator,'standalone',{value:false})` }); await open(); check('opened in Safari: asks to add to home screen', (await js('return txt()')).includes('home screen first'));
  await cmd('Page.removeScriptToEvaluateOnNewDocument', { identifier: add.result.identifier });
  }
  if (part === 'offline') {
  await open(); await put(base); await open(); await wait(800);
  // offline + update
  const before = errors.length; server.kill(); await wait(500); await open(); check('opens with no connection', (await js('return txt()')).includes('Rosie'));
  check('icons and styles work offline', await js(`return getComputedStyle(document.querySelector('.button')).minHeight==='50px' && (await fetch('icons/plate-192.png')).ok`)); errors.length = before;
  server = serve(); await wait(700);
  writeFileSync(site + '/app.js', readFileSync(site + '/app.js', 'utf8').replace("'All restaurants'", "'Every restaurant'").replace('All restaurants, nearest first', 'Every restaurant, nearest'));
  execSync('node tools/stamp.js', { cwd: site }); await open(); await wait(1500); await open(); s = await js('return txt()');
  check('a new version arrives by the second opening, notes intact', s.includes('Every restaurant') && s.includes('Rosie'), s);
  }
  check('no unexpected errors', errors.length === 0, errors.join('\n'));
} catch (x) { bad++; console.log('CRASH', x.message, await js('return txt()').catch(() => '')); }
finally { ws.close(); chrome.kill(); server.kill(); console.log(bad ? `${bad} FAILED` : 'ALL PASSED'); await wait(300); try { rmSync(S, { recursive: true, force: true, maxRetries: 3 }); } catch {} process.exit(bad ? 1 : 0); }
