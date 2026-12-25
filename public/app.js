// The page. It shows what the helper reports and sends back item ids. It never sends paths to move.
import { dropdown, suggest, syncDropdowns } from '/dropdown.js';

const $ = (id) => document.getElementById(id);
if (location.hash.length > 1) { sessionStorage.setItem('token', location.hash.slice(1)); history.replaceState(null, '', '/'); }
addEventListener('hashchange', () => location.reload()); // a fresh link opened in an old tab
const token = sessionStorage.getItem('token') ?? '';

const TABS = {
  home: { title: 'Mac Cleaner', intro: '' },
  junk: { title: 'Junk files', intro: '', hint: 'Caches, logs, old installers and build files.', go: 'Scan' },
  app: { title: 'Uninstall apps', intro: '' },
  leftovers: { title: 'Leftovers', intro: 'Matches can be wrong, so nothing is selected for you.', hint: 'Files left behind by apps you removed.', go: 'Scan' },
};
const LABEL = { safe: 'Safe', review: 'Check first', keep: 'Keep' };
const MATCH = {
  gone: { label: 'App not found', about: 'The app is no longer on this Mac.' },
  unsure: { label: 'Not sure', about: 'Matched by name only. It may belong to a tool you still use.' },
  maker: { label: 'Same maker', about: 'You still have another app from this maker.' },
};
const NO_FILTER = { match: '', text: '', status: '', place: '', size: 0, age: 0, sort: 'size', movable: false, unshared: false };
const filters = { junk: { ...NO_FILTER }, app: { ...NO_FILTER }, leftovers: { ...NO_FILTER } };
const state = { tab: 'home', icons: {}, busy: false, status: {}, apps: null, search: '', 
  scans: { junk: null, app: null, leftovers: null } }; // each: { scanId, items, picked:Set, open:Set, more:Set, appName, result }

const el = (tag, props = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v); else if (k.includes('-') || k === 'class') n.setAttribute(k, v); else n[k] = v;
  }
  n.append(...kids.filter((x) => x !== null && x !== undefined && x !== false)); // strings become text, never HTML
  return n;
};
const size = (b) => {
  if (b === null || b === undefined) return '–';
  const u = ['KB', 'MB', 'GB', 'TB']; let v = b / 1000; let i = 0;
  while (v >= 999.5 && i < 3) { v /= 1000; i++; }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${u[i]}`;
};
const count = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

async function api(url, body, onProgress) {
  const res = await fetch(url, { method: body ? 'POST' : 'GET', headers: { 'X-Token': token, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body && JSON.stringify(body) })
    .catch(() => { throw new Error('Mac Cleaner is not running any more. Open it again.'); });
  if (!res.headers.get('content-type')?.includes('ndjson')) {
    const j = await res.json();
    if (!res.ok) throw new Error(j.error);
    return j;
  }
  let rest = ''; let out;
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  for (;;) {
    const { value, done } = await reader.read();
    rest += value ?? '';
    const lines = rest.split('\n'); rest = lines.pop();
    for (const l of lines) { const m = JSON.parse(l); if (m.error) throw new Error(m.error); if (m.progress) onProgress?.(m.progress); if (m.result) out = m.result; }
    if (done) { if (!out) throw new Error('Mac Cleaner stopped before it finished. Try again.'); return out; }
  }
}

const progress = (p, text) => {
  $('progress').hidden = false;
  if (p) { $('bar').max = p.total || 1; $('bar').value = p.done; $('now').textContent = `${p.done} of ${p.total}  ${p.now ?? ''}`; } else { $('bar').removeAttribute('value'); $('now').textContent = ''; }
  $('doing').textContent = `${text}…`;
};
async function job(text, fn, clear = [], app = null) {
  if (state.busy) return;
  for (const kind of clear) state.scans[kind] = null; // old results must not sit on screen while new ones are found
  state.busy = true; state.scanning = app; $('error').hidden = true; progress(null, text); render();
  try { await fn(); } catch (e) { $('error').textContent = e.message; $('error').hidden = false; }
  state.busy = false; state.scanning = null; $('progress').hidden = true; render();
}

const load = async (kind, app, text = 'Looking at your files') => {
  const r = await api('/api/scan', { kind, app: app?.path }, (p) => progress(p, text));
  const groups = new Set(r.items.map((i) => i.category));
  state.scans[kind] = { ...r, appName: app?.name, app, picked: new Set(r.items.filter((i) => i.preselect).map((i) => i.id)), more: new Set(), open: new Set(kind === 'app' || groups.size < 4 ? groups : []) };
};
const scan = (kind, app) => job('Looking at your files', () => load(kind, app), [kind], app);
const scanAll = () => job('Looking for junk files', async () => { await load('junk', null, 'Looking for junk files'); progress(null, 'Looking for leftovers'); await load('leftovers', null, 'Looking for leftovers'); }, ['junk', 'leftovers']);
const go = (tab) => { state.tab = tab; $('error').hidden = true; render(); scrollTo(0, 0); if (tab === 'app' && !state.apps) loadApps(); };
const movable = (items) => items.reduce((a, i) => a + (i.selectable ? i.size : 0), 0);

function render() {
  const t = TABS[state.tab]; const s = state.scans[state.tab]; const name = s?.appName ?? (state.tab === 'app' ? state.scanning?.name : null); const focused = document.activeElement?.id;
  for (const b of document.querySelectorAll('nav [data-tab]')) { if (b.dataset.tab === state.tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); b.disabled = state.busy; }
  $('title').textContent = name ? `Uninstall ${name}` : t.title;
  $('intro').textContent = name && !s ? '' : name ? 'Untick anything you want to keep.' : t.intro;
  $('scan').textContent = 'Scan again'; $('scan').hidden = !s; $('disk').hidden = state.tab === 'home'; $('scan').disabled = state.busy;
  $('back').hidden = !(state.tab === 'app' && s); $('back').disabled = state.busy;
  $('explain').hidden = !(state.status.ai && s?.items.some((i) => !i.ai && i.selectable)); $('explain').disabled = state.busy;
  $('ai-off').hidden = state.status.ai !== null || !s;
  $('settings').disabled = $('ai-on').disabled = state.busy;
  $('content').replaceChildren(...(s ? results(s) : state.tab === 'home' ? home() : state.tab === 'app' && !state.scanning ? appList() : state.busy ? [] : [start(t)]));
  $('outcome').replaceChildren(...outcome(s));
  overview(s);
  filterBar(s);
  tray(s);
  if (focused && document.activeElement === document.body) $(focused)?.focus({ preventScroll: true }); // redrawing must not lose the keyboard's place
}

const start = (t) => el('div', { class: 'start' }, el('p', { textContent: t.hint }), el('button', { id: 'start', class: 'primary', textContent: t.go, onclick: () => scan(state.tab) }));

// ---------- Home ----------
function home() {
  const { junk, leftovers } = state.scans; const d = state.status.disk;
  if (!d) return [];
  const found = junk && movable(junk.items);
  const meter = el('div', { class: 'split', role: 'img', 'aria-label': `${Math.round((1 - d.free / d.total) * 100)}% of your disk is used` }, el('i', { class: 's-used' }), el('i', { class: 's-free' }));
  meter.firstChild.style.flexGrow = d.total - d.free; meter.lastChild.style.flexGrow = d.free;
  const line = (tab, name, note, s) => el('button', { id: `card-${tab}`, class: 'item', disabled: state.busy, onclick: () => go(tab) }, el('b', { textContent: name }), el('span', { textContent: s ? (movable(s.items) ? size(movable(s.items)) : 'All clear') : note }));
  return [el('div', { class: 'hero' }, el('strong', { textContent: found ? size(found) : size(d.free) }), el('span', { textContent: found ? `can be cleaned. ${size(d.free)} of ${size(d.total)} is free now.` : junk ? `free of ${size(d.total)}. No junk found.` : `free of ${size(d.total)}` }), meter,
    el('div', { class: 'actions' }, found ? el('button', { id: 'see', class: 'primary', textContent: 'Choose what goes', onclick: () => go('junk') }) : null,
      el('button', { id: 'scan-all', class: found ? '' : 'primary', disabled: state.busy, textContent: state.busy ? 'Scanning…' : junk ? 'Scan again' : 'Scan', onclick: scanAll }))),
  el('div', { class: 'items' }, line('junk', 'Junk files', 'Caches, logs, installers', junk), line('app', 'Uninstall apps', 'With everything they stored'), line('leftovers', 'Leftovers', 'From apps you removed', leftovers)),
  el('p', { class: 'fine', textContent: 'Nothing moves until you confirm. Everything goes to the Bin, so you can put it back.' })];
}

// ---------- Summary above the results ----------
const KINDS = { safe: ['Safe', 'safe'], review: ['Check first', 'review'], busy: ['In use now', 'keep'], keep: ['Keep', 'keep'] };
function overview(s) {
  $('overview').hidden = !s?.items.length;
  if (!s?.items.length) return;
  const f = filters[state.tab]; const by = Map.groupBy(s.items, (i) => (i.busy ? 'busy' : i.status));
  const parts = Object.keys(KINDS).filter((k) => by.has(k)).map((k) => [k, by.get(k), by.get(k).reduce((a, i) => a + (i.size ?? 0), 0)]);
  const bar = el('div', { class: 'split', 'aria-hidden': 'true' }, ...parts.map(([k, , n]) => { const i = el('i', { class: `s-${k}` }); i.style.flexGrow = Math.max(n, 1); return i; }));
  const open = state.tab === 'app' && s.items.some((i) => i.app && i.busy);
  $('overview').replaceChildren(el('div', { class: 'total' }, el('strong', { textContent: open ? `${s.appName} is open` : size(movable(s.items)) }), el('span', open ? { textContent: 'Quit it, then press Scan again.' } : { textContent: state.tab === 'app' ? `can go with ${s.appName}` : state.tab === 'junk' ? 'can be cleaned' : 'may be left over from old apps' })),
    ...(state.tab === 'leftovers' ? [] : [bar, el('div', { class: 'legend' }, ...parts.map(([k, l, n]) => el('button', { id: `only-${k}`, 'aria-pressed': String(f.status === k), title: 'Show only these', onclick: () => { f.status = f.status === k ? '' : k; if (f.status) for (const i of l) s.open.add(i.category); render(); } },
      el('i', { class: `s-${k}` }), KINDS[k][0], el('span', { textContent: `${count(l.length, 'item')}, ${size(n)}` }))))]));
}

// ---------- Filters. They only change what is shown; the helper still decides what may move. ----------
function shown(s, f = filters[state.tab], skipMatch = false) {
  const words = f.text.toLowerCase().split(/\s+/).filter(Boolean);
  const before = f.age ? Date.now() - f.age * 86400_000 : Infinity;
  return s.items.filter((i) => (skipMatch || !f.match || i.match === f.match)
    && words.every((w) => `${i.name} ${i.display} ${i.category}`.toLowerCase().includes(w))
    && (!f.status || (f.status === 'busy' ? i.busy : i.status === f.status && !i.busy))
    && (!f.place || (i.place ?? i.category) === f.place)
    && (!f.size || (i.size ?? 0) > f.size * 1e6) && (!f.age || (i.modified && i.modified < before))
    && (!f.movable || i.selectable) && (!f.unshared || !i.shared));
}
const changed = (f) => Object.keys(NO_FILTER).some((k) => k !== 'sort' && f[k] !== NO_FILTER[k]);

function filterBar(s) {
  $('filters').hidden = !s?.items.length;
  if (!s?.items.length) return;
  const f = filters[state.tab]; const left = state.tab === 'leftovers'; const list = shown(s);
  $('f-match').hidden = !left;
  if (left) {
    const pool = shown(s, f, true); const focused = document.activeElement?.dataset?.match;
    const sum = (l) => `${l.length}, ${size(l.reduce((a, i) => a + (i.size ?? 0), 0))}`;
    $('f-match').replaceChildren(...['', 'gone', 'unsure', 'maker'].map((m) => el('button', { 'data-match': m, 'aria-pressed': String(f.match === m), title: MATCH[m]?.about ?? '', onclick: () => { f.match = m; render(); } },
      m && el('i', { class: m }), MATCH[m]?.label ?? 'All', el('span', { textContent: sum(m ? pool.filter((i) => i.match === m) : pool) }))));
    if (focused !== undefined) $('f-match').querySelector(`[data-match="${focused}"]`)?.focus();
  }
  const kinds = [...new Set(s.items.map((i) => i.place ?? i.category))].sort();
  if (f.place && !kinds.includes(f.place)) f.place = '';
  $('f-place').replaceChildren(el('option', { value: '', textContent: 'Any' }), ...kinds.map((k) => el('option', { value: k, textContent: k })));
  for (const k of ['text', 'status', 'place', 'size', 'age', 'sort']) if ($(`f-${k}`).value !== String(f[k])) $(`f-${k}`).value = f[k];
  syncDropdowns();
  $('f-movable').checked = f.movable; $('f-unshared').checked = f.unshared;
  const can = list.filter((i) => i.selectable && !i.shared);
  $('f-select').disabled = state.busy || !can.length;
  $('f-select').title = 'Shared items are never included';
  $('f-count').hidden = !changed(f);
  $('f-count').replaceChildren(`Showing ${list.length} of ${count(s.items.length, 'item')}, ${size(movable(list))} you can move. `,
    ...(changed(f) ? [el('button', { class: 'link', textContent: 'Clear filters', onclick: () => { Object.assign(f, NO_FILTER, { sort: f.sort }); render(); } })] : []));
}
for (const k of ['text', 'status', 'place', 'size', 'age', 'sort']) $(`f-${k}`).addEventListener('input', (e) => { filters[state.tab][k] = ['size', 'age'].includes(k) ? Number(e.target.value) : e.target.value; render(); });
for (const k of ['movable', 'unshared']) $(`f-${k}`).onchange = (e) => { filters[state.tab][k] = e.target.checked; render(); };
$('f-more').onclick = () => { const open = $('advanced').hidden; $('advanced').hidden = !open; $('f-more').setAttribute('aria-expanded', String(open)); };
$('f-select').onclick = () => { const s = state.scans[state.tab]; for (const i of shown(s)) if (i.selectable && !i.shared) s.picked.add(i.id); render(); };

// The app's own icon, or its first letter until (or unless) there is one.
function appIcon(a) {
  const src = state.icons[a.path];
  return src ? el('img', { class: 'pic', src, alt: '' }) : el('span', { class: `pic letter`, 'aria-hidden': 'true', textContent: [...a.name][0]?.toUpperCase() });
}
async function loadIcons() {
  const want = state.apps.map((a) => a.path).filter((p) => !(p in state.icons));
  for (let at = 0; at < want.length; at += 24) {
    try { Object.assign(state.icons, await api('/api/icons', { apps: want.slice(at, at + 24) })); } catch { return; } // letters are fine
    if (state.tab === 'app' && !state.scans.app) render();
  }
}

function appList() {
  if (!state.apps) return [el('p', { class: 'empty', textContent: 'Loading your apps…' })];
  const box = el('div', { class: 'apps' });
  const fill = () => {
    const found = state.apps.filter((a) => a.name.toLowerCase().includes(state.search.toLowerCase()));
    box.replaceChildren(...found.map((a, n) => el('button', { id: `app-${n}`, class: 'app', disabled: state.busy, title: `Find everything ${a.name} stored`, onclick: () => scan('app', a) }, appIcon(a),
      el('span', { class: 'grow' }, el('b', { textContent: a.name }), el('small', { textContent: a.running ? 'Open' : a.version })))), ...(found.length ? [] : [el('p', { class: 'empty', textContent: 'No app with that name.' })]));
  };
  fill();
  return [el('input', { id: 'search', type: 'search', placeholder: 'Search apps', value: state.search, 'aria-label': 'Search apps', autocomplete: 'off', oninput: (e) => { state.search = e.target.value; fill(); } }), box];
}

// What the last move did, above everything else.
function outcome(s) {
  const out = [];
  if (s?.result) {
    const r = s.result;
    out.push(el('div', { class: r.moved.length ? 'done' : 'notice' }, el('div', {}, el('strong', { textContent: r.moved.length ? `${count(r.moved.length, 'item')} (${size(r.total)}) moved to the Bin` : 'Nothing was moved.' }),
      r.moved.length ? el('p', { textContent: 'Empty the Bin in Finder to free the space.' }) : null, ...r.failed.map((f) => el('p', {}, el('span', { class: 'path', textContent: f.display }), ` ${f.reason}`)))));
  }
  return out;
}

function results(s) {
  const out = [];
  if (!s.items.length) return [...out, el('p', { class: 'empty', textContent: s.result?.moved.length ? 'Nothing left.' : 'Nothing found.' })];
  const f = filters[state.tab]; const list = shown(s);
  if (!list.length) return [...out, el('p', { class: 'empty', textContent: 'Nothing matches these filters.' })];
  const total = movable;
  const oldest = (items) => Math.min(...items.map((i) => i.modified ?? Infinity));
  const sorters = { size: (a, b) => total(b[1]) - total(a[1]), name: (a, b) => a[0].localeCompare(b[0]), old: (a, b) => oldest(a[1]) - oldest(b[1]) };
  const within = { size: (a, b) => (b.size ?? 0) - (a.size ?? 0), name: (a, b) => a.name.localeCompare(b.name), old: (a, b) => (a.modified ?? Infinity) - (b.modified ?? Infinity) };
  const order = [...Map.groupBy(list.sort(within[f.sort]), (i) => i.category)].sort((a, b) => (b[0] === 'The app') - (a[0] === 'The app') || sorters[f.sort](a, b));
  for (const [n, [name, items]] of order.entries()) {
    const can = items.filter((i) => i.selectable); const on = can.filter((i) => s.picked.has(i.id)).length; const isOpen = s.open.has(name) || Boolean(f.text);
    const kinds = [...new Set(items.map((i) => i.match).filter(Boolean))];
    const all = el('input', { id: `all-${n}`, type: 'checkbox', checked: can.length > 0 && on === can.length, disabled: !can.length || state.busy, 'aria-label': `Select everything in ${name} that is not shared`,
      onchange: () => { const want = can.filter((i) => !i.shared); const add = !want.every((i) => s.picked.has(i.id)); for (const i of add ? want : can) s.picked[add ? 'add' : 'delete'](i.id); render(); } });
    all.indeterminate = on > 0 && on < can.length;
    out.push(el('section', {}, el('div', { class: 'group' }, all,
      el('button', { id: `group-${n}`, class: 'toggle', 'aria-expanded': String(isOpen), onclick: () => { s.open[isOpen ? 'delete' : 'add'](name); render(); } }, el('span', { textContent: name })),
      ...kinds.map((m) => el('span', { class: `chip ${m}`, title: MATCH[m].about, textContent: MATCH[m].label })),
      el('span', { class: 'n', textContent: on ? `${on} of ${items.length}` : String(items.length) }), el('span', { class: 'size', textContent: size(total(items)) })),
    ...(isOpen ? items.map((i) => row(s, i, kinds.length > 1)) : [])));
  }
  return out;
}

function row(s, i, mixed) {
  const line = (label, text) => el('p', {}, el('b', { textContent: `${label}: ` }), text);
  const more = s.more.has(i.id); const said = i.ai ?? i;
  const label = i.busy ? 'In use' : LABEL[i.status];
  return el('div', { class: `row${i.selectable ? '' : ' stays'}` },
    el('input', { id: `pick-${i.id}`, type: 'checkbox', checked: s.picked.has(i.id), disabled: !i.selectable || state.busy, onchange: (e) => { s.picked[e.target.checked ? 'add' : 'delete'](i.id); render(); } }),
    el('label', { class: 'name', htmlFor: `pick-${i.id}`, textContent: i.title ?? i.name }), el('span', { class: 'chips' }, i.match && mixed && el('span', { class: `chip ${i.match}`, title: MATCH[i.match].about, textContent: MATCH[i.match].label }),
      (!i.match || i.busy || i.status !== 'review') && el('span', { class: `chip ${i.busy ? 'review' : i.status}`, textContent: label })), el('span', { class: 'size', textContent: size(i.size) }),
    el('div', { class: 'about' },
      el('div', { class: i.ai ? 'ai' : '' }, el('p', { textContent: said.what }), (more || i.ai || i.status !== 'safe') && line('If removed', said.breaks), i.ai && el('p', { class: 'by' }, `${i.by} suggests: ${LABEL[i.ai.verdict].toLowerCase()}`)),
      i.blocked && el('p', { class: 'flag', textContent: i.blocked }), i.shared && el('p', { class: 'flag', textContent: `Shared. ${i.shared}` }), i.warning && el('p', { class: 'flag', textContent: i.warning }),
      i.selectable && i.foreign && el('p', { class: 'flag', textContent: 'Installed for all users. macOS may only let you drag it to the Bin in Finder.' }),
      more && el('p', {}, el('b', { textContent: 'Where: ' }), el('span', { class: 'path', textContent: i.display })), more && i.modified && line('Last changed', new Date(i.modified).toLocaleDateString()),
      el('p', { class: 'links' }, el('button', { id: `more-${i.id}`, class: 'link', 'aria-expanded': String(more), 'aria-label': `${more ? 'Less' : 'Details'} about ${i.title ?? i.name}`, textContent: more ? 'Less' : 'Details', onclick: () => { s.more[more ? 'delete' : 'add'](i.id); render(); } }),
        more && el('button', { class: 'link', textContent: 'Show in Finder', onclick: () => api('/api/reveal', { kind: state.tab, scanId: s.scanId, id: i.id }).catch(() => {}) }))));
}

function tray(s) {
  const picked = s?.items.filter((i) => s.picked.has(i.id)) ?? [];
  $('tray').hidden = !picked.length;
  $('picked').textContent = `${count(picked.length, 'item')} selected`;
  const visible = s ? new Set(shown(s)) : new Set(); const hidden = picked.filter((i) => !visible.has(i)).length;
  $('picked-size').textContent = size(picked.reduce((a, i) => a + i.size, 0)) + (hidden ? `, ${hidden} hidden by filters` : '');
  $('review').disabled = $('clear').disabled = state.busy;
}

const refreshStatus = async () => {
  state.status = await api('/api/status');
  const { total, free } = state.status.disk;
  $('disk').replaceChildren(`${size(free)} free`);
  $('mode').hidden = !(state.status.demo || state.status.readOnly);
  $('mode').textContent = state.status.demo ? 'Practice mode: these are pretend files, so press anything you like.' : 'Look-only mode: you can scan, but nothing will be moved.';
};

for (const b of document.querySelectorAll('nav [data-tab]')) b.onclick = () => go(b.dataset.tab);
const loadApps = async () => { try { state.apps = await api('/api/apps'); loadIcons(); } catch (e) { $('error').textContent = e.message; $('error').hidden = false; } render(); };
$('scan').onclick = () => scan(state.tab, state.scans[state.tab]?.app);
$('back').onclick = () => { state.scans.app = null; state.apps = null; go('app'); };
$('clear').onclick = () => { state.scans[state.tab].picked.clear(); render(); };

$('review').onclick = () => job('Checking your selection again', async () => {
  const kind = state.tab; const s = state.scans[kind];
  const plan = await api('/api/prepare', { kind, scanId: s.scanId, ids: [...s.picked] });
  $('confirm-title').textContent = plan.items.length ? `Move ${count(plan.items.length, 'item')} (${size(plan.total)}) to the Bin?` : 'None of these can be moved right now';
  $('confirm-list').replaceChildren(
    ...plan.items.map((i) => el('div', { class: 'line' }, el('div', {}, el('b', { textContent: i.title ?? i.name }), el('span', { class: 'path', textContent: i.display }), i.status !== 'safe' && el('small', { textContent: LABEL[i.status] }), i.shared && el('small', { textContent: `Shared. ${i.shared}` }), i.warning && el('small', { textContent: i.warning })), el('span', { class: 'size', textContent: size(i.size) }))),
    ...plan.refused.map((i) => el('div', { class: 'line' }, el('div', {}, el('span', { class: 'path', textContent: i.display }), el('small', { textContent: `Will stay. ${i.reason}` })))));
  $('move').hidden = !plan.items.length; $('move').disabled = state.status.readOnly;
  $('move').textContent = state.status.readOnly ? 'Read-only mode' : 'Move to Bin';
  $('move').onclick = () => { $('confirm').close(); clean(kind, plan.planId); };
  $('confirm').showModal(); $('cancel').focus();
});
$('cancel').onclick = () => $('confirm').close();

const clean = (kind, planId) => job('Moving to the Bin', async () => {
  const s = state.scans[kind];
  const r = await api('/api/clean', { planId, confirm: true }, (p) => progress(p, 'Moving'));
  const gone = r.moved.map((m) => m.display);
  s.items = s.items.filter((i) => !gone.some((g) => i.display === g || i.display.startsWith(g + '/')));
  s.picked = new Set(s.items.filter((i) => s.picked.has(i.id)).map((i) => i.id));
  s.result = r; state.apps = null;
  await refreshStatus();
});

$('explain').onclick = () => job('Preparing', async () => {
  const { ai } = state.status;
  const kind = state.tab; const s = state.scans[kind];
  // Selected items first, then the biggest. Items the rules already keep are skipped.
  const want = s.items.filter((i) => !i.ai && i.selectable).sort((a, b) => s.picked.has(b.id) - s.picked.has(a.id) || b.size - a.size).slice(0, 4 * state.status.aiBatch);
  if (!want.length) throw new Error('There is nothing left to explain here.');
  const send = () => job(`Asking ${ai.label}`, async () => {
    for (let at = 0; at < want.length; at += state.status.aiBatch) {
      progress({ done: at, total: want.length }, `Asking ${ai.label}`);
      for (const r of await api('/api/ai/explain', { kind, scanId: s.scanId, host: ai.host, model: ai.model, ids: want.slice(at, at + state.status.aiBatch).map((i) => i.id) })) {
        const i = s.items.find((x) => x.id === r.id);
        if (!i || !r.ai) continue;
        i.ai = r.ai; i.by = ai.model || 'Claude'; i.status = r.status;
        if (i.status !== 'safe' && i.preselect) { s.picked.delete(i.id); i.preselect = false; } // more careful: take it off the list
        s.open.add(i.category);
      }
      render();
    }
  });
  const sent = await api('/api/ai/preview', { kind, scanId: s.scanId, ids: want.map((i) => i.id) });
  $('consent-title').textContent = `Send these details to ${ai.label}?`;
  const what = "Each item's location, size and last-changed date goes to";
  $('consent-who').textContent = ai.cli ? `${what} Anthropic through Claude Code, using your Claude sign-in. It counts towards your plan's limits, and your plan's privacy settings apply.`
    : `${what} ${ai.host}, using ${ai.hasKey ? 'your API key and ' : ''}the model ${ai.model}. ${ai.model === 'claude-opus-5-6' && ai.provider === 'anthropic' ? 'Anthropic keeps requests to this model for 30 days.' : /^(127\.0\.0\.1|localhost|\[::1\])(:|$)/.test(ai.host) ? 'That is a service on this Mac.' : 'How long it keeps them is set by that service.'}`;
  $('consent-count').textContent = `${count(sent.length, 'item')} will be sent. This is everything:`;
  $('consent-data').textContent = sent.map((i) => `${i.path}   ${i.size_mb} MB   ${i.last_changed ?? ''}`).join('\n');
  $('consent-yes').onclick = () => { $('consent').close(); send(); };
  $('consent').showModal();
});
$('consent-no').onclick = () => $('consent').close();

// ---------- Light and dark ----------
// Kept in a cookie because the address changes on every start; the helper puts it in the page before it is drawn.
const showTheme = () => { for (const b of document.querySelectorAll('[data-theme-pick]')) b.setAttribute('aria-pressed', String(b.dataset.themePick === (document.documentElement.dataset.theme ?? 'auto'))); };
for (const b of document.querySelectorAll('[data-theme-pick]')) b.onclick = () => {
  const t = b.dataset.themePick;
  if (t === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t;
  document.cookie = `mac-cleaner-theme=${t}; path=/; max-age=31536000; SameSite=Strict`;
  showTheme();
};
showTheme();

// ---------- AI settings ----------
let providers = [];
let models = []; // suggestions for the model box
const modelList = suggest($('ai-model'), () => models);
for (const id of ['f-status', 'f-place', 'f-size', 'f-age', 'f-sort', 'ai-provider']) dropdown($(id));
const chosen = () => providers.find((p) => p.id === $('ai-provider').value);
const aiError = (m) => { $('ai-error').textContent = m ?? ''; $('ai-error').hidden = !m; };
const form = () => ({ provider: chosen().id, baseUrl: $('ai-url').value, key: $('ai-key').value, model: $('ai-model').value, remember: $('ai-remember').checked });
function showProvider() {
  const p = chosen(); const cur = state.status.ai; const mine = cur?.provider === p.id;
  $('ai-url-row').hidden = !p.custom; $('ai-url').value = mine ? cur.baseUrl ?? '' : '';
  $('ai-key-row').hidden = $('ai-load').hidden = p.cli; $('ai-cli-note').hidden = !p.cli;
  $('ai-key').value = ''; $('ai-key').placeholder = p.terminalKey && !(mine && !cur.fromTerminal) ? 'Using the key from the terminal' : mine && cur.hasKey ? 'Key saved. Leave empty to keep it.' : p.custom ? 'Leave empty if the service needs none' : 'Paste your key';
  $('ai-key-help').replaceChildren(...(p.keyUrl ? ['Get a key at ', el('a', { href: p.keyUrl, target: '_blank', rel: 'noreferrer', textContent: new URL(p.keyUrl).host }), '. '] : []), 'The key stays on this Mac and is sent only to this service.');
  $('ai-model').value = mine ? cur.model : p.defaultModel; $('ai-model').placeholder = p.cli ? "Claude Code's usual model" : p.defaultModel || 'Check your key to see the choices';
  syncDropdowns(); models = []; $('ai-model-help').textContent = ''; aiError();
}
const openSettings = async () => {
  let found;
  try { const r = await api('/api/ai/providers'); providers = r.providers; found = r.found; state.status.ai = r.ai; render(); } catch (e) { $('error').textContent = e.message; $('error').hidden = false; return; }
  const cur = state.status.ai;
  $('ai-provider').replaceChildren(...providers.map((p) => el('option', { value: p.id, textContent: p.label })));
  $('ai-provider').value = cur?.provider ?? 'anthropic';
  $('ai-found').replaceChildren(...found.map((f) => {
    const now = cur?.provider === f.provider && (f.baseUrl === null || f.baseUrl === cur.baseUrl);
    return el('div', { class: 'line' }, el('div', {}, f.name, f.model && el('small', { textContent: f.model })), now ? el('span', { class: 'chip safe', textContent: 'In use' }) : el('button', { textContent: 'Use this', onclick: (e) => {
      $('ai-provider').value = f.provider; showProvider(); if (f.baseUrl) $('ai-url').value = f.baseUrl; $('ai-model').value = f.model;
      if (f.model || chosen().cli) $('ai-save').click(); else $('ai-load').click(); // a key without a model: show the models to pick from
    } }));
  }));
  $('ai-remember').checked = cur && !cur.automatic ? cur.remembered : true;
  $('ai-forget').hidden = !cur || cur.automatic;
  showProvider(); $('ai-dialog').showModal();
};
const aiJob = async (button, fn) => {
  const buttons = $('ai-dialog').querySelectorAll('button'); const label = button.textContent;
  aiError(); for (const b of buttons) b.disabled = true; button.textContent = 'Working…';
  try { await fn(); } catch (e) { aiError(e.message); }
  for (const b of buttons) b.disabled = false; button.textContent = label;
};
$('settings').onclick = $('ai-on').onclick = openSettings;
$('ai-provider').onchange = showProvider;
$('ai-cancel').onclick = () => $('ai-dialog').close();
$('ai-dialog').addEventListener('close', () => { $('ai-key').value = ''; });
$('ai-load').onclick = () => aiJob($('ai-load'), async () => {
  ({ models } = await api('/api/ai/models', form()));
  $('ai-model-help').textContent = models.length ? `The key works. ${count(models.length, 'model')} available: click the model box to choose, or type to search.` : 'The key works, but the service listed no models. Type the model name yourself.';
  if ($('ai-model').value && models.length && !models.includes($('ai-model').value)) $('ai-model').value = '';
  if (models.length && !$('ai-model').value) modelList.show();
});
$('ai-save').onclick = () => aiJob($('ai-save'), async () => { state.status.ai = await api('/api/ai/settings', form()); $('ai-dialog').close(); render(); });
$('ai-forget').onclick = () => aiJob($('ai-forget'), async () => { state.status.ai = (await api('/api/ai/forget', {})).ai; $('ai-dialog').close(); render(); });

try { await refreshStatus(); } catch (e) { $('error').textContent = e.message; $('error').hidden = false; }
render();
