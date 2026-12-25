// Installed apps, and working out which app a leftover file belongs to.
import fs from 'node:fs';
import path from 'node:path';
import { isSameOrInside, norm } from './policy.js';
import { ALIASES } from './rules.js';

const ls = (d) => { try { return fs.readdirSync(d); } catch { return []; } };
const isLink = (p) => { try { return fs.lstatSync(p).isSymbolicLink(); } catch { return true; } };
const plistValue = (xml, key) => xml.match(new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`))?.[1];

function infoPlist(app) {
  const direct = path.join(app, 'Contents/Info.plist');
  if (fs.existsSync(direct)) return direct;
  const wrapped = ls(path.join(app, 'Wrapper')).find((n) => n.endsWith('.app')); // iPhone and iPad apps
  return wrapped && path.join(app, 'Wrapper', wrapped, 'Info.plist');
}

/** "Cisco Packet Tracer 9.0.1" and "cisco-packet-tracer" both become "ciscopackettracer". */
export const plain = (s) => norm(s).replace(/\.app$/, '').replace(/[\s_-]+v?\d[\d.]*$/, '').replace(/[\s_-]+/g, '');

export async function listApps(ctx) {
  const found = [];
  for (const dir of ctx.appDirs) {
    for (const n of ls(dir)) {
      const p = path.join(dir, n);
      if (n.startsWith('.') || isLink(p)) continue;
      if (n.endsWith('.app')) found.push(p);
      else for (const m of ls(p)) if (m.endsWith('.app') && !isLink(path.join(p, m))) found.push(path.join(p, m));
    }
  }
  const running = await ctx.sys.processes();
  return Promise.all(found.map(async (p) => {
    const file = infoPlist(p);
    const xml = file ? await ctx.sys.plist(file) : '';
    const id = plistValue(xml, 'CFBundleIdentifier') ?? null;
    const name = path.basename(p, '.app');
    const ids = new Set(id ? [id.toLowerCase()] : []);
    for (const sub of ['Contents/PlugIns', 'Contents/XPCServices', 'Contents/Library/LoginItems']) {
      for (const n of ls(path.join(p, sub))) {
        const inner = path.join(p, sub, n, 'Contents/Info.plist');
        const innerId = fs.existsSync(inner) && plistValue(await ctx.sys.plist(inner), 'CFBundleIdentifier');
        if (innerId) ids.add(innerId.toLowerCase());
      }
    }
    const names = new Set([name, plistValue(xml, 'CFBundleName'), plistValue(xml, 'CFBundleDisplayName'), plistValue(xml, 'CFBundleExecutable')].filter(Boolean).map(plain).filter((s) => s.length > 1));
    const alias = ALIASES[id?.toLowerCase()];
    for (const x of alias?.ids ?? []) ids.add(x);
    for (const x of alias?.names ?? []) names.add(x);
    return {
      path: p, name, id, ids: [...ids], names: [...names],
      version: plistValue(xml, 'CFBundleShortVersionString') ?? '',
      groups: (await ctx.sys.appGroups(p)).map((g) => g.toLowerCase()),
      running: running.some((r) => isSameOrInside(r, p)),
    };
  }));
}

/** Strip the decoration macOS adds around a bundle id. */
export function stem(name) {
  return norm(name)
    .replace(/\.(plist|savedstate|binarycookies|lockfile)$/, '').replace(/\.shipit$/, '')
    .replace(/^[a-z0-9]{10}\.(?=.)/, (m) => (/\d/.test(m) || name.slice(0, 10) === name.slice(0, 10).toUpperCase() ? '' : m))
    .replace(/^groups?\./, '');
}
export const isBundleId = (s) => /^[a-z0-9-]+(\.[a-z0-9_-]+){2,}$/i.test(s) || /^(com|org|net|io|app|dev|co|ai|me|de)\.[a-z0-9_-]+(\.[a-z0-9_-]+)*$/i.test(s);

const HOSTS = new Set(['com.github', 'io.github', 'com.electron', 'com.gitlab', 'com.local', 'com.example']);
const vendorOf = (id) => { const v = id.split('.').slice(0, 2).join('.'); return HOSTS.has(v) ? id : v; };

/**
 * Who owns a file or folder called `name`?
 *  apps:   installed apps it clearly belongs to
 *  vendor: installed apps by the same maker, when it isn't clearly one app's
 */
export function ownersOf(name, apps) {
  const s = stem(name);
  const p = plain(s);
  const raw = norm(name);
  const exact = apps.filter((a) => a.ids.includes(s) || a.groups.includes(raw) || a.groups.includes(s) || a.names.includes(p));
  if (exact.length) return { apps: exact, vendor: [] };
  let best = 0;
  let owners = [];
  for (const a of apps) {
    for (const id of a.ids) {
      if (!(s.startsWith(id + '.') || s.startsWith(id + '-')) || id.length < best) continue;
      if (id.length > best) owners = [];
      best = id.length;
      if (!owners.includes(a)) owners.push(a);
    }
  }
  if (owners.length) return { apps: owners, vendor: [] };
  const vendor = apps.filter((a) => a.id && (isBundleId(s) ? vendorOf(a.id.toLowerCase()) === vendorOf(s) : a.id.toLowerCase().split('.')[1] === p));
  return { apps: [], vendor };
}

/** Fast "is anything inside this folder open?" lookup. */
export async function openIndex(ctx) {
  const set = new Set();
  for (const f of await ctx.sys.openFiles()) {
    for (let p = norm(f); p.length > 1 && !set.has(p); p = path.dirname(p)) set.add(p);
  }
  return { has: (p) => set.has(norm(p)) };
}
