// Talks to whichever AI service the user chose. Claude goes through Anthropic's SDK; everything else
// uses the "chat completions" format that OpenAI introduced and most other services also accept.
export const PROVIDERS = {
  'claude-code': { label: 'Claude Code on this Mac', host: 'Anthropic, through Claude Code', cli: true },
  anthropic: { label: 'Claude (Anthropic)', host: 'api.anthropic.com', defaultModel: 'claude-opus-5-6', env: ['ANTHROPIC_API_KEY'], keyUrl: 'https://platform.claude.com/settings/keys' },
  openai: { label: 'ChatGPT (OpenAI)', baseUrl: 'https://api.openai.com/v1', env: ['OPENAI_API_KEY'], keyUrl: 'https://platform.openai.com/api-keys' },
  gemini: { label: 'Gemini (Google)', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', env: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'], keyUrl: 'https://aistudio.google.com/apikey' },
  openrouter: { label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', env: ['OPENROUTER_API_KEY'], keyUrl: 'https://openrouter.ai/keys' },
  custom: { label: 'Other service', custom: true },
};

export const fail = (message, status = 502) => Object.assign(new Error(message), { status });
const TIMEOUT = 180_000;

/** Check what the page sent and turn it into a complete setting. `old` supplies the key when it was left blank. */
export function readSettings(b, old, { needModel = true, keys = {} } = {}) {
  if (!Object.hasOwn(PROVIDERS, b.provider)) throw fail('Choose an AI service.', 400);
  const p = PROVIDERS[b.provider];
  if (p.cli) {
    const model = typeof b.model === 'string' ? b.model.trim() : '';
    if (model && !/^[a-z0-9][\w.[\]-]{0,100}$/i.test(model)) throw fail('That is not a model name.', 400);
    return { provider: b.provider, baseUrl: null, key: '', model };
  }
  const baseUrl = p.custom ? checkUrl(b.baseUrl) : p.baseUrl ?? null;
  const same = old && old.provider === b.provider && old.baseUrl === baseUrl;
  // A saved key is only ever reused for the service it was entered for.
  const typed = (typeof b.key === 'string' && b.key.trim()) || (same && !old.fromTerminal ? old.key : '');
  const fromTerminal = !typed && Boolean(keys[b.provider]);
  const key = typed || keys[b.provider] || '';
  if (key && !/^[\x21-\x7e]{1,1000}$/.test(key)) throw fail('That key contains spaces or characters a key cannot have. Copy it again.', 400);
  if (!key && !p.custom) throw fail('Paste your API key.', 400);
  const model = typeof b.model === 'string' ? b.model.trim() : '';
  if (needModel && !/^[\w.:/@+-]{1,200}$/.test(model)) throw fail('Choose a model.', 400);
  return { provider: b.provider, baseUrl, key, model, ...(fromTerminal ? { fromTerminal } : {}) };
}

function checkUrl(s) {
  let u;
  try { u = new URL(String(s).trim()); } catch { throw fail('Enter the full address of the service, such as https://api.example.com/v1.', 400); }
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) throw fail('The address must start with https://. Only a service on this Mac may use http://.', 400);
  if (u.username || u.password || u.search || u.hash) throw fail('Enter only the address, without a key or extra parts in it.', 400);
  return (u.origin + u.pathname).replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
}

/** What the page may know. Never the key. */
export function describe(cfg) {
  if (!cfg) return null;
  const p = PROVIDERS[cfg.provider];
  return { provider: cfg.provider, label: p.custom ? new URL(cfg.baseUrl).host : p.label, host: p.host ?? new URL(cfg.baseUrl).host, baseUrl: p.custom ? cfg.baseUrl : null, model: cfg.model, hasKey: Boolean(cfg.key), cli: Boolean(p.cli) };
}

export const listModels = (cfg, timeout) => (cfg.provider === 'claude-code' ? [] : cfg.provider === 'anthropic' ? claudeModels(cfg) : openModels(cfg, timeout));
export const ask = async (cfg, system, content, schema) => (cfg.provider === 'claude-code' ? (await import('./detect.js')).askClaudeCode(cfg, system, content, schema) : cfg.provider === 'anthropic' ? askClaude(cfg, system, content, schema) : askOpen(cfg, system, content, schema));

// ---------- Anthropic ----------
async function withClaude(cfg, fn) {
  let Anthropic;
  try { ({ default: Anthropic } = await import('@anthropic-ai/sdk')); } catch { throw fail('Claude support is not installed yet. Run "npm install" in the mac-cleaner folder, then start again.', 503); }
  try {
    // Fixed address: ANTHROPIC_BASE_URL in the terminal must not send the key somewhere the page does not show.
    return await fn(new Anthropic({ apiKey: cfg.key, authToken: null, baseURL: cfg.testUrl ?? `https://${PROVIDERS.anthropic.host}` }));
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) throw fail('Claude did not accept this API key.');
    if (e instanceof Anthropic.PermissionDeniedError) throw fail('This API key is not allowed to use the model.');
    if (e instanceof Anthropic.NotFoundError) throw fail(`Claude has no model called "${cfg.model}" for this key.`);
    if (e instanceof Anthropic.RateLimitError) throw fail('Too many requests to Claude right now. Wait a minute and try again.');
    if (e instanceof Anthropic.BadRequestError) throw fail(`Claude could not process the request: ${tidy(e.message, cfg)}`);
    if (e instanceof Anthropic.APIConnectionError) throw fail('Could not reach Claude. Check your internet connection.');
    if (e instanceof Anthropic.APIError) throw fail(`Claude returned an error (${e.status ?? 'no status'}). Try again later.`);
    throw e;
  }
}
const claudeModels = (cfg) => withClaude(cfg, async (client) => {
  const ids = [];
  for await (const m of client.models.list()) ids.push(m.id);
  return ids;
});
const askClaude = (cfg, system, content, schema) => withClaude(cfg, async (client) => {
  // Effort and refusal fallbacks are not available on every Claude model, so only the default model gets them.
  const tuned = cfg.model === PROVIDERS.anthropic.defaultModel;
  const msg = await client.beta.messages.stream({
    model: cfg.model, max_tokens: 32000, system,
    ...(tuned ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } : {}),
    output_config: { ...(tuned ? { effort: 'low' } : {}), format: { type: 'json_schema', schema } },
    messages: [{ role: 'user', content }],
  }).finalMessage();
  if (msg.stop_reason !== 'end_turn') throw fail(msg.stop_reason === 'refusal' ? 'Claude declined to explain these items.' : `Claude did not finish its answer (${msg.stop_reason}). Try again.`);
  return msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
});

// ---------- OpenAI and compatible services ----------
const tidy = (s, cfg) => (cfg.key ? String(s).replaceAll(cfg.key, '<key>') : String(s)).slice(0, 200);

async function call(cfg, path, body, timeout = TIMEOUT) {
  const name = PROVIDERS[cfg.provider].custom ? new URL(cfg.baseUrl).host : PROVIDERS[cfg.provider].label;
  let res; let text;
  try {
    res = await fetch(cfg.baseUrl + path, {
      method: body ? 'POST' : 'GET', redirect: 'error', // never carry the key to another address
      headers: { ...(cfg.key ? { Authorization: `Bearer ${cfg.key}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body && JSON.stringify(body), signal: AbortSignal.timeout(timeout),
    });
    text = await res.text();
  } catch (e) {
    throw fail(e.name === 'TimeoutError' ? `${name} took too long to answer. Try again.` : `Could not reach ${name}. Check the address and your internet connection.`);
  }
  let data;
  try { data = JSON.parse(text); } catch { data = null; }
  if (res.ok && data) return data;
  const detail = tidy((Array.isArray(data) ? data[0] : data)?.error?.message ?? '', cfg);
  if (res.status === 401) throw fail(`${name} did not accept this API key.`);
  if (res.status === 403) throw fail(`${name} refused this key.${detail ? ` It said: ${detail}` : ''}`);
  if (res.status === 402) throw fail(`${name} says the account has no credit left.`);
  if (res.status === 429) throw fail(`${name} is limiting requests, or the account has no credit left.${detail ? ` It said: ${detail}` : ' Wait a minute and try again.'}`);
  throw fail(`${name} returned an error (${res.status}).${detail ? ` It said: ${detail}` : ''}`);
}

async function openModels(cfg, timeout) {
  const data = await call(cfg, '/models', undefined, timeout);
  let ids = (Array.isArray(data.data) ? data.data : []).map((m) => String(m?.id ?? '').replace(/^models\//, '')).filter(Boolean);
  if (cfg.provider === 'openai') ids = ids.filter((id) => /^(gpt-|o\d|chatgpt-)/.test(id) && !/audio|realtime|image|tts|transcribe|search|codex|instruct/.test(id));
  if (cfg.provider === 'gemini') ids = ids.filter((id) => /^gemini-/.test(id) && !/embedding|image|tts|live|audio/.test(id));
  return ids.sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
}

async function askOpen(cfg, system, content, schema) {
  // Only OpenAI is certain to support strict schemas. The others are told the format in words; the reply is checked either way.
  const strict = cfg.provider === 'openai';
  const data = await call(cfg, '/chat/completions', {
    model: cfg.model,
    messages: [{ role: 'system', content: strict ? system : `${system}\n\nAnswer with JSON only, no other text, matching this JSON Schema:\n${JSON.stringify(schema)}` }, { role: 'user', content }],
    ...(strict ? { response_format: { type: 'json_schema', json_schema: { name: 'explanations', strict: true, schema } } } : {}),
  });
  const choice = data.choices?.[0];
  if (choice?.message?.refusal || choice?.finish_reason === 'content_filter') throw fail('The AI service declined to explain these items.');
  if (choice?.finish_reason === 'length') throw fail('The AI service did not finish its answer. Try again, or choose another model.');
  const text = choice?.message?.content;
  if (typeof text !== 'string') throw fail('The AI service sent an empty answer. Try another model.');
  return text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1); // some models wrap JSON in a code block
}
