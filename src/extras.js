// Extra APEX Studio features: live voice status, search, daily summary, hardware checklist,
// demo script/recording, voice settings, backup restore, device-side endpoints and YouTube music search.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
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

// ---- YouTube music search (official YouTube Data API v3; playback uses YouTube's embedded player) ----
// Search results are remembered for 24 hours, in memory and in data/music-cache.json (so they survive
// restarts). Every search costs 100 of the key's 10,000 daily units; a remembered search costs nothing.
// When YouTube says the daily quota is used up, an older remembered answer is still served (up to 7 days).
const MUSIC_FRESH_MS = 24 * 60 * 60 * 1000;
const MUSIC_STALE_MS = 7 * 24 * 60 * 60 * 1000;
const MUSIC_CACHE_MAX = 300;
const musicCacheFile = path.join(config.dataDir, 'music-cache.json');
let musicCache = null;
function loadMusicCache() {
  if (musicCache) return musicCache;
  musicCache = new Map();
  try {
    const saved = JSON.parse(fs.readFileSync(musicCacheFile, 'utf8'));
    for (const [key, entry] of Object.entries(obj(saved))) {
      if (entry && Array.isArray(entry.items) && Number.isFinite(entry.at) && Date.now() - entry.at < MUSIC_STALE_MS) musicCache.set(key, { at: entry.at, items: entry.items });
    }
  } catch { /* no cache yet, or an unreadable one: start empty */ }
  return musicCache;
}
let musicSaveTimer = null;
function saveMusicCacheSoon() {
  if (musicSaveTimer) return;
  musicSaveTimer = setTimeout(() => {
    musicSaveTimer = null;
    try {
      fs.mkdirSync(config.dataDir, { recursive: true });
      const tmp = `${musicCacheFile}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(loadMusicCache())));
      fs.renameSync(tmp, musicCacheFile);
    } catch { /* the cache is a bonus; never break a search over it */ }
  }, 400);
  musicSaveTimer.unref?.();
}
const musicKey = (query) => `${(config.youtubeRegion || 'IN')}|${String(query).toLowerCase().replace(/\s+/g, ' ').trim()}`;
// Keys whose daily quota is used up are skipped for a while (the quota resets at midnight Pacific time).
const exhaustedKeys = new Map();
function keyExhaustedFor() { return 3 * 60 * 60 * 1000; }
const isQuotaProblem = (status, data) => {
  const reason = data?.error?.errors?.[0]?.reason || '';
  return ['quotaExceeded', 'dailyLimitExceeded', 'rateLimitExceeded'].includes(reason) || status === 429 || /quota/i.test(String(data?.error?.message || ''));
};
const decodeEntities = (value) => String(value || '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
async function youtubeSearch(query) {
  const cache = loadMusicCache();
  const key = musicKey(query);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < MUSIC_FRESH_MS) return hit.items;
  const run = async (extra) => {
    const keys = config.youtubeApiKeys || [];
    const usable = keys.filter((k) => !(exhaustedKeys.get(k) > Date.now()));
    let failure = keys.length && !usable.length ? httpError(429, 'The free YouTube search limit for today is used up. It resets tomorrow.') : null;
    for (const apiKey of usable) {
      const params = new URLSearchParams({ part: 'snippet', type: 'video', videoEmbeddable: 'true', videoSyndicated: 'true', regionCode: config.youtubeRegion || 'IN', maxResults: '15', safeSearch: 'moderate', q: query, key: apiKey, ...extra });
      let response;
      try { response = await fetch(`https://www.googleapis.com/youtube/v3/search?${params}`, { signal: AbortSignal.timeout(15000) }); }
      catch { throw httpError(502, 'Could not reach YouTube. Check the internet connection.'); }
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const reason = data?.error?.errors?.[0]?.reason || '';
        if (isQuotaProblem(response.status, data)) { exhaustedKeys.set(apiKey, Date.now() + keyExhaustedFor()); failure = httpError(429, 'The free YouTube search limit for today is used up. It resets tomorrow.'); continue; }
        if (reason === 'keyInvalid' || response.status === 400) { failure = httpError(502, 'YouTube did not accept the API key. Check YOUTUBE_API_KEY in .env.'); continue; }
        if (reason === 'accessNotConfigured' || reason === 'forbidden' || response.status === 403) { failure = httpError(502, 'YouTube Data API v3 is not enabled for this key. Enable it in Google Cloud, then try again.'); continue; }
        failure = httpError(502, `YouTube error: ${data?.error?.message || response.status}`); continue;
      }
      return (data.items || []).map((item) => ({ id: item?.id?.videoId, title: decodeEntities(item?.snippet?.title).slice(0, 140), channel: decodeEntities(item?.snippet?.channelTitle).slice(0, 80) })).filter((item) => /^[\w-]{11}$/.test(item.id || ''));
    }
    throw failure || httpError(502, 'YouTube search is not available.');
  };
  let items;
  try {
    items = await run({ videoCategoryId: '10' });
    if (!items.length) items = await run({});
  } catch (error) {
    // Out of quota but we remember this search from earlier: show that instead of an error.
    if (error.status === 429 && hit) return hit.items;
    throw error;
  }
  cache.set(key, { at: Date.now(), items });
  if (cache.size > MUSIC_CACHE_MAX) {
    const oldest = [...cache.entries()].sort((a, b) => a[1].at - b[1].at).slice(0, cache.size - MUSIC_CACHE_MAX);
    for (const [k] of oldest) cache.delete(k);
  }
  saveMusicCacheSoon();
  return items;
}
export { youtubeSearch };

// ---- Routers ----------------------------------------------------------------------------------
// Public (no sign-in header): device-token endpoints.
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

  // YouTube music
  if (method === 'GET' && pathname === '/api/music/status') return send(200, { configured: Boolean((config.youtubeApiKeys || []).length) });
  if (method === 'GET' && pathname === '/api/music/search') {
    if (!(config.youtubeApiKeys || []).length) return send(409, { error: 'YouTube search is not set up. Add YOUTUBE_API_KEY to the backend .env, then restart.' });
    const q = String(url.searchParams.get('q') || '').trim().slice(0, 120);
    if (!q) return h.badRequest(response, 'Type a song or artist to search.'), true;
    try { return send(200, { items: await youtubeSearch(q) }); }
    catch (error) { return send(error.status || 502, { error: error.message || 'YouTube search failed.' }); }
  }
  return false;
}
