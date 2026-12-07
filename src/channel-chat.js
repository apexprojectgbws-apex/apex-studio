// Shared by the phone channels (WhatsApp, Telegram): one short conversation memory per person, a flood limit, and the call
// into the same assistant that answers in the web chat. Everything here is in memory only; nothing is written to disk.
import { chat } from './assistant.js';
import { getState } from './store.js';

const HISTORY_MESSAGES = 8;
const HISTORY_TTL_MS = 30 * 60 * 1000;
const RATE_LIMIT = { count: 20, windowMs: 10 * 60 * 1000 };
const histories = new Map();   // key -> { at, messages }
const hits = new Map();        // key -> [timestamps]

export function rateLimited(key) {
  const now = Date.now();
  const list = (hits.get(key) || []).filter((t) => now - t < RATE_LIMIT.windowMs);
  list.push(now);
  hits.set(key, list);
  return list.length > RATE_LIMIT.count;
}

function historyFor(key) {
  const entry = histories.get(key);
  if (!entry || Date.now() - entry.at > HISTORY_TTL_MS) { const fresh = { at: Date.now(), messages: [] }; histories.set(key, fresh); return fresh; }
  return entry;
}

export function clearHistory(key) { histories.delete(key); }

// Returns the assistant's reply (Markdown text). Never throws: a problem becomes a polite sentence.
export async function answerChannelMessage(key, text, logName = 'Channel') {
  const history = historyFor(key);
  history.messages.push({ role: 'user', content: text });
  history.messages = history.messages.slice(-HISTORY_MESSAGES);
  let reply;
  try {
    const result = await chat({ messages: history.messages, settings: getState().settings, voice: false });
    reply = String(result?.text || '').trim() || 'I could not think of a reply. Please ask again.';
  } catch (error) {
    console.error(`[APEX] ${logName} chat failed:`, error.message);
    history.messages.pop();
    reply = 'Sorry, I had trouble answering just now. Please try again in a moment.';
  }
  history.messages.push({ role: 'assistant', content: reply.slice(0, 1500) });
  history.messages = history.messages.slice(-HISTORY_MESSAGES);
  history.at = Date.now();
  return reply;
}

// Cut a long text into pieces that fit a chat message, breaking at paragraph, line or word boundaries.
export function splitText(text, max) {
  const parts = [];
  let rest = String(text ?? '').trim();
  while (rest.length > max) {
    let cut = rest.lastIndexOf('\n\n', max);
    if (cut < max * 0.4) cut = rest.lastIndexOf('\n', max);
    if (cut < max * 0.4) cut = rest.lastIndexOf(' ', max);
    if (cut < max * 0.4) cut = max;
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) parts.push(rest);
  return parts.length ? parts : [''];
}
