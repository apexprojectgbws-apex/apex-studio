// XiaoZhi (xiaozhi.me) integration.
//
// The XiaoZhi console gives every agent an "MCP endpoint" (an address like wss://api.xiaozhi.me/mcp/?token=...). A tool server
// connects OUT to that address and the agent can then call the server's tools by voice. APEX Studio is such a tool server:
// it connects to the endpoint (no public address or port forwarding needed, it also works from Render) and offers its tools
// (tasks, reminders, notes, memory, weather, web search, time, calculator) plus "apex_ask", which lets the XiaoZhi agent
// ask the full APEX assistant (live search included) a question.
//
// Every call the device makes is written to a small log (state.xzLog) that the XiaoZhi page shows as conversations and
// metrics. A second door, POST /api/ingest/events, accepts events from another program (for example a self-hosted
// xiaozhi-esp32-server plug-in) when APEX_XIAOZHI_INGEST_TOKEN is set.
import crypto from 'node:crypto';
import { config } from './config.js';
import { readState, updateState, createId } from './store.js';
import { openWebSocket } from './wsclient.js';
import { mcpTools, handleMcpMessage } from './mcp.js';
import { executeTool } from './tools.js';
import { chat } from './assistant.js';

const LOG_LIMIT = 300;
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const RESULT_CHARS = 1500;   // spoken answers must stay short
const ASK_TIMEOUT_MS = 40000;
const clip = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const safeEqual = (a, b) => crypto.timingSafeEqual(crypto.createHash('sha256').update(String(a)).digest(), crypto.createHash('sha256').update(String(b)).digest());

// ---- Endpoint ---------------------------------------------------------------------------------------------------------
export function validateEndpoint(value) {
  const text = String(value || '').trim();
  if (!text) return { ok: false, error: 'Paste the MCP endpoint from the XiaoZhi console (it starts with wss://).' };
  let url;
  try { url = new URL(text); } catch { return { ok: false, error: 'That is not a valid address. It should look like wss://api.xiaozhi.me/mcp/?token=...' }; }
  if (url.protocol !== 'wss:' && url.protocol !== 'ws:') return { ok: false, error: 'The address must start with wss:// (or ws://).' };
  if (!url.hostname) return { ok: false, error: 'The address has no host name.' };
  return { ok: true, endpoint: text };
}
export function maskEndpoint(endpoint) {
  try {
    const url = new URL(endpoint);
    const token = url.searchParams.get('token');
    if (token) url.searchParams.set('token', token.length > 8 ? `${token.slice(0, 4)}…${token.slice(-3)}` : '***');
    return decodeURIComponent(url.toString());
  } catch { return ''; }
}
export const currentEndpoint = () => String(readState().xzEndpoint || config.xiaozhiEndpoint || '').trim();

// ---- Tools offered to XiaoZhi ------------------------------------------------------------------------------------------
const ASK_TOOL = {
  name: 'apex_ask',
  description: 'Ask the APEX Studio assistant anything: it answers with live web search, the user\'s tasks, notes and memory. Use it for questions about people, news, facts, or anything the other tools do not cover. Returns a short spoken-style answer.',
  inputSchema: { type: 'object', properties: { question: { type: 'string', description: 'The question or request, in the user\'s words.' } }, required: ['question'] },
};
export const xiaozhiTools = () => [...mcpTools(), ASK_TOOL];

function resultText(output) {
  const text = typeof output === 'string' ? output : JSON.stringify(output);
  return text.length > RESULT_CHARS ? `${text.slice(0, RESULT_CHARS)}…` : text;
}

async function runTool(name, args) {
  if (name === 'apex_ask') {
    const question = clip(args.question, 600);
    if (!question) throw new Error('Tell me what to ask.');
    let timer;
    const answer = await Promise.race([
      chat({ messages: [{ role: 'user', content: question }], settings: readState().settings, voice: true }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('APEX took too long to answer.')), ASK_TIMEOUT_MS); }),
    ]).finally(() => clearTimeout(timer));
    return clip(answer.text, 900) || 'APEX had no answer.';
  }
  return executeTool(name, args);
}

// ---- Log and metrics ---------------------------------------------------------------------------------------------------
export async function recordEvent(event) {
  const item = { id: createId(), at: new Date().toISOString(), ...event };
  await updateState((draft) => {
    if (!Array.isArray(draft.xzLog)) draft.xzLog = [];
    draft.xzLog.unshift(item);
    draft.xzLog = draft.xzLog.slice(0, LOG_LIMIT);
  });
  return item;
}
export function xiaozhiMetrics(log = readState().xzLog || []) {
  const tools = log.filter((item) => item.kind === 'tool');
  const times = tools.map((item) => Number(item.ms)).filter(Number.isFinite).sort((a, b) => a - b);
  const day = Date.now() - 24 * 3600 * 1000;
  const byTool = {};
  for (const item of tools) byTool[item.name] = (byTool[item.name] || 0) + 1;
  return {
    calls: tools.length,
    callsLast24h: tools.filter((item) => Date.parse(item.at) >= day).length,
    errors: tools.filter((item) => item.ok === false).length,
    avgMs: times.length ? Math.round(times.reduce((sum, value) => sum + value, 0) / times.length) : 0,
    p95Ms: times.length ? times[Math.min(times.length - 1, Math.floor(times.length * 0.95))] : 0,
    conversations: log.filter((item) => item.kind === 'conversation').length,
    topTools: Object.entries(byTool).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, count]) => ({ name, count })),
  };
}

// ---- Answering the endpoint -------------------------------------------------------------------------------------------
const ok = (id, result) => ({ jsonrpc: '2.0', id, result });
const fail = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

export async function handleXiaozhiMessage(message) {
  if (!message || typeof message !== 'object' || Array.isArray(message) || typeof message.method !== 'string') return fail(message?.id, -32600, 'Invalid request.');
  const { id, method, params = {} } = message;
  if (id === undefined || id === null) return null; // notifications get no answer
  if (method === 'initialize') {
    const wanted = String(params.protocolVersion || '');
    return ok(id, {
      protocolVersion: PROTOCOLS.includes(wanted) ? wanted : '2024-11-05',
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: 'apex-studio', version: '1.0.0' },
    });
  }
  if (method === 'tools/list') return ok(id, { tools: xiaozhiTools() });
  if (method === 'tools/call') {
    const name = String(params.name || '');
    if (!xiaozhiTools().some((tool) => tool.name === name)) return fail(id, -32601, `Unknown tool: ${name}`);
    const args = params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments) ? params.arguments : {};
    const started = Date.now();
    let text;
    let success = true;
    try { text = resultText(await runTool(name, args)); }
    catch (error) { success = false; text = clip(error?.message || 'The tool failed.', 300); }
    const ms = Date.now() - started;
    void recordEvent({ kind: 'tool', name, ok: success, ms, args: clip(JSON.stringify(args), 240), summary: clip(text, 240) }).catch(() => {});
    if (name === 'apex_ask' && success) void recordEvent({ kind: 'conversation', role: 'user', text: clip(args.question, 300) }).then(() => recordEvent({ kind: 'conversation', role: 'assistant', text: clip(text, 400) })).catch(() => {});
    return ok(id, { content: [{ type: 'text', text }], isError: !success });
  }
  return handleMcpMessage(message); // ping and anything else
}

// ---- Connection ------------------------------------------------------------------------------------------------------------
const link = { state: 'off', error: '', since: null, lastSeenAt: null, attempt: 0, connectedCount: 0 };
let socket = null;
let retryTimer = null;
let pingTimer = null;
let lastPong = 0;
let pongSeen = false; // only treat silence as a dead link if this server has ever answered a ping
let keepTimer = null;
let generation = 0; // every connect / disconnect bumps it so stale callbacks are ignored
let running = false;

function stopTimers() { clearTimeout(retryTimer); clearInterval(pingTimer); retryTimer = null; pingTimer = null; }
function backoff(attempt) {
  const base = Math.min(30000, 1000 * 2 ** Math.min(attempt, 5));
  return Math.round(base * (0.8 + Math.random() * 0.4));
}

async function connectOnce(id) {
  const endpoint = currentEndpoint();
  if (!endpoint) { link.state = 'off'; link.error = ''; return; }
  const checked = validateEndpoint(endpoint);
  if (!checked.ok) { link.state = 'error'; link.error = checked.error; return; }
  link.state = 'connecting'; link.attempt += 1;
  try {
    const handle = await openWebSocket(endpoint, {
      handlers: {
        onMessage: (text) => { link.lastSeenAt = new Date().toISOString(); lastPong = Date.now(); void onText(id, text); },
        onPong: () => { pongSeen = true; lastPong = Date.now(); link.lastSeenAt = new Date().toISOString(); },
        onClose: (reason) => { if (id === generation) onLost(id, reason); },
      },
    });
    if (id !== generation) { handle.terminate(); return; }
    socket = handle;
    link.state = 'connected'; link.error = ''; link.since = new Date().toISOString(); link.attempt = 0; link.connectedCount += 1; lastPong = Date.now(); pongSeen = false;
    void recordEvent({ kind: 'connection', text: 'Connected to the XiaoZhi MCP endpoint.' }).catch(() => {});
    clearInterval(pingTimer);
    pingTimer = setInterval(() => {
      if (pongSeen && Date.now() - lastPong > 90000) { socket?.terminate(); return; } // answered pings before, now silent for 90 s: the link is dead
      try { socket?.ping(); } catch { /* the close handler reconnects */ }
    }, 30000);
    pingTimer.unref?.();
  } catch (error) {
    if (id !== generation) return;
    onLost(id, error.message);
  }
}
function onLost(id, reason) {
  if (id !== generation) return;
  clearInterval(pingTimer); pingTimer = null; socket = null;
  const hadLink = link.state === 'connected';
  link.state = running ? 'waiting' : 'off'; link.error = clip(reason, 200); link.since = null;
  if (hadLink) void recordEvent({ kind: 'connection', text: `Disconnected: ${clip(reason, 120)}` }).catch(() => {});
  if (!running) return;
  const delay = backoff(link.attempt);
  clearTimeout(retryTimer);
  retryTimer = setTimeout(() => { if (id === generation) void connectOnce(id); }, delay);
  retryTimer.unref?.();
}
async function onText(id, text) {
  if (id !== generation) return;
  let message;
  try { message = JSON.parse(text); } catch { return; }
  const batch = Array.isArray(message);
  const answers = (await Promise.all((batch ? message : [message]).map((item) => handleXiaozhiMessage(item).catch((error) => fail(item?.id, -32603, error.message))))).filter(Boolean);
  if (!answers.length || id !== generation || !socket) return;
  try { socket.send(JSON.stringify(batch ? answers : answers[0])); } catch { /* the close handler reconnects */ }
}

// A free Render instance falls asleep after ~15 minutes without a web request, which cuts the outgoing link to the voice
// device. While an address is saved, APEX asks for its own public page every 8 minutes so the instance stays awake.
const publicUrl = () => String(process.env.APEX_PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '').trim().replace(/\/$/, '');
export function startKeepAlive() {
  clearInterval(keepTimer); keepTimer = null;
  if (!config.hosted || !publicUrl() || process.env.APEX_KEEP_AWAKE === 'false') return false;
  keepTimer = setInterval(() => {
    if (!currentEndpoint()) return;
    fetch(`${publicUrl()}/healthz`, { signal: AbortSignal.timeout(15000), headers: { 'User-Agent': 'APEX-Studio-keepalive' } }).then(() => { link.keptAwakeAt = new Date().toISOString(); }).catch(() => {});
  }, 8 * 60 * 1000);
  keepTimer.unref?.();
  return true;
}
export function startXiaozhi() {
  stopTimers(); generation += 1; socket?.terminate(); socket = null;
  if (!currentEndpoint()) { running = false; link.state = 'off'; link.error = ''; link.since = null; return xiaozhiStatus(); }
  running = true; link.attempt = 0;
  void connectOnce(generation);
  return xiaozhiStatus();
}
export function stopXiaozhi() {
  running = false; stopTimers(); generation += 1;
  try { socket?.close(); } catch { /* ignore */ }
  socket = null; link.state = 'off'; link.error = ''; link.since = null;
  return xiaozhiStatus();
}
export function xiaozhiStatus() {
  const endpoint = currentEndpoint();
  return {
    configured: Boolean(endpoint), source: readState().xzEndpoint ? 'page' : (config.xiaozhiEndpoint ? 'env' : ''),
    endpoint: endpoint ? maskEndpoint(endpoint) : '', state: endpoint ? link.state : 'off', connected: link.state === 'connected',
    error: link.error, since: link.since, lastSeenAt: link.lastSeenAt, attempt: link.attempt, connectedCount: link.connectedCount,
    hosted: Boolean(config.hosted), envSet: Boolean(config.xiaozhiEndpoint), keepAwake: Boolean(keepTimer), keptAwakeAt: link.keptAwakeAt || null, tools: xiaozhiTools().map((tool) => tool.name), ingest: Boolean(config.xiaozhiIngestToken), metrics: xiaozhiMetrics(),
  };
}

// ---- API routes (signed-in) ------------------------------------------------------------------------------------------------
export async function handleXiaozhiApi(request, response, url, h) {
  const { pathname } = url;
  const method = request.method || 'GET';
  if (!pathname.startsWith('/api/voicelink')) return false;
  const send = (status, data) => { h.sendJson(response, status, data); return true; };
  if (method === 'GET' && pathname === '/api/voicelink/status') return send(200, xiaozhiStatus());
  if (method === 'GET' && pathname === '/api/voicelink/events') {
    const limit = Math.min(200, Math.max(1, Number.parseInt(url.searchParams.get('limit') || '60', 10) || 60));
    const kind = url.searchParams.get('kind');
    const list = (readState().xzLog || []).filter((item) => !kind || item.kind === kind).slice(0, limit);
    return send(200, { events: list });
  }
  if (method === 'PUT' && pathname === '/api/voicelink/endpoint') {
    const body = await h.readJson(request);
    const checked = validateEndpoint(body?.endpoint);
    if (!checked.ok) return send(400, { error: checked.error });
    await updateState((draft) => { draft.xzEndpoint = checked.endpoint; });
    return send(200, startXiaozhi());
  }
  if (method === 'DELETE' && pathname === '/api/voicelink/endpoint') {
    await updateState((draft) => { delete draft.xzEndpoint; });
    return send(200, config.xiaozhiEndpoint ? startXiaozhi() : stopXiaozhi());
  }
  if (method === 'POST' && pathname === '/api/voicelink/reconnect') return send(200, startXiaozhi());
  if (method === 'POST' && pathname === '/api/voicelink/disconnect') return send(200, stopXiaozhi());
  if (method === 'DELETE' && pathname === '/api/voicelink/events') { await updateState((draft) => { draft.xzLog = []; }); return send(200, { success: true }); }
  // Try a tool the way XiaoZhi would, without needing the device: { "name": "get_current_time", "arguments": {} }
  if (method === 'POST' && pathname === '/api/voicelink/test') {
    const body = await h.readJson(request);
    const answer = await handleXiaozhiMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: String(body?.name || 'get_current_time'), arguments: body?.arguments || {} } });
    return send(200, answer);
  }
  return send(404, { error: 'XiaoZhi route not found.' });
}

// ---- Event intake (token protected, outside the sign-in) ----------------------------------------------------------------
export async function handleIngest(request, response, { readBody, send }) {
  if (request.method !== 'POST') { response.setHeader('Allow', 'POST'); return send(405, { error: 'POST only.' }); }
  if (!config.xiaozhiIngestToken) return send(403, { error: 'Set APEX_XIAOZHI_INGEST_TOKEN in .env to accept events.' });
  const header = String(request.headers.authorization || '');
  if (!header.startsWith('Bearer ') || !safeEqual(header.slice(7).trim(), config.xiaozhiIngestToken)) return send(401, { error: 'A valid ingest token is required (Authorization: Bearer <APEX_XIAOZHI_INGEST_TOKEN>).' });
  let body;
  try { body = await readBody(request); } catch (error) { return send(error.status || 400, { error: 'Could not read the request.' }); }
  const list = (Array.isArray(body?.events) ? body.events : (body && typeof body === 'object' ? [body] : [])).slice(0, 50);
  let saved = 0;
  for (const raw of list) {
    const text = clip(raw?.text ?? raw?.content, 600);
    if (!text) continue;
    const role = raw.role === 'assistant' ? 'assistant' : 'user';
    await recordEvent({ kind: 'conversation', role, text, device: clip(raw.device || raw.deviceId, 60), source: 'ingest' });
    saved += 1;
  }
  return send(200, { saved });
}
