import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeFixture } from '../src/fixture.js';
import { scanApp, scanJunk, scanLeftovers } from '../src/scan.js';
import { execute, prepare } from '../src/clean.js';
import { assess } from '../src/assess.js';
import { explain, payload, readReply, redact } from '../src/ai.js';

const wrap = (r) => ({ items: new Map(r.items.map((i) => [i.id, i])) });
const by = (r, d) => r.items.find((i) => i.display.endsWith(d));
const fixture = (t) => { const f = makeFixture({ scale: 1 }); t.after(f.cleanup); return f; };
const snapshot = (home) => fs.readdirSync(home, { recursive: true }).sort().join('\n');

test('junk scan finds junk, keeps the rest, and changes nothing', async (t) => {
  const f = fixture(t);
  const before = snapshot(f.home);
  const r = await scanJunk(f.ctx);
  assert.equal(snapshot(f.home), before);
  assert.equal(by(r, 'com.acme.paintbox').preselect, true);
  assert.equal(by(r, '.npm/_cacache').preselect, true);
  assert.equal(by(r, 'PaintBox-2.1.dmg').preselect, false);
  const shared = by(r, '.gradle/caches');
  assert.ok(shared.shared && shared.selectable && !shared.preselect);
  const running = by(r, 'org.chatter.app');
  assert.match(running.blocked, /Chatter is running/);
  assert.equal(running.selectable, false);
  const project = by(r, 'worktree-tool');
  assert.match(project.blocked, /source project/);
  for (const never of ['tax-return', 'novel', 'id_ed25519', 'keychain', 'com.apple']) assert.ok(!r.items.some((i) => i.path.includes(never)), never);
});

test('uninstaller finds the app and its leftovers and flags shared ones', async (t) => {
  const f = fixture(t);
  const r = await scanApp(f.ctx, path.join(f.appDir, 'Paint Box.app'));
  for (const d of ['Paint Box.app', 'Application Support/Paint Box', 'Caches/com.acme.paintbox', 'Preferences/com.acme.paintbox.plist', 'Logs/Paint Box', 'Containers/com.acme.paintbox.helper', 'LaunchAgents/com.acme.paintbox.updater.plist', '~/.paintbox']) assert.ok(by(r, d), d);
  const shared = by(r, 'ABCDE12345.com.acme.shared');
  assert.match(shared.shared, /Paint Viewer/);
  assert.equal(shared.preselect, false);
  assert.equal(by(r, 'Application Support/Paint Box').preselect, false, 'may hold work, so not preselected');
  assert.ok(!r.items.some((i) => /chatter|oldco|retired/i.test(i.path)));
});

test('leftover scan finds apps that are gone and protects the signing key', async (t) => {
  const f = fixture(t);
  const r = await scanLeftovers(f.ctx);
  assert.ok(by(r, 'Application Support/com.oldco.scanner') && by(r, 'Preferences/com.oldco.scanner.plist'));
  assert.ok(by(r, 'com.acme.retired.plist').shared, 'same maker is still installed');
  assert.ok(!r.items.some((i) => /paintbox|chatter/i.test(i.path)));
  assert.equal(by(r, 'Application Support/com.oldco.scanner').match, 'gone');
  assert.equal(by(r, 'com.acme.retired.plist').match, 'maker');
  assert.equal(by(r, '~/.android/avd').match, 'gone');
  assert.match(by(r, '~/.android').blocked, /debug\.keystore/);
  assert.equal(by(r, '~/.android/avd').selectable, true);
  assert.ok(r.items.every((i) => !i.preselect));
  f.put('Library/Application Support/Mystery/x', 5);
  f.put('Library/Application Support/RealtimeBoard/x', 5);
  f.put('Library/Preferences/com.amplitude.storage.abc.plist', 5);
  const again = await scanLeftovers(f.ctx);
  assert.equal(by(again, 'RealtimeBoard').category, 'Miro');
  assert.equal(by(again, 'RealtimeBoard').match, 'gone');
  assert.equal(by(again, 'Mystery').match, 'unsure', 'a name alone is not proof');
  assert.equal(by(again, 'com.amplitude.storage.abc.plist').match, 'unsure', 'a library id does not name an app');
  f.put('Library/Caches/sometool/x', 2000);
  assert.ok(!by(await scanLeftovers(f.ctx), 'sometool'), 'tool caches are junk, not leftovers');
});

test('uninstall moves exactly the confirmed items to the Bin', async (t) => {
  const f = fixture(t);
  const r = await scanApp(f.ctx, path.join(f.appDir, 'Paint Box.app'));
  const chosen = r.items.filter((i) => i.selectable && !i.shared);
  const plan = await prepare(f.ctx, wrap(r), chosen.map((i) => i.id));
  assert.equal(f.ctx.sys.trashed.length, 0, 'preparing moves nothing');
  assert.equal(plan.items[0].item.app, true, 'app goes first');
  const done = await execute(f.ctx, plan);
  assert.deepEqual(done.failed, []);
  assert.deepEqual(new Set(f.ctx.sys.trashed), new Set(chosen.map((i) => i.path)));
  assert.equal(fs.readdirSync(f.bin).length, chosen.length, 'everything is in the Bin, nothing deleted');
  assert.ok(fs.existsSync(path.join(f.home, 'Library/Group Containers/ABCDE12345.com.acme.shared')));
  assert.ok(fs.existsSync(path.join(f.home, 'Documents/novel.txt')));
});

test('unknown ids and blocked items cannot be moved', async (t) => {
  const f = fixture(t);
  const r = await scanJunk(f.ctx);
  await assert.rejects(prepare(f.ctx, wrap(r), ['nope']), /latest scan/);
  await assert.rejects(prepare(f.ctx, wrap(r), [path.join(f.home, 'Documents')]), /latest scan/);
  const plan = await prepare(f.ctx, wrap(r), [by(r, 'org.chatter.app').id, by(r, 'worktree-tool').id]);
  assert.equal(plan.items.length, 0);
  assert.equal(plan.refused.length, 2);
});

test('a folder swapped for a link after the scan is refused', async (t) => {
  const f = fixture(t);
  const r = await scanJunk(f.ctx);
  const item = by(r, 'Caches/com.acme.paintbox');
  const plan = await prepare(f.ctx, wrap(r), [item.id]);
  fs.rmSync(item.path, { recursive: true });
  fs.symlinkSync(path.join(f.home, 'Documents'), item.path);
  const done = await execute(f.ctx, plan);
  assert.match(done.failed[0].reason, /link/);
  assert.equal(f.ctx.sys.trashed.length, 0);
});

test('links in a parent folder, key files, and replaced folders are refused', async (t) => {
  const f = fixture(t);
  fs.symlinkSync(path.join(f.home, 'Documents'), path.join(f.home, 'Library/Caches/sneaky'));
  assert.equal((await assess(path.join(f.home, 'Library/Caches/sneaky'), f.ctx)).code, 'link');
  assert.equal((await assess(path.join(f.home, 'Library/Caches/sneaky/novel.txt'), f.ctx)).code, 'link');
  const r = await scanJunk(f.ctx);
  const item = by(r, 'Caches/com.acme.paintbox');
  let plan = await prepare(f.ctx, wrap(r), [item.id]);
  f.put('Library/Caches/com.acme.paintbox/release.jks', 1);
  assert.match((await execute(f.ctx, plan)).failed[0].reason, /key/);
  fs.rmSync(path.join(item.path, 'release.jks'));
  plan = await prepare(f.ctx, wrap(r), [item.id]);
  fs.renameSync(item.path, item.path + '-old');
  f.put('Library/Caches/com.acme.paintbox/other', 1);
  assert.match((await execute(f.ctx, plan)).failed[0].reason, /replaced/);
  assert.equal(f.ctx.sys.trashed.length, 0);
});

test('a link inside a folder is not followed when measuring', async (t) => {
  const f = fixture(t);
  f.put('Documents/huge.bin', 20000);
  fs.symlinkSync(path.join(f.home, 'Documents'), path.join(f.home, 'Library/Caches/com.acme.paintbox/link'));
  const a = await assess(path.join(f.home, 'Library/Caches/com.acme.paintbox'), f.ctx);
  assert.ok(a.ok && a.size < 10 * 1024 * 1024);
});

test('unreadable folders fail closed', async (t) => {
  const f = fixture(t);
  const d = path.join(f.home, 'Library/Caches/com.acme.paintbox/locked');
  fs.mkdirSync(d); fs.chmodSync(d, 0);
  const a = await assess(path.dirname(d), f.ctx);
  fs.chmodSync(d, 0o755);
  assert.equal(a.code, 'unreadable');
});

test('an app that starts, or a check that fails, stops the move', async (t) => {
  const f = fixture(t);
  const r = await scanApp(f.ctx, path.join(f.appDir, 'Paint Box.app'));
  const ids = r.items.filter((i) => i.preselect).map((i) => i.id);
  const plan = await prepare(f.ctx, wrap(r), ids);
  const { processes, openFiles } = f.ctx.sys;
  f.ctx.sys.processes = async () => [path.join(f.appDir, 'Paint Box.app/Contents/MacOS/Paint Box')];
  const done = await execute(f.ctx, plan);
  assert.equal(done.moved.length, 0);
  assert.match(done.failed[0].reason, /running/);
  f.ctx.sys.processes = processes;
  f.ctx.sys.openFiles = async () => { throw new Error('lsof failed'); };
  await assert.rejects(prepare(f.ctx, wrap(r), ids), /lsof failed/);
  f.ctx.sys.openFiles = openFiles;
});

test('if the app cannot be moved, its leftovers stay; read-only and expired plans refuse', async (t) => {
  const f = fixture(t);
  const r = await scanApp(f.ctx, path.join(f.appDir, 'Paint Box.app'));
  const ids = r.items.filter((i) => i.preselect).map((i) => i.id);
  const plan = await prepare(f.ctx, wrap(r), ids);
  await assert.rejects(execute({ ...f.ctx, readOnly: true }, plan), /read-only/);
  await assert.rejects(execute(f.ctx, { ...plan, expires: Date.now() - 1 }), /too old/);
  const done = await execute({ ...f.ctx, sys: { ...f.ctx.sys, trash: async () => ({ ok: false, message: 'denied' }) } }, plan);
  assert.equal(done.moved.length, 0);
  assert.equal(done.failed.length, ids.length);
});

test('AI gets only redacted metadata and can only make labels stricter', async (t) => {
  const f = fixture(t);
  const r = await scanJunk(f.ctx);
  const blocked = by(r, 'org.chatter.app');
  const safe = by(r, '.npm/_cacache');
  const review = by(r, 'PaintBox-2.1.dmg');
  let sent;
  const call = async (list) => { sent = list; return JSON.stringify({ items: [{ n: 1, what: 'w', breaks: 'b', verdict: 'safe' }, { n: 2, what: 'w', breaks: 'b', verdict: 'keep' }, { n: 3, what: 'w', breaks: 'b', verdict: 'safe' }, { n: 9, what: 'x', breaks: 'x', verdict: 'safe' }] }); };
  const before = [blocked, review].map((i) => [i.selectable, i.preselect]);
  await explain([blocked, safe, review], f.ctx, call);
  assert.deepEqual(Object.keys(sent[0]), ['n', 'path', 'size_mb', 'last_changed']);
  assert.ok(!JSON.stringify(sent).includes(f.home));
  assert.deepEqual([blocked, review].map((i) => [i.selectable, i.preselect]), before);
  assert.equal(safe.status, 'keep');
  assert.equal(review.status, 'review');
  assert.equal((await prepare(f.ctx, wrap(r), [blocked.id])).items.length, 0, 'AI saying safe does not unblock');
  assert.deepEqual(payload([safe], f.ctx)[0].path, '~/.npm/_cacache');
});

test('redaction and reply validation', () => {
  const who = { home: '/Users/kim', user: 'kim', host: 'Kims-Mac.local' };
  assert.equal(redact('/Users/kim/Library/x/kim@mail.com/Kims-Mac/log-KIM', who), '~/Library/x/<email>/<computer>/log-<user>');
  assert.equal(readReply(JSON.stringify({ items: [{ n: 1, what: 'a', breaks: 'b', verdict: 'delete' }, { n: 1, what: 'a', breaks: 1, verdict: 'safe' }] }), 1).size, 0);
  assert.throws(() => readReply('not json', 1), /could not be read/);
});

test('an empty .git file is not a source project, but every real kind of .git is', async (t) => {
  const f = fixture(t);
  const uv = path.join(f.home, '.cache/uv');
  const mark = path.join(uv, 'sdists-v11/.git');
  fs.mkdirSync(path.dirname(mark), { recursive: true });
  fs.writeFileSync(path.join(uv, 'sdists-v11/pkg.tar.gz'), Buffer.alloc(12e6, 1));
  const look = async () => (await scanJunk(f.ctx)).items.find((i) => i.path === uv);
  fs.writeFileSync(mark, '');
  assert.equal((await look()).selectable, true);
  fs.writeFileSync(mark, 'gitdir: /somewhere/.git/worktrees/a\n');
  assert.match((await look()).blocked, /source project/);
  fs.rmSync(mark); fs.symlinkSync('/nowhere', mark);
  assert.match((await look()).blocked, /source project/);
  fs.rmSync(mark); fs.mkdirSync(mark);
  assert.match((await look()).blocked, /source project/);
});
