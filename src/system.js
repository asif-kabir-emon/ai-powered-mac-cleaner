// Everything that asks macOS a question or tells it to do something. Tests and the demo swap this out.
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ENV = { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HOME: process.env.HOME, LANG: 'en_US.UTF-8' }; // no API key in child processes
const run = (cmd, args) => new Promise((resolve) => {
  execFile(cmd, args, { env: ENV, maxBuffer: 256 * 1024 * 1024 }, (err, stdout, stderr) => resolve({ code: err ? (err.code ?? 1) : 0, stdout, stderr }));
});

/**
 * One Keychain item holding the AI settings. The value is passed on stdin, because command line
 * arguments are visible to every program on the Mac.
 */
export const keychainStore = (service = 'Mac Cleaner AI settings') => ({
  async load() {
    const r = await run('/usr/bin/security', ['find-generic-password', '-a', 'ai', '-s', service, '-w']);
    if (r.code !== 0) return null;
    try { return JSON.parse(Buffer.from(r.stdout.trim(), 'base64url').toString()); } catch { return null; }
  },
  async save(value) {
    const secret = Buffer.from(JSON.stringify(value)).toString('base64url');
    await new Promise((resolve) => {
      const p = spawn('/usr/bin/security', ['-i'], { env: ENV, stdio: ['pipe', 'ignore', 'ignore'] });
      p.on('error', resolve); p.on('close', resolve);
      p.stdin.on('error', () => {});
      p.stdin.end(`add-generic-password -U -a ai -s "${service}" -w ${secret}\n`);
    });
    if (JSON.stringify(await this.load()) !== JSON.stringify(value)) throw Object.assign(new Error('The Keychain did not save the key. Untick "Remember" to use it until you quit.'), { status: 500 });
  },
  async clear() {
    await run('/usr/bin/security', ['delete-generic-password', '-a', 'ai', '-s', service]);
    if (await this.load()) throw Object.assign(new Error('The Keychain did not remove the saved key. Delete "' + service + '" in Keychain Access.'), { status: 500 });
  },
});

export const realSystem = {
  /** Paths of running executables. */
  async processes() {
    const { stdout } = await run('/bin/ps', ['-axo', 'comm=']);
    if (!stdout) throw new Error('Could not list running apps.');
    return stdout.split('\n').filter((l) => l.startsWith('/'));
  },
  /** Every file or folder the user's processes hold open. lsof exits non-zero for harmless reasons, so judge by output. */
  async openFiles() {
    const { stdout } = await run('/usr/sbin/lsof', ['-n', '-P', '-w', '-Fn', '-u', String(process.getuid())]);
    const files = stdout.split('\n').filter((l) => l.startsWith('n/')).map((l) => l.slice(1));
    if (!files.length) throw new Error('Could not check which files are in use.');
    return files;
  },
  /** Bundle ids of apps Spotlight knows about anywhere, so apps outside /Applications are not called "gone". */
  async spotlightIds() {
    const { stdout } = await run('/usr/bin/mdfind', ['-attr', 'kMDItemCFBundleIdentifier', "kMDItemContentType == 'com.apple.application-bundle'"]);
    return stdout.split('\n').map((l) => l.match(/kMDItemCFBundleIdentifier = (\S+)\s*$/)?.[1]).filter((s) => s && s !== '(null)');
  },
  async plist(file) {
    return (await run('/usr/bin/plutil', ['-convert', 'xml1', '-o', '-', '--', file])).stdout;
  },
  async appGroups(app) {
    const { stdout } = await run('/usr/bin/codesign', ['-d', '--entitlements', '-', '--xml', app]);
    const block = stdout.match(/application-groups<\/key>\s*<array>([\s\S]*?)<\/array>/)?.[1] ?? '';
    return [...block.matchAll(/<string>([^<]+)<\/string>/g)].map((m) => m[1]);
  },
  /** Command names on this Mac, to recognise folders that belong to command line tools. */
  commands(home) {
    const dirs = [...(process.env.PATH ?? '').split(':'), '/opt/homebrew/bin', '/usr/local/bin', path.join(home, '.local/bin'), path.join(home, 'flutter/bin')];
    const out = new Set();
    for (const d of new Set(dirs)) { try { for (const n of fs.readdirSync(d)) out.add(n.toLowerCase()); } catch { /* not there */ } }
    return out;
  },
  async trash(p) {
    const r = await run('/usr/bin/trash', ['-s', p]);
    return { ok: r.code === 0, message: (r.stderr || r.stdout).trim() };
  },
  /** The app's icon as a small PNG, or null. */
  async icon(app) {
    const xml = await this.plist(path.join(app, 'Contents/Info.plist'));
    const name = path.basename(xml.match(/<key>CFBundleIconFile<\/key>\s*<string>([^<]+)<\/string>/)?.[1] ?? 'AppIcon');
    const file = path.join(app, 'Contents/Resources', name.endsWith('.icns') ? name : `${name}.icns`);
    if (!fs.existsSync(file)) return null;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mac-cleaner-icon-'));
    try {
      const png = path.join(dir, 'icon.png');
      await run('/usr/bin/sips', ['-s', 'format', 'png', '-Z', '96', file, '--out', png]);
      return fs.existsSync(png) ? fs.readFileSync(png) : null;
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  },
  reveal: (p) => run('/usr/bin/open', ['-R', p]),
};
