// Tests for "send a Telegram message" from the assistant. Offline: Telegram and Groq are pretend (fetch is replaced).
//
//   node scripts/test-telegram-send.js
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-tgsend-test-'));
process.env.APEX_DATA_DIR = tmpDir;
process.env.GROQ_API_KEY = 'test-key-not-real';
process.env.APEX_DEMO_MODE = 'false';
process.env.TAVILY_API_KEY = 'x';
process.env.APEX_DEFAULT_LOCATION = '';
process.env.TELEGRAM_BOT_TOKEN = '123456:TEST-token';
process.env.TELEGRAM_ALLOWED = '111222333,987654321';
process.env.TELEGRAM_CONTACTS = 'Amit=987654321;Ghost=555000111';
process.env.APEX_TELEGRAM_API_BASE = 'https://tg.test';
for (const key of ['TELEGRAM_WEBHOOK_SECRET', 'GMAIL_REFRESH_TOKEN', 'PORT', 'GEMINI_API_KEY', 'CEREBRAS_API_KEY', 'OPENROUTER_API_KEY', 'FALLBACK_API_KEY']) delete process.env[key];

const calls = [];
let handler = () => new Response('{}', { status: 404 });
globalThis.fetch = async (url, init = {}) => { calls.push({ url: String(url), body: typeof init.body === 'string' ? init.body : '' }); return handler(String(url), init); };
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
const sentMessages = () => calls.filter((c) => c.url.endsWith('/sendMessage')).map((c) => JSON.parse(c.body));

const { config } = await import('../src/config.js');
config.apiKey = 'test-key-not-real'; config.apiKeys = ['test-key-not-real'];
const { executeTool } = await import('../src/tools.js');
const { selectTools, emailIntent, telegramIntent, chat } = await import('../src/assistant.js');
const send = await import('../src/telegram-send.js');

let passed = 0; let failed = 0;
async function test(name, fn) {
  try { calls.length = 0; handler = () => json({ ok: true, result: true }); send.cancelTelegramDraft(); await fn(); passed += 1; console.log(`✓ ${name}`); }
  catch (error) { failed += 1; console.log(`✗ ${name}\n    ${error.stack?.split('\n').slice(0, 4).join('\n    ') || error}`); }
}
const names = (messages) => selectTools(messages).map((tool) => tool.function.name);

await test('a message to yourself is sent at once', async () => {
  const out = await executeTool('send_telegram', { to: 'me', text: 'Demo at 10' }, { turnId: 't1' });
  assert.equal(out.status, 'sent');
  const sent = sentMessages();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].chat_id, 111222333);
  assert.equal(sent[0].text, 'Demo at 10');
});

await test('a message to someone else is only drafted', async () => {
  const out = await executeTool('send_telegram', { to: 'Amit', text: 'Bring the speaker' }, { turnId: 't2' });
  assert.equal(out.status, 'draft_saved_not_sent');
  assert.deepEqual(out.to, ['Amit']);
  assert.equal(sentMessages().length, 0);
  assert.ok(send.hasPendingTelegram());
});

await test('"yes" sends exactly the draft, to the right person', async () => {
  await executeTool('send_telegram', { to: 'Amit', text: 'Bring the speaker' }, { turnId: 't3' });
  const reply = await send.answerPendingTelegram('yes, send it');
  assert.equal(reply.sent, true);
  assert.match(reply.text, /Amit/);
  const sent = sentMessages();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].chat_id, 987654321);
  assert.equal(sent[0].text, 'Bring the speaker');
  assert.equal(send.hasPendingTelegram(), false);
});

await test('"no" cancels and nothing is sent', async () => {
  await executeTool('send_telegram', { to: 'Amit', text: 'Hi' }, { turnId: 't4' });
  const reply = await send.answerPendingTelegram('no');
  assert.equal(reply.cancelled, true);
  assert.equal(sentMessages().length, 0);
  assert.equal(send.hasPendingTelegram(), false);
});

await test('a change request throws the old draft away and sends nothing', async () => {
  await executeTool('send_telegram', { to: 'Amit', text: 'Hi' }, { turnId: 't5' });
  assert.equal(await send.answerPendingTelegram('yes but make it shorter'), null);
  assert.equal(send.hasPendingTelegram(), false);
  assert.equal(sentMessages().length, 0);
});

await test('a person who is not in TELEGRAM_ALLOWED cannot be written to', async () => {
  await assert.rejects(() => executeTool('send_telegram', { to: 'Ghost', text: 'Hi' }, { turnId: 't6' }), /not in TELEGRAM_ALLOWED/);
  await assert.rejects(() => executeTool('send_telegram', { to: '123456789', text: 'Hi' }, { turnId: 't6' }), /not in TELEGRAM_ALLOWED/);
  assert.equal(sentMessages().length, 0);
});

await test('an unknown name asks for the Telegram ID', async () => {
  await assert.rejects(() => executeTool('send_telegram', { to: 'Zed', text: 'Hi' }, { turnId: 't7' }), /no Telegram contact named "Zed"/);
});

await test('empty text is refused', async () => {
  await assert.rejects(() => executeTool('send_telegram', { to: 'me', text: '   ' }, { turnId: 't8' }), /needs some text/);
});

await test('the tools refuse to run without a chat turn (so MCP and the device cannot use them)', async () => {
  await assert.rejects(() => executeTool('send_telegram', { to: 'me', text: 'Hi' }, {}), /only be sent from the APEX assistant chat/);
  assert.equal(sentMessages().length, 0);
});

await test('save_telegram_contact only accepts allowed IDs', async () => {
  const ok = await executeTool('save_telegram_contact', { name: 'Shlok', telegram_id: '987654321' }, { turnId: 't9' });
  assert.equal(ok.success, true);
  await assert.rejects(() => executeTool('save_telegram_contact', { name: 'Stranger', telegram_id: '42424242' }, { turnId: 't9' }), /not in TELEGRAM_ALLOWED/);
  const list = await executeTool('list_telegram_contacts', {}, { turnId: 't9' });
  assert.ok(list.contacts.some((item) => item.name === 'Shlok') && list.contacts.some((item) => item.name === 'Amit'));
  assert.equal(JSON.stringify(list).includes('987654321'), false, 'IDs are not shown to the AI');
});

await test('Telegram not delivering (person never pressed Start) is reported, not hidden', async () => {
  handler = () => json({ ok: false, error_code: 403, description: 'Forbidden: bot can\'t initiate conversation with a user' }, 403);
  await executeTool('send_telegram', { to: 'Amit', text: 'Hi' }, { turnId: 't10' });
  const reply = await send.answerPendingTelegram('yes');
  assert.equal(reply.sent, false);
  assert.match(reply.text, /could not send it/);
  assert.ok(send.hasPendingTelegram(), 'the draft stays so yes can retry');
});

await test('a new email draft replaces a waiting Telegram draft (only the newest can be confirmed)', async () => {
  await executeTool('send_telegram', { to: 'Amit', text: 'Hi' }, { turnId: 't11' });
  try { await executeTool('draft_email', { to: 'a@b.com', subject: 's', body: 'b' }, { turnId: 't12' }); } catch { /* Gmail is not connected in this test */ }
  assert.equal(send.hasPendingTelegram(), false);
});

await test('tool choice: Telegram words pick the Telegram tool, not email', async () => {
  const one = names([{ role: 'user', content: 'send a message to Amit on Telegram that the demo starts at 10' }]);
  assert.ok(one.includes('send_telegram'), one.join(','));
  assert.ok(!one.includes('draft_email'), one.join(','));
  const two = names([{ role: 'user', content: 'telegram pe mujhe reminder bhejo' }]);
  assert.ok(two.includes('send_telegram'));
  const mail = names([{ role: 'user', content: 'email Amit that the demo starts at 10' }]);
  assert.ok(mail.includes('draft_email') && !mail.includes('send_telegram'), mail.join(','));
  assert.equal(emailIntent([{ role: 'user', content: 'message Amit on telegram' }]), false);
  assert.equal(telegramIntent([{ role: 'user', content: 'what is the weather' }]), false);
});

await test('end to end: asking in chat sends the message (the assistant no longer refuses)', async () => {
  let groqCalls = 0;
  handler = (url) => {
    if (url.includes('groq.com') && url.includes('/chat/completions')) {
      groqCalls += 1;
      if (groqCalls === 1) return json({ choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'send_telegram', arguments: JSON.stringify({ to: 'me', text: 'Remember the charger' }) } }] } }] });
      return json({ choices: [{ message: { role: 'assistant', content: 'Sent it to your Telegram.' } }] });
    }
    return json({ ok: true, result: true });
  };
  const result = await chat({ messages: [{ role: 'user', content: 'send me a message on telegram to remember the charger' }], settings: {}, voice: false });
  assert.match(result.text, /Sent/);
  assert.ok(result.toolsUsed.includes('send_telegram'));
  const sent = sentMessages();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].text, 'Remember the charger');
});

await test('end to end: a message to a teammate shows the draft and waits for yes', async () => {
  let groqCalls = 0;
  handler = (url) => {
    if (url.includes('groq.com') && url.includes('/chat/completions')) {
      groqCalls += 1;
      if (groqCalls === 1) return json({ choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'call_2', type: 'function', function: { name: 'send_telegram', arguments: JSON.stringify({ to: 'Amit', text: 'Demo starts at 10' }) } }] } }] });
      return json({ choices: [{ message: { role: 'assistant', content: 'Drafted a message for Amit.' } }] });
    }
    return json({ ok: true, result: true });
  };
  const first = await chat({ messages: [{ role: 'user', content: 'tell Amit on telegram that the demo starts at 10' }], settings: {}, voice: false });
  assert.match(first.text, /Draft: this exact Telegram message/);
  assert.match(first.text, /Demo starts at 10/);
  assert.match(first.text, /Say \*\*yes\*\*/);
  assert.equal(sentMessages().length, 0);
  const second = await chat({ messages: [{ role: 'user', content: 'tell Amit on telegram that the demo starts at 10' }, { role: 'assistant', content: first.text }, { role: 'user', content: 'yes' }], settings: {}, voice: false });
  assert.match(second.text, /Sent on Telegram to Amit/);
  assert.equal(sentMessages().length, 1);
  assert.equal(sentMessages()[0].chat_id, 987654321);
});

fs.rmSync(tmpDir, { recursive: true, force: true });
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
