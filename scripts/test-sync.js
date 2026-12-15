// Starts a real APEX server and checks live sync: the change stream, the shared chat history, and that secrets stay out of /api/state.
//
//   node scripts/test-sync.js
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-sync-test-'));
const port = await new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const base = `http://127.0.0.1:${port}`;
const env = { ...process.env, APEX_DATA_DIR: tmpDir, APEX_PORT: String(port), APEX_HOST: '127.0.0.1', APEX_ACCESS_PASSWORD: 'sync-test-pass-1', GROQ_API_KEY: '', GROQ_API_KEYS: '', APEX_DEMO_MODE: 'true' };
delete env.PORT; delete env.RENDER_EXTERNAL_URL;
const child = spawn(process.execPath, ['server.js'], { cwd: root, env, stdio: 'ignore' });
const stop = () => { try { child.kill(); } catch { /* already gone */ } fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); };

let passed = 0; let failed = 0;
async function test(name, fn) {
  try { await fn(); passed += 1; console.log(`✓ ${name}`); }
  catch (error) { failed += 1; console.log(`✗ ${name}\n    ${error.stack?.split('\n').slice(0, 4).join('\n    ') || error}`); }
}
for (let i = 0; i < 60; i += 1) { try { if ((await fetch(`${base}/healthz`)).ok) break; } catch { /* not up yet */ } await new Promise((r) => setTimeout(r, 150)); }

const login = async (id) => (await (await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'sync-test-pass-1', deviceId: id, deviceName: id }) })).json()).token;
const call = async (token, method, p, body) => { const r = await fetch(`${base}${p}`, { method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json().catch(() => ({})) }; };

// Reads the change stream and counts "change" messages.
function openStream(token) {
  const controller = new AbortController(); const events = []; let buffer = '';
  const ready = fetch(`${base}/api/events`, { headers: { Authorization: `Bearer ${token}` }, signal: controller.signal }).then(async (response) => {
    if (!response.ok) return response.status;
    const reader = response.body.getReader(); const decoder = new TextDecoder();
    (async () => { try { for (;;) { const { value, done } = await reader.read(); if (done) break; buffer += decoder.decode(value, { stream: true }); let end; while ((end = buffer.indexOf('\n\n')) >= 0) { const block = buffer.slice(0, end); buffer = buffer.slice(end + 2); const m = /^event: (\w+)/m.exec(block); if (m) events.push(m[1]); } } } catch { /* closed */ } })();
    return response.status;
  });
  return { events, ready, close: () => controller.abort() };
}
const waitFor = async (fn, ms = 2000) => { const end = Date.now() + ms; while (Date.now() < end) { if (fn()) return true; await new Promise((r) => setTimeout(r, 25)); } return false; };

const tokenA = await login('sync-device-aaaa-01');
const tokenB = await login('sync-device-bbbb-02');

await test('the change stream needs a sign-in', async () => { const r = await fetch(`${base}/api/events`); assert.equal(r.status, 401); });
await test('/api/state carries live facts and no token hashes', async () => {
  const { body } = await call(tokenA, 'GET', '/api/state');
  assert.ok(body.live && typeof body.live.voiceOnline === 'number'); assert.ok(Number.isInteger(body.revision));
  assert.equal(body.devices.length, 2); assert.ok(body.devices.every((d) => !('tokenHash' in d) && !('userAgent' in d) && !('ipHint' in d)));
  assert.ok(Array.isArray(body.chat));
});
await test('a change on device A reaches device B\'s stream at once', async () => {
  const stream = openStream(tokenB); assert.equal(await stream.ready, 200); await waitFor(() => stream.events.includes('hello'));
  const before = stream.events.filter((e) => e === 'change').length;
  const t0 = Date.now(); await call(tokenA, 'POST', '/api/tasks', { title: 'Sync check' });
  assert.ok(await waitFor(() => stream.events.filter((e) => e === 'change').length > before, 1500), 'no change message');
  assert.ok(Date.now() - t0 < 1500); stream.close();
});
await test('every kind of change notifies (reminder, note, memory settings, delete)', async () => {
  const stream = openStream(tokenB); await stream.ready; await waitFor(() => stream.events.includes('hello'));
  let seen = 0;
  const step = async (fn) => { await fn(); seen += 1; assert.ok(await waitFor(() => stream.events.filter((e) => e === 'change').length >= seen, 1500), `step ${seen} not pushed`); await new Promise((r) => setTimeout(r, 80)); };
  const note = (await call(tokenA, 'POST', '/api/notes', { title: 'n', content: 'c' })).body.item; seen = 1; assert.ok(await waitFor(() => stream.events.filter((e) => e === 'change').length >= 1));
  await step(() => call(tokenA, 'POST', '/api/reminders', { title: 'r', dueAt: new Date(Date.now() + 3600e3).toISOString() }));
  await step(() => call(tokenA, 'PATCH', '/api/settings', { memoryEnabled: true }));
  await step(() => call(tokenA, 'DELETE', `/api/notes/${note.id}`));
  stream.close();
});
await test('chat history is shared, ordered, de-duplicated and validated', async () => {
  const t = Date.now();
  const msgs = [{ id: 'm-2', role: 'assistant', content: 'second', at: new Date(t + 1000).toISOString() }, { id: 'm-1', role: 'user', content: 'first', at: new Date(t).toISOString() }, { id: 'greeting', role: 'assistant', content: 'hi' }, { id: 'bad id!', role: 'user', content: 'x' }, { id: 'm-3', role: 'system', content: 'x' }];
  assert.equal((await call(tokenA, 'POST', '/api/chat/messages', { messages: msgs })).status, 200);
  assert.equal((await call(tokenA, 'POST', '/api/chat/messages', { messages: msgs })).status, 200); // sending twice must not duplicate
  const { body } = await call(tokenB, 'GET', '/api/state');
  assert.deepEqual(body.chat.map((m) => m.id), ['m-1', 'm-2']);
});
await test('clearing the chat on one device clears it for all, and pushes', async () => {
  const stream = openStream(tokenB); await stream.ready; await waitFor(() => stream.events.includes('hello'));
  await call(tokenA, 'DELETE', '/api/chat/messages');
  assert.ok(await waitFor(() => stream.events.includes('change'), 1500)); stream.close();
  assert.equal((await call(tokenB, 'GET', '/api/state')).body.chat.length, 0);
});
await test('burst of writes is coalesced but never lost', async () => {
  const stream = openStream(tokenB); await stream.ready; await waitFor(() => stream.events.includes('hello'));
  await Promise.all(Array.from({ length: 12 }, (_, i) => call(tokenA, 'POST', '/api/tasks', { title: `burst ${i}` })));
  assert.ok(await waitFor(() => stream.events.includes('change'), 1500));
  const { body } = await call(tokenB, 'GET', '/api/state'); assert.equal(body.tasks.filter((x) => x.title.startsWith('burst')).length, 12); stream.close();
});
await test('an idle server stays quiet (timers do not wake every open page)', async () => {
  await new Promise((r) => setTimeout(r, 500)); // let the previous test's last notification land first
  const stream = openStream(tokenB); await stream.ready; await waitFor(() => stream.events.includes('hello'));
  await new Promise((r) => setTimeout(r, 5200)); // longer than two checks for due reminders
  assert.equal(stream.events.filter((e) => e === 'change').length, 0); stream.close();
});
await test('a reminder turning due is pushed to the other device', async () => {
  const stream = openStream(tokenB); await stream.ready; await waitFor(() => stream.events.includes('hello'));
  await call(tokenA, 'POST', '/api/reminders', { title: 'soon', dueAt: new Date(Date.now() + 1500).toISOString() });
  await new Promise((r) => setTimeout(r, 300)); const before = stream.events.filter((e) => e === 'change').length;
  assert.ok(await waitFor(() => stream.events.filter((e) => e === 'change').length > before, 4500), 'no push when it became due');
  assert.equal((await call(tokenB, 'GET', '/api/state')).body.reminders.find((r) => r.title === 'soon').status, 'due'); stream.close();
});
await test('bad input gets a 400, not a crash (malformed %-escape, null chat entry, empty chat)', async () => {
  const bad = await fetch(`${base}/api/tasks/%E0%A4%A`, { method: 'DELETE', headers: { Authorization: `Bearer ${tokenA}` } });
  assert.equal(bad.status, 400);
  const nul = await call(tokenA, 'POST', '/api/chat', { messages: [null, 5, { role: 'user', content: '' }] });
  assert.ok(nul.status >= 400 && nul.status < 500, `chat with junk entries answered ${nul.status}`);
  const weird = await call(tokenA, 'POST', '/api/tasks', { title: 'ok\u0000title\ud800' });
  assert.equal(weird.body.item.title, 'oktitle');
});
stop();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
