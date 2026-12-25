// The local helper. Listens on 127.0.0.1 only and answers only the page it served itself.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { listApps } from './apps.js';
import { scanApp, scanJunk, scanLeftovers } from './scan.js';
import { execute, prepare } from './clean.js';
import { MAX_ITEMS, explain, payload, sender } from './ai.js';
import { PROVIDERS, listModels, readSettings } from './providers.js';
import { AiSettings, memoryStore } from './settings.js';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '../public');
const FILES = { '/': ['index.html', 'text/html'], '/dropdown.js': ['dropdown.js', 'text/javascript'], '/app.js': ['app.js', 'text/javascript'], '/logo.svg': ['logo.svg', 'image/svg+xml'], '/style.css': ['style.css', 'text/css'] };
const HEADERS = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store', 'Cross-Origin-Resource-Policy': 'same-origin', 'X-Frame-Options': 'DENY',
};
const err = (status, message) => Object.assign(new Error(message), { status });
const PRIVATE = ['path', 'dev', 'ino', 'owners'];
const publicItem = (i) => Object.fromEntries(Object.entries(i).filter(([k]) => !PRIVATE.includes(k)));
const KINDS = ['junk', 'app', 'leftovers'];

export async function startServer(ctx, { port = 0, store = memoryStore(), env, detect } = {}) {
  const ai = await new AiSettings(store, { env, detect }).load();
  const token = crypto.randomBytes(32).toString('base64url');
  const scans = new Map(); // kind -> latest scan only
  const plans = new Map();
  let known = new Set(); // apps in the latest list; icons are read only for these
  let busy = false;
  let origin;

  const tokenOk = (t) => typeof t === 'string' && Buffer.byteLength(t) === token.length && crypto.timingSafeEqual(Buffer.from(t), Buffer.from(token));
  const getScan = (b) => {
    const scan = KINDS.includes(b.kind) && scans.get(b.kind);
    if (!scan || scan.id !== b.scanId) throw err(409, 'That scan has been replaced. Scan again.');
    return scan;
  };
  const getIds = (b, max = 5000) => {
    if (!Array.isArray(b.ids) || !b.ids.length || b.ids.length > max || b.ids.some((i) => typeof i !== 'string')) throw err(400, 'Choose at least one item.');
    return b.ids;
  };
  const alone = async (fn) => {
    if (busy) throw err(409, 'Mac Cleaner is still working on something. Wait for it to finish.');
    busy = true;
    try { return await fn(); } finally { busy = false; }
  };

  const routes = {
    'GET /api/status': async () => {
      const d = ctx.demo ? { bsize: 1e9, blocks: 500, bavail: 90 } : fs.statfsSync(ctx.home);
      return { ai: ai.view(), aiBatch: MAX_ITEMS, readOnly: Boolean(ctx.readOnly), demo: Boolean(ctx.demo), disk: { total: d.blocks * d.bsize, free: d.bavail * d.bsize } };
    },
    'GET /api/apps': async () => {
      const apps = await listApps(ctx);
      known = new Set(apps.map((a) => a.path));
      return apps.map(({ path: p, name, version, running }) => ({ path: p, name, version, running })).sort((a, b) => a.name.localeCompare(b.name));
    },
    'POST /api/icons': async (b) => {
      if (!Array.isArray(b.apps) || b.apps.length > 24 || !b.apps.every((p) => known.has(p))) throw err(400, 'Unknown app.');
      return Object.fromEntries(await Promise.all(b.apps.map(async (p) => { const png = await ctx.sys.icon?.(p).catch(() => null); return [p, png ? `data:image/png;base64,${png.toString('base64')}` : null]; })));
    },
    'POST /api/scan': (b, stream) => alone(async () => {
      if (!KINDS.includes(b.kind)) throw err(400, 'Unknown scan.');
      const progress = (p) => stream({ progress: p });
      const r = b.kind === 'junk' ? await scanJunk(ctx, progress) : b.kind === 'leftovers' ? await scanLeftovers(ctx, progress) : await scanApp(ctx, String(b.app), progress);
      const scan = { id: crypto.randomBytes(9).toString('base64url'), items: new Map(r.items.map((i) => [i.id, i])) };
      scans.set(b.kind, scan);
      plans.clear();
      return { scanId: scan.id, items: r.items.map(publicItem) };
    }),
    'POST /api/prepare': (b) => alone(async () => {
      const plan = await prepare(ctx, getScan(b), getIds(b));
      plans.clear();
      if (plan.items.length) plans.set(plan.id, plan);
      return { planId: plan.id, total: plan.total, refused: plan.refused, items: plan.items.map(({ item, size }) => ({ display: item.display, name: item.name, title: item.title, size, status: item.status, shared: item.shared, warning: item.warning })) };
    }),
    'POST /api/clean': (b, stream) => alone(async () => {
      const plan = plans.get(b.planId);
      if (b.confirm !== true || !plan) throw err(409, 'Review and confirm the items first.');
      plans.delete(b.planId); // one use
      return execute(ctx, plan, (p) => stream({ progress: p }));
    }),
    'POST /api/ai/preview': async (b) => { const s = getScan(b); return payload(getIds(b).map((i) => s.items.get(i)).filter(Boolean), ctx); },
    'GET /api/ai/providers': async () => {
      await ai.look();
      return { found: ai.list(), ai: ai.view(), providers: Object.entries(PROVIDERS).map(([id, p]) => ({ id, label: p.label, custom: Boolean(p.custom), cli: Boolean(p.cli), terminalKey: Boolean(ai.keys[id]), defaultModel: p.defaultModel ?? '', keyUrl: p.keyUrl ?? null })) };
    },
    'POST /api/ai/models': async (b) => ({ models: await listModels(readSettings(b, ai.current, { needModel: false, keys: ai.keys })) }),
    'POST /api/ai/settings': async (b) => { await ai.set(readSettings(b, ai.current, { keys: ai.keys }), b.remember === true); return ai.view(); },
    'POST /api/ai/forget': async () => { await ai.forget(); return { ai: ai.view() }; },
    'POST /api/ai/explain': async (b) => {
      const now = ai.view();
      if (!now) throw err(503, 'Add an API key in AI settings first.');
      // The user agreed to send to one particular service. If that changed in another tab, ask again.
      if (b.host !== now.host || b.model !== now.model) throw err(409, 'The AI settings changed. Press "Explain with AI" again.');
      const s = getScan(b);
      const items = getIds(b, MAX_ITEMS).map((i) => s.items.get(i)).filter(Boolean);
      return explain(items, ctx, sender(ai.current));
    },
    'POST /api/reveal': async (b) => {
      const item = getScan(b).items.get(b.id);
      if (!item) throw err(404, 'Not in the latest scan.');
      await ctx.sys.reveal(item.path);
      return {};
    },
  };

  const server = http.createServer(async (req, res) => {
    for (const [k, v] of Object.entries(HEADERS)) res.setHeader(k, v);
    const json = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
    let streaming = false;
    try {
      // Host check stops DNS rebinding; Origin check stops other websites.
      if (`http://${req.headers.host}` !== origin) throw err(403, 'Wrong host.');
      if (req.headers.origin !== undefined && req.headers.origin !== origin) throw err(403, 'Wrong origin.');
      const url = req.url.split('?')[0];
      if (req.method === 'GET' && Object.hasOwn(FILES, url)) {
        const [file, type] = FILES[url];
        res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` });
        const body = fs.readFileSync(path.join(PUBLIC, file), 'utf8');
        const theme = /(?:^|;\s*)mac-cleaner-theme=(light|dark)(?:;|$)/.exec(req.headers.cookie ?? '')?.[1];
        return res.end(url === '/' && theme ? body.replace('<html lang="en">', `<html lang="en" data-theme="${theme}">`) : body);
      }
      const key = `${req.method} ${url}`;
      if (!Object.hasOwn(routes, key)) throw err(404, 'Not found.');
      if (!tokenOk(req.headers['x-token'])) throw err(401, 'This page is from an earlier session. Open the link shown in the terminal.');
      let body = {};
      if (req.method === 'POST') {
        if (req.headers.origin !== origin) throw err(403, 'Wrong origin.');
        if (req.headers['content-type'] !== 'application/json') throw err(415, 'Send JSON.');
        body = await readJson(req);
      }
      // Long jobs send one JSON object per line: progress lines, then a result or error line.
      const stream = (o) => {
        if (!streaming) { streaming = true; res.writeHead(200, { 'Content-Type': 'application/x-ndjson' }); }
        res.write(JSON.stringify(o) + '\n');
      };
      const result = await routes[key](body, stream);
      if (streaming) { stream({ result }); res.end(); } else json(200, result);
    } catch (e) {
      if (!e.status) console.error(e);
      const message = e.status ? e.message : `Something went wrong: ${e.message}`;
      if (streaming) res.end(JSON.stringify({ error: message }) + '\n'); else json(e.status ?? 500, { error: message });
    }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  origin = `http://127.0.0.1:${server.address().port}`;
  return { server, origin, token, ai: ai.view(), url: `${origin}/#${token}` };
}

async function readJson(req) {
  let size = 0;
  const parts = [];
  for await (const chunk of req) {
    if ((size += chunk.length) > 1_000_000) throw err(413, 'Request too large.');
    parts.push(chunk);
  }
  let v;
  try { v = JSON.parse(Buffer.concat(parts).toString()); } catch { throw err(400, 'Not valid JSON.'); }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw err(400, 'Not valid JSON.');
  return v;
}
