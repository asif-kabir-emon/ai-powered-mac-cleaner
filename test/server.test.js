import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import { makeFixture } from '../src/fixture.js';
import { startServer } from '../src/server.js';

async function setup(t, extra = {}) {
  const f = makeFixture();
  const s = await startServer({ ...f.ctx, ...extra }, { env: {} });
  t.after(() => { s.server.close(); s.server.closeAllConnections(); f.cleanup(); });
  const port = s.server.address().port;
  const send = (method, path, { body, headers = {} } = {}) => new Promise((resolve, reject) => {
    const h = { Host: `127.0.0.1:${port}`, Origin: s.origin, 'X-Token': s.token, ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}), ...headers };
    for (const k of Object.keys(h)) if (h[k] === null) delete h[k];
    const req = http.request({ host: '127.0.0.1', port, method, path, headers: h }, (res) => {
      let text = ''; res.on('data', (d) => { text += d; }); res.on('end', () => {
        const lines = text.trim().split('\n');
        let json; try { json = JSON.parse(lines.at(-1)); } catch { /* html */ }
        resolve({ status: res.statusCode, headers: res.headers, text, json: json?.result ?? json });
      });
    });
    req.on('error', reject); if (body) req.write(JSON.stringify(body)); req.end();
  });
  return { f, s, send };
}

test('listens on 127.0.0.1 only', async (t) => {
  const { s } = await setup(t);
  assert.equal(s.server.address().address, '127.0.0.1');
});

test('refuses a missing or wrong token, another Origin, another Host, and non-JSON posts', async (t) => {
  const { send } = await setup(t);
  const post = (headers) => send('POST', '/api/scan', { body: { kind: 'junk' }, headers });
  assert.equal((await send('GET', '/api/apps', { headers: { 'X-Token': null } })).status, 401);
  assert.equal((await send('GET', '/api/apps', { headers: { 'X-Token': 'x'.repeat(43) } })).status, 401);
  assert.equal((await post({ Origin: 'https://evil.example' })).status, 403);
  assert.equal((await post({ Origin: 'null' })).status, 403);
  assert.equal((await post({ Origin: null })).status, 403);
  assert.equal((await post({ Host: 'evil.example' })).status, 403);
  assert.equal((await send('GET', '/', { headers: { Host: 'localhost.evil.example' } })).status, 403);
  assert.equal((await post({ 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await post({})).status, 200);
});

test('serves only its own files, without the token in them', async (t) => {
  const { send, s } = await setup(t);
  const r = await send('GET', '/');
  assert.equal(r.status, 200);
  assert.ok(!r.text.includes(s.token));
  assert.match(r.headers['content-security-policy'], /default-src 'none'/);
  assert.equal(r.headers['access-control-allow-origin'], undefined);
  for (const p of ['/../package.json', '/src/main.js', '/constructor']) assert.equal((await send('GET', p)).status, 404);
});

test('scan, confirm, move: needs the one-time plan and an explicit confirm', async (t) => {
  const { send, f } = await setup(t);
  const scan = (await send('POST', '/api/scan', { body: { kind: 'junk' } })).json;
  assert.ok(scan.items.every((i) => !('path' in i)));
  const ids = scan.items.filter((i) => i.preselect).map((i) => i.id);
  assert.equal((await send('POST', '/api/clean', { body: { planId: 'x', confirm: true } })).status, 409);
  const plan = (await send('POST', '/api/prepare', { body: { kind: 'junk', scanId: scan.scanId, ids } })).json;
  assert.ok(plan.total > 0 && plan.items.length === ids.length);
  assert.equal((await send('POST', '/api/clean', { body: { planId: plan.planId } })).status, 409, 'no confirm');
  assert.equal(f.ctx.sys.trashed.length, 0);
  const done = (await send('POST', '/api/clean', { body: { planId: plan.planId, confirm: true, paths: [f.home + '/Documents'] } })).json;
  assert.equal(done.moved.length, ids.length);
  assert.ok(fs.existsSync(f.home + '/Documents/novel.txt'));
  assert.equal((await send('POST', '/api/clean', { body: { planId: plan.planId, confirm: true } })).status, 409, 'plan is single use');
});

test('ids from an older scan are refused', async (t) => {
  const { send } = await setup(t);
  const a = (await send('POST', '/api/scan', { body: { kind: 'junk' } })).json;
  await send('POST', '/api/scan', { body: { kind: 'junk' } });
  assert.equal((await send('POST', '/api/prepare', { body: { kind: 'junk', scanId: a.scanId, ids: [a.items[0].id] } })).status, 409);
});

test('AI settings: the key goes in and never comes back out', async (t) => {
  const { send } = await setup(t);
  assert.equal((await send('GET', '/api/status')).json.ai, null);
  assert.equal((await send('POST', '/api/ai/settings', { body: { provider: 'openai', key: 'sekret', model: 'm' }, headers: { 'X-Token': null } })).status, 401);
  const saved = await send('POST', '/api/ai/settings', { body: { provider: 'openai', key: 'sekret', model: 'm', remember: true } });
  const status = await send('GET', '/api/status');
  assert.equal(status.json.ai.host, 'api.openai.com');
  assert.ok(!(saved.text + status.text).includes('sekret'));
  const scan = (await send('POST', '/api/scan', { body: { kind: 'junk' } })).json;
  const r = await send('POST', '/api/ai/explain', { body: { kind: 'junk', scanId: scan.scanId, ids: [scan.items[0].id], host: 'api.anthropic.com', model: 'm' } });
  assert.equal(r.status, 409, 'consent was for another service');
  assert.equal((await send('POST', '/api/ai/forget', { body: {} })).json.ai, null);
});

test('AI that is already set up is used without any settings, and choosing something else wins', async (t) => {
  const f = makeFixture(); let looks = 0;
  const s = await startServer(f.ctx, { env: { OPENAI_API_KEY: 'terminal-secret' }, detect: async () => { looks++; return [{ name: 'Claude Code', cfg: { provider: 'claude-code', baseUrl: null, key: '', model: '' } }]; } });
  t.after(() => { s.server.close(); s.server.closeAllConnections(); f.cleanup(); });
  const get = async (p, body) => { const r = await fetch(s.origin + p, { method: body ? 'POST' : 'GET', headers: { 'X-Token': s.token, Origin: s.origin, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); const text = await r.text(); assert.ok(!text.includes('terminal-secret')); return JSON.parse(text); };
  const { ai } = await get('/api/status');
  assert.equal(ai.provider, 'claude-code'); assert.equal(ai.automatic, true); assert.equal(looks, 1);
  assert.deepEqual((await get('/api/ai/providers')).found.map((x) => x.provider), ['openai', 'claude-code']);
  const picked = await get('/api/ai/settings', { provider: 'openai', key: '', model: 'm' });
  assert.equal(picked.fromTerminal, true); assert.equal(picked.automatic, false);
  assert.equal((await get('/api/ai/forget', {})).ai.provider, 'claude-code');
});

test('the chosen theme is in the page from the start, and nothing else from the cookie is', async (t) => {
  const { send } = await setup(t);
  const page = async (Cookie) => (await send('GET', '/', { headers: { Cookie } })).text;
  assert.match(await page('a=b; mac-cleaner-theme=dark'), /<html lang="en" data-theme="dark">/);
  assert.match(await page('mac-cleaner-theme=auto'), /<html lang="en">/);
  assert.match(await page('mac-cleaner-theme=dark"><script>'), /<html lang="en">/);
});

test('app icons are given only for apps in the list', async (t) => {
  const { send, f } = await setup(t);
  const ask = (apps) => send('POST', '/api/icons', { body: { apps } });
  assert.equal((await ask(['/etc/passwd'])).status, 400);
  assert.equal((await ask('x')).status, 400);
});
