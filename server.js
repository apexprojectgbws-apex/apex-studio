import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { config, ROOT } from './src/config.js';
import { getState, updateState, createId, logActivity, checkDueReminders } from './src/store.js';
import crypto from 'node:crypto';
import { chat, testConnection } from './src/assistant.js';

const PUBLIC_DIR = path.join(ROOT, 'public');
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.ttf': 'font/ttf', '.otf': 'font/otf', '.txt': 'text/plain; charset=utf-8',
};

function sendJson(response, status, data) {
  const body = JSON.stringify(data);
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  response.end(body);
}

async function readJson(request) {
  const chunks = [];
  let total = 0;
  for await (const chunk of request) {
    total += chunk.length;
    if (total > config.maxRequestBytes) throw Object.assign(new Error('Request body is too large.'), { status: 413 });
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw Object.assign(new Error('Request body must be valid JSON.'), { status: 400 }); }
}

function cleanText(value, max = 5000) { return String(value ?? '').trim().slice(0, max); }
function ensureObject(value) { return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; }
function notFound(response, message = 'This item was not found.') { sendJson(response, 404, { error: message }); }
function badRequest(response, message) { sendJson(response, 400, { error: message }); }

async function handleApi(request, response, url) {
  const method = request.method || 'GET';
  const pathname = url.pathname;
  if (method === 'POST' && pathname === '/api/auth/login') {
    if (!config.accessPassword) return sendJson(response, 409, { error: 'Password protection is not enabled on this APEX server.' });
    const body = ensureObject(await readJson(request));
    const ip = clientIp(request);
    const attempts = failedLogins.get(ip);
    if (attempts && attempts.resetAt > Date.now() && attempts.count >= 10) { response.writeHead(429, { 'Content-Type': 'application/json; charset=utf-8', 'Retry-After': '900' }); return response.end(JSON.stringify({ error: 'Too many sign-in attempts. Try again in 15 minutes.' })); }
    const password = String(body.password || '');
    if (!safeEqual(password, config.accessPassword)) { const now = Date.now(); const next = attempts && attempts.resetAt > now ? attempts : { count: 0, resetAt: now + 15 * 60 * 1000 }; next.count += 1; failedLogins.set(ip, next); return sendJson(response, 401, { error: 'Incorrect password. Please try again.' }); }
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
      draft.devices = (draft.devices || []).filter((item) => item.id !== deviceId);
      draft.devices.unshift(device);
      draft.devices = draft.devices.slice(0, 100);
    });
    failedLogins.delete(clientIp(request));
    return sendJson(response, 200, { token, device: { ...device, tokenHash: undefined, ipHint: undefined, userAgent: undefined } });
  }
  if (method === 'GET' && pathname === '/api/health') {
    return sendJson(response, 200, {
      status: 'online', aiConfigured: Boolean(config.apiKey), demoMode: !config.apiKey && config.demoMode,
      model: getState().settings.model || config.model, reasoningEffort: getState().settings.reasoningEffort || config.reasoningEffort,
      app: 'APEX Studio', version: '1.3.0', host: config.host, port: config.port,
      api: config.apiKey ? 'connected-by-configuration' : 'not-configured',
    });
  }
  if (method === 'GET' && pathname === '/api/devices') {
    const current = request.apexDeviceId;
    const devices = (getState().devices || []).filter((item) => !item.expiresAt || new Date(item.expiresAt).getTime() > Date.now()).map(({ tokenHash, userAgent, ipHint, ...device }) => ({ ...device, current: device.id === current }));
    return sendJson(response, 200, { devices, currentDeviceId: current || null, passwordProtection: Boolean(config.accessPassword) });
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
  if (method === 'GET' && pathname === '/api/state') return sendJson(response, 200, getState());
  if (method === 'GET' && pathname === '/api/activity') return sendJson(response, 200, { activity: getState().activity });

  if (method === 'PATCH' && pathname === '/api/settings') {
    const body = ensureObject(await readJson(request));
    const allowedEfforts = ['low', 'medium', 'high'];
    const models = ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b'];
    let next;
    await updateState((draft) => {
      if (typeof body.model === 'string' && /^[a-zA-Z0-9._/-]{2,100}$/.test(body.model)) draft.settings.model = body.model;
      if (allowedEfforts.includes(body.reasoningEffort)) draft.settings.reasoningEffort = body.reasoningEffort;
      if (typeof body.memoryEnabled === 'boolean') draft.settings.memoryEnabled = body.memoryEnabled;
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

  if (method === 'POST' && pathname === '/api/chat') {
    const body = ensureObject(await readJson(request));
    try {
      const result = await chat({ messages: body.messages, settings: getState().settings });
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
      const current = getState();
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

  return sendJson(response, 404, { error: 'API route not found.' });
}

async function serveStatic(request, response, url) {
  if (!['GET', 'HEAD'].includes(request.method || 'GET')) return sendJson(response, 405, { error: 'Method not allowed.' });
  let route = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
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
    file = path.join(PUBLIC_DIR, 'index.html');
  }
  try {
    const data = await fs.promises.readFile(file);
    const headers = { 'Content-Type': MIME_TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'Cache-Control': path.extname(file) === '.html' ? 'no-cache' : 'public, max-age=3600' };
    response.writeHead(200, headers);
    if (request.method === 'HEAD') response.end(); else response.end(data);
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
  response.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS');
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
const failedLogins = new Map(); // ip -> { count, resetAt }
function clientIp(request) {
  return String(request.headers['x-forwarded-for'] || request.socket.remoteAddress || '').split(',')[0].trim();
}
function checkAccess(request, response) {
  if (!config.accessPassword) return true;
  const ip = clientIp(request);
  const record = failedLogins.get(ip);
  if (record && record.resetAt > Date.now() && record.count >= 10) {
    response.writeHead(429, { 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': '900' });
    response.end('Too many failed sign-in attempts. Try again in 15 minutes.');
    return false;
  }
  const header = String(request.headers.authorization || '');
  if (header.startsWith('Bearer ')) {
    const supplied = header.slice(7).trim();
    const hash = crypto.createHash('sha256').update(supplied).digest('hex');
    const device = (getState().devices || []).find((item) => item.tokenHash && (!item.expiresAt || new Date(item.expiresAt).getTime() > Date.now()) && safeEqual(item.tokenHash, hash));
    if (device) {
      request.apexDeviceId = device.id;
      if (!device.lastSeenAt || Date.now() - new Date(device.lastSeenAt).getTime() > 60000) {
        void updateState((draft) => { const match = (draft.devices || []).find((item) => item.id === device.id); if (match) match.lastSeenAt = new Date().toISOString(); });
      }
      failedLogins.delete(ip);
      return true;
    }
  }
  const now = Date.now();
  const next = record && record.resetAt > now ? record : { count: 0, resetAt: now + 15 * 60 * 1000 };
  next.count += 1;
  failedLogins.set(ip, next);
  response.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify({ error: 'Sign in required.' }));
  return false;
}
setInterval(() => { const now = Date.now(); for (const [ip, r] of failedLogins) if (r.resetAt <= now) failedLogins.delete(ip); }, 10 * 60 * 1000).unref();

const server = http.createServer(async (request, response) => {
  try {
    const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
    // Unauthenticated, minimal health check for hosting platforms.
    if (url.pathname === '/healthz') { response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); return response.end('ok'); }
    if (!applyCors(request, response)) { response.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' }); return response.end('Origin not allowed.'); }
    if (request.method === 'OPTIONS') { response.writeHead(204); return response.end(); }
    const isLogin = url.pathname === '/api/auth/login' && request.method === 'POST';
    const isStatic = !url.pathname.startsWith('/api/');
    if (!isLogin && !isStatic && !checkAccess(request, response)) return;
    if (url.pathname.startsWith('/api/')) {
      if (!['GET', 'POST', 'PATCH', 'DELETE'].includes(request.method || 'GET')) return sendJson(response, 405, { error: 'Method not allowed.' });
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
  console.log(`  AI mode: ${config.apiKey ? `live (${getState().settings.model || config.model})` : 'demo (no API key configured)'}`);
  console.log('  Stop the server with Ctrl+C in this terminal.\n');
});

setInterval(() => { void checkDueReminders(); }, 15000).unref();

process.on('SIGINT', () => { console.log('\nAPEX Studio stopped.'); server.close(() => process.exit(0)); });
process.on('SIGTERM', () => { server.close(() => process.exit(0)); });
