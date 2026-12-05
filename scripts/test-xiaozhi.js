// Tests for the XiaoZhi integration. Offline: a pretend XiaoZhi MCP endpoint (its own small WebSocket server, written
// separately from src/wsclient.js) talks to APEX the way the real one does.
//
//   node scripts/test-xiaozhi.js
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-xz-test-'));
process.env.APEX_DATA_DIR = tmpDir;
process.env.GROQ_API_KEY = '';
process.env.APEX_DEMO_MODE = 'true';
process.env.APEX_XIAOZHI_MCP_ENDPOINT = '';
process.env.APEX_XIAOZHI_INGEST_TOKEN = 'ingest-secret';
delete process.env.PORT;

const xz = await import('../src/xiaozhi.js');
const { openWebSocket } = await import('../src/wsclient.js');
const { readState } = await import('../src/store.js');
// A real .env next to the tests must not make them call the real Groq: force the demo assistant.
const { config: cfg } = await import('../src/config.js');
cfg.apiKey = ''; cfg.apiKeys = []; cfg.demoMode = true;

let passed = 0; let failed = 0;
async function test(name, fn) {
  try { await fn(); passed += 1; console.log(`✓ ${name}`); }
  catch (error) { failed += 1; console.log(`✗ ${name}\n    ${error.stack?.split('\n').slice(0, 3).join('\n    ') || error}`); }
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, ms = 5000) { const end = Date.now() + ms; while (Date.now() < end) { const value = await check(); if (value) return value; await sleep(25); } throw new Error('timed out waiting'); }

// ---- A pretend XiaoZhi server (RFC 6455, written independently of the client) ----------------------------------------------
function frame(opcode, payload, fin = true) {
  const body = Buffer.from(payload);
  const head = body.length < 126 ? Buffer.from([(fin ? 0x80 : 0) | opcode, body.length]) : Buffer.from([(fin ? 0x80 : 0) | opcode, 126, body.length >> 8, body.length & 255]);
  return Buffer.concat([head, body]);
}
function readFrames(buffer) { // client frames are masked
  const out = []; let i = 0;
  while (buffer.length - i >= 2) {
    const opcode = buffer[i] & 15; let len = buffer[i + 1] & 127; let at = i + 2;
    if (len === 126) { len = buffer.readUInt16BE(at); at += 2; }
    if (buffer.length < at + 4 + len) break;
    const key = buffer.subarray(at, at + 4); at += 4;
    const data = Buffer.alloc(len); for (let n = 0; n < len; n += 1) data[n] = buffer[at + n] ^ key[n % 4];
    out.push({ opcode, text: data.toString('utf8') }); i = at + len;
  }
  return { frames: out, rest: buffer.subarray(i) };
}
function mockServer() {
  const state = { sockets: [], received: [], urls: [], pongs: 0 };
  const server = http.createServer((req, res) => { res.writeHead(404); res.end(); });
  server.on('upgrade', (req, socket) => {
    if (!/token=good/.test(req.url)) { socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); return; }
    const accept = crypto.createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    state.urls.push(req.url); state.sockets.push(socket);
    let rest = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      const parsed = readFrames(Buffer.concat([rest, chunk])); rest = parsed.rest;
      for (const item of parsed.frames) {
        if (item.opcode === 1) state.received.push(JSON.parse(item.text));
        else if (item.opcode === 9) socket.write(frame(10, item.text));
        else if (item.opcode === 10) state.pongs += 1;
      }
    });
    socket.on('error', () => {});
  });
  const send = (message) => state.sockets.at(-1).write(frame(1, JSON.stringify(message)));
  const reply = async (id) => until(() => state.received.find((item) => item.id === id));
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ ...state, state, port: server.address().port, send, reply, close: () => { state.sockets.forEach((s) => s.destroy()); server.close(); }, server })));
}

const mock = await mockServer();
const good = `ws://127.0.0.1:${mock.port}/mcp/?token=good-token-12345`;

await test('endpoint validation and masking', () => {
  assert.equal(xz.validateEndpoint('').ok, false);
  assert.equal(xz.validateEndpoint('https://api.xiaozhi.me/mcp/?token=a').ok, false);
  assert.equal(xz.validateEndpoint('not an address').ok, false);
  assert.equal(xz.validateEndpoint('wss://api.xiaozhi.me/mcp/?token=abc').ok, true);
  const masked = xz.maskEndpoint('wss://api.xiaozhi.me/mcp/?token=abcdefghijklmnop');
  assert.ok(!masked.includes('abcdefghijklmnop') && masked.includes('abcd'), masked);
});

await test('client: handshake, text, fragments, ping and a wrong token', async () => {
  const got = [];
  const handle = await openWebSocket(good, { handlers: { onMessage: (t) => got.push(t) } });
  const sock = mock.state.sockets.at(-1);
  sock.write(frame(1, 'hello'));
  sock.write(Buffer.concat([frame(1, 'frag-', false), frame(0, 'ment')]));
  sock.write(frame(9, 'x'));
  await until(() => got.length >= 2);
  assert.deepEqual(got, ['hello', 'frag-ment']);
  await until(() => mock.state.pongs >= 1);
  handle.send('{"a":1}');
  await until(() => mock.state.received.some((m) => m.a === 1));
  handle.terminate();
  await assert.rejects(() => openWebSocket(`ws://127.0.0.1:${mock.port}/mcp/?token=bad`), /refused/);
  await assert.rejects(() => openWebSocket('http://x'), /wss:\/\//);
});

await test('XiaoZhi talks to APEX: initialize, tools/list, tools/call, errors, ping', async () => {
  process.env.APEX_XIAOZHI_MCP_ENDPOINT = '';
  const { config } = await import('../src/config.js');
  config.xiaozhiEndpoint = good;
  const status = xz.startXiaozhi();
  assert.equal(status.configured, true);
  await until(() => xz.xiaozhiStatus().connected);
  assert.ok(!JSON.stringify(xz.xiaozhiStatus()).includes('good-token-12345'), 'the token is masked in status');
  mock.send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'xiaozhi', version: '1' } } });
  const init = await mock.reply(1);
  assert.equal(init.result.protocolVersion, '2024-11-05');
  assert.equal(init.result.serverInfo.name, 'apex-studio');
  mock.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  mock.send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  const list = await mock.reply(2);
  const names = list.result.tools.map((t) => t.name);
  for (const need of ['get_current_time', 'create_task', 'list_tasks', 'web_search', 'save_memory', 'apex_ask']) assert.ok(names.includes(need), `${need} is offered`);
  assert.ok(!names.includes('play_music'), 'browser-only tools are not offered');
  mock.send({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'get_current_time', arguments: {} } });
  const time = await mock.reply(3);
  assert.equal(time.result.isError, false);
  assert.match(time.result.content[0].text, /Asia\/Kolkata/);
  mock.send({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'create_task', arguments: { title: 'Charge the ESP32' } } });
  await mock.reply(4);
  assert.ok(readState().tasks.some((t) => t.title === 'Charge the ESP32'), 'the task was really created');
  mock.send({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'nope', arguments: {} } });
  assert.equal((await mock.reply(5)).error.code, -32601);
  mock.send({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'calculate', arguments: { expression: '2+' } } });
  const bad = await mock.reply(6);
  assert.equal(bad.result.isError, true);
  mock.send({ jsonrpc: '2.0', id: 7, method: 'ping' });
  assert.deepEqual((await mock.reply(7)).result, {});
  mock.send({ jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'apex_ask', arguments: { question: 'What can you do?' } } });
  const ask = await mock.reply(8);
  assert.equal(ask.result.isError, false);
  assert.ok(ask.result.content[0].text.length > 5);
});

await test('every call is logged with timing, and metrics add up', async () => {
  const log = await until(() => { const l = readState().xzLog || []; return l.filter((e) => e.kind === 'tool').length >= 4 && l; });
  assert.ok(log.some((e) => e.kind === 'tool' && e.name === 'create_task' && e.ok === true && e.ms >= 0));
  assert.ok(log.some((e) => e.kind === 'tool' && e.ok === false));
  assert.ok(log.some((e) => e.kind === 'conversation' && e.role === 'user'));
  assert.ok(log.some((e) => e.kind === 'connection'));
  const m = xz.xiaozhiMetrics();
  assert.ok(m.calls >= 4 && m.errors >= 1 && m.avgMs >= 0 && m.conversations >= 2);
});

await test('it reconnects by itself after the connection drops', async () => {
  const before = mock.state.sockets.length;
  mock.state.sockets.at(-1).destroy();
  await until(() => !xz.xiaozhiStatus().connected, 3000);
  await until(() => xz.xiaozhiStatus().connected && mock.state.sockets.length > before, 6000);
});

await test('disconnect stops it; a wrong token reports a clear problem', async () => {
  assert.equal(xz.stopXiaozhi().state, 'off');
  const { config } = await import('../src/config.js');
  config.xiaozhiEndpoint = `ws://127.0.0.1:${mock.port}/mcp/?token=bad`;
  xz.startXiaozhi();
  const s = await until(() => { const st = xz.xiaozhiStatus(); return st.error && st; }, 4000);
  assert.match(s.error, /token/i);
  xz.stopXiaozhi();
});

await test('event intake needs the token and saves conversations', async () => {
  const sent = [];
  const mk = (auth) => ({ method: 'POST', headers: auth ? { authorization: auth } : {}, setHeader() {} });
  const send = (status, data) => sent.push({ status, data });
  const body = { events: [{ role: 'user', text: 'what time is it' }, { role: 'assistant', text: 'It is noon.' }, { text: '' }] };
  await xz.handleIngest(mk(''), {}, { readBody: async () => body, send });
  await xz.handleIngest(mk('Bearer wrong'), {}, { readBody: async () => body, send });
  await xz.handleIngest(mk('Bearer ingest-secret'), {}, { readBody: async () => body, send });
  assert.deepEqual(sent.map((s) => s.status), [401, 401, 200]);
  assert.equal(sent[2].data.saved, 2);
  assert.ok((readState().xzLog || []).some((e) => e.source === 'ingest' && e.text === 'It is noon.'));
});

await test('the token and log are not sent to the browser with the workspace', async () => {
  const { getState, updateState } = await import('../src/store.js');
  await updateState((draft) => { draft.xzEndpoint = good; });
  const shown = JSON.stringify(getState());
  assert.ok(!shown.includes('good-token-12345') && !shown.includes('xzLog'));
});

await test('keep-awake only runs when hosted with a public address; hosted status flags', async () => {
  const { config } = await import('../src/config.js');
  const was = { hosted: config.hosted, url: process.env.RENDER_EXTERNAL_URL };
  config.hosted = false; delete process.env.RENDER_EXTERNAL_URL;
  assert.equal(xz.startKeepAlive(), false);
  config.hosted = true;
  assert.equal(xz.startKeepAlive(), false, 'no public address, nothing to ping');
  process.env.RENDER_EXTERNAL_URL = 'https://example.onrender.com';
  assert.equal(xz.startKeepAlive(), true);
  assert.equal(xz.xiaozhiStatus().keepAwake, true);
  assert.equal(xz.xiaozhiStatus().hosted, true);
  process.env.APEX_KEEP_AWAKE = 'false';
  assert.equal(xz.startKeepAlive(), false);
  delete process.env.APEX_KEEP_AWAKE;
  config.hosted = was.hosted; if (was.url) process.env.RENDER_EXTERNAL_URL = was.url; else delete process.env.RENDER_EXTERNAL_URL;
  xz.startKeepAlive();
});

mock.close();
console.log(`\n${passed} passed, ${failed} failed`);
fs.rmSync(tmpDir, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
