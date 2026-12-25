// Which paths may ever be moved. Pure string rules, no disk access.
//
// This is an allowlist: a path is refused unless it is inside one of the places
// named here. The protected list is checked first and always wins, both for paths
// inside a protected place and for folders that contain one.
import path from 'node:path';

// APFS is normally case-insensitive, so compare that way: ~/documents IS ~/Documents.
export const norm = (p) => p.normalize('NFC').toLowerCase();
export const isInside = (child, parent) => norm(child).startsWith(norm(parent).replace(/\/$/, '') + '/');
export const isSameOrInside = (child, parent) => norm(child) === norm(parent) || isInside(child, parent);

const PROTECTED_SYSTEM = [
  '/System', '/bin', '/sbin', '/usr', '/etc', '/private/etc', '/var/db', '/private/var/db',
  '/dev', '/Library', '/opt', '/cores', '/Network',
];

const PROTECTED_HOME = [
  'Documents', 'Desktop', 'Pictures', 'Movies', 'Music', 'Public', '.Trash',
  'Library/Mobile Documents', 'Library/CloudStorage', // iCloud Drive and other synced drives
  'Library/Keychains', 'Library/Photos', 'Library/Mail', 'Library/Messages', 'Library/Safari',
  'Library/Calendars', 'Library/Contacts', 'Library/Reminders', 'Library/Accounts', 'Library/Cookies',
  'Library/IdentityServices', 'Library/Passes', 'Library/Shortcuts',
  'Library/Application Support/MobileSync', // iPhone backups
  'Library/Application Support/AddressBook', 'Library/Application Support/CloudDocs',
  'Library/Application Support/mkcert',
  '.ssh', '.gnupg', '.gpg', '.aws', '.azure', '.kube', '.config', '.local', '.password-store',
  '.git', '.gitconfig', '.git-credentials', '.netrc', '.npmrc', '.claude', '.claude.json', '.oh-my-zsh',
  '.zshrc', '.zshenv', '.zprofile', '.zsh_history', '.zsh_sessions', '.bash_profile', '.bashrc', '.bash_history', '.profile',
];

// Subtrees of the home folder where items may be moved. `min` / `max` are how many
// levels below the root an item must be, so a root itself can never be moved.
const ALLOWED_HOME = [
  ...['Application Support', 'Caches', 'Logs', 'Preferences', 'Containers', 'Group Containers',
    'Application Scripts', 'Saved Application State', 'HTTPStorages', 'WebKit'].map((d) => ({ root: `Library/${d}`, min: 1 })),
  { root: 'Library/LaunchAgents', min: 1, max: 1, ext: ['.plist'] },
  { root: 'Library/Developer/Xcode/DerivedData', min: 1 },
  { root: 'Library/Developer/Xcode/Archives', min: 1 },
  { root: 'Library/Developer/Xcode/iOS DeviceSupport', min: 1 },
  { root: 'Library/Developer/Xcode/watchOS DeviceSupport', min: 1 },
  { root: 'Library/Developer/Xcode/DocumentationCache', min: 0 },
  { root: 'Library/Developer/CoreSimulator/Caches', min: 0 },
  { root: 'Library/Android', min: 1 },
  { root: 'Library/pnpm/store', min: 0 },
  { root: 'Downloads', min: 1, max: 1, ext: ['.dmg', '.pkg', '.xip', '.iso', '.mpkg'] },
];

// Folders shared by many apps. Their children may be moved, they may not.
const NEVER_WHOLE = ['.cache', 'Library/Preferences/ByHost', 'Library/Logs/DiagnosticReports'];

// macOS's own data. com.apple.dt.* is Xcode, which is an ordinary removable app.
const APPLE = /(^|\.)com\.apple\.(?!dt\.)/i;
const LIBRARY_DATA_ROOT = /^library\/(application support|caches|logs|preferences|containers|group containers|application scripts|saved application state|httpstorages|webkit|launchagents)\//;
export const SYSTEM_NAMES = new Set(`
.ds_store .globalpreferences.plist .globalpreferences_m.plist addressbook amsdatamigratortool animoji appanalytics
askpermission askpermissiond assistant automator baseband byhost callhistorydb callhistorytransactions categories cloudkit
contextstoreagent.plist coresimulator crashreporter databases default.store default.store-shm default.store-wal
diagnostics_agent.plist differentialprivacy discrecording.log diskimages facetime familycircle familycircled
familycircled.plist fileprovider gamekit geoservices homeenergyd icdd icloud installation installer_telemetry
installer_telemetry.plist intelligenceflow knowledge localizationswitcherd.plist locationaccessstored loginwindow.plist
mbuseragent mbuseragent.plist minilauncher minilauncher.plist music networkserviceproxy passkit pbs.plist
photossearch.aapbz photosupgrade.aapbz privacypreservingmeasurement sesstorage sharedfilelistd.plist siritsservice
sirittsservice syncservices tokenbucketratelimiter.plist ubiquity videosubscriptionsd dock
`.trim().split(/\s+/));
const VAULTS = /1password|agilebits|bitwarden|keepass|lastpass|dashlane|enpass|protonpass|(^|[^a-z])(ledger live|exodus|electrum|metamask|bitcoin|ethereum|monero|sparrow)($|[^a-z])/i;

const no = (code, reason) => ({ ok: false, code, reason });

export function checkPath(p, { home, appDirs = [], selfDir }) {
  if (typeof p !== 'string' || !path.isAbsolute(p) || p.includes('\0') || path.resolve(p) !== p) return no('invalid', 'Not a plain absolute path.');
  if (isSameOrInside(home, p)) return no('protected', 'This is your home folder or contains it.');
  if (selfDir && (isSameOrInside(selfDir, p) || isInside(p, selfDir))) return no('protected', 'This contains Mac Cleaner itself.');

  if (!isInside(p, home)) {
    // Apps, optionally one folder down: /Applications/Vendor/Thing.app
    for (const dir of appDirs) {
      if (isInside(p, dir)) return checkApp(p, dir);
    }
    if (PROTECTED_SYSTEM.some((s) => isSameOrInside(p, s) || isInside(s, p))) return no('system', 'System-wide file. macOS needs an administrator for this, so Mac Cleaner leaves it alone.');
    return no('outside', 'Outside the places Mac Cleaner is allowed to clean.');
  }

  for (const d of PROTECTED_HOME) {
    const full = path.join(home, d);
    if (isSameOrInside(p, full) || isInside(full, p)) return no('protected', `Protected: ~/${d} is never moved.`);
  }
  const rel = path.relative(home, p);
  const nrel = norm(rel);
  if (NEVER_WHOLE.some((d) => norm(d) === nrel)) return no('protected', 'This folder is shared by many apps, so it is never moved as a whole.');

  for (const dir of appDirs) if (isInside(p, dir)) return checkApp(p, dir);

  const parts = rel.split('/');
  if (LIBRARY_DATA_ROOT.test(nrel)) {
    if (parts.some((s) => APPLE.test(s))) return no('system', 'Belongs to macOS.');
    if (SYSTEM_NAMES.has(norm(parts[2])) && !/^library\/logs\/diagnosticreports\/./.test(nrel)) return no('system', 'Belongs to macOS.');
  }
  if (parts.some((s) => VAULTS.test(s))) return no('protected', 'Looks like a password manager or wallet.');

  for (const a of ALLOWED_HOME) {
    const root = path.join(home, a.root);
    if (!isSameOrInside(p, root)) continue;
    const depth = norm(p) === norm(root) ? 0 : path.relative(norm(root), norm(p)).split('/').length;
    if (depth < a.min || depth > (a.max ?? Infinity)) return no('outside', 'Outside the places Mac Cleaner is allowed to clean.');
    if (a.ext && !a.ext.includes(path.extname(nrel))) return no('outside', 'Only installer files are cleaned here.');
    return { ok: true };
  }
  if (/^\.[^/]/.test(rel)) return { ok: true, dotfolder: parts.length === 1 }; // ~/.something, minus the protected ones above
  return no('outside', 'Outside the places Mac Cleaner is allowed to clean.');
}

function checkApp(p, dir) {
  const parts = path.relative(norm(dir), norm(p)).split('/');
  if (parts.length > 2 || !parts.at(-1).endsWith('.app') || parts.slice(0, -1).some((s) => s.endsWith('.app'))) return no('outside', 'Only whole apps are moved from the Applications folder.');
  return { ok: true, app: true };
}

const KEY_EXT = /\.(p12|pfx|p8|jks|keystore|keychain|keychain-db|kdbx|mobileprovision|ppk)$/i;
const KEY_NAME = /^id_(rsa|dsa|ecdsa|ed25519)(_sk)?$/i;
/** Does this file name look like a private or signing key? `dir` is its folder. */
export function isKeyFile(name, dir = '') {
  if (KEY_EXT.test(name) || KEY_NAME.test(name)) return true;
  if (!/\.(pem|key|asc)$/i.test(name) || /pub/i.test(name)) return false;
  if (/\/(node_modules|site-packages)\//.test(dir + '/')) return false; // library test data
  return /\.key$/i.test(name) || /key|priv/i.test(name.replace(/\.[^.]+$/, ''));
}
