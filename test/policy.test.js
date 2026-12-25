import test from 'node:test';
import assert from 'node:assert/strict';
import { checkPath, isKeyFile } from '../src/policy.js';

const home = '/Users/kim';
const ctx = { home, appDirs: ['/Applications', '/Users/kim/Applications'], selfDir: '/Users/kim/Library/Application Support/Tools/mac-cleaner' };
const ok = (p) => checkPath(p.replace('~', home), ctx).ok;

test('ordinary junk and leftovers may be moved', () => {
  for (const p of ['~/Library/Caches/com.acme.app', '~/Library/Application Support/Acme', '~/Library/Preferences/com.acme.app.plist', '~/Library/Logs/Acme',
    '~/Library/Developer/Xcode/DerivedData/App-x', '~/Library/Caches/com.apple.dt.Xcode', '~/.gradle/caches', '~/.android', '~/Downloads/a.dmg',
    '~/Library/LaunchAgents/com.acme.plist', '/Applications/Acme.app', '/Applications/Acme Tools/Acme.app', '~/Applications/Acme.app', '~/Library/Android/sdk']) assert.equal(ok(p), true, p);
});

test('personal, system and credential locations are refused', () => {
  for (const p of ['/', '/System', '/System/Library/x', '/usr/bin/trash', '/Library/Caches/x', '/opt/homebrew', '/private/etc/hosts', '/Users', '/Users/kim', '/Users/other/Library/Caches/x', '/Volumes/Disk/x',
    '~/Documents', '~/Documents/a', '~/Desktop/a.dmg', '~/Pictures/Photos Library.photoslibrary', '~/Library/Mobile Documents/x', '~/Library/CloudStorage/Drive/x',
    '~/Library/Keychains/login.keychain-db', '~/.ssh', '~/.ssh/id_rsa', '~/.gnupg/x', '~/.aws', '~/.config/gh', '~/.Trash/x', '~/.zshrc',
    '~/Library', '~/Library/Caches', '~/Library/Application Support', '~/Library/Developer', '~/Library/Developer/Xcode', '~/Library/Developer/CoreSimulator/Devices/x', '~/.cache',
    '~/Work/project', '~/flutter', '~/Downloads', '~/Downloads/tax.pdf', '~/Downloads/folder/a.dmg', '~/Library/Application Support/MobileSync', '~/Library/Application Support/1Password',
    '~/Library/Containers/com.bitwarden.desktop', '~/Library/Caches/com.apple.Safari', '~/Library/Containers/com.apple.mail', '~/Library/Group Containers/243LU875E5.groups.com.apple.podcasts',
    '~/Library/Application Support/Knowledge', '/Applications', '/Applications/Acme.app/Contents', '/Applications/Acme.app/Contents/Inner.app', '/Applications/Acme Tools', '/Applications/readme.txt']) assert.equal(ok(p), false, p);
});

test('upper/lower case and accent spelling cannot get around the rules', () => {
  for (const p of ['~/documents/a', '~/.SSH', '~/LIBRARY/keychains/x', '~/library/caches', '/SYSTEM/x', '~/Library/Caches/COM.APPLE.Safari', '~/downloads/x.PDF']) assert.equal(ok(p), false, p);
  const accented = { ...ctx, home: '/Users/jos\u00e9' };
  assert.equal(checkPath('/Users/jose\u0301/Documents/a', accented).ok, false);
});

test('tricks with dots, relative paths and look-alike prefixes are refused', () => {
  for (const p of ['~/Library/Caches/../Keychains', '~/Library/Caches/x/', '~/Library/Caches//x', 'Library/Caches/x', '~/Library/Caches/x\0', '~/Library/CachesEvil/x', '/Users/kimberly/Library/Caches/x', '']) assert.equal(ok(p), false, JSON.stringify(p));
  assert.equal(checkPath(null, ctx).ok, false);
});

test('Mac Cleaner cannot move itself or a folder that contains it', () => {
  assert.equal(ok('~/Library/Application Support/Tools'), false);
  assert.equal(ok('~/Library/Application Support/Tools/mac-cleaner/node_modules'), false);
});

test('key files are recognised, bundled certificates are not', () => {
  for (const n of ['debug.keystore', 'release.jks', 'dist.p12', 'AuthKey_X.p8', 'id_rsa', 'id_ed25519', 'server.key', 'localhost+2-key.pem', 'private.pem', 'a.mobileprovision', 'login.keychain-db', 'x.kdbx']) assert.equal(isKeyFile(n), true, n);
  for (const n of ['cacert.pem', 'roots.pem', 'id_rsa.pub', 'public-key.pem', 'keyboard.json', 'a.txt']) assert.equal(isKeyFile(n), false, n);
  assert.equal(isKeyFile('test.key', '/x/node_modules/foo'), false);
});
