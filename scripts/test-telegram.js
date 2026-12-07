// Tests for the Telegram channel. Offline: Telegram and Groq are pretend (fetch is replaced), nothing is really sent.
//
//   node scripts/test-telegram.js
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-tg-test-'));
process.env.APEX_DATA_DIR = tmpDir;
process.env.GROQ_API_KEY = 'test-key-not-real';
process.env.APEX_DEMO_MODE = 'false';
process.env.TAVILY_API_KEY = 'x';
process.env.APEX_DEFAULT_LOCATION = '';
process.env.TELEGRAM_BOT_TOKEN = '123456:TEST-token';
process.env.TELEGRAM_ALLOWED = '111222333';
process.env.APEX_TELEGRAM_API_BASE = 'https://tg.test';
process.env.APEX_PUBLIC_URL = 'https://apex.example.com';
for (const key of ['TELEGRAM_WEBHOOK_SECRET', 'WHATSAPP_TOKEN', 'GMAIL_REFRESH_TOKEN', 'PORT', 'GEMINI_API_KEY', 'CEREBRAS_API_KEY', 'OPENROUTER_API_KEY', 'FALLBACK_API_KEY']) delete process.env[key];

const calls = [];
let handler = () => new Response('{}', { status: 404 });
globalThis.fetch = async (url, init = {}) => { calls.push({ url: String(url), init, body: init.body && typeof init.body === 'string' ? init.body : '' }); return handler(String(url), init); };
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

const tg = await import('../src/telegram.js');
const { config } = await import('../src/config.js');
config.apiKey = 'test-key-not-real'; config.apiKeys = ['test-key-not-real'];

let passed = 0; let failed = 0;
async function test(name, fn) {
  try { calls.length = 0; handler = () => new Response('{}', { status: 404 }); await fn(); passed += 1; console.log(`✓ ${name}`); }
  catch (error) { failed += 1; console.log(`✗ ${name}\n    ${error.stack?.split('\n').slice(0, 4).join('\n    ') || error}`); }
}

const ME = 111222333;
let updateId = 1000;
const textUpdate = (from, text, extra = {}) => ({ update_id: ++updateId, message: { message_id: updateId, from: { id: from, is_bot: false, first_name: 'Krish' }, chat: { id: from, type: 'private' }, text, ...extra } });
const voiceUpdate = (from, duration = 5) => ({ update_id: ++updateId, message: { message_id: updateId, from: { id: from, is_bot: false, first_name: 'Krish' }, chat: { id: from, type: 'private' }, voice: { file_id: 'FILE1', duration, mime_type: 'audio/ogg' } } });
const sent = () => calls.filter((c) => c.url.endsWith('/sendMessage')).map((c) => JSON.parse(c.body));
// A pretend Telegram + Groq
const world = (reply = 'Four.') => (url) => {
  if (url.includes('groq.com') && url.includes('/chat/completions')) return json({ choices: [{ message: { role: 'assistant', content: reply } }] });
  if (url.includes('groq.com') && url.includes('/audio/transcriptions')) return json({ text: 'what is two plus two', language: 'english' });
  if (url.endsWith('/getFile')) return json({ ok: true, result: { file_path: 'voice/file_1.oga', file_size: 2000 } });
  if (url.includes('/file/bot')) return new Response(new Uint8Array([79, 103, 103, 83, 0, 1, 2, 3]), { status: 200 });
  if (url.endsWith('/getMe')) return json({ ok: true, result: { id: 1, username: 'apex_gbws_bot', first_name: 'APEX' } });
  if (url.endsWith('/getWebhookInfo')) return json({ ok: true, result: { url: 'https://apex.example.com/api/telegram/webhook', pending_update_count: 0 } });
  return json({ ok: true, result: true });
};

function webhook(method, { body = '', headers = {} } = {}) {
  const out = { body: '' };
  const request = Object.assign((async function* () { if (body) yield Buffer.from(body); })(), { method, headers });
  const response = { writeHead: (status) => { out.status = status; }, end: (text) => { out.body = text; } };
  return tg.handleTelegramWebhook(request, response).then(() => out);
}
function api(method, pathname, body) {
  const out = {};
  const h = { sendJson: (res, status, data) => { out.status = status; out.data = data; }, readJson: async () => body || {} };
  return tg.handleTelegramApi({ method, headers: { host: 'apex.example.com', 'x-forwarded-proto': 'https' } }, {}, new URL(`https://apex.example.com${pathname}`), h).then(() => out);
}
const secret = tg.webhookSecret();

await test('the webhook secret is stable, safe for Telegram and tied to the bot token', async () => {
  assert.match(secret, /^[A-Za-z0-9_-]{16,256}$/);
  assert.equal(tg.webhookSecret(), secret);
  assert.ok(!secret.includes('TEST-token'));
});

await test('webhook refuses a missing or wrong secret and wrong methods', async () => {
  assert.equal((await webhook('POST', { body: '{}' })).status, 403);
  assert.equal((await webhook('POST', { body: '{}', headers: { 'x-telegram-bot-api-secret-token': 'nope' } })).status, 403);
  assert.equal((await webhook('GET')).status, 405);
  assert.equal(calls.length, 0);
});

await test('an allowed user gets an answer in plain text', async () => {
  handler = world('**Bold** answer with `code`\n# Title\n- one');
  await tg.processTelegramUpdate(textUpdate(ME, 'what is 2+2?'));
  const out = sent();
  assert.equal(out.length, 1);
  assert.equal(out[0].chat_id, ME);
  assert.equal(out[0].text, 'Bold answer with code\nTitle\n• one');
  assert.ok(!('parse_mode' in out[0]), 'plain text, so Telegram can never reject the formatting');
  assert.match(calls.find((c) => c.url.endsWith('/sendMessage')).url, /bot123456:TEST-token\/sendMessage/);
});

await test('a stranger is told only their own ID, once, and the AI is never called', async () => {
  handler = world('should not happen');
  await tg.processTelegramUpdate(textUpdate(999, 'hello'));
  await tg.processTelegramUpdate(textUpdate(999, 'hello again'));
  const out = sent();
  assert.equal(out.length, 1);
  assert.match(out[0].text, /Your Telegram ID is 999/);
  assert.equal(calls.filter((c) => c.url.includes('groq.com')).length, 0);
});

await test('groups are never answered', async () => {
  handler = world();
  const update = textUpdate(ME, 'hi');
  update.message.chat = { id: -100123, type: 'group' };
  await tg.processTelegramUpdate(update);
  assert.equal(calls.length, 0);
});

await test('/start /help /id /clear work and cost no AI calls', async () => {
  handler = world();
  await tg.processTelegramUpdate(textUpdate(ME, '/start'));
  await tg.processTelegramUpdate(textUpdate(ME, '/help@apex_gbws_bot'));
  await tg.processTelegramUpdate(textUpdate(ME, '/id'));
  await tg.processTelegramUpdate(textUpdate(ME, '/clear'));
  const out = sent().map((m) => m.text);
  assert.match(out[0], /^Hi Krish!/);
  assert.match(out[1], /Commands: \/help/);
  assert.match(out[2], /111222333/);
  assert.match(out[3], /forgot/);
  assert.equal(calls.filter((c) => c.url.includes('groq.com')).length, 0);
});

await test('a voice note is transcribed, shown back, and answered', async () => {
  handler = world('Two plus two is four.');
  await tg.processTelegramUpdate(voiceUpdate(ME));
  const out = sent().map((m) => m.text);
  assert.equal(out[0], '🎤 I heard: “what is two plus two”');
  assert.equal(out[1], 'Two plus two is four.');
  const whisper = calls.find((c) => c.url.includes('/audio/transcriptions'));
  assert.ok(whisper, 'Whisper was used');
  assert.ok(calls.some((c) => c.url.includes('/file/bot123456:TEST-token/voice/file_1.oga')), 'the voice file was downloaded');
  assert.equal(tg.telegramStatus().voiceNotes >= 1, true);
});

await test('a too-long voice note is declined without downloading it', async () => {
  handler = world();
  await tg.processTelegramUpdate(voiceUpdate(ME, 600));
  assert.match(sent()[0].text, /too long/);
  assert.ok(!calls.some((c) => c.url.endsWith('/getFile')));
});

await test('if transcription fails the user gets a clear sentence, not silence', async () => {
  handler = (url) => (url.includes('/audio/transcriptions') ? json({ error: { message: 'bad' } }, 500) : world()(url));
  await tg.processTelegramUpdate(voiceUpdate(ME));
  assert.match(sent().at(-1).text, /could not understand that voice note/i);
});

await test('stickers and photos get a polite text-and-voice-only reply', async () => {
  handler = world();
  const update = textUpdate(ME, undefined); delete update.message.text; update.message.sticker = { file_id: 'x' };
  await tg.processTelegramUpdate(update);
  assert.match(sent()[0].text, /text and voice notes only/);
});

await test('the same update delivered twice is answered once', async () => {
  handler = world('Once.');
  const update = textUpdate(ME, 'duplicate check');
  await tg.processTelegramUpdate(update);
  await tg.processTelegramUpdate(update);
  assert.equal(sent().length, 1);
});

await test('the conversation is remembered for follow-ups', async () => {
  handler = world('Sure.');
  await tg.processTelegramUpdate(textUpdate(ME, 'my favourite colour is green'));
  calls.length = 0;
  await tg.processTelegramUpdate(textUpdate(ME, 'what did I just say?'));
  const sentToAi = JSON.parse(calls.find((c) => c.url.includes('/chat/completions')).body).messages.map((m) => m.content).join('\n');
  assert.match(sentToAi, /favourite colour is green/);
});

await test('a valid webhook call answers 200 at once and the reply follows', async () => {
  handler = world('Via webhook.');
  const res = await webhook('POST', { body: JSON.stringify(textUpdate(ME, 'ping webhook')), headers: { 'x-telegram-bot-api-secret-token': secret } });
  assert.equal(res.status, 200);
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(sent().at(-1).text, 'Via webhook.');
  assert.equal((await webhook('POST', { body: 'not json', headers: { 'x-telegram-bot-api-secret-token': secret } })).status, 400);
});

await test('long replies are split under the Telegram limit', async () => {
  handler = world('word '.repeat(2500));
  await tg.processTelegramUpdate(textUpdate(ME, 'write a lot'));
  const out = sent();
  assert.ok(out.length >= 3);
  assert.ok(out.every((m) => m.text.length <= tg.MAX_TG_TEXT));
});

await test('due reminders are pushed to the allowed user', async () => {
  handler = world();
  const n = await tg.pushReminders(['Charge the ESP32']);
  assert.equal(n, 1);
  assert.equal(sent()[0].text, '⏰ Reminder: Charge the ESP32');
  assert.equal(sent()[0].chat_id, ME);
  assert.equal(await tg.pushReminders([]), 0);
});

await test('connect registers the webhook with the secret, and the routes work', async () => {
  handler = world();
  const res = await api('POST', '/api/telegram/connect');
  assert.equal(res.status, 200);
  const set = calls.find((c) => c.url.endsWith('/setWebhook'));
  const body = JSON.parse(set.body);
  assert.equal(body.url, 'https://apex.example.com/api/telegram/webhook');
  assert.equal(body.secret_token, secret);
  assert.deepEqual(body.allowed_updates, ['message']);
  assert.equal(res.data.bot, 'apex_gbws_bot');
  assert.equal((await api('GET', '/api/telegram/status')).data.botUsername, 'apex_gbws_bot');
  assert.equal((await api('POST', '/api/telegram/check')).status, 200);
  assert.equal((await api('POST', '/api/telegram/test')).status, 200);
  assert.equal(sent().at(-1).text, 'Hello from APEX! Telegram is working.');
  assert.equal((await api('GET', '/api/telegram/nope')).status, 404);
});

await test('Telegram errors are explained, and never come back as 401', async () => {
  handler = () => json({ ok: false, error_code: 401, description: 'Unauthorized' }, 401);
  const r = await api('POST', '/api/telegram/check');
  assert.equal(r.status, 502); assert.match(r.data.error, /bot token/);
  handler = () => json({ ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' }, 403);
  const t = await api('POST', '/api/telegram/test');
  assert.match(t.data.error, /press Start/);
});

await test('status never leaks the bot token or the full user ID', async () => {
  const text = JSON.stringify(tg.telegramStatus());
  assert.ok(!text.includes('TEST-token')); assert.ok(!text.includes('111222333'));
  assert.equal(tg.telegramStatus().allowedCount, 1);
});

await test('an empty allowed list answers nobody', async () => {
  const keep = process.env.TELEGRAM_ALLOWED;
  process.env.TELEGRAM_ALLOWED = '';
  try {
    handler = world('nope');
    await tg.processTelegramUpdate(textUpdate(ME, 'hello?'));
    assert.equal(calls.filter((c) => c.url.includes('groq.com')).length, 0);
    assert.equal(await tg.pushReminders(['x']), 0);
  } finally { process.env.TELEGRAM_ALLOWED = keep; }
});

console.log(`\n${passed} passed, ${failed} failed`);
await new Promise((resolve) => setTimeout(resolve, 300)); // let any last write to the temporary folder finish
try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* a leftover temp folder is harmless */ }
process.exit(failed ? 1 : 0);
