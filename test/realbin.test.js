// Uses the real /usr/bin/trash on a tiny pretend app. Leaves a few small files in your Bin. Run with: npm run test:bin
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { makeFixture } from '../src/fixture.js';
import { realSystem } from '../src/system.js';
import { scanApp } from '../src/scan.js';
import { execute, prepare } from '../src/clean.js';

test('the real Bin takes a pretend app and its leftovers', { skip: !process.env.REAL_BIN }, async (t) => {
  const f = makeFixture({ scale: 0.001 });
  t.after(f.cleanup);
  const ctx = { ...f.ctx, sys: { ...realSystem, spotlightIds: async () => [] } };
  const r = await scanApp(ctx, path.join(f.appDir, 'Paint Box.app'));
  const chosen = r.items.filter((i) => i.preselect);
  assert.ok(chosen.length >= 4);
  const plan = await prepare(ctx, { items: new Map(r.items.map((i) => [i.id, i])) }, chosen.map((i) => i.id));
  const done = await execute(ctx, plan);
  assert.deepEqual(done.failed, []);
  assert.ok(chosen.every((i) => !fs.existsSync(i.path)));
});
