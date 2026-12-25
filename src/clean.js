// Two steps, both on the server: prepare() re-checks items and returns exactly what would move;
// execute() accepts only the one-time plan from prepare(), re-checks again, then moves to the Bin.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { assess } from './assess.js';
import { openIndex } from './apps.js';
import { isInside } from './policy.js';

const PLAN_LIFETIME = 5 * 60_000;
const GROWTH = 50 * 1024 * 1024;

async function recheck(ctx, item, { open, running }) {
  const a = await assess(item.path, ctx);
  if (!a.ok) return { ok: false, reason: a.reason };
  if (a.dev !== item.dev || a.ino !== item.ino) return { ok: false, reason: 'It was replaced by something else since the scan. Scan again.' };
  const app = item.owners.find((o) => running.some((exe) => isInside(exe, o)));
  if (app) return { ok: false, reason: `${path.basename(app, '.app')} is running. Quit it first.` };
  if (open.has(item.path)) return { ok: false, reason: 'Something is using it right now.' };
  return { ok: true, size: a.size, files: a.files };
}
async function liveState(ctx) {
  const [open, running] = await Promise.all([openIndex(ctx), ctx.sys.processes()]);
  return { open, running };
}

export async function prepare(ctx, scan, ids) {
  const chosen = [...new Set(ids)].map((id) => scan.items.get(id));
  if (!chosen.length || chosen.includes(undefined)) throw Object.assign(new Error('Those items are not in the latest scan. Scan again.'), { status: 409 });
  const top = chosen.filter((i) => !chosen.some((j) => j !== i && isInside(i.path, j.path))); // a folder covers what is in it
  const live = await liveState(ctx);
  const items = [];
  const refused = [];
  for (const item of top) {
    const r = item.selectable ? await recheck(ctx, item, live) : { ok: false, reason: item.blocked };
    if (r.ok) items.push({ item, size: r.size, files: r.files }); else refused.push({ display: item.display, reason: r.reason });
  }
  items.sort((a, b) => Number(b.item.app) - Number(a.item.app) || b.size - a.size);
  return { id: crypto.randomBytes(18).toString('base64url'), expires: Date.now() + PLAN_LIFETIME, items, refused, total: items.reduce((s, i) => s + i.size, 0) };
}

export async function execute(ctx, plan, progress) {
  if (ctx.readOnly) throw Object.assign(new Error('Mac Cleaner was started in read-only mode, so it does not move anything.'), { status: 403 });
  if (Date.now() > plan.expires) throw Object.assign(new Error('This confirmation is too old. Review the items again.'), { status: 409 });
  const moved = [];
  const failed = [];
  let appStuck = false;
  for (const { item, size } of plan.items) {
    const fail = (reason) => { failed.push({ id: item.id, display: item.display, reason }); if (item.app) appStuck = true; };
    if (appStuck) { fail('Left in place because the app itself could not be moved.'); continue; }
    const r = await recheck(ctx, item, await liveState(ctx));
    if (!r.ok) { fail(r.reason); continue; }
    if (r.size > size * 1.1 + GROWTH) { fail('It grew a lot after you approved it. Scan again.'); continue; }
    const t = await ctx.sys.trash(item.path);
    let gone = false;
    try { fs.lstatSync(item.path); } catch (e) { gone = e.code === 'ENOENT'; }
    if (gone) moved.push({ id: item.id, display: item.display, size });
    else fail(item.foreign ? 'macOS needs an administrator for this one. Show it in Finder and drag it to the Bin there.' : `macOS did not move it${t.message ? `: ${t.message}` : '.'}`);
    progress?.({ done: moved.length + failed.length, total: plan.items.length, now: item.display });
  }
  return { moved, failed, total: moved.reduce((s, m) => s + m.size, 0) };
}
