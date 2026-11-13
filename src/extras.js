// Extra APEX Studio features: live voice status, search, daily summary, hardware checklist,
// demo script/recording, voice settings, backup restore, device-side endpoints and Spotify.
import crypto from 'node:crypto';
import { config } from './config.js';
import { readState, getState, updateState, createId, logActivity, DEFAULT_VOICE } from './store.js';
import { chat, summarizeText } from './assistant.js';

const text = (value, max) => String(value ?? '').trim().slice(0, max);
const obj = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});
const httpError = (status, message) => Object.assign(new Error(message), { status });
const validIso = (value) => { const d = new Date(value); return value && !Number.isNaN(d.getTime()) ? d.toISOString() : null; };
const eventTime = (event) => Date.parse(event.receivedAt || event.timestamp) || 0;

// ---- Live voice status ------------------------------------------------------------
function liveStatus() {
  const events = readState().xiaozhiEvents || [];
  const now = Date.now();
  const devices = new Map();
  const recent = [];
  for (let i = events.length - 1, scanned = 0; i >= 0 && scanned < 1500; i -= 1, scanned += 1) {
    const event = events[i];
    const id = event.deviceId || 'xiaozhi-device';
    let device = devices.get(id);
    if (!device) {
      if (devices.size >= 20) continue;
      device = { id, name: event.deviceName || 'Voice device', lastEventAt: event.receivedAt || event.timestamp, lastEventType: '', conversationId: event.conversationId || null, lastUserText: '', lastAssistantText: '', lastLatencyMs: null };
      devices.set(id, device);
    }
    // Metric events (timings) say nothing about what the device is doing, so they don't set its state.
    if (!device.lastEventType && event.type !== 'metric') { device.lastEventType = event.type; device.stateAt = event.receivedAt || event.timestamp; }
    if (!device.lastUserText && event.type === 'user_transcript') device.lastUserText = event.text;
    if (!device.lastAssistantText && event.type === 'assistant_transcript') device.lastAssistantText = event.text;
    if (device.lastLatencyMs === null && event.type === 'turn_complete' && Number.isFinite(event.latencyMs)) device.lastLatencyMs = event.latencyMs;
    if (recent.length < 8 && ['user_transcript', 'assistant_transcript'].includes(event.type) && event.text) {
      recent.unshift({ role: event.role, text: event.text, at: event.timestamp, deviceName: event.deviceName });
    }
  }
  const list = [...devices.values()].map((device) => {
    const age = now - (Date.parse(device.lastEventAt) || 0);
    const stateAge = now - (Date.parse(device.stateAt || device.lastEventAt) || 0);
    let state = 'idle';
    if (age > 10 * 60 * 1000) state = 'offline';
    else if (device.lastEventType === 'error') state = 'error';
    else if (device.lastEventType === 'user_transcript' && stateAge < 60000) state = 'thinking';
    else if (device.lastEventType === 'assistant_transcript' && stateAge < 20000) state = 'speaking';
    else if (device.lastEventType === 'conversation_started' && stateAge < 120000) state = 'listening';
    const { stateAt, ...publicDevice } = device;
    return { ...publicDevice, state, ageMs: age };
  }).sort((a, b) => a.ageMs - b.ageMs);
  return { devices: list, recent, serverTime: new Date().toISOString() };
}

// ---- Search ---------------------------------------------------------------------------
function snippet(value, query) {
  const source = String(value || '').replace(/\s+/g, ' ');
  const at = source.toLowerCase().indexOf(query);
  if (at < 0) return source.slice(0, 140);
  const start = Math.max(0, at - 50);
  return `${start ? '…' : ''}${source.slice(start, start + 150)}${start + 150 < source.length ? '…' : ''}`;
}
function runSearch(rawQuery) {
  const query = String(rawQuery || '').trim().toLowerCase().slice(0, 80);
  if (query.length < 2) return { query, results: [] };
  const state = readState();
  const has = (...parts) => parts.some((part) => String(part || '').toLowerCase().includes(query));
  const results = [];
  for (const item of state.tasks || []) if (has(item.title, item.description)) results.push({ type: 'task', id: item.id, title: item.title, snippet: snippet(item.description || item.title, query), at: item.updatedAt, page: 'tasks' });
  for (const item of state.reminders || []) if (has(item.title, item.notes)) results.push({ type: 'reminder', id: item.id, title: item.title, snippet: snippet(item.notes || item.title, query), at: item.dueAt, page: 'reminders' });
  for (const item of state.notes || []) if (has(item.title, item.content, (item.tags || []).join(' '))) results.push({ type: 'note', id: item.id, title: item.title, snippet: snippet(item.content, query), at: item.updatedAt, page: 'notes' });
  for (const item of state.memories || []) if (has(item.content)) results.push({ type: 'memory', id: item.id, title: 'Saved memory', snippet: snippet(item.content, query), at: item.createdAt, page: 'notes' });
  const events = state.xiaozhiEvents || [];
  let voice = 0;
  for (let i = events.length - 1; i >= 0 && voice < 40; i -= 1) {
    const event = events[i];
    if (!['user_transcript', 'assistant_transcript'].includes(event.type) || !event.text || !event.text.toLowerCase().includes(query)) continue;
    voice += 1;
    results.push({ type: 'voice', id: event.id, title: event.role === 'user' ? 'You said' : 'APEX said', snippet: snippet(event.text, query), at: event.timestamp, page: 'conversations', conversationKey: `${event.deviceId || 'xiaozhi-device'}::${event.conversationId}` });
  }
  return { query, results: results.slice(0, 120) };
}

// ---- Daily summary ---------------------------------------------------------------------
async function dailySummary() {
  const since = Date.now() - 24 * 60 * 60 * 1000;
  const state = readState();
  const recent = (ts) => (Date.parse(ts) || 0) >= since;
  const voice = (state.xiaozhiEvents || []).filter((e) => ['user_transcript', 'assistant_transcript'].includes(e.type) && recent(e.timestamp));
  const turns = (state.xiaozhiEvents || []).filter((e) => e.type === 'turn_complete' && recent(e.timestamp) && Number.isFinite(e.latencyMs));
  const avg = turns.length ? Math.round(turns.reduce((sum, e) => sum + e.latencyMs, 0) / turns.length) : null;
  const doneTasks = (state.tasks || []).filter((t) => t.status === 'done' && recent(t.updatedAt));
  const newTasks = (state.tasks || []).filter((t) => recent(t.createdAt));
  const openTasks = (state.tasks || []).filter((t) => t.status !== 'done');
  const errors = (state.xiaozhiEvents || []).filter((e) => e.type === 'error' && recent(e.timestamp)).length;
  const hardware = state.hardware || [];
  const stats = { voiceMessages: voice.length, measuredTurns: turns.length, avgResponseMs: avg, tasksDone: doneTasks.length, tasksCreated: newTasks.length, tasksOpen: openTasks.length, errors, hardwareDone: hardware.filter((h) => h.done).length, hardwareTotal: hardware.length };
  const facts = [
    `Voice messages in the last 24 hours: ${stats.voiceMessages}${avg !== null ? `, average response time ${avg} ms over ${turns.length} measured turns` : ' (no response times reported)'}.`,
    `Voice errors reported: ${errors}.`,
    `Tasks completed: ${doneTasks.length}${doneTasks.length ? ` (${doneTasks.slice(0, 6).map((t) => t.title).join('; ')})` : ''}. Tasks created: ${newTasks.length}. Tasks still open: ${openTasks.length}.`,
    `Hardware checklist: ${stats.hardwareDone} of ${stats.hardwareTotal} items done. Still to do: ${hardware.filter((h) => !h.done).slice(0, 6).map((h) => h.title).join('; ') || 'nothing'}.`,
    voice.length ? `Sample of what was said:\n${voice.slice(-12).map((e) => `${e.role === 'user' ? 'User' : 'APEX'}: ${String(e.text).slice(0, 160)}`).join('\n')}` : '',
  ].filter(Boolean).join('\n');
  if (config.apiKey) {
    try { return { text: await summarizeText(`Write today's summary from these facts:\n${facts}`, getState().settings), mode: 'ai', stats }; }
    catch (error) { return { text: localSummary(stats), mode: 'local', stats, note: error.message }; }
  }
  return { text: localSummary(stats), mode: 'local', stats };
}
function localSummary(s) {
  const lines = [
    `Voice: ${s.voiceMessages} message${s.voiceMessages === 1 ? '' : 's'} in the last 24 hours${s.avgResponseMs !== null ? `, average response ${s.avgResponseMs} ms (${s.measuredTurns} measured turns)` : ''}${s.errors ? `, ${s.errors} error${s.errors === 1 ? '' : 's'} reported` : ''}.`,
    `Tasks: ${s.tasksDone} completed, ${s.tasksCreated} created, ${s.tasksOpen} still open.`,
    `Hardware checklist: ${s.hardwareDone} of ${s.hardwareTotal} done.`,
  ];
  return lines.join('\n');
}

// ---- Sanitizers (hardware, demo, backup restore) -------------------------------------
function cleanHardware(list) {
  const seen = new Set();
  return (Array.isArray(list) ? list : []).slice(0, 40).map((raw) => {
    const item = obj(raw);
    const title = text(item.title, 120);
    if (!title) return null;
    let id = /^[a-zA-Z0-9_-]{1,40}$/.test(String(item.id || '')) ? String(item.id) : `hw_${createId().slice(0, 8)}`;
    if (seen.has(id)) id = `hw_${createId().slice(0, 8)}`;
    seen.add(id);
    return { id, title, done: item.done === true, note: text(item.note, 500) };
  }).filter(Boolean);
}
function cleanDemo(raw) {
  const demo = obj(raw);
  const script = (Array.isArray(demo.script) ? demo.script : []).map((line) => text(line, 200)).filter(Boolean).slice(0, 20);
  let recording = null;
  const rec = obj(demo.recording);
  if (Array.isArray(rec.messages)) {
    const messages = rec.messages.slice(0, 60).map((m) => ({ role: m?.role === 'assistant' ? 'assistant' : 'user', text: text(m?.text, 1000) })).filter((m) => m.text);
    if (messages.length) recording = { title: text(rec.title, 120) || 'Saved conversation', savedAt: new Date().toISOString(), messages };
  }
  return { script, recording };
}
const TASK_STATUS = ['todo', 'in_progress', 'done'];
const PRIORITY = ['low', 'medium', 'high'];
function cleanBackup(data) {
  const now = new Date().toISOString();
  const list = (value) => (Array.isArray(value) ? value.slice(0, 2000) : []);
  const id = (raw) => (typeof raw === 'string' && /^[a-zA-Z0-9_-]{8,80}$/.test(raw) ? raw : createId());
  const tasks = list(data.tasks).map((raw) => { const t = obj(raw); const title = text(t.title, 160); if (!title) return null; return { id: id(t.id), title, description: text(t.description, 1000), priority: PRIORITY.includes(t.priority) ? t.priority : 'medium', status: TASK_STATUS.includes(t.status) ? t.status : 'todo', dueAt: validIso(t.dueAt), sample: false, createdAt: validIso(t.createdAt) || now, updatedAt: validIso(t.updatedAt) || now }; }).filter(Boolean);
  const reminders = list(data.reminders).map((raw) => { const r = obj(raw); const title = text(r.title, 160); const dueAt = validIso(r.dueAt); if (!title || !dueAt) return null; const status = ['upcoming', 'due', 'complete'].includes(r.status) ? r.status : 'upcoming'; return { id: id(r.id), title, dueAt, notes: text(r.notes, 1000), status, notified: status !== 'upcoming' || r.notified === true, sample: false, createdAt: validIso(r.createdAt) || now, updatedAt: validIso(r.updatedAt) || now }; }).filter(Boolean);
  const notes = list(data.notes).map((raw) => { const n = obj(raw); const title = text(n.title, 160); const content = text(n.content, 10000); if (!title || !content) return null; return { id: id(n.id), title, content, tags: (Array.isArray(n.tags) ? n.tags : []).map((tag) => text(tag, 32)).filter(Boolean).slice(0, 8), sample: false, createdAt: validIso(n.createdAt) || now, updatedAt: validIso(n.updatedAt) || now }; }).filter(Boolean);
  const memories = list(data.memories).map((raw) => { const m = obj(raw); const content = text(m.content, 500); if (!content) return null; return { id: id(m.id), content, createdAt: validIso(m.createdAt) || now }; }).filter(Boolean);
  return { tasks, reminders, notes, memories };
}

// ---- Spotify --------------------------------------------------------------------------------
const SPOTIFY_SCOPES = 'user-read-playback-state user-modify-playback-state user-read-currently-playing';
const spotifyStates = new Map(); // login nonce -> expiry; one-time, in memory only
const spotifyConfigured = () => Boolean(config.spotifyClientId && config.spotifyClientSecret);
const spotifyRedirect = () => config.spotifyRedirectUri || `http://127.0.0.1:${config.port}/api/spotify/callback`;

async function spotifyTokenRequest(params) {
  const response = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { Authorization: `Basic ${Buffer.from(`${config.spotifyClientId}:${config.spotifyClientSecret}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params),
    signal: AbortSignal.timeout(15000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.access_token) throw httpError(502, `Spotify sign-in failed: ${data.error_description || data.error || response.status}`);
  return data;
}
async function spotifyAccessToken() {
  const saved = readState().spotify;
  if (!saved?.refreshToken) throw httpError(409, 'Spotify is not connected yet.');
  if (saved.accessToken && saved.expiresAt > Date.now() + 30000) return saved.accessToken;
  const data = await spotifyTokenRequest({ grant_type: 'refresh_token', refresh_token: saved.refreshToken });
  await updateState((draft) => { draft.spotify = { ...(draft.spotify || {}), accessToken: data.access_token, expiresAt: Date.now() + (data.expires_in || 3600) * 1000, refreshToken: data.refresh_token || saved.refreshToken }; });
  return data.access_token;
}
async function spotifyApi(method, path, body) {
  const token = await spotifyAccessToken();
  let response;
  try {
    response = await fetch(`https://api.spotify.com/v1${path}`, { method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000) });
  } catch { throw httpError(502, 'Could not reach Spotify. Check the internet connection.'); }
  if (response.status === 204 || response.status === 202) return {};
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 404) throw httpError(404, 'No active Spotify device. Open Spotify on a phone or computer, play something once, then try again.');
    if (response.status === 403) throw httpError(403, 'Spotify refused this. Playback control needs Spotify Premium.');
    if (response.status === 429) throw httpError(429, 'Spotify rate limit reached. Wait a moment and try again.');
    if (response.status === 401) { await updateState((draft) => { draft.spotify = null; }); throw httpError(401, 'Spotify access expired. Connect Spotify again.'); }
    throw httpError(502, `Spotify error: ${data?.error?.message || response.status}`);
  }
  return data;
}
async function spotifyNow() {
  const data = await spotifyApi('GET', '/me/player');
  if (!data?.item && !data?.device) return { active: false };
  return { active: true, playing: Boolean(data.is_playing), title: data.item?.name || '', artists: (data.item?.artists || []).map((a) => a.name).join(', '), device: data.device?.name || '', volume: data.device?.volume_percent ?? null };
}

// ---- Routers ----------------------------------------------------------------------------------
// Public (no sign-in header): device-token endpoints and the Spotify redirect.
export async function handlePublic(request, response, url, h) {
  const { pathname } = url;
  const method = request.method || 'GET';
  if (method === 'GET' && pathname === '/api/voice/config') {
    if (!h.deviceAuth(request)) { h.sendJson(response, 401, { error: 'A valid device token is required.' }); return true; }
    h.sendJson(response, 200, readState().settings.voice || DEFAULT_VOICE);
    return true;
  }
  if (method === 'POST' && pathname === '/api/voice/command') {
    if (!h.deviceAuth(request)) { h.sendJson(response, 401, { error: 'A valid device token is required.' }); return true; }
    const body = obj(await h.readJson(request));
    const content = text(body.text, 1000);
    if (!content) { h.badRequest(response, 'Send the recognized speech as "text".'); return true; }
    try {
      const result = await chat({ messages: [{ role: 'user', content }], settings: getState().settings });
      h.sendJson(response, 200, { reply: result.text, toolsUsed: result.toolsUsed || [], mode: result.mode });
    } catch (error) { h.sendJson(response, 502, { error: error.message || 'The assistant request failed.' }); }
    return true;
  }
  if (method === 'GET' && pathname === '/api/spotify/callback') {
    const done = (ok, message) => {
      const target = `${config.frontendUrl}/#connections`;
      response.writeHead(ok ? 302 : 400, ok ? { Location: target, 'Cache-Control': 'no-store' } : { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(ok ? '' : `<!doctype html><meta charset="utf-8"><title>Spotify</title><body style="font-family:sans-serif;padding:32px"><h2>Spotify was not connected</h2><p>${String(message).replace(/[<>&]/g, '')}</p><p><a href="${target}">Back to APEX Studio</a></p>`);
    };
    const nonce = url.searchParams.get('state') || '';
    const expiry = spotifyStates.get(nonce);
    spotifyStates.delete(nonce);
    if (!expiry || expiry < Date.now()) { done(false, 'This sign-in link expired or was not started from APEX Studio. Start again from Connections.'); return true; }
    if (url.searchParams.get('error') || !url.searchParams.get('code')) { done(false, `Spotify said: ${url.searchParams.get('error') || 'no code returned'}.`); return true; }
    try {
      const data = await spotifyTokenRequest({ grant_type: 'authorization_code', code: url.searchParams.get('code'), redirect_uri: spotifyRedirect() });
      await updateState((draft) => { draft.spotify = { accessToken: data.access_token, refreshToken: data.refresh_token, expiresAt: Date.now() + (data.expires_in || 3600) * 1000, connectedAt: new Date().toISOString() }; });
      logActivity('system', 'Spotify was connected.');
      done(true);
    } catch (error) { done(false, error.message); }
    return true;
  }
  return false;
}

// Signed-in endpoints.
export async function handleAuthed(request, response, url, h) {
  const { pathname } = url;
  const method = request.method || 'GET';
  const send = (status, data) => { h.sendJson(response, status, data); return true; };

  if (method === 'GET' && pathname === '/api/voice/live') return send(200, liveStatus());
  if (method === 'GET' && pathname === '/api/search') return send(200, runSearch(url.searchParams.get('q')));
  if (method === 'POST' && pathname === '/api/summary/daily') {
    try { return send(200, await dailySummary()); } catch (error) { return send(500, { error: error.message || 'Could not write the summary.' }); }
  }
  if (method === 'PUT' && pathname === '/api/hardware') {
    const body = obj(await h.readJson(request));
    const items = cleanHardware(body.items);
    await updateState((draft) => { draft.hardware = items; });
    return send(200, { items });
  }
  if (method === 'PUT' && pathname === '/api/demo') {
    const body = obj(await h.readJson(request));
    const demo = cleanDemo(body);
    await updateState((draft) => { draft.demo = demo; });
    return send(200, { demo });
  }
  if (method === 'PUT' && pathname === '/api/voice/settings') {
    const body = obj(await h.readJson(request));
    const clamp = (value, fallback) => { const n = Math.round(Number(value)); return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : fallback; };
    const current = readState().settings.voice || DEFAULT_VOICE;
    const voice = {
      language: ['auto', 'en', 'hi'].includes(body.language) ? body.language : current.language,
      wakeSensitivity: clamp(body.wakeSensitivity, current.wakeSensitivity),
      volume: clamp(body.volume, current.volume),
      updatedAt: new Date().toISOString(),
    };
    await updateState((draft) => { draft.settings.voice = voice; });
    logActivity('settings', 'Voice settings updated.');
    return send(200, { voice });
  }
  if (method === 'POST' && pathname === '/api/restore') {
    const body = obj(await h.readJson(request, 8 * 1024 * 1024));
    const source = obj(body.data && typeof body.data === 'object' ? body.data : body);
    if (!['tasks', 'reminders', 'notes', 'memories'].some((key) => Array.isArray(source[key]))) return h.badRequest(response, 'This file does not look like an APEX workspace export.'), true;
    const mode = body.mode === 'replace' ? 'replace' : 'merge';
    const clean = cleanBackup(source);
    const counts = {};
    await updateState((draft) => {
      for (const key of ['tasks', 'reminders', 'notes', 'memories']) {
        if (!Array.isArray(source[key])) continue;
        if (mode === 'replace') { draft[key] = clean[key]; counts[key] = clean[key].length; }
        else {
          const have = new Set(draft[key].map((item) => item.id));
          const added = clean[key].filter((item) => !have.has(item.id));
          draft[key] = [...added, ...draft[key]];
          counts[key] = added.length;
        }
      }
      if (Array.isArray(source.hardware)) draft.hardware = cleanHardware(source.hardware);
      if (source.demo) draft.demo = cleanDemo(source.demo);
    });
    logActivity('system', `Workspace backup restored (${mode}).`);
    return send(200, { ok: true, mode, counts });
  }

  // Spotify
  if (pathname.startsWith('/api/spotify/')) {
    try {
      if (method === 'GET' && pathname === '/api/spotify/status') {
        const saved = readState().spotify;
        return send(200, { configured: spotifyConfigured(), connected: Boolean(saved?.refreshToken), redirectUri: spotifyRedirect() });
      }
      if (!spotifyConfigured()) return send(409, { error: 'Spotify is not set up. Add SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET to the backend .env, then restart.' });
      if (method === 'POST' && pathname === '/api/spotify/login') {
        const now = Date.now();
        for (const [key, expiry] of spotifyStates) if (expiry < now) spotifyStates.delete(key);
        const nonce = crypto.randomBytes(16).toString('hex');
        spotifyStates.set(nonce, now + 10 * 60 * 1000);
        const query = new URLSearchParams({ response_type: 'code', client_id: config.spotifyClientId, scope: SPOTIFY_SCOPES, redirect_uri: spotifyRedirect(), state: nonce });
        return send(200, { url: `https://accounts.spotify.com/authorize?${query}` });
      }
      if (method === 'POST' && pathname === '/api/spotify/disconnect') {
        await updateState((draft) => { draft.spotify = null; });
        logActivity('system', 'Spotify was disconnected.');
        return send(200, { ok: true });
      }
      if (method === 'GET' && pathname === '/api/spotify/now') return send(200, await spotifyNow());
      if (method === 'POST' && pathname === '/api/spotify/control') {
        const body = obj(await h.readJson(request));
        const actions = { play: ['PUT', '/me/player/play'], pause: ['PUT', '/me/player/pause'], next: ['POST', '/me/player/next'], previous: ['POST', '/me/player/previous'] };
        const action = actions[body.action];
        if (!action) return h.badRequest(response, 'Unknown Spotify action.'), true;
        await spotifyApi(action[0], action[1]);
        await new Promise((resolve) => setTimeout(resolve, 350)); // let Spotify settle before reading state back
        return send(200, await spotifyNow().catch(() => ({ active: false })));
      }
    } catch (error) { return send(error.status || 502, { error: error.message || 'Spotify request failed.' }); }
  }
  return false;
}
