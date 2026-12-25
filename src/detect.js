// Finds AI that is already set up on this Mac, so the user does not have to enter a key again.
// It asks tools whether they are signed in. It never opens their credential files.
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fail, listModels, PROVIDERS } from './providers.js';

const isFile = (p) => { try { fs.accessSync(p, fs.constants.X_OK); return fs.statSync(p).isFile(); } catch { return false; } };
export function findClaude(env = process.env) {
  const dirs = [path.join(os.homedir(), '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', ...(env.PATH ?? '').split(':').filter(path.isAbsolute)];
  return dirs.map((d) => path.join(d, 'claude')).find(isFile) ?? null;
}
// Only what sign-in needs. API keys and address overrides in the terminal are left out on purpose.
const cleanEnv = () => ({
  HOME: os.homedir(), USER: os.userInfo().username, LANG: 'en_US.UTF-8', PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin`,
  ...(process.env.CLAUDE_CONFIG_DIR ? { CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR } : {}),
});

export const claudeSignedIn = (bin) => new Promise((resolve) => {
  execFile(bin, ['auth', 'status'], { env: cleanEnv(), timeout: 10_000 }, (_e, out) => { try { resolve(JSON.parse(out).loggedIn === true); } catch { resolve(false); } });
});

/** Every setup found, best first. `ready` ones can be used without any question about models. */
export async function detectAi({ env = process.env, claude = findClaude(env), servers = [['Ollama', 'http://127.0.0.1:11434/v1'], ['LM Studio', 'http://127.0.0.1:1234/v1']] } = {}) {
  const [code, ...local] = await Promise.all([
    claude ? claudeSignedIn(claude) : false,
    ...servers.map(async ([name, baseUrl]) => {
      try {
        const models = (await listModels({ provider: 'custom', baseUrl, key: '' }, 1500)).filter((m) => !/embed/i.test(m));
        return models.length ? { name: `${name} on this Mac`, cfg: { provider: 'custom', baseUrl, key: '', model: models[0] } } : null;
      } catch { return null; }
    }),
  ]);
  return [code && { name: 'Claude Code, already signed in', cfg: { provider: 'claude-code', baseUrl: null, key: '', model: '' } }, ...local].filter(Boolean);
}

/** One question to Claude Code with every tool, plugin, hook and settings file switched off, in an empty folder. It can only answer. */
export async function askClaudeCode(cfg, system, content, schema, bin = findClaude()) {
  if (!bin) throw fail('Claude Code is no longer on this Mac. Choose another service in AI settings.');
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'mac-cleaner-ai-'));
  const args = ['-p', '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--safe-mode', '--disable-slash-commands', '--no-session-persistence',
    '--effort', 'low', ...(cfg.model ? ['--model', cfg.model] : []), '--system-prompt', system, '--json-schema', JSON.stringify(schema), '--output-format', 'json'];
  try {
    const out = await new Promise((resolve, reject) => {
      const p = spawn(bin, args, { cwd, env: cleanEnv(), stdio: ['pipe', 'pipe', 'ignore'], timeout: 180_000 });
      let text = '';
      p.stdout.on('data', (d) => { text += d; });
      p.on('error', () => reject(fail('Could not start Claude Code.')));
      p.on('close', (_c, signal) => (signal ? reject(fail('Claude Code took too long to answer. Try again.')) : resolve(text)));
      p.stdin.on('error', () => {});
      p.stdin.end(content); // stdin, so file names never show up in the process list
    });
    let r;
    try { r = JSON.parse(out); } catch { throw fail('Claude Code did not answer. Open it once in the terminal to check that it works.'); }
    if (r.is_error || r.subtype !== 'success') throw fail(`Claude Code could not answer. It said: ${String(r.result ?? r.subtype ?? 'nothing').slice(0, 200)}`);
    return r.structured_output ? JSON.stringify(r.structured_output) : String(r.result);
  } finally { fs.rmSync(cwd, { recursive: true, force: true }); }
}

/** API keys the user already has in the terminal, by provider. */
export const envKeys = (env = process.env) => Object.fromEntries(Object.entries(PROVIDERS).map(([id, p]) => [id, (p.env ?? []).map((n) => env[n]).find(Boolean)]).filter(([, k]) => k));
