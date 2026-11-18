import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';

const root = fileURLToPath(new URL('..', import.meta.url));
const dataDir = await mkdtemp(path.join(os.tmpdir(), 'apex-xiaozhi-test-'));
const tokens = {
  'device-a': 'test-device-a-token-0123456789abcdef0123456789',
  'device-b': 'test-device-b-token-0123456789abcdef0123456789',
};
const password = 'test-only-password-keep-out-of-production';
const allowedOrigin = 'https://apex-test.web.app';

async function freePort() {
  const server = createServer();
  await new Promise((resolve, reject) => server.listen(0, '127.0.0.1', resolve).once('error', reject));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

const port = await freePort();
const env = {
  ...process.env,
  PORT: String(port),
  APEX_HOST: '127.0.0.1',
  APEX_DATA_DIR: dataDir,
  APEX_ACCESS_PASSWORD: password,
  APEX_ACCESS_USER: 'apex',
  APEX_ALLOWED_ORIGINS: allowedOrigin,
  APEX_XIAOZHI_DEVICE_TOKENS: Object.entries(tokens).map(([id, token]) => `${id}:${token}`).join(';'),
  APEX_XIAOZHI_INGEST_TOKEN: '',
  APEX_DEMO_MODE: 'true',
  GROQ_API_KEY: 'test-placeholder-not-a-real-key',
  GROQ_MODEL: 'openai/gpt-oss-120b',
  GROQ_BASE_URL: 'https://example.invalid/v1',
  GROQ_REASONING_EFFORT: 'low',
};
const base = `http://127.0.0.1:${port}`;
let child;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}
async function startServer() {
  child = spawn(process.execPath, ['server.js'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk.toString(); });
  child.stderr.on('data', (chunk) => { output += chunk.toString(); });
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`APEX server exited early:\n${output}`);
    try {
      const response = await fetch(`${base}/healthz`);
      if (response.ok) return;
    } catch { /* wait for the listener */ }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`APEX server did not become ready:\n${output}`);
}
async function stopServer() {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  child.kill('SIGTERM');
  await Promise.race([
    new Promise((resolve) => child.once('exit', resolve)),
    new Promise((resolve) => setTimeout(resolve, 3000)),
  ]);
  if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
}
async function json(response) {
  return response.json();
}

try {
  await startServer();
  const health = await fetch(`${base}/api/health`);
  assert(health.status === 401, 'Protected API should reject requests without a browser session.');

  const login = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password, deviceId: 'apex_test_browser_123456', deviceName: 'Automated test', deviceType: 'desktop' }),
  });
  assert(login.ok, 'Browser login failed.');
  const { token: browserToken } = await json(login);
  const auth = { Authorization: `Bearer ${browserToken}` };
  const apiHealth = await fetch(`${base}/api/health`, { headers: auth });
  assert(apiHealth.ok && (await json(apiHealth)).status === 'online', 'Authenticated health endpoint failed.');

  const preflight = await fetch(`${base}/api/xiaozhi/conversations`, {
    method: 'OPTIONS', headers: { Origin: allowedOrigin, 'Access-Control-Request-Method': 'GET' },
  });
  assert(preflight.status === 204 && preflight.headers.get('access-control-allow-origin') === allowedOrigin, 'Allowed Firebase CORS preflight failed.');

  const denied = await fetch(`${base}/api/ingest/events`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer wrong-token' },
    body: JSON.stringify({ deviceId: 'device-a', events: [] }),
  });
  assert(denied.status === 401, 'Ingest should reject an invalid token.');

  const mismatch = await fetch(`${base}/api/ingest/events`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokens['device-a']}` },
    body: JSON.stringify({ deviceId: 'device-b', events: [{ type: 'conversation_started', conversationId: 'x' }] }),
  });
  assert(mismatch.status === 403, 'Per-device token should reject a mismatched device ID.');

  const now = new Date().toISOString();
  const sharedConversationId = `shared-session-${Date.now()}`;
  const makeEvents = (deviceId, suffix, latency) => [
    { eventId: `${suffix}-start`, type: 'conversation_started', conversationId: sharedConversationId, timestamp: now },
    { eventId: `${suffix}-user`, type: 'user_transcript', conversationId: sharedConversationId, text: `Hello from ${deviceId}`, timestamp: now },
    { eventId: `${suffix}-assistant`, type: 'assistant_transcript', conversationId: sharedConversationId, text: `Reply to ${deviceId}`, timestamp: now },
    { eventId: `${suffix}-complete`, type: 'turn_complete', conversationId: sharedConversationId, latencyMs: latency, timestamp: now },
  ];
  for (const [deviceId, latency] of [['device-a', 850], ['device-b', 950]]) {
    const response = await fetch(`${base}/api/ingest/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokens[deviceId]}` },
      body: JSON.stringify({ deviceId, deviceName: `Test ${deviceId}`, events: makeEvents(deviceId, deviceId, latency) }),
    });
    assert(response.status === 202, `Valid event batch from ${deviceId} was not accepted.`);
    const result = await json(response);
    assert(result.accepted === 4 && result.duplicates === 0, 'Unexpected accepted/duplicate counts.');
  }


  const queued = await fetch(`${base}/api/xiaozhi/commands`, {
    method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ deviceId: 'device-a', text: 'Please report your status.' }),
  });
  assert(queued.status === 202, 'Studio command enqueue failed.');
  const queuedBody = await json(queued);
  assert(queuedBody.command?.status === 'queued', 'Queued command did not return a queued status.');
  const poll = await fetch(`${base}/api/xiaozhi/device/commands/next`, {
    headers: { Authorization: `Bearer ${tokens['device-a']}` },
  });
  const polled = await json(poll);
  assert(poll.ok && polled.command?.id === queuedBody.command.id && polled.command.status === 'delivered', 'Per-device command poll failed.');
  const wrongDevicePoll = await fetch(`${base}/api/xiaozhi/device/commands/next`, {
    headers: { Authorization: `Bearer ${tokens['device-b']}` },
  });
  assert(wrongDevicePoll.ok && (await json(wrongDevicePoll)).command === null, "A device received another device command.");
  const ack = await fetch(`${base}/api/xiaozhi/device/commands/ack`, {
    method: 'POST', headers: { Authorization: `Bearer ${tokens['device-a']}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ commandId: queuedBody.command.id, status: 'completed', result: 'Status reported.' }),
  });
  assert(ack.ok && (await json(ack)).ok, 'Device command acknowledgement failed.');

  // Add older records to prove the time filters are not all-time aliases.
  const historicalEvents = [
    { eventId: 'historic-10d-user', type: 'user_transcript', conversationId: 'historic-10d', text: 'Older user message', timestamp: new Date(Date.now() - 10 * 86400000).toISOString() },
    { eventId: 'historic-45d-assistant', type: 'assistant_transcript', conversationId: 'historic-45d', text: 'Older assistant reply', timestamp: new Date(Date.now() - 45 * 86400000).toISOString() },
  ];
  const historicalResponse = await fetch(`${base}/api/ingest/events`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokens['device-a']}` },
    body: JSON.stringify({ deviceId: 'device-a', events: historicalEvents }),
  });
  assert(historicalResponse.status === 202 && (await json(historicalResponse)).accepted === 2, 'Historical metric fixtures were not accepted.');

  const duplicate = await fetch(`${base}/api/ingest/events`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokens['device-a']}` },
    body: JSON.stringify({ deviceId: 'device-a', events: makeEvents('device-a', 'device-a', 850) }),
  });
  const duplicateResult = await json(duplicate);
  assert(duplicate.status === 202 && duplicateResult.accepted === 0 && duplicateResult.duplicates === 4, 'Duplicate event IDs were not safely ignored.');

  const invalid = await fetch(`${base}/api/ingest/events`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokens['device-a']}` },
    body: JSON.stringify({ deviceId: 'device-a', events: [{ type: 'turn_complete', conversationId: 'bad', latencyMs: -1 }] }),
  });
  assert(invalid.status === 400, 'Invalid latency should be rejected.');

  const firstPageResponse = await fetch(`${base}/api/xiaozhi/conversations?limit=1&offset=0`, { headers: auth });
  const firstPage = await json(firstPageResponse);
  const secondPage = await json(await fetch(`${base}/api/xiaozhi/conversations?limit=1&offset=1`, { headers: auth }));
  const finalPage = await json(await fetch(`${base}/api/xiaozhi/conversations?limit=1&offset=3`, { headers: auth }));
  assert(firstPageResponse.ok && firstPage.total === 4 && firstPage.conversations.length === 1 && firstPage.hasMore, 'Conversation page 1 failed.');
  assert(secondPage.conversations.length === 1 && secondPage.offset === 1 && secondPage.hasMore, 'Conversation page 2 failed.');
  assert(finalPage.conversations.length === 1 && finalPage.offset === 3 && !finalPage.hasMore, 'Final conversation page failed.');
  assert(firstPage.conversations[0].id !== secondPage.conversations[0].id, 'Same session IDs on different devices were incorrectly merged.');

  const expectedCounts = {
    '24h': { users: 2, assistants: 2, conversations: 2 },
    '7d': { users: 2, assistants: 2, conversations: 2 },
    '30d': { users: 3, assistants: 2, conversations: 3 },
    all: { users: 3, assistants: 3, conversations: 4 },
  };
  for (const range of ['24h', '7d', '30d', 'all']) {
    const response = await fetch(`${base}/api/xiaozhi/metrics?range=${range}`, { headers: auth });
    const metrics = await json(response);
    const expected = expectedCounts[range];
    assert(response.ok, `Metrics ${range} request failed.`);
    assert(metrics.userMessages === expected.users && metrics.assistantMessages === expected.assistants, `Metrics ${range} transcript counts are wrong.`);
    assert(metrics.conversationCount === expected.conversations && metrics.measuredTurns === 2, `Metrics ${range} conversation/turn counts are wrong.`);
    assert(metrics.avgResponseMs === 900 && metrics.p95ResponseMs === 950, `Metrics ${range} latency calculations are wrong.`);
    assert(Array.isArray(metrics.daily) && metrics.daily.length > 0, `Metrics ${range} chart data is missing.`);
  }

  await stopServer();
  await startServer();
  const persisted = await json(await fetch(`${base}/api/xiaozhi/metrics?range=all`, { headers: auth }));
  assert(persisted.userMessages === 3 && persisted.assistantMessages === 3 && persisted.conversationCount === 4, 'XiaoZhi events did not persist after server restart.');

  console.log('✓ Authenticated browser API and health');
  console.log('✓ Allowed Firebase CORS preflight');
  console.log('✓ Ingest authentication and per-device isolation');
  console.log('✓ Event validation and duplicate suppression');
  console.log('✓ Conversation grouping, same-ID device isolation, and pagination');
  console.log('✓ Metrics 24h / 7d / 30d / all, averages, and p95');
  console.log('✓ Conversation and metrics data persistence across restart');
  console.log('✓ Per-device command queue, polling isolation, and acknowledgement');
  console.log('\nXiaoZhi Conversations/Metrics integration tests passed.');
} catch (error) {
  console.error(`\nXiaoZhi integration test failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  await stopServer();
  await rm(dataDir, { recursive: true, force: true });
}
