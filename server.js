import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { config, ROOT } from './src/config.js';
import { getState, readState, updateState, createId, logActivity, checkDueReminders, subscribe, getRevision } from './src/store.js';
import crypto from 'node:crypto';
import { createThrottle } from './src/throttle.js';
import { runDoctor } from './src/doctor.js';
import zlib from 'node:zlib';
import { chat, testConnection } from './src/assistant.js';
import { transcribeAudio } from './src/transcribe.js';
import { synthesize, ttsStatus } from './src/tts.js';
import { handleAuthed } from './src/extras.js';
import { handleMcpRequest } from './src/mcp.js';
import { diagnoseSearch, getWeather, savedLocation, reverseGeocode, findPlace } from './src/web.js';
import { handleLibraryApi } from './src/library.js';
import { notifyLibrary, handleDeviceApi, handleDeviceUpgrade, isDeviceUpgrade, startKeepAlive, ensureDeviceKey, deviceDoor, lanAddresses, onlineDeviceCount } from './src/device.js';
import { speechStatus } from './src/speech.js';
import { musicStatus, ensureYtdlp, updateYtdlpInBackground } from './src/music.js';
import { handleGmailApi, handleGmailCallback } from './src/gmail.js';
import { handleTelegramApi, handleTelegramWebhook, startTelegram, pushReminders, telegramStatus } from './src/telegram.js';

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

// Control characters (except tab/newline) and lone surrogates are never meant to be typed; drop them so they cannot corrupt stored text.
const STRAY_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
function cleanText(value, max = 5000) { return String(value ?? '').replace(STRAY_CHARS, '').trim().slice(0, max); }
function ensureObject(value) { return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; }
// A broken %-escape in an address (for example /api/tasks/%E0%A4%A) is the caller's mistake: answer 400, not 500.
function decodeId(value) { try { return decodeURIComponent(value); } catch { throw Object.assign(new Error('Malformed address.'), { status: 400 }); } }
function notFound(response, message = 'This item was not found.') { sendJson(response, 404, { error: message }); }
function badRequest(response, message) { sendJson(response, 400, { error: message }); }

// Facts that are not stored in the workspace file but that the sidebar counts show.
function liveFacts() {
  let music = false; try { music = Boolean(musicStatus().ready); } catch { /* not ready */ }
  let telegram = false; try { telegram = Boolean(telegramStatus().configured); } catch { /* not set up */ }
  return { voiceOnline: onlineDeviceCount(), ai: Boolean(config.apiKey), gmail: Boolean(readState().gmail), telegram, music };
}

async function handleApi(request, response, url) {
  const method = request.method || 'GET';
  const pathname = url.pathname;
  if (method === 'POST' && pathname === '/api/auth/login') {
    if (!config.accessPassword) return sendJson(response, 409, { error: 'Password protection is not enabled on this APEX server.' });
    const body = ensureObject(await readJson(request));
    const password = String(body.password || '');
    // Too many wrong passwords from one address: refuse for a while, even a correct one. Behind a host's proxy the LAST
    // forwarded address is the one the proxy itself saw, so it cannot be faked by the visitor.
    const guessKey = throttleKey(request);
    const lock = loginThrottle.check(guessKey);
    if (lock.blocked) {
      response.setHeader('Retry-After', String(lock.retryAfterSec));
      return sendJson(response, 429, { error: `Too many wrong passwords. Try again in ${Math.ceil(lock.retryAfterSec / 60)} minute${lock.retryAfterSec > 90 ? 's' : ''}.` });
    }
    if (!safeEqual(password, config.accessPassword)) { loginThrottle.fail(guessKey); return sendJson(response, 401, { error: 'Incorrect password. Please try again.' }); }
    loginThrottle.clear(guessKey);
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
      mcp: { path: '/mcp', tokenRequired: Boolean(config.mcpToken) },
      liveInfo: true, searchProvider: config.tavilyApiKey ? 'tavily+free' : 'free',
      tts: ttsStatus(readState().settings.voiceGender),
    });
  }

  // "Test search": asks every search source separately and shows which ones work on this computer or server.
  //   Open  http://localhost:10000/api/search/diagnose?q=Techno%20Gamerz   (add &deep=1 to include Groq's own web search)
  if (method === 'GET' && pathname === '/api/search/diagnose') {
    const results = await diagnoseSearch(url.searchParams.get('q') || 'Techno Gamerz', { deep: url.searchParams.get('deep') === '1' });
    const working = results.filter((item) => item.ok && item.count > 0).map((item) => item.source);
    return sendJson(response, 200, {
      query: url.searchParams.get('q') || 'Techno Gamerz', working: working.length, of: results.length,
      verdict: working.length ? `Search works: ${working.join(', ')} answered.` : 'No search source answered. Check the internet connection, a VPN, a firewall or antivirus that blocks Node.js, and the date and time of this computer.',
      sources: results,
    });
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
    const targetId = decodeId(installRequestMatch[1]);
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
    const id = decodeId(pathname.slice('/api/devices/'.length));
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
    // The UI fetches this endpoint on every change. getState() leaves out secrets; `live` carries the facts the sidebar counts need.
    return sendJson(response, 200, { ...getState(), live: liveFacts(), revision: getRevision() });
  }
  // Live sync: a long-lived stream. The server writes one small message whenever anything in the workspace changes, so every open
  // browser re-reads its data at once (a few hundred milliseconds) instead of waiting for its next check.
  if (method === 'GET' && pathname === '/api/events') {
    response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no', 'X-Content-Type-Options': 'nosniff' });
    response.write(`retry: 3000\nevent: hello\ndata: ${JSON.stringify({ revision: getRevision() })}\n\n`);
    const unsubscribe = subscribe((revision) => { try { response.write(`event: change\ndata: ${JSON.stringify({ revision })}\n\n`); } catch { /* the connection is closing */ } });
    const beat = setInterval(() => { try { response.write(': keep-alive\n\n'); } catch { /* closing */ } }, 20000);
    const done = () => { clearInterval(beat); unsubscribe(); };
    request.on('close', done); response.on('close', done); response.on('error', done);
    return;
  }

  // The Assistant conversation, stored on the server so a phone and a laptop show the same chat.
  if (pathname === '/api/chat/messages') {
    if (method === 'POST') {
      const body = ensureObject(await readJson(request, 512 * 1024));
      const incoming = (Array.isArray(body.messages) ? body.messages : []).slice(0, 60).map((item) => ensureObject(item)).filter((item) => /^[\w-]{1,64}$/.test(String(item.id || '')) && item.id !== 'greeting' && ['user', 'assistant'].includes(item.role) && typeof item.content === 'string')
        .map((item) => ({ id: String(item.id), role: item.role, content: cleanText(item.content, 12000), at: Number.isNaN(new Date(item.at).getTime()) ? new Date().toISOString() : new Date(item.at).toISOString(), ...(typeof item.mode === 'string' ? { mode: cleanText(item.mode, 24) } : {}), ...(Array.isArray(item.toolsUsed) ? { toolsUsed: item.toolsUsed.slice(0, 12).map((tool) => cleanText(tool, 40)) } : {}), ...(item.error === true ? { error: true } : {}) }));
      await updateState((draft) => {
        const byId = new Map((draft.chat || []).map((item) => [item.id, item]));
        for (const item of incoming) byId.set(item.id, item);
        draft.chat = [...byId.values()].sort((a, b) => new Date(a.at) - new Date(b.at)).slice(-200);
      });
      return sendJson(response, 200, { ok: true, count: readState().chat.length });
    }
    if (method === 'DELETE') { await updateState((draft) => { draft.chat = []; }); return sendJson(response, 200, { ok: true }); }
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
    if (['male', 'female'].includes(body.voiceGender)) import('./src/device.js').then((m) => m.syncDeviceVoice()).catch(() => {});
    return sendJson(response, 200, { settings: next, knownModels: models });
  }

  // Location: the browser or phone shares its position (only after the person allows it); weather and "near me" answers then use it.
  if (pathname === '/api/location') {
    if (method === 'GET') return sendJson(response, 200, { location: readState().settings.location || null });
    if (method === 'DELETE') { await updateState((draft) => { delete draft.settings.location; }); logActivity('settings', 'Saved location removed.'); return sendJson(response, 200, { location: null }); }
    if (method === 'POST') {
      const body = ensureObject(await readJson(request, 8 * 1024));
      if (typeof body.city === 'string' && body.city.trim()) {
        // The person typed a place: the first match becomes the saved location.
        try {
          const found = (await findPlace({ query: body.city })).places[0];
          const location = { enabled: true, latitude: found.latitude, longitude: found.longitude, label: found.name, typed: true, timezone: found.timezone, savedAt: new Date().toISOString() };
          await updateState((draft) => { draft.settings.location = location; });
          logActivity('settings', `Location set to ${found.name}.`);
          return sendJson(response, 200, { location });
        } catch (error) { return sendJson(response, 400, { error: error.message || 'That place was not found.' }); }
      }
      const latitude = Number(body.latitude), longitude = Number(body.longitude);
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return sendJson(response, 400, { error: 'That position is not valid.' });
      const known = readState().settings.location;
      const moved = !known || Math.abs(known.latitude - latitude) > 0.03 || Math.abs(known.longitude - longitude) > 0.03;
      const label = moved || !known?.label ? await reverseGeocode(latitude, longitude) : known.label;
      const location = { enabled: true, latitude: Math.round(latitude * 10000) / 10000, longitude: Math.round(longitude * 10000) / 10000, label, accuracyM: Number.isFinite(Number(body.accuracy)) ? Math.round(Number(body.accuracy)) : undefined, timezone: typeof body.timezone === 'string' ? body.timezone.slice(0, 60) : undefined, savedAt: new Date().toISOString() };
      await updateState((draft) => { draft.settings.location = location; });
      if (moved) logActivity('settings', `Location shared: ${label}.`);
      return sendJson(response, 200, { location });
    }
  }
  if (method === 'GET' && pathname === '/api/weather') {
    try {
      const city = String(url.searchParams.get('city') || '').slice(0, 100);
      return sendJson(response, 200, { weather: await getWeather({ location: city }), shared: Boolean(savedLocation()) });
    } catch (error) { return sendJson(response, 200, { weather: null, error: error.message || 'Weather is not available right now.' }); }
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

  // Spoken replies from a cloud voice (only when a key is set): the browser sends a short sentence and gets a WAV file back.
  if (method === 'POST' && pathname === '/api/tts') {
    const body = ensureObject(await readJson(request, 64 * 1024));
    try {
      const audio = await synthesize(body.text, { gender: readState().settings.voiceGender });
      response.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': audio.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      return response.end(audio);
    } catch (error) {
      return sendJson(response, error.status || 502, { error: error.message || 'Could not create the spoken reply.' });
    }
  }

  if (method === 'POST' && pathname === '/api/chat') {
    const body = ensureObject(await readJson(request));
    try {
      const result = await chat({ messages: body.messages, settings: getState().settings, voice: body.voice === true, language: body.language === 'hi' || body.language === 'en' ? body.language : '' });
      return sendJson(response, 200, result);
    } catch (error) {
      return sendJson(response, error.badInput ? 400 : 502, { error: error.message || 'The assistant request failed.' });
    }
  }

  const taskMatch = pathname.match(/^\/api\/tasks(?:\/([^/]+))?$/);
  if (taskMatch) {
    const id = taskMatch[1] ? decodeId(taskMatch[1]) : null;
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
    const id = reminderMatch[1] ? decodeId(reminderMatch[1]) : null;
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
    const id = noteMatch[1] ? decodeId(noteMatch[1]) : null;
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
    const id = memoryMatch[1] ? decodeId(memoryMatch[1]) : null;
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

  if (method === 'GET' && pathname === '/api/doctor') return sendJson(response, 200, runDoctor(request));
  if (await handleGmailApi(request, response, url, extraHelpers)) return;
  if (await handleTelegramApi(request, response, url, extraHelpers)) return;
  if (await handleLibraryApi(request, response, url, extraHelpers)) { if ((request.method || 'GET') !== 'GET') notifyLibrary(); return; }
  if (await handleDeviceApi(request, response, url, extraHelpers)) return;
  if (await handleAuthed(request, response, url, extraHelpers)) return;
  return sendJson(response, 404, { error: 'API route not found.' });
}

const extraHelpers = { sendJson, readJson, badRequest };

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
// A hosted copy without a password used to exit at once, which Render shows as a dead service ("backend unreachable").
// Now it stays up and answers every /api call with a plain explanation, so the web app can tell you what to fix.
const misconfigured = !isLoopback && !config.accessPassword && !config.allowPublicWithoutPassword;
if (misconfigured) {
  console.error('\n  APEX Studio is running in SETUP-NEEDED mode: it accepts outside connections but APEX_ACCESS_PASSWORD is empty.');
  console.error('  Set APEX_ACCESS_PASSWORD to a long password in your hosting dashboard (or .env), then restart.\n');
}
process.on('unhandledRejection', (reason) => { console.error('[apex] unhandled rejection:', reason?.stack || reason); });
process.on('uncaughtException', (error) => { console.error('[apex] uncaught exception:', error?.stack || error); });
// CORS: lets your Firebase Hosting website (a different address) call this backend.
const firebaseProject = (process.env.APEX_FIREBASE_PROJECT || 'apex-studio---anylink').trim();
const allowedOrigins = [
  ...(process.env.APEX_ALLOWED_ORIGINS || '').split(',').map((v) => v.trim().replace(/\/$/, '')).filter(Boolean),
  `https://${firebaseProject}.web.app`, `https://${firebaseProject}.firebaseapp.com`,
];
const escapeRe = (text) => text.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&');
const firebasePreview = new RegExp('^https://' + escapeRe(firebaseProject) + '--[a-z0-9-]+\\.web\\.app$');
function originAllowed(origin) { return allowedOrigins.includes(origin) || firebasePreview.test(origin || ''); }
function isSameOrigin(request) {
  const origin = request.headers.origin;
  if (!origin) return true;
  try { return new URL(origin).host === request.headers.host; } catch { return false; }
}
function applyCors(request, response) {
  const origin = request.headers.origin;
  if (isSameOrigin(request)) return true;
  if (!originAllowed(origin)) return false;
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
const loginThrottle = createThrottle({ max: 8, windowMs: 10 * 60 * 1000 });
function throttleKey(request) {
  const parts = String(request.headers['x-forwarded-for'] || '').split(',').map((part) => part.trim()).filter(Boolean);
  return parts.at(-1) || request.socket.remoteAddress || 'unknown';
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
        void updateState((draft) => { const match = (draft.devices || []).find((item) => item.id === device.id); if (match) match.lastSeenAt = new Date().toISOString(); }, { silent: true });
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
    // /ping: open to any website on purpose (it reveals nothing private) so the web app can tell "server asleep" from "address not allowed".
    if (url.pathname === '/ping') {
      const origin = request.headers.origin || '';
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' });
      return response.end(JSON.stringify({ ok: true, version: APP_VERSION, originAllowed: !origin || isSameOrigin(request) || originAllowed(origin), origin, hosted: !isLoopback, passwordProtected: Boolean(config.accessPassword), setupNeeded: misconfigured }));
    }
    if (!applyCors(request, response)) { response.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' }); return response.end('Origin not allowed.'); }
    if (request.method === 'OPTIONS') { response.writeHead(204); return response.end(); }
    if (misconfigured && url.pathname.startsWith('/api/')) return sendJson(response, 503, { error: 'This server is not set up yet: add the APEX_ACCESS_PASSWORD environment variable in your hosting dashboard (Render > Environment), then redeploy.', setupNeeded: true });
    const isLogin = url.pathname === '/api/auth/login' && request.method === 'POST';
    const isStatic = !url.pathname.startsWith('/api/');
    if (url.pathname === '/mcp') {
      await handleMcpRequest(request, response, { readBody: (req) => readJson(req, 1000000), send: (status, data) => sendJson(response, status, data) });
      return;
    }
    // Google sends the browser back here after "Connect Gmail". There is no APEX sign-in token on this redirect, so the one-time
    // `state` value that APEX created when the signed-in user pressed Connect is what proves the request is genuine.
    if (url.pathname === '/api/gmail/callback' && request.method === 'GET') {
      await handleGmailCallback(request, response, url);
      return;
    }
    // Telegram calls this with a secret header (set up by APEX itself); no APEX sign-in token is involved.
    if (url.pathname === '/api/telegram/webhook') {
      await handleTelegramWebhook(request, response);
      return;
    }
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

// Hosting proxies (Render, Cloudflare...) reuse connections for far longer than Node's 5-second default, which made
// an occasional request fail with "connection reset" or a 502. Keep idle connections open longer than the proxy does.
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;
server.listen(config.port, config.host, () => {
  console.log('\n  APEX Studio is running');
  console.log(`  Listening on: http://${config.host}:${config.port}`);
  console.log(`  Data folder: ${config.dataDir}`);
  console.log(`  Password protection: ${config.accessPassword ? 'on' : 'off'}`);
  console.log(`  AI mode: ${config.apiKey ? `live (${readState().settings.model || config.model}, ${config.apiKeys.length} Groq key${config.apiKeys.length === 1 ? '' : 's'})` : 'demo (no API key configured)'}`);
  const tts = ttsStatus(readState().settings.voiceGender);
  console.log(`  Voice replies: ${!tts.enabled ? 'off (APEX_TTS=false)' : tts.ready ? `${tts.engine} cloud voice (${tts.voice} + ${tts.hindiVoice}), the phone or browser voice if it fails` : 'the phone or browser voice (instant, nothing to install)'}`);
  console.log(`  MCP tools: http://${config.host === '0.0.0.0' ? 'localhost' : config.host}:${config.port}/mcp (${config.mcpToken ? 'token required' : 'this computer only'})`);
  void ensureDeviceKey();
  void ensureYtdlp();
  updateYtdlpInBackground();
  const awake = startKeepAlive();
  const tg = startTelegram();
  console.log(`  Telegram: ${tg.configured ? (tg.autoconnect ? 'bot token found, connecting' : 'bot token found; press Connect on the Connections page') : 'not set up (optional, see docs/TELEGRAM.md)'}`);
  const voices = speechStatus(); const music = musicStatus();
  console.log(`  Voice device: connect it to ws${config.hosted ? 's' : ''}://<this address>/device/ws (key on the Voice device page). Voice: ${voices.usable ? voices.voices.filter((v) => v.ready).map((v) => v.id).join(' > ') : 'NONE (install ffmpeg)'}. Music: ${music.ready ? 'ready' : `not ready (${!music.ffmpeg ? 'ffmpeg' : 'yt-dlp'} missing)`}${awake ? '. Keeping this server awake' : ''}`);
  console.log('  Stop the server with Ctrl+C in this terminal.\n');
});

// Voice devices (the ESP32 hardware) connect with a WebSocket upgrade; anything else asking to upgrade is refused.
server.on('upgrade', (request, socket, head) => {
  if (isDeviceUpgrade(request)) handleDeviceUpgrade(request, socket, head);
  else socket.destroy();
});
// Studio on a computer listens to that computer only. The ESP32 is a different device on Wi-Fi, so a second small listener
// accepts ONLY the device link (/device/ws, which needs the device key). Nothing else is served there.
const loopbackOnly = /^(127\.|localhost|::1)/.test(String(config.host));
if (loopbackOnly && process.env.APEX_DEVICE_LISTEN !== 'false') {
  deviceDoor.port = Number.parseInt(process.env.APEX_DEVICE_PORT || String(config.port + 1), 10);
  const door = http.createServer((request, response) => {
    if ((request.url || '').startsWith('/healthz')) { response.writeHead(200, { 'Content-Type': 'text/plain' }); return response.end('ok'); }
    response.writeHead(404, { 'Content-Type': 'text/plain' }); response.end('APEX device link. Open Studio on the computer itself.');
  });
  door.on('upgrade', (request, socket, head) => { if (isDeviceUpgrade(request)) handleDeviceUpgrade(request, socket, head); else socket.destroy(); });
  door.on('clientError', (error, socket) => { if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'); else socket.destroy(); });
  door.on('error', (error) => { deviceDoor.active = false; deviceDoor.error = error.code === 'EADDRINUSE' ? `port ${deviceDoor.port} is already used` : error.message; console.log(`  Device link: not started (${deviceDoor.error}).`); });
  door.listen(deviceDoor.port, '0.0.0.0', () => {
    deviceDoor.active = true;
    const ips = lanAddresses().filter((a) => !a.virtual);
    console.log(`  Device link (for the ESP32 on Wi-Fi): ${ips.length ? ips.map((a) => `http://${a.address}:${deviceDoor.port}`).join('  or  ') : `port ${deviceDoor.port} (connect this computer to Wi-Fi to get an address)`}`);
  });
}
server.on('clientError', (error, socket) => { if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'); else socket.destroy(); });

// Checked every 2 seconds (cheap: it only writes when something is due), so a reminder turns "due" on every screen at its time.
setInterval(() => { checkDueReminders().then((due) => { if (due?.length) void pushReminders(due); }).catch(() => {}); }, 2000).unref();

process.on('SIGTERM', () => { server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 3000).unref(); });
process.on('SIGINT', () => { console.log('\nAPEX Studio stopped.'); server.close(() => process.exit(0)); });
process.on('SIGTERM', () => { server.close(() => process.exit(0)); });
