// Screens and taps. Text is always added as text, never as HTML, so any note is safe to show.
import * as L from './logic.js';
import { load, save } from './storage.js';
import { readLocation } from './location.js';

const NAMES = { me: 'Me', gio: 'Gio' };
const RATINGS = { bad: { icon: '👎', word: 'Disappointing' }, great: { icon: '👍', word: 'Great' } };
const GROUPS = { skip: 'Skip', split: 'You two disagree', great: 'Order again' };

const root = document.getElementById('app');
const loaded = load();
let data = loaded.data;
let pos = null;            // latest location reading
let posAt = 0;             // when it was taken
let locating = null;       // 'looking', 'denied', 'unavailable' or null
let query = '';
let refreshHome = null;    // set while the home screen is showing
let isDirty = () => false; // set by forms

// ---- Small helpers ----

function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat(Infinity).filter(c => c !== null && c !== undefined && c !== false));
  return el;
}
const button = (label, onclick, cls = 'button', props = {}) =>
  h('button', { type: 'button', class: cls, onclick, ...props }, label);
const plural = (n, word, many = word + 's') => `${n} ${n === 1 ? word : many}`;

let toastTimer;
function toast(message, ms = 4000) {
  const t = document.getElementById('toast');
  t.textContent = message;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

function ask(text, yes, danger = false) {
  const box = document.getElementById('ask');
  const yesButton = document.getElementById('ask-yes');
  document.getElementById('ask-text').textContent = text;
  yesButton.textContent = yes;
  yesButton.classList.toggle('danger', danger);
  return new Promise(resolve => {
    yesButton.onclick = () => box.close('yes');
    document.getElementById('ask-no').onclick = () => box.close('no');
    box.returnValue = 'no';
    box.onclose = () => resolve(box.returnValue === 'yes');
    box.showModal();
  });
}

/** Changes a copy, saves it, and only then uses it. Returns false if the phone couldn't save. */
function update(change) {
  const next = structuredClone(data);
  change(next);
  next.changes += 1;
  return commit(next);
}
function commit(next) {
  try { save(next); } catch {
    toast('Your iPhone couldn’t save that. It may be out of space.', 8000);
    return false;
  }
  data = next;
  navigator.storage?.persist?.().catch(() => {});
  return true;
}
const findRestaurant = (d, id) => d.restaurants.find(r => r.id === id);

// ---- Moving between screens ----

const step = () => history.state?.step ?? 0;
function go(path, { replace = false } = {}) {
  history[replace ? 'replaceState' : 'pushState']({ step: replace ? step() : step() + 1 }, '', '#' + path);
  render();
}
function back(fallback) {
  if (step() > 0) history.back(); else go(fallback, { replace: true });
}
async function leave(fallback) {
  if (isDirty() && !await ask('Leave without saving?', 'Leave', true)) return;
  back(fallback);
}
addEventListener('popstate', () => render());

function render() {
  refreshHome = null;
  isDirty = () => false;
  const [, page, id, sub, dishId] = location.hash.slice(1).split('/');
  const r = page === 'r' ? findRestaurant(data, id) : null;
  const dish = r?.dishes.find(d => d.id === dishId);
  let screen;
  if (page === 'new') screen = restaurantForm();
  else if (page === 'settings') screen = settings();
  else if (r && sub === 'rename') screen = restaurantForm(r);
  else if (r && sub === 'where') screen = whereForm(r);
  else if (r && sub === 'add') screen = dishForm(r);
  else if (r && dish) screen = dishForm(r, dish);
  else if (r) screen = restaurant(r);
  else screen = home();
  root.replaceChildren(...screen);
  scrollTo(0, 0);
  refreshHome?.();
}

const topBar = (backLabel, onBack, title) => h('header', { class: 'top' },
  button(['‹ ', backLabel], onBack, 'back'), h('h1', {}, title));
const bottomBar = (...items) => h('div', { class: 'bottom' }, items);

// ---- Location ----

async function locate() {
  // No point asking permission until there's a saved spot to compare with.
  if (locating === 'looking' || !data.restaurants.some(L.hasSpot)) return;
  locating = 'looking';
  refreshHome?.();
  try {
    pos = await readLocation();
    posAt = Date.now();
    locating = null;
  } catch (e) {
    pos = null;
    locating = e.message;
  }
  refreshHome?.();
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  // iPhones resume a web app rather than restarting it, so yesterday's restaurant could still be up.
  if (Date.now() - posAt > 3 * 60 * 1000) { pos = null; locate(); }
  navigator.serviceWorker?.getRegistration().then(reg => reg?.update()).catch(() => {});
});

/** A reading good enough to remember, or null after explaining why not. */
async function spotForHere(failPrefix = '') {
  try {
    const p = await readLocation();
    if (p.accuracy > L.MAX_SPOT_ACCURACY) {
      toast(`${failPrefix}Your iPhone’s location was too rough to use. Try “Remember this spot” again in a moment.`, 9000);
      return null;
    }
    pos = p;
    posAt = Date.now();
    locating = null;
    return { lat: p.lat, lon: p.lon };
  } catch (e) {
    toast(failPrefix + (e.message === 'denied'
      ? 'Location is turned off for this app, so the spot wasn’t remembered.'
      : 'Your iPhone couldn’t find the location. Try “Remember this spot” again in a moment.'), 9000);
    return null;
  }
}

// ---- Dishes, as shown on home and restaurant screens ----

function dishCard(r, dish) {
  return h('li', {}, h('button', { type: 'button', class: `dish ${L.verdict(dish)}`, onclick: () => go(`/r/${r.id}/d/${dish.id}`) },
    h('span', { class: 'dish-name' }, dish.name),
    L.PEOPLE.filter(p => dish[p]).map(p => h('span', { class: 'said' },
      h('span', { class: 'who' },
        h('span', { role: 'img', 'aria-label': RATINGS[dish[p].rating].word }, RATINGS[dish[p].rating].icon),
        ` ${NAMES[p]}`, h('span', { class: 'when' }, ` · ${L.monthYear(dish[p].date)}`)),
      dish[p].details && h('span', { class: 'details' }, dish[p].details)))));
}
const dishGroups = (r, level = 'h2') => L.groupDishes(r.dishes).map(g => [
  h(level, { class: 'group' }, GROUPS[g.kind]),
  h('ul', { class: 'dishes' }, g.dishes.map(d => dishCard(r, d))),
]);

// ---- Home ----

function home() {
  const banner = h('div', {}), live = h('div', {});
  const any = data.restaurants.length > 0;
  refreshHome = () => {
    banner.replaceChildren(...homeNotices());
    live.replaceChildren(...(query.trim() ? results() : [here(), everyPlace()]).flat(Infinity).filter(Boolean));
  };
  const box = h('input', {
    type: 'search', class: 'search', value: query, placeholder: 'Search restaurants and dishes',
    'aria-label': 'Search restaurants and dishes', autocomplete: 'off', enterkeyhint: 'search',
    oninput: e => { query = e.target.value; refreshHome(); },
    onkeydown: e => { if (e.key === 'Enter') e.target.blur(); },
  });
  return [
    h('header', { class: 'top home' }, h('h1', {}, 'Déjà Chew'), button('Backup', () => go('/settings'), 'text-button')),
    h('main', {}, banner, any ? box : welcome(), live),
    bottomBar(button('New restaurant', () => go('/new'))),
  ];
}

const welcome = () => h('section', { class: 'welcome' },
  h('img', { src: 'icons/plate-192.png', alt: '', width: 96, height: 96 }),
  h('h2', {}, 'Have we eaten this before?'),
  h('p', {}, 'Next time a dish is wonderful, or a real letdown, add the restaurant here. You’ll see your note when you come back.'));

function homeNotices() {
  const list = [];
  if (navigator.standalone === false) {
    list.push(h('p', { class: 'notice' }, h('strong', {}, 'Put Déjà Chew on your home screen first. '),
      'Tap the lines at the left of Safari’s address bar, then Share, then “Add to Home Screen.” Open it from its icon. Notes added here in Safari won’t show up there.'));
  }
  if (loaded.status !== 'ok') {
    list.push(h('p', { class: 'notice' }, loaded.status === 'recovered'
      ? 'Your latest notes couldn’t be read, so this is the copy from just before the last change.'
      : 'Your notes couldn’t be read. If you have a backup, tap Backup to restore it. The unreadable copy has been kept.'));
  }
  if (data.changes >= L.REMIND_AFTER) {
    list.push(h('p', { class: 'notice' }, `You’ve made ${data.changes} changes since your last backup. `,
      button('Back up now', () => go('/settings'), 'link')));
  }
  return list;
}

function here() {
  if (!data.restaurants.some(L.hasSpot)) return null;
  if (locating === 'looking') return h('p', { class: 'quiet-line' }, 'Checking where you are…');
  if (locating) {
    return h('p', { class: 'quiet-line' }, locating === 'denied'
      ? 'Location is off, so pick your restaurant below. ' : 'Couldn’t find your location. Pick your restaurant below. ',
    button('Try again', locate, 'link'));
  }
  const close = L.nearby(data.restaurants, pos);
  if (!close.length) return null;
  if (close.length > 1) {
    return h('section', { class: 'check' }, h('p', { class: 'check-label' }, 'Which one are you at?'),
      close.map(r => button(r.name, () => go(`/r/${r.id}`), 'choice')));
  }
  const [r] = close;
  return h('section', { class: 'check' },
    h('p', { class: 'check-label' }, 'Looks like you’re at'),
    h('h2', { class: 'check-name' }, button(r.name, () => go(`/r/${r.id}`), 'plain')),
    r.dishes.length ? dishGroups(r, 'h3') : h('p', {}, 'No dishes saved here yet.'),
    button('Add a dish here', () => go(`/r/${r.id}/add`)));
}

function tally(r) {
  const groups = L.groupDishes(r.dishes);
  const n = kind => groups.find(g => g.kind === kind)?.dishes.length;
  return [n('skip') && `${n('skip')} to skip`, n('great') && `${n('great')} to order again`,
    n('split') && `${n('split')} split`].filter(Boolean).join(', ') || 'No dishes yet';
}

function everyPlace() {
  if (!data.restaurants.length) return null;
  return [h('h2', { class: 'group' }, pos ? 'All restaurants, nearest first' : 'All restaurants'),
    h('ul', { class: 'places' }, L.sortRestaurants(data.restaurants, pos).map(r => h('li', {},
      h('button', { type: 'button', class: 'place', onclick: () => go(`/r/${r.id}`) },
        h('span', { class: 'place-name' }, r.name),
        pos && L.hasSpot(r) && h('span', { class: 'far' }, L.formatDistance(L.distanceMeters(pos, r))),
        h('span', { class: 'tally' }, tally(r))))))];
}

function results() {
  const found = L.search(data.restaurants, query);
  if (!found.length) return [h('p', { class: 'quiet-line' }, `Nothing saved matches “${query.trim()}.”`)];
  return found.map(({ restaurant: r, dishes }) => h('section', {},
    h('h2', { class: 'group' }, button(r.name, () => go(`/r/${r.id}`), 'plain')),
    dishes.length ? dishGroups({ ...r, dishes }, 'h3') : h('p', { class: 'quiet-line' }, 'No dishes saved here yet.')));
}

// ---- One restaurant ----

function restaurant(r) {
  const spotButton = button(L.hasSpot(r) ? 'Update the spot' : 'Remember this spot', async () => {
    if (L.hasSpot(r) && !await ask(`Replace the saved spot for ${r.name} with where you are right now?`, 'Replace')) return;
    spotButton.disabled = true;
    spotButton.textContent = 'Finding your spot…';
    const spot = await spotForHere();
    if (spot && update(d => Object.assign(findRestaurant(d, r.id), spot))) toast('Got it. I’ll recognize this place next time.');
    if (location.hash === `#/r/${r.id}`) render();
  }, 'button quiet');
  return [
    topBar('Restaurants', () => back('/'), r.name),
    h('main', {},
      r.dishes.length ? dishGroups(r) : h('p', { class: 'quiet-line' }, 'No dishes yet. Add one that was really great, or a real disappointment.'),
      h('section', { class: 'manage' },
        h('p', {}, L.hasSpot(r) ? 'Déjà Chew knows where this is.' : 'Déjà Chew doesn’t know where this is yet. When you’re there, tap “Remember this spot.” From anywhere else, use Google Maps.'),
        spotButton,
        button('Set the spot from Google Maps', () => go(`/r/${r.id}/where`), 'button quiet'),
        button('Rename', () => go(`/r/${r.id}/rename`), 'button quiet'),
        button('Delete restaurant', async () => {
          const also = r.dishes.length ? ` and its ${plural(r.dishes.length, 'dish', 'dishes')}` : '';
          if (!await ask(`Delete ${r.name}${also}?`, 'Delete', true)) return;
          if (update(d => { d.restaurants = d.restaurants.filter(x => x.id !== r.id); })) back('/');
        }, 'button quiet danger'))),
    bottomBar(button('Add a dish', () => go(`/r/${r.id}/add`))),
  ];
}

// ---- Forms ----

const showError = (el, message) => { el.textContent = message; el.hidden = !message; };
const errorLine = () => h('p', { class: 'error', role: 'alert', hidden: true });

function nameField(label, value, placeholder, onEdit) {
  const input = h('input', { type: 'text', id: 'name', value, placeholder, autocomplete: 'off', autocapitalize: 'words', maxlength: 100, oninput: onEdit });
  return { input, field: h('div', { class: 'field' }, h('label', { for: 'name' }, label), input) };
}

function restaurantForm(existing) {
  const error = errorLine(), same = h('p', { class: 'hint', hidden: true });
  const { input, field } = nameField('Restaurant name', existing?.name ?? '', 'Rosie’s Café', () => {
    showError(error, '');
    const twin = L.findByName(data.restaurants, input.value, existing?.id);
    same.hidden = !twin;
    if (twin) same.replaceChildren(`You already have ${twin.name}. `, button('Open it', () => go(`/r/${twin.id}`, { replace: true }), 'link'));
  });
  isDirty = () => input.value.trim() !== (existing?.name ?? '');
  let done = false;

  const finish = (spot) => {
    if (done || !form.isConnected) return;
    const name = input.value.trim();
    if (existing) {
      if (update(d => { findRestaurant(d, existing.id).name = name; })) back(`/r/${existing.id}`);
      return;
    }
    const id = L.newId();
    if (!update(d => d.restaurants.push({ id, name, lat: spot?.lat ?? null, lon: spot?.lon ?? null, dishes: [] }))) return;
    done = true;
    go(`/r/${id}`, { replace: true });
  };
  const named = () => {
    if (input.value.trim()) return true;
    showError(error, 'Type the restaurant’s name first.');
    input.focus();
    return false;
  };
  const hereButton = button('Save, I’m here now', async () => {
    if (!named()) return;
    hereButton.disabled = true;
    hereButton.textContent = 'Finding your spot…';
    const spot = await spotForHere('Saved. ');
    finish(spot);
  });
  const form = h('form', { onsubmit: e => { e.preventDefault(); if (existing && named()) finish(); else input.blur(); } },
    field, same, error,
    !existing && h('p', { class: 'hint' }, 'If you’re at the restaurant, Déjà Chew can remember the spot and recognize it next time.'));
  return [
    topBar('Cancel', () => leave(existing ? `/r/${existing.id}` : '/'), existing ? 'Rename' : 'New restaurant'),
    h('main', {}, form),
    existing ? bottomBar(button('Save', () => named() && finish()))
      : bottomBar(hereButton, button('Save, I’m not there', () => named() && finish(), 'button quiet')),
  ];
}

function whereForm(r) {
  let spot = null;
  const error = errorLine();
  const mapLink = h('a', { target: '_blank', rel: 'noopener' }, 'Check it on Google Maps');
  const found = h('p', { class: 'found', role: 'status', hidden: true }, 'Found the spot. ', mapLink);
  const input = h('input', {
    type: 'text', id: 'spot', placeholder: '41.40338, 2.17403', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false',
    oninput: () => {
      const got = input.value.trim() ? L.readSpot(input.value) : null;
      spot = got && !got.problem ? got : null;
      found.hidden = !spot;
      if (spot) mapLink.href = `https://www.google.com/maps/search/?api=1&query=${spot.lat},${spot.lon}`;
      showError(error, got?.problem === 'short link'
        ? 'That link doesn’t include the location itself. Follow the steps below to copy the two numbers instead.' : '');
    },
  });
  isDirty = () => Boolean(input.value.trim());
  const submit = () => {
    if (!spot) {
      if (error.hidden) showError(error, 'That isn’t a location I can read. It should be two numbers, like 41.40338, 2.17403.');
      return;
    }
    if (update(d => Object.assign(findRestaurant(d, r.id), spot))) {
      back(`/r/${r.id}`);
      toast('Got it. I’ll recognize this place when you’re there.');
    }
  };
  return [
    topBar('Cancel', () => leave(`/r/${r.id}`), 'Where is it?'),
    h('main', {},
      h('p', { class: 'at' }, r.name),
      h('form', { onsubmit: e => { e.preventDefault(); input.blur(); } },
        h('div', { class: 'field' }, h('label', { for: 'spot' }, 'Paste the location'), input), found, error),
      h('h2', { class: 'group' }, 'How to copy it'),
      h('ol', { class: 'steps' },
        h('li', {}, h('a', { href: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(r.name)}`, target: '_blank', rel: 'noopener' }, `Find ${r.name} in Google Maps`), ' and zoom in close.'),
        h('li', {}, 'Touch and hold a blank spot right beside it, until a red pin drops.'),
        h('li', {}, 'Swipe up on the pin’s details to find two numbers with a comma between them. Copy them.'),
        h('li', {}, 'Come back here and paste.'))),
    bottomBar(button('Save this spot', submit)),
  ];
}

function personField(person, entry, onEdit) {
  let rating = entry?.rating ?? null;
  const text = h('textarea', {
    id: `details-${person}`, rows: 3, maxlength: 5000, value: entry?.details ?? '', autocapitalize: 'sentences',
    'aria-label': `Details from ${NAMES[person]}`, placeholder: 'What was it like?',
    oninput: () => { grow(); onEdit(); },
  });
  const grow = () => { text.style.height = 'auto'; text.style.height = `${text.scrollHeight + 2}px`; };
  const pill = button('+ Add details', () => { show(true); text.focus(); }, 'pill', { 'aria-label': `Add details from ${NAMES[person]}` });
  const show = open => { pill.hidden = open; text.hidden = !open; if (open) requestAnimationFrame(grow); };
  show(Boolean(entry?.details));
  const choices = ['great', 'bad'].map(kind => button(`${RATINGS[kind].icon} ${RATINGS[kind].word}`, () => {
    rating = rating === kind ? null : kind;
    paint();
    onEdit();
  }, `rate ${kind}`));
  const paint = () => choices.forEach((c, i) => c.setAttribute('aria-pressed', rating === ['great', 'bad'][i]));
  paint();
  return {
    el: h('fieldset', {}, h('legend', {}, NAMES[person]), h('div', { class: 'rates' }, choices), pill, text),
    get rating() { return rating; },
    get details() { return text.value.trim(); },
  };
}

function dishForm(r, existing) {
  const error = errorLine(), same = h('p', { class: 'hint', hidden: true });
  let dirty = false;
  const onEdit = () => { dirty = true; showError(error, ''); };
  const { input, field } = nameField('Dish', existing?.name ?? '', 'Quiche', () => {
    onEdit();
    const twin = L.findByName(r.dishes, input.value, existing?.id);
    same.hidden = !twin;
    if (twin) same.replaceChildren(`You already have ${twin.name} here. `, button('Open it', () => go(`/r/${r.id}/d/${twin.id}`, { replace: true }), 'link'));
  });
  const people = Object.fromEntries(L.PEOPLE.map(p => [p, personField(p, existing?.[p], onEdit)]));
  isDirty = () => dirty;

  const submit = () => {
    const name = input.value.trim();
    if (!name) { showError(error, 'Type the name of the dish first.'); input.focus(); return; }
    const unrated = L.PEOPLE.find(p => people[p].details && !people[p].rating);
    if (unrated) return showError(error, `Tap 👍 or 👎 to go with ${unrated === 'me' ? 'your' : 'Gio’s'} details.`);
    if (!L.PEOPLE.some(p => people[p].rating)) return showError(error, 'Tap 👍 or 👎 for at least one of you.');
    const dish = { id: existing?.id ?? L.newId(), name };
    for (const p of L.PEOPLE) dish[p] = L.makeEntry(people[p].rating, people[p].details, existing?.[p]);
    const ok = update(d => {
      const list = findRestaurant(d, r.id).dishes;
      const i = list.findIndex(x => x.id === dish.id);
      if (i < 0) list.push(dish); else list[i] = dish;
    });
    if (ok) { back(`/r/${r.id}`); toast(`Saved ${name}.`, 2000); }
  };
  return [
    topBar('Cancel', () => leave(`/r/${r.id}`), existing ? 'Edit dish' : 'Add a dish'),
    h('main', {},
      h('p', { class: 'at' }, r.name),
      h('form', { onsubmit: e => { e.preventDefault(); input.blur(); } }, field, same, L.PEOPLE.map(p => people[p].el), error),
      existing && button('Delete dish', async () => {
        if (!await ask(`Delete ${existing.name}?`, 'Delete', true)) return;
        if (update(d => { const x = findRestaurant(d, r.id); x.dishes = x.dishes.filter(y => y.id !== existing.id); })) back(`/r/${r.id}`);
      }, 'button quiet danger')),
    bottomBar(button('Save', submit)),
  ];
}

// ---- Backup ----

function settings() {
  const c = L.counts(data);
  const size = x => `${plural(x.restaurants, 'restaurant')} and ${plural(x.dishes, 'dish', 'dishes')}`;
  const longDate = iso => new Date(`${iso}T12:00`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  const copyButton = button('Copy backup instead', async () => {
    try {
      await navigator.clipboard.writeText(L.backupText(data));
      markBackedUp('Copied. Now paste it into a note and keep it.');
    } catch { toast('Couldn’t copy the backup.'); }
  }, 'button quiet', { hidden: true });

  const markBackedUp = message => {
    if (commit({ ...structuredClone(data), lastBackup: L.today(), changes: 0 })) { render(); toast(message, 7000); }
  };
  const backUp = async () => {
    const text = L.backupText(data), name = `Deja Chew backup ${L.today()}`;
    // Some iPhones only share plain text files, so fall back from .json to .txt.
    const file = [new File([text], `${name}.json`, { type: 'application/json' }), new File([text], `${name}.txt`, { type: 'text/plain' })]
      .find(f => navigator.canShare?.({ files: [f] }));
    if (!file) { copyButton.hidden = false; return toast('This phone can’t save the file. Use “Copy backup instead.”', 7000); }
    try {
      await navigator.share({ files: [file] });
      markBackedUp('Backup done.');
    } catch (e) {
      if (e.name === 'AbortError') return; // she closed the share sheet
      copyButton.hidden = false;
      toast('That didn’t work. Use “Copy backup instead.”', 7000);
    }
  };
  const restore = async text => {
    let backup;
    try { backup = L.readBackup(text); } catch (e) { return toast(e.message, 8000); }
    const when = /^\d{4}-\d{2}-\d{2}$/.test(backup.savedOn) ? ` from ${longDate(backup.savedOn)}` : '';
    const now = c.restaurants ? ` It will replace the ${size(c)} on this phone.` : '';
    if (!await ask(`This backup${when} has ${size(L.counts(backup.data))}.${now}`, 'Restore', c.restaurants > 0)) return;
    if (commit({ ...backup.data, lastBackup: backup.savedOn && when ? backup.savedOn : null, changes: 0 })) {
      loaded.status = 'ok';
      back('/');
      toast('Your notes are restored.');
    }
  };
  const picker = h('input', {
    type: 'file', accept: '.json,.txt,application/json,text/plain', hidden: true,
    onchange: async e => { const f = e.target.files[0]; e.target.value = ''; if (f) restore(await f.text()); },
  });
  const paste = h('textarea', { rows: 4, 'aria-label': 'Paste a copied backup', placeholder: 'Paste the copied backup here' });
  return [
    topBar('Restaurants', () => back('/'), 'Backup'),
    h('main', {},
      h('p', {}, c.restaurants ? `You have ${size(c)}, saved only on this iPhone. Removing Déjà Chew from your home screen could erase them.` : 'There’s nothing to back up yet.'),
      h('p', {}, data.lastBackup ? `Last backup: ${longDate(data.lastBackup)}` : c.restaurants ? 'You haven’t made a backup yet.' : ''),
      c.restaurants > 0 && [button('Save a backup', backUp), h('p', { class: 'hint' }, 'Choose “Save to Files,” then iCloud Drive.'), copyButton],
      h('h2', { class: 'group' }, 'Restore'),
      button('Choose a backup file', () => picker.click(), 'button quiet'), picker,
      h('details', {}, h('summary', {}, 'Restore from copied text'), paste, button('Restore this text', () => restore(paste.value), 'button quiet'))),
  ];
}

// ---- Start ----

history.replaceState({ step: step() }, '');
render();
locate();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
