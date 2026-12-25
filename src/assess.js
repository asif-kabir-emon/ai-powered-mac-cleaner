// Looks at one real path and decides whether it may be moved right now.
// Used when scanning, again when preparing a confirmation, and again just before the move.
import fs from 'node:fs';
import path from 'node:path';
import { checkPath, isKeyFile, isSameOrInside, norm } from './policy.js';

const tick = () => new Promise((r) => setImmediate(r));

/** Size, file count and newest change of a tree, plus anything in it that forbids moving it. Never follows links. */
export async function walk(root, { contentRules = true } = {}) {
  const out = { size: 0, files: 0, modified: 0, stop: null, unreadable: 0 };
  const seen = new Set();
  const first = fs.lstatSync(root);
  const stack = [];
  const add = (st) => {
    if (st.nlink > 1 && !st.isDirectory()) {
      const k = `${st.dev}:${st.ino}`;
      if (seen.has(k)) return;
      seen.add(k);
    }
    out.size += (st.blocks ?? 0) * 512;
    if (!st.isDirectory()) { out.files++; out.modified = Math.max(out.modified, st.mtimeMs); }
  };
  add(first);
  if (first.isDirectory()) stack.push(root); else if (contentRules && isKeyFile(path.basename(root), path.dirname(root))) out.stop = { code: 'secret', reason: 'This is a key file.' };
  let n = 0;
  while (stack.length) {
    const dir = stack.pop();
    let names;
    // Async on purpose: macOS may hold this call while it asks the user for access.
    try { names = await fs.promises.readdir(dir); } catch { out.unreadable++; continue; }
    for (const name of names) {
      const full = path.join(dir, name);
      let st;
      try { st = fs.lstatSync(full); } catch (e) { if (e.code !== 'ENOENT') out.unreadable++; continue; }
      if (contentRules && !out.stop) {
        // uv puts an empty .git file in its cache. A real project has a .git folder, or a file that says where that folder is.
        if (name === '.git' && !(st.isFile() && st.size === 0)) out.stop = { code: 'project', reason: `Contains a source project (${path.relative(root, dir) || 'this folder'}).` };
        else if (st.isFile() && isKeyFile(name, dir)) out.stop = { code: 'secret', reason: `Contains a key you may not be able to replace (${path.relative(root, full)}).` };
      }
      if (st.dev !== first.dev) { out.stop = { code: 'mount', reason: 'Another disk is mounted inside it.' }; continue; }
      add(st);
      if (st.isDirectory()) stack.push(full);
      if (++n % 2000 === 0) await tick();
    }
  }
  if (!out.modified) out.modified = first.mtimeMs;
  if (!out.stop && out.unreadable && contentRules) out.stop = { code: 'unreadable', reason: 'macOS did not let Mac Cleaner read all of it, so it could not check for keys or projects inside.' };
  return out;
}

export async function assess(p, ctx) {
  const refuse = (r, extra = {}) => ({ ok: false, code: r.code, reason: r.reason, size: null, files: null, modified: null, ...extra });
  const rule = checkPath(p, ctx);
  if (!rule.ok) return refuse(rule);
  let st, real;
  try { st = fs.lstatSync(p); real = fs.realpathSync.native(p); } catch (e) {
    return refuse(e.code === 'ENOENT' ? { code: 'missing', reason: 'It is no longer there.' } : { code: 'unreadable', reason: 'macOS did not let Mac Cleaner look at it.' });
  }
  if (st.isSymbolicLink() || norm(real) !== norm(p)) return refuse({ code: 'link', reason: 'This is a link, or sits behind one, so it really points somewhere else.' });
  if (!st.isDirectory() && !st.isFile()) return refuse({ code: 'special', reason: 'Not an ordinary file or folder.' });
  if ((rule.app || rule.dotfolder) && !st.isDirectory()) return refuse({ code: 'outside', reason: 'Only folders are cleaned here.' });

  for (let d = path.dirname(p); d !== ctx.home && isSameOrInside(d, ctx.home); d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, '.git'))) return refuse({ code: 'project', reason: 'It is inside a source project.' });
  }
  // An app bundle ships its own certificates; those are not the user's keys.
  const w = await walk(p, { contentRules: !rule.app });
  const facts = { size: w.size, files: w.files, modified: w.modified, dev: st.dev, ino: st.ino, foreign: st.uid !== process.getuid() };
  return w.stop ? refuse(w.stop, facts) : { ok: true, ...facts };
}
