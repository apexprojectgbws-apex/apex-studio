// Telegram with several IDs in TELEGRAM_ALLOWED: names are learned from Telegram, "me", a name and "everyone" all work.
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
process.env.APEX_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-tgpeople-'));
process.env.TELEGRAM_BOT_TOKEN = '123:abc';
process.env.TELEGRAM_ALLOWED = '111111111,222222222;333333333';
const sent = [];
globalThis.fetch = async (url, opts) => {
  const method = String(url).split('/').pop(); const body = JSON.parse(opts.body);
  const reply = (result) => ({ ok: true, status: 200, json: async () => ({ ok: true, result }) });
  if (method === 'getChat') {
    const names = { 111111111: 'Krish', 222222222: 'Amit' }; const name = names[body.chat_id];
    return name ? reply({ first_name: name, last_name: 'K' }) : { ok: false, status: 400, json: async () => ({ ok: false, error_code: 400, description: 'chat not found' }) };
  }
  if (method === 'sendMessage') sent.push(`${body.chat_id}:${body.text}`);
  return reply({});
};
const t = await import('../src/telegram-send.js');
let passed = 0;
const ok = (name, fn) => Promise.resolve(fn()).then(() => { passed += 1; console.log('✓', name); }, (error) => { console.log('✗', name, error.message); process.exitCode = 1; });
await ok('names come from Telegram and every allowed ID is listed', async () => {
  const names = await t.telegramRecipientSummary();
  assert.equal(names.length, 3); assert.ok(names.some((n) => n.startsWith('Amit'))); assert.ok(names.some((n) => /Krish.*owner/.test(n)));
});
await ok('"me" is sent at once to the first ID', async () => { const r = await t.sendTelegram({ to: 'me', text: 'hi' }, { turnId: 'a' }); assert.equal(r.status, 'sent'); assert.ok(sent.includes('111111111:hi')); });
await ok('a name is drafted, then sent after yes', async () => {
  const r = await t.sendTelegram({ to: 'Amit', text: 'demo at 10' }, { turnId: 'b' }); assert.equal(r.status, 'draft_saved_not_sent');
  const done = await t.confirmTelegram({ turnId: 'c', userMessage: 'yes' }); assert.deepEqual(done.failed, []); assert.ok(sent.includes('222222222:demo at 10'));
});
await ok('"everyone" reaches all three IDs after yes', async () => {
  await t.sendTelegram({ to: 'everyone', text: 'all' }, { turnId: 'd' }); await t.confirmTelegram({ turnId: 'e', userMessage: 'yes' });
  for (const id of ['111111111', '222222222', '333333333']) assert.ok(sent.includes(`${id}:all`), id);
});
await ok('an unknown name lists who can be messaged', async () => { await assert.rejects(() => t.sendTelegram({ to: 'Zed', text: 'x' }, { turnId: 'f' }), /People the bot can write to: .*Amit/); });
console.log(`${passed} passed`);
process.exit(process.exitCode || 0);
