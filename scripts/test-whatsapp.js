// Tests for the WhatsApp channel. Offline: Meta and Groq are pretend (fetch is replaced), nothing is really sent.
//
//   node scripts/test-whatsapp.js
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-wa-test-'));
process.env.APEX_DATA_DIR = tmpDir;
process.env.GROQ_API_KEY = 'test-key-not-real';
process.env.APEX_DEMO_MODE = 'false';
process.env.TAVILY_API_KEY = 'x';
process.env.APEX_DEFAULT_LOCATION = '';
process.env.WHATSAPP_TOKEN = 'EAAtest-token';
process.env.WHATSAPP_PHONE_NUMBER_ID = '1543562565499341';
process.env.WHATSAPP_WABA_ID = '1468556391391760';
process.env.WHATSAPP_VERIFY_TOKEN = 'apex-verify-word';
process.env.WHATSAPP_ALLOWED = '+91 99050 30545';
process.env.APEX_WHATSAPP_API_BASE = 'https://graph.test/v25.0';
for (const key of ['WHATSAPP_APP_SECRET', 'GMAIL_REFRESH_TOKEN', 'PORT', 'GEMINI_API_KEY', 'CEREBRAS_API_KEY', 'OPENROUTER_API_KEY', 'FALLBACK_API_KEY']) delete process.env[key];

const calls = [];
let handler = () => new Response('{}', { status: 404 });
globalThis.fetch = async (url, init = {}) => { calls.push({ url: String(url), init, body: init.body ? String(init.body) : '' }); return handler(String(url), init); };
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

const wa = await import('../src/whatsapp.js');
const { config } = await import('../src/config.js');
config.apiKey = 'test-key-not-real'; config.apiKeys = ['test-key-not-real'];

let passed = 0; let failed = 0;
async function test(name, fn) {
  try { calls.length = 0; handler = () => new Response('{}', { status: 404 }); await fn(); passed += 1; console.log(`✓ ${name}`); }
  catch (error) { failed += 1; console.log(`✗ ${name}\n    ${error.stack?.split('\n').slice(0, 4).join('\n    ') || error}`); }
}

const ME = '919905030545';
const sends = () => calls.filter((c) => c.url.includes('graph.test') && c.url.endsWith('/messages')).map((c) => JSON.parse(c.body)).filter((b) => b.type === 'text');
const incoming = (from, body, extra = {}) => ({ object: 'whatsapp_business_account', entry: [{ id: '1468556391391760', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', messages: [{ from, id: `wamid.${Math.random().toString(36).slice(2)}`, type: 'text', text: { body }, ...extra }] } }] }] });
const groqReply = (text) => (url) => {
  if (url.includes('groq.com')) return json({ choices: [{ message: { role: 'assistant', content: text } }] });
  return json({ messages: [{ id: 'wamid.out' }] });
};

// pretend HTTP objects
function webhook(method, { query = '', body = '', headers = {} } = {}) {
  const out = { body: '' };
  const request = Object.assign((async function* () { if (body) yield Buffer.from(body); })(), { method, headers });
  const response = { writeHead: (status, h) => { out.status = status; out.headers = h; }, end: (text) => { out.body = text; } };
  return wa.handleWhatsappWebhook(request, response, new URL(`https://apex.test/api/whatsapp/webhook?${query}`)).then(() => out);
}
function api(method, pathname, body) {
  const out = {};
  const h = { sendJson: (res, status, data) => { out.status = status; out.data = data; }, readJson: async () => body || {} };
  return wa.handleWhatsappApi({ method, headers: {} }, {}, new URL(`https://apex.test${pathname}`), h).then(() => out);
}

await test('webhook verification echoes the challenge only with the right verify word', async () => {
  const ok = await webhook('GET', { query: 'hub.mode=subscribe&hub.verify_token=apex-verify-word&hub.challenge=12345' });
  assert.equal(ok.status, 200); assert.equal(ok.body, '12345');
  assert.equal((await webhook('GET', { query: 'hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=12345' })).status, 403);
  assert.equal((await webhook('GET', { query: 'hub.mode=subscribe&hub.challenge=12345' })).status, 403);
  assert.equal((await webhook('GET', { query: 'hub.mode=subscribe&hub.verify_token=apex-verify-word&hub.challenge=<script>' })).status, 403, 'odd challenge refused');
});

await test('an allowed number gets an answer, formatted for WhatsApp', async () => {
  handler = groqReply('Hello! **Bold** and `code`\n\n# Title\n- one');
  await wa.processWebhookPayload(incoming(ME, 'hi apex'));
  const out = sends();
  assert.equal(out.length, 1);
  assert.equal(out[0].to, ME);
  assert.equal(out[0].messaging_product, 'whatsapp');
  assert.equal(out[0].text.body, 'Hello! *Bold* and code\n\n*Title*\n• one');
  const call = calls.find((c) => c.url.endsWith('/messages') && JSON.parse(c.body).type === 'text');
  assert.equal(call.url, 'https://graph.test/v25.0/1543562565499341/messages');
  assert.equal(call.init.headers.Authorization, 'Bearer EAAtest-token');
});

await test('numbers that are not allowed are ignored and the AI is never called', async () => {
  handler = groqReply('should not happen');
  const before = wa.whatsappStatus().ignored;
  await wa.processWebhookPayload(incoming('911111111111', 'hello'));
  assert.equal(calls.length, 0);
  assert.equal(wa.whatsappStatus().ignored, before + 1);
});

await test('the same message delivered twice is answered once', async () => {
  handler = groqReply('Once.');
  const payload = incoming(ME, 'dup test');
  await wa.processWebhookPayload(payload);
  await wa.processWebhookPayload(payload);
  assert.equal(sends().length, 1);
});

await test('non-text messages get a polite text-only reply', async () => {
  handler = groqReply('x');
  await wa.processWebhookPayload(incoming(ME, '', { type: 'image', text: undefined }));
  assert.match(sends()[0].text.body, /text messages only/);
  assert.equal(calls.filter((c) => c.url.includes('groq.com')).length, 0);
});

await test('the conversation is remembered for follow-ups', async () => {
  handler = groqReply('Sure.');
  await wa.processWebhookPayload(incoming(ME, 'my favourite colour is green'));
  calls.length = 0;
  await wa.processWebhookPayload(incoming(ME, 'what did I just say?'));
  const groq = JSON.parse(calls.find((c) => c.url.includes('groq.com')).body).messages.map((m) => m.content).join('\n');
  assert.match(groq, /favourite colour is green/);
});

await test('long replies are split under the WhatsApp limit', async () => {
  const parts = wa.splitMessage(`${'word '.repeat(1500)}`.trim());
  assert.ok(parts.length >= 2);
  assert.ok(parts.every((p) => p.length <= wa.MAX_WA_TEXT));
  assert.equal(parts.join(' ').replace(/\s+/g, ' '), 'word '.repeat(1500).trim());
});

await test('email drafts over WhatsApp still need a clear yes (no send without Gmail connected)', async () => {
  handler = groqReply('ok');
  await wa.processWebhookPayload(incoming(ME, 'yes'));
  assert.ok(!calls.some((c) => c.url.includes('gmail')), 'a stray yes sends nothing');
});

await test('signature check: required when WHATSAPP_APP_SECRET is set', async () => {
  process.env.WHATSAPP_APP_SECRET = 'shh-secret';
  try {
    handler = groqReply('Signed reply.');
    const body = JSON.stringify(incoming(ME, 'signed hello'));
    const good = `sha256=${crypto.createHmac('sha256', 'shh-secret').update(body).digest('hex')}`;
    assert.equal((await webhook('POST', { body })).status, 403, 'no signature');
    assert.equal((await webhook('POST', { body, headers: { 'x-hub-signature-256': 'sha256=' + '0'.repeat(64) } })).status, 403, 'wrong signature');
    assert.equal((await webhook('POST', { body, headers: { 'x-hub-signature-256': 'nonsense' } })).status, 403, 'bad format');
    assert.equal(calls.length, 0, 'nothing processed for bad signatures');
    const ok = await webhook('POST', { body, headers: { 'x-hub-signature-256': good } });
    assert.equal(ok.status, 200);
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(sends().length, 1);
  } finally { delete process.env.WHATSAPP_APP_SECRET; }
});

await test('POST without a secret answers 200 straight away and rejects bad JSON', async () => {
  handler = groqReply('Hi back.');
  assert.equal((await webhook('POST', { body: 'not json' })).status, 400);
  const ok = await webhook('POST', { body: JSON.stringify(incoming(ME, 'ping')) });
  assert.equal(ok.status, 200);
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(sends().length, 1);
});

await test('Meta errors are explained in plain words', async () => {
  handler = () => json({ error: { code: 190, message: 'Error validating access token: Session has expired' } }, 401);
  await assert.rejects(() => wa.sendWhatsAppText(ME, 'hi'), (e) => { assert.equal(e.status, 502); assert.match(e.message, /expired.*24 hours/i); return true; });
  handler = () => json({ error: { code: 131047, message: 'Re-engagement message' } }, 400);
  await assert.rejects(() => wa.sendWhatsAppText(ME, 'hi'), /24 hours/);
  handler = () => json({ error: { code: 131030, message: 'Recipient phone number not in allowed list' } }, 400);
  await assert.rejects(() => wa.sendWhatsAppText(ME, 'hi'), /allowed list/);
});

await test('status never leaks the token or the full number', async () => {
  const text = JSON.stringify(wa.whatsappStatus());
  assert.ok(!text.includes('EAAtest-token'));
  assert.ok(!text.includes(ME));
  const s = wa.whatsappStatus();
  assert.equal(s.configured, true); assert.equal(s.webhookReady, true); assert.equal(s.allowedCount, 1);
});

await test('status, check and test routes work', async () => {
  assert.equal((await api('GET', '/api/whatsapp/status')).status, 200);
  handler = () => json({ display_phone_number: '+1 555 123 4567', verified_name: 'Test Number', quality_rating: 'GREEN' });
  const check = await api('POST', '/api/whatsapp/check');
  assert.equal(check.status, 200); assert.equal(check.data.number, '+1 555 123 4567');
  assert.match(calls.at(-1).url, /1543562565499341\?fields=display_phone_number/);
  handler = () => json({ messages: [{ id: 'x' }] });
  const t = await api('POST', '/api/whatsapp/test');
  assert.equal(t.status, 200);
  assert.equal(sends().at(-1).to, ME);
  assert.equal((await api('GET', '/api/whatsapp/nope')).status, 404);
});

await test('rate limit stops a flood', async () => {
  handler = groqReply('r');
  for (let i = 0; i < 25; i += 1) await wa.processWebhookPayload(incoming(ME, `flood ${i}`));
  assert.ok(sends().some((b) => /very fast/.test(b.text.body)), 'a slow-down message was sent');
  assert.ok(calls.filter((c) => c.url.includes('groq.com')).length < 25);
});

console.log(`\n${passed} passed, ${failed} failed`);
await new Promise((resolve) => setTimeout(resolve, 300)); // let any last write to the temporary folder finish
try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5 }); } catch { /* a leftover temp folder is harmless */ }
process.exit(failed ? 1 : 0);
