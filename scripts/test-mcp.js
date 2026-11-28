// Tests for the MCP server and the device tools. Offline: starts APEX on a spare port with a throw-away data folder.
//
//   node scripts/test-mcp.js
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

let passed = 0; let failed = 0;
async function test(name, fn) {
  try { await fn(); passed += 1; console.log(`✓ ${name}`); }
  catch (error) { failed += 1; console.log(`✗ ${name}\n    ${error.stack?.split('\n').slice(0, 3).join('\n    ') || error}`); }
}

async function startServer(extraEnv) {
  const port = await freePort();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-mcp-test-'));
  const env = { ...process.env, APEX_DATA_DIR: dataDir, APEX_PORT: String(port), APEX_HOST: '127.0.0.1', GROQ_API_KEY: '', APEX_DEMO_MODE: 'true', APEX_TTS: 'false', APEX_ACCESS_PASSWORD: '', APEX_VOICE_DEVICE_TOKENS: 'none', APEX_XIAOZHI_DEVICE_TOKENS: 'none', ...extraEnv }; // 'none' keeps a real .env from leaking into the test
  delete env.PORT; delete env.APEX_MCP_TOKEN; Object.assign(env, extraEnv);
  const child = spawn(process.execPath, ['server.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 60; i += 1) { try { if ((await fetch(`${base}/healthz`)).ok) return { child, base, port, dataDir, log: () => log }; } catch { /* not up yet */ } await new Promise((r) => setTimeout(r, 250)); }
  child.kill(); throw new Error(`Server did not start:\n${log}`);
}
const stop = (srv) => new Promise((resolve) => { srv.child.once('exit', resolve); srv.child.kill(); setTimeout(resolve, 2000); });
const rpc = (base, body, headers = {}) => fetch(`${base}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
const call = async (base, name, args = {}, headers = {}, id = 9) => (await (await rpc(base, { jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }, headers)).json()).result;
const text = (result) => JSON.parse(result.content[0].text);

const DEVICE_TOKEN = 'a'.repeat(32);
const local = await startServer({ APEX_VOICE_DEVICE_TOKENS: `desk-board:${DEVICE_TOKEN}` });

await test('initialize answers with protocol, tools capability and server info', async () => {
  const res = await rpc(local.base, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
  const data = await res.json();
  assert.equal(data.result.protocolVersion, '2025-03-26');
  assert.ok(data.result.capabilities.tools);
  assert.equal(data.result.serverInfo.name, 'apex-studio');
});
await test('an unknown protocol version is answered with a supported one', async () => {
  const data = await (await rpc(local.base, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '1999-01-01' } })).json();
  assert.match(data.result.protocolVersion, /^\d{4}-\d{2}-\d{2}$/);
});
await test('notifications get HTTP 202 and no body', async () => {
  const res = await rpc(local.base, { jsonrpc: '2.0', method: 'notifications/initialized' });
  assert.equal(res.status, 202); assert.equal(await res.text(), '');
});
await test('ping works', async () => { assert.deepEqual((await (await rpc(local.base, { jsonrpc: '2.0', id: 2, method: 'ping' })).json()).result, {}); });
await test('tools/list shows the APEX tools with valid schemas, including the device tools', async () => {
  const { result } = await (await rpc(local.base, { jsonrpc: '2.0', id: 3, method: 'tools/list' })).json();
  const names = result.tools.map((tool) => tool.name);
  for (const wanted of ['create_task', 'list_tasks', 'create_reminder', 'create_note', 'search_notes', 'get_weather', 'web_search', 'calculate', 'list_devices', 'send_device_command']) assert.ok(names.includes(wanted), `missing ${wanted}`);
  for (const tool of result.tools) { assert.equal(tool.inputSchema.type, 'object'); assert.ok(tool.description.length > 10); assert.ok(!JSON.stringify(tool.inputSchema).includes('"null"'), `${tool.name} still has a null type`); }
  const task = result.tools.find((tool) => tool.name === 'create_task');
  assert.deepEqual(task.inputSchema.required, ['title', 'priority']); // "description" may be left out
  assert.ok(!names.includes('play_music'), 'play_music only works inside the APEX web page, so MCP clients must not see it');
});
await test('calculate and get_current_time run through tools/call', async () => {
  assert.equal(text(await call(local.base, 'calculate', { expression: '(2+3)*4' })).result, 20);
  assert.match(text(await call(local.base, 'get_current_time')).date, /\d{4}/);
});
await test('a task created through MCP is really saved and can be listed and completed', async () => {
  const created = text(await call(local.base, 'create_task', { title: 'MCP test task', priority: 'high' }));
  assert.equal(created.success, true);
  const listed = text(await call(local.base, 'list_tasks', { status: 'all' }));
  assert.ok(JSON.stringify(listed).includes('MCP test task'));
  const api = await (await fetch(`${local.base}/api/state`)).json();
  assert.ok(api.tasks.some((task) => task.title === 'MCP test task'));
  const id = created.task.id;
  assert.equal(text(await call(local.base, 'update_task_status', { task_id: id, status: 'done' })).success, true);
});
await test('a tool problem comes back as isError, not as a protocol error', async () => {
  const result = await call(local.base, 'calculate', { expression: 'rm -rf' });
  assert.equal(result.isError, true); assert.match(result.content[0].text, /arithmetic|symbols/i);
});
await test('unknown tool, unknown method and bad requests give JSON-RPC errors', async () => {
  assert.equal((await (await rpc(local.base, { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'nope' } })).json()).error.code, -32602);
  assert.equal((await (await rpc(local.base, { jsonrpc: '2.0', id: 5, method: 'resources/list' })).json()).error.code, -32601);
  assert.equal((await (await rpc(local.base, { hello: 'world' })).json()).error.code, -32600);
  const bad = await fetch(`${local.base}/mcp`, { method: 'POST', body: '{not json' });
  assert.equal((await bad.json()).error.code, -32700);
});
await test('batches are answered together', async () => {
  const res = await rpc(local.base, [{ jsonrpc: '2.0', id: 1, method: 'ping' }, { jsonrpc: '2.0', method: 'notifications/initialized' }, { jsonrpc: '2.0', id: 2, method: 'tools/list' }]);
  const data = await res.json(); assert.equal(data.length, 2);
});
await test('GET on /mcp is refused (no streaming)', async () => { const res = await fetch(`${local.base}/mcp`); assert.equal(res.status, 405); });
await test('a web page from another origin cannot call MCP', async () => {
  const res = await rpc(local.base, { jsonrpc: '2.0', id: 1, method: 'ping' }, { Origin: 'https://evil.example' });
  assert.equal(res.status, 403);
});
await test('a request that came through a proxy is refused when no token is set', async () => {
  const res = await rpc(local.base, { jsonrpc: '2.0', id: 1, method: 'ping' }, { 'X-Forwarded-For': '8.8.8.8' });
  assert.equal(res.status, 401);
});

await test('devices: listed, with only the token-holding XiaoZhi device command-ready', async () => {
  const { devices } = text(await call(local.base, 'list_devices'));
  const board = devices.find((device) => device.id === 'desk-board');
  assert.ok(board && board.canReceiveCommands);
});
await test('devices: a command is queued, polled by the device with its token, and acknowledged', async () => {
  const sent = text(await call(local.base, 'send_device_command', { device: 'desk', command: 'say hello to the judges' }));
  assert.equal(sent.success, true); assert.equal(sent.device.id, 'desk-board');
  const auth = { Authorization: `Bearer ${DEVICE_TOKEN}` };
  const next = await (await fetch(`${local.base}/api/xiaozhi/device/commands/next`, { headers: auth })).json();
  assert.equal(next.command.text, 'say hello to the judges');
  const ack = await fetch(`${local.base}/api/xiaozhi/device/commands/ack`, { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ commandId: next.command.id, status: 'completed', result: 'spoken' }) });
  assert.equal(ack.status, 200);
  const history = await (await fetch(`${local.base}/api/xiaozhi/commands?deviceId=desk-board`)).json();
  assert.equal(history.commands[0].status, 'completed');
});
await test('devices: wrong name, empty command are reported as tool errors', async () => {
  const wrong = await call(local.base, 'send_device_command', { device: 'toaster', command: 'hi' });
  assert.equal(wrong.isError, true); assert.match(wrong.content[0].text, /desk-board/);
  const empty = await call(local.base, 'send_device_command', { device: '', command: '  ' });
  assert.equal(empty.isError, true);
});
await test('the old /api/xiaozhi/commands endpoint still queues commands', async () => {
  const res = await fetch(`${local.base}/api/xiaozhi/commands`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ deviceId: 'desk-board', text: 'stop' }) });
  assert.equal(res.status, 202); assert.equal((await res.json()).command.status, 'queued');
});
await test('the assistant itself can use the device tools (demo-mode tools exist in the assistant list)', async () => {
  const { TOOL_DEFINITIONS } = await import('../src/tools.js');
  assert.ok(TOOL_DEFINITIONS.some((tool) => tool.name === 'send_device_command'));
});
await test('/api/health reports the MCP endpoint', async () => {
  const health = await (await fetch(`${local.base}/api/health`)).json();
  assert.equal(health.mcp.path, '/mcp'); assert.equal(health.mcp.tokenRequired, false);
});
await test('stdio bridge forwards requests and prints answers', async () => {
  const child = spawn(process.execPath, ['scripts/mcp-stdio.js'], { cwd: ROOT, env: { ...process.env, APEX_URL: local.base, APEX_MCP_TOKEN: '' }, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = ''; child.stdout.on('data', (d) => { out += d; });
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } })}\n`);
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })}\n`);
  child.stdin.end();
  await new Promise((resolve) => { child.once('exit', resolve); setTimeout(resolve, 8000); });
  const lines = out.trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(lines.length, 2);
  assert.equal(lines.find((line) => line.id === 1).result.serverInfo.name, 'apex-studio');
  assert.ok(lines.find((line) => line.id === 2).result.tools.length >= 17);
});
await test('stdio bridge reports a clear error when APEX Studio is not running', async () => {
  const child = spawn(process.execPath, ['scripts/mcp-stdio.js'], { cwd: ROOT, env: { ...process.env, APEX_URL: 'http://127.0.0.1:1' }, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = ''; child.stdout.on('data', (d) => { out += d; });
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'ping' })}\n`); child.stdin.end();
  await new Promise((resolve) => { child.once('exit', resolve); setTimeout(resolve, 8000); });
  assert.match(JSON.parse(out.trim()).error.message, /node server\.js/);
});
await stop(local);

const secured = await startServer({ APEX_MCP_TOKEN: 'secret-token-for-the-test-1234567890' });
await test('with APEX_MCP_TOKEN set: no token or a wrong token is refused, the right token works', async () => {
  assert.equal((await rpc(secured.base, { jsonrpc: '2.0', id: 1, method: 'ping' })).status, 401);
  assert.equal((await rpc(secured.base, { jsonrpc: '2.0', id: 1, method: 'ping' }, { Authorization: 'Bearer wrong' })).status, 401);
  const good = await rpc(secured.base, { jsonrpc: '2.0', id: 1, method: 'ping' }, { Authorization: 'Bearer secret-token-for-the-test-1234567890' });
  assert.equal(good.status, 200);
  assert.equal((await (await fetch(`${secured.base}/api/health`)).json()).mcp.tokenRequired, true);
});
await test('without any device token, sending a command explains what is missing', async () => {
  const result = await call(secured.base, 'send_device_command', { device: '', command: 'hello' }, { Authorization: 'Bearer secret-token-for-the-test-1234567890' });
  assert.equal(result.isError, true); assert.match(result.content[0].text, /APEX_VOICE_DEVICE_TOKENS/);
});
await stop(secured);

console.log(`\n${passed} passed, ${failed} failed.`);
process.exit(failed ? 1 : 0);
