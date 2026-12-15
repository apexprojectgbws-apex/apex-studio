const API_BASE = String(window.APEX_API_BASE || '').replace(/\/$/, '');
const TOKEN_KEY = 'apex-access-token';
// APEX speaks with the phone's or browser's own voice by default. A server (cloud) voice is only used when the server says one is
// set up (health.tts.ready). Server voice patience: base wait plus a little per character. A cloud voice that is slower than this
// is skipped so the phone's own voice speaks at once; it is tried again after the cool-off.
const VOICE_WAIT_MS = 4000;
const VOICE_WAIT_PER_CHAR_MS = 15;
const VOICE_COOLOFF_SHORT_MS = 30 * 1000;
const VOICE_COOLOFF_LONG_MS = 5 * 60 * 1000;
const voiceGate = { until: 0, message: '', off: false };
const DEVICE_KEY = 'apex-device-id';
const readToken = () => { try { return localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; } };
const saveToken = (value) => { try { value ? localStorage.setItem(TOKEN_KEY, value) : localStorage.removeItem(TOKEN_KEY); } catch { /* storage unavailable */ } };
function deviceId() {
  try { let id = localStorage.getItem(DEVICE_KEY); if (!id) { id = `apex_${(crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}_${Math.random().toString(36).slice(2)}`).replaceAll('-', '')}`; localStorage.setItem(DEVICE_KEY, id); } return id; }
  catch { return `apex_${Math.random().toString(36).slice(2)}_${Date.now()}`; }
}
function deviceInfo() {
  const ua = navigator.userAgent || '';
  const type = /ipad|tablet/i.test(ua) ? 'tablet' : /mobile|android|iphone/i.test(ua) ? 'mobile' : 'desktop';
  const browser = /Edg\//.test(ua) ? 'Microsoft Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const platform = navigator.userAgentData?.platform || navigator.platform || 'Unknown platform';
  let deviceName = `${platform} · ${browser}`;
  if (type === 'mobile') deviceName = `${/iphone/i.test(ua) ? 'iPhone' : /android/i.test(ua) ? 'Android phone' : 'Mobile device'} · ${browser}`;
  if (type === 'tablet') deviceName = `Tablet · ${browser}`;
  return { deviceId: deviceId(), deviceName, deviceType: type, browser, platform };
}
// Short "unlocked" animation after a correct password: a check mark draws itself, a welcome line appears, then the screen lifts away.
function playUnlock(overlay, form, payload) {
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  try {
    form.classList.add('unlocking');
    form.innerHTML = '<div class="apex-unlock" role="status"><svg class="apex-unlock-ring" viewBox="0 0 72 72" aria-hidden="true"><circle cx="36" cy="36" r="31" pathLength="1"/><path d="M22 37.5l9.5 9.5L51 26" pathLength="1"/></svg><h2>Access granted.</h2><p>Opening APEX Studio…</p></div>';
    overlay.classList.add('unlocked');
    void payload;
  } catch { /* if the animation cannot run, just continue */ }
  setTimeout(() => { overlay.classList.add('leaving'); setTimeout(() => overlay.remove(), reduce ? 50 : 450); }, reduce ? 250 : 1100);
}
let pendingLogin = null;
function askForPassword(message) {
  if (pendingLogin) return pendingLogin;
  pendingLogin = new Promise((resolve, reject) => {
    const overlay = document.createElement('div');
    overlay.className = 'apex-auth-overlay';
    overlay.innerHTML = `<form class="apex-auth-card"><div class="apex-auth-mark">A</div><span class="eyebrow">APEX STUDIO / SECURE ACCESS</span><h2>Welcome back.</h2><p class="apex-auth-message"></p><label for="apexAccessPassword">Access password</label><input id="apexAccessPassword" name="apex-access-code" type="password" value="" autocomplete="new-password" autocapitalize="off" autocorrect="off" spellcheck="false" data-lpignore="true" data-1p-ignore data-form-type="other" placeholder="Enter your password" required /><div class="apex-auth-error" role="alert"></div><button class="button primary" type="submit">Sign in <span aria-hidden="true">↗</span></button></form>`;
    overlay.querySelector('.apex-auth-message').textContent = message;
    overlay.querySelector('form').addEventListener('submit', async (event) => {
      event.preventDefault(); const form = event.currentTarget; const input = form.querySelector('input'); const button = form.querySelector('button');
      button.disabled = true; button.textContent = 'Checking…'; form.querySelector('.apex-auth-error').textContent = '';
      try {
        const response = await fetch(`${API_BASE}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: input.value, ...deviceInfo() }) });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.error || 'Sign in failed.');
        saveToken(payload.token); pendingLogin = null; playUnlock(overlay, form, payload); resolve(payload);
      } catch (error) { form.querySelector('.apex-auth-error').textContent = error.message; button.disabled = false; button.textContent = 'Sign in ↗'; input.focus(); }
    });
    document.body.appendChild(overlay);
    try { window.apexSplashHide?.(); } catch { /* the start-up animation is already gone */ }
    const field = overlay.querySelector('input'); let typed = false;
    field.addEventListener('keydown', () => { typed = true; });
    field.addEventListener('paste', () => { typed = true; });
    // Browsers may autofill a saved password after the form appears; wipe anything the user did not type.
    [0, 100, 400, 1000].forEach((ms) => setTimeout(() => { if (!typed && field.value) field.value = ''; }, ms));
    field.focus();
  });
  return pendingLogin;
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// Asks the server's open /ping page what is wrong: asleep/unreachable, or awake but this website's address is not allowed.
async function ping(timeoutMs = 20000) {
  const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${API_BASE}/ping`, { cache: 'no-store', signal: controller.signal });
    if (!response.ok) return { reachable: true, ok: false, status: response.status };
    return { reachable: true, ok: true, ...(await response.json().catch(() => ({}))) };
  } catch { return { reachable: false, ok: false }; }
  finally { clearTimeout(timer); }
}
async function request(path, options = {}, attempt = 0) {
  const headers = { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) };
  const token = readToken(); if (token) headers.Authorization = `Bearer ${token}`;
  let response;
  const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), options.timeoutMs || 60000);
  try { response = await fetch(`${API_BASE}${path}`, { ...options, headers, signal: options.signal || controller.signal }); clearTimeout(timer); }
  catch { clearTimeout(timer); throw new Error(API_BASE ? 'Cannot reach the APEX backend. If it was asleep, wait a minute and try again.' : 'Cannot reach the APEX server.'); }
  if (response.status === 401 && !path.startsWith('/api/auth/') && attempt < 2) {
    saveToken(''); await askForPassword(attempt ? 'That password was not accepted. Try again.' : 'Sign in to register this device with APEX Studio.');
    return request(path, options, attempt + 1);
  }
  const text = await response.text(); let payload = {};
  try { payload = text ? JSON.parse(text) : {}; } catch { payload = { error: text || 'The server returned an invalid response.' }; }
  if (!response.ok) throw new Error(payload.error || `Request failed (${response.status}).`);
  return payload;
}
const json = (method, body) => ({ method, body: JSON.stringify(body) });

export const api = {
  request,
  base: () => API_BASE,
  defaultBase: () => String(window.APEX_DEFAULT_BACKEND || ''),
  setBase: (value) => { try { value ? localStorage.setItem('apex-api-base', String(value).replace(/\/+$/, '')) : localStorage.removeItem('apex-api-base'); } catch { /* storage blocked */ } },
  ping, sleep,
  devices: () => request('/api/devices'),
  revokeDevice: (id) => request(`/api/devices/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  requestInstall: (id) => request(`/api/devices/${encodeURIComponent(id)}/install-request`, { method: 'POST', body: '{}' }),
  cancelInstallRequest: (id) => request(`/api/devices/${encodeURIComponent(id)}/install-request`, { method: 'DELETE' }),
  pendingInstall: () => request('/api/install-request'),
  ackInstall: () => request('/api/install-request/ack', { method: 'POST', body: '{}' }),
  logout: async () => { try { await request('/api/auth/logout', { method: 'POST', body: '{}' }); } finally { saveToken(''); } },
  health: () => request('/api/health'),
  state: () => request('/api/state'),
  chat: (messages, { voice = false, language = '' } = {}) => request('/api/chat', json('POST', { messages, voice, language })),
  // Called with the voice status the server reports in /api/health: with no cloud voice set up the server is never asked to speak,
  // so the phone's own voice starts at once.
  noteServerVoice: (tts) => { voiceGate.off = !(tts && tts.ready); },
  // Spoken reply: returns a WAV Blob made by a cloud voice on the server.
  // No waiting: if the server voice is slow (still starting up) or has failed, the caller gets an error straight away and the
  // phone's own voice speaks at once. After a failure the server voice is skipped for a while (voiceGate), so later sentences do not wait either.
  speak: async (text) => {
    if (voiceGate.off) throw Object.assign(new Error('No server voice is set up'), { status: 503, skipped: true });
    if (Date.now() < voiceGate.until) throw Object.assign(new Error(voiceGate.message || 'The server voice is not available right now.'), { status: 503, skipped: true });
    const headers = { 'Content-Type': 'application/json' };
    const token = readToken(); if (token) headers.Authorization = `Bearer ${token}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), VOICE_WAIT_MS + String(text || '').length * VOICE_WAIT_PER_CHAR_MS);
    const giveUp = (message, status, coolOffMs) => {
      if (coolOffMs) { voiceGate.until = Date.now() + coolOffMs; voiceGate.message = message; }
      return Object.assign(new Error(message), status ? { status } : {});
    };
    try {
      let response;
      try { response = await fetch(`${API_BASE}/api/tts`, { method: 'POST', headers, body: JSON.stringify({ text }), signal: controller.signal }); }
      catch (error) {
        throw error?.name === 'AbortError' ? giveUp('The server voice is too slow', 504, VOICE_COOLOFF_SHORT_MS) : giveUp('Cannot reach the APEX server to speak', 0, VOICE_COOLOFF_SHORT_MS);
      }
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        const message = payload.error || `Speech request failed (${response.status}).`;
        // 400 = nothing to say, 401 = sign in again: neither means the voice is broken. Anything else is a setup problem that will not fix itself in seconds.
        throw giveUp(message, response.status, response.status === 400 || response.status === 401 ? 0 : VOICE_COOLOFF_LONG_MS);
      }
      let blob;
      try { blob = await response.blob(); }
      catch { throw giveUp('The server voice was cut off', 504, VOICE_COOLOFF_SHORT_MS); }
      voiceGate.until = 0; voiceGate.message = '';
      return blob;
    } finally { clearTimeout(timer); }
  },
  transcribe: (blob, language = '') => request(`/api/transcribe${language ? `?language=${encodeURIComponent(language)}` : ''}`, { method: 'POST', body: blob, headers: { 'Content-Type': blob.type || 'application/octet-stream' } }),
  testAI: () => request('/api/test-ai', json('POST', {})),
  settings: (settings) => request('/api/settings', json('PATCH', settings)),
  createTask: (task) => request('/api/tasks', json('POST', task)),
  updateTask: (id, task) => request(`/api/tasks/${encodeURIComponent(id)}`, json('PATCH', task)),
  deleteTask: (id) => request(`/api/tasks/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  createReminder: (reminder) => request('/api/reminders', json('POST', reminder)),
  updateReminder: (id, reminder) => request(`/api/reminders/${encodeURIComponent(id)}`, json('PATCH', reminder)),
  deleteReminder: (id) => request(`/api/reminders/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  createNote: (note) => request('/api/notes', json('POST', note)),
  updateNote: (id, note) => request(`/api/notes/${encodeURIComponent(id)}`, json('PATCH', note)),
  deleteNote: (id) => request(`/api/notes/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  // Live sync stream (Server-Sent Events read with fetch, so the sign-in header can be sent).
  events: (signal) => { const headers = { Accept: 'text/event-stream' }; const token = readToken(); if (token) headers.Authorization = `Bearer ${token}`; return fetch(`${API_BASE}/api/events`, { headers, signal, cache: 'no-store' }); },
  pushChat: (messages) => request('/api/chat/messages', json('POST', { messages })),
  clearChat: () => request('/api/chat/messages', { method: 'DELETE' }),
  createMemory: (content) => request('/api/memories', json('POST', { content })),
  deleteMemory: (id) => request(`/api/memories/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  deleteAllMemories: () => request('/api/memories?all=true', { method: 'DELETE' }),
};
