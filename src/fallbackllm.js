// Backup AI providers. The free Groq plan has small daily and per-minute allowances. When every Groq model is used up, APEX tries
// these free OpenAI-compatible services (if their keys are in .env) before giving up, so the assistant keeps answering at the
// exhibition. Each one needs only a free key (no billing account):
//   GEMINI_API_KEY      Google AI Studio   https://aistudio.google.com/apikey
//   CEREBRAS_API_KEY    Cerebras           https://cloud.cerebras.ai
//   OPENROUTER_API_KEY  OpenRouter         https://openrouter.ai/keys   (models ending in ":free")
//   FALLBACK_API_KEY + FALLBACK_BASE_URL + FALLBACK_MODEL   any other OpenAI-compatible service
// Model names change often. A *_MODEL setting overrides the default; when a model is not found, APEX asks the service for its
// model list and picks a suitable one by itself.
const PRESETS = [
  { name: 'gemini', keyEnv: 'GEMINI_API_KEY', modelEnv: 'GEMINI_MODEL', base: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-3.1-flash-lite', prefer: [/flash-lite/i, /flash/i] },
  { name: 'cerebras', keyEnv: 'CEREBRAS_API_KEY', modelEnv: 'CEREBRAS_MODEL', base: 'https://api.cerebras.ai/v1', model: 'gpt-oss-120b', prefer: [/gpt-oss/i, /llama/i] },
  { name: 'openrouter', keyEnv: 'OPENROUTER_API_KEY', modelEnv: 'OPENROUTER_MODEL', base: 'https://openrouter.ai/api/v1', model: 'openai/gpt-oss-20b:free', prefer: [/gpt-oss.*:free/i, /:free/i] },
];
const cooldowns = new Map(); // provider name -> time (ms) before which it is not tried again
const chosen = new Map();    // provider name -> model picked from the provider's own list
const firstKey = (value) => String(value || '').split(',').map((item) => item.trim()).find(Boolean) || '';

export function fallbackProviders(env = process.env) {
  const list = PRESETS.filter((preset) => firstKey(env[preset.keyEnv])).map((preset) => ({
    name: preset.name, key: firstKey(env[preset.keyEnv]), base: preset.base, model: String(env[preset.modelEnv] || '').trim() || preset.model, prefer: preset.prefer,
  }));
  const base = String(env.FALLBACK_BASE_URL || '').trim().replace(/\/+$/, '');
  if (firstKey(env.FALLBACK_API_KEY) && base && String(env.FALLBACK_MODEL || '').trim()) {
    list.push({ name: 'custom', key: firstKey(env.FALLBACK_API_KEY), base, model: env.FALLBACK_MODEL.trim(), prefer: [] });
  }
  return list;
}

// Some services reject JSON-schema words they do not know, so tool definitions are sent in their plainest form.
function plainSchema(value) {
  if (Array.isArray(value)) return value.map(plainSchema);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, inner] of Object.entries(value)) { if (key !== 'additionalProperties') out[key] = plainSchema(inner); }
    return out;
  }
  return value;
}
const plainTools = (tools) => (tools || []).map((tool) => ({ ...tool, function: { ...tool.function, parameters: plainSchema(tool.function?.parameters) } }));

async function pickModel(provider, signal) {
  if (chosen.has(provider.name)) return chosen.get(provider.name);
  try {
    const response = await fetch(`${provider.base}/models`, { headers: { Authorization: `Bearer ${provider.key}` }, signal });
    if (!response.ok) return '';
    const data = await response.json().catch(() => ({}));
    const ids = (Array.isArray(data.data) ? data.data : Array.isArray(data.models) ? data.models : []).map((item) => String(item.id || item.name || '').replace(/^models\//, '')).filter(Boolean);
    for (const pattern of provider.prefer) { const hit = ids.find((id) => pattern.test(id) && !/embed|image|vision-only|tts|audio|guard/i.test(id)); if (hit) { chosen.set(provider.name, hit); return hit; } }
  } catch { /* the caller reports the original failure */ }
  return '';
}

// Returns { message, model } from the first backup provider that answers. Throws { limit: true, retryAfterMs } when all are used up
// or none is set up (the caller then keeps its own error).
export async function fallbackComplete({ messages, tools, toolChoice = 'auto', maxTokens = 1500, signal }) {
  const providers = fallbackProviders();
  if (!providers.length) throw Object.assign(new Error('No backup AI provider is set up.'), { none: true });
  const now = Date.now();
  let soonest = Infinity;
  let lastError = null;
  for (const provider of providers) {
    if ((cooldowns.get(provider.name) || 0) > now) { soonest = Math.min(soonest, cooldowns.get(provider.name) - now); continue; }
    let model = chosen.get(provider.name) || provider.model;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      let response;
      try {
        response = await fetch(`${provider.base}/chat/completions`, {
          method: 'POST', signal,
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${provider.key}` },
          body: JSON.stringify({ model, messages, ...(tools?.length ? { tools: plainTools(tools), tool_choice: toolChoice } : {}), max_tokens: maxTokens }),
        });
      } catch (error) { if (error.name === 'AbortError') throw error; lastError = error; break; }
      const text = await response.text();
      let payload; try { payload = JSON.parse(text); } catch { payload = {}; }
      if (response.ok) {
        const message = payload?.choices?.[0]?.message;
        if (message) return { message, model: `${provider.name}:${model}` };
        lastError = new Error(`${provider.name} returned an empty answer.`); break;
      }
      const reason = payload?.error?.message || (Array.isArray(payload) ? payload[0]?.error?.message : '') || `HTTP ${response.status}`;
      lastError = new Error(`${provider.name}: ${String(reason).slice(0, 160)}`);
      if (response.status === 429 || /quota|rate limit|too many/i.test(reason)) {
        const seconds = Number.parseFloat(response.headers.get('retry-after'));
        const wait = Math.min(Math.max(Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 60000, 5000), 30 * 60000);
        cooldowns.set(provider.name, Date.now() + wait); soonest = Math.min(soonest, wait);
        break;
      }
      if (attempt === 0 && (response.status === 404 || response.status === 400 && /model/i.test(reason))) {
        const picked = await pickModel(provider, signal);
        if (picked && picked !== model) { model = picked; continue; }
      }
      if (response.status === 401 || response.status === 403) cooldowns.set(provider.name, Date.now() + 10 * 60000);
      break;
    }
  }
  throw Object.assign(lastError || new Error('The backup AI providers are used up.'), { limit: Number.isFinite(soonest), retryAfterMs: Number.isFinite(soonest) ? soonest : undefined });
}
export const resetFallbackState = () => { cooldowns.clear(); chosen.clear(); };
