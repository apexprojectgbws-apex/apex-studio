import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { config, ROOT } from './src/config.js';
import { getState, readState, updateState, createId, logActivity, checkDueReminders } from './src/store.js';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { chat, testConnection } from './src/assistant.js';
import { transcribeAudio } from './src/transcribe.js';
import { synthesize, ttsStatus, warmUpTts, stopTts } from './src/tts.js';
import { ensureVoices } from './src/voicesetup.js';
import { handlePublic, handleAuthed } from './src/extras.js';
import { handleMcpRequest } from './src/mcp.js';
import { queueDeviceCommand } from './src/devices.js';

const PUBLIC_DIR = path.join(ROOT, 'public');
const APP_VERSION = (() => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version || '1.4.12'; } catch { return '1.4.12'; } })();
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.ttf': 'font/ttf', '.otf': 'font/otf', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8',
};

function sendJson(response, status, data) {
  const body = JSON.stringify(data);
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex' });
  response.end(body);
}

async function readJson(request, limit = config.maxRequestBytes) {
  const chunks = [];
  let total = 0;
  for await (const chunk of request) {
    total += chunk.length;
    if (total > limit) throw Object.assign(new Error('Request body is too large.'), { status: 413 });
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw Object.assign(new Error('Request body must be valid JSON.'), { status: 400 }); }
}

async function readBuffer(request, limit) {
  const chunks = [];
  let total = 0;
  for await (const chunk of request) {
    total += chunk.length;
    if (total > limit) throw Object.assign(new Error('That recording is too large. Try a shorter one.'), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function cleanText(value, max = 5000) { return String(value ?? '').trim().slice(0, max); }
function ensureObject(value) { return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; }
function notFound(response, message = 'This item was not found.') { sendJson(response, 404, { error: message }); }
function badRequest(response, message) { sendJson(response, 400, { error: message }); }

const XIAOZHI_EVENT_TYPES = new Set([
  'conversation_started', 'conversation_ended', 'user_transcript', 'assistant_transcript',
  'turn_complete', 'metric', 'memory_saved', 'memory_updated', 'memory_deleted', 'error',
]);
const XIAOZHI_EVENT_ALIASES = {
  user_message: 'user_transcript', recognized_text: 'user_transcript', stt_result: 'user_transcript',
  assistant_message: 'assistant_transcript', response_text: 'assistant_transcript', tts_text: 'assistant_transcript',
  response_complete: 'turn_complete', turn_finished: 'turn_complete',
  memory_created: 'memory_saved', memory_removed: 'memory_deleted',
};

function parseTimestamp(value) {
  if (value === undefined || value === null || value === '') return new Date().toISOString();
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) throw Object.assign(new Error('Each event timestamp must be a valid date.'), { status: 400 });
  return parsed.toISOString();
}

function normalizeXiaoZhiEvent(raw, defaults = {}) {
  const event = ensureObject(raw);
  let type = cleanText(event.type || event.eventType || event.event_type, 60).toLowerCase();
  type = XIAOZHI_EVENT_ALIASES[type] || type;
  if (!XIAOZHI_EVENT_TYPES.has(type)) {
    throw Object.assign(new Error(`Unsupported XiaoZhi event type: ${type || '(missing)'}.`), { status: 400 });
  }
  const deviceId = cleanText(event.deviceId || event.device_id || defaults.deviceId, 120) || 'xiaozhi-device';
  const deviceName = cleanText(event.deviceName || event.device_name || defaults.deviceName, 100) || 'XiaoZhi device';
  const at = parseTimestamp(event.timestamp || event.at || event.createdAt || event.created_at);
  const conversationId = cleanText(event.conversationId || event.conversation_id || event.sessionId || event.session_id || event.dialogueId || event.dialogue_id, 180);
  if (['user_transcript', 'assistant_transcript', 'turn_complete', 'conversation_started', 'conversation_ended'].includes(type) && !conversationId) {
    throw Object.assign(new Error(`A conversationId (or sessionId) is required for ${type} events.`), { status: 400 });
  }
  const text = cleanText(event.text ?? event.content ?? event.message ?? event.transcript ?? event.memory, 4000);
  const rawLatency = event.latencyMs ?? event.latency_ms ?? event.responseMs ?? event.response_ms ?? event.durationMs ?? event.duration_ms;
  const latencyMs = rawLatency === undefined || rawLatency === null || rawLatency === '' ? null : Number(rawLatency);
  if (latencyMs !== null && (!Number.isFinite(latencyMs) || latencyMs < 0 || latencyMs > 3600000)) {
    throw Object.assign(new Error('latencyMs must be a number between 0 and 3600000.'), { status: 400 });
  }
  const metricValueRaw = event.metricValue ?? event.metric_value ?? event.value;
  const metricValue = metricValueRaw === undefined || metricValueRaw === null || metricValueRaw === '' ? null : Number(metricValueRaw);
  if (metricValue !== null && !Number.isFinite(metricValue)) {
    throw Object.assign(new Error('Metric value must be a finite number.'), { status: 400 });
  }
  const stage = (...values) => {
    const raw = values.find((value) => value !== undefined && value !== null && value !== '');
    if (raw === undefined) return null;
    const number = Number(raw);
    if (!Number.isFinite(number) || number < 0 || number > 3600000) throw Object.assign(new Error('Stage timings (sttMs, llmMs, ttsMs) must be numbers between 0 and 3600000.'), { status: 400 });
    return number;
  };
  const sttMs = stage(event.sttMs, event.stt_ms);
  const llmMs = stage(event.llmMs, event.llm_ms);
  const ttsMs = stage(event.ttsMs, event.tts_ms);
  const memoryId = cleanText(event.memoryId || event.memory_id || event.id, 180) || null;
  const sourceEventId = cleanText(event.eventId || event.event_id, 180) || null;
  if (['user_transcript', 'assistant_transcript'].includes(type) && !text) {
    throw Object.assign(new Error(`A non-empty text value is required for ${type} events.`), { status: 400 });
  }
  if (['memory_saved', 'memory_updated'].includes(type) && !text) {
    throw Object.assign(new Error(`A non-empty text value is required for ${type} events.`), { status: 400 });
  }
  if (['memory_updated', 'memory_deleted'].includes(type) && !memoryId) {
    throw Object.assign(new Error(`A stable memoryId is required for ${type} events.`), { status: 400 });
  }
  const role = type === 'user_transcript' ? 'user' : type === 'assistant_transcript' ? 'assistant' : null;
  return {
    id: createId(), sourceEventId, source: 'xiaozhi', type, role, text,
    deviceId, deviceName, conversationId: conversationId || null, memoryId,
    timestamp: at, receivedAt: new Date().toISOString(), latencyMs, sttMs, llmMs, ttsMs,
    metricName: cleanText(event.metricName || event.metric_name || event.name, 100) || null,
    metricValue,
    metricUnit: cleanText(event.metricUnit || event.metric_unit || event.unit, 40) || null,
  };
}

function getXiaoZhiRangeStart(range) {
  const now = Date.now();
  if (range === '24h') return now - 24 * 60 * 60 * 1000;
  if (range === '30d') return now - 30 * 24 * 60 * 60 * 1000;
  if (range === 'all') return 0;
  return now - 7 * 24 * 60 * 60 * 1000;
}

function buildXiaoZhiMetrics(events, range) {
  const start = getXiaoZhiRangeStart(range);
  const filtered = events.filter((event) => new Date(event.timestamp).getTime() >= start);
  const users = filtered.filter((event) => event.type === 'user_transcript');
  const assistants = filtered.filter((event) => event.type === 'assistant_transcript');
  const latencies = filtered.filter((event) => event.type === 'turn_complete').map((event) => event.latencyMs).filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  // Conversation IDs are generated by individual XiaoZhi sessions and may collide
  // across devices. Treat the pair (deviceId, conversationId) as the identity.
  const conversations = new Set(filtered
    .filter((event) => event.conversationId)
    .map((event) => `${event.deviceId || 'xiaozhi-device'}\u0000${event.conversationId}`));
  // Per-stage timings arrive either on turn_complete events (sttMs / llmMs / ttsMs) or as
  // metric events named stt_ms / llm_ms / tts_ms.
  const stageAverage = (field, metricName) => {
    const values = filtered.map((event) => Number.isFinite(event[field]) ? event[field] : (event.type === 'metric' && event.metricName === metricName && Number.isFinite(event.metricValue) ? event.metricValue : null)).filter((value) => value !== null);
    return { avg: values.length ? Math.round(values.reduce((sum, value) => sum + value, 0) / values.length) : null, count: values.length };
  };
  const stt = stageAverage('sttMs', 'stt_ms');
  const llm = stageAverage('llmMs', 'llm_ms');
  const tts = stageAverage('ttsMs', 'tts_ms');
  const dayCount = range === '24h' ? 24 : range === '30d' ? 30 : range === 'all' ? 14 : 7;
  const bucketMs = range === '24h' ? 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
  const daily = Array.from({ length: dayCount }, (_, index) => {
    const from = Date.now() - (dayCount - index - 1) * bucketMs;
    const bucketStart = range === '24h' ? Math.floor(from / bucketMs) * bucketMs : new Date(new Date(from).setHours(0, 0, 0, 0)).getTime();
    const bucketEnd = bucketStart + bucketMs;
    const count = filtered.filter((event) => {
      const time = new Date(event.timestamp).getTime();
      return time >= bucketStart && time < bucketEnd && ['user_transcript', 'assistant_transcript'].includes(event.type);
    }).length;
    return { label: new Date(bucketStart).toISOString(), messages: count };
  });
  return {
    range, eventCount: filtered.length, userMessages: users.length, assistantMessages: assistants.length,
    messageCount: users.length + assistants.length, conversationCount: conversations.size,
    chartWindow: range === 'all' ? '14d' : range,
    avgResponseMs: latencies.length ? Math.round(latencies.reduce((sum, value) => sum + value, 0) / latencies.length) : null,
    p95ResponseMs: latencies.length ? latencies[Math.min(latencies.length - 1, Math.ceil(latencies.length * 0.95) - 1)] : null,
    measuredTurns: latencies.length,
    stages: { stt, llm, tts },
    memoryEvents: filtered.filter((event) => ['memory_saved', 'memory_updated', 'memory_deleted'].includes(event.type)).length,
    errorEvents: filtered.filter((event) => event.type === 'error').length,
    lastEventAt: filtered.length ? filtered.reduce((latest, event) => event.timestamp > latest ? event.timestamp : latest, filtered[0].timestamp) : null,
    daily,
  };
}


async function handleXiaoZhiDeviceCommand(request, response, url) {
  if (!config.xiaozhiIngestToken && !config.xiaozhiDeviceTokens.length) return sendJson(response, 503, { error: 'XiaoZhi device tokens are not configured.' });
  if (!deviceAuth(request)) return sendJson(response, 401, { error: 'A valid device bearer token is required.' });
  const bearer = bearerToken(request);
  const credential = config.xiaozhiDeviceTokens.find((entry) => safeEqual(bearer, entry.token));
  if (!credential) return sendJson(response, 403, { error: 'Command polling requires a per-device token, not a shared ingest token.' });
  if (request.method === 'GET' && url.pathname.endsWith('/next')) {
    let command = null;
    await updateState((draft) => {
      draft.xiaozhiCommands ||= [];
      const now = Date.now();
      draft.xiaozhiCommands = draft.xiaozhiCommands.filter((item) => item.status !== 'queued' || new Date(item.expiresAt).getTime() > now);
      command = draft.xiaozhiCommands.find((item) => item.deviceId === credential.deviceId && item.status === 'queued') || null;
      if (command) { command.status = 'delivered'; command.deliveredAt = new Date().toISOString(); }
    });
    return sendJson(response, 200, { command });
  }
  if (request.method === 'POST' && url.pathname.endsWith('/ack')) {
    const body = ensureObject(await readJson(request));
    const commandId = cleanText(body.commandId || body.id, 120);
    const status = body.status === 'failed' ? 'failed' : 'completed';
    if (!commandId) return badRequest(response, 'commandId is required.');
    let found = false;
    await updateState((draft) => {
      draft.xiaozhiCommands ||= [];
      const command = draft.xiaozhiCommands.find((item) => item.id === commandId && item.deviceId === credential.deviceId);
      if (command) { command.status = status; command.completedAt = new Date().toISOString(); command.result = cleanText(body.result, 500) || null; found = true; }
    });
    return found ? sendJson(response, 200, { ok: true }) : sendJson(response, 404, { error: 'Command not found for this device.' });
  }
  return sendJson(response, 405, { error: 'Method not allowed.' });
}

async function handleApi(request, response, url) {
  const method = request.method || 'GET';
  const pathname = url.pathname;
  if (method === 'POST' && pathname === '/api/auth/login') {
    if (!config.accessPassword) return sendJson(response, 409, { error: 'Password protection is not enabled on this APEX server.' });
    const body = ensureObject(await readJson(request));
    const password = String(body.password || '');
    if (!safeEqual(password, config.accessPassword)) return sendJson(response, 401, { error: 'Incorrect password. Please try again.' });
    const deviceId = cleanText(body.deviceId, 100);
    if (!/^[a-zA-Z0-9_-]{12,100}$/.test(deviceId)) return badRequest(response, 'This browser could not identify the device. Refresh and try again.');
    const token = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const now = new Date().toISOString();
    const device = {
      id: deviceId, tokenHash, name: cleanText(body.deviceName, 80) || 'Unknown device',
      type: ['desktop','mobile','tablet'].includes(body.deviceType) ? body.deviceType : 'desktop',
      browser: cleanText(body.browser, 80) || 'Browser', platform: cleanText(body.platform, 80) || 'Unknown platform',
      userAgent: cleanText(request.headers['user-agent'], 300), loggedInAt: now, lastSeenAt: now,
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
      ipHint: clientIp(request).slice(0, 80),
    };
    await updateState((draft) => {
      const previous = (draft.devices || []).find((item) => item.id === deviceId);
      if (previous?.installRequest) device.installRequest = previous.installRequest;
      draft.devices = (draft.devices || []).filter((item) => item.id !== deviceId);
      draft.devices.unshift(device);
      draft.devices = draft.devices.slice(0, 100);
    });
    return sendJson(response, 200, { token, device: { ...device, tokenHash: undefined, ipHint: undefined, userAgent: undefined } });
  }
  if (method === 'GET' && pathname === '/api/health') {
    return sendJson(response, 200, {
      status: 'online', aiConfigured: Boolean(config.apiKey), demoMode: !config.apiKey && config.demoMode,
      model: readState().settings.model || config.model, reasoningEffort: readState().settings.reasoningEffort || config.reasoningEffort,
      app: 'APEX Studio', version: APP_VERSION, host: config.host, port: config.port,
      api: config.apiKey ? 'connected-by-configuration' : 'not-configured',
      xiaozhiIngestConfigured: Boolean(config.xiaozhiIngestToken || config.xiaozhiDeviceTokens.length),
      mcp: { path: '/mcp', tokenRequired: Boolean(config.mcpToken) },
      liveInfo: true, searchProvider: config.tavilyApiKey ? 'tavily+free' : 'free',
      tts: ttsStatus(readState().settings.voiceGender),
    });
  }

  if (method === 'POST' && pathname === '/api/xiaozhi/commands') {
    const body = ensureObject(await readJson(request));
    const deviceId = cleanText(body.deviceId || body.device_id, 120);
    const text = cleanText(body.text || body.command, 1000);
    if (!deviceId) return badRequest(response, 'deviceId is required.');
    if (!text) return badRequest(response, 'Command text is required.');
    const command = await queueDeviceCommand(deviceId, text);
    return sendJson(response, 202, { ok: true, command });
  }
  if (method === 'GET' && pathname === '/api/xiaozhi/commands') {
    const deviceId = cleanText(url.searchParams.get('deviceId'), 120);
    const commands = (readState().xiaozhiCommands || []).filter((item) => (!deviceId || item.deviceId === deviceId));
    return sendJson(response, 200, { commands: commands.slice(-100).reverse() });
  }
  if (method === 'GET' && pathname === '/api/xiaozhi/status') {
    const current = readState();
    return sendJson(response, 200, {
      configured: Boolean(config.xiaozhiIngestToken || config.xiaozhiDeviceTokens.length),
      authMode: config.xiaozhiDeviceTokens.length ? 'per-device' : config.xiaozhiIngestToken ? 'shared' : 'not-configured',
      deviceCount: (current.xiaozhiDevices || []).length,
      eventCount: (current.xiaozhiEvents || []).length,
      memoryCount: (current.xiaozhiMemories || []).length,
      lastEventAt: (current.xiaozhiEvents || []).reduce((latest, event) => !latest || event.timestamp > latest ? event.timestamp : latest, null),
    });
  }
  if (method === 'GET' && pathname === '/api/xiaozhi/conversations') {
    const events = readState().xiaozhiEvents || [];
    const grouped = new Map();
    for (const event of events) {
      if (!event.conversationId) continue;
      const deviceId = event.deviceId || 'xiaozhi-device';
      const key = `${deviceId}\u0000${event.conversationId}`;
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key).push(event);
    }
    const conversations = [...grouped.entries()].map(([key, items]) => {
      items.sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
      const messages = items.filter((item) => ['user_transcript', 'assistant_transcript'].includes(item.type) && item.text).map((item) => ({
        id: item.id, role: item.role, text: item.text, timestamp: item.timestamp,
      }));
      const latencies = items.map((item) => item.latencyMs).filter((value) => Number.isFinite(value));
      const deviceId = items.at(-1)?.deviceId || 'xiaozhi-device';
      const conversationId = items.at(-1)?.conversationId || key.split('\u0000').at(-1);
      return {
        // A composite ID prevents collisions when two devices reuse a session ID.
        id: `${deviceId}::${conversationId}`, conversationId,
        deviceId, deviceName: items.at(-1)?.deviceName || 'XiaoZhi device',
        startedAt: items[0]?.timestamp || null, updatedAt: items.at(-1)?.timestamp || null,
        eventCount: items.length, messageCount: messages.length,
        userMessages: messages.filter((message) => message.role === 'user').length,
        assistantMessages: messages.filter((message) => message.role === 'assistant').length,
        avgResponseMs: latencies.length ? Math.round(latencies.reduce((sum, value) => sum + value, 0) / latencies.length) : null,
        preview: messages.at(-1)?.text || 'Conversation event', messages: messages.slice(-150),
      };
    }).sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0));
    const limit = Math.min(100, Math.max(1, Number.parseInt(url.searchParams.get('limit') || '50', 10) || 50));
    const offset = Math.max(0, Number.parseInt(url.searchParams.get('offset') || '0', 10) || 0);
    const page = conversations.slice(offset, offset + limit);
    return sendJson(response, 200, {
      conversations: page, total: conversations.length, retainedEvents: events.length,
      limit, offset, hasMore: offset + page.length < conversations.length,
    });
  }
  if (method === 'GET' && pathname === '/api/xiaozhi/metrics') {
    const requested = url.searchParams.get('range') || '7d';
    const range = ['24h', '7d', '30d', 'all'].includes(requested) ? requested : '7d';
    return sendJson(response, 200, buildXiaoZhiMetrics(readState().xiaozhiEvents || [], range));
  }
  if (method === 'GET' && pathname === '/api/xiaozhi/memories') {
    const memories = (readState().xiaozhiMemories || []).slice().sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt));
    return sendJson(response, 200, { memories, total: memories.length });
  }

  if (method === 'GET' && pathname === '/api/devices') {
    const current = request.apexDeviceId;
    const devices = (readState().devices || []).filter((item) => !item.expiresAt || new Date(item.expiresAt).getTime() > Date.now()).map(({ tokenHash, userAgent, ipHint, ...device }) => ({ ...device, current: device.id === current }));
    return sendJson(response, 200, { devices, currentDeviceId: current || null, passwordProtection: Boolean(config.accessPassword) });
  }
  // Install requests: one signed-in device asks another signed-in device to show an "Install APEX" prompt.
  // A website cannot install an app onto another device by itself, so the request is delivered the next
  // time APEX Studio is open on the target device (it polls GET /api/install-request).
  const installRequestMatch = pathname.match(/^\/api\/devices\/([^/]+)\/install-request$/);
  if (installRequestMatch && (method === 'POST' || method === 'DELETE')) {
    if (!config.accessPassword) return sendJson(response, 409, { error: 'Turn on password protection to register devices before sending install requests.' });
    const targetId = decodeURIComponent(installRequestMatch[1]);
    const sender = request.apexDeviceId;
    const senderName = (readState().devices || []).find((item) => item.id === sender)?.name || 'Another device';
    let outcome = 'missing';
    await updateState((draft) => {
      const target = (draft.devices || []).find((item) => item.id === targetId && (!item.expiresAt || new Date(item.expiresAt).getTime() > Date.now()));
      if (!target) return;
      if (method === 'DELETE') { delete target.installRequest; outcome = 'cancelled'; return; }
      if (target.id === sender) { outcome = 'self'; return; }
      target.installRequest = { id: crypto.randomUUID(), requestedAt: new Date().toISOString(), requestedBy: cleanText(senderName, 80) };
      outcome = 'sent';
    });
    if (outcome === 'missing') return notFound(response, 'That device is no longer signed in.');
    if (outcome === 'self') return badRequest(response, 'This is the device you are using. Use "Install on this device" instead.');
    return sendJson(response, 200, { ok: true, status: outcome });
  }
  if (method === 'GET' && pathname === '/api/install-request') {
    const me = (readState().devices || []).find((item) => item.id === request.apexDeviceId);
    const pending = me?.installRequest;
    const fresh = pending && Date.now() - new Date(pending.requestedAt).getTime() < 7 * 24 * 60 * 60 * 1000;
    return sendJson(response, 200, { request: fresh ? pending : null });
  }
  if (method === 'POST' && pathname === '/api/install-request/ack') {
    const id = request.apexDeviceId;
    if (id) await updateState((draft) => { const me = (draft.devices || []).find((item) => item.id === id); if (me) delete me.installRequest; });
    return sendJson(response, 200, { ok: true });
  }
  if (method === 'DELETE' && pathname.startsWith('/api/devices/')) {
    const id = decodeURIComponent(pathname.slice('/api/devices/'.length));
    let removed = false;
    await updateState((draft) => { const before = draft.devices || []; draft.devices = before.filter((item) => item.id !== id); removed = before.length !== draft.devices.length; });
    if (!removed) return notFound(response, 'Device session not found or already signed out.');
    return sendJson(response, 200, { ok: true });
  }
  if (method === 'POST' && pathname === '/api/auth/logout') {
    const id = request.apexDeviceId;
    if (id) await updateState((draft) => { draft.devices = (draft.devices || []).filter((item) => item.id !== id); });
    return sendJson(response, 200, { ok: true });
  }
  if (method === 'GET' && pathname === '/api/state') {
    // The UI fetches this endpoint frequently. getState() leaves out the large voice archive,
    // which has its own paged APIs; the small device list is dropped too.
    const workspace = getState();
    delete workspace.xiaozhiDevices;
    return sendJson(response, 200, workspace);
  }
  if (method === 'GET' && pathname === '/api/activity') return sendJson(response, 200, { activity: readState().activity });

  if (method === 'PATCH' && pathname === '/api/settings') {
    const body = ensureObject(await readJson(request));
    const allowedEfforts = ['low', 'medium', 'high'];
    const models = ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b'];
    let next;
    await updateState((draft) => {
      if (typeof body.model === 'string' && /^[a-zA-Z0-9._/-]{2,100}$/.test(body.model)) draft.settings.model = body.model;
      if (allowedEfforts.includes(body.reasoningEffort)) draft.settings.reasoningEffort = body.reasoningEffort;
      if (typeof body.memoryEnabled === 'boolean') draft.settings.memoryEnabled = body.memoryEnabled;
      if (['male', 'female'].includes(body.voiceGender)) draft.settings.voiceGender = body.voiceGender;
      next = draft.settings;
    });
    logActivity('settings', 'Workspace settings updated.');
    return sendJson(response, 200, { settings: next, knownModels: models });
  }

  if (method === 'POST' && pathname === '/api/test-ai') {
    try {
      const result = await testConnection(getState().settings);
      return sendJson(response, 200, result);
    } catch (error) {
      return sendJson(response, 502, { error: error.message || 'AI connection test failed.' });
    }
  }

  if (method === 'POST' && pathname === '/api/transcribe') {
    const audio = await readBuffer(request, 10 * 1024 * 1024);
    try {
      const result = await transcribeAudio({ audio, contentType: request.headers['content-type'], language: (url.searchParams.get('language') || '').toLowerCase() || (['en', 'hi'].includes(readState().settings.voice?.language) ? readState().settings.voice.language : '') });
      return sendJson(response, 200, result);
    } catch (error) {
      return sendJson(response, error.status || 502, { error: error.message || 'Voice transcription failed.' });
    }
  }

  // Spoken replies: the browser sends a short sentence, Piper turns it into a WAV file.
  if (method === 'POST' && pathname === '/api/tts') {
    const body = ensureObject(await readJson(request, 64 * 1024));
    try {
      const audio = await synthesize(body.text, { gender: readState().settings.voiceGender });
      response.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': audio.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      return response.end(audio);
    } catch (error) {
      if (error.voiceMissing) void ensureVoices(); // fetch the missing voice in the background
      return sendJson(response, error.status || 502, { error: error.message || 'Could not create the spoken reply.' });
    }
  }

  if (method === 'POST' && pathname === '/api/chat') {
    const body = ensureObject(await readJson(request));
    try {
      const result = await chat({ messages: body.messages, settings: getState().settings, voice: body.voice === true, language: body.language === 'hi' || body.language === 'en' ? body.language : '' });
      return sendJson(response, 200, result);
    } catch (error) {
      return sendJson(response, 502, { error: error.message || 'The assistant request failed.' });
    }
  }

  const taskMatch = pathname.match(/^\/api\/tasks(?:\/([^/]+))?$/);
  if (taskMatch) {
    const id = taskMatch[1] ? decodeURIComponent(taskMatch[1]) : null;
    if (method === 'POST' && !id) {
      const body = ensureObject(await readJson(request));
      const title = cleanText(body.title, 160);
      if (!title) return badRequest(response, 'Enter a task title.');
      const dueDate = body.dueAt ? new Date(body.dueAt) : null;
      if (body.dueAt && Number.isNaN(dueDate.getTime())) return badRequest(response, 'Choose a valid task due date.');
      const now = new Date().toISOString();
      const item = { id: createId(), title, description: cleanText(body.description, 1000), priority: ['low', 'medium', 'high'].includes(body.priority) ? body.priority : 'medium', status: 'todo', dueAt: dueDate ? dueDate.toISOString() : null, sample: false, createdAt: now, updatedAt: now };
      await updateState((draft) => { draft.tasks.unshift(item); });
      logActivity('task', `Task created: ${title}`);
      return sendJson(response, 201, { item });
    }
    if (method === 'PATCH' && id) {
      const body = ensureObject(await readJson(request));
      let normalizedDueAt = null;
      if (Object.hasOwn(body, 'dueAt') && body.dueAt) {
        const parsedDueAt = new Date(body.dueAt);
        if (Number.isNaN(parsedDueAt.getTime())) return badRequest(response, 'Choose a valid task due date.');
        normalizedDueAt = parsedDueAt.toISOString();
      }
      let item;
      await updateState((draft) => {
        item = draft.tasks.find((entry) => entry.id === id);
        if (!item) return;
        if (typeof body.title === 'string' && body.title.trim()) item.title = cleanText(body.title, 160);
        if (typeof body.description === 'string') item.description = cleanText(body.description, 1000);
        if (['low', 'medium', 'high'].includes(body.priority)) item.priority = body.priority;
        if (['todo', 'in_progress', 'done'].includes(body.status)) item.status = body.status;
        if (Object.hasOwn(body, 'dueAt')) item.dueAt = body.dueAt ? normalizedDueAt : null;
        item.updatedAt = new Date().toISOString();
      });
      if (!item) return notFound(response, 'Task not found.');
      logActivity('task', `Task updated: ${item.title}`);
      return sendJson(response, 200, { item });
    }
    if (method === 'DELETE' && id) {
      let removed = false;
      await updateState((draft) => { const before = draft.tasks.length; draft.tasks = draft.tasks.filter((entry) => entry.id !== id); removed = draft.tasks.length !== before; });
      if (!removed) return notFound(response, 'Task not found.');
      logActivity('task', 'A task was deleted.');
      return sendJson(response, 200, { success: true });
    }
  }

  const reminderMatch = pathname.match(/^\/api\/reminders(?:\/([^/]+))?$/);
  if (reminderMatch) {
    const id = reminderMatch[1] ? decodeURIComponent(reminderMatch[1]) : null;
    if (method === 'POST' && !id) {
      const body = ensureObject(await readJson(request));
      const title = cleanText(body.title, 160);
      const dueAtDate = new Date(body.dueAt);
      if (!title) return badRequest(response, 'Enter a reminder title.');
      if (!body.dueAt || Number.isNaN(dueAtDate.getTime()) || dueAtDate.getTime() <= Date.now()) return badRequest(response, 'Choose a valid time in the future.');
      const now = new Date().toISOString();
      const item = { id: createId(), title, dueAt: dueAtDate.toISOString(), notes: cleanText(body.notes, 1000), status: 'upcoming', notified: false, sample: false, createdAt: now, updatedAt: now };
      await updateState((draft) => { draft.reminders.unshift(item); });
      logActivity('reminder', `Reminder created: ${title}`);
      return sendJson(response, 201, { item });
    }
    if (method === 'PATCH' && id) {
      const body = ensureObject(await readJson(request));
      let item;
      await updateState((draft) => {
        item = draft.reminders.find((entry) => entry.id === id);
        if (!item) return;
        if (body.status === 'complete') item.status = 'complete';
        if (body.status === 'upcoming' && new Date(item.dueAt).getTime() > Date.now()) { item.status = 'upcoming'; item.notified = false; }
        item.updatedAt = new Date().toISOString();
      });
      if (!item) return notFound(response, 'Reminder not found.');
      logActivity('reminder', `Reminder updated: ${item.title}`);
      return sendJson(response, 200, { item });
    }
    if (method === 'DELETE' && id) {
      let removed = false;
      await updateState((draft) => { const before = draft.reminders.length; draft.reminders = draft.reminders.filter((entry) => entry.id !== id); removed = draft.reminders.length !== before; });
      if (!removed) return notFound(response, 'Reminder not found.');
      logActivity('reminder', 'A reminder was deleted.');
      return sendJson(response, 200, { success: true });
    }
  }

  const noteMatch = pathname.match(/^\/api\/notes(?:\/([^/]+))?$/);
  if (noteMatch) {
    const id = noteMatch[1] ? decodeURIComponent(noteMatch[1]) : null;
    if (method === 'POST' && !id) {
      const body = ensureObject(await readJson(request));
      const title = cleanText(body.title, 160); const content = cleanText(body.content, 10000);
      if (!title || !content) return badRequest(response, 'A note needs a title and some content.');
      const now = new Date().toISOString();
      const item = { id: createId(), title, content, tags: Array.isArray(body.tags) ? body.tags.map((tag) => cleanText(tag, 32)).slice(0, 8) : [], sample: false, createdAt: now, updatedAt: now };
      await updateState((draft) => { draft.notes.unshift(item); });
      logActivity('note', `Note created: ${title}`);
      return sendJson(response, 201, { item });
    }
    if (method === 'PATCH' && id) {
      const body = ensureObject(await readJson(request)); let item;
      await updateState((draft) => {
        item = draft.notes.find((entry) => entry.id === id);
        if (!item) return;
        if (typeof body.title === 'string' && body.title.trim()) item.title = cleanText(body.title, 160);
        if (typeof body.content === 'string') item.content = cleanText(body.content, 10000);
        if (Array.isArray(body.tags)) item.tags = body.tags.map((tag) => cleanText(tag, 32)).slice(0, 8);
        item.updatedAt = new Date().toISOString();
      });
      if (!item) return notFound(response, 'Note not found.');
      logActivity('note', `Note updated: ${item.title}`);
      return sendJson(response, 200, { item });
    }
    if (method === 'DELETE' && id) {
      let removed = false;
      await updateState((draft) => { const before = draft.notes.length; draft.notes = draft.notes.filter((entry) => entry.id !== id); removed = draft.notes.length !== before; });
      if (!removed) return notFound(response, 'Note not found.');
      logActivity('note', 'A note was deleted.');
      return sendJson(response, 200, { success: true });
    }
  }

  const memoryMatch = pathname.match(/^\/api\/memories(?:\/([^/]+))?$/);
  if (memoryMatch) {
    const id = memoryMatch[1] ? decodeURIComponent(memoryMatch[1]) : null;
    if (method === 'POST' && !id) {
      const current = readState();
      if (!current.settings.memoryEnabled) return badRequest(response, 'Turn memory on in Settings before saving facts.');
      const body = ensureObject(await readJson(request)); const content = cleanText(body.content, 500);
      if (!content) return badRequest(response, 'Enter a memory.');
      const item = { id: createId(), content, createdAt: new Date().toISOString() };
      await updateState((draft) => { draft.memories.unshift(item); });
      logActivity('memory', 'A memory was saved.');
      return sendJson(response, 201, { item });
    }
    if (method === 'DELETE' && id) {
      let removed = false;
      await updateState((draft) => { const before = draft.memories.length; draft.memories = draft.memories.filter((entry) => entry.id !== id); removed = before !== draft.memories.length; });
      if (!removed) return notFound(response, 'Memory not found.');
      logActivity('memory', 'A saved memory was deleted.');
      return sendJson(response, 200, { success: true });
    }
    if (method === 'DELETE' && !id && url.searchParams.get('all') === 'true') {
      await updateState((draft) => { draft.memories = []; });
      logActivity('memory', 'All saved memories were deleted.');
      return sendJson(response, 200, { success: true });
    }
  }

  if (await handleAuthed(request, response, url, extraHelpers)) return;
  return sendJson(response, 404, { error: 'API route not found.' });
}

function bearerToken(request) {
  const header = String(request.headers.authorization || '');
  return header.startsWith('Bearer ') ? header.slice(7).trim() : String(request.headers['x-apex-ingest-token'] || '').trim();
}
// True when the request carries a valid per-device or shared voice-server token.
function deviceAuth(request) {
  const supplied = bearerToken(request);
  if (!supplied) return false;
  return config.xiaozhiDeviceTokens.some((entry) => safeEqual(supplied, entry.token))
    || Boolean(config.xiaozhiIngestToken && safeEqual(supplied, config.xiaozhiIngestToken));
}
const extraHelpers = { sendJson, readJson, badRequest, deviceAuth };

async function handleXiaoZhiIngest(request, response) {
  if (!config.xiaozhiIngestToken && !config.xiaozhiDeviceTokens.length) {
    return sendJson(response, 503, { error: 'Voice ingest is not configured. Set APEX_VOICE_DEVICE_TOKENS or APEX_VOICE_INGEST_TOKEN and restart APEX Studio.' });
  }
  const header = String(request.headers.authorization || '');
  const supplied = header.startsWith('Bearer ')
    ? header.slice(7).trim()
    : String(request.headers['x-apex-ingest-token'] || '').trim();
  const deviceCredential = supplied ? config.xiaozhiDeviceTokens.find((entry) => safeEqual(supplied, entry.token)) : null;
  const sharedCredentialValid = Boolean(supplied && config.xiaozhiIngestToken && safeEqual(supplied, config.xiaozhiIngestToken));
  if (!deviceCredential && !sharedCredentialValid) {
    return sendJson(response, 401, { error: 'A valid XiaoZhi ingest token is required.' });
  }
  const body = ensureObject(await readJson(request));
  const claimedDeviceId = cleanText(body.deviceId || body.device_id, 120);
  if (deviceCredential && claimedDeviceId && claimedDeviceId !== deviceCredential.deviceId) {
    return sendJson(response, 403, { error: 'This ingest token is not authorised for the supplied deviceId.' });
  }
  const defaults = {
    deviceId: deviceCredential?.deviceId || claimedDeviceId,
    deviceName: cleanText(body.deviceName || body.device_name, 100),
  };
  const suppliedEvents = Array.isArray(body.events) ? body.events : body.event ? [body.event] : [body];
  if (!suppliedEvents.length || suppliedEvents.length > 50) return badRequest(response, 'Send between 1 and 50 events per request.');
  const normalized = suppliedEvents.map((event) => normalizeXiaoZhiEvent(event, defaults));
  if (deviceCredential && normalized.some((event) => event.deviceId !== deviceCredential.deviceId)) {
    return sendJson(response, 403, { error: 'This ingest token can only upload events for its assigned deviceId.' });
  }
  const now = new Date().toISOString();
  let accepted = 0;
  let duplicates = 0;
  await updateState((draft) => {
    draft.xiaozhiEvents ||= [];
    draft.xiaozhiMemories ||= [];
    draft.xiaozhiDevices ||= [];
    const deviceMap = new Map(draft.xiaozhiDevices.map((device) => [device.id, device]));
    const seenSourceIds = new Set(draft.xiaozhiEvents.filter((item) => item.sourceEventId).map((item) => `${item.deviceId}\u0000${item.sourceEventId}`));
    for (const event of normalized) {
      const existingDevice = deviceMap.get(event.deviceId) || { id: event.deviceId, name: event.deviceName, firstSeenAt: now };
      existingDevice.name = event.deviceName;
      existingDevice.lastSeenAt = now;
      deviceMap.set(event.deviceId, existingDevice);
      const dedupeKey = event.sourceEventId ? `${event.deviceId}\u0000${event.sourceEventId}` : '';
      if (dedupeKey && seenSourceIds.has(dedupeKey)) {
        duplicates += 1;
        continue;
      }
      if (dedupeKey) seenSourceIds.add(dedupeKey);
      draft.xiaozhiEvents.push(event);
      accepted += 1;
      if (['memory_saved', 'memory_updated'].includes(event.type) && event.text) {
        if (event.memoryId) draft.xiaozhiMemories = draft.xiaozhiMemories.filter((memory) => memory.sourceMemoryId !== event.memoryId);
        draft.xiaozhiMemories.unshift({
          id: createId(), sourceMemoryId: event.memoryId, content: event.text,
          deviceId: event.deviceId, deviceName: event.deviceName,
          createdAt: event.timestamp, updatedAt: event.timestamp, source: 'xiaozhi',
        });
      }
      if (event.type === 'memory_deleted' && event.memoryId) {
        draft.xiaozhiMemories = draft.xiaozhiMemories.filter((memory) => memory.sourceMemoryId !== event.memoryId);
      }
    }
    draft.xiaozhiDevices = [...deviceMap.values()].slice(-100);
    // Keep a bounded local event window so the JSON store remains manageable.
    draft.xiaozhiEvents = draft.xiaozhiEvents.slice(-10000);
    draft.xiaozhiMemories = draft.xiaozhiMemories.slice(0, 5000);
  });
  if (accepted) logActivity('xiaozhi', `Received ${accepted} voice event${accepted === 1 ? '' : 's'} from ${defaults.deviceName || 'a device'}.`);
  return sendJson(response, 202, { ok: true, accepted, duplicates, receivedAt: now });
}

// Text assets are compressed once (brotli + gzip) and kept in memory until the file changes,
// so repeat visits cost nothing and first loads transfer roughly a quarter of the bytes.
const COMPRESSIBLE = new Set(['.html', '.css', '.js', '.json', '.webmanifest', '.svg', '.txt', '.xml']);
const staticCache = new Map();
async function loadStatic(file) {
  const stat = await fs.promises.stat(file);
  const cached = staticCache.get(file);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) return cached;
  const raw = await fs.promises.readFile(file);
  const ext = path.extname(file).toLowerCase();
  const entry = { mtimeMs: stat.mtimeMs, size: stat.size, raw, br: null, gz: null, etag: `"${crypto.createHash('sha1').update(raw).digest('base64url').slice(0, 20)}"` };
  if (COMPRESSIBLE.has(ext) && raw.length > 1024) {
    entry.br = zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9 } });
    entry.gz = zlib.gzipSync(raw, { level: 9 });
  }
  if (staticCache.size > 200) staticCache.clear();
  staticCache.set(file, entry);
  return entry;
}

async function serveStatic(request, response, url) {
  if (!['GET', 'HEAD'].includes(request.method || 'GET')) return sendJson(response, 405, { error: 'Method not allowed.' });
  let route;
  try { route = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname); }
  catch { return badRequest(response, 'Malformed address.'); }
  if (route.includes('\0')) return badRequest(response, 'Malformed address.');
  // Clean addresses for the policy pages (same as Firebase "cleanUrls"): /privacy and /terms.
  if (route === '/privacy.html' || route === '/terms.html') { response.writeHead(301, { Location: route.slice(0, -5), 'Cache-Control': 'public, max-age=3600' }); return response.end(); }
  if (route === '/privacy' || route === '/terms') route += '.html';
  const resolved = path.resolve(PUBLIC_DIR, `.${route}`);
  if (!resolved.startsWith(PUBLIC_DIR + path.sep) && resolved !== path.join(PUBLIC_DIR, 'index.html')) return sendJson(response, 403, { error: 'Forbidden.' });
  let file = resolved;
  try {
    const stat = await fs.promises.stat(file);
    if (stat.isDirectory()) file = path.join(file, 'index.html');
  } catch {
    // Only extensionless paths are application routes. Missing assets must not
    // silently return index.html with a successful 200 response.
    if (path.extname(route)) return sendJson(response, 404, { error: 'File not found.' });
    // Studio only uses hash routes (/#tasks). Any other path would be a duplicate of the home
    // page (a "soft 404" for search engines), so send it to the one canonical address.
    response.writeHead(301, { Location: '/', 'Cache-Control': 'public, max-age=3600', 'X-Content-Type-Options': 'nosniff' });
    return response.end();
  }
  try {
    const entry = await loadStatic(file);
    const ext = path.extname(file).toLowerCase();
    const noCache = ext === '.html' || path.basename(file) === 'sw.js' || ext === '.webmanifest';
    const headers = {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Cache-Control': noCache ? 'no-cache' : (url.pathname.startsWith('/assets/') ? 'public, max-age=604800' : 'public, max-age=3600'),
      ETag: entry.etag, Vary: 'Accept-Encoding',
    };
    if (request.headers['if-none-match'] === entry.etag) { response.writeHead(304, headers); return response.end(); }
    const accept = String(request.headers['accept-encoding'] || '');
    let body = entry.raw;
    if (entry.br && /\bbr\b/.test(accept)) { body = entry.br; headers['Content-Encoding'] = 'br'; }
    else if (entry.gz && /\bgzip\b/.test(accept)) { body = entry.gz; headers['Content-Encoding'] = 'gzip'; }
    headers['Content-Length'] = body.length;
    response.writeHead(200, headers);
    if (request.method === 'HEAD') response.end(); else response.end(body);
  } catch {
    sendJson(response, 404, { error: 'File not found.' });
  }
}

// ---- Access control (deployment) -------------------------------------------------
// When APEX_ACCESS_PASSWORD is set, every page and API call requires it (browser
// login prompt). This stops strangers from using your Groq quota or reading your data.
const isLoopback = ['127.0.0.1', 'localhost', '::1'].includes(config.host);
if (!isLoopback && !config.accessPassword && !config.allowPublicWithoutPassword) {
  console.error('\n  APEX Studio will not start: it is set to accept outside connections but APEX_ACCESS_PASSWORD is empty.');
  console.error('  Set APEX_ACCESS_PASSWORD to a long password in your hosting dashboard (or .env), then start again.\n');
  process.exit(1);
}
// CORS: lets your Firebase Hosting website (a different address) call this backend.
const allowedOrigins = (process.env.APEX_ALLOWED_ORIGINS || '').split(',').map((v) => v.trim().replace(/\/$/, '')).filter(Boolean);
function isSameOrigin(request) {
  const origin = request.headers.origin;
  if (!origin) return true;
  try { return new URL(origin).host === request.headers.host; } catch { return false; }
}
function applyCors(request, response) {
  const origin = request.headers.origin;
  if (isSameOrigin(request)) return true;
  if (!allowedOrigins.includes(origin)) return false;
  response.setHeader('Access-Control-Allow-Origin', origin);
  response.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,PUT,DELETE,OPTIONS');
  response.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  response.setHeader('Access-Control-Max-Age', '600');
  response.setHeader('Vary', 'Origin');
  return true;
}
function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}
function clientIp(request) {
  return String(request.headers['x-forwarded-for'] || request.socket.remoteAddress || '').split(',')[0].trim();
}
function checkAccess(request, response) {
  if (!config.accessPassword) return true;
  const header = String(request.headers.authorization || '');
  if (header.startsWith('Bearer ')) {
    const supplied = header.slice(7).trim();
    const hash = crypto.createHash('sha256').update(supplied).digest('hex');
    const device = (readState().devices || []).find((item) => item.tokenHash && (!item.expiresAt || new Date(item.expiresAt).getTime() > Date.now()) && safeEqual(item.tokenHash, hash));
    if (device) {
      request.apexDeviceId = device.id;
      if (!device.lastSeenAt || Date.now() - new Date(device.lastSeenAt).getTime() > 60000) {
        void updateState((draft) => { const match = (draft.devices || []).find((item) => item.id === device.id); if (match) match.lastSeenAt = new Date().toISOString(); });
      }
      return true;
    }
  }
  response.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify({ error: 'Sign in required.' }));
  return false;
}
const server = http.createServer(async (request, response) => {
  try {
    const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
    // Unauthenticated, minimal health check for hosting platforms.
    if (url.pathname === '/healthz') { response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); return response.end('ok'); }
    if (!applyCors(request, response)) { response.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' }); return response.end('Origin not allowed.'); }
    if (request.method === 'OPTIONS') { response.writeHead(204); return response.end(); }
    const isLogin = url.pathname === '/api/auth/login' && request.method === 'POST';
    const isStatic = !url.pathname.startsWith('/api/');
    const isXiaoZhiIngest = url.pathname === '/api/ingest/events';
    const isXiaoZhiCommandDevice = url.pathname === '/api/xiaozhi/device/commands/next' || url.pathname === '/api/xiaozhi/device/commands/ack';
    if (isXiaoZhiCommandDevice) {
      await handleXiaoZhiDeviceCommand(request, response, url);
      return;
    }
    if (url.pathname === '/mcp') {
      await handleMcpRequest(request, response, { readBody: (req) => readJson(req, 1000000), send: (status, data) => sendJson(response, status, data) });
      return;
    }
    if (isXiaoZhiIngest) {
      if (request.method !== 'POST') return sendJson(response, 405, { error: 'Method not allowed.' });
      await handleXiaoZhiIngest(request, response);
      return;
    }
    if (await handlePublic(request, response, url, extraHelpers)) return;
    if (!isLogin && !isStatic && !checkAccess(request, response)) return;
    if (url.pathname.startsWith('/api/')) {
      if (!['GET', 'POST', 'PATCH', 'PUT', 'DELETE'].includes(request.method || 'GET')) return sendJson(response, 405, { error: 'Method not allowed.' });
      await handleApi(request, response, url);
    } else {
      await serveStatic(request, response, url);
    }
  } catch (error) {
    console.error('[APEX] Request error:', error.message);
    if (!response.headersSent) sendJson(response, error.status || 500, { error: error.status ? error.message : 'Unexpected server error. Check the terminal for details.' });
    else response.end();
  }
});

server.listen(config.port, config.host, () => {
  console.log('\n  APEX Studio is running');
  console.log(`  Listening on: http://${config.host}:${config.port}`);
  console.log(`  Data folder: ${config.dataDir}`);
  console.log(`  Password protection: ${config.accessPassword ? 'on' : 'off'}`);
  console.log(`  Voice ingest: ${config.xiaozhiDeviceTokens.length ? `per-device (${config.xiaozhiDeviceTokens.length})` : config.xiaozhiIngestToken ? 'shared token' : 'not configured'}`);
  console.log(`  AI mode: ${config.apiKey ? `live (${readState().settings.model || config.model})` : 'demo (no API key configured)'}`);
  const tts = ttsStatus(readState().settings.voiceGender);
  console.log(`  Voice replies: ${!tts.enabled ? 'off (APEX_TTS=false)' : tts.ready && tts.engine !== 'piper' ? `${tts.engine} cloud voice (${tts.voice}${tts.hindiReady ? ` + ${tts.hindiVoice}` : ''})` : tts.ready ? `Piper (${tts.voice}${tts.hindiReady ? ` + ${tts.hindiVoice}` : ''})` : 'browser voice for now (the Piper voices are being set up automatically)'}`);
  console.log(`  MCP tools: http://${config.host === '0.0.0.0' ? 'localhost' : config.host}:${config.port}/mcp (${config.mcpToken ? 'token required' : 'this computer only'})`);
  console.log('  Stop the server with Ctrl+C in this terminal.\n');
  void ensureVoices().then(() => warmUpTts(readState().settings.voiceGender));
});

setInterval(() => { void checkDueReminders(); }, 15000).unref();

process.on('SIGINT', () => { console.log('\nAPEX Studio stopped.'); stopTts(); server.close(() => process.exit(0)); });
process.on('SIGTERM', () => { stopTts(); server.close(() => process.exit(0)); });
