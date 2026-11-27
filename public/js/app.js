import { api } from './api.js';
import { initExtras } from './extras.js?v=155';
import { initLive } from './live.js?v=171';
const PAGE_VERSION = '1.7.1'; // must match package.json; used to spot old/new files mixed together

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const MAIN = $('#mainContent');
const sidebar = $('#sidebar');
const toastRegion = $('#toastRegion');
const modalBackdrop = $('#modalBackdrop');

// Small synthesized UI sounds: no audio files, tracking, or external requests.
const SOUND_STORAGE_KEY = 'apex-ui-sounds';
let soundEnabled = localStorage.getItem(SOUND_STORAGE_KEY) !== 'off';
let audioContext = null;
function updateSoundToggle() {
  const button = $('#soundToggle');
  if (!button) return;
  button.setAttribute('aria-pressed', String(soundEnabled));
  button.setAttribute('aria-label', soundEnabled ? 'Turn interface sounds off' : 'Turn interface sounds on');
  button.title = soundEnabled ? 'Interface sounds on' : 'Interface sounds off';
  button.innerHTML = svgIcon(soundEnabled ? 'music' : 'musicoff', 16);
  button.classList.toggle('is-muted', !soundEnabled);
}
function playUiSound(kind = 'click') {
  if (!soundEnabled) return;
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    if (!audioContext) audioContext = new AudioContextClass();
    if (audioContext.state === 'suspended') audioContext.resume();
    const notes = kind === 'success' ? [640, 820] : kind === 'error' ? [245] : [560];
    const now = audioContext.currentTime;
    notes.forEach((frequency, index) => {
      const start = now + index * (kind === 'success' ? 0.075 : 0);
      const oscillator = audioContext.createOscillator();
      const gain = audioContext.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.setValueAtTime(frequency, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(kind === 'click' ? 0.022 : 0.03, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + (kind === 'error' ? 0.13 : 0.085));
      oscillator.connect(gain);
      gain.connect(audioContext.destination);
      oscillator.start(start);
      oscillator.stop(start + (kind === 'error' ? 0.14 : 0.095));
    });
  } catch { /* audio is optional; never let it interrupt an action */ }
}
applyTheme(currentTheme(), false);

let liveApi = null; // live voice mode (set up further down)
const ui = {
  page: location.hash.replace('#', '') || 'overview',
  xiaozhiConversations: [],
  selectedXiaoZhiConversationId: null,
  xiaozhiConversationOffset: 0,
  xiaozhiMetricsRange: '7d',
  health: null,
  state: null,
  chat: [],
  chatSending: false,
  taskFilter: 'all',
  taskSearch: '',
  noteSearch: '',
  selectedNoteId: null,
  noteDirty: false,
  remindersSnapshot: new Set(),
  activitySnapshot: new Set(),
  pendingReminderAlertIds: new Set(),
};

const pages = {
  overview: { title: 'Overview', eyebrow: 'YOUR WORKSPACE', subtitle: 'One place to think, plan, and get things done.' },
  assistant: { title: 'Assistant', eyebrow: 'APEX / CONVERSATION', subtitle: 'Give APEX a task, ask a question, or manage your workspace in plain language.' },
  conversations: { title: 'Voice conversations', eyebrow: 'VOICE / TRANSCRIPT ARCHIVE', subtitle: 'Browse the recognized user messages and assistant replies received from your voice server.' },
  metrics: { title: 'Voice metrics', eyebrow: 'VOICE / PERFORMANCE', subtitle: 'Review message volume and response times that the voice server reports to Studio.' },
  tasks: { title: 'Tasks', eyebrow: 'PLAN / EXECUTE', subtitle: 'Break the build into manageable steps. Mark progress as you go.' },
  reminders: { title: 'Reminders', eyebrow: 'KEEP YOUR WORD', subtitle: 'Schedule a nudge for something you need to come back to.' },
  notes: { title: 'Memory & notes', eyebrow: 'CAPTURE / RECALL', subtitle: 'Keep project notes together. Saved memory is optional and always visible here.' },
  devices: { title: 'Devices', eyebrow: 'ACCOUNT / ACTIVE SESSIONS', subtitle: 'See every device signed in to APEX Studio and manage access.' },
  search: { title: 'Search', eyebrow: 'FIND ANYTHING', subtitle: 'Search tasks, notes, reminders, memories and voice transcripts in one place.' },
  hardware: { title: 'Hardware', eyebrow: 'BUILD / CHECKLIST', subtitle: 'Track every hardware test for the APEX device, with notes, until the build is ready.' },
  demo: { title: 'Demo', eyebrow: 'EXHIBITION / READY', subtitle: 'Your demo script, a fallback recording in case something fails, and presentation mode.' },
  connections: { title: 'Connections', eyebrow: 'SYSTEM / INTEGRATIONS', subtitle: 'See what is connected now and what comes next for APEX.' },
  settings: { title: 'Settings', eyebrow: 'PREFERENCES / SECURITY', subtitle: 'Control the model, memory, and your local workspace.' },
};

// Display-only: never show the old device-vendor name in the UI (also covers older saved activity lines).
function brandText(value = '') { return String(value).replace(/xiao[\s-]?zhi/gi, 'Voice'); }
function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
}

const SVG_PATHS = {
  download: '<path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 19.5h14"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"/>',
  stopsq: '<rect x="7" y="7" width="10" height="10" rx="2"/>',
  volume: '<path d="M4 9.5v5h3.5l4.5 4v-13l-4.5 4H4Z"/><path d="M15.5 9a4.5 4.5 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/>',
  volumeoff: '<path d="M4 9.5v5h3.5l4.5 4v-13l-4.5 4H4Z"/><path d="m16 9.5 5 5M21 9.5l-5 5"/>',
  arrowup: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  musicoff: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/><path d="M3 3l18 18"/>',
  calc: '<rect x="5" y="3.5" width="14" height="17" rx="2"/><path d="M8.5 8h7M8.5 12.5h2M13.5 12.5h2M8.5 16.5h2M13.5 16.5h2"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  arrowdown: '<path d="M12 5v14M6 13l6 6 6-6"/>',
  upright: '<path d="M7 17 17 7M8 7h9v9"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  refresh: '<path d="M20 12a8 8 0 0 1-14 5.3M4 12a8 8 0 0 1 14-5.3"/><path d="M18 3v4h-4M6 21v-4h4"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/>',
  overview: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.4"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.4"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.4"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.4"/>',
  assistant: '<path d="m12 3 1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7L12 3Z"/><path d="m19 15 .8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15Z"/>',
  tasks: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="m3.5 6 .8.8 1.6-1.7M3.5 12l.8.8 1.6-1.7M3.5 18l.8.8 1.6-1.7"/>',
  reminders: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3.5 2"/>',
  notes: '<path d="M6 3.5h8.5L19 8v12.5H6z"/><path d="M14.5 3.5V8H19"/><path d="M9.5 12.5h6M9.5 16.5h6"/>',
  connections: '<rect x="4" y="4" width="6" height="6" rx="1.5"/><rect x="14" y="14" width="6" height="6" rx="1.5"/><path d="M10 7h3a4 4 0 0 1 4 4v3M14 17h-3a4 4 0 0 1-4-4v-3"/>',
  settings: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  groq: '<path d="M12 3.5a8.5 8.5 0 1 0 8.5 8.5"/><path d="M12 7.5a4.5 4.5 0 1 0 4.5 4.5"/><path d="M16.5 7.5h4v4"/><path d="M16.5 11.5 21 7"/>',
  device: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M9 9h6v6H9zM9 1.5v2.5M15 1.5v2.5M9 20v2.5M15 20v2.5M1.5 9H4M1.5 15H4M20 9h2.5M20 15h2.5"/>',
  music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  database: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M20.5 14A8.5 8.5 0 0 1 10 3.5 8.5 8.5 0 1 0 20.5 14Z"/>',
  shield: '<path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z"/><path d="m9 12 2 2 4-4"/>',
  server: '<rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01M11 7.5h6M11 16.5h6"/>',
  external: '<path d="M14 3h7v7M21 3l-10 10"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  lock: '<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 1 1 8 0v3M12 14v3"/>',
};
function svgIcon(name, size = 18) {
  const path = SVG_PATHS[name] || SVG_PATHS.assistant;
  return `<svg class="icon-svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
}
updateSoundToggle();
function currentTheme() { return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'; }
function applyTheme(theme, persist = true) {
  const next = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = next;
  const colorScheme = document.querySelector('meta[name="color-scheme"]');
  const themeColor = document.querySelector('meta[name="theme-color"]');
  if (colorScheme) colorScheme.content = next === 'dark' ? 'dark' : 'light';
  if (themeColor) themeColor.content = next === 'dark' ? '#0b0b0b' : '#f7f7f4';
  if (persist) { try { localStorage.setItem('apex-theme', next); } catch { /* theme can still apply for this session */ } }
  return next;
}

function renderRichText(text = '') {
  let safe = escapeHtml(text);
  safe = safe.replace(/`([^`]+)`/g, '<code>$1</code>');
  safe = safe.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  return safe;
}

function formatDate(date, options = { dateStyle: 'medium' }) {
  const value = new Date(date);
  if (Number.isNaN(value.getTime())) return 'Not set';
  return new Intl.DateTimeFormat('en-IN', { ...options }).format(value);
}
function formatRelative(date) {
  const value = new Date(date).getTime();
  if (Number.isNaN(value)) return 'just now';
  const delta = Math.round((value - Date.now()) / 1000);
  const abs = Math.abs(delta);
  if (abs < 60) return delta < 0 ? 'just now' : 'in a moment';
  if (abs < 3600) return `${Math.round(abs / 60)} min${Math.round(abs / 60) === 1 ? '' : 's'} ${delta < 0 ? 'ago' : 'from now'}`;
  if (abs < 86400) return `${Math.round(abs / 3600)} hr${Math.round(abs / 3600) === 1 ? '' : 's'} ${delta < 0 ? 'ago' : 'from now'}`;
  return formatDate(date);
}
function dateForInput(date) {
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}
function inputDateToIso(value) {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString();
}
function timeGreeting() {
  const hour = new Date().getHours();
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
}
function state() { return ui.state || { tasks: [], reminders: [], notes: [], memories: [], activity: [], settings: { model: 'openai/gpt-oss-120b', reasoningEffort: 'low', memoryEnabled: false } }; }
function openTasks() { return state().tasks.filter((task) => task.status !== 'done'); }
function activeReminders() { return state().reminders.filter((item) => item.status !== 'complete'); }
function dismissToast(toast) {
  if (!toast || toast.dataset.leaving) return;
  toast.dataset.leaving = '1';
  toast.style.height = `${toast.offsetHeight}px`;
  void toast.offsetHeight;
  toast.classList.add('leaving');
  toast.style.height = '0px';
  window.setTimeout(() => toast.remove(), 460);
}
function notifyToast(message, kind = 'success', delay = 3600) {
  playUiSound(kind === 'error' ? 'error' : 'success');
  const text = String(message);
  const limit = window.matchMedia('(max-width: 700px)').matches ? 3 : 5;
  const live = () => [...toastRegion.children].filter((t) => !t.dataset.leaving);
  live().filter((t) => t.dataset.msg === text).forEach(dismissToast);
  while (live().length >= limit) dismissToast(live()[0]);
  const toast = document.createElement('div');
  toast.className = `toast ${kind === 'error' ? 'error' : ''}`;
  toast.dataset.msg = text;
  toast.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  toast.innerHTML = `<span class="toast-mark">${kind === 'error' ? '!' : svgIcon('check', 12)}</span><span>${escapeHtml(text)}</span>`;
  toastRegion.append(toast);
  const h = toast.offsetHeight;
  toast.style.height = '0px'; toast.classList.add('entering');
  void toast.offsetHeight;
  requestAnimationFrame(() => { toast.classList.remove('entering'); toast.style.height = `${h}px`; });
  window.setTimeout(() => { if (!toast.dataset.leaving) toast.style.height = ''; }, 480);
  window.setTimeout(() => dismissToast(toast), delay);
}
function markBusy(button, busy, busyText = 'Working…') {
  if (!button) return;
  if (busy) {
    button.dataset.originalText = button.innerHTML;
    button.disabled = true;
    button.innerHTML = `<span class="typing-dots"><i></i><i></i><i></i></span> ${escapeHtml(busyText)}`;
  } else {
    button.disabled = false;
    if (button.dataset.originalText) button.innerHTML = button.dataset.originalText;
    delete button.dataset.originalText;
  }
}
function setHealthLabels() {
  if (!ui.health) return;
  const live = ui.health.aiConfigured;
  $('#systemPill')?.classList.toggle('live', live);
  $('#systemPillText').textContent = live ? 'AI KEY CONFIGURED' : 'DEMO MODE';
  $('#sidebarModeLabel').textContent = live ? 'LIVE' : 'DEMO';
  $('#sidebarStatus').textContent = live ? 'API key configured' : 'All systems local';
  $('#topbarDate').textContent = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: '2-digit' }).format(new Date()).toUpperCase();
}
function syncNavState(page) {
  $$('.nav-item[data-page]').forEach((link) => {
    const on = link.dataset.page === page;
    link.classList.toggle('active', on);
    if (on) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
  });
}
// Mobile navigation drawer: scrim, aria state, focus containment (inert) and scroll lock.
const drawerQuery = window.matchMedia('(max-width: 960px)');
function setSidebar(open, focusTarget = 'menu') {
  const menu = $('#mobileMenu');
  const active = Boolean(open) && drawerQuery.matches;
  sidebar.classList.toggle('open', active);
  document.documentElement.classList.toggle('drawer-open', active);
  const column = $('.main-column');
  if (column) column.inert = active;
  menu?.setAttribute('aria-expanded', String(active));
  menu?.setAttribute('aria-label', active ? 'Close navigation' : 'Open navigation');
  if (active) window.setTimeout(() => { const target = $('.nav-item.active', sidebar) || $('#sidebarClose'); target?.focus({ preventScroll: true }); target?.scrollIntoView?.({ block: 'nearest' }); }, 30);
  else if (focusTarget === 'menu') menu?.focus({ preventScroll: true });
  else if (focusTarget === 'main') MAIN.focus({ preventScroll: true });
}
function setPage(page, { updateHash = true } = {}) {
  if (!pages[page]) page = 'overview';
  MAIN.classList.remove('page-enter');
  void MAIN.offsetWidth;
  MAIN.classList.add('page-enter');
  if (page !== ui.page) { cancelRecording(); liveApi?.close(); }
  ui.page = page;
  if (updateHash && location.hash !== `#${page}`) history.replaceState(null, '', `#${page}`);
  const drawerWasOpen = sidebar.classList.contains('open');
  setSidebar(false, drawerWasOpen ? 'main' : null);
  syncNavState(page);
  $('#breadcrumbCurrent').textContent = pages[page].title;
  document.title = `${pages[page].title} — APEX Studio`;
  const announcer = $('#routeAnnouncer'); if (announcer) announcer.textContent = `${pages[page].title} page`;
  const metaDesc = document.querySelector('meta[name="description"]');
  const pageDesc = `${pages[page].subtitle} APEX Studio is a local control room for your personal AI assistant.`;
  const clampedDesc = pageDesc.length <= 160 ? pageDesc : pages[page].subtitle;
  if (metaDesc) metaDesc.content = clampedDesc;
  for (const [attr, key, value] of [['property', 'og:title', document.title], ['name', 'twitter:title', document.title], ['property', 'og:description', clampedDesc], ['name', 'twitter:description', clampedDesc]]) { const tag = document.querySelector(`meta[${attr}="${key}"]`); if (tag) tag.content = value; }
  renderCurrentPage();
}
function pageHead(page, action = '') {
  const item = pages[page];
  return `<div class="page-head"><div><span class="eyebrow">${item.eyebrow}</span><h1 class="page-title">${item.title}</h1><p class="page-subtitle">${item.subtitle}</p></div>${action ? `<div class="button-row">${action}</div>` : ''}</div>`;
}
function emptyState(icon, title, description, action = '') {
  return `<div class="empty-state"><div class="empty-mark">${icon}</div><h3>${escapeHtml(title)}</h3><p>${escapeHtml(description)}</p>${action}</div>`;
}
function priorityPill(priority) {
  const value = ['low', 'medium', 'high'].includes(priority) ? priority : 'medium';
  return `<span class="priority-pill ${value}">${value}</span>`;
}
function activityIcon(type) {
  const names = { task: 'tasks', reminder: 'reminders', note: 'notes', memory: 'shield', chat: 'assistant', settings: 'settings', system: 'connections', xiaozhi: 'server', search: 'search' };
  return svgIcon(names[type] || 'connections', 16);
}
function renderActivity(items, limit = 5) {
  const list = items.slice(0, limit);
  if (!list.length) return '<div class="empty-inline">Your recent actions will appear here.</div>';
  return `<div class="activity-list">${list.map((item) => `<div class="activity-item"><div class="activity-dot">${activityIcon(item.type)}</div><div><div class="activity-message">${escapeHtml(brandText(item.message))}</div><div class="activity-time">${escapeHtml(formatRelative(item.at).toUpperCase())}</div></div></div>`).join('')}</div>`;
}
function renderTaskPreview(task) {
  const done = task.status === 'done';
  return `<div class="task-preview"><button class="check-button ${done ? 'done' : ''}" data-action="toggle-task" data-id="${task.id}" title="${done ? 'Mark as open' : 'Mark done'}" aria-label="${done ? 'Mark as open' : 'Mark done'}">${done ? svgIcon('check', 12) : ''}</button><div><div class="task-preview-title ${done ? 'is-done' : ''}">${escapeHtml(task.title)}</div>${task.description ? `<div class="task-preview-description">${escapeHtml(task.description)}</div>` : ''}</div>${priorityPill(task.priority)}</div>`;
}
function renderOverview() {
  const tasks = openTasks();
  const doneCount = state().tasks.filter((task) => task.status === 'done').length;
  const reminders = activeReminders();
  const notes = state().notes || [];
  const memories = state().memories || [];
  const nextActions = [...tasks].sort((a, b) => ({ high: 0, medium: 1, low: 2 }[a.priority] - ({ high: 0, medium: 1, low: 2 }[b.priority]))).slice(0, 4);
  const hero = `<section class="overview-hero"><div class="hero-copy"><div class="hero-kicker">${timeGreeting().toUpperCase()} / OPERATOR</div><h2 class="hero-title">Think clearly.<br><span>Make things happen.</span></h2><p class="hero-description">Your APEX workspace is ready. Start with a question, turn an idea into a task, or build the next piece of your assistant.</p><div class="hero-actions"><button class="button primary" data-page="assistant"><span class="button-icon">${svgIcon('assistant', 15)}</span> Talk to APEX ${svgIcon('upright', 14)}</button><button class="button ghost" data-page="tasks">Open task list ${svgIcon('arrow', 15)}</button></div></div><div class="hero-visual"><span class="orbit-label">PERSONAL INTELLIGENCE / 001</span><div class="orbit-mark"><span class="orbit-a">A</span></div><span class="hero-orbit-caption">SYSTEM READY / ${ui.health?.aiConfigured ? 'AI CONNECTED' : 'DEMO READY'}</span></div></section>`;
  return `${pageHead('overview', `<button class="button" data-action="refresh"><span class="button-icon">${svgIcon('refresh', 15)}</span> Refresh</button><button class="button primary" data-action="quick-add-task"><span class="button-icon">${svgIcon('plus', 15)}</span> New task</button>`)}${hero}
  <section class="stats-grid" aria-label="Workspace statistics">
    <article class="stat-card"><div class="stat-top"><span>Open tasks</span><span class="stat-icon">${svgIcon('tasks', 18)}</span></div><div class="stat-number">${String(tasks.length).padStart(2, '0')}</div><div class="stat-caption">${(doneCount) ? (doneCount) + ' completed so far' : 'None completed yet'}</div></article>
    <article class="stat-card"><div class="stat-top"><span>Reminders</span><span class="stat-icon">${svgIcon('reminders', 18)}</span></div><div class="stat-number">${String(reminders.length).padStart(2, '0')}</div><div class="stat-caption">Upcoming nudges</div></article>
    <article class="stat-card"><div class="stat-top"><span>Project notes</span><span class="stat-icon">${svgIcon('notes', 18)}</span></div><div class="stat-number">${String(notes.length).padStart(2, '0')}</div><div class="stat-caption">Saved in this workspace</div></article>
    <article class="stat-card"><div class="stat-top"><span>Saved memories</span><span class="stat-icon">${svgIcon('shield', 18)}</span></div><div class="stat-number">${String(memories.length).padStart(2, '0')}</div><div class="stat-caption">${state().settings.memoryEnabled ? 'Opt-in memory is on' : 'Memory is switched off'}</div></article>
  </section>
  ${extras.liveSlotHtml}
  <section class="dashboard-grid">
    <article class="panel"><div class="panel-head"><div><h2 class="panel-title">Next up</h2><span class="panel-meta">TASK QUEUE / ${String(tasks.length).padStart(2, '0')} OPEN</span></div><button class="link-button" data-page="tasks">View all ${svgIcon('arrow', 15)}</button></div><div class="panel-body">${nextActions.length ? `<div class="task-preview-list">${nextActions.map(renderTaskPreview).join('')}</div>` : emptyState(svgIcon('tasks', 22), 'Nothing pending', 'Add your next step to keep the APEX build moving.', '<button class="button small" data-action="quick-add-task">Create a task +</button>')}</div></article>
    <article class="panel"><div class="panel-head"><div><h2 class="panel-title">Quick actions</h2><span class="panel-meta">SHORTCUTS / 04</span></div><span class="panel-meta kbd-hint">⌘ A</span></div><div class="panel-body"><div class="quick-actions-grid"><button class="quick-action" data-page="assistant"><span class="qa-top"><span class="qa-chip"><span class="qa-icon">${svgIcon('assistant', 20)}</span></span><span class="qa-arrow" aria-hidden="true">${svgIcon('upright', 13)}</span></span><span class="qa-text"><strong>Ask APEX</strong><small>Think through an idea</small></span></button><button class="quick-action" data-action="quick-add-task"><span class="qa-top"><span class="qa-chip"><span class="qa-icon">${svgIcon('plus', 20)}</span></span><span class="qa-arrow" aria-hidden="true">${svgIcon('upright', 13)}</span></span><span class="qa-text"><strong>Add a task</strong><small>Make the next step clear</small></span></button><button class="quick-action" data-action="quick-add-reminder"><span class="qa-top"><span class="qa-chip"><span class="qa-icon">${svgIcon('reminders', 20)}</span></span><span class="qa-arrow" aria-hidden="true">${svgIcon('upright', 13)}</span></span><span class="qa-text"><strong>Set a reminder</strong><small>Remember it later</small></span></button><button class="quick-action" data-action="quick-add-note"><span class="qa-top"><span class="qa-chip"><span class="qa-icon">${svgIcon('notes', 20)}</span></span><span class="qa-arrow" aria-hidden="true">${svgIcon('upright', 13)}</span></span><span class="qa-text"><strong>Capture a note</strong><small>Keep a useful detail</small></span></button></div></div></article>
  </section>
  <section class="panel" style="margin-top:17px"><div class="panel-head"><div><h2 class="panel-title">Recent activity</h2><span class="panel-meta">LOCAL WORKSPACE / LAST ACTIONS</span></div><button class="link-button" data-page="connections">System status ${svgIcon('arrow', 15)}</button></div><div class="panel-body">${renderActivity(state().activity || [], 4)}</div></section>`;
}

function renderChatMessage(message) {
  const isUser = message.role === 'user';
  const time = message.at ? formatDate(message.at, { hour: '2-digit', minute: '2-digit' }) : '';
  const text = String(message.content || '');
  const paragraphs = text.split('\n').map((line) => `<p>${line ? renderRichText(line) : '&nbsp;'}</p>`).join('');
  const chips = !isUser && Array.isArray(message.toolsUsed) && message.toolsUsed.length ? `<div class="message-tools">${message.toolsUsed.map((tool) => `<span class="message-tool-chip">TOOL / ${escapeHtml(tool.replaceAll('_', ' ').toUpperCase())}</span>`).join('')}</div>` : '';
  return `<article class="message ${isUser ? 'user' : 'assistant'}"><div class="message-avatar">${isUser ? 'Y' : '<img src="/assets/apex-logo-white.png" alt="APEX" />'}</div><div class="message-body"><div class="message-author">${isUser ? 'YOU' : 'APEX'} ${time ? `<time>${escapeHtml(time)}</time>` : ''}</div><div class="message-content">${paragraphs}</div>${chips}</div></article>`;
}
function chatSuggestions() {
  return `<div class="suggestion-row"><button class="suggestion-chip" data-prompt="Help me plan the next three steps for APEX.">Plan the APEX build</button><button class="suggestion-chip" data-prompt="Add a task to test the ESP32-S3 microphone wiring">Create a task</button><button class="suggestion-chip" data-prompt="Calculate (12 + 8) / 4">Try a calculation</button><button class="suggestion-chip" data-prompt="What is the latest news today?">Today’s news</button><button class="suggestion-chip" data-prompt="What is the weather like today?">Weather</button><button class="suggestion-chip" data-prompt="help">Show demo commands</button></div>`;
}
const mic = { auto: false, heard: false, lastVoice: 0, floor: 0, state: 'idle', stream: null, recorder: null, chunks: [], ctx: null, raf: 0, tick: 0, startedAt: 0, peak: 0, cancelled: false, mime: '', epoch: 0 };
function renderAssistant() {
  if (!ui.chat.length) {
    ui.chat = [{ id: 'greeting', role: 'assistant', content: `Hey, I'm APEX. ${ui.health?.aiConfigured ? 'The AI key is configured, so I can use your connected model and local tools.' : 'I’m ready to help. Demo mode is active, so try a small command or connect an AI API key in Settings.'}\n\nI can organise tasks, create reminders, do basic calculations, keep project notes, and look up news, weather and facts on the internet. Nothing here can purchase items or make calls.` , at: new Date().toISOString() }];
    saveChat();
  }
  const settings = state().settings;
  const toolCount = 7;
  return `${pageHead('assistant', `<button class="button" data-action="clear-chat"><span class="button-icon">${svgIcon('refresh', 15)}</span> New conversation</button>`)}
  <div class="assistant-layout"><section class="chat-panel"><div class="chat-panel-head"><div class="assistant-profile"><div class="assistant-avatar"><img src="/assets/apex-logo-white.png" alt="APEX" /></div><div><div class="assistant-name">APEX ASSISTANT</div><div class="assistant-status ${ui.health?.aiConfigured ? 'is-live' : ''}"><span class="live-indicator"></span>${ui.health?.aiConfigured ? 'AI key configured · tool access enabled' : 'Demo mode · local actions only'}</div></div></div><div class="chat-head-actions"><button class="icon-button tiny" data-action="scroll-chat-bottom" aria-label="Scroll to latest message">${svgIcon('arrowdown', 16)}</button><button class="icon-button tiny" data-action="clear-chat" aria-label="New conversation">${svgIcon('plus', 16)}</button></div></div>
  <div class="chat-scroll" id="chatScroll"><div class="chat-date-line">SESSION / ${escapeHtml(new Intl.DateTimeFormat('en-US', { month: 'short', day: '2-digit', year: 'numeric' }).format(new Date()).toUpperCase())}</div>${ui.chat.map(renderChatMessage).join('')}${ui.chatSending ? '<div class="typing-row" id="typingRow"><span class="message-avatar"><img src="/assets/apex-logo-white.png" alt="" /></span><span>APEX is working</span><span class="typing-dots"><i></i><i></i><i></i></span></div>' : ''}</div>
  ${chatSuggestions()}<div class="chat-composer-wrap"><form id="chatForm"><div class="chat-composer"><textarea id="chatInput" rows="1" aria-label="Message APEX" placeholder="${micPlaceholder()}" ${ui.chatSending ? 'disabled' : ''}></textarea>${speakerButtonHtml()}${micButtonHtml()}${liveButtonHtml()}<button class="send-button" id="sendButton" type="submit" aria-label="Send message" ${ui.chatSending ? 'disabled' : ''}>${svgIcon('arrowup', 18)}</button></div><div class="composer-foot"><span><strong>${ui.health?.aiConfigured ? 'LIVE AI' : 'DEMO MODE'}</strong> · YOUR DATA STAYS LOCAL${voiceRepliesOn() ? (ui.health?.tts?.ready ? ' · PIPER VOICE' : ui.health?.tts?.setup?.state === 'downloading' ? ' · VOICE DOWNLOADING…' : '') : ''}</span></div></form></div></section>
  <aside class="chat-side"><section class="side-card"><div class="side-card-head"><h3 class="side-card-title">What APEX can do</h3><span class="panel-meta">TOOLS / 08</span></div><div class="side-card-body"><div class="tool-list"><div class="tool-row"><span class="tool-icon">${svgIcon('tasks', 18)}</span><div><strong>Organise tasks</strong><small>Create, list, and update work items.</small></div></div><div class="tool-row"><span class="tool-icon">${svgIcon('reminders', 18)}</span><div><strong>Manage reminders</strong><small>Schedule a future nudge and mark it done.</small></div></div><div class="tool-row"><span class="tool-icon">${svgIcon('calc', 18)}</span><div><strong>Calculate</strong><small>Run safe arithmetic without executing code.</small></div></div><div class="tool-row"><span class="tool-icon">${svgIcon('notes', 18)}</span><div><strong>Save project notes</strong><small>Keep details in your local workspace.</small></div></div><div class="tool-row"><span class="tool-icon">${svgIcon('search', 18)}</span><div><strong>Search the internet</strong><small>News, weather, places and quick facts.</small></div></div><div class="tool-row"><span class="tool-icon">${svgIcon('shield', 18)}</span><div><strong>Opt-in memory</strong><small>Only saves a fact when you ask.</small></div></div></div></div></section>
  <section class="side-card"><div class="side-card-head"><h3 class="side-card-title">Workspace context</h3><span class="panel-meta">NOW</span></div><div class="side-card-body"><div class="side-stat-row"><span>Open tasks</span><strong>${openTasks().length}</strong></div><div class="side-stat-row"><span>Upcoming reminders</span><strong>${activeReminders().length}</strong></div><div class="side-stat-row"><span>Notes</span><strong>${state().notes.length}</strong></div><div class="side-stat-row"><span>Memory</span><strong>${settings.memoryEnabled ? 'ON' : 'OFF'}</strong></div><div class="side-stat-row"><span>Model</span><strong>${escapeHtml(settings.model || ui.health?.model || 'not set')}</strong></div></div></section>
  <div class="side-callout"><span class="eyebrow">NEXT MILESTONE</span><p>Get text chat and local tools reliable before moving into microphones, wake word, and audio.</p><button class="button" data-page="tasks">View build tasks ${svgIcon('arrow', 15)}</button></div></aside></div>`;
}

function renderTaskRow(task) {
  const statusLabel = { todo: 'To do', in_progress: 'In progress', done: 'Done' }[task.status] || 'To do';
  return `<div class="task-row"><div class="task-row-main"><button class="check-button ${task.status === 'done' ? 'done' : ''}" data-action="toggle-task" data-id="${task.id}" aria-label="Toggle task complete">${task.status === 'done' ? svgIcon('check', 12) : ''}</button><div class="task-row-text"><div class="task-row-title ${task.status === 'done' ? 'is-done' : ''}">${escapeHtml(task.title)}</div>${task.description ? `<div class="task-row-desc">${escapeHtml(task.description)}</div>` : ''}${task.dueAt ? `<div class="task-row-desc">Due ${escapeHtml(formatDate(task.dueAt, { dateStyle: 'medium' }))}</div>` : ''}</div></div><div>${priorityPill(task.priority)}</div><div class="task-row-status"><select aria-label="Status for ${escapeHtml(task.title)}" data-action="task-status" data-id="${task.id}"><option value="todo" ${task.status === 'todo' ? 'selected' : ''}>To do</option><option value="in_progress" ${task.status === 'in_progress' ? 'selected' : ''}>In progress</option><option value="done" ${task.status === 'done' ? 'selected' : ''}>Done</option></select></div><div class="row-actions"><button class="row-icon-button" data-action="delete-task" data-id="${task.id}" aria-label="Delete ${escapeHtml(task.title)}" title="Delete task">${svgIcon('x', 14)}</button></div></div>`;
}
function renderTasks() {
  const tasks = state().tasks.filter((task) => {
    const matchesFilter = ui.taskFilter === 'all' || (ui.taskFilter === 'open' ? task.status !== 'done' : task.status === ui.taskFilter);
    const query = ui.taskSearch.toLowerCase();
    return matchesFilter && (!query || `${task.title} ${task.description}`.toLowerCase().includes(query));
  });
  const completed = state().tasks.filter((task) => task.status === 'done').length;
  const form = `<section class="panel"><div class="panel-head"><h2 class="panel-title">Add a task</h2><span class="panel-meta">NEW ITEM</span></div><div class="create-task-panel"><form id="taskForm" data-form="task"><div class="field"><label for="taskTitle">Task title</label><input id="taskTitle" name="title" maxlength="160" placeholder="e.g. Test microphone capture" required /></div><div class="field"><label for="taskDescription">Description <span class="muted">(optional)</span></label><textarea id="taskDescription" name="description" maxlength="1000" placeholder="What does done look like?"></textarea></div><div class="field"><label for="taskPriority">Priority</label><select id="taskPriority" name="priority"><option value="medium">Medium</option><option value="high">High</option><option value="low">Low</option></select></div><button class="button primary full-width" type="submit"><span class="button-icon">${svgIcon('plus', 15)}</span> Add to task list</button></form><p class="form-hint">Keep each task small enough to test. You can change its status at any time.</p></div></section><section class="panel"><div class="panel-head"><h2 class="panel-title">Task health</h2><span class="panel-meta">AT A GLANCE</span></div><div class="panel-body"><div class="side-stat-row"><span>All tasks</span><strong>${state().tasks.length}</strong></div><div class="side-stat-row"><span>Open</span><strong>${openTasks().length}</strong></div><div class="side-stat-row"><span>Completed</span><strong>${completed}</strong></div><div class="side-stat-row"><span>High priority</span><strong>${state().tasks.filter((task) => task.priority === 'high' && task.status !== 'done').length}</strong></div></div></section>`;
  const action = `<button class="button" data-action="export-data">Export workspace JSON ${svgIcon('upright', 13)}</button>`;
  return `${pageHead('tasks', action)}<div class="section-toolbar"><label class="search-field"><span>${svgIcon('search', 15)}</span><input id="taskSearch" value="${escapeHtml(ui.taskSearch)}" placeholder="Search tasks…" /></label><div class="filter-group" aria-label="Filter tasks">${[['all', 'All'], ['open', 'Open'], ['in_progress', 'In progress'], ['done', 'Done']].map(([key, label]) => `<button class="filter-button ${ui.taskFilter === key ? 'active' : ''}" data-action="task-filter" data-filter="${key}">${label}</button>`).join('')}</div></div><div class="task-page-grid"><section class="task-list-panel"><div class="task-list-head"><span>TASK / DESCRIPTION</span><span>PRIORITY</span><span>STATUS</span><span></span></div>${tasks.length ? tasks.map(renderTaskRow).join('') : emptyState(svgIcon('tasks', 22), ui.taskSearch ? 'No matching tasks' : 'No tasks in this view', ui.taskSearch ? 'Try a different search phrase.' : 'Add a task with the form on the right, or ask APEX to create one.', '<button class="button small" data-action="focus-task-title">Create a task +</button>')}</section><aside class="task-side-panel">${form}</aside></div>`;
}

function renderReminderCard(item) {
  const date = new Date(item.dueAt);
  const month = Number.isNaN(date.getTime()) ? '—' : new Intl.DateTimeFormat('en-US', { month: 'short' }).format(date).toUpperCase();
  const day = Number.isNaN(date.getTime()) ? '—' : new Intl.DateTimeFormat('en-US', { day: '2-digit' }).format(date);
  const due = item.status === 'due' || date.getTime() < Date.now();
  return `<article class="reminder-card"><div class="reminder-datebox"><div class="reminder-month">${month}</div><div class="reminder-day">${day}</div></div><div><h3 class="reminder-title">${escapeHtml(item.title)}</h3>${item.notes ? `<div class="reminder-sub">${escapeHtml(item.notes)}</div>` : ''}<div class="reminder-sub">${escapeHtml(formatDate(item.dueAt, { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }))}</div><span class="reminder-time">${due ? 'DUE NOW' : `IN ${formatRelative(item.dueAt).toUpperCase()}`}</span></div><div class="reminder-actions">${item.status !== 'complete' ? `<button class="row-icon-button" data-action="complete-reminder" data-id="${item.id}" aria-label="Complete reminder" title="Mark complete">${svgIcon('check', 14)}</button>` : '<span class="status-pill">DONE</span>'}<button class="row-icon-button" data-action="delete-reminder" data-id="${item.id}" aria-label="Delete reminder" title="Delete reminder">${svgIcon('x', 14)}</button></div></article>`;
}
function renderReminders() {
  const reminders = state().reminders.filter((item) => item.status !== 'complete').sort((a, b) => new Date(a.dueAt) - new Date(b.dueAt));
  const completed = state().reminders.filter((item) => item.status === 'complete');
  const body = `<section class="panel"><div class="panel-head"><div><h2 class="panel-title">Create a reminder</h2><span class="panel-meta">LOCAL TIME / YOUR BROWSER</span></div></div><div class="reminder-form-panel"><form id="reminderForm" data-form="reminder"><div class="field"><label for="reminderTitle">What should APEX remind you about?</label><input id="reminderTitle" name="title" maxlength="160" placeholder="e.g. Test the speaker amplifier" required /></div><div class="field"><label for="reminderDueAt">Date and time</label><input id="reminderDueAt" name="dueAt" type="datetime-local" min="${dateForInput(new Date(Date.now() + 60000))}" value="${dateForInput(new Date(Date.now() + 60 * 60 * 1000))}" required /></div><div class="field"><label for="reminderNotes">Extra detail <span class="muted">(optional)</span></label><textarea id="reminderNotes" name="notes" maxlength="1000" placeholder="A short note to help future-you."></textarea></div><button class="button primary full-width" type="submit"><span class="button-icon">${svgIcon('plus', 15)}</span> Save reminder</button></form><div class="divider"></div><div class="notice"><span>${svgIcon('reminders', 16)}</span><div><strong>How alerts work</strong><br>APEX checks due reminders while its server is running. Keep this app open to see the in-app alert. It does not send phone notifications when the browser is closed.</div></div></div></section>`;
  return `${pageHead('reminders', `<button class="button" data-action="enable-notifications">Enable browser alerts ${svgIcon('upright', 13)}</button>`)}<div class="reminders-grid"><section><div class="section-toolbar"><div><span class="eyebrow">SCHEDULE</span><div class="panel-title">Upcoming reminders <span class="panel-meta">/ ${String(reminders.length).padStart(2, '0')}</span></div></div><span class="panel-meta">SORTED BY TIME</span></div><div class="reminder-list">${reminders.length ? reminders.map(renderReminderCard).join('') : `<div class="reminder-empty">${emptyState(svgIcon('reminders', 22), 'No reminders yet', 'Schedule something you want to remember. You can also ask APEX: “Remind me to test audio in 10 minutes.”')}</div>`}</div>${completed.length ? `<section class="panel" style="margin-top:16px"><div class="panel-head"><h2 class="panel-title">Completed</h2><span class="panel-meta">${completed.length} DONE</span></div><div class="panel-body">${completed.slice(0, 4).map((item) => `<div class="task-preview"><span class="status-pill">DONE</span><div><div class="task-preview-title is-done">${escapeHtml(item.title)}</div><div class="task-preview-description">${escapeHtml(formatDate(item.dueAt))}</div></div><button class="row-icon-button" data-action="delete-reminder" data-id="${item.id}" aria-label="Delete reminder">${svgIcon('x', 14)}</button></div>`).join('')}</div></section>` : ''}</section><aside>${body}</aside></div>`;
}

function renderNoteListItem(note) {
  return `<button class="note-list-item ${ui.selectedNoteId === note.id ? 'active' : ''}" data-action="select-note" data-id="${note.id}"><div class="note-list-title">${escapeHtml(note.title)}</div><div class="note-list-preview">${escapeHtml(note.content)}</div><div class="note-list-date">${escapeHtml(formatDate(note.updatedAt || note.createdAt, { month: 'short', day: 'numeric' }).toUpperCase())}</div></button>`;
}
function renderNoteEditor() {
  const note = state().notes.find((item) => item.id === ui.selectedNoteId);
  if (!note) {
    return `<section class="note-editor"><div class="note-editor-head"><span class="note-editor-meta">NEW DOCUMENT / UNSAVED</span><div class="note-editor-actions"><button class="button small primary" data-action="save-note" data-id="new">Save note ${svgIcon('upright', 13)}</button></div></div><div class="note-editor-body"><input class="note-title-input" id="noteTitleInput" maxlength="160" placeholder="Untitled note" value="" /><div class="note-tags"><span class="tag-pill">PROJECT NOTE</span><span class="tag-pill">LOCAL ONLY</span></div><textarea id="noteContentInput" maxlength="10000" placeholder="Write down an idea, a decision, or a useful detail…"></textarea><div class="form-hint">Notes are stored in the local APEX Studio data file. Do not put API keys or passwords in notes.</div></div></section>`;
  }
  return `<section class="note-editor"><div class="note-editor-head"><span class="note-editor-meta">LAST UPDATED / ${escapeHtml(formatDate(note.updatedAt || note.createdAt, { month: 'short', day: 'numeric', year: 'numeric' }).toUpperCase())}</span><div class="note-editor-actions"><button class="button small" data-action="delete-note" data-id="${note.id}">Delete</button><button class="button small primary" data-action="save-note" data-id="${note.id}">Save changes ${svgIcon('upright', 13)}</button></div></div><div class="note-editor-body"><input class="note-title-input" id="noteTitleInput" maxlength="160" placeholder="Untitled note" value="${escapeHtml(note.title)}" /><div class="note-tags">${(note.tags || []).map((tag) => `<span class="tag-pill">${escapeHtml(tag.toUpperCase())}</span>`).join('') || '<span class="tag-pill">PROJECT NOTE</span>'}</div><textarea id="noteContentInput" maxlength="10000" placeholder="Write down an idea, a decision, or a useful detail…">${escapeHtml(note.content)}</textarea><div class="form-hint">Notes are stored in the local APEX Studio data file. Do not put API keys or passwords in notes.</div></div></section>`;
}
function renderMemoryItems() {
  const memories = state().memories || [];
  if (!state().settings.memoryEnabled) return `<div class="empty-inline">Memory is off. Turn it on below when you are ready to let APEX save facts you explicitly ask it to remember.</div>`;
  if (!memories.length) return `<div class="empty-inline">No memories saved. APEX will only add one when you ask it to remember something.</div>`;
  return memories.map((item) => `<div class="memory-item"><div><p>${escapeHtml(item.content)}</p><time>${escapeHtml(formatDate(item.createdAt, { dateStyle: 'medium', timeStyle: 'short' }))}</time></div><button class="row-icon-button" data-action="delete-memory" data-id="${item.id}" aria-label="Delete memory">${svgIcon('x', 14)}</button></div>`).join('');
}
function renderNotes() {
  if (!ui.selectedNoteId && state().notes.length) ui.selectedNoteId = state().notes[0].id;
  const visibleNotes = state().notes.filter((note) => `${note.title} ${note.content} ${(note.tags || []).join(' ')}`.toLowerCase().includes(ui.noteSearch.toLowerCase()));
  return `${pageHead('notes', `<button class="button primary" data-action="new-note"><span class="button-icon">${svgIcon('plus', 15)}</span> New note</button>`)}<div class="notes-layout"><aside class="notes-sidebar"><div class="notes-sidebar-head"><label class="search-field" style="width:100%;height:32px"><span>${svgIcon('search', 15)}</span><input id="noteSearch" value="${escapeHtml(ui.noteSearch)}" placeholder="Search notes…" /></label><div style="display:flex;justify-content:space-between;margin-top:12px"><span class="panel-meta">ALL NOTES</span><span class="panel-meta">${String(state().notes.length).padStart(2, '0')}</span></div></div><div class="notes-list">${visibleNotes.length ? visibleNotes.map(renderNoteListItem).join('') : `<div class="empty-inline">No notes found.</div>`}</div></aside>${renderNoteEditor()}</div>
  <section class="memory-panel"><div class="memory-banner"><span class="memory-banner-icon">${svgIcon('notes', 18)}</span><div><h3>APEX memory</h3><p>Longer-term memory is off by default. Turn it on to save facts only when you explicitly ask. You can read and delete every saved memory here.</p></div><div class="memory-controls"><label class="small-print" for="memoryToggle" style="color:#ccc;align-self:center">${state().settings.memoryEnabled ? 'ON' : 'OFF'}</label><input class="memory-toggle" id="memoryToggle" type="checkbox" data-action="toggle-memory" ${state().settings.memoryEnabled ? 'checked' : ''} aria-label="Enable APEX memory" /></div></div><section class="panel"><div class="panel-head"><div><h2 class="panel-title">Saved memories</h2><span class="panel-meta">${String(state().memories.length).padStart(2, '0')} FACTS</span></div><div class="button-row"><button class="button small" data-action="add-memory" ${state().settings.memoryEnabled ? '' : 'disabled'}>${svgIcon('plus', 14)} Add memory</button>${state().memories.length ? '<button class="button small" data-action="forget-all">Forget all</button>' : ''}</div></div><div class="panel-body">${renderMemoryItems()}</div></section></section>
  <section class="memory-panel xiaozhi-memory-panel"><div class="memory-banner xiaozhi-memory-banner"><span class="memory-banner-icon">${svgIcon('database', 18)}</span><div><h3>Device memory</h3><p>A read-only mirror of memory events sent by the self-hosted voice server. This is separate from APEX memory and is not a live connection to the voice server's database.</p></div><div class="memory-controls"><button class="button small" data-action="refresh-xiaozhi-memory">Refresh</button></div></div><section class="panel"><div class="panel-head"><div><h2 class="panel-title">Synced memory records</h2><span class="panel-meta" id="xiaozhiMemoryCount">LOADING</span></div><span class="panel-meta">SOURCE / DEVICE</span></div><div class="panel-body" id="xiaozhiMemoryList"><div class="empty-inline">Loading Device memory snapshot…</div></div></section></section>`;
}

async function renderDevices() {
  const main = $('#mainContent');
  main.innerHTML = `<section class="devices-loading"><span class="loading-orbit"></span><p>Loading registered devices…</p></section>`;
  try {
    const result = await api.devices();
    const devices = result.devices || [];
    const icon = (type) => type === 'mobile' ? '<svg viewBox="0 0 48 48"><rect x="14" y="4" width="20" height="40" rx="4"/><path d="M21 9h6M22 38h4"/></svg>' : type === 'tablet' ? '<svg viewBox="0 0 48 48"><rect x="8" y="4" width="32" height="40" rx="4"/><circle cx="24" cy="38" r="1"/></svg>' : '<svg viewBox="0 0 48 48"><rect x="5" y="7" width="38" height="27" rx="3"/><path d="M18 41h12M24 34v7"/></svg>';
    const date = (value) => value ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : 'Unknown';
    const rows = devices.map((device) => `<article class="registered-device ${device.current ? 'is-current' : ''}"><div class="registered-device-icon">${icon(device.type)}</div><div class="registered-device-main"><div class="registered-device-title"><h3>${escapeHtml(device.name || 'Unnamed device')}</h3>${device.current ? '<span class="current-device-pill"><i></i> THIS DEVICE</span>' : ''}</div><p>${escapeHtml(device.platform || 'Unknown platform')} <span>·</span> ${escapeHtml(device.browser || 'Browser')}</p><div class="registered-device-meta"><span><small>SIGNED IN</small>${date(device.loggedInAt)}</span><span><small>LAST ACTIVE</small>${date(device.lastSeenAt)}</span></div></div><div class="registered-device-actions"><span class="device-session-state"><i></i> ACTIVE SESSION</span>${device.current ? '<button class="button small danger" data-action="logout-current">Log out</button>' : `<button class="button small danger" data-action="revoke-device" data-id="${escapeHtml(device.id)}">Log out</button>`}</div></article>`).join('');
    main.innerHTML = `<div class="page-head"><div><span class="eyebrow">ACCOUNT SECURITY / DEVICE MANAGEMENT</span><h1 class="page-title">Your devices</h1><p class="page-subtitle">Review where your APEX Studio account is signed in. Signing out removes that device's access token.</p></div><button class="button" data-action="refresh-devices">${svgIcon('refresh', 14)} Refresh</button></div><section class="device-summary-grid"><article class="device-summary-card"><span class="summary-label">REGISTERED DEVICES</span><strong>${String(devices.length).padStart(2,'0')}</strong><small>Saved sign-in sessions</small></article><article class="device-summary-card"><span class="summary-label">CURRENT SESSION</span><strong>${devices.some(d=>d.current) ? 'SECURE' : '—'}</strong><small>This browser's access status</small></article><article class="device-summary-card"><span class="summary-label">PASSWORD ACCESS</span><strong>${result.passwordProtection ? 'ON' : 'OFF'}</strong><small>${result.passwordProtection ? 'Password required to sign in' : 'Set APEX_ACCESS_PASSWORD to enable device tracking'}</small></article></section><section class="devices-panel"><div class="devices-panel-head"><div><span class="eyebrow">SESSION INVENTORY</span><h3>Signed-in devices</h3></div><span class="panel-meta">${String(devices.length).padStart(2,'0')} SESSIONS</span></div>${devices.length ? `<div class="registered-device-list">${rows}</div>` : `<div class="devices-empty"><div class="devices-empty-icon">${svgIcon('device', 28)}</div><h3>No registered devices yet</h3><p>Once you sign in with the APEX access password, this browser will appear here with its device type and sign-in time.</p></div>`}</section><div class="device-security-note"><span>${svgIcon('shield',18)}</span><div><strong>Keep your account secure</strong><p>If you do not recognise a device, log it out. It will need the APEX access password again before it can sign back in.</p></div><button class="button small" data-action="logout-others" ${devices.filter(d=>!d.current).length ? '' : 'disabled'}>Log out other devices</button></div>`;
  } catch (error) { main.innerHTML = `<section class="devices-empty"><h3>Could not load devices</h3><p>${escapeHtml(error.message)}</p><button class="button" data-action="refresh-devices">Try again</button></section>`; }
}

function renderConnections() {
  const aiReady = Boolean(ui.health?.aiConfigured);
  const settings = state().settings;
  const model = settings.model || ui.health?.model || 'openai/gpt-oss-120b';
  const aiCard = `<article class="connection-card"><div class="connection-top"><div class="connection-icon">${svgIcon('groq', 21)}</div><span class="connection-state ${aiReady ? 'connected' : ''}">${aiReady ? 'KEY CONFIGURED' : 'NEEDS SETUP'}</span></div><h3>Groq Chat Completions API</h3><p>${aiReady ? 'A Groq API key is available to the backend. Run a connection test to verify credentials and model access.' : 'Connect live AI by adding a Groq API key to the private backend .env file. The browser never receives the secret.'}</p><div class="connection-card-footer"><span class="connection-meta">MODEL / ${escapeHtml(model)}</span><button class="button small ${aiReady ? 'primary' : ''}" data-action="${aiReady ? 'test-ai' : 'show-api-setup'}">${aiReady ? 'Test connection' : 'Setup instructions'} ${svgIcon('external', 13)}</button></div></article>`;
  const xiaozhiReady = Boolean(ui.health?.xiaozhiIngestConfigured);
  const xiaozhiCard = `<article class="connection-card"><div class="connection-top"><div class="connection-icon">${svgIcon('server', 21)}</div><span class="connection-state ${xiaozhiReady ? 'connected' : ''}">${xiaozhiReady ? 'TOKEN CONFIGURED' : 'NEEDS SETUP'}</span></div><h3>Voice server bridge</h3><p>${xiaozhiReady ? 'Studio is ready to accept authenticated event uploads. Connect your self-hosted voice server hook to begin syncing transcripts, timing data, and memory events.' : 'Add a private ingest token to the Studio backend, then configure the voice server to post event data to this instance.'}</p><div class="connection-card-footer"><span class="connection-meta">INGEST / POST · TOKEN AUTH</span><button class="button small ${xiaozhiReady ? 'primary' : ''}" data-action="show-xiaozhi-setup">${xiaozhiReady ? 'Integration guide' : 'Setup instructions'} ${svgIcon('external', 13)}</button></div></article>`;
  return `${pageHead('connections', `<button class="button" data-page="settings">${svgIcon('settings', 15)} Open settings</button>`)}<div class="connections-grid">${aiCard}${xiaozhiCard}
  <article class="connection-card"><div class="connection-top"><div class="connection-icon">${svgIcon('device', 21)}</div><span class="connection-state">NOT CONNECTED</span></div><h3>APEX ESP32-S3</h3><p>The hardware is not yet linked to this workspace. The first step is confirming PSRAM, OLED, microphones, and the amplifier independently.</p><div class="connection-card-footer"><span class="connection-meta">DEVICE / ESP32-S3</span><button class="button small" data-action="device-roadmap">Open device checklist ${svgIcon('external', 13)}</button></div></article>
  ${extras.musicCardHtml ?? extras.spotifyCardHtml ?? ''}
  <article class="connection-card"><div class="connection-top"><div class="connection-icon">${svgIcon('database', 21)}</div><span class="connection-state connected">LOCAL ONLY</span></div><h3>Workspace data</h3><p>Tasks, reminders, notes, settings, and opt-in memory are saved to the local JSON store on this computer. No cloud sync is used.</p><div class="connection-card-footer"><span class="connection-meta">STORE / data/state.json</span><button class="button small" data-action="export-data">Export workspace ${svgIcon('external', 13)}</button></div></article></div>
  <section class="panel model-settings-panel"><div class="panel-head"><div><h2 class="panel-title">AI runtime settings</h2><span class="panel-meta">EFFECTIVE AFTER SAVE</span></div><span class="panel-meta">GROQ CHAT API</span></div><form id="modelForm" data-form="model"><div class="model-settings-content"><div><div class="field"><label for="modelSelect">Model ID</label><select id="modelSelect" name="model"><option value="openai/gpt-oss-120b" ${model === 'openai/gpt-oss-120b' ? 'selected' : ''}>GPT-OSS 120B — recommended</option><option value="openai/gpt-oss-20b" ${model === 'openai/gpt-oss-20b' ? 'selected' : ''}>GPT-OSS 20B — smaller</option><option value="qwen/qwen3.8-27b" ${model === 'qwen/qwen3.8-27b' ? 'selected' : ''}>Qwen 3.8 27B — alternative</option></select></div><div class="field"><label for="modelReasoning">Reasoning effort</label><select id="modelReasoning" name="reasoningEffort"><option value="low" ${(settings.reasoningEffort || 'low') === 'low' ? 'selected' : ''}>Low — faster replies</option><option value="medium" ${settings.reasoningEffort === 'medium' ? 'selected' : ''}>Medium — balanced</option><option value="high" ${settings.reasoningEffort === 'high' ? 'selected' : ''}>High — deeper reasoning</option></select></div><button class="button primary" type="submit">Save runtime settings ${svgIcon('check', 14)}</button><p class="settings-footnote">Model availability depends on your Groq account. These settings apply on the next assistant turn.</p></div><div><div class="eyebrow">CONNECT THE API</div><div class="api-key-steps"><div class="api-key-step"><div><strong>Create a private backend file</strong><span>Copy <code>.env.example</code> to a new file named <code>.env</code> inside the project folder.</span></div></div><div class="api-key-step"><div><strong>Add your Groq key</strong><span>Set <code>GROQ_API_KEY=your_key</code>. Keep it out of browser code and firmware.</span></div></div><div class="api-key-step"><div><strong>Restart and test</strong><span>Restart APEX Studio, return here, and select “Test connection”. APEX will not store the key in workspace data.</span></div></div><button class="button small" type="button" data-action="show-api-setup">Open setup guide ${svgIcon('external', 13)}</button></div></div></div></form></section>`;
}

// ---- Install web app (PWA) ----
const INSTALL_DEVICES = {
  windows: 'Windows PC', mac: 'Mac', linux: 'Linux / Chromebook', android: 'Android phone or tablet', ios: 'iPhone or iPad',
};
const INSTALL_STEPS = {
  windows: ['Open APEX Studio in Chrome or Edge on that PC.', 'Click "Install on this device" here, or the install icon at the right end of the address bar.', 'Confirm "Install". APEX opens in its own window and is added to the Start menu; you can pin it to the taskbar.'],
  mac: ['Open APEX Studio in Chrome or Edge on that Mac (Safari 17+ also works).', 'Chrome or Edge: click "Install on this device", or the install icon in the address bar. Safari: File → Add to Dock.', 'APEX opens in its own window and appears in Launchpad and the Dock.'],
  linux: ['Open APEX Studio in Chrome, Chromium or Edge.', 'Click "Install on this device", or open the browser menu ⋮ → "Cast, save and share" → "Install page as app".', 'APEX opens in its own window and is added to your app launcher.'],
  android: ['Open APEX Studio in Chrome on that phone or tablet.', 'Tap "Install on this device", or the menu ⋮ → "Install app" (or "Add to Home screen").', 'Tap Install. APEX appears on the home screen and opens full-screen like a normal app.'],
  ios: ['Open APEX Studio in Safari on that iPhone or iPad. Other iOS browsers cannot install it unless they offer "Add to Home Screen".', 'Tap the Share button (square with an arrow), scroll down and tap "Add to Home Screen".', 'Tap Add. APEX appears on the home screen and opens full-screen.'],
};
function detectDevice() {
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1)) return 'ios';
  if (/Android/i.test(ua)) return 'android';
  if (/CrOS|Linux/i.test(ua) && !/Android/i.test(ua)) return 'linux';
  if (/Macintosh|Mac OS X/i.test(ua)) return 'mac';
  return 'windows';
}
function isInstalledApp() { return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true; }
function installAddress() { return `${location.origin}/`; }
// Work out which kind of device a signed-in session is from its saved name / platform / type.
function osFromDevice(device) {
  const text = `${device?.name || ''} ${device?.platform || ''}`;
  if (/iphone|ipad|ipod|ios/i.test(text)) return 'ios';
  if (/android/i.test(text)) return 'android';
  if (/cros|linux|chromebook/i.test(text)) return 'linux';
  if (/mac/i.test(text)) return 'mac';
  if (/win/i.test(text)) return 'windows';
  return device?.type === 'mobile' || device?.type === 'tablet' ? 'android' : 'windows';
}
// Honest, browser-specific hint for the device you are using right now (Firefox and Safari cannot one-click install).
function browserInstallHint() {
  const ua = navigator.userAgent || '';
  const os = detectDevice();
  const isFirefox = /Firefox\/|FxiOS/.test(ua);
  const isSafari = /Safari\//.test(ua) && !/Chrome\/|Chromium\/|Edg\/|CriOS|FxiOS|OPR\//.test(ua);
  if (os === 'ios') return isSafari ? '' : 'On iPhone and iPad, installing only works from Safari. Open this address in Safari.';
  if (isFirefox && (os === 'windows' || os === 'mac' || os === 'linux')) return 'Firefox on a computer cannot install web apps. Open this address in Chrome or Edge to install, or keep using APEX in a Firefox tab.';
  if (isFirefox && os === 'android') return 'In Firefox for Android, open the menu ⋮ and tap "Install" (or "Add to Home screen").';
  if (isSafari && os === 'mac') return 'In Safari on Mac, use File → Add to Dock.';
  return '';
}
function deviceOptionLabel(device) {
  const when = device.lastSeenAt ? ` · active ${new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(device.lastSeenAt))}` : '';
  return `${device.name || 'Unnamed device'}${device.current ? ' (this device)' : ''}${when}`;
}
async function loadInstallDevices() {
  if (ui.installDevicesLoading) return;
  ui.installDevicesLoading = true;
  try {
    const result = await api.devices();
    ui.installDevices = (result.devices || []).slice().sort((x, y) => Number(y.current) - Number(x.current));
    ui.installDevicesError = '';
  } catch (error) {
    ui.installDevices = ui.installDevices || [];
    ui.installDevicesError = error.message;
  } finally {
    ui.installDevicesLoading = false;
    refreshInstallCard();
  }
}
function installCardInner() {
  const devices = ui.installDevices;
  const loading = !Array.isArray(devices);
  const list = loading ? [] : devices;
  const here = detectDevice();
  const currentDevice = list.find((item) => item.current);
  const target = list.find((item) => item.id === ui.installTargetId) || currentDevice || null;
  const sameDevice = !target || target.current;
  const chosen = sameDevice ? here : osFromDevice(target);
  const canPrompt = Boolean(window.__apexInstallPrompt);
  const localOnly = /^(localhost|127\.|\[::1\]|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(location.hostname);
  let options;
  if (list.length) options = list.map((device) => `<option value="${escapeHtml(device.id)}" ${target && device.id === target.id ? 'selected' : ''}>${escapeHtml(deviceOptionLabel(device))}</option>`).join('');
  else options = `<option value="" selected>${loading ? 'Loading your devices…' : `This device (${escapeHtml(INSTALL_DEVICES[here])})`}</option>`;
  let status;
  let action = '';
  if (sameDevice && isInstalledApp()) {
    status = '<span class="status-pill">INSTALLED</span><span class="install-note">APEX Studio is already running as an installed app on this device.</span>';
  } else if (sameDevice && canPrompt) {
    status = '<span class="status-pill">READY</span><span class="install-note">One-click install is available in this browser.</span>';
    action = `<button class="button primary" data-action="install-app">${svgIcon('download', 14)} Install on this device</button>`;
  } else if (sameDevice && here === 'ios') {
    status = '<span class="install-note">iPhone and iPad install from the Share menu. Follow the steps below.</span>';
  } else if (sameDevice) {
    const hint = browserInstallHint();
    status = `<span class="install-note">${hint || (window.isSecureContext ? 'This browser did not offer one-click install (it may already be installed, or the browser does not support it). Use the steps below, or open the site in Chrome or Edge.' : 'Installing needs a secure address (https). Open the deployed site instead of this address.')}</span>`;
  } else if (target.installRequest) {
    const sent = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(target.installRequest.requestedAt));
    status = `<span class="status-pill">REQUEST SENT</span><span class="install-note">Sent ${escapeHtml(sent)}. The next time APEX Studio is open on ${escapeHtml(target.name)}, it will show an Install prompt.</span>`;
    action = `<button class="button" data-action="cancel-install-request" data-id="${escapeHtml(target.id)}">Cancel request</button>`;
  } else {
    status = `<span class="install-note">${escapeHtml(target.name)} is signed in to APEX. Send it an install request: the next time APEX Studio is open there, it shows an Install prompt. The install itself always happens on that device.</span>`;
    action = `<button class="button primary" data-action="send-install-request" data-id="${escapeHtml(target.id)}">${svgIcon('download', 14)} Send install request</button>`;
  }
  const errorNote = ui.installDevicesError ? `<div class="install-warning">Could not load your signed-in devices: ${escapeHtml(ui.installDevicesError)}</div>` : '';
  const emptyNote = !loading && !list.length && !ui.installDevicesError ? `<div class="install-warning">No signed-in devices are listed because password protection is off. Turn it on (see Devices) to install on your other devices.</div>` : '';
  const warning = localOnly ? `<div class="install-warning">This address (${escapeHtml(location.host)}) only works on this computer or network. To install APEX on other devices, deploy the site and open its https address there.</div>` : '';
  const share = navigator.share ? `<button class="button small" data-action="share-install-link">Share</button>` : '';
  return `<span class="eyebrow">07 / INSTALL</span><h3>Install web app</h3><p>Install APEX Studio as an app with its own window and icon, on the devices you are signed in on. It opens like a normal app, without the browser address bar.</p>
  <div class="field"><label for="installDevice">Install on</label><select id="installDevice" ${loading ? 'disabled' : ''}>${options}</select></div>
  <div class="install-status">${status}</div>${action ? `<div class="install-actions">${action}</div>` : ''}
  <ol class="install-steps">${INSTALL_STEPS[chosen].map((step) => `<li>${escapeHtml(step)}</li>`).join('')}</ol>
  <div class="install-link"><code>${escapeHtml(installAddress())}</code><button class="button small" data-action="copy-install-link">Copy link</button>${share}</div>${errorNote}${emptyNote}${warning}`;
}
function refreshInstallCard() { const card = $('#installCard'); if (card) card.innerHTML = installCardInner(); }
window.addEventListener('apex-install-ready', refreshInstallCard);
window.addEventListener('apex-installed', () => { refreshInstallCard(); notifyToast('APEX Studio was installed.'); });
if ('serviceWorker' in navigator && window.isSecureContext) {
  const registerWorker = () => navigator.serviceWorker.register('/sw.js').catch(() => { /* installing is optional; the app works without it */ });
  if (document.readyState === 'complete') registerWorker(); else window.addEventListener('load', registerWorker);
}

function renderSettings() {
  const settings = state().settings;
  const aiReady = Boolean(ui.health?.aiConfigured);
  const theme = currentTheme();
  return `${pageHead('settings', `<button class="button" data-action="export-data">Export my data ${svgIcon('upright', 13)}</button>`)}<div class="settings-grid">
  <section class="settings-card"><span class="eyebrow">01 / APPEARANCE</span><h3>Theme</h3><p>Choose the look for the entire workspace. The sidebar, page content, cards, menus, and dialogs all switch together.</p><div class="theme-options" role="group" aria-label="Color theme"><button class="theme-option ${theme === 'light' ? 'selected' : ''}" data-action="set-theme" data-theme-choice="light" aria-pressed="${theme === 'light'}"><span class="theme-preview theme-preview-light"><i></i><i></i><i></i></span><span class="theme-option-copy"><strong>White mode</strong><small>Bright, clean workspace</small></span><span class="theme-choice-check">${theme === 'light' ? svgIcon('check', 15) : ''}</span></button><button class="theme-option ${theme === 'dark' ? 'selected' : ''}" data-action="set-theme" data-theme-choice="dark" aria-pressed="${theme === 'dark'}"><span class="theme-preview theme-preview-dark"><i></i><i></i><i></i></span><span class="theme-option-copy"><strong>Dark mode</strong><small>Low-light workspace</small></span><span class="theme-choice-check">${theme === 'dark' ? svgIcon('check', 15) : ''}</span></button></div><div class="setting-row appearance-current"><div><div class="setting-row-label">Current theme</div><div class="setting-row-hint">${theme === 'dark' ? 'Dark mode is active across the sidebar and content.' : 'White mode is active across the sidebar and content.'}</div></div><span class="status-pill">${theme === 'dark' ? 'DARK' : 'WHITE'}</span></div></section>
  <section class="settings-card"><span class="eyebrow">02 / AI BEHAVIOUR</span><h3>Model runtime</h3><p>Choose the Groq model and reasoning effort. Saved settings apply on your next assistant message.</p><div class="field"><label for="settingsModel">Model ID</label><select id="settingsModel"><option value="openai/gpt-oss-120b" ${settings.model === 'openai/gpt-oss-120b' ? 'selected' : ''}>GPT-OSS 120B — recommended</option><option value="openai/gpt-oss-20b" ${settings.model === 'openai/gpt-oss-20b' ? 'selected' : ''}>GPT-OSS 20B — smaller</option><option value="qwen/qwen3.8-27b" ${settings.model === 'qwen/qwen3.8-27b' ? 'selected' : ''}>Qwen 3.8 27B — alternative</option></select></div><div class="field"><label for="settingsReasoning">Reasoning effort</label><select id="settingsReasoning"><option value="low" ${(settings.reasoningEffort || 'low') === 'low' ? 'selected' : ''}>Low — faster replies</option><option value="medium" ${settings.reasoningEffort === 'medium' ? 'selected' : ''}>Medium — balanced</option><option value="high" ${settings.reasoningEffort === 'high' ? 'selected' : ''}>High — deeper reasoning</option></select></div><button class="button primary" data-action="save-settings">Save AI settings ${svgIcon('check', 14)}</button><p class="settings-footnote">Live replies require a working Groq key on the backend.</p></section>
  <section class="settings-card"><span class="eyebrow">03 / PRIVACY</span><h3>Memory controls</h3><p>Memory is off by default. When enabled, APEX may save facts only when you explicitly tell it to remember them.</p><div class="setting-row"><div><div class="setting-row-label">Long-term memory</div><div class="setting-row-hint">${settings.memoryEnabled ? `${state().memories.length} saved facts are visible in Memory & notes.` : 'No facts are saved by assistant memory while this is off.'}</div></div><input class="memory-toggle" type="checkbox" data-action="toggle-memory" ${settings.memoryEnabled ? 'checked' : ''} aria-label="Enable long-term memory" /></div><div class="setting-row"><div><div class="setting-row-label">Conversation history</div><div class="setting-row-hint">The chat in this browser is stored in browser local storage.</div></div><button class="button small" data-action="clear-chat">Clear chat</button></div><div class="setting-row"><div><div class="setting-row-label">Saved memories</div><div class="setting-row-hint">Delete saved facts at any time.</div></div><button class="button small danger" data-action="forget-all" ${state().memories.length ? '' : 'disabled'}>Forget all</button></div></section>
  <section class="settings-card"><span class="eyebrow">04 / SYSTEM</span><h3>Runtime status</h3><p>This instance runs on your own computer and is bound to the local address by default.</p><div class="side-stat-row"><span>Web server</span><strong>ONLINE</strong></div><div class="side-stat-row"><span>AI key</span><strong>${aiReady ? 'CONFIGURED' : 'MISSING'}</strong></div><div class="side-stat-row"><span>Mode</span><strong>${aiReady ? 'LIVE API' : 'DEMO'}</strong></div><div class="side-stat-row"><span>Data storage</span><strong>LOCAL JSON</strong></div><button class="button full-width" style="margin-top:16px" data-page="connections">View all connections ${svgIcon('external', 14)}</button></section>
  <section class="settings-card"><span class="eyebrow">05 / SAFETY</span><h3>Actions APEX can take</h3><p>Available actions are intentionally limited in this first version.</p><div class="setting-row"><div><div class="setting-row-label">Local tasks, notes, reminders</div><div class="setting-row-hint">Can be created or changed in this workspace.</div></div><span class="status-pill">ENABLED</span></div><div class="setting-row"><div><div class="setting-row-label">Web search, news, weather, places</div><div class="setting-row-hint">Read-only lookups on the internet. Results can be wrong or out of date, so APEX names its sources.</div></div><span class="status-pill">ENABLED</span></div><div class="setting-row"><div><div class="setting-row-label">Orders, purchases, transfers, phone calls</div><div class="setting-row-hint">No connected tools exist for these actions. APEX should never pretend they succeeded.</div></div><span class="status-pill">NOT BUILT</span></div><div class="setting-row"><div><div class="setting-row-label">API key in firmware</div><div class="setting-row-hint">Keep the secret on the Node.js backend, not in the browser or ESP32.</div></div><span class="status-pill">BLOCKED</span></div></section>
  <section class="settings-card"><span class="eyebrow">06 / INTERFACE</span><h3>Motion and sound</h3><p>Small animations and synthesised interface sounds can be switched on or off from the sidebar. The preference is remembered in this browser.</p><div class="setting-row"><div><div class="setting-row-label">Interface sounds</div><div class="setting-row-hint">Use the music-note toggle at the bottom of the sidebar.</div></div><button class="button small" data-action="toggle-sounds-from-settings">${soundEnabled ? 'Mute sounds' : 'Enable sounds'}</button></div><div class="setting-row"><div><div class="setting-row-label">Reduce motion</div><div class="setting-row-hint">Turn off animations and transitions. Remembered in this browser.</div></div><button class="switch-btn" role="switch" aria-checked="${motionReduced()}" aria-label="Reduce motion" data-action="toggle-motion"></button></div></section>
  ${extras.voiceSettingsCard()}
  ${extras.backupCard()}
  <section class="settings-card" id="installCard">${installCardInner()}</section>
  </div>`;
}

function renderXiaoZhiConversationDetail(conversation) {
  if (!conversation) return `<div class="xio-detail-empty">Select a conversation to inspect its transcript.</div>`;
  const messages = (conversation.messages || []).map((message) => `<article class="xio-message ${message.role === 'assistant' ? 'assistant' : 'user'}"><div class="xio-message-meta"><strong>${message.role === 'assistant' ? 'APEX' : 'User'}</strong><time>${escapeHtml(formatDate(message.timestamp, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }))}</time></div><p>${escapeHtml(message.text)}</p></article>`).join('');
  return `<div class="xio-detail-head"><div><span class="eyebrow">CONVERSATION / ${escapeHtml(conversation.id.slice(0, 12))}</span><h3>${escapeHtml(brandText(conversation.deviceName))}</h3><p>${escapeHtml(formatDate(conversation.startedAt, { dateStyle: 'medium', timeStyle: 'short' }))} <span>·</span> ${conversation.messageCount} messages</p></div><div class="xio-detail-stats"><span>${conversation.avgResponseMs === null ? '—' : `${conversation.avgResponseMs} ms`}<small>AVG RESPONSE</small></span></div></div>${extras.conversationButtons(conversation)}<div class="xio-transcript">${messages || '<div class="empty-inline">No transcript text was received for this conversation. The server may have sent only session events.</div>'}</div>`;
}

async function renderXiaoZhiConversations() {
  MAIN.innerHTML = `<div class="devices-loading"><span class="loading-orbit"></span><p>Loading Voice conversations…</p></div>`;
  try {
    let result = await api.xiaozhiConversations(ui.xiaozhiConversationOffset);
    if (ui.page !== 'conversations') return;
    if (result.total > 0 && result.conversations.length === 0 && ui.xiaozhiConversationOffset > 0) {
      // The archive shrank since this page was opened: fall back to the last page that exists.
      const size = result.limit || 50;
      ui.xiaozhiConversationOffset = Math.max(0, Math.floor((result.total - 1) / size) * size);
      result = await api.xiaozhiConversations(ui.xiaozhiConversationOffset);
      if (ui.page !== 'conversations') return;
    }
    ui.xiaozhiConversations = result.conversations || [];
    if (!ui.xiaozhiConversations.some((item) => item.id === ui.selectedXiaoZhiConversationId)) {
      ui.selectedXiaoZhiConversationId = ui.xiaozhiConversations[0]?.id || null;
    }
    const selected = ui.xiaozhiConversations.find((item) => item.id === ui.selectedXiaoZhiConversationId);
    const rows = ui.xiaozhiConversations.map((item) => `<button class="xio-conversation-row ${item.id === ui.selectedXiaoZhiConversationId ? 'active' : ''}" data-action="select-xiaozhi-conversation" data-id="${escapeHtml(item.id)}"><span class="xio-row-top"><strong>${escapeHtml(brandText(item.deviceName))}</strong><time>${escapeHtml(formatRelative(item.updatedAt))}</time></span><span class="xio-row-preview">${escapeHtml(item.preview || 'No message preview')}</span><span class="xio-row-bottom"><small>${item.messageCount} messages</small><small>${escapeHtml(formatDate(item.startedAt, { month: 'short', day: 'numeric' }))}</small></span></button>`).join('');
    const pageSize = result.limit || 50;
    const pageNumber = Math.floor((result.offset || 0) / pageSize) + 1;
    const pageCount = Math.max(1, Math.ceil(result.total / pageSize));
    const firstShown = result.total ? (result.offset || 0) + 1 : 0;
    const lastShown = Math.min(result.total, (result.offset || 0) + ui.xiaozhiConversations.length);
    MAIN.innerHTML = `<div class="page-head"><div><span class="eyebrow">VOICE / TRANSCRIPT ARCHIVE</span><h1 class="page-title">Voice conversations</h1><p class="page-subtitle">Transcripts are shown only when the voice server sends recognized user text and assistant reply text to Studio.</p></div><button class="button" data-action="refresh-xiaozhi-conversations">${svgIcon('refresh', 14)} Refresh</button></div><section class="panel xio-command-panel"><div class="panel-head"><div><h2 class="panel-title">Send a command to XiaoZhi</h2><span class="panel-meta">QUEUED FOR THE SELF-HOSTED GATEWAY</span></div></div><form id="xiaozhiCommandForm" class="panel-body"><div class="field"><label for="xiaozhiCommandDevice">Target device</label><select id="xiaozhiCommandDevice" name="deviceId" required>${(state().xiaozhiDevices || []).filter((item) => item && item.id).map((device) => `<option value="${escapeHtml(device.id)}">${escapeHtml(device.name || device.id)}</option>`).join('')}</select></div><div class="field"><label for="xiaozhiCommandText">Message</label><input id="xiaozhiCommandText" name="text" maxlength="1000" placeholder="Ask XiaoZhi something…" required /></div><button class="button primary" type="submit" ${(state().xiaozhiDevices || []).length ? '' : 'disabled'}>Queue command</button><p class="settings-footnote">Requires the gateway command worker described in the integration guide. Queued does not mean executed.</p></form></section><section class="xio-summary-strip"><div><strong>${result.total}</strong><span>CONVERSATIONS</span></div><div><strong>${result.retainedEvents}</strong><span>RETAINED EVENTS</span></div><div><strong>${ui.xiaozhiConversations.length}</strong><span>ON THIS PAGE</span></div></section><div class="xio-conversation-layout"><aside class="xio-conversation-list">${rows || `<div class="xio-empty">${svgIcon('assistant', 24)}<h3>No Voice conversations yet</h3><p>Once the voice server posts transcript events to <code>/api/ingest/events</code>, they will appear here.</p></div>`}</aside><section class="xio-conversation-detail">${renderXiaoZhiConversationDetail(selected)}</section></div><nav class="xio-pagination" aria-label="Conversation pages"><span>Showing ${firstShown}–${lastShown} of ${result.total}</span><div><button class="button" data-action="xiaozhi-conversations-prev" ${pageNumber <= 1 ? 'disabled' : ''}>Previous</button><span>Page ${pageNumber} of ${pageCount}</span><button class="button" data-action="xiaozhi-conversations-next" ${!result.hasMore ? 'disabled' : ''}>Next</button></div></nav>`;
  } catch (error) {
    if (ui.page !== 'conversations') return;
    MAIN.innerHTML = `${pageHead('conversations', `<button class="button" data-action="refresh-xiaozhi-conversations">${svgIcon('refresh', 14)} Retry</button>`)}<section class="panel"><div class="panel-body"><div class="empty-inline">${escapeHtml(error.message)}</div></div></section>`;
  }
}

function formatMilliseconds(value) {
  if (!Number.isFinite(value)) return '—';
  return value >= 1000 ? `${(value / 1000).toFixed(2)} s` : `${Math.round(value)} ms`;
}

function stageBreakdownHtml(metrics) {
  const stages = metrics.stages || {};
  const rows = [['stt', 'SPEECH TO TEXT', 'Hearing and recognising speech'], ['llm', 'LLM THINKING', 'Model reply generation'], ['tts', 'TEXT TO SPEECH', 'Turning the reply into audio']].map(([key, label, hint]) => ({ key, label, hint, avg: stages[key]?.avg ?? null, count: stages[key]?.count ?? 0 }));
  const total = rows.reduce((sum, row) => sum + (row.avg || 0), 0);
  if (!total) return `<section class="panel x-stage-panel"><div class="panel-head"><div><h2 class="panel-title">Response time breakdown</h2><span class="panel-meta">STT / LLM / TTS</span></div></div><div class="panel-body"><div class="empty-inline">No stage timings yet. Have the voice server add <code>sttMs</code>, <code>llmMs</code> and <code>ttsMs</code> to its <code>turn_complete</code> events (see docs/XIAOZHI_STUDIO_BRIDGE.md).</div></div></section>`;
  return `<section class="panel x-stage-panel"><div class="panel-head"><div><h2 class="panel-title">Response time breakdown</h2><span class="panel-meta">AVERAGE PER STAGE</span></div><span class="panel-meta">${formatMilliseconds(total)} TOTAL</span></div><div class="panel-body"><div class="x-stage-bar" role="img" aria-label="Average time split between speech recognition, model and speech synthesis">${rows.map((row) => `<span class="x-stage x-stage-${row.key}" style="flex:${Math.max(row.avg || 0, 1)}" title="${row.label}: ${formatMilliseconds(row.avg)}"></span>`).join('')}</div><div class="x-stage-legend">${rows.map((row) => `<div><i class="x-stage-${row.key}"></i><strong>${row.label}</strong><span>${formatMilliseconds(row.avg)}</span><small>${row.avg === null ? 'not reported' : `${row.count} samples · ${row.hint}`}</small></div>`).join('')}</div></div></section>`;
}

async function renderXiaoZhiMetrics() {
  MAIN.innerHTML = `<div class="devices-loading"><span class="loading-orbit"></span><p>Calculating Voice metrics…</p></div>`;
  try {
    const [metrics, status] = await Promise.all([api.xiaozhiMetrics(ui.xiaozhiMetricsRange), api.xiaozhiStatus()]);
    if (ui.page !== 'metrics') return;
    const max = Math.max(1, ...metrics.daily.map((item) => item.messages));
    const bars = metrics.daily.map((item) => {
      const height = Math.max(3, Math.round((item.messages / max) * 100));
      const date = new Date(item.label);
      const label = ui.xiaozhiMetricsRange === '24h' ? `${date.getHours()}:00` : new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short' }).format(date);
      return `<div class="xio-chart-bar-wrap" title="${label}: ${item.messages} messages"><span class="xio-chart-value">${item.messages || ''}</span><div class="xio-chart-bar" style="height:${height}%"></div><small>${escapeHtml(label)}</small></div>`;
    }).join('');
    const configuredNote = status.configured ? 'Ingest token is configured. Metrics update as the voice server sends new events.' : 'Ingest is not configured yet. Add APEX_VOICE_DEVICE_TOKENS in the private .env file to begin.';
    MAIN.innerHTML = `<div class="page-head"><div><span class="eyebrow">VOICE / PERFORMANCE</span><h1 class="page-title">Voice metrics</h1><p class="page-subtitle">${escapeHtml(configuredNote)}</p></div><label class="xio-range-label">TIME RANGE<select id="xiaozhiMetricsRange"><option value="24h" ${ui.xiaozhiMetricsRange === '24h' ? 'selected' : ''}>Last 24 hours</option><option value="7d" ${ui.xiaozhiMetricsRange === '7d' ? 'selected' : ''}>Last 7 days</option><option value="30d" ${ui.xiaozhiMetricsRange === '30d' ? 'selected' : ''}>Last 30 days</option><option value="all" ${ui.xiaozhiMetricsRange === 'all' ? 'selected' : ''}>All retained events</option></select></label></div><section class="xio-metric-grid"><article class="xio-metric-card"><span>USER MESSAGES</span><strong>${metrics.userMessages}</strong><small>Recognized user turns</small></article><article class="xio-metric-card"><span>ASSISTANT REPLIES</span><strong>${metrics.assistantMessages}</strong><small>Text replies reported</small></article><article class="xio-metric-card"><span>CONVERSATIONS</span><strong>${metrics.conversationCount}</strong><small>Distinct conversation IDs</small></article><article class="xio-metric-card"><span>AVG RESPONSE</span><strong>${formatMilliseconds(metrics.avgResponseMs)}</strong><small>${metrics.measuredTurns} measured turns</small></article><article class="xio-metric-card"><span>P95 RESPONSE</span><strong>${formatMilliseconds(metrics.p95ResponseMs)}</strong><small>95th percentile of reported latency</small></article><article class="xio-metric-card"><span>ERROR EVENTS</span><strong>${metrics.errorEvents}</strong><small>Reported by voice server</small></article></section>${stageBreakdownHtml(metrics)}${extras.liveSlotHtml}<section class="panel xio-chart-panel"><div class="panel-head"><div><h2 class="panel-title">Message activity</h2><span class="panel-meta">USER + ASSISTANT TRANSCRIPTS</span></div><span class="panel-meta">${metrics.messageCount} MESSAGES</span></div><div class="xio-chart">${bars}</div></section><div class="xio-metric-footnote">${ui.xiaozhiMetricsRange === 'all' ? 'The summary cards include all retained events. The activity chart shows the most recent 14 days.' : `The summary cards and activity chart cover the selected ${ui.xiaozhiMetricsRange === '24h' ? '24-hour' : ui.xiaozhiMetricsRange === '7d' ? '7-day' : '30-day'} window.`} Response times are not inferred by Studio. They appear only when the voice server includes a measured <code>latencyMs</code> value on a <code>turn_complete</code> event. This is the server-reported interval, not a guaranteed end-to-end microphone-to-speaker measurement.</div>${extras.summarySlotHtml}`;
    extras.mountSlots();
  } catch (error) {
    if (ui.page !== 'metrics') return;
    MAIN.innerHTML = `${pageHead('metrics', `<button class="button" data-action="refresh-xiaozhi-metrics">${svgIcon('refresh', 14)} Retry</button>`)}<section class="panel"><div class="panel-body"><div class="empty-inline">${escapeHtml(error.message)}</div></div></section>`;
  }
}

async function loadXiaoZhiMemoryPanel() {
  const panel = $('#xiaozhiMemoryList');
  if (!panel || ui.page !== 'notes') return;
  try {
    const result = await api.xiaozhiMemories();
    if (ui.page !== 'notes' || !$('#xiaozhiMemoryList')) return;
    const count = $('#xiaozhiMemoryCount');
    if (count) count.textContent = `${String(result.total).padStart(2, '0')} MIRRORED`;
    panel.innerHTML = result.memories.length ? result.memories.map((memory) => `<article class="xio-memory-item"><div><p>${escapeHtml(memory.content)}</p><small>${escapeHtml(brandText(memory.deviceName || 'Voice device'))} · ${escapeHtml(formatDate(memory.updatedAt || memory.createdAt, { dateStyle: 'medium', timeStyle: 'short' }))}</small></div><span class="xio-source-pill">DEVICE</span></article>`).join('') : `<div class="empty-inline">No Device memory events received yet. When the voice server reports a saved memory, it will be mirrored here.</div>`;
  } catch (error) {
    panel.innerHTML = `<div class="empty-inline">${escapeHtml(error.message)}</div>`;
  }
}

function renderCurrentPage() {
  const renderer = ({ overview: renderOverview, assistant: renderAssistant, tasks: renderTasks, reminders: renderReminders, notes: renderNotes, connections: renderConnections, settings: renderSettings, ...extras.renderers })[ui.page] || renderOverview;
  if (ui.page === 'devices') { void renderDevices(); }
  else if (ui.page === 'conversations') { void renderXiaoZhiConversations(); }
  else if (ui.page === 'metrics') { void renderXiaoZhiMetrics(); }
  else {
    MAIN.innerHTML = renderer();
    extras.mountSlots();
    if (ui.page === 'notes') void loadXiaoZhiMemoryPanel();
    if (ui.page === 'settings') void loadInstallDevices();
  }
  $('#breadcrumbCurrent').textContent = pages[ui.page]?.title || 'Overview';
  syncNavState(ui.page);
  $('#sidebarTaskCount').textContent = String(openTasks().length);
  if (ui.page === 'assistant') scrollChatToBottom(false);
  placeFilterIndicator();
}

function saveChat() {
  try { localStorage.setItem('apex.studio.chat', JSON.stringify(ui.chat.slice(-40))); } catch { /* storage is optional */ }
}
function loadChat() {
  try {
    const parsed = JSON.parse(localStorage.getItem('apex.studio.chat') || '[]');
    ui.chat = Array.isArray(parsed) ? parsed.filter((item) => ['user', 'assistant'].includes(item.role) && typeof item.content === 'string').slice(-40) : [];
  } catch { ui.chat = []; }
}
function scrollChatToBottom(smooth = true) {
  const element = $('#chatScroll');
  if (element) element.scrollTo({ top: element.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
}
async function refreshWorkspace({ quiet = true, preserveFocus = false } = {}) {
  const [health, workspace] = await Promise.all([api.health(), api.state()]);
  ui.health = health;
  checkVersion(health);
  // Background polls only redraw when the data really changed; otherwise API-backed pages
  // (Devices, Conversations, Metrics) would flash their loading spinner every 15 seconds.
  const signature = JSON.stringify([health, workspace]);
  const unchanged = signature === ui.stateSignature;
  ui.stateSignature = signature;
  const previousDue = new Set((ui.state?.reminders || []).filter((item) => item.status === 'due').map((item) => item.id));
  ui.state = workspace;
  setHealthLabels();
  const newDue = workspace.reminders.filter((item) => item.status === 'due' && !previousDue.has(item.id) && !ui.pendingReminderAlertIds.has(item.id));
  for (const reminder of newDue) {
    ui.pendingReminderAlertIds.add(reminder.id);
    notifyToast(`Reminder due: ${reminder.title}`, 'success', 7000);
    if ('Notification' in window && Notification.permission === 'granted') {
      try { new Notification('APEX reminder', { body: reminder.title, icon: '/assets/apex-mark.svg', tag: reminder.id }); } catch { /* system notification may be blocked */ }
    }
  }
  if (!quiet) notifyToast('Workspace refreshed.');
  const editorFocused = MAIN.contains(document.activeElement);
  if (preserveFocus && (unchanged || ui.noteDirty)) return;
  if (!preserveFocus || (!editorFocused && ui.page !== 'assistant')) {
    if (ui.page !== 'assistant' || !ui.chatSending) renderCurrentPage();
  }
}

// ---- Voice replies: APEX speaks its answer with the Piper voice (browser voice as a backup) ----
// When you speak to APEX with the mic, the answer comes back short and is read aloud.
// The speaker button next to the mic turns voice replies on or off, and stops APEX mid-sentence.
const VOICE_REPLY_KEY = 'apex-voice-replies';
const SPEECH_MAX_CHARS = 450;
const SILENT_WAV = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';
const speech = { audio: null, url: '', state: 'idle', epoch: 0, unlocked: false };
function voiceRepliesOn() { try { return localStorage.getItem(VOICE_REPLY_KEY) !== '0'; } catch { return true; } }
function setVoiceReplies(on) { try { localStorage.setItem(VOICE_REPLY_KEY, on ? '1' : '0'); } catch { /* storage unavailable */ } }
// Make the text easy to listen to: no markdown, links, tables or emoji, and never a long speech.
function speechText(value) {
  let text = String(value || '');
  text = text.replace(/```[\s\S]*?```/g, ' ').replace(/`([^`]*)`/g, '$1');
  text = text.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1');
  text = text.replace(/https?:\/\/\S+|www\.\S+/gi, ' ');
  text = text.replace(/^[\s|:-]{3,}$/gm, ' ');
  text = text.replace(/\|/g, ', ');
  text = text.replace(/^\s{0,3}(?:#{1,6}|>|[-*•]|\d{1,2}[.)])\s+/gm, '');
  text = text.replace(/[*_~#>]+/g, '');
  text = text.replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}️]/gu, '');
  text = text.replace(/([.!?।:;,])?[ \t]*\n+[ \t]*/g, (match, mark) => (mark ? `${mark} ` : '. '));
  text = text.replace(/\s{2,}/g, ' ').replace(/,\s*,/g, ',').trim();
  if (text.length > SPEECH_MAX_CHARS) {
    const head = text.slice(0, SPEECH_MAX_CHARS);
    const stop = Math.max(head.lastIndexOf('. '), head.lastIndexOf('! '), head.lastIndexOf('? '), head.lastIndexOf('।'));
    text = stop > 120 ? head.slice(0, stop + 1) : head;
  }
  return text;
}
function speakerButtonHtml() {
  const on = voiceRepliesOn();
  const busy = speech.state === 'loading';
  const speaking = speech.state === 'speaking';
  const label = speaking || busy ? 'Stop speaking' : on ? 'Voice replies are on. Click to turn off' : 'Voice replies are off. Click to turn on';
  const icon = speaking ? svgIcon('stopsq', 18) : busy ? '<span class="mic-spinner" aria-hidden="true"></span>' : svgIcon(on ? 'volume' : 'volumeoff', 18);
  return `<button class="mic-button speaker-button${on ? '' : ' off'}${speaking ? ' speaking' : ''}${busy ? ' busy' : ''}" id="speakerButton" type="button" title="${label}" aria-label="${label}" aria-pressed="${on ? 'true' : 'false'}">${icon}</button>`;
}
function syncSpeakerUi() {
  const button = $('#speakerButton');
  if (button) button.outerHTML = speakerButtonHtml();
  const input = $('#chatInput');
  if (input && mic.state === 'idle') input.placeholder = micPlaceholder();
}
// Browsers only allow sound after a click. Calling this from the mic click prepares the player.
function unlockAudio() {
  if (speech.unlocked) return;
  speech.unlocked = true;
  try {
    speech.audio = speech.audio || new Audio();
    speech.audio.src = SILENT_WAV;
    const played = speech.audio.play();
    if (played && played.catch) played.catch(() => { /* silent clip; nothing to report */ });
  } catch { /* audio unavailable */ }
}
function endSpeaking(epoch) {
  if (epoch !== speech.epoch) return;
  if (speech.url) { URL.revokeObjectURL(speech.url); speech.url = ''; }
  if (speech.state !== 'idle') { speech.state = 'idle'; syncSpeakerUi(); }
}
function stopSpeaking() {
  speech.epoch += 1;
  try { window.speechSynthesis?.cancel(); } catch { /* not available */ }
  if (speech.audio) { try { speech.audio.pause(); } catch { /* not playing */ } }
  if (speech.url) { URL.revokeObjectURL(speech.url); speech.url = ''; }
  if (speech.state !== 'idle') { speech.state = 'idle'; syncSpeakerUi(); }
}
// Backup voice built into the browser, used when the Piper voice cannot be reached.
function makeUtterance(text) {
  const synth = window.speechSynthesis;
  if (!synth || typeof SpeechSynthesisUtterance === 'undefined') return null;
  const hindi = /[ऀ-ॿ]/.test(text);
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = hindi ? 'hi-IN' : 'en-IN';
  const wantMale = state().settings?.voiceGender === 'male';
  const FEMALE_NAME = /female|woman|zira|heera|neerja|swara|kalpana|aria|jenny|samantha|susan|hazel|veena|lekha|priya|aditi/i;
  const MALE_NAME = /\bmale\b|\bman\b|david|mark|ravi|hemant|prabhat|madhur|guy|ryan|george|james|daniel|rishi/i;
  const matching = synth.getVoices().filter((item) => item.lang === utterance.lang || item.lang.startsWith(hindi ? 'hi' : 'en'));
  const sameLang = matching.filter((item) => item.lang === utterance.lang);
  const pool = sameLang.length ? sameLang : matching;
  const voice = pool.find((item) => (wantMale ? MALE_NAME.test(item.name) && !FEMALE_NAME.test(item.name) : FEMALE_NAME.test(item.name))) || pool[0];
  if (voice) utterance.voice = voice;
  return utterance;
}
function browserSpeak(text, epoch) {
  const utterance = makeUtterance(text);
  if (!utterance) { endSpeaking(epoch); return false; }
  utterance.onend = utterance.onerror = () => endSpeaking(epoch);
  speech.state = 'speaking'; syncSpeakerUi();
  window.speechSynthesis.speak(utterance);
  return true;
}
async function speakReply(value) {
  const text = speechText(value);
  if (!text) return;
  stopSpeaking();
  const epoch = speech.epoch;
  speech.state = 'loading'; syncSpeakerUi();
  try {
    const blob = await api.speak(text);
    if (epoch !== speech.epoch) return;
    const audio = speech.audio || (speech.audio = new Audio());
    speech.url = URL.createObjectURL(blob);
    audio.onended = () => endSpeaking(epoch);
    audio.onerror = () => endSpeaking(epoch);
    audio.src = speech.url;
    await audio.play();
    if (epoch !== speech.epoch) return;
    speech.state = 'speaking'; syncSpeakerUi();
  } catch (error) {
    if (epoch !== speech.epoch) return;
    if (error?.name === 'NotAllowedError') { endSpeaking(epoch); return; } // the browser wants a click first; stay quiet
    // Piper voice not ready yet (still downloading, or Python missing): silently use the browser voice instead of showing an error.
    browserSpeak(text, epoch);
  }
}

// ---- Voice input: record with the microphone, transcribe on the server (Groq Whisper) ----
// Same idea as voice input in the Claude app: no browser speech service. Click the mic, speak,
// click again; the recording is sent to the APEX backend, transcribed, and the text lands in the box.
const STT_LANG_KEY = 'apex-stt-lang'; // optional language hint such as 'en' or 'hi'; default is auto-detect
const MIC_MAX_MS = 5 * 60 * 1000;
const MIC_MIN_MS = 500;
const MIC_SILENCE_PEAK = 0.02;
const AUTO_STOP_SILENCE_MS = 1400; // voice conversation: recording ends by itself after this much quiet
const AUTO_NO_SPEECH_MS = 8000;    // ...or gives up if nothing was said
function micSupported() { return Boolean(navigator.mediaDevices?.getUserMedia && window.MediaRecorder); }
function micLang() {
  try { const hint = (localStorage.getItem(STT_LANG_KEY) || '').split('-')[0].toLowerCase(); return /^[a-z]{2,3}$/.test(hint) ? hint : ''; } catch { return ''; }
}
function setMicLang(value) {
  try { if (value === 'en' || value === 'hi') localStorage.setItem(STT_LANG_KEY, value); else localStorage.removeItem(STT_LANG_KEY); } catch { /* storage may be unavailable */ }
}
function formatClock(ms) { const total = Math.floor(ms / 1000); return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`; }
function micButtonHtml() {
  const recording = mic.state === 'recording';
  const busy = mic.state === 'transcribing' || mic.state === 'starting';
  const label = recording ? 'Stop recording and transcribe' : busy ? 'Working…' : 'Dictate with your voice';
  const icon = recording ? svgIcon('stopsq', 18) : busy ? '<span class="mic-spinner" aria-hidden="true"></span>' : svgIcon('mic', 18);
  return `<button class="mic-button${recording ? ' listening' : ''}${busy ? ' busy' : ''}" id="micButton" type="button" title="${label}" aria-label="${label}" aria-pressed="${recording ? 'true' : 'false'}" ${ui.chatSending || busy ? 'disabled' : ''}>${icon}</button>`;
}
function liveButtonHtml() {
  const label = 'Talk to APEX live, hands-free';
  return `<button class="live-button" id="liveButton" type="button" title="${label}" aria-label="${label}" ${ui.chatSending ? 'disabled' : ''}><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M4 10.5v3M8 7v10M12 3.5v17M16 7.5v9M20 10.5v3"/></svg></button>`;
}
function micPlaceholder() {
  if (mic.state === 'recording' && mic.auto) return `Listening ${formatClock(Date.now() - mic.startedAt)} — I will answer when you stop talking · click the red button to finish now · Esc to cancel`;
  if (mic.state === 'recording') return `Recording ${formatClock(Date.now() - mic.startedAt)} — click the red button to transcribe · Esc to cancel`;
  if (mic.state === 'transcribing') return 'Transcribing…';
  if (speech.state === 'speaking') return 'APEX is speaking… click the speaker button to stop';
  return 'Ask anything, or tell APEX what to do…';
}
function syncMicUi() {
  const button = $('#micButton');
  if (button) button.outerHTML = micButtonHtml();
  const input = $('#chatInput');
  if (input) input.placeholder = micPlaceholder();
}
function releaseMic() {
  clearInterval(mic.tick); mic.tick = 0;
  cancelAnimationFrame(mic.raf); mic.raf = 0;
  if (mic.stream) { mic.stream.getTracks().forEach((track) => { try { track.stop(); } catch { /* already stopped */ } }); mic.stream = null; }
  if (mic.ctx) { try { void mic.ctx.close(); } catch { /* already closed */ } mic.ctx = null; }
  mic.recorder = null;
  $('#micButton')?.style.removeProperty('--level');
}
// Throw away an in-progress recording (or ignore a transcription that is still on its way).
function cancelRecording() {
  mic.epoch += 1;
  mic.cancelled = true;
  const recorder = mic.recorder;
  if (recorder && recorder.state !== 'inactive') { try { recorder.onstop = null; recorder.stop(); } catch { /* already stopped */ } }
  releaseMic();
  mic.chunks = [];
  if (mic.state !== 'idle') { mic.state = 'idle'; syncMicUi(); }
}
async function startRecording() {
  if (mic.state !== 'idle') return;
  const input = $('#chatInput');
  if (!input || input.disabled) return;
  if (!micSupported() || !window.isSecureContext) {
    notifyToast('Voice input needs a modern browser opened on https or localhost.', 'error', 6000);
    return;
  }
  mic.state = 'starting';
  syncMicUi();
  const epoch = ++mic.epoch;
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch (error) {
    if (epoch === mic.epoch) { mic.state = 'idle'; syncMicUi(); }
    const name = error?.name || '';
    if (name === 'NotAllowedError' || name === 'SecurityError') notifyToast('Microphone is blocked. Click the lock icon in the address bar, allow Microphone, then try again.', 'error', 7000);
    else if (name === 'NotFoundError' || name === 'OverconstrainedError') notifyToast('No microphone was found. Plug one in and try again.', 'error', 5500);
    else if (name === 'NotReadableError') notifyToast('The microphone is being used by another app. Close it and try again.', 'error', 6000);
    else notifyToast('Could not start the microphone. Try again.', 'error', 4500);
    return;
  }
  // The user may have sent a message, left the page, or cancelled while the permission prompt was open.
  if (epoch !== mic.epoch || !$('#chatInput')) { stream.getTracks().forEach((track) => track.stop()); if (epoch === mic.epoch) { mic.state = 'idle'; syncMicUi(); } return; }
  const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'].find((type) => window.MediaRecorder.isTypeSupported?.(type)) || '';
  let recorder;
  try { recorder = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 96000 } : undefined); }
  catch { stream.getTracks().forEach((track) => track.stop()); mic.state = 'idle'; syncMicUi(); notifyToast('This browser cannot record audio.', 'error', 5000); return; }
  mic.stream = stream; mic.recorder = recorder; mic.chunks = []; mic.peak = 0; mic.cancelled = false;
  mic.mime = recorder.mimeType || mime || 'audio/webm';
  mic.startedAt = Date.now();
  // Voice conversation: when the box is empty and voice replies are on, recording stops by itself when you stop talking.
  mic.auto = voiceRepliesOn() && !$('#chatInput')?.value.trim();
  mic.heard = false; mic.lastVoice = 0; mic.floor = 0;
  recorder.ondataavailable = (event) => { if (event.data && event.data.size) mic.chunks.push(event.data); };
  recorder.onstop = () => { void finishRecording(epoch); };
  recorder.onerror = () => { cancelRecording(); notifyToast('Recording failed. Try again.', 'error', 4500); };
  recorder.start(250);
  mic.state = 'recording';
  syncMicUi();
  mic.tick = window.setInterval(() => {
    const field = $('#chatInput');
    if (field && mic.state === 'recording') field.placeholder = micPlaceholder();
    if (Date.now() - mic.startedAt >= MIC_MAX_MS) stopRecording();
  }, 250);
  // Live level meter: the red button glows with your voice, and silent recordings are not uploaded.
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    mic.ctx = new AudioCtx();
    const analyser = mic.ctx.createAnalyser();
    analyser.fftSize = 1024;
    mic.ctx.createMediaStreamSource(stream).connect(analyser);
    const samples = new Uint8Array(analyser.fftSize);
    const loop = () => {
      if (mic.state !== 'recording') return;
      analyser.getByteTimeDomainData(samples);
      let peak = 0;
      for (let i = 0; i < samples.length; i += 1) peak = Math.max(peak, Math.abs(samples[i] - 128) / 128);
      mic.peak = Math.max(mic.peak, peak);
      $('#micButton')?.style.setProperty('--level', Math.min(1, peak * 2.5).toFixed(2));
      if (mic.auto) {
        const elapsed = Date.now() - mic.startedAt;
        if (elapsed < 400) mic.floor = Math.min(0.12, Math.max(mic.floor, peak)); // background noise level
        else {
          const threshold = Math.min(0.2, Math.max(0.06, mic.floor * 2.5 + 0.02));
          if (peak > threshold) { mic.heard = true; mic.lastVoice = Date.now(); }
          else if (mic.heard && Date.now() - mic.lastVoice > AUTO_STOP_SILENCE_MS) { stopRecording(); return; }
          else if (!mic.heard && elapsed > AUTO_NO_SPEECH_MS) { cancelRecording(); notifyToast('I did not hear anything. Click the mic and try again.', 'error', 4500); return; }
        }
      }
      mic.raf = requestAnimationFrame(loop);
    };
    loop();
  } catch { mic.peak = 1; /* level meter unavailable: never block the upload */ }
}
function stopRecording() {
  const recorder = mic.recorder;
  if (mic.state !== 'recording' || !recorder || recorder.state === 'inactive') return;
  try { recorder.stop(); } catch { cancelRecording(); }
}
async function finishRecording(epoch) {
  const { chunks, peak, mime, startedAt } = mic;
  const elapsed = Date.now() - startedAt;
  releaseMic();
  mic.chunks = [];
  if (epoch !== mic.epoch) return;
  const idle = () => { if (epoch === mic.epoch) { mic.state = 'idle'; syncMicUi(); } };
  if (elapsed < MIC_MIN_MS || !chunks.length) { idle(); notifyToast('That was too short. Click the mic, speak, then click the red button.', 'error', 4500); return; }
  if (peak < MIC_SILENCE_PEAK) { idle(); notifyToast('I could not hear anything. Check your microphone and try again.', 'error', 5000); return; }
  mic.state = 'transcribing';
  syncMicUi();
  try {
    const blob = new Blob(chunks, { type: String(mime).split(';')[0] || 'audio/webm' });
    const { text } = await api.transcribe(blob, micLang());
    if (epoch !== mic.epoch) return; // the user sent a message or left the page in the meantime
    const spoken = String(text || '').trim();
    if (!spoken) { notifyToast('I could not make out any words. Try again a little closer to the microphone.', 'error', 5000); return; }
    const field = $('#chatInput');
    // Voice in, voice out: when the box is empty and voice replies are on, the question is sent straight away.
    if (voiceRepliesOn() && field && !field.disabled && !field.value.trim()) { void sendChat(spoken, { viaVoice: true }); return; }
    if (field && !field.disabled) {
      const current = field.value.replace(/\s+$/, '');
      field.value = current ? `${current} ${spoken}` : spoken;
      field.dispatchEvent(new Event('input', { bubbles: true }));
      field.focus();
      field.setSelectionRange(field.value.length, field.value.length);
    }
  } catch (error) {
    if (epoch === mic.epoch) notifyToast(error.message || 'Voice transcription failed.', 'error', 6000);
  } finally {
    idle();
  }
}
function toggleListening() {
  unlockAudio();
  stopSpeaking();
  if (mic.state === 'recording') stopRecording();
  else if (mic.state === 'idle') void startRecording();
}
document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && mic.state === 'recording') { event.preventDefault(); cancelRecording(); } });

// live = the hands-free voice overlay is asking: the overlay speaks the answer itself, so sendChat only returns it as { text, error }.
async function sendChat(text, { viaVoice = false, live = false, replyLanguage = 'auto' } = {}) {
  const content = String(text ?? $('#chatInput')?.value ?? '').trim();
  // An empty send must not kill an ongoing dictation.
  if (!content || ui.chatSending) return { text: '', error: true };
  if (!live) cancelRecording();
  if (!live) stopSpeaking();
  const speakIt = viaVoice && voiceRepliesOn() && !live;
  let music = null;
  try { music = await extras.musicCommand?.(content); } catch (error) { music = { reply: error.message }; }
  if (music) {
    if (!ui.chat.length) ui.chat.push({ id: 'greeting', role: 'assistant', content: 'Hey, I’m APEX. Ask me a question or tell me what you would like to organise.', at: new Date().toISOString() });
    ui.chat.push({ id: crypto.randomUUID(), role: 'user', content, at: new Date().toISOString() });
    ui.chat.push({ id: crypto.randomUUID(), role: 'assistant', content: music.reply, at: new Date().toISOString(), mode: 'local', toolsUsed: ['music'] });
    saveChat(); renderCurrentPage();
    const input = $('#chatInput'); if (input) { input.value = ''; if (!live) input.focus(); }
    if (speakIt) void speakReply(music.reply);
    return { text: String(music.reply || ''), error: false };
  }
  if (!ui.chat.length) ui.chat.push({ id: 'greeting', role: 'assistant', content: 'Hey, I’m APEX. Ask me a question or tell me what you would like to organise.', at: new Date().toISOString() });
  ui.chat.push({ id: crypto.randomUUID(), role: 'user', content, at: new Date().toISOString() });
  ui.chatSending = true;
  saveChat();
  renderCurrentPage();
  let outcome = { text: '', error: true };
  try {
    const chatMessages = ui.chat.slice(-16).map(({ role, content: message }) => ({ role, content: message }));
    if (live && replyLanguage === 'hi') chatMessages.unshift({ role: 'system', content: 'For this live voice conversation, reply naturally in Hindi using Devanagari script. Keep the answer concise and speakable. Preserve names, URLs, and technical terms when appropriate.' });
    else if (live && replyLanguage === 'en') chatMessages.unshift({ role: 'system', content: 'For this live voice conversation, reply naturally in English. Keep the answer concise and speakable.' });
    const response = await api.chat(chatMessages, { voice: speakIt || live });
    ui.chat.push({ id: crypto.randomUUID(), role: 'assistant', content: response.text, at: new Date().toISOString(), mode: response.mode, toolsUsed: response.toolsUsed || [] });
    saveChat();
    if (response.notice) notifyToast(response.notice, 'error', 7000);
    if (speakIt) void speakReply(response.text);
    outcome = { text: String(response.text || ''), error: false };
    await refreshWorkspace({ quiet: true });
  } catch (error) {
    ui.chat.push({ id: crypto.randomUUID(), role: 'assistant', content: `I couldn't complete that request.\n\n${error.message}\n\nYour message is still here. Check the system status and try again.`, at: new Date().toISOString(), error: true });
    saveChat();
    renderCurrentPage();
    notifyToast(error.message, 'error', 5500);
    if (speakIt) void speakReply('Sorry, I could not do that. Please try again.');
  } finally {
    ui.chatSending = false;
    if (ui.page === 'assistant') renderCurrentPage();
    if (!live) $('#chatInput')?.focus();
  }
  return outcome;
}

let modalReturnFocus = null;
function showModal(title, content, eyebrow = 'QUICK ACTION') {
  if (modalBackdrop.hidden) modalReturnFocus = document.activeElement;
  $('#modalTitle').textContent = title;
  $('#modalEyebrow').textContent = eyebrow;
  $('#modalBody').innerHTML = content;
  modalBackdrop.hidden = false;
  document.body.style.overflow = 'hidden';
  const shell = $('#appShell'); if (shell) shell.inert = true;
  window.setTimeout(() => ($('#modalBody input, #modalBody textarea') || $('.modal-panel'))?.focus({ preventScroll: true }), 25);
}
function closeModal() {
  const wasOpen = !modalBackdrop.hidden;
  modalBackdrop.hidden = true;
  document.body.style.overflow = '';
  const shell = $('#appShell'); if (shell) shell.inert = false;
  if (wasOpen && modalReturnFocus && document.contains(modalReturnFocus)) { try { modalReturnFocus.focus({ preventScroll: true }); } catch { /* element is gone */ } }
  modalReturnFocus = null;
}
function newTaskModal() {
  showModal('Create a task', `<form id="modalTaskForm" data-form="task"><div class="field"><label for="modalTaskTitle">Task title</label><input id="modalTaskTitle" name="title" maxlength="160" placeholder="What needs to be done?" required /></div><div class="field"><label for="modalTaskDescription">Description (optional)</label><textarea id="modalTaskDescription" name="description" maxlength="1000" placeholder="Add some context"></textarea></div><div class="field"><label for="modalTaskPriority">Priority</label><select id="modalTaskPriority" name="priority"><option value="medium">Medium</option><option value="high">High</option><option value="low">Low</option></select></div><div class="modal-form-actions"><button class="button" type="button" data-action="close-modal">Cancel</button><button class="button primary" type="submit">Create task ${svgIcon('upright', 13)}</button></div></form>`);
}
function newReminderModal() {
  showModal('Set a reminder', `<form id="modalReminderForm" data-form="reminder"><div class="field"><label for="modalReminderTitle">Reminder</label><input id="modalReminderTitle" name="title" maxlength="160" placeholder="What should you remember?" required /></div><div class="field"><label for="modalReminderDueAt">Date and time</label><input id="modalReminderDueAt" name="dueAt" type="datetime-local" value="${dateForInput(new Date(Date.now() + 60 * 60 * 1000))}" min="${dateForInput(new Date(Date.now() + 60000))}" required /></div><div class="field"><label for="modalReminderNotes">Notes (optional)</label><textarea id="modalReminderNotes" name="notes" placeholder="Any extra detail"></textarea></div><div class="modal-form-actions"><button class="button" type="button" data-action="close-modal">Cancel</button><button class="button primary" type="submit">Save reminder ${svgIcon('upright', 13)}</button></div></form>`);
}
function newMemoryModal() {
  if (!state().settings.memoryEnabled) return notifyToast('Turn on memory before saving a fact.', 'error');
  showModal('Save a memory', `<form id="memoryForm" data-form="memory"><div class="field"><label for="memoryContent">What should APEX remember?</label><textarea id="memoryContent" name="content" maxlength="500" required placeholder="A preference or fact you want APEX to remember…"></textarea></div><div class="notice"><span>◎</span><div>This memory will be saved to the local workspace and will remain visible under Memory & notes. Do not save a password or API key.</div></div><div class="modal-form-actions"><button class="button" type="button" data-action="close-modal">Cancel</button><button class="button primary" type="submit">Save memory ${svgIcon('upright', 13)}</button></div></form>`);
}
function profileModal() {
  showModal('Workspace profile', `<div class="notice"><span>◉</span><div><strong>APEX Studio / Local instance</strong><br>Version ${escapeHtml(ui.health?.version || '1.4.12')}. Data is stored on this computer. Current mode: <strong>${ui.health?.aiConfigured ? 'Live AI key configured' : 'Demo mode'}</strong>.</div></div><div class="divider"></div><div class="button-row" style="justify-content:stretch"><button class="button full-width" data-page="connections" data-action="close-modal">Connections</button><button class="button primary full-width" data-page="settings" data-action="close-modal">Settings ${svgIcon('upright', 13)}</button></div>`);
}

async function handleSubmit(event) {
  const form = event.target.closest('form');
  if (!form) return;
  // Every in-app form is handled in JavaScript, so native submission (page reload) must never run.
  event.preventDefault();
  if (form.id === 'chatForm') {
    const field = $('#chatInput');
    if (field && !field.disabled) await sendChat(field.value);
    return;
  }
  if (form.id === 'xiaozhiCommandForm') {
    const data = new FormData(form);
    const deviceId = String(data.get('deviceId') || '').trim();
    const text = String(data.get('text') || '').trim();
    if (!deviceId || !text) return notifyToast('Choose a device and enter a command.', 'error');
    const button = $('button[type="submit"]', form);
    markBusy(button, true, 'Queueing…');
    try {
      const result = await api.sendXiaoZhiCommand(deviceId, text);
      $('#xiaozhiCommandText').value = '';
      notifyToast(`Command queued for ${deviceId}. The gateway must still receive and execute it.`);
    } catch (error) { notifyToast(error.message, 'error', 6500); }
    finally { markBusy(button, false); }
    return;
  }
  if (!form.dataset.form) return;
  const data = new FormData(form);
  const button = $('button[type="submit"]', form);
  try {
    if (form.dataset.form === 'task') {
      const title = String(data.get('title') || '').trim();
      const description = String(data.get('description') || '').trim();
      const priority = String(data.get('priority') || 'medium');
      if (!title) return notifyToast('Enter a task title first.', 'error');
      await api.createTask({ title, description, priority });
      closeModal();
      await refreshWorkspace({ quiet: true });
      notifyToast(`Task added: ${title}`);
    } else if (form.dataset.form === 'reminder') {
      const title = String(data.get('title') || '').trim();
      const dueAt = inputDateToIso(String(data.get('dueAt') || ''));
      const notes = String(data.get('notes') || '').trim();
      if (!title || !dueAt) return notifyToast('Add a title and valid date/time.', 'error');
      if (new Date(dueAt).getTime() <= Date.now()) return notifyToast('Choose a time in the future.', 'error');
      await api.createReminder({ title, dueAt, notes });
      closeModal();
      await refreshWorkspace({ quiet: true });
      notifyToast('Reminder saved.');
    } else if (form.dataset.form === 'note') {
      // Notes are saved through the editor's explicit Save action.
    } else if (form.dataset.form === 'model') {
      await api.settings({ model: String(data.get('model')), reasoningEffort: String(data.get('reasoningEffort') || 'low') });
      await refreshWorkspace({ quiet: true });
      notifyToast('AI runtime settings saved.');
    } else if (form.dataset.form === 'memory') {
      await api.createMemory(String(data.get('content') || '').trim());
      closeModal();
      await refreshWorkspace({ quiet: true });
      notifyToast('Memory saved.');
    }
  } catch (error) {
    notifyToast(error.message, 'error', 5500);
  } finally {
    if (button) markBusy(button, false);
  }
}

async function saveNote(id) {
  const title = $('#noteTitleInput')?.value.trim() || '';
  const content = $('#noteContentInput')?.value.trim() || '';
  if (!title || !content) return notifyToast('Add a title and some content before saving.', 'error');
  try {
    let saved;
    if (!id || id === 'new') {
      const result = await api.createNote({ title, content, tags: ['project'] });
      saved = result.item;
      ui.selectedNoteId = saved.id;
    } else {
      const result = await api.updateNote(id, { title, content });
      saved = result.item;
    }
    ui.noteDirty = false;
    await refreshWorkspace({ quiet: true });
    notifyToast('Note saved.');
  } catch (error) { notifyToast(error.message, 'error'); }
}

async function handleClick(event) {
  const target = event.target.closest('[data-page], [data-action], [data-prompt], [data-filter], [data-id]');
  if (!target) return;
  if (target.tagName === 'A' && target.dataset.page) {
    // Let the browser handle ctrl/cmd/shift/middle clicks (open in a new tab); handle plain clicks in-app.
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
  }
  if (target.dataset.page && pages[target.dataset.page]) {
    if (ui.noteDirty && !await askConfirm('You have unsaved note changes. Leave this page and discard them?')) return;
    if (target.dataset.action === 'close-modal') closeModal();
    setPage(target.dataset.page);
    return;
  }
  if (target.dataset.prompt) { await sendChat(target.dataset.prompt); return; }
  const action = target.dataset.action;
  const id = target.dataset.id;
  try {
    switch (action) {
      case 'quick-add-task': newTaskModal(); break;
      case 'quick-add-reminder': newReminderModal(); break;
      case 'quick-add-note': ui.selectedNoteId = 'new'; setPage('notes'); window.setTimeout(() => $('#noteTitleInput')?.focus(), 30); break;
      case 'new-note':
        if (ui.noteDirty && !await askConfirm('Discard unsaved note changes?')) return;
        ui.selectedNoteId = 'new'; ui.noteDirty = false; renderCurrentPage(); $('#noteTitleInput')?.focus(); break;
      case 'close-modal': closeModal(); break;
      case 'refresh': await refreshWorkspace({ quiet: false }); break;
      case 'refresh-devices': await renderDevices(); break;
      case 'refresh-xiaozhi-conversations': await renderXiaoZhiConversations(); break;
      case 'refresh-xiaozhi-metrics': await renderXiaoZhiMetrics(); break;
      case 'refresh-xiaozhi-memory': await loadXiaoZhiMemoryPanel(); break;
      case 'select-xiaozhi-conversation': ui.selectedXiaoZhiConversationId = id; renderCurrentPage(); break;
      case 'xiaozhi-conversations-prev':
        ui.xiaozhiConversationOffset = Math.max(0, ui.xiaozhiConversationOffset - 50);
        ui.selectedXiaoZhiConversationId = null;
        await renderXiaoZhiConversations();
        break;
      case 'xiaozhi-conversations-next':
        ui.xiaozhiConversationOffset += 50;
        ui.selectedXiaoZhiConversationId = null;
        await renderXiaoZhiConversations();
        break;
      case 'logout-current':
        if (await askConfirm('Log out of APEX Studio on this device? You will need the access password to sign in again.')) { await api.logout(); location.reload(); }
        break;
      case 'revoke-device':
        if (await askConfirm('Log this device out? It will need the access password to sign in again.')) { await api.revokeDevice(id); await renderDevices(); notifyToast('Device signed out.'); }
        break;
      case 'logout-others':
        if (await askConfirm('Log out all other registered devices?')) { const result = await api.devices(); for (const device of result.devices.filter(item => !item.current)) await api.revokeDevice(device.id); await renderDevices(); notifyToast('Other devices signed out.'); }
        break;
      case 'toggle-task': {
        const task = state().tasks.find((item) => item.id === id);
        if (task) { await api.updateTask(id, { status: task.status === 'done' ? 'todo' : 'done' }); await refreshWorkspace({ quiet: true }); notifyToast(task.status === 'done' ? 'Task reopened.' : 'Task completed.'); }
        break;
      }
      case 'delete-task':
        if (await askConfirm('Delete this task? This cannot be undone.')) { await api.deleteTask(id); await refreshWorkspace({ quiet: true }); notifyToast('Task deleted.'); }
        break;
      case 'task-filter': { const g = $('.filter-group'), a = g && $('.filter-button.active', g); if (a) ui.filterPrev = { x: a.offsetLeft, w: a.offsetWidth }; } ui.taskFilter = target.dataset.filter || 'all'; renderCurrentPage(); break;
      case 'focus-task-title': $('#taskTitle')?.focus(); break;
      case 'complete-reminder': await api.updateReminder(id, { status: 'complete' }); await refreshWorkspace({ quiet: true }); notifyToast('Reminder completed.'); break;
      case 'delete-reminder':
        if (await askConfirm('Delete this reminder?')) { await api.deleteReminder(id); await refreshWorkspace({ quiet: true }); notifyToast('Reminder deleted.'); }
        break;
      case 'select-note':
        if (ui.noteDirty && !await askConfirm('Discard unsaved note changes?')) return;
        ui.selectedNoteId = id; ui.noteDirty = false; renderCurrentPage(); break;
      case 'save-note': await saveNote(id); break;
      case 'delete-note':
        if (await askConfirm('Delete this note?')) { await api.deleteNote(id); ui.selectedNoteId = null; ui.noteDirty = false; await refreshWorkspace({ quiet: true }); notifyToast('Note deleted.'); }
        break;
      case 'add-memory': newMemoryModal(); break;
      case 'delete-memory':
        if (await askConfirm('Delete this saved memory?')) { await api.deleteMemory(id); await refreshWorkspace({ quiet: true }); notifyToast('Memory deleted.'); }
        break;
      case 'forget-all':
        if (state().memories.length && await askConfirm('Delete every saved memory? This cannot be undone.')) { await api.deleteAllMemories(); await refreshWorkspace({ quiet: true }); notifyToast('All saved memories deleted.'); }
        break;
      case 'clear-chat':
        if (await askConfirm('Start a new conversation? The saved chat history in this browser will be cleared.')) { stopSpeaking(); ui.chat = []; ui.chatSending = false; saveChat(); closeModal(); renderCurrentPage(); }
        break;
      case 'scroll-chat-bottom': scrollChatToBottom(); break;
      case 'test-ai': {
        markBusy(target, true, 'Testing…');
        try { const result = await api.testAI(); notifyToast(`Connected successfully: ${result.model}`); await refreshWorkspace({ quiet: true }); }
        catch (error) { notifyToast(error.message, 'error', 6500); }
        finally { markBusy(target, false); }
        break;
      }
      case 'device-roadmap': {
        const checklist = [
          { title: 'Test ESP32-S3 PSRAM', description: 'Confirm the exact module and log the detected PSRAM size before enabling on-device wake-word processing.', priority: 'high' },
          { title: 'Test OLED display', description: 'Find the display controller, then confirm text and state screens render clearly with U8g2.', priority: 'medium' },
          { title: 'Test both INMP441 microphones', description: 'Verify left/right I2S channels independently and compare levels at 0.5 m, 1 m, and 2 m.', priority: 'medium' },
          { title: 'Test MAX98357A and speakers', description: 'Verify the speaker impedance/wiring and play a short test tone at a safe volume.', priority: 'medium' },
        ];
        const titles = new Set(state().tasks.map((task) => task.title.toLowerCase()));
        let added = 0;
        for (const item of checklist) if (!titles.has(item.title.toLowerCase())) { await api.createTask(item); added += 1; }
        await refreshWorkspace({ quiet: true });
        setPage('tasks');
        notifyToast(added ? `Added ${added} hardware checks to your tasks.` : 'Your hardware checklist is already up to date.');
        break;
      }
      case 'plan-spotify': {
        const existing = state().tasks.some((task) => task.title.toLowerCase().includes('spotify integration'));
        if (!existing) {
          await api.createTask({ title: 'Plan Spotify integration', description: 'Create a Spotify developer app, configure user-authorised OAuth on the backend, and verify current playback permissions before enabling controls.', priority: 'medium' });
          await refreshWorkspace({ quiet: true });
          notifyToast('Spotify integration was added to the task list.');
        } else { notifyToast('A Spotify integration task already exists.'); }
        setPage('tasks');
        break;
      }
      case 'show-api-setup': {
        const example = 'GROQ_API_KEY=your_key_here\nGROQ_MODEL=openai/gpt-oss-120b\nGROQ_BASE_URL=https://api.groq.com/openai/v1\nAPEX_DEMO_MODE=true';
        showModal('Connect Groq API', `<div class="api-setup-modal"><p>APEX keeps the Groq key on the backend. Do not paste it into this website, a task, a note, or the ESP32 firmware.</p><ol><li>Open the extracted <strong>apex-studio</strong> folder.</li><li>Copy <code>.env.example</code> to <code>.env</code>.</li><li>Replace <code>your_key_here</code> with your key, save, and restart APEX Studio.</li></ol><label class="field"><span class="field-label">Example environment settings</span><textarea readonly id="envExampleText" rows="4">${example}</textarea></label><div class="modal-form-actions"><button class="button" data-action="copy-env-template">Copy example</button><button class="button primary" data-action="close-modal">Got it</button></div></div>`, 'CONNECTION / PRIVATE SETUP');
        break;
      }
      case 'show-xiaozhi-setup': {
        const snippet = 'APEX_VOICE_DEVICE_TOKENS=esp32-s3-lab-unit-01:replace_with_a_long_random_secret\n# Shared-token alternative for one trusted server:\n# APEX_VOICE_INGEST_TOKEN=replace_with_a_long_random_secret';
        showModal('Connect the voice server', `<div class="api-setup-modal"><p>Studio now has a dedicated event-ingest endpoint. It accepts server-to-server events using a private bearer token; the token is never shown in this page or stored in the browser.</p><ol><li>Generate a random secret in Command Prompt: <code>node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"</code>.</li><li>Add <code>APEX_VOICE_DEVICE_TOKENS=device-id:your_secret</code> to the Studio backend <code>.env</code>, then restart Studio. The device ID must match the ID the voice server sends.</li><li>Configure the same secret in the self-hosted voice server and post events to <code>http://YOUR-STUDIO-HOST:${ui.health?.port || 4173}/api/ingest/events</code>.</li><li>Open Conversations and Metrics in Studio after the first event batch arrives.</li></ol><label class="field"><span class="field-label">Environment variable template</span><textarea readonly id="xiaozhiEnvTemplate" rows=2>${snippet}</textarea></label><p class="settings-footnote">Do not use the public voice-service URL as the ingest destination. Studio must be reachable from the voice server. Use the server's private LAN address for a laptop-local setup.</p><div class="modal-form-actions"><button class="button" data-action="copy-xiaozhi-env">Copy template</button><button class="button primary" data-action="close-modal">Close</button></div></div>`, 'VOICE / SERVER BRIDGE');
        break;
      }
      case 'install-app': {
        const promptEvent = window.__apexInstallPrompt;
        if (!promptEvent) { notifyToast('One-click install is not available in this browser. Follow the steps below.', 'error'); refreshInstallCard(); break; }
        promptEvent.prompt();
        const choice = await promptEvent.userChoice.catch(() => ({ outcome: 'dismissed' }));
        window.__apexInstallPrompt = null;
        if (choice.outcome === 'accepted') notifyToast('Installing APEX Studio…');
        else notifyToast('Install cancelled. You can try again any time.');
        refreshInstallCard();
        break;
      }
      case 'send-install-request': {
        await api.requestInstall(id);
        notifyToast('Install request sent. It shows up the next time APEX Studio is open on that device.');
        await loadInstallDevices();
        break;
      }
      case 'cancel-install-request': {
        await api.cancelInstallRequest(id);
        notifyToast('Install request cancelled.');
        await loadInstallDevices();
        break;
      }
      case 'copy-install-link': {
        try { await navigator.clipboard.writeText(installAddress()); notifyToast('Install link copied. Open it on the device you want to install on.'); }
        catch { notifyToast(`Clipboard blocked. Type this address on the other device: ${installAddress()}`, 'error', 7000); }
        break;
      }
      case 'share-install-link': {
        try { await navigator.share({ title: 'APEX Studio', text: 'Open this link to install APEX Studio.', url: installAddress() }); }
        catch { /* share sheet closed */ }
        break;
      }
      case 'copy-xiaozhi-env': {
        const text = $('#xiaozhiEnvTemplate')?.value || 'APEX_VOICE_DEVICE_TOKENS=esp32-s3-lab-unit-01:replace_with_a_long_random_secret';
        try { await navigator.clipboard.writeText(text); notifyToast('Environment template copied. Replace its placeholder with your private secret.'); }
        catch { $('#xiaozhiEnvTemplate')?.focus(); $('#xiaozhiEnvTemplate')?.select(); notifyToast('Clipboard blocked. The template is selected so you can copy it manually.', 'error'); }
        break;
      }
      case 'copy-env-template': {
        const text = $('#envExampleText')?.value || 'GROQ_API_KEY=your_key_here\nGROQ_MODEL=openai/gpt-oss-120b\nGROQ_BASE_URL=https://api.groq.com/openai/v1\nAPEX_DEMO_MODE=true';
        try { await navigator.clipboard.writeText(text); notifyToast('Example copied. Replace the placeholder with your private key.'); }
        catch { $('#envExampleText')?.focus(); $('#envExampleText')?.select(); notifyToast('Clipboard blocked. The example is selected so you can copy it manually.', 'error'); }
        break;
      }
      case 'set-theme': {
        const theme = applyTheme(target.dataset.themeChoice);
        renderCurrentPage();
        notifyToast(`${theme === 'dark' ? 'Dark' : 'White'} mode enabled.`);
        break;
      }
      case 'toggle-sounds-from-settings': {
        soundEnabled = !soundEnabled;
        localStorage.setItem(SOUND_STORAGE_KEY, soundEnabled ? 'on' : 'off');
        updateSoundToggle();
        renderCurrentPage();
        notifyToast(soundEnabled ? 'Interface sounds enabled.' : 'Interface sounds muted.');
        break;
      }
      case 'toggle-motion': {
        const on = !motionReduced();
        setMotion(on); renderCurrentPage(); notifyToast(on ? 'Motion reduced.' : 'Motion restored.'); break;
      }
      case 'export-data': downloadWorkspace(); break;
      case 'enable-notifications': await requestNotifications(); break;
      case 'save-settings': {
        markBusy(target, true, 'Saving…');
        try { await api.settings({ model: $('#settingsModel')?.value, reasoningEffort: $('#settingsReasoning')?.value || 'low' });
        await refreshWorkspace({ quiet: true }); notifyToast('AI settings saved.'); } finally { markBusy(target, false); } break;
      }
      default: break;
    }
  } catch (error) { notifyToast(error.message, 'error'); }
}

async function handleChange(event) {
  const target = event.target;
  if (target.matches('[data-action="task-status"]')) {
    try { await api.updateTask(target.dataset.id, { status: target.value }); await refreshWorkspace({ quiet: true }); notifyToast('Task status updated.'); }
    catch (error) { notifyToast(error.message, 'error'); }
  } else if (target.matches('#installDevice')) {
    ui.installTargetId = target.value || '';
    refreshInstallCard();
  } else if (target.matches('#xiaozhiMetricsRange')) {
    ui.xiaozhiMetricsRange = ['24h', '7d', '30d', 'all'].includes(target.value) ? target.value : '7d';
    await renderXiaoZhiMetrics();
  } else if (target.matches('[data-action="toggle-memory"]')) {
    try { await api.settings({ memoryEnabled: target.checked }); await refreshWorkspace({ quiet: true }); notifyToast(target.checked ? 'Memory enabled. You control what gets saved.' : 'Memory disabled. Saved facts remain visible until deleted.'); }
    catch (error) { target.checked = !target.checked; notifyToast(error.message, 'error'); }
  }
}

async function requestNotifications() {
  if (!('Notification' in window)) return notifyToast('This browser does not support desktop notifications.', 'error');
  const permission = await Notification.requestPermission();
  if (permission === 'granted') notifyToast('Browser notifications enabled for due reminders.');
  else notifyToast('Notifications were not enabled. In-app alerts will still work while this tab is open.', 'error');
}

function downloadWorkspace() {
  const payload = { exportedAt: new Date().toISOString(), app: 'APEX Studio', data: state() };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `apex-workspace-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.append(link); link.click(); link.remove(); URL.revokeObjectURL(url);
  notifyToast('Workspace JSON exported.');
}

let searchDebounce;
MAIN.addEventListener('input', (event) => {
  if (event.target.id === 'taskSearch') {
    ui.taskSearch = event.target.value;
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(() => renderCurrentPage(), 140);
  }
  if (event.target.id === 'noteSearch') {
    ui.noteSearch = event.target.value;
    const position = event.target.selectionStart;
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(() => { renderCurrentPage(); const input = $('#noteSearch'); input?.focus(); input?.setSelectionRange(position, position); }, 140);
  }
  if (event.target.id === 'noteTitleInput' || event.target.id === 'noteContentInput') ui.noteDirty = true;
  if (event.target.id === 'chatInput') {
    const textarea = event.target;
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(textarea.scrollHeight, 130)}px`;
  }
});
function onSpeakerClick() {
  // While APEX is talking (or fetching its voice) the button simply stops it; otherwise it switches voice replies on or off.
  if (speech.state !== 'idle') { stopSpeaking(); return; }
  const next = !voiceRepliesOn();
  setVoiceReplies(next);
  if (next) unlockAudio();
  syncSpeakerUi();
  notifyToast(next ? 'Voice replies on. Speak with the mic and APEX will answer out loud.' : 'Voice replies off. APEX will only answer in text.', 'success', 3500);
}
liveApi = initLive({
  api,
  notifyToast,
  speechText,
  makeUtterance,
  getLang: micLang,
  runTurn: (text) => sendChat(text, { viaVoice: true, live: true }),
});
function onLiveClick() {
  if (ui.page !== 'assistant' || ui.chatSending) return;
  cancelRecording();
  stopSpeaking();
  void liveApi.open();
}
MAIN.addEventListener('click', (event) => { if (event.target.closest('#micButton')) toggleListening(); else if (event.target.closest('#speakerButton')) onSpeakerClick(); else if (event.target.closest('#liveButton')) onLiveClick(); });
MAIN.addEventListener('submit', handleSubmit);
MAIN.addEventListener('click', handleClick);
MAIN.addEventListener('change', handleChange);
$('#modalBody').addEventListener('submit', handleSubmit);
$('#modalBody').addEventListener('click', handleClick);
$('#modalBody').addEventListener('change', handleChange);
// One delegated listener covers both WORKSPACE and SYSTEM nav groups, plus sidebar shortcuts.
sidebar.addEventListener('click', handleClick);
$('#mainContent').addEventListener('keydown', async (event) => {
  if (event.target.id === 'chatInput' && event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault();
    await sendChat(event.target.value);
  }
});
// Sound stays subtle and can be switched off from the sidebar at any time.
document.addEventListener('click', (event) => {
  if (event.target.closest('#soundToggle')) return;
  const control = event.target.closest('button, a, [role="button"]');
  if (control && !control.disabled) playUiSound('click');
}, { capture: true });
$('#soundToggle').addEventListener('click', () => {
  soundEnabled = !soundEnabled;
  localStorage.setItem(SOUND_STORAGE_KEY, soundEnabled ? 'on' : 'off');
  updateSoundToggle();
  notifyToast(soundEnabled ? 'Interface sounds enabled.' : 'Interface sounds muted.');
});
$('#mobileMenu').addEventListener('click', () => setSidebar(!sidebar.classList.contains('open')));
$('#sidebarClose')?.addEventListener('click', () => setSidebar(false));
$('#sidebarBackdrop')?.addEventListener('click', () => setSidebar(false));
const onDrawerQuery = () => { if (!drawerQuery.matches) setSidebar(false, null); };
if (drawerQuery.addEventListener) drawerQuery.addEventListener('change', onDrawerQuery); else drawerQuery.addListener(onDrawerQuery);
$('#modalClose').addEventListener('click', closeModal);
modalBackdrop.addEventListener('click', (event) => { if (event.target === modalBackdrop) closeModal(); });
$('#profileButton').addEventListener('click', profileModal);
window.addEventListener('hashchange', () => setPage(location.hash.slice(1), { updateHash: false }));
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !modalBackdrop.hidden) closeModal();
  else if (event.key === 'Escape' && sidebar.classList.contains('open')) setSidebar(false);
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    setPage('assistant');
    window.setTimeout(() => $('#chatInput')?.focus(), 25);
  }
});

async function boot() {
  loadChat();
  if (ui.page === 'assistant' && !ui.chat.length) ui.chat = [];
  try {
    const [health, workspace] = await Promise.all([api.health(), api.state()]);
    ui.health = health;
    checkVersion(health);
    ui.state = workspace;
    setHealthLabels();
    setPage(ui.page, { updateHash: false });
    void checkInstallRequest();
  } catch (error) {
    MAIN.innerHTML = `<section class="panel" style="padding:28px;max-width:700px;margin:10vh auto"><span class="eyebrow">APEX / STARTUP ERROR</span><h1 class="page-title">Cannot reach the backend.</h1><p class="page-subtitle">${escapeHtml(error.message)} Make sure you started APEX Studio with Node.js and opened the local URL printed in the terminal.</p><button class="button primary" id="retryStartup">Try again ${svgIcon('upright', 13)}</button></section>`;
    $('#retryStartup')?.addEventListener('click', boot);
  }
}

// ---- Install request received from another signed-in device ----
// Another device sends a request (Settings → Install web app). When APEX Studio is open on this device,
// show an Install prompt. The install itself must be confirmed here: a website cannot install an app by itself.
let installRequestBusy = false;
async function finishInstallRequest() {
  document.querySelector('.install-request-banner')?.remove();
  try { await api.ackInstall(); } catch { /* it will be offered again next time */ }
}
async function checkInstallRequest() {
  if (installRequestBusy || document.visibilityState !== 'visible' || document.querySelector('.install-request-banner')) return;
  installRequestBusy = true;
  try {
    const { request } = await api.pendingInstall();
    if (!request) return;
    if (isInstalledApp()) { await finishInstallRequest(); return; }
    showInstallRequestBanner(request);
  } catch { /* offline or signed out: try again on the next check */ }
  finally { installRequestBusy = false; }
}
function showInstallRequestBanner(request) {
  const os = detectDevice();
  const banner = document.createElement('div');
  banner.className = 'install-request-banner';
  banner.setAttribute('role', 'dialog');
  banner.setAttribute('aria-label', 'Install APEX Studio');
  banner.innerHTML = `<div class="install-request-text"><strong>Install APEX Studio on this device?</strong><span>${escapeHtml(request.requestedBy || 'Another device')} asked to install APEX here.</span></div><div class="install-request-actions"><button class="button primary" type="button" data-r="install">${svgIcon('download', 14)} Install</button><button class="button" type="button" data-r="later">Not now</button></div>`;
  banner.addEventListener('click', async (event) => {
    const choice = event.target.closest('[data-r]')?.dataset.r;
    if (!choice) return;
    if (choice === 'later') { await finishInstallRequest(); return; }
    const promptEvent = window.__apexInstallPrompt;
    if (promptEvent) {
      try {
        promptEvent.prompt();
        const result = await promptEvent.userChoice;
        window.__apexInstallPrompt = null;
        if (result.outcome === 'accepted') notifyToast('Installing APEX Studio…');
      } catch { /* the browser refused the prompt */ }
      await finishInstallRequest();
      return;
    }
    // This browser cannot one-click install (Safari, Firefox, iPhone): show the exact steps instead.
    await finishInstallRequest();
    const hint = browserInstallHint();
    showModal('Install APEX Studio', `<p class="install-note">${escapeHtml(hint || 'Follow these steps on this device.')}</p><ol class="install-steps">${INSTALL_STEPS[os].map((step) => `<li>${escapeHtml(step)}</li>`).join('')}</ol>`, 'INSTALL');
  });
  document.body.appendChild(banner);
  banner.querySelector('[data-r="install"]').focus({ preventScroll: true });
}
window.addEventListener('apex-installed', () => { void finishInstallRequest(); });

const extras = initExtras({ ui, MAIN, api, escapeHtml, svgIcon, notifyToast, askConfirm, formatDate, formatRelative, pageHead, setPage, state, refreshWorkspace, showModal, brandText, sendChat });

boot();
// Version banner: warns when the page files and the server files come from different releases.
function checkVersion(health) {
  const mismatch = Boolean(health?.version) && health.version !== PAGE_VERSION;
  let banner = document.getElementById('versionBanner');
  if (mismatch && !banner) {
    banner = document.createElement('div'); banner.id = 'versionBanner'; banner.className = 'offline-banner'; banner.setAttribute('role', 'status');
    banner.textContent = `This page is version ${PAGE_VERSION} but the server is ${health.version}. Copy the whole new folder, restart node server.js, then press Ctrl+F5.`;
    document.body.prepend(banner);
  } else if (!mismatch && banner) banner.remove();
}
// Offline banner: shown after two failed background checks, hidden again on the next success.
let failedPolls = 0;
function setOfflineBanner(show) {
  let banner = document.getElementById('offlineBanner');
  if (show && !banner) {
    banner = document.createElement('div'); banner.id = 'offlineBanner'; banner.className = 'offline-banner'; banner.setAttribute('role', 'status');
    banner.textContent = 'Cannot reach the APEX backend. If it was asleep, give it a minute. Your data is safe; this banner clears itself when the connection returns.';
    document.body.prepend(banner);
  } else if (!show && banner) banner.remove();
}
window.addEventListener('online', () => { failedPolls = 0; setOfflineBanner(false); });
window.addEventListener('offline', () => setOfflineBanner(true));
setInterval(async () => {
  if (document.visibilityState !== 'visible') return;
  try {
    await refreshWorkspace({ quiet: true, preserveFocus: true });
    failedPolls = 0; setOfflineBanner(false);
  } catch { failedPolls += 1; if (failedPolls >= 2) setOfflineBanner(true); /* a brief hiccup should not stop the interface */ }
  void checkInstallRequest();
}, 15000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { void checkInstallRequest(); void refreshWorkspace({ quiet: true, preserveFocus: true }).catch(() => {}); } });


/* ===== v11: motion preference + custom dropdowns ===== */
function motionReduced() { try { return localStorage.getItem('apex-motion') === 'reduce'; } catch { return false; } }
function setMotion(on) {
  if (on) document.documentElement.dataset.motion = 'reduce'; else delete document.documentElement.dataset.motion;
  try { localStorage.setItem('apex-motion', on ? 'reduce' : 'full'); } catch { /* ignore */ }
}
if (motionReduced()) document.documentElement.dataset.motion = 'reduce';

let selectUid = 0;
const openSelects = new Set();
function closeAllSelects(except) { openSelects.forEach((api) => { if (api !== except) api.close(); }); }
function enhanceSelects(root = document) {
  root.querySelectorAll('select:not([data-enhanced])').forEach((sel) => {
    if (sel.multiple || sel.size > 1) return; // leave native multi-selects alone
    sel.dataset.enhanced = '1';
    const uid = ++selectUid;
    const wrap = document.createElement('div'); wrap.className = 'ap-select';
    sel.parentNode.insertBefore(wrap, sel); wrap.append(sel);
    sel.tabIndex = -1; sel.setAttribute('aria-hidden', 'true');
    const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'ap-select-btn'; btn.id = `apSelBtn${uid}`;
    const list = document.createElement('ul'); list.className = 'ap-select-list'; list.id = `apSelList${uid}`; list.setAttribute('role', 'listbox'); list.tabIndex = -1;
    btn.setAttribute('aria-haspopup', 'listbox'); btn.setAttribute('aria-expanded', 'false'); btn.setAttribute('aria-controls', list.id);
    btn.innerHTML = `<span class="ap-select-label" id="apSelVal${uid}"></span><svg class="ap-select-caret" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5"/></svg>`;
    wrap.append(btn, list);
    const label = btn.querySelector('.ap-select-label');
    // Accessible name: the select's aria-label, else its <label>, then the current value.
    const ariaLabel = sel.getAttribute('aria-label');
    const forLabel = sel.id ? document.querySelector(`label[for="${CSS.escape(sel.id)}"]`) : sel.closest('label');
    if (ariaLabel) { btn.setAttribute('aria-label', ariaLabel); list.setAttribute('aria-label', ariaLabel); }
    else if (forLabel) { if (!forLabel.id) forLabel.id = `apSelLbl${uid}`; btn.setAttribute('aria-labelledby', `${forLabel.id} ${label.id}`); list.setAttribute('aria-labelledby', forLabel.id); }
    let active = -1; let typed = ''; let typedTimer = 0;
    const items = () => [...list.children];
    const optionAt = (i) => sel.options[i];
    const enabled = (i) => optionAt(i) && !optionAt(i).disabled;
    const syncDisabled = () => { btn.disabled = sel.disabled; if (sel.disabled) close(); };
    const refreshLabel = () => { label.textContent = sel.options[sel.selectedIndex]?.textContent || ''; };
    const build = () => {
      list.innerHTML = '';
      [...sel.options].forEach((o, i) => {
        const li = document.createElement('li'); li.className = 'ap-select-opt'; li.setAttribute('role', 'option'); li.id = `apSelOpt${uid}-${i}`;
        li.dataset.i = i; li.textContent = o.textContent; li.setAttribute('aria-selected', String(o.selected));
        if (o.disabled) li.setAttribute('aria-disabled', 'true');
        list.append(li);
      });
      refreshLabel();
    };
    const setActive = (i, dir = 1) => {
      const count = items().length; if (!count) return;
      let next = Math.max(0, Math.min(count - 1, i));
      while (!enabled(next) && next + dir >= 0 && next + dir < count) next += dir;
      if (!enabled(next)) return;
      active = next;
      items().forEach((li, n) => li.classList.toggle('active', n === active));
      btn.setAttribute('aria-activedescendant', items()[active].id);
      items()[active].scrollIntoView({ block: 'nearest' });
    };
    function place() {
      // The open list lives on <body> (position: fixed) so no dialog or card can clip it.
      const r = btn.getBoundingClientRect();
      const viewport = window.visualViewport?.height || innerHeight;
      const below = viewport - r.bottom - 14; const above = r.top - 14;
      const natural = list.scrollHeight + 2;
      const up = below < Math.min(natural, 220) && above > below;
      wrap.classList.toggle('up', up);
      list.style.left = `${Math.max(0, r.left)}px`; list.style.width = `${r.width}px`;
      list.style.maxHeight = `${Math.max(110, Math.min(300, up ? above : below))}px`;
      if (up) { list.style.top = 'auto'; list.style.bottom = `${innerHeight - r.top + 6}px`; }
      else { list.style.bottom = 'auto'; list.style.top = `${r.bottom + 6}px`; }
    }
    function close() {
      wrap.classList.remove('open', 'up'); btn.setAttribute('aria-expanded', 'false'); btn.removeAttribute('aria-activedescendant');
      list.classList.remove('is-portal'); list.removeAttribute('style');
      if (wrap.isConnected) wrap.append(list); else list.remove();
      openSelects.delete(api);
    }
    function open() {
      if (btn.disabled) return;
      closeAllSelects(api);
      build(); wrap.classList.add('open'); btn.setAttribute('aria-expanded', 'true'); openSelects.add(api);
      document.body.append(list); list.classList.add('is-portal');
      place(); // opens upward and caps the height so the list always fits the screen
      setActive(sel.selectedIndex);
    }
    function choose(i) {
      if (!enabled(i)) return;
      if (sel.selectedIndex !== i) { sel.selectedIndex = i; sel.dispatchEvent(new Event('change', { bubbles: true })); }
      build(); close(); btn.focus({ preventScroll: true });
    }
    const api = { close, place, orphaned: () => !wrap.isConnected };
    btn.addEventListener('click', () => (wrap.classList.contains('open') ? close() : open()));
    list.addEventListener('mousedown', (e) => e.preventDefault());
    list.addEventListener('click', (e) => { const li = e.target.closest('.ap-select-opt'); if (li) choose(Number(li.dataset.i)); });
    btn.addEventListener('keydown', (e) => {
      const isOpen = wrap.classList.contains('open');
      const key = e.key;
      if (key === 'ArrowDown' || key === 'ArrowUp') { e.preventDefault(); if (!isOpen) open(); else setActive(active + (key === 'ArrowDown' ? 1 : -1), key === 'ArrowDown' ? 1 : -1); }
      else if (key === 'Home' || key === 'End') { if (!isOpen) return; e.preventDefault(); setActive(key === 'Home' ? 0 : items().length - 1, key === 'Home' ? 1 : -1); }
      else if (key === 'PageDown' || key === 'PageUp') { if (!isOpen) return; e.preventDefault(); setActive(active + (key === 'PageDown' ? 5 : -5), key === 'PageDown' ? 1 : -1); }
      else if (key === 'Enter' || key === ' ') { if (typed && key === ' ') return; e.preventDefault(); if (!isOpen) open(); else choose(active); }
      else if (key === 'Escape' && isOpen) { e.preventDefault(); e.stopPropagation(); close(); }
      else if (key === 'Tab') close();
      else if (key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        // Type-ahead: jump to the next option starting with the typed letters.
        typed += key.toLowerCase(); clearTimeout(typedTimer); typedTimer = setTimeout(() => { typed = ''; }, 600);
        if (!isOpen) open();
        const total = sel.options.length; const start = typed.length === 1 ? active + 1 : active;
        for (let n = 0; n < total; n++) { const i = (start + n + total) % total; if (enabled(i) && sel.options[i].textContent.trim().toLowerCase().startsWith(typed)) { setActive(i); break; } }
      }
    });
    btn.addEventListener('blur', () => setTimeout(() => { if (!wrap.contains(document.activeElement)) close(); }, 120));
    // A <label for=...> click (or script focus) on the hidden native select lands on the visible control.
    sel.addEventListener('focus', () => btn.focus({ preventScroll: true }));
    sel.addEventListener('change', () => { refreshLabel(); if (wrap.classList.contains('open')) build(); });
    new MutationObserver(syncDisabled).observe(sel, { attributes: true, attributeFilter: ['disabled'] });
    build(); syncDisabled();
  });
}
document.addEventListener('click', (e) => { if (!e.target.closest('.ap-select, .ap-select-list')) closeAllSelects(); });
window.addEventListener('resize', () => closeAllSelects());
window.addEventListener('scroll', (e) => { if (e.target.closest?.('.ap-select-list')) return; openSelects.forEach((a) => a.place()); }, true);
// The page re-renders periodically; never leave an orphaned open list behind.
new MutationObserver(() => { openSelects.forEach((a) => { if (a.orphaned()) a.close(); }); enhanceSelects(); }).observe(document.body, { childList: true, subtree: true });
enhanceSelects();


/* ===== v12: in-app dialogs (replace native confirm/alert) ===== */
function appDialog({ title = 'Please confirm', message = '', okText = 'OK', cancelText = 'Cancel', danger = false, alertOnly = false } = {}) {
  return new Promise((resolve) => {
    const prev = document.activeElement;
    const overlay = document.createElement('div');
    overlay.className = 'ap-dialog-overlay';
    overlay.innerHTML = `<div class="ap-dialog" role="alertdialog" aria-modal="true" aria-labelledby="apDlgTitle" aria-describedby="apDlgMsg"><div class="ap-dialog-icon ${danger ? 'danger' : ''}" aria-hidden="true">${danger ? '!' : 'i'}</div><div class="ap-dialog-copy"><h2 id="apDlgTitle"></h2><p id="apDlgMsg"></p></div><div class="ap-dialog-actions">${alertOnly ? '' : '<button type="button" class="button" data-r="0"></button>'}<button type="button" class="button primary ${danger ? 'danger' : ''}" data-r="1"></button></div></div>`;
    overlay.querySelector('#apDlgTitle').textContent = title;
    overlay.querySelector('#apDlgMsg').textContent = message;
    const [cancelBtn, okBtn] = alertOnly ? [null, overlay.querySelector('[data-r="1"]')] : [overlay.querySelector('[data-r="0"]'), overlay.querySelector('[data-r="1"]')];
    if (cancelBtn) cancelBtn.textContent = cancelText;
    okBtn.textContent = okText;
    const done = (value) => { document.removeEventListener('keydown', onKey, true); overlay.classList.add('closing'); setTimeout(() => overlay.remove(), 140); try { prev?.focus?.(); } catch { /* ignore */ } resolve(value); };
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(alertOnly); }
      else if (e.key === 'Tab') { const f = [...overlay.querySelectorAll('button')]; const i = f.indexOf(document.activeElement); e.preventDefault(); f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus(); }
    };
    overlay.addEventListener('click', (e) => { if (e.target === overlay) done(alertOnly); const b = e.target.closest('[data-r]'); if (b) done(b.dataset.r === '1'); });
    document.addEventListener('keydown', onKey, true);
    document.body.append(overlay);
    (danger && cancelBtn ? cancelBtn : okBtn).focus();
  });
}
function askConfirm(message) {
  const text = String(message);
  const danger = /delete|clear|discard|cannot be undone/i.test(text);
  const title = /unsaved|discard/i.test(text) ? 'Unsaved changes' : /delete/i.test(text) ? 'Delete item?' : /conversation/i.test(text) ? 'Start over?' : 'Please confirm';
  const okText = /delete/i.test(text) ? 'Delete' : /discard|leave/i.test(text) ? 'Discard' : /conversation/i.test(text) ? 'Start new' : 'OK';
  return appDialog({ title, message: text, okText, cancelText: 'Cancel', danger });
}
window.alert = (message) => { appDialog({ title: 'APEX Studio', message: String(message), okText: 'Got it', alertOnly: true }); };
window.confirm = (message) => { console.warn('Use askConfirm() for in-app dialogs.'); return false; };


function placeFilterIndicator() {
  const group = $('.filter-group'); const active = group && $('.filter-button.active', group);
  if (!group || !active) { ui.filterPrev = null; return; }
  const ind = document.createElement('span'); ind.className = 'filter-indicator'; ind.setAttribute('aria-hidden', 'true');
  group.prepend(ind);
  const set = (x, w) => { ind.style.transform = `translateX(${x}px)`; ind.style.width = `${w}px`; };
  const prev = ui.filterPrev; ui.filterPrev = null;
  if (prev) { set(prev.x, prev.w); void ind.offsetWidth; requestAnimationFrame(() => { ind.classList.add('animate'); set(active.offsetLeft, active.offsetWidth); }); }
  else set(active.offsetLeft, active.offsetWidth);
}
