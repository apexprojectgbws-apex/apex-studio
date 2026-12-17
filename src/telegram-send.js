// Lets the assistant send a Telegram message (to you, or to a teammate) when you ask: "send me a reminder on Telegram",
// "message Amit on Telegram that the demo starts at 10".
//
// Safety rules (the same idea as email):
//   - A message to YOURSELF (the first ID in TELEGRAM_ALLOWED) is sent at once.
//   - A message to anyone else is only DRAFTED. APEX sends it when your very next message is a clear "yes".
//   - Only people whose Telegram ID is in TELEGRAM_ALLOWED can be written to (they have pressed Start on your bot, which
//     Telegram requires before a bot may message anyone).
//   - Names come from the saved Telegram contacts: TELEGRAM_CONTACTS="Amit=987654321;Krish=555666777" on Render, or the
//     assistant's save_telegram_contact tool.
import { readState, updateState, createId, logActivity } from './store.js';
import { isAffirmative, isCancelOnly } from './gmail.js';

const DRAFT_LIFETIME_MS = 10 * 60 * 1000;
const MAX_RECIPIENTS = 5;
const MAX_TEXT = 3500;

export const NOT_CONFIGURED = 'Telegram is not set up yet. Ask the user to add TELEGRAM_BOT_TOKEN and TELEGRAM_ALLOWED (see docs/TELEGRAM.md).';

const httpError = (status, message) => Object.assign(new Error(message), { status });
const oneLine = (value, max) => String(value ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const clean = (value, max) => String(value ?? '').replace(/\r\n/g, '\n').trim().slice(0, max);
const idOf = (value) => String(value ?? '').replace(/\D+/g, '');
// telegram.js is loaded only when a message is really sent: it pulls in the chat code, which itself uses the tools that import this file.
const isConfigured = () => Boolean(String(process.env.TELEGRAM_BOT_TOKEN || '').trim());
// Same reading rules as telegram.js: IDs separated by commas, semicolons, spaces or new lines; "Name=ID" is allowed.
const allowedEntries = () => String(process.env.TELEGRAM_ALLOWED || '').split(/[\s,;]+/).map((part) => {
  const at = part.search(/[=:]/);
  return { id: idOf(at > 0 ? part.slice(at + 1) : part), name: at > 0 ? oneLine(part.slice(0, at).replace(/_+/g, ' '), 60) : '' };
}).filter((entry) => entry.id);
const allowedIds = () => [...new Set(allowedEntries().map((entry) => entry.id))];

// Names for the allowed IDs that nobody typed in: learned from Telegram itself (see telegram.js). Safe to call often.
export async function loadTelegramNames(force = false) {
  if (!isConfigured() || !allowedIds().length) return;
  try { const tg = await import('./telegram.js'); await tg.refreshPeople({ force }); } catch { /* names are a convenience; "me" and IDs still work */ }
}
async function learnedPeople() {
  try { return (await import('./telegram.js')).knownPeople(); } catch { return {}; }
}
let learnedCache = {};

// ---- People --------------------------------------------------------------------------------------------------------
function envPeople() {
  const list = [];
  for (const part of String(process.env.TELEGRAM_CONTACTS || '').split(/[;\n]+/)) {
    const at = part.indexOf('=');
    if (at < 1) continue;
    const name = oneLine(part.slice(0, at), 60);
    const chatId = idOf(part.slice(at + 1));
    if (name && chatId) list.push({ id: `env-${name.toLowerCase()}`, name, chatId, fixed: true });
  }
  return list;
}

// Everybody the bot may write to. Saved contacts and TELEGRAM_CONTACTS come first; every other ID in TELEGRAM_ALLOWED is added under
// the name Telegram gave us ("Amit Kumar"), or under the name written in front of it ("Amit=123..."). An ID whose person has not been
// seen yet is listed as "Telegram user ...1234" so it can still be used.
export function listTelegramContacts() {
  const saved = (readState().telegramContacts || []).map((item) => ({ id: item.id, name: item.name, chatId: String(item.chatId), fixed: false }));
  const taken = new Set(saved.map((item) => item.name.toLowerCase()));
  const out = [...saved];
  const idsCovered = new Set(saved.map((item) => item.chatId));
  for (const item of envPeople()) { if (!taken.has(item.name.toLowerCase())) { out.push(item); taken.add(item.name.toLowerCase()); idsCovered.add(item.chatId); } }
  const written = Object.fromEntries(allowedEntries().filter((entry) => entry.name).map((entry) => [entry.id, entry.name]));
  for (const id of allowedIds()) {
    if (idsCovered.has(id)) continue;
    const name = written[id] || learnedCache[id]?.name || `Telegram user ...${id.slice(-4)}`;
    if (taken.has(name.toLowerCase())) continue;
    out.push({ id: `auto-${id}`, name, chatId: id, fixed: true, auto: true });
    taken.add(name.toLowerCase());
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

// The names the assistant may use, written for its instructions (the owner is "me").
export async function telegramRecipientSummary() {
  await loadTelegramNames();
  learnedCache = await learnedPeople();
  const first = allowedIds()[0];
  return listTelegramContacts().map((item) => `${item.name}${item.chatId === first ? ' (the owner, also "me")' : ''}`);
}

export async function saveTelegramContact({ name, telegram_id: telegramId }) {
  const cleanName = oneLine(name, 60);
  const chatId = idOf(telegramId);
  if (!cleanName) throw httpError(400, 'A contact needs a name.');
  if (!chatId) throw httpError(400, 'A Telegram contact needs their Telegram ID (a number). They get it by pressing Start on the bot.');
  if (!allowedIds().includes(chatId)) throw httpError(400, 'That Telegram ID is not in TELEGRAM_ALLOWED yet, so the bot cannot write to it. Add the ID to TELEGRAM_ALLOWED first.');
  let item;
  await updateState((draft) => {
    draft.telegramContacts = Array.isArray(draft.telegramContacts) ? draft.telegramContacts : [];
    item = draft.telegramContacts.find((entry) => entry.name.toLowerCase() === cleanName.toLowerCase());
    if (item) item.chatId = chatId;
    else { item = { id: createId(), name: cleanName, chatId }; draft.telegramContacts.unshift(item); }
    draft.telegramContacts = draft.telegramContacts.slice(0, 100);
  });
  logActivity('system', `Telegram contact saved: ${cleanName}`);
  return { id: item.id, name: item.name, chatId };
}

const ALL_WORDS = new Set(['everyone', 'everybody', 'all', 'all of them', 'all of us', 'sabko', 'sab', 'सबको', 'सभी']);
const SELF_WORDS = new Set(['me', 'myself', 'my', 'self', 'mine', 'i', 'मुझे', 'मुझको', 'मैं', 'मेरे', 'mujhe', 'mujhko', 'khud']);

// "me", "Amit", "Amit Kumar" or a numeric Telegram ID -> [{ name, chatId, self }]. Only IDs in TELEGRAM_ALLOWED are accepted.
export function resolveTelegramRecipients(raw) {
  const allowed = allowedIds();
  if (!allowed.length) throw httpError(409, 'TELEGRAM_ALLOWED is empty, so the bot has nobody to write to. Ask the user to add their Telegram ID.');
  const parts = String(raw ?? '').split(/\s*[;,]\s*|\s+and\s+/i).map((part) => part.trim()).filter(Boolean);
  if (!parts.length) throw httpError(400, 'Who should the Telegram message go to? Use "me", a saved contact name, or a Telegram ID.');
  if (parts.length > MAX_RECIPIENTS) throw httpError(400, `At most ${MAX_RECIPIENTS} people per message.`);
  const contacts = listTelegramContacts();
  const out = [];
  const add = (entry) => { if (!out.some((item) => item.chatId === entry.chatId)) out.push(entry); };
  const available = () => contacts.map((item) => item.name).join(', ') || 'nobody yet';
  for (const part of parts) {
    const wanted = part.toLowerCase().replace(/\s+/g, ' ');
    if (SELF_WORDS.has(wanted)) { add({ name: 'you', chatId: allowed[0], self: true }); continue; }
    if (ALL_WORDS.has(wanted)) {
      if (allowed.length > MAX_RECIPIENTS) throw httpError(400, `At most ${MAX_RECIPIENTS} people per message.`);
      for (const item of contacts.length ? contacts : allowed.map((id) => ({ name: id, chatId: id }))) add({ name: item.name, chatId: item.chatId, self: item.chatId === allowed[0] });
      continue;
    }
    if (/^\d{5,15}$/.test(wanted)) {
      if (!allowed.includes(wanted)) throw httpError(400, `The Telegram ID ${wanted} is not in TELEGRAM_ALLOWED, so the bot cannot write to it.`);
      add({ name: wanted, chatId: wanted, self: wanted === allowed[0] });
      continue;
    }
    let match = contacts.filter((item) => item.name.toLowerCase() === wanted);
    if (!match.length) match = contacts.filter((item) => item.name.toLowerCase().split(' ')[0] === wanted);
    if (!match.length) match = contacts.filter((item) => item.name.toLowerCase().includes(wanted) && wanted.length >= 3);
    if (match.length > 1) throw httpError(400, `More than one Telegram contact matches "${oneLine(part, 60)}": ${match.map((item) => item.name).join(', ')}. Ask the user which one.`);
    if (!match.length) throw httpError(400, `There is no Telegram contact named "${oneLine(part, 60)}". People the bot can write to: ${available()}. If the person is not in that list, ask the user for their Telegram ID (they get it by pressing Start on the bot), tell them to add it to TELEGRAM_ALLOWED on Render, and offer to save the name with save_telegram_contact.`);
    if (!allowed.includes(match[0].chatId)) throw httpError(400, `${match[0].name}'s Telegram ID is not in TELEGRAM_ALLOWED, so the bot cannot write to them yet.`);
    add({ name: match[0].name, chatId: match[0].chatId, self: match[0].chatId === allowed[0] });
  }
  return out;
}

// ---- Send now, or draft and wait for "yes" -------------------------------------------------------------------------
let pending = null;      // one draft at a time (single-user workspace)
let sending = false;

export const hasPendingTelegram = () => Boolean(pending && Date.now() - pending.createdAt < DRAFT_LIFETIME_MS);
export const pendingTelegramDraft = () => (hasPendingTelegram() ? { to: pending.to.map((item) => item.name), text: pending.text } : null);
export function cancelTelegramDraft() { const had = Boolean(pending); pending = null; return { success: true, cancelled: had }; }

async function deliver(recipients, text) {
  const failed = [];
  for (const person of recipients) {
    try { const { sendTelegramText } = await import('./telegram.js'); await sendTelegramText(person.chatId, text); }
    catch (error) { failed.push(`${person.name}: ${error.message}`); }
  }
  if (failed.length === recipients.length) throw httpError(502, `Telegram did not accept the message (${failed.join('; ')}). The person must press Start on the bot first.`);
  logActivity('system', `Telegram message sent to ${recipients.map((item) => item.name).join(', ')}.`.slice(0, 280));
  if (failed.length < recipients.length) import('./device.js').then((m) => m.notifyDevices('telegram', `Sent to ${recipients.filter((item) => !failed.some((line) => line.startsWith(`${item.name}:`))).map((item) => item.name).join(', ')}`)).catch(() => {});   // device screen
  return { delivered: recipients.filter((item) => !failed.some((line) => line.startsWith(`${item.name}:`))).map((item) => item.name), failed };
}

export async function sendTelegram({ to, text }, ctx = {}) {
  if (!isConfigured()) throw httpError(409, NOT_CONFIGURED);
  await loadTelegramNames();
  learnedCache = await learnedPeople();
  const recipients = resolveTelegramRecipients(to);
  const body = clean(text, MAX_TEXT);
  if (!body) throw httpError(400, 'The Telegram message needs some text. Write it from what the user asked.');
  if (recipients.every((item) => item.self)) {
    // Writing to yourself needs no confirmation.
    const result = await deliver(recipients, body);
    pending = null;
    return { status: 'sent', to: result.delivered, next: 'The message was sent to the user on Telegram. Tell them briefly, in one short sentence.' };
  }
  pending = { to: recipients, text: body, createdAt: Date.now(), turnId: ctx.turnId || null };
  return {
    status: 'draft_saved_not_sent',
    to: recipients.map((item) => item.name), text: body,
    next: 'NOT SENT. You cannot send it; APEX sends it by itself when the user answers yes. Tell the user who it goes to and ask "Shall I send it?". If they want changes, call send_telegram again with the full updated message.',
  };
}

export async function confirmTelegram(ctx = {}) {
  if (!pending || Date.now() - pending.createdAt > DRAFT_LIFETIME_MS) { pending = null; throw httpError(409, 'There is no Telegram message waiting (drafts expire after 10 minutes). Ask the user to repeat the request.'); }
  if (!isAffirmative(ctx.userMessage)) throw httpError(409, 'The user has not said yes.');
  if (pending.turnId && ctx.turnId === pending.turnId) throw httpError(409, 'The user has not confirmed yet.');
  if (sending) throw httpError(409, 'A Telegram message is already being sent.');
  sending = true;
  const draft = pending;
  try {
    const result = await deliver(draft.to, draft.text);
    pending = null;
    return { success: true, sent: true, to: result.delivered, failed: result.failed };
  } finally { sending = false; }
}

// Called at the start of every chat turn, before the email check. A waiting Telegram draft is decided by the user's message alone:
// a clear yes sends exactly that draft, a plain no drops it, anything else (changes, a new topic) throws it away as out of date.
export async function answerPendingTelegram(message) {
  if (!pending) return null;
  if (!hasPendingTelegram()) { pending = null; return null; }
  const hindi = /[ऀ-ॿ]/.test(String(message || ''));
  if (isAffirmative(message)) {
    const draft = pending;
    try {
      const sent = await confirmTelegram({ turnId: `confirm-${createId()}`, userMessage: message });
      const who = sent.to.join(', ');
      const extra = sent.failed.length ? ` (not delivered: ${sent.failed.join('; ')})` : '';
      return { text: hindi ? `ठीक है, टेलीग्राम संदेश ${who} को भेज दिया।${extra}` : `✓ Sent on Telegram to ${who}.${extra}`, toolsUsed: ['send_telegram'], sent: true };
    } catch (error) {
      if (!pending) pending = draft;
      return { text: `I could not send it: ${error.message} The message is still saved, so say yes to try again.`, toolsUsed: [], sent: false };
    }
  }
  pending = null;
  if (isCancelOnly(message)) return { text: hindi ? 'ठीक है, संदेश नहीं भेजा।' : 'Okay, I won\'t send it. Tell me if you want a different message.', toolsUsed: [], sent: false, cancelled: true };
  return null;
}
