// A small pretend home folder, used by the tests and by "npm run demo".
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const plist = (o) => `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict>${Object.entries(o).map(([k, v]) => `<key>${k}</key><string>${v}</string>`).join('')}</dict></plist>`;

export function makeFixture({ scale = 1 } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mac-cleaner-demo-')));
  const home = path.join(root, 'home');
  const appDir = path.join(root, 'Applications');
  const bin = path.join(root, 'Bin');
  const put = (rel, kb = 4, content) => {
    const p = path.isAbsolute(rel) ? rel : path.join(home, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content ?? Buffer.alloc(Math.ceil(kb * 1024 * scale), 1));
    return p;
  };
  const app = (name, id, extra = {}) => {
    put(path.join(appDir, `${name}.app/Contents/Info.plist`), 0, plist({ CFBundleIdentifier: id, CFBundleName: name, CFBundleShortVersionString: '2.1', ...extra }));
    put(path.join(appDir, `${name}.app/Contents/MacOS/${name}`), 3000);
  };
  fs.mkdirSync(bin);
  app('Paint Box', 'com.acme.paintbox');
  app('Paint Viewer', 'com.acme.viewer');
  app('Chatter', 'org.chatter.app');
  // Paint Box and what it leaves behind
  put('Library/Application Support/Paint Box/brushes.db', 5000);
  put('Library/Caches/com.acme.paintbox/tiles.bin', 9000);
  put('Library/Preferences/com.acme.paintbox.plist', 4);
  put('Library/Logs/Paint Box/run.log', 1500);
  put('Library/Containers/com.acme.paintbox.helper/data.bin', 200);
  put('Library/Group Containers/ABCDE12345.com.acme.shared/license', 10);
  put('Library/LaunchAgents/com.acme.paintbox.updater.plist', 0, plist({ Label: 'x', Program: path.join(appDir, 'Paint Box.app/Contents/MacOS/Paint Box') }));
  put('.paintbox/settings.json', 5);
  // Chatter is running
  put('Library/Caches/org.chatter.app/media.bin', 4000);
  // Leftovers of apps that are gone
  put('Library/Application Support/com.oldco.scanner/library.db', 7000);
  put('Library/Caches/com.oldco.scanner/c.bin', 2500);
  put('Library/Preferences/com.oldco.scanner.plist', 4);
  put('Library/Preferences/com.acme.retired.plist', 4);
  put('.android/debug.keystore', 3);
  put('.android/avd/Pixel.avd/disk.img', 8000);
  // Junk and developer files
  put('.npm/_cacache/content', 6000);
  put('.gradle/caches/modules/a.jar', 5000);
  put('Library/Developer/Xcode/DerivedData/Demo-abc/Build/x.o', 4000);
  put('Downloads/PaintBox-2.1.dmg', 3500);
  put('Downloads/tax-return.pdf', 300);
  // Must never be touched
  put('Documents/novel.txt', 20);
  put('.ssh/id_ed25519', 1);
  put('Library/Keychains/login.keychain-db', 10);
  put('Library/Caches/com.apple.Safari/x', 2000);
  put('Library/Caches/worktree-tool/repo/.git/HEAD', 1);
  put('Library/Caches/worktree-tool/repo/main.js', 1500);

  const sys = {
    trashed: [],
    async processes() { return [path.join(appDir, 'Chatter.app/Contents/MacOS/Chatter')]; },
    async openFiles() { return [path.join(appDir, 'Chatter.app/Contents/MacOS/Chatter')]; },
    async spotlightIds() { return []; },
    async plist(f) { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } },
    async appGroups() { return []; },
    commands: () => new Set(['npm', 'gradle']),
    async trash(p) { fs.renameSync(p, path.join(bin, `${sys.trashed.length} ${path.basename(p)}`)); sys.trashed.push(p); return { ok: true, message: '' }; },
    async reveal() {},
  };
  const ctx = { home, appDirs: [appDir, path.join(home, 'Applications')], systemLibrary: [], selfDir: null, sys };
  return { root, home, appDir, bin, ctx, put, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}
