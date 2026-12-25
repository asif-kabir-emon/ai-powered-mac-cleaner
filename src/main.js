import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { keychainStore, realSystem } from './system.js';
import { startServer } from './server.js';
import { detectAi } from './detect.js';
import { makeFixture } from './fixture.js';

const args = new Set(process.argv.slice(2));
for (const a of args) if (!['--demo', '--read-only', '--no-open', '--app'].includes(a)) { console.error(`Unknown option ${a}. Use --demo, --read-only or --no-open.`); process.exit(1); }
if (process.platform !== 'darwin') { console.error('Mac Cleaner only works on macOS.'); process.exit(1); }
if (process.getuid() === 0) { console.error('Do not run Mac Cleaner with sudo.'); process.exit(1); }

const home = fs.realpathSync(os.homedir());
let ctx = {
  home, appDirs: ['/Applications', path.join(home, 'Applications')],
  systemLibrary: ['Application Support', 'LaunchAgents', 'LaunchDaemons', 'PrivilegedHelperTools', 'Preferences', 'Caches', 'Logs'].map((d) => `/Library/${d}`),
  selfDir: fs.realpathSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..')), sys: realSystem,
};
let fixture;
if (args.has('--demo')) { fixture = makeFixture(); ctx = { ...fixture.ctx, demo: true }; }
ctx.readOnly = args.has('--read-only');

const { url, ai } = await startServer(ctx, { port: Number(process.env.PORT) || 0, store: ctx.demo ? undefined : keychainStore(), detect: detectAi });
const quit = () => { fixture?.cleanup(); process.exit(0); };
if (args.has('--app')) {
  // Started by the Mac app: hand over the address, and stop when the app goes away.
  console.log(url);
  process.stdin.on('end', quit).on('error', quit).resume();
} else {
  console.log(`\nMac Cleaner is running${ctx.demo ? ' with a pretend home folder' : ''}${ctx.readOnly ? ' in read-only mode' : ''}.\n\n  ${url}\n\nAI explanations: ${ai ? `ready, using ${ai.label}. Nothing is sent until you agree` : 'off (add a key under AI settings in the page)'}\nPress Control-C to stop.\n`);
  if (!args.has('--no-open')) execFile('/usr/bin/open', [url]);
}
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, quit);
