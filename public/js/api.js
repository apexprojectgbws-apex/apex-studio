const API_BASE = String(window.APEX_API_BASE || '').replace(/\/$/, '');
const TOKEN_KEY = 'apex-access-token';
const readToken = () => { try { return localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; } };
const saveToken = (value) => { try { value ? localStorage.setItem(TOKEN_KEY, value) : localStorage.removeItem(TOKEN_KEY); } catch { /* storage unavailable */ } };

// Only used when the backend is on a different address (Firebase Hosting + Render).
// When the site and backend share an address, the browser's own sign-in box is used instead.
let pendingLogin = null;
function askForPassword(message) {
  if (pendingLogin) return pendingLogin;
  pendingLogin = new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.style.cssText = 'position:fixed;inset:0;z-index:9999;display:grid;place-items:center;background:rgba(0,0,0,.72);font-family:inherit';
    overlay.innerHTML = '<form style="background:#fff;color:#111;padding:28px;max-width:340px;width:90%;border-radius:12px;display:grid;gap:12px"><strong style="font-size:18px">APEX Studio sign in</strong><span class="apex-login-msg" style="font-size:13px;color:#555"></span><input type="password" autocomplete="current-password" placeholder="Access password" style="padding:10px;font-size:15px;border:1px solid #bbb;border-radius:8px" required /><button type="submit" style="padding:10px;font-size:15px;border:0;border-radius:8px;background:#111;color:#fff;cursor:pointer">Sign in</button></form>';
    overlay.querySelector('.apex-login-msg').textContent = message;
    overlay.querySelector('form').addEventListener('submit', (event) => {
      event.preventDefault();
      const value = overlay.querySelector('input').value;
      overlay.remove();
      pendingLogin = null;
      resolve(value);
    });
    document.body.appendChild(overlay);
    overlay.querySelector('input').focus();
  });
  return pendingLogin;
}

async function request(path, options = {}, attempt = 0) {
  const headers = { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) };
  const token = readToken();
  if (API_BASE && token) headers.Authorization = `Bearer ${token}`;
  let response;
  try { response = await fetch(`${API_BASE}${path}`, { ...options, headers }); }
  catch { throw new Error(API_BASE ? 'Cannot reach the APEX backend. If it was asleep, wait a minute and try again.' : 'Cannot reach the APEX server.'); }
  if (response.status === 401 && API_BASE && attempt < 3) {
    const password = await askForPassword(attempt > 0 ? 'That password was not accepted. Try again.' : 'Enter the access password to continue.');
    saveToken(password);
    return request(path, options, attempt + 1);
  }
  if (response.status === 401 && API_BASE) saveToken('');
  const text = await response.text();
  let payload = {};
  try { payload = text ? JSON.parse(text) : {}; } catch { payload = { error: text || 'The server returned an invalid response.' }; }
  if (!response.ok) throw new Error(payload.error || `Request failed (${response.status}).`);
  return payload;
}

const json = (method, body) => ({ method, body: JSON.stringify(body) });

export const api = {
  health: () => request('/api/health'),
  state: () => request('/api/state'),
  chat: (messages) => request('/api/chat', json('POST', { messages })),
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
  createMemory: (content) => request('/api/memories', json('POST', { content })),
  deleteMemory: (id) => request(`/api/memories/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  deleteAllMemories: () => request('/api/memories?all=true', { method: 'DELETE' }),
};
