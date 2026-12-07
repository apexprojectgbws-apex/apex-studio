// Starts a real APEX server with a password and checks the login lockout and the protected routes.
//
//   node scripts/test-security.js
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-sec-test-'));
const port = await new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
const base = `http://127.0.0.1:${port}`;
const env = { ...process.env, APEX_DATA_DIR: tmpDir, APEX_PORT: String(port), APEX_ACCESS_PASSWORD: 'correct-horse-9', GROQ_API_KEY: '', GROQ_API_KEYS: '', APEX_DEMO_MODE: 'true', PORT: '' };
delete env.PORT; delete env.RENDER_EXTERNAL_URL;
const child = spawn(process.execPath, ['server.js'], { cwd: root, env, stdio: 'ignore' });
const stop = () => { try { child.kill(); } catch { /* already gone */ } fs.rmSync(tmpDir, { recursive: true, force: true }); };

let passed = 0; let failed = 0;
async function test(name, fn) {
  try { await fn(); passed += 1; console.log(`✓ ${name}`); }
  catch (error) { failed += 1; console.log(`✗ ${name}\n    ${error.stack?.split('\n').slice(0, 4).join('\n    ') || error}`); }
}
const login = (password, ip, extra = {}) => fetch(`${base}/api/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...(ip ? { 'X-Forwarded-For': ip } : {}) },
  body: JSON.stringify({ password, deviceId: 'security-test-device-01', deviceName: 'Test', ...extra }),
});

for (let i = 0; i < 40; i += 1) { try { if ((await fetch(`${base}/healthz`)).ok) break; } catch { /* not up yet */ } await new Promise((r) => setTimeout(r, 250)); }

await test('the right password signs in and the token opens protected routes', async () => {
  const r = await login('correct-horse-9', '10.0.0.1');
  assert.equal(r.status, 200);
  const { token } = await r.json();
  assert.ok(token && token.length > 30);
  assert.equal((await fetch(`${base}/api/doctor`, { headers: { Authorization: `Bearer ${token}` } })).status, 200);
});

await test('protected routes refuse visitors without a token', async () => {
  for (const p of ['/api/doctor', '/api/telegram/status', '/api/whatsapp/status', '/api/gmail/status', '/api/tasks']) assert.equal((await fetch(`${base}${p}`)).status, 401, p);
});

await test('8 wrong passwords are answered 401, then the address is locked out', async () => {
  for (let i = 0; i < 8; i += 1) assert.equal((await login(`wrong-${i}`, '7.7.7.7')).status, 401, `try ${i + 1}`);
  const locked = await login('wrong-again', '7.7.7.7');
  assert.equal(locked.status, 429);
  assert.ok(Number(locked.headers.get('retry-after')) > 0);
  assert.match((await locked.json()).error, /Too many wrong passwords/);
});

await test('even the correct password is refused while locked out', async () => {
  assert.equal((await login('correct-horse-9', '7.7.7.7')).status, 429);
});

await test('a visitor cannot dodge the lock by faking the first forwarded address', async () => {
  assert.equal((await login('correct-horse-9', '1.2.3.4, 7.7.7.7')).status, 429);
});

await test('other addresses are not affected, and success resets their counter', async () => {
  for (let i = 0; i < 5; i += 1) assert.equal((await login('nope', '8.8.8.8')).status, 401);
  assert.equal((await login('correct-horse-9', '8.8.8.8')).status, 200);
  for (let i = 0; i < 7; i += 1) assert.equal((await login('nope', '8.8.8.8')).status, 401, 'counter was reset by the success');
});

await test('the doctor reports the password protection as on', async () => {
  const { token } = await (await login('correct-horse-9', '9.9.9.9')).json();
  const doctor = await (await fetch(`${base}/api/doctor`, { headers: { Authorization: `Bearer ${token}` } })).json();
  assert.equal(doctor.checks.find((c) => c.id === 'password').status, 'ok');
  assert.ok(['ok', 'bad'].includes(doctor.checks.find((c) => c.id === 'ai').status), 'the AI check is reported (it depends on the project .env)');
});

stop();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
