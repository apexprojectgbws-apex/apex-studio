// Telegram for APEX Studio: chat with the assistant from your phone, for free, with no business account.
//
// How it works
//   - You create a bot with @BotFather (30 seconds) and put its token in TELEGRAM_BOT_TOKEN.
//   - APEX tells Telegram where to send your messages (a webhook on this server, set up by itself at start-up
//     or with the "Connect" button).
//   - You can type or send a VOICE NOTE: APEX turns it into text (Groq Whisper), answers, and shows what it heard.
//   - Only the Telegram IDs in TELEGRAM_ALLOWED are answered. A stranger who finds the bot is told only their own ID
//     (so you can copy yours), never given the assistant.
//   - Reminders that become due are pushed to your Telegram, so APEX can tap you on the shoulder.
//   - Emails use the same safe "draft, then yes" flow as the web chat.
import crypto from 'node:crypto';
import { config } from './config.js';
import { logActivity } from './store.js';
import { transcribeAudio } from './transcribe.js';
import { answerChannelMessage, clearHistory, rateLimited, splitText } from './channel-chat.js';

const env = (name) => String(process.env[name] || '').trim();
const BASE = () => (env('APEX_TELEGRAM_API_BASE') || 'https://api.telegram.org').replace(/\/+$/, '');
const token = () => env('TELEGRAM_BOT_TOKEN');
// TELEGRAM_ALLOWED is a list of numeric IDs separated by commas, semicolons, spaces or new lines. A name may be put in front
// of an ID ("Amit=987654321"); the name is only used so the assistant knows who is who.
const allowedEntries = () => env('TELEGRAM_ALLOWED').split(/[\s,;]+/).map((part) => {
  const at = part.search(/[=:]/);
  const name = at > 0 ? part.slice(0, at).replace(/[_]+/g, ' ').trim() : '';
  return { id: (at > 0 ? part.slice(at + 1) : part).replace(/\D+/g, ''), name };
}).filter((entry) => entry.id);
export const allowedIds = () => [...new Set(allowedEntries().map((entry) => entry.id))];
export const allowedNames = () => Object.fromEntries(allowedEntries().filter((entry) => entry.name).map((entry) => [entry.id, entry.name.slice(0, 60)]));

// Who the allowed IDs are. Telegram tells the bot a person's name when they message it, and the bot can look up anyone who has
// pressed Start (getChat). This is how "message Amit on Telegram" works without typing every name into the server settings.
const people = new Map();             // Telegram ID -> { name, username, at }
let peopleCheckedAt = 0;
const displayName = (chat) => [chat?.first_name, chat?.last_name].filter(Boolean).join(' ').trim() || (chat?.username ? `@${chat.username}` : '');
export function learnPerson(id, chat) {
  const name = displayName(chat);
  if (!id || !name) return;
  people.set(String(id), { name: name.slice(0, 60), username: String(chat?.username || '').slice(0, 40), at: Date.now() });
}
export const knownPeople = () => Object.fromEntries(people);
export async function refreshPeople({ force = false } = {}) {
  if (!isConfigured()) return;
  if (!force && Date.now() - peopleCheckedAt < 10 * 60 * 1000 && allowedIds().every((id) => people.has(id))) return;
  peopleCheckedAt = Date.now();
  await Promise.all(allowedIds().filter((id) => force || !people.has(id)).map(async (id) => {
    try { learnPerson(id, await api('getChat', { chat_id: Number(id) })); } catch { /* has not pressed Start yet, or the ID is wrong */ }
  }));
}

export const MAX_TG_TEXT = 4000;      // Telegram's limit is 4096 characters
const MAX_VOICE_SECONDS = 180;
const MAX_VOICE_BYTES = 10 * 1024 * 1024;
const MAX_BODY_BYTES = 256 * 1024;
const STRANGER_GAP_MS = 60 * 60 * 1000;

const runtime = { botUsername: '', webhookUrl: '', lastInboundAt: null, lastReplyAt: null, lastError: '', received: 0, replied: 0, ignored: 0, voiceNotes: 0, reminderPushes: 0 };
const seen = new Set();               // update ids already handled
const queues = new Map();             // user id -> promise (answers stay in order)
const strangers = new Map();          // user id -> time of the last "not allowed" reply

const httpError = (status, message) => Object.assign(new Error(message), { status });
export const isConfigured = () => Boolean(token());

// A stable secret that Telegram sends back with every call, so only Telegram can use the webhook.
export function webhookSecret() {
  const own = env('TELEGRAM_WEBHOOK_SECRET');
  if (/^[A-Za-z0-9_-]{16,256}$/.test(own)) return own;
  return crypto.createHmac('sha256', token() || 'none').update('apex-telegram-webhook').digest('hex').slice(0, 48);
}

export function telegramStatus() {
  const ids = allowedIds();
  return {
    configured: isConfigured(),
    botUsername: runtime.botUsername || null,
    webhookUrl: runtime.webhookUrl || null,
    allowedCount: ids.length,
    allowedHint: ids.map((id) => `${id.slice(0, 2)}••••${id.slice(-2)}`),
    people: ids.map((id) => ({ hint: `${id.slice(0, 2)}••••${id.slice(-2)}`, name: allowedNames()[id] || people.get(id)?.name || '', ready: people.has(id) })),
    webhookPath: '/api/telegram/webhook',
    lastInboundAt: runtime.lastInboundAt,
    lastReplyAt: runtime.lastReplyAt,
    lastError: runtime.lastError,
    received: runtime.received,
    replied: runtime.replied,
    ignored: runtime.ignored,
    voiceNotes: runtime.voiceNotes,
    reminderPushes: runtime.reminderPushes,
  };
}

// ---- Talking to Telegram -------------------------------------------------------------------------------------------
export function explainTelegramError(status, data) {
  const code = Number(data?.error_code || status);
  const text = String(data?.description || '').slice(0, 200);
  if (code === 401) return 'Telegram rejected the bot token. Copy it again from @BotFather into TELEGRAM_BOT_TOKEN.';
  if (code === 403) return 'The bot cannot message you yet. Open your bot in Telegram and press Start first.';
  if (code === 409) return 'Telegram says another program is already collecting this bot’s messages. Stop it, then press Connect again.';
  if (code === 429) return 'Telegram says too many messages were sent. Wait a minute and try again.';
  return text ? `Telegram error: ${text}` : `Telegram returned status ${status}.`;
}

async function api(method, body = {}) {
  if (!token()) throw httpError(409, 'Telegram is not set up yet. Add TELEGRAM_BOT_TOKEN in the server settings.');
  const response = await fetch(`${BASE()}/bot${token()}/${method}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000),
  });
  let data = null;
  try { data = await response.json(); } catch { /* not JSON */ }
  if (!response.ok || !data?.ok) {
    const message = explainTelegramError(response.status, data);
    runtime.lastError = message;
    throw httpError(502, message); // never 401: the app would think the APEX sign-in expired
  }
  return data.result;
}

// Telegram shows plain text most safely. Turn the assistant's Markdown into tidy plain text.
export function toPlainText(markdown) {
  return String(markdown ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/```[a-z]*\n?([\s\S]*?)```/gi, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/^#{1,6}\s+(.+)$/gm, '$1')
    .replace(/\*\*(.+?)\*\*/gs, '$1')
    .replace(/__(.+?)__/gs, '$1')
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, '$1 ($2)')
    .replace(/^\s*[-*]\s+/gm, '• ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function sendTelegramText(chatId, text) {
  const id = String(chatId ?? '').replace(/[^\d-]/g, '');
  if (!id) throw httpError(400, 'That Telegram chat is not valid.');
  for (const part of splitText(toPlainText(text), MAX_TG_TEXT)) {
    if (!part) continue;
    await api('sendMessage', { chat_id: Number(id), text: part, disable_web_page_preview: true });
  }
  runtime.lastReplyAt = new Date().toISOString();
  runtime.replied += 1;
  runtime.lastError = '';
}

const typing = (chatId) => api('sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => {});

export async function checkTelegram() {
  const me = await api('getMe');
  const info = await api('getWebhookInfo');
  runtime.botUsername = me.username || '';
  runtime.webhookUrl = info.url || '';
  runtime.lastError = info.last_error_message ? `Telegram could not reach the webhook: ${String(info.last_error_message).slice(0, 160)}` : '';
  return { bot: me.username || null, name: me.first_name || null, webhookUrl: info.url || '', pending: info.pending_update_count || 0, lastWebhookError: info.last_error_message || '' };
}

export async function registerTelegramWebhook(baseUrl) {
  const root = String(baseUrl || '').replace(/\/+$/, '');
  if (!/^https:\/\//i.test(root)) throw httpError(400, 'Telegram needs a public https address. Set APEX_PUBLIC_URL (Render does this for you).');
  const url = `${root}/api/telegram/webhook`;
  await api('setWebhook', { url, secret_token: webhookSecret(), allowed_updates: ['message'], max_connections: 4 });
  runtime.webhookUrl = url;
  runtime.lastError = '';
  const me = await api('getMe').catch(() => null);
  if (me?.username) runtime.botUsername = me.username;
  return url;
}

// Called once when the server starts: if the bot token and a public address exist, connect by itself.
export function startTelegram() {
  if (!isConfigured()) return { configured: false };
  const root = config.gmail.publicUrl;
  if (root && /^https:\/\//i.test(root) && process.env.APEX_TELEGRAM_AUTOCONNECT !== 'false') {
    registerTelegramWebhook(root).then((url) => console.log(`  Telegram: connected (${url})`)).catch((error) => console.log(`  Telegram: could not connect yet (${error.message})`));
  }
  return { configured: true, autoconnect: Boolean(root) };
}

// Reminders: send "due" reminders to every allowed Telegram user.
export async function pushReminders(titles) {
  if (!isConfigured() || !allowedIds().length || !titles?.length) return 0;
  let sent = 0;
  for (const title of titles.slice(0, 5)) {
    for (const id of allowedIds()) {
      try { await sendTelegramText(id, `⏰ Reminder: ${String(title).slice(0, 300)}`); sent += 1; runtime.reminderPushes += 1; }
      catch { /* the person may not have pressed Start yet; the app still shows the reminder */ }
    }
  }
  return sent;
}

// ---- Handling an update ---------------------------------------------------------------------------------------------
const HELP = 'I’m APEX. Type or send a voice note and I’ll answer. I can do tasks, reminders, notes, weather, news, calculations and send emails (only after you say yes).\n\nCommands: /help, /clear (forget this chat), /id';

function commandOf(text) {
  const match = /^\/([a-z_]{1,32})(?:@\w+)?(?:\s|$)/i.exec(String(text || ''));
  return match ? match[1].toLowerCase() : '';
}

async function fetchVoice(fileId) {
  const file = await api('getFile', { file_id: fileId });
  if (!file?.file_path) throw httpError(502, 'Telegram did not give the voice note.');
  if (file.file_size && file.file_size > MAX_VOICE_BYTES) throw httpError(413, 'That voice note is too large.');
  const response = await fetch(`${BASE()}/file/bot${token()}/${file.file_path}`, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw httpError(502, 'Could not download the voice note.');
  const audio = Buffer.from(await response.arrayBuffer());
  if (audio.length > MAX_VOICE_BYTES) throw httpError(413, 'That voice note is too large.');
  return audio;
}

async function handleMessage(message) {
  const chat = message?.chat;
  if (!chat || chat.type !== 'private') return;                 // groups and channels are never answered
  const userId = String(message.from?.id ?? '');
  if (!userId || message.from?.is_bot) return;
  runtime.received += 1;
  runtime.lastInboundAt = new Date().toISOString();
  if (allowedIds().includes(userId)) {
    learnPerson(userId, message.from);
    const who = String(message.from.first_name || message.from.username || '').trim().slice(0, 20);
    import('./device.js').then((m) => m.notifyDevices('telegram', `${who ? who + ': ' : ''}${message.voice || message.audio ? 'voice note' : 'new message'}`)).catch(() => {});   // device screen
  }

  if (!allowedIds().includes(userId)) {
    runtime.ignored += 1;
    const last = strangers.get(userId) || 0;
    if (Date.now() - last > STRANGER_GAP_MS) {
      strangers.set(userId, Date.now());
      if (strangers.size > 200) strangers.delete(strangers.keys().next().value);
      await sendTelegramText(chat.id, `This is a private assistant. Your Telegram ID is ${userId}. If you are the owner, add it to TELEGRAM_ALLOWED in the server settings.`).catch(() => {});
    }
    logActivity('telegram', 'A Telegram message from someone who is not on the allowed list was ignored.');
    return;
  }

  try {
    const command = commandOf(message.text);
    if (command === 'start' || command === 'help') { await sendTelegramText(chat.id, command === 'start' ? `Hi ${String(message.from.first_name || '').slice(0, 40) || 'there'}! ${HELP}` : HELP); return; }
    if (command === 'id') { await sendTelegramText(chat.id, `Your Telegram ID is ${userId}.`); return; }
    if (command === 'clear') { clearHistory(`tg:${userId}`); await sendTelegramText(chat.id, 'Done. I forgot this conversation.'); return; }

    if (rateLimited(`tg:${userId}`)) { await sendTelegramText(chat.id, 'You are sending messages very fast. Please wait a few minutes and try again.'); return; }

    let text = '';
    const voice = message.voice || message.audio;
    if (voice?.file_id) {
      if ((voice.duration || 0) > MAX_VOICE_SECONDS) { await sendTelegramText(chat.id, 'That voice note is too long. Please keep it under 3 minutes.'); return; }
      void typing(chat.id);
      let heard;
      try {
        const audio = await fetchVoice(voice.file_id);
        heard = (await transcribeAudio({ audio, contentType: 'audio/ogg' })).text;
      } catch (error) {
        await sendTelegramText(chat.id, `I could not understand that voice note. ${error.message || ''}`.trim());
        return;
      }
      heard = String(heard || '').trim();
      if (!heard) { await sendTelegramText(chat.id, 'I could not hear anything in that voice note. Please try again.'); return; }
      runtime.voiceNotes += 1;
      await sendTelegramText(chat.id, `🎤 I heard: “${heard.slice(0, 500)}”`);
      text = heard;
    } else if (typeof message.text === 'string' && message.text.trim()) {
      text = message.text.trim().slice(0, 2000);
    } else {
      await sendTelegramText(chat.id, 'I can read text and voice notes only for now.');
      return;
    }

    void typing(chat.id);
    const reply = await answerChannelMessage(`tg:${userId}`, text, 'Telegram');
    await sendTelegramText(chat.id, reply);
    logActivity('telegram', 'APEX answered a Telegram message.');
  } catch (error) {
    runtime.lastError = error.message;
    console.error('[APEX] Telegram reply failed:', error.message);
  }
}

export async function processTelegramUpdate(update) {
  const id = update?.update_id;
  if (id !== undefined) {
    if (seen.has(id)) return;
    seen.add(id);
    if (seen.size > 500) seen.delete(seen.values().next().value);
  }
  const message = update?.message;
  const userId = String(message?.from?.id ?? '');
  if (!message || !userId) return;
  const previous = queues.get(userId) || Promise.resolve();
  const job = previous.then(() => handleMessage(message)).catch(() => {});
  queues.set(userId, job);
  job.finally(() => { if (queues.get(userId) === job) queues.delete(userId); });
  await job;
}

// ---- HTTP -------------------------------------------------------------------------------------------------------------
const safeEqual = (a, b) => crypto.timingSafeEqual(crypto.createHash('sha256').update(String(a)).digest(), crypto.createHash('sha256').update(String(b)).digest());

async function readRaw(request, limit = MAX_BODY_BYTES) {
  const chunks = [];
  let total = 0;
  for await (const chunk of request) {
    total += chunk.length;
    if (total > limit) throw httpError(413, 'Request body is too large.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function plain(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  response.end(body);
}

// Public door for Telegram (no APEX sign-in): protected by the secret header Telegram adds to every call.
export async function handleTelegramWebhook(request, response) {
  if ((request.method || 'GET') !== 'POST') return plain(response, 405, 'Method not allowed.');
  if (!isConfigured() || !safeEqual(request.headers['x-telegram-bot-api-secret-token'] || '', webhookSecret())) return plain(response, 403, 'Forbidden.');
  let update;
  try { update = JSON.parse((await readRaw(request)).toString('utf8')); } catch (error) { return plain(response, error.status || 400, error.message || 'Body must be JSON.'); }
  plain(response, 200, 'OK');                      // answer Telegram at once; replying can take a few seconds
  void processTelegramUpdate(update).catch((error) => { runtime.lastError = error.message; });
}

function publicBase(request) {
  if (config.gmail.publicUrl) return config.gmail.publicUrl;
  const host = String(request.headers['x-forwarded-host'] || request.headers.host || '').split(',')[0].trim();
  const proto = String(request.headers['x-forwarded-proto'] || '').split(',')[0].trim() || 'http';
  return host ? `${proto}://${host}` : '';
}

// Signed-in routes used by the Connections card.
export async function handleTelegramApi(request, response, url, h) {
  const { pathname } = url;
  const method = request.method || 'GET';
  if (!pathname.startsWith('/api/telegram/')) return false;
  const send = (status, data) => { h.sendJson(response, status, data); return true; };
  try {
    if (method === 'GET' && pathname === '/api/telegram/status') { await refreshPeople().catch(() => {}); return send(200, telegramStatus()); }
    if (method === 'POST' && pathname === '/api/telegram/check') { const info = await checkTelegram(); await refreshPeople({ force: true }).catch(() => {}); return send(200, { ok: true, ...info, status: telegramStatus() }); }
    if (method === 'POST' && pathname === '/api/telegram/connect') {
      const webhook = await registerTelegramWebhook(publicBase(request));
      return send(200, { ok: true, webhook, ...(await checkTelegram().catch(() => ({}))), status: telegramStatus() });
    }
    if (method === 'POST' && pathname === '/api/telegram/test') {
      const body = (await h.readJson(request, 8 * 1024)) || {};
      const to = allowedIds()[0];
      if (!to) return send(409, { error: 'Add your Telegram ID to TELEGRAM_ALLOWED first (message your bot and it tells you the ID).' });
      await sendTelegramText(to, String(body.text || '').trim().slice(0, 500) || 'Hello from APEX! Telegram is working.');
      return send(200, { ok: true, status: telegramStatus() });
    }
  } catch (error) {
    return send(error.status || 500, { error: error.message || 'Telegram request failed.' });
  }
  return send(404, { error: 'API route not found.' });
}
