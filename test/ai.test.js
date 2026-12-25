// Runs the real SDK call against a local stand-in for the Claude API. Nothing leaves this Mac.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { askClaudeCode, detectAi, findClaude } from '../src/detect.js';
import { explain as run, sender } from '../src/ai.js';
import { listModels, readSettings } from '../src/providers.js';
import { AiSettings, memoryStore } from '../src/settings.js';
import { keychainStore } from '../src/system.js';

const MODEL = 'claude-opus-5-6';
const claude = { provider: 'anthropic', baseUrl: null, key: 'test-key', model: MODEL };
const explain = (list, ctx) => run(list, ctx, sender({ ...claude, testUrl }));
let testUrl;

const items = () => [{ id: 'a', path: '/Users/kim/Library/Caches/x', size: 5e6, modified: 0, status: 'safe', selectable: true }];
const ctx = { home: '/Users/kim' };

async function standIn(t, reply) {
  let seen;
  const server = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    seen = { url: req.url, headers: req.headers, body: JSON.parse(body) };
    if (reply.status) { res.writeHead(reply.status, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ type: 'error', error: { type: 'x', message: 'no' } })); }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (type, o) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...o })}\n\n`);
    send('message_start', { message: { id: 'm', type: 'message', role: 'assistant', model: MODEL, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
    send('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
    send('content_block_delta', { index: 0, delta: { type: 'text_delta', text: reply.text } });
    send('content_block_stop', { index: 0 });
    send('message_delta', { delta: { stop_reason: reply.stop ?? 'end_turn', stop_sequence: null }, usage: { output_tokens: 5 } });
    send('message_stop', {});
    res.end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  testUrl = `http://127.0.0.1:${server.address().port}`;
  t.after(() => { server.close(); server.closeAllConnections(); });
  return () => seen;
}

test('sends one well-formed request and reads the answer', async (t) => {
  const seen = await standIn(t, { text: JSON.stringify({ items: [{ n: 1, what: 'Cache', breaks: 'Nothing', verdict: 'review' }] }) });
  const list = items();
  const [r] = await explain(list, ctx);
  assert.equal(r.ai.what, 'Cache');
  assert.equal(r.status, 'review');
  const { body, headers } = seen();
  assert.equal(body.model, 'claude-opus-5-6');
  assert.equal(body.output_config.format.type, 'json_schema');
  assert.equal(body.fallbacks, 'default');
  assert.equal(headers.authorization, 'Bearer test-key');
  assert.match(headers['anthropic-beta'], /server-side-fallback/);
  assert.ok(!JSON.stringify(body).includes('/Users/kim'));
});

test('a refusal, a cut-off answer and a bad key give clear messages', async (t) => {
  await t.test('refusal', async (t2) => { await standIn(t2, { text: '', stop: 'refusal' }); await assert.rejects(explain(items(), ctx), /declined/); });
  await t.test('cut off', async (t2) => { await standIn(t2, { text: '{"it', stop: 'max_tokens' }); await assert.rejects(explain(items(), ctx), /did not finish/); });
  await t.test('bad key', async (t2) => { await standIn(t2, { status: 401 }); await assert.rejects(explain(items(), ctx), /API key/); });
});

async function openStandIn(t, answer) {
  const seen = [];
  const server = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    seen.push({ url: req.url, auth: req.headers.authorization, body: body && JSON.parse(body) });
    const [status, data, headers] = answer(req.url);
    res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(data));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => { server.close(); server.closeAllConnections(); });
  return { seen, url: `http://127.0.0.1:${server.address().port}/v1` };
}
const reply = JSON.stringify({ items: [{ n: 1, what: 'Cache', breaks: 'Nothing', verdict: 'keep' }] });

test('OpenAI-style services: lists models, sends the key, reads JSON inside a code block', async (t) => {
  const { seen, url } = await openStandIn(t, (u) => (u.endsWith('/models') ? [200, { data: [{ id: 'm-1' }, { id: 'models/m-2' }] }] : [200, { choices: [{ finish_reason: 'stop', message: { content: '```json\n' + reply + '\n```' } }] }]));
  const cfg = readSettings({ provider: 'custom', baseUrl: url + '/', key: ' k-1 ', model: 'm-1' });
  assert.deepEqual(await listModels(cfg), ['m-2', 'm-1']);
  const [r] = await run(items(), ctx, sender(cfg));
  assert.equal(r.status, 'keep');
  assert.equal(seen[1].url, '/v1/chat/completions');
  assert.equal(seen[1].auth, 'Bearer k-1');
  assert.ok(!JSON.stringify(seen[1].body).includes('/Users/kim'));
  // OpenAI itself gets a strict schema
  await run(items(), ctx, sender({ ...cfg, provider: 'openai' }));
  assert.equal(seen[2].body.response_format.json_schema.strict, true);
});

test('OpenAI-style services: errors are clear, never show the key, and redirects are not followed', async (t) => {
  const go = async (t2, answer) => { const s = await openStandIn(t2, answer); return run(items(), ctx, sender({ provider: 'custom', baseUrl: s.url, key: 'secret-key', model: 'm' })); };
  await t.test('bad key', (t2) => assert.rejects(go(t2, () => [401, {}]), /did not accept/));
  await t.test('key echoed back', (t2) => assert.rejects(go(t2, () => [400, { error: { message: 'bad secret-key' } }]), (e) => /<key>/.test(e.message) && !/secret-key/.test(e.message)));
  await t.test('cut off', (t2) => assert.rejects(go(t2, () => [200, { choices: [{ finish_reason: 'length', message: { content: '{' } }] }]), /did not finish/));
  await t.test('redirect', async (t2) => { const other = await openStandIn(t2, () => [200, {}]); await assert.rejects(go(t2, () => [307, {}, { location: other.url }]), /Could not reach/); assert.equal(other.seen.length, 0); });
});

test('settings: addresses are checked and a saved key never goes to a different service', () => {
  const set = (o, old) => readSettings({ provider: 'custom', key: 'k', model: 'm', ...o }, old);
  assert.equal(set({ baseUrl: 'https://api.x.com/v1/chat/completions' }).baseUrl, 'https://api.x.com/v1');
  for (const baseUrl of ['http://api.x.com/v1', 'https://u:p@x.com', 'file:///etc', 'https://x.com?key=1', 'nope', undefined]) assert.throws(() => set({ baseUrl }), undefined, String(baseUrl));
  const old = set({ baseUrl: 'https://a.com/v1', key: 'old' });
  assert.equal(set({ baseUrl: 'https://a.com/v1', key: '' }, old).key, 'old');
  assert.equal(set({ baseUrl: 'https://b.com/v1', key: '' }, old).key, '');
  assert.throws(() => readSettings({ provider: 'openai', key: '', model: 'm' }, old), /Paste/);
  assert.throws(() => readSettings({ provider: 'constructor', key: 'k', model: 'm' }), /Choose/);
  assert.throws(() => set({ baseUrl: 'https://a.com', key: 'a b' }), /spaces/);
});

test('settings: the page wins over the environment, and removing returns to it', async () => {
  const store = memoryStore();
  const ai = await new AiSettings(store, { env: { ANTHROPIC_API_KEY: 'env' } }).load();
  assert.equal(ai.view().automatic, true);
  await ai.set({ provider: 'openai', baseUrl: 'https://api.openai.com/v1', key: 'mine', model: 'm' }, false);
  assert.equal(await store.load(), null, 'not remembered');
  assert.equal(ai.view().label, 'ChatGPT (OpenAI)');
  assert.ok(!JSON.stringify(ai.view()).includes('mine'));
  await ai.set(ai.current, true);
  assert.equal((await new AiSettings(store, { env: {} }).load()).current.key, 'mine');
  await ai.forget();
  assert.equal(await store.load(), null);
  assert.equal(ai.view().automatic, true);
});

test('the Keychain saves, replaces and removes a made-up key', { skip: !process.env.REAL_KEYCHAIN }, async (t) => {
  const store = keychainStore(`Mac Cleaner test ${process.pid}`);
  t.after(() => store.clear());
  assert.equal(await store.load(), null);
  await store.save({ provider: 'openai', key: 'made-up "1"' });
  await store.save({ provider: 'openai', key: 'made-up 2' });
  assert.equal((await store.load()).key, 'made-up 2');
  await store.clear();
  assert.equal(await store.load(), null);
});

test('a terminal key is remembered as a choice, never copied into the Keychain', async () => {
  const store = memoryStore(); const env = { OPENAI_API_KEY: 'term' };
  const ai = await new AiSettings(store, { env }).load();
  await ai.set(readSettings({ provider: 'openai', model: 'm' }, null, { keys: ai.keys }), true);
  assert.ok(!JSON.stringify(await store.load()).includes('term'));
  assert.equal((await new AiSettings(store, { env }).load()).current.key, 'term');
  assert.equal((await new AiSettings(store, { env: {} }).load()).current, null);
});

function fakeClaude(t, script) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-claude-')); const bin = path.join(dir, 'claude');
  fs.writeFileSync(bin, `#!${process.execPath}\nconst a=process.argv.slice(2);const fs=require('fs');\n${script}`, { mode: 0o755 });
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return { bin, dir };
}
test('detects Claude Code only when signed in, and a local server with a chat model', async (t) => {
  const yes = fakeClaude(t, "console.log(JSON.stringify({ loggedIn: a.join(' ') === 'auth status' }))");
  const no = fakeClaude(t, 'console.log(JSON.stringify({ loggedIn: false }))');
  const s = await openStandIn(t, () => [200, { data: [{ id: 'nomic-embed' }, { id: 'llama' }] }]);
  const found = await detectAi({ claude: yes.bin, servers: [['Ollama', s.url], ['Nothing', 'http://127.0.0.1:9/v1']] });
  assert.deepEqual(found.map((f) => [f.cfg.provider, f.cfg.model]), [['claude-code', ''], ['custom', 'llama']]);
  assert.deepEqual(await detectAi({ claude: no.bin, servers: [] }), []);
  assert.deepEqual(await detectAi({ claude: null, servers: [] }), []);
});

test('Claude Code runs with no tools, in an empty folder, without keys or file names in its arguments', async (t) => {
  process.env.ANTHROPIC_API_KEY = 'must-not-pass'; t.after(() => delete process.env.ANTHROPIC_API_KEY);
  const { bin, dir } = fakeClaude(t, "const input=fs.readFileSync(0,'utf8');fs.writeFileSync(require('path').join(__dirname,'seen.json'),JSON.stringify({a,input,env:process.env,files:fs.readdirSync('.')}));console.log(JSON.stringify({subtype:'success',is_error:false,structured_output:{items:[]}}))");
  assert.equal(await askClaudeCode({ model: '' }, 'sys', '["~/Library/Caches/x"]', {}, bin), '{"items":[]}');
  const seen = JSON.parse(fs.readFileSync(path.join(dir, 'seen.json')));
  assert.equal(seen.a[seen.a.indexOf('--tools') + 1], '');
  for (const f of ['--safe-mode', '--strict-mcp-config', '--no-session-persistence']) assert.ok(seen.a.includes(f), f);
  assert.ok(!seen.a.join(' ').includes('Library') && seen.input.includes('Library'));
  assert.equal(seen.env.ANTHROPIC_API_KEY, undefined);
  assert.deepEqual(seen.files, []);
  const bad = fakeClaude(t, "console.log(JSON.stringify({subtype:'success',is_error:true,result:'Usage limit reached'}))");
  await assert.rejects(askClaudeCode({ model: '' }, 's', 'c', {}, bad.bin), /Usage limit/);
});

test('real Claude Code explains a made-up item', { skip: !process.env.REAL_CLAUDE }, async () => {
  assert.ok(findClaude());
  const [r] = await run([{ ...items()[0], path: '/Users/kim/Library/Caches/Homebrew' }], ctx, sender({ provider: 'claude-code', model: '' }));
  console.log(r.ai);
  assert.ok(r.ai.what.length > 10);
});
