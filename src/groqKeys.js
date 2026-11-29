// Several Groq keys can be listed in GROQ_API_KEY (separated by commas). Requests rotate through them,
// and when one key is rate-limited (429) or rejected (401) the next key is tried straight away.
// Note: keys that belong to the SAME Groq organization share one limit; keys from different accounts add capacity.
import { config } from './config.js';

const cooldowns = new Map(); // `${keyIndex}:${scope}` -> time until the key may be used again for that model
let turn = 0;

export const groqKeyCount = () => config.apiKeys.length;

function waitFrom(response) {
  const seconds = Number.parseFloat(response.headers.get('retry-after'));
  const ms = Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 20000;
  return Math.min(Math.max(ms, 2000), 30 * 60000);
}

export async function groqFetch(url, scope, init = {}) {
  const keys = config.apiKeys;
  const count = keys.length;
  if (!count) throw new Error('No Groq API key is configured.');
  const now = Date.now();
  const order = Array.from({ length: count }, (_, i) => (turn + i) % count);
  turn = (turn + 1) % count;
  const free = order.filter((i) => (cooldowns.get(`${i}:${scope}`) || 0) <= now);
  const candidates = free.length ? free : [order.reduce((a, b) => ((cooldowns.get(`${a}:${scope}`) || 0) <= (cooldowns.get(`${b}:${scope}`) || 0) ? a : b))];
  let response;
  for (let n = 0; n < candidates.length; n += 1) {
    const index = candidates[n];
    response = await fetch(url, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${keys[index]}` } });
    if (response.status !== 429 && response.status !== 401) return response;
    cooldowns.set(`${index}:${scope}`, Date.now() + (response.status === 401 ? 10 * 60000 : waitFrom(response)));
    if (n < candidates.length - 1) {
      try { await response.body?.cancel(); } catch { /* ignore */ }
      if (count > 1) console.warn(`  [APEX] Groq key ${index + 1} of ${count} is limited for ${scope}; trying the next key.`);
    }
  }
  return response;
}
