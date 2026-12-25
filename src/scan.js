// The three scans. Each returns items the server remembers; the browser only ever refers to them by id.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { assess } from './assess.js';
import { isInside, isSameOrInside, norm, SYSTEM_NAMES } from './policy.js';
import { isBundleId, listApps, openIndex, ownersOf, plain, stem } from './apps.js';
import { CACHE_NOTES, CHROMIUM_CACHES, DATA_WARNINGS, DEV_ITEMS, DOTFOLDERS, KNOWN_FOLDERS, LIBRARY_IDS, LIBRARY_PLACES } from './rules.js';

const MB = 1024 * 1024;
const ls = (d) => { try { return fs.readdirSync(d); } catch { return []; } };
const exists = (p) => { try { fs.lstatSync(p); return true; } catch { return false; } };
export const tilde = (p, home) => (isSameOrInside(p, home) ? '~' + p.slice(home.length) : p);
const list = (apps) => [...new Set(apps.map((a) => a.name))].join(', ');

/** Assess many candidates, a few at a time, and turn them into items. */
async function build(ctx, candidates, open, progress) {
  const seen = new Set();
  const todo = candidates.filter((c) => !seen.has(norm(c.path)) && seen.add(norm(c.path)));
  const items = [];
  let next = 0;
  let done = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (next < todo.length) {
      const c = todo[next++];
      items.push(...await buildOne(ctx, c, open));
      progress?.({ done: ++done, total: todo.length, now: tilde(c.path, ctx.home) });
    }
  }));
  return items.sort((a, b) => (b.size ?? 0) - (a.size ?? 0));
}

// "Paint Box" instead of "com.acme.paintbox", when exactly one installed app owns it.
const friendly = (c) => (!c.name && c.owners?.length === 1 && isBundleId(stem(path.basename(c.path))) ? c.owners[0].name : null);

async function buildOne(ctx, c, open) {
  const a = await assess(c.path, ctx);
  if (a.code === 'missing' || (c.minSize && a.size !== null && a.size < c.minSize)) return [];
  const running = (c.owners ?? []).find((o) => o.running);
  const busy = running ? `${running.name} is running. Quit it, then scan again.`
    : open.has(c.path) ? 'Something is using it right now. Quit the app or tool, then scan again.' : null;
  const blocked = a.ok ? busy : a.reason;
  const item = {
    id: crypto.randomBytes(9).toString('base64url'),
    path: c.path, display: tilde(c.path, ctx.home), name: c.name ?? path.basename(c.path), category: c.category,
    title: c.title ?? friendly(c), owners: (c.owners ?? []).map((o) => o.path), app: Boolean(c.app),
    size: a.size, files: a.files, modified: a.modified, dev: a.dev, ino: a.ino,
    status: a.ok ? c.status : 'keep', what: c.what, breaks: c.breaks, warning: c.warning ?? null,
    match: c.match ?? null, place: c.place ?? null,
    shared: c.shared ?? null, busy: a.ok && busy ? true : false,
    foreign: Boolean(a.foreign), blocked, selectable: !blocked,
    preselect: !blocked && c.status === 'safe' && !c.shared && !c.neverPreselect,
  };
  const out = [item];
  // A home folder kept only because of a key or project inside: offer its other subfolders one by one.
  if (['secret', 'project'].includes(a.code) && c.expand) {
    for (const n of ls(c.path)) {
      const child = path.join(c.path, n);
      if (n === '.git' || !fs.lstatSync(child).isDirectory()) continue;
      out.push(...await buildOne(ctx, { ...c, path: child, name: `${path.basename(c.path)}/${n}`, what: `A folder inside ${tilde(c.path, ctx.home)} with no keys or projects in it.`, status: 'review', expand: false }, open));
    }
  }
  return out;
}

// ---------- Junk ----------
export async function scanJunk(ctx, progress) {
  const at = (...s) => path.join(ctx.home, ...s);
  const [apps, open] = await Promise.all([listApps(ctx), openIndex(ctx)]);
  const c = [];

  for (const n of ls(at('Library/Caches'))) {
    if (n.startsWith('.') || /^com\.apple\.(?!dt\.)/i.test(n) || SYSTEM_NAMES.has(norm(n))) continue;
    const { apps: owners } = ownersOf(n, apps);
    const note = CACHE_NOTES[norm(n)];
    const who = owners[0]?.name ?? n;
    c.push({ path: at('Library/Caches', n), category: 'App caches', owners, minSize: MB, status: note?.status ?? 'safe',
      what: note?.what ?? `Temporary files ${who} keeps to start and load faster.`, breaks: note?.breaks ?? `Nothing is lost. ${who} rebuilds them, so it may be slower the first time.` });
  }
  for (const app of ls(at('Library/Application Support'))) {
    if (SYSTEM_NAMES.has(norm(app)) || /^com\.apple\./i.test(app)) continue;
    const { apps: owners } = ownersOf(app, apps);
    for (const sub of CHROMIUM_CACHES) {
      const p = at('Library/Application Support', app, sub);
      if (exists(p)) c.push({ path: p, name: `${app}: ${sub}`, category: 'App caches', owners, minSize: MB, status: 'safe', what: `Browser-style cache inside ${app}.`, breaks: `Nothing is lost. ${app} rebuilds it.` });
    }
  }
  const logs = ls(at('Library/Logs')).filter((n) => norm(n) !== 'diagnosticreports').map((n) => ['Library/Logs', n]);
  for (const [dir, n] of [...logs, ...ls(at('Library/Logs/DiagnosticReports')).map((n) => ['Library/Logs/DiagnosticReports', n])]) {
    if (/^com\.apple\./i.test(n) || (dir === 'Library/Logs' && SYSTEM_NAMES.has(norm(n)))) continue;
    const crash = dir !== 'Library/Logs';
    c.push({ path: at(dir, n), category: 'Logs and crash reports', owners: crash ? [] : ownersOf(n, apps).apps, status: 'safe', minSize: crash ? 0 : 4096,
      what: crash ? 'A report macOS saved when an app crashed.' : `Log files from ${n}.`, breaks: 'Nothing. They only help when troubleshooting a past problem.' });
  }
  for (const n of ls(at('Downloads'))) {
    if (!/\.(dmg|pkg|mpkg|xip|iso)$/i.test(n)) continue;
    const iso = /\.iso$/i.test(n);
    c.push({ path: at('Downloads', n), category: 'Installers in Downloads', status: 'review', what: iso ? 'A disc image, often an operating system for a virtual machine.' : 'An installer you downloaded. Once the app is installed it is usually not needed.',
      breaks: iso ? 'You need to download it again to set up a new virtual machine.' : 'The installed app keeps working. To reinstall, you download it again.' });
  }
  for (const d of DEV_ITEMS) {
    const base = at(d.at);
    if (!exists(base)) continue;
    for (const p of d.each ? ls(base).filter((n) => !n.startsWith('.')).map((n) => path.join(base, n)) : [base]) {
      const note = d.at === '.cache' ? CACHE_NOTES[norm(path.basename(p))] : null;
      c.push({ path: p, name: d.each ? undefined : tilde(p, ctx.home), title: d.title, category: 'Developer files', minSize: MB, status: note?.status ?? d.status, what: note?.what ?? d.what, breaks: note?.breaks ?? d.breaks, shared: d.shared ? `Used by ${d.shared}.` : null });
    }
  }
  return { items: await build(ctx, c, open, progress), apps };
}

// ---------- Uninstall one app ----------
const dotOwner = (d, a) => (a.id && (d.ids.includes(a.id.toLowerCase()) || (d.idPrefix && a.id.toLowerCase().startsWith(d.idPrefix)))) || d.names?.some((n) => a.names.includes(n));
const warningFor = (name) => DATA_WARNINGS[stem(name)] ?? null;

export async function scanApp(ctx, appPath, progress) {
  const at = (...s) => path.join(ctx.home, ...s);
  const [apps, open] = await Promise.all([listApps(ctx), openIndex(ctx)]);
  const app = apps.find((a) => a.path === appPath);
  if (!app) throw Object.assign(new Error('That app is no longer installed.'), { status: 404 });
  const commands = ctx.sys.commands(ctx.home);
  const c = [{ path: app.path, name: app.name, category: 'The app', app: true, owners: [app], status: 'safe', what: `The ${app.name} app itself${app.version ? `, version ${app.version}` : ''}.`, breaks: 'You can no longer open it. Install it again to get it back.' }];

  for (const place of LIBRARY_PLACES) {
    for (const n of ls(at(place.dir))) {
      const o = ownersOf(n, apps);
      const mine = o.apps.includes(app);
      // Of the maker's other files, only show ones that look common to all its apps.
      if (!mine && !(o.vendor.includes(app) && (!isBundleId(stem(n)) || /shared|common|updat/i.test(n)))) continue;
      const others = (mine ? o.apps : o.vendor).filter((a) => a !== app);
      const shared = others.length ? `${mine ? 'Also used by' : 'May also be used by'} ${list(others)}.` : null;
      c.push({ path: at(place.dir, n), category: place.category, owners: mine ? o.apps : [app], status: shared || !mine ? 'review' : place.status, shared,
        what: mine ? place.what(app.name) : `Files from the maker of ${app.name}, not clearly from this app.`, breaks: place.breaks, warning: warningFor(n) });
    }
  }
  for (const n of ls(at('Library/LaunchAgents'))) {
    const program = await agentProgram(ctx, at('Library/LaunchAgents', n));
    if (!ownersOf(n, apps).apps.includes(app) && !(program && isInside(program, app.path))) continue;
    c.push({ path: at('Library/LaunchAgents', n), category: 'Background items', owners: [app], status: 'safe', what: `Starts part of ${app.name} automatically when you log in.`, breaks: 'It no longer starts by itself. A copy already running stops when you log out.' });
  }
  const known = new Set();
  for (const d of DOTFOLDERS) {
    if (!dotOwner(d, app)) continue;
    known.add(norm(d.dot));
    const cmds = d.commands.filter((x) => commands.has(x));
    const others = apps.filter((a) => a !== app && dotOwner(d, a));
    const shared = d.sharedWith && cmds.length ? `Also used by ${d.sharedWith}.` : others.length ? `Also used by ${list(others)}.` : null;
    c.push({ path: at(d.dot), name: '~/' + d.dot, category: 'Home folders', owners: [app], status: 'review', shared, what: d.what, breaks: `${d.label} starts from scratch.`, expand: true });
  }
  for (const n of ls(ctx.home)) {
    if (!/^\.[^.]/.test(n) || known.has(norm(n)) || !app.names.includes(plain(n.slice(1)))) continue;
    c.push({ path: at(n), name: '~/' + n, category: 'Home folders', owners: [app], status: 'review', shared: commands.has(norm(n.slice(1))) ? `The "${n.slice(1)}" command may also use it.` : null, what: `A settings folder named after ${app.name}.`, breaks: 'Settings and data in it are gone once the Bin is emptied.', expand: true });
  }
  for (const dir of ctx.systemLibrary) {
    for (const n of ls(dir)) {
      if (ownersOf(n, apps).apps.includes(app)) c.push({ path: path.join(dir, n), category: 'System-wide parts', owners: [app], status: 'keep', what: `A part of ${app.name} installed for all users.`, breaks: `Use ${app.name}'s own uninstaller, or remove it in Finder with an administrator password.` });
    }
  }
  return { items: await build(ctx, c, open, progress), apps, app };
}

async function agentProgram(ctx, file) {
  if (!file.endsWith('.plist')) return null;
  const xml = await ctx.sys.plist(file);
  return xml.match(/<key>Program<\/key>\s*<string>([^<]+)</)?.[1] ?? xml.match(/<key>ProgramArguments<\/key>\s*<array>\s*<string>([^<]+)</)?.[1] ?? null;
}

// ---------- Leftovers of apps that are gone ----------
export async function scanLeftovers(ctx, progress) {
  const at = (...s) => path.join(ctx.home, ...s);
  const [apps, open, spot] = await Promise.all([listApps(ctx), openIndex(ctx), ctx.sys.spotlightIds()]);
  const commands = ctx.sys.commands(ctx.home);
  // Apps Spotlight knows about elsewhere count as installed.
  const everywhere = [...apps, ...spot.filter((id) => !apps.some((a) => a.ids.includes(id.toLowerCase()))).map((id) => ({ id, name: id, ids: [id.toLowerCase()], names: [], groups: [], running: false, path: '' }))];
  const c = [];
  for (const place of LIBRARY_PLACES) {
    for (const n of ls(at(place.dir))) {
      const s = stem(n);
      if (n.startsWith('.') || SYSTEM_NAMES.has(norm(n)) || SYSTEM_NAMES.has(s) || /(^|\.)com\.apple\.|is\.workflow|^developer\.apple\./i.test(n) || /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(n)) continue;
      const bundle = isBundleId(s);
      const isDir = (() => { try { return fs.lstatSync(at(place.dir, n)).isDirectory(); } catch { return false; } })();
      // Plain names outside Application Support are mostly command line tools; the junk scan covers those.
      if (!bundle && (!isDir || place.dir !== 'Library/Application Support')) continue;
      const o = ownersOf(n, everywhere);
      if (o.apps.length) continue;
      // Command line tools are not apps, so a matching command means "not a leftover".
      if (commands.has(plain(s)) || commands.has(s) || (bundle && s.split('.').slice(1).some((w) => w.length > 2 && commands.has(w)))) continue;
      const shared = o.vendor.length ? `You still have ${list(o.vendor)} from the same maker, which may use it.` : null;
      // gone: an app's own identifier and no such app here. maker: that company still has an app here. unsure: only a name, or a shared building block.
      const block = LIBRARY_IDS.test(s);
      const known = !bundle && Object.hasOwn(KNOWN_FOLDERS, plain(s)) ? KNOWN_FOLDERS[plain(s)] : null;
      if (known && everywhere.some((a) => known.ids.some((id) => a.ids.includes(id)) || known.names.some((x) => a.names.includes(x)))) continue; // still installed
      const match = shared ? 'maker' : (bundle && !block) || known ? 'gone' : 'unsure';
      c.push({ path: at(place.dir, n), category: known ? known.label : groupName(s, bundle), owners: [], status: 'review', shared, neverPreselect: true, match, place: place.category,
        what: `${known ? `${known.label} is not on this Mac.` : block ? 'Made by a building block that many apps include, so the app it came from is unknown.' : bundle ? 'No installed app has this identifier.' : 'No installed app has this name, but it could belong to a tool.'} ${place.what('the old app')}`, breaks: place.breaks, warning: warningFor(n) });
    }
  }
  for (const n of ls(at('Library/LaunchAgents'))) {
    const program = await agentProgram(ctx, at('Library/LaunchAgents', n));
    if (!program || !path.isAbsolute(program) || exists(program)) continue;
    c.push({ path: at('Library/LaunchAgents', n), category: 'Background items that no longer work', owners: [], match: 'gone', place: 'Background items', status: 'review', what: `Tries to start ${tilde(program, ctx.home)} at login, but that program is gone.`, breaks: 'Nothing. It already does nothing useful.' });
  }
  for (const d of DOTFOLDERS) {
    if (!exists(at(d.dot)) || everywhere.some((a) => dotOwner(d, a)) || d.commands.some((x) => commands.has(x))) continue;
    c.push({ path: at(d.dot), name: '~/' + d.dot, category: d.label, owners: [], match: 'gone', place: 'Home folders', status: 'review', what: d.what, breaks: `If you install ${d.label} again, it starts from scratch.`, expand: true });
  }
  return { items: await build(ctx, c, open, progress), apps };
}

const groupName = (s, bundle) => (bundle ? s.split('.').slice(0, 3).join('.') : s);

