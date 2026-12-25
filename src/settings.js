// Which AI to use. Order: what the user chose in the page, then a key in the terminal, then what is already set up on this Mac.
// Choices are kept in memory and saved only in the macOS Keychain, and only if the user asks.
import { envKeys } from './detect.js';
import { describe, PROVIDERS } from './providers.js';

export class AiSettings {
  constructor(store, { env = process.env, detect = async () => [] } = {}) {
    this.store = store;
    this.keys = envKeys(env);
    this.env = this.keys.anthropic ? { provider: 'anthropic', baseUrl: null, key: this.keys.anthropic, model: PROVIDERS.anthropic.defaultModel, fromTerminal: true } : null;
    this.detect = detect;
    this.found = [];
    this.chosen = null;
    this.remembered = false;
  }
  async load() {
    const [saved] = await Promise.all([this.store.load(), this.look()]);
    if (saved && Object.hasOwn(PROVIDERS, saved.provider)) {
      // A key from the terminal is not copied into the Keychain, so it has to still be there.
      const cfg = saved.fromTerminal ? { ...saved, key: this.keys[saved.provider] ?? '' } : saved;
      if (cfg.key || !saved.fromTerminal) { this.chosen = cfg; this.remembered = true; }
    }
    return this;
  }
  async look() { this.found = await this.detect().catch(() => []); }
  get current() { return this.chosen ?? this.env ?? this.found[0]?.cfg ?? null; }
  async set(cfg, remember) {
    if (remember) await this.store.save(cfg.fromTerminal ? { ...cfg, key: '' } : cfg); else await this.store.clear();
    this.chosen = cfg;
    this.remembered = Boolean(remember);
  }
  async forget() {
    await this.store.clear();
    this.chosen = null;
    this.remembered = false;
  }
  view() {
    const c = this.current;
    return c && { ...describe(c), automatic: c !== this.chosen, fromTerminal: Boolean(c.fromTerminal), remembered: this.remembered };
  }
  /** What was found, for the settings screen. Names only. */
  list() {
    return [
      ...Object.keys(this.keys).map((id) => ({ name: `${PROVIDERS[id].label} key from the terminal`, provider: id, baseUrl: null, model: PROVIDERS[id].defaultModel ?? '' })),
      ...this.found.map(({ name, cfg }) => ({ name, provider: cfg.provider, baseUrl: cfg.baseUrl, model: cfg.model })),
    ];
  }
}

export const memoryStore = () => { let v = null; return { load: async () => v, save: async (x) => { v = x; }, clear: async () => { v = null; } }; };
