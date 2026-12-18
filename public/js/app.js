import { api } from './api.js?v=2307';
import { initExtras } from './extras.js?v=2311';
import { initVoicelink } from './voicelink.js?v=2311';
import { initGmail } from './gmail.js?v=194';
import { initTelegram } from './telegram.js?v=2311';
import { initPlace } from './place.js?v=2311';
import { initDoctor } from './doctor.js?v=1120';
import { initLive } from './live.js?v=2311';
import { pickBrowserVoice, tuneUtterance, warmVoices, allowBrowserVoice, listVoices, describeVoice, getSavedVoiceName, saveVoiceName, voiceKey, voiceGenderOf } from './voicepick.js?v=2311';
// Older iPhones and iPads (before iOS 15.4) have neither structuredClone nor crypto.randomUUID; these two work everywhere.
const cloneData = (value) => (typeof structuredClone === 'function' ? structuredClone(value) : JSON.parse(JSON.stringify(value)));
const newId = () => (window.crypto && typeof window.crypto.randomUUID === 'function' ? window.crypto.randomUUID() : `id_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`);
const PAGE_VERSION = '2.3.11'; // must match package.json; used to spot old/new files mixed together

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
  chatPending: new Set(),   // chat messages not yet confirmed by the server
  pendingMutations: 0,      // changes on their way to the server
  mutationSeq: 0,
  renderPending: false,
};

const pages = {
  overview: { title: 'Overview', eyebrow: 'YOUR WORKSPACE', subtitle: 'One place to think, plan, and get things done.' },
  assistant: { title: 'Assistant', eyebrow: 'APEX / CONVERSATION', subtitle: 'Give APEX a task, ask a question, or manage your workspace in plain language.' },
  tasks: { title: 'Tasks', eyebrow: 'PLAN / EXECUTE', subtitle: 'Break the build into manageable steps. Mark progress as you go.' },
  reminders: { title: 'Reminders', eyebrow: 'KEEP YOUR WORD', subtitle: 'Schedule a nudge for something you need to come back to.' },
  notes: { title: 'Memory & notes', eyebrow: 'CAPTURE / RECALL', subtitle: 'Keep project notes together. Saved memory is optional and always visible here.' },
  devices: { title: 'Devices', eyebrow: 'ACCOUNT / ACTIVE SESSIONS', subtitle: 'See every device signed in to APEX Studio and manage access.' },
  search: { title: 'Search', eyebrow: 'FIND ANYTHING', subtitle: 'Search tasks, notes, reminders and memories in one place.' },
  hardware: { title: 'Hardware', eyebrow: 'BUILD / CHECKLIST', subtitle: 'Track every hardware test for the APEX device, with notes, until the build is ready.' },
  demo: { title: 'Demo', eyebrow: 'EXHIBITION / READY', subtitle: 'Your demo script and a fallback recording in case something fails.' },
  voicelink: { title: 'Voice device', eyebrow: 'DEVICE / APEX VOICE', subtitle: 'Connect the APEX voice hardware: it listens, talks, plays music and searches the web using this server.' },
  connections: { title: 'Connections', eyebrow: 'SYSTEM / INTEGRATIONS', subtitle: 'See what is connected now (AI, music, Gmail) and what comes next for APEX.' },
  settings: { title: 'Settings', eyebrow: 'PREFERENCES / SECURITY', subtitle: 'Control the model, memory, and your local workspace.' },
};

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
  safe = safe.replace(/\[([^\]\n]{1,120})\]\((https?:\/\/[^\s)]{1,300})\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  return safe;
}
// Chat text -> paragraphs and tidy lists ("- item", "* item", "1. item"); blank lines only separate blocks, they never make big gaps.
function renderChatBody(text = '') {
  const out = [];
  let list = null;
  const close = () => { if (list) { out.push(`<${list.tag}>${list.items.join('')}</${list.tag}>`); list = null; } };
  for (const raw of String(text).split('\n')) {
    const line = raw.replace(/\s+$/, '');
    if (!line.trim()) { close(); continue; }
    const bullet = /^\s*(?:[*\-•])\s+(.+)$/.exec(line);
    const numbered = /^\s*\d{1,2}[.)]\s+(.+)$/.exec(line);
    const heading = /^\s{0,3}#{1,4}\s+(.+)$/.exec(line);
    if (bullet || numbered) {
      const tag = bullet ? 'ul' : 'ol';
      if (!list || list.tag !== tag) { close(); list = { tag, items: [] }; }
      list.items.push(`<li>${renderRichText((bullet || numbered)[1])}</li>`);
      continue;
    }
    close();
    out.push(heading ? `<p><strong>${renderRichText(heading[1])}</strong></p>` : `<p>${renderRichText(line.trim())}</p>`);
  }
  close();
  return out.join('') || '<p>&nbsp;</p>';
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
// Live numbers on the right of each sidebar item. Every number is counted from the real workspace data and redrawn whenever it changes.
function navCounts() {
  const s = state(); const live = s.live || ui.live || {};
  const tasks = openTasks().length, reminders = activeReminders().length;
  const notes = (s.notes || []).length, memories = (s.memories || []).length;
  const connected = [ui.health ? ui.health.aiConfigured : live.ai, live.gmail, live.telegram, live.music, Number(live.voiceOnline) > 0].filter(Boolean).length;
  return {
    overview: tasks + reminders,
    assistant: ui.chat.filter((message) => message.id !== 'greeting').length,
    tasks, reminders,
    notes: notes + memories,
    search: (s.tasks || []).length + (s.reminders || []).length + notes + memories,
    devices: (s.devices || []).length,
    voicelink: Number(live.voiceOnline) || 0,
    hardware: (s.hardware || []).filter((item) => !item.done).length,
    demo: ((s.demo && s.demo.script) || []).length,
    connections: connected,
  };
}
function updateSidebarCounts() {
  if (!ui.state) return; // nothing real to show yet
  const counts = navCounts();
  $$('.nav-count[data-count]').forEach((badge) => {
    const value = Number(counts[badge.dataset.count]) || 0;
    const text = value > 99 ? '99+' : String(value);
    if (badge.textContent !== text) badge.textContent = text;
    badge.classList.toggle('is-zero', value === 0);
    const label = badge.title ? badge.title.replace(/ — .*$/, '') : '';
    badge.setAttribute('aria-label', `${label}: ${value}`);
  });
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
  const names = { task: 'tasks', reminder: 'reminders', note: 'notes', memory: 'shield', chat: 'assistant', settings: 'settings', system: 'connections', search: 'search' };
  return svgIcon(names[type] || 'connections', 16);
}
function renderActivity(items, limit = 5) {
  const list = items.slice(0, limit);
  if (!list.length) return '<div class="empty-inline">Your recent actions will appear here.</div>';
  return `<div class="activity-list">${list.map((item) => `<div class="activity-item"><div class="activity-dot">${activityIcon(item.type)}</div><div><div class="activity-message">${escapeHtml(item.message)}</div><div class="activity-time">${escapeHtml(formatRelative(item.at).toUpperCase())}</div></div></div>`).join('')}</div>`;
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
  <section class="place-row">${place.weatherCardHtml()}</section>
  <section class="dashboard-grid">
    <article class="panel"><div class="panel-head"><div><h2 class="panel-title">Next up</h2><span class="panel-meta">TASK QUEUE / ${String(tasks.length).padStart(2, '0')} OPEN</span></div><button class="link-button" data-page="tasks">View all ${svgIcon('arrow', 15)}</button></div><div class="panel-body">${nextActions.length ? `<div class="task-preview-list">${nextActions.map(renderTaskPreview).join('')}</div>` : emptyState(svgIcon('tasks', 22), 'Nothing pending', 'Add your next step to keep the APEX build moving.', '<button class="button small" data-action="quick-add-task">Create a task +</button>')}</div></article>
    <article class="panel"><div class="panel-head"><div><h2 class="panel-title">Quick actions</h2><span class="panel-meta">SHORTCUTS / 04</span></div><span class="panel-meta kbd-hint">⌘ A</span></div><div class="panel-body"><div class="quick-actions-grid"><button class="quick-action" data-page="assistant"><span class="qa-top"><span class="qa-chip"><span class="qa-icon">${svgIcon('assistant', 20)}</span></span><span class="qa-arrow" aria-hidden="true">${svgIcon('upright', 13)}</span></span><span class="qa-text"><strong>Ask APEX</strong><small>Think through an idea</small></span></button><button class="quick-action" data-action="quick-add-task"><span class="qa-top"><span class="qa-chip"><span class="qa-icon">${svgIcon('plus', 20)}</span></span><span class="qa-arrow" aria-hidden="true">${svgIcon('upright', 13)}</span></span><span class="qa-text"><strong>Add a task</strong><small>Make the next step clear</small></span></button><button class="quick-action" data-action="quick-add-reminder"><span class="qa-top"><span class="qa-chip"><span class="qa-icon">${svgIcon('reminders', 20)}</span></span><span class="qa-arrow" aria-hidden="true">${svgIcon('upright', 13)}</span></span><span class="qa-text"><strong>Set a reminder</strong><small>Remember it later</small></span></button><button class="quick-action" data-action="quick-add-note"><span class="qa-top"><span class="qa-chip"><span class="qa-icon">${svgIcon('notes', 20)}</span></span><span class="qa-arrow" aria-hidden="true">${svgIcon('upright', 13)}</span></span><span class="qa-text"><strong>Capture a note</strong><small>Keep a useful detail</small></span></button></div></div></article>
  </section>
  <section class="panel" style="margin-top:17px"><div class="panel-head"><div><h2 class="panel-title">Recent activity</h2><span class="panel-meta">LOCAL WORKSPACE / LAST ACTIONS</span></div><button class="link-button" data-page="connections">System status ${svgIcon('arrow', 15)}</button></div><div class="panel-body">${renderActivity(state().activity || [], 4)}</div></section>`;
}

// Old saved replies may contain a runaway repeated character; cut it so the bubble stays readable.
function tidyRuns(text) {
  return String(text ?? '').replace(/(\p{M}[\u200c\u200d]?){4,}/gu, (run) => run.slice(0, 3)).replace(/([^\s\-=_*#.~])\1{5,}/gu, '$1$1$1');
}
function renderChatMessage(message) {
  const isUser = message.role === 'user';
  const time = message.at ? formatDate(message.at, { hour: '2-digit', minute: '2-digit' }) : '';
  const text = tidyRuns(message.content || '');
  const paragraphs = renderChatBody(text);
  const chips = !isUser && Array.isArray(message.toolsUsed) && message.toolsUsed.length ? `<div class="message-tools">${message.toolsUsed.map((tool) => `<span class="message-tool-chip">TOOL / ${escapeHtml(tool.replaceAll('_', ' ').toUpperCase())}</span>`).join('')}</div>` : '';
  return `<article class="message ${isUser ? 'user' : 'assistant'}"><div class="message-avatar">${isUser ? 'Y' : '<img src="/assets/apex-logo-white.png" alt="APEX" />'}</div><div class="message-body"><div class="message-author">${isUser ? 'YOU' : 'APEX'} ${time ? `<time>${escapeHtml(time)}</time>` : ''}</div><div class="message-content">${paragraphs}</div>${chips}</div></article>`;
}
function chatSuggestions() {
  return `<div class="suggestion-row"><button class="suggestion-chip" data-prompt="Help me plan the next three steps for APEX.">Plan the APEX build</button><button class="suggestion-chip" data-prompt="Add a task to test the ESP32-S3 microphone wiring">Create a task</button><button class="suggestion-chip" data-prompt="Calculate (12 + 8) / 4">Try a calculation</button><button class="suggestion-chip" data-prompt="What is the latest news today?">Today’s news</button><button class="suggestion-chip" data-prompt="What is the weather like today?">Weather</button><button class="suggestion-chip" data-prompt="What can you do?">What can you do?</button></div>`;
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
  ${chatSuggestions()}<div class="chat-composer-wrap"><form id="chatForm"><div class="chat-composer"><textarea id="chatInput" rows="1" aria-label="Message APEX" placeholder="${micPlaceholder()}" ${ui.chatSending ? 'disabled' : ''}></textarea>${speakerButtonHtml()}${micButtonHtml()}${liveButtonHtml()}<button class="send-button" id="sendButton" type="submit" aria-label="Send message" ${ui.chatSending ? 'disabled' : ''}>${svgIcon('arrowup', 18)}</button></div><div class="composer-foot"><span><strong>${ui.health?.aiConfigured ? 'LIVE AI' : 'DEMO MODE'}</strong> · YOUR DATA STAYS LOCAL${voiceRepliesOn() ? ' · VOICE ON' : ''}</span>${typedVoiceHtml()}</div></form></div></section>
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
  return `${pageHead('reminders', `<button class="button" data-action="enable-notifications">Enable browser alerts ${svgIcon('upright', 13)}</button>`)}<div class="reminders-grid"><section><div class="section-toolbar"><div><span class="eyebrow">SCHEDULE</span><div class="panel-title">Upcoming reminders <span class="panel-meta">/ ${String(reminders.length).padStart(2, '0')}</span></div></div><span class="panel-meta">SORTED BY TIME</span></div><div class="reminder-list">${reminders.length ? reminders.map(renderReminderCard).join('') : `<div class="reminder-empty">${emptyState(svgIcon('reminders', 22), 'No reminders yet', 'Schedule something you want to remember. You can also ask APEX: “Remind me to test audio in 10 minutes.”')}</div>`}</div>${completed.length ? `<section class="panel" style="margin-top:16px"><div class="panel-head"><h2 class="panel-title">Completed</h2><span class="panel-meta">${completed.length} DONE</span></div><div class="panel-body">${completed.slice(0, 4).map((item) => `<div class="task-preview reminder-done-row"><span class="status-pill">DONE</span><div><div class="task-preview-title is-done">${escapeHtml(item.title)}</div><div class="task-preview-description">${escapeHtml(formatDate(item.dueAt))}</div></div><button class="row-icon-button" data-action="delete-reminder" data-id="${item.id}" aria-label="Delete reminder">${svgIcon('x', 14)}</button></div>`).join('')}</div></section>` : ''}</section><aside>${body}</aside></div>`;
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
  <section class="memory-panel"><div class="memory-banner"><span class="memory-banner-icon">${svgIcon('notes', 18)}</span><div><h3>APEX memory</h3><p>Longer-term memory is off by default. Turn it on to save facts only when you explicitly ask. You can read and delete every saved memory here.</p></div><div class="memory-controls"><label class="small-print" for="memoryToggle" style="color:#ccc;align-self:center">${state().settings.memoryEnabled ? 'ON' : 'OFF'}</label><input class="memory-toggle" id="memoryToggle" type="checkbox" data-action="toggle-memory" ${state().settings.memoryEnabled ? 'checked' : ''} aria-label="Enable APEX memory" /></div></div><section class="panel"><div class="panel-head"><div><h2 class="panel-title">Saved memories</h2><span class="panel-meta">${String(state().memories.length).padStart(2, '0')} FACTS</span></div><div class="button-row"><button class="button small" data-action="add-memory" ${state().settings.memoryEnabled ? '' : 'disabled'}>${svgIcon('plus', 14)} Add memory</button>${state().memories.length ? '<button class="button small" data-action="forget-all">Forget all</button>' : ''}</div></div><div class="panel-body">${renderMemoryItems()}</div></section></section>`;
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
  const voiceOn = Number(state().live?.voiceOnline) > 0;
  const settings = state().settings;
  const model = settings.model || ui.health?.model || 'openai/gpt-oss-120b';
  const aiCard = `<article class="connection-card"><div class="connection-top"><div class="connection-icon">${svgIcon('groq', 21)}</div><span class="connection-state ${aiReady ? 'connected' : ''}">${aiReady ? 'KEY CONFIGURED' : 'NEEDS SETUP'}</span></div><h3>Groq Chat Completions API</h3><p>${aiReady ? 'A Groq API key is available to the backend. Run a connection test to verify credentials and model access.' : 'Connect live AI by adding a Groq API key to the private backend .env file. The browser never receives the secret.'}</p><div class="connection-card-footer"><span class="connection-meta">MODEL / ${escapeHtml(model)}</span><button class="button small ${aiReady ? 'primary' : ''}" data-action="${aiReady ? 'test-ai' : 'show-api-setup'}">${aiReady ? 'Test connection' : 'Setup instructions'} ${svgIcon('external', 13)}</button></div></article>`;
  return `${pageHead('connections', `<button class="button" data-page="settings">${svgIcon('settings', 15)} Open settings</button>`)}<div class="connections-grid">${aiCard}
  <article class="connection-card"><div class="connection-top"><div class="connection-icon">${svgIcon('device', 21)}</div><span class="connection-state ${voiceOn ? 'connected' : ''}">${voiceOn ? 'CONNECTED' : 'NOT CONNECTED'}</span></div><h3>APEX ESP32-S3</h3><p>${voiceOn ? 'The APEX voice device is online and linked to this workspace.' : 'The hardware is not online. The first step is confirming PSRAM, OLED, microphones, and the amplifier independently.'}</p><div class="connection-card-footer"><span class="connection-meta">DEVICE / ESP32-S3</span><button class="button small" data-action="device-roadmap">Open device checklist ${svgIcon('external', 13)}</button></div></article>
  ${extras.musicCardHtml ?? extras.spotifyCardHtml ?? ''}
  ${gmail.cardHtml}
  ${telegram.cardHtml}
  <article class="connection-card"><div class="connection-top"><div class="connection-icon">${svgIcon('database', 21)}</div><span class="connection-state connected">LOCAL ONLY</span></div><h3>Workspace data</h3><p>Tasks, reminders, notes, settings, and opt-in memory are saved to the local JSON store on this computer. No cloud sync is used.</p><div class="connection-card-footer"><span class="connection-meta">STORE / data/state.json</span><button class="button small" data-action="export-data">Export workspace ${svgIcon('external', 13)}</button></div></article></div>
  ${doctor.panelHtml}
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

// ---- Settings > Assistant voice: male / female switch, the device voice for each language, and a Test button ----
function voiceCardHtml() {
  const synth = window.speechSynthesis;
  const supported = Boolean(synth && typeof SpeechSynthesisUtterance !== 'undefined');
  const gender = state().settings?.voiceGender === 'female' ? 'female' : 'male';
  const wantMale = gender === 'male';
  const cloud = Boolean(ui.health?.tts?.ready);
  const rows = ['en', 'hi'].map((base) => {
    const label = base === 'hi' ? 'Hindi voice' : 'English voice';
    if (!supported) return '';
    const voices = listVoices(synth, base, wantMale);
    if (!voices.length) return `<div class="field"><label>${label}</label><p class="voice-hint">No ${base === 'hi' ? 'Hindi' : 'English'} voice was found on this device yet. Install one in the phone or browser speech settings (for example Google हिन्दी / Microsoft Hemant), then reopen this page.</p></div>`;
    const saved = getSavedVoiceName(gender, base);
    const info = describeVoice(synth, base, wantMale);
    // In Chrome, "Google US English (en-US)" is the default English voice until the user picks another one.
    const defaultName = !saved && base === 'en' && info.voice && /^google us english$/i.test(info.voice.name) ? info.voice.name : '';
    const options = [`<option value="" ${saved || defaultName ? '' : 'selected'}>Automatic (best ${gender} match)</option>`]
      .concat(voices.map((voice, index) => {
        const same = voices.filter((other) => other.name === voice.name && other.lang === voice.lang);
        const tag = voiceGenderOf(voice) ? `, ${voiceGenderOf(voice)}` : '';
        const label = `${voice.name} (${String(voice.lang || '').replace('_', '-')}${tag})${same.length > 1 ? ` #${same.indexOf(voice) + 1}` : ''}`;
        const picked = saved && (saved === voiceKey(voice) || saved === voice.name);
        return `<option value="${escapeHtml(voiceKey(voice))}" ${picked || defaultName === voice.name ? 'selected' : ''}>${escapeHtml(label)}</option>`;
      })).join('');
    const lowered = `${wantMale ? 'lowers' : 'raises'} its pitch to sound ${gender}`;
    const status = info.chosen ? (info.knownGender ? `Using your pick: ${info.voice.name}, a ${gender} voice.` : `Using your pick: ${info.voice.name}. Its name does not say ${gender}, so APEX ${lowered}.`)
      : defaultName && info.knownGender ? `Default in Chrome: ${info.voice.name}. Pick another voice here any time.`
      : defaultName ? `Using ${info.voice.name}; APEX ${lowered}. Pick another voice here any time.`
      : info.knownGender ? `Using ${info.voice.name}, a ${gender} voice.`
        : `No ${gender} voice was found on this device, so APEX uses ${info.voice.name} with a ${wantMale ? 'lower' : 'higher'} pitch. Some phone voices ignore pitch: pick another voice from the list, or install a ${gender} voice in the device speech settings.`;
    return `<div class="field"><label for="voicePick-${base}">${label}</label><select id="voicePick-${base}" data-action="pick-voice" data-lang="${base}">${options}</select><p class="voice-hint">${escapeHtml(status)}</p></div>`;
  }).join('');
  return `<section class="settings-card" id="voiceCard"><span class="eyebrow">02B / VOICE</span><h3>Assistant voice</h3><p>Choose whether APEX speaks with a male or a female voice. You can also just say “change your voice to female” or “change your voice to male”.</p><div class="filter-group voice-gender-group" role="group" aria-label="Voice gender"><button type="button" class="filter-button ${wantMale ? 'active' : ''}" data-action="set-voice-gender" data-gender="male" aria-pressed="${wantMale}">Male</button><button type="button" class="filter-button ${wantMale ? '' : 'active'}" data-action="set-voice-gender" data-gender="female" aria-pressed="${!wantMale}">Female</button></div>${supported ? rows : '<p class="voice-hint">This browser cannot speak out loud.</p>'}${cloud ? '<p class="voice-hint">A cloud voice is set up on the server, so the male or female choice also applies to it.</p>' : ''}<button type="button" class="button" data-action="test-voice" ${supported || cloud ? '' : 'disabled'}>Test voice ${svgIcon('volume', 14)}</button></section>`;
}
function testVoice() {
  const gender = state().settings?.voiceGender === 'female' ? 'female' : 'male';
  const english = `Hello, I am APEX. This is my ${gender} voice.`;
  const hindi = gender === 'male' ? 'नमस्ते, मैं एपेक्स बोल रहा हूँ।' : 'नमस्ते, मैं एपेक्स बोल रही हूँ।';
  stopSpeaking();
  if (ui.health?.tts?.ready) { void speakReply(`${english} ${hindi}`); return; }
  const synth = window.speechSynthesis;
  if (!synth) { notifyToast('This browser cannot speak out loud.', 'error'); return; }
  const first = makeUtterance(english, gender);
  if (!first) { notifyToast('No voice is available on this device.', 'error'); return; }
  try {
    synth.cancel();
    synth.speak(first);
    if (listVoices(synth, 'hi', gender === 'male').length) { const second = makeUtterance(hindi, gender); if (second) synth.speak(second); }
  } catch { notifyToast('The voice could not start. Try again.', 'error'); }
}
async function setVoiceGender(gender) {
  const next = gender === 'female' ? 'female' : 'male';
  if (ui.state?.settings) ui.state.settings.voiceGender = next; // takes effect at once, even before the server answers
  renderCurrentPage();
  try { await api.settings({ voiceGender: next }); await refreshWorkspace({ quiet: true }); notifyToast(`Voice set to ${next}.`, 'success', 2500); testVoice(); }
  catch (error) { notifyToast(error.message || 'Could not save the voice.', 'error'); }
}

function renderSettings() {
  const settings = state().settings;
  const aiReady = Boolean(ui.health?.aiConfigured);
  const theme = currentTheme();
  return `${pageHead('settings', `<button class="button" data-action="export-data">Export my data ${svgIcon('upright', 13)}</button>`)}<div class="settings-grid">
  <section class="settings-card"><span class="eyebrow">01 / APPEARANCE</span><h3>Theme</h3><p>Choose the look for the entire workspace. The sidebar, page content, cards, menus, and dialogs all switch together.</p><div class="theme-options" role="group" aria-label="Color theme"><button class="theme-option ${theme === 'light' ? 'selected' : ''}" data-action="set-theme" data-theme-choice="light" aria-pressed="${theme === 'light'}"><span class="theme-preview theme-preview-light"><i></i><i></i><i></i></span><span class="theme-option-copy"><strong>White mode</strong><small>Bright, clean workspace</small></span><span class="theme-choice-check">${theme === 'light' ? svgIcon('check', 15) : ''}</span></button><button class="theme-option ${theme === 'dark' ? 'selected' : ''}" data-action="set-theme" data-theme-choice="dark" aria-pressed="${theme === 'dark'}"><span class="theme-preview theme-preview-dark"><i></i><i></i><i></i></span><span class="theme-option-copy"><strong>Dark mode</strong><small>Low-light workspace</small></span><span class="theme-choice-check">${theme === 'dark' ? svgIcon('check', 15) : ''}</span></button></div><div class="setting-row appearance-current"><div><div class="setting-row-label">Current theme</div><div class="setting-row-hint">${theme === 'dark' ? 'Dark mode is active across the sidebar and content.' : 'White mode is active across the sidebar and content.'}</div></div><span class="status-pill">${theme === 'dark' ? 'DARK' : 'WHITE'}</span></div></section>
  <section class="settings-card"><span class="eyebrow">02 / AI BEHAVIOUR</span><h3>Model runtime</h3><p>Choose the Groq model and reasoning effort. Saved settings apply on your next assistant message.</p><div class="field"><label for="settingsModel">Model ID</label><select id="settingsModel"><option value="openai/gpt-oss-120b" ${settings.model === 'openai/gpt-oss-120b' ? 'selected' : ''}>GPT-OSS 120B — recommended</option><option value="openai/gpt-oss-20b" ${settings.model === 'openai/gpt-oss-20b' ? 'selected' : ''}>GPT-OSS 20B — smaller</option><option value="qwen/qwen3.8-27b" ${settings.model === 'qwen/qwen3.8-27b' ? 'selected' : ''}>Qwen 3.8 27B — alternative</option></select></div><div class="field"><label for="settingsReasoning">Reasoning effort</label><select id="settingsReasoning"><option value="low" ${(settings.reasoningEffort || 'low') === 'low' ? 'selected' : ''}>Low — faster replies</option><option value="medium" ${settings.reasoningEffort === 'medium' ? 'selected' : ''}>Medium — balanced</option><option value="high" ${settings.reasoningEffort === 'high' ? 'selected' : ''}>High — deeper reasoning</option></select></div><button class="button primary" data-action="save-settings">Save AI settings ${svgIcon('check', 14)}</button><p class="settings-footnote">Live replies require a working Groq key on the backend.</p></section>
  ${voiceCardHtml()}
  <section class="settings-card"><span class="eyebrow">03 / PRIVACY</span><h3>Memory controls</h3><p>Memory is off by default. When enabled, APEX may save facts only when you explicitly tell it to remember them.</p><div class="setting-row"><div><div class="setting-row-label">Long-term memory</div><div class="setting-row-hint">${settings.memoryEnabled ? `${state().memories.length} saved facts are visible in Memory & notes.` : 'No facts are saved by assistant memory while this is off.'}</div></div><input class="memory-toggle" type="checkbox" data-action="toggle-memory" ${settings.memoryEnabled ? 'checked' : ''} aria-label="Enable long-term memory" /></div><div class="setting-row"><div><div class="setting-row-label">Conversation history</div><div class="setting-row-hint">The chat in this browser is stored in browser local storage.</div></div><button class="button small" data-action="clear-chat">Clear chat</button></div><div class="setting-row"><div><div class="setting-row-label">Saved memories</div><div class="setting-row-hint">Delete saved facts at any time.</div></div><button class="button small danger" data-action="forget-all" ${state().memories.length ? '' : 'disabled'}>Forget all</button></div></section>
  <section class="settings-card"><span class="eyebrow">04 / SYSTEM</span><h3>Runtime status</h3><p>This instance runs on your own computer and is bound to the local address by default.</p><div class="side-stat-row"><span>Web server</span><strong>ONLINE</strong></div><div class="side-stat-row"><span>AI key</span><strong>${aiReady ? 'CONFIGURED' : 'MISSING'}</strong></div><div class="side-stat-row"><span>Mode</span><strong>${aiReady ? 'LIVE API' : 'DEMO'}</strong></div><div class="side-stat-row"><span>Data storage</span><strong>LOCAL JSON</strong></div><button class="button full-width" style="margin-top:16px" data-page="connections">View all connections ${svgIcon('external', 14)}</button></section>
  <section class="settings-card"><span class="eyebrow">05 / SAFETY</span><h3>Actions APEX can take</h3><p>Available actions are intentionally limited in this first version.</p><div class="setting-row"><div><div class="setting-row-label">Local tasks, notes, reminders</div><div class="setting-row-hint">Can be created or changed in this workspace.</div></div><span class="status-pill">ENABLED</span></div><div class="setting-row"><div><div class="setting-row-label">Web search, news, weather, places</div><div class="setting-row-hint">Read-only lookups on the internet. Results can be wrong or out of date, so APEX names its sources.</div></div><span class="status-pill">ENABLED</span></div><div class="setting-row"><div><div class="setting-row-label">Orders, purchases, transfers, phone calls</div><div class="setting-row-hint">No connected tools exist for these actions. APEX should never pretend they succeeded.</div></div><span class="status-pill">NOT BUILT</span></div><div class="setting-row"><div><div class="setting-row-label">API key in firmware</div><div class="setting-row-hint">Keep the secret on the Node.js backend, not in the browser or ESP32.</div></div><span class="status-pill">BLOCKED</span></div></section>
  <section class="settings-card"><span class="eyebrow">06 / INTERFACE</span><h3>Motion and sound</h3><p>Small animations and synthesised interface sounds can be switched on or off from the sidebar. The preference is remembered in this browser.</p><div class="setting-row"><div><div class="setting-row-label">Interface sounds</div><div class="setting-row-hint">Use the music-note toggle at the bottom of the sidebar.</div></div><button class="button small" data-action="toggle-sounds-from-settings">${soundEnabled ? 'Mute sounds' : 'Enable sounds'}</button></div><div class="setting-row"><div><div class="setting-row-label">Reduce motion</div><div class="setting-row-hint">Turn off animations and transitions. Remembered in this browser.</div></div><button class="switch-btn" role="switch" aria-checked="${motionReduced()}" aria-label="Reduce motion" data-action="toggle-motion"></button></div></section>
  ${place.settingsCardHtml()}
  ${extras.backupCard()}
  <section class="settings-card" id="installCard">${installCardInner()}</section>
  </div>`;
}

function renderCurrentPage() {
  const renderer = ({ overview: renderOverview, assistant: renderAssistant, tasks: renderTasks, reminders: renderReminders, notes: renderNotes, connections: renderConnections, settings: renderSettings, ...extras.renderers, ...voicelink.renderers })[ui.page] || renderOverview;
  if (ui.page === 'devices') { void renderDevices(); }
  else {
    MAIN.innerHTML = renderer();
    extras.mountSlots();
    place.mountSlots();
    voicelink.mountSlots();
    gmail.mountSlots();
    telegram.mountSlots();
    doctor.mountSlots();
    if (ui.page === 'settings') void loadInstallDevices();
  }
  $('#breadcrumbCurrent').textContent = pages[ui.page]?.title || 'Overview';
  syncNavState(ui.page);
  updateSidebarCounts();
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
// Everything typed into a field or a half-written chat message must never be wiped by a background redraw.
function userIsBusy() {
  const el = document.activeElement;
  const editing = Boolean(el && MAIN.contains(el) && el.matches('input, textarea, select, [contenteditable="true"]'));
  const draft = ui.page === 'assistant' && ($('#chatInput')?.value || '').length > 0;
  return editing || draft;
}
function paintNow() {
  updateSidebarCounts();
  if (ui.page === 'assistant' && ui.chatSending) return;
  if (liveApi?.isActive()) { liveDirty = true; return; }
  renderCurrentPage();
}
// Make a change show up at once, then confirm it with the server. `optimistic` edits the local copy immediately;
// `request` is the real call; `after` (optional) applies the server's answer. If the server refuses, the screen goes back.
async function mutate(optimistic, request, after) {
  ui.pendingMutations += 1; ui.mutationSeq += 1;
  const snapshot = ui.state ? cloneData(ui.state) : null;
  if (optimistic && ui.state) { try { optimistic(ui.state); } catch { /* the server copy will correct it */ } paintNow(); }
  try {
    const result = await request();
    if (after && ui.state) { try { after(ui.state, result); } catch { /* the refresh below will correct it */ } paintNow(); }
    return result;
  } catch (error) {
    if (snapshot) { ui.state = snapshot; paintNow(); }
    throw error;
  } finally {
    ui.pendingMutations -= 1; ui.mutationSeq += 1;
    void refreshWorkspace({ quiet: true }).catch(() => {});
  }
}
// Chat messages are kept on the server too, so every device shows the same conversation.
function addChat(message) {
  ui.chat.push(message);
  ui.chatPending.add(message.id);
  saveChat();
  void pushChat();
}
let chatPushing = false;
async function pushChat() {
  if (chatPushing) return;
  chatPushing = true;
  try {
    for (;;) {
      const batch = ui.chat.filter((message) => ui.chatPending.has(message.id) && message.id !== 'greeting').slice(0, 50);
      if (!batch.length) break;
      await api.pushChat(batch);
      batch.forEach((message) => ui.chatPending.delete(message.id));
    }
  } catch { /* offline: it is tried again on the next refresh */ }
  finally { chatPushing = false; }
}
function mergeServerChat(server) {
  if (!Array.isArray(server)) return false;
  const KEY = 'apex.studio.chat.synced';
  let synced = true; try { synced = localStorage.getItem(KEY) === '1'; } catch { /* storage unavailable */ }
  if (!synced) { // first start with server-side chat: upload what this browser already has, once
    const known = new Set(server.map((message) => message.id));
    ui.chat.filter((message) => message.id !== 'greeting' && !known.has(message.id)).forEach((message) => ui.chatPending.add(message.id));
    try { localStorage.setItem(KEY, '1'); } catch { /* storage unavailable */ }
  }
  const byId = new Map(server.map((message) => [message.id, message]));
  for (const id of [...ui.chatPending]) if (byId.has(id)) ui.chatPending.delete(id);
  for (const message of ui.chat) if (ui.chatPending.has(message.id) && !byId.has(message.id)) byId.set(message.id, message);
  const merged = [...byId.values()].sort((x, y) => new Date(x.at) - new Date(y.at)).slice(-100);
  const greeting = ui.chat.find((message) => message.id === 'greeting');
  const next = merged.length ? (greeting ? [greeting, ...merged] : merged) : (ui.chat.every((message) => message.id === 'greeting') ? ui.chat : []);
  const changed = next.map((message) => `${message.id}:${message.content.length}`).join('|') !== ui.chat.map((message) => `${message.id}:${message.content.length}`).join('|');
  if (changed) { ui.chat = next; saveChat(); }
  if (ui.chatPending.size) void pushChat();
  return changed;
}
async function refreshWorkspace({ quiet = true, preserveFocus = false } = {}) {
  const seq = ui.mutationSeq;
  const [health, workspace] = await Promise.all([api.health(), api.state()]);
  ui.health = health;
  api.noteServerVoice(health?.tts);
  checkVersion(health);
  // A change made while this request was on its way would be overwritten by older data. Skip it; the change's own refresh brings the newest.
  if (ui.pendingMutations > 0 || seq !== ui.mutationSeq) { setHealthLabels(); return; }
  // Background polls only redraw when the data really changed; otherwise API-backed pages
  // (such as Devices) would flash their loading spinner every few seconds.
  const signature = JSON.stringify([health, workspace]);
  const unchanged = signature === ui.stateSignature;
  ui.stateSignature = signature;
  const previousDue = new Set((ui.state?.reminders || []).filter((item) => item.status === 'due').map((item) => item.id));
  ui.state = workspace;
  ui.live = workspace.live || ui.live;
  const chatChanged = mergeServerChat(workspace.chat);
  setHealthLabels();
  updateSidebarCounts();
  const newDue = workspace.reminders.filter((item) => item.status === 'due' && !previousDue.has(item.id) && !ui.pendingReminderAlertIds.has(item.id));
  for (const reminder of newDue) {
    ui.pendingReminderAlertIds.add(reminder.id);
    notifyToast(`Reminder due: ${reminder.title}`, 'success', 7000);
    if ('Notification' in window && Notification.permission === 'granted') {
      try { new Notification('APEX reminder', { body: reminder.title, icon: '/assets/apex-mark.svg', tag: reminder.id }); } catch { /* system notification may be blocked */ }
    }
  }
  if (!quiet) notifyToast('Workspace refreshed.');
  if (liveApi?.isActive()) { liveDirty = true; return; } // redraw once live voice closes, so the animation never stutters
  if (!preserveFocus) { if (ui.page !== 'assistant' || !ui.chatSending) renderCurrentPage(); return; }
  if (unchanged && !chatChanged) return;
  if (ui.noteDirty || ui.chatSending) return;
  if (document.querySelector('.ap-select.open, .ap-select-list.open')) return; // never close a dropdown the person is using
  if (ui.page === 'assistant' && !chatChanged) return;
  if (userIsBusy()) { ui.renderPending = true; return; } // drawn as soon as the person stops typing
  renderCurrentPage();
}

// ---- Voice replies: APEX speaks its answer with the phone's or browser's own voice (a cloud voice first, only if one is set up) ----
// When you speak to APEX with the mic, the answer comes back short and is read aloud.
// The speaker button next to the mic turns voice replies on or off, and stops APEX mid-sentence.
const VOICE_REPLY_KEY = 'apex-voice-replies';
const SPEECH_MAX_CHARS = 450;
const SILENT_WAV = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';
const speech = { audio: null, url: '', state: 'idle', epoch: 0, unlocked: false };
function voiceRepliesOn() { try { return localStorage.getItem(VOICE_REPLY_KEY) !== '0'; } catch { return true; } }
// "Speak typed replies": APEX also reads its answer aloud when the question was typed, not only when it was spoken.
const TYPED_VOICE_KEY = 'apex-voice-typed';
function typedVoiceOn() { try { return localStorage.getItem(TYPED_VOICE_KEY) === '1'; } catch { return false; } }
function setTypedVoice(on) { try { localStorage.setItem(TYPED_VOICE_KEY, on ? '1' : '0'); } catch { /* storage unavailable */ } }
function typedVoiceHtml() {
  const on = typedVoiceOn() && voiceRepliesOn();
  return `<button type="button" class="typed-voice${on ? ' on' : ''}" id="typedVoiceToggle" aria-pressed="${on ? 'true' : 'false'}" title="Read APEX's answers aloud when you type too">${svgIcon('volume', 13)}<span>Voice while typing: ${on ? 'ON' : 'OFF'}</span></button>`;
}
function onTypedVoiceClick() {
  const next = !(typedVoiceOn() && voiceRepliesOn());
  setTypedVoice(next);
  if (next) { setVoiceReplies(true); unlockAudio(); }
  syncSpeakerUi();
  const button = $('#typedVoiceToggle');
  if (button) button.outerHTML = typedVoiceHtml();
  notifyToast(next ? 'Voice while typing is on. APEX will read its answers aloud when you type too.' : 'Voice while typing is off. APEX speaks only when you use the mic.', 'success', 3500);
}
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
  const typed = $('#typedVoiceToggle');
  if (typed) typed.outerHTML = typedVoiceHtml();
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
  // iPhone and iPad Safari also keep the spoken voice locked until a tap: a silent word during the tap opens it for later replies.
  try {
    const synth = window.speechSynthesis;
    if (synth && typeof SpeechSynthesisUtterance !== 'undefined') { const hush = new SpeechSynthesisUtterance(' '); hush.volume = 0; synth.speak(hush); }
  } catch { /* speech unavailable */ }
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
// The voice built into the phone or browser. It is the main voice unless a cloud voice is set up, and the backup if that one fails.
function makeUtterance(text, genderOverride) {
  const synth = window.speechSynthesis;
  if (!synth || typeof SpeechSynthesisUtterance === 'undefined') return null;
  const hindi = /[ऀ-ॿ]/.test(text);
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = hindi ? 'hi-IN' : 'en-IN';
  const wantMale = (genderOverride || state().settings?.voiceGender) !== 'female';
  const { voice, knownGender } = pickBrowserVoice(synth, utterance.lang, wantMale);
  if (voice) { utterance.voice = voice; utterance.lang = voice.lang || utterance.lang; }
  tuneUtterance(utterance, { hindi, wantMale, knownGender });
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
    // No server voice, or it could not speak: the browser's own voice takes over (unless it was switched off), otherwise say what is wrong.
    if (allowBrowserVoice()) { browserSpeak(text, epoch); return; }
    endSpeaking(epoch);
    const now = Date.now();
    if (now - (speech.lastWarn || 0) > 15000) { speech.lastWarn = now; notifyToast(`APEX could not speak: ${String(error?.message || 'the voice server is not set up').replace(/[.\s]+$/, '')}.`, 'error', 8000); }
  }
}

// ---- Voice input: record with the microphone, transcribe on the server (Groq Whisper) ----
// Same idea as voice input in the Claude app: no browser speech service. Click the mic, speak,
// click again; the recording is sent to the APEX backend, transcribed, and the text lands in the box.
const STT_LANG_KEY = 'apex-stt-lang'; // optional language hint such as 'en' or 'hi'; default is auto-detect
const MIC_MAX_MS = 5 * 60 * 1000;
const MIC_MIN_MS = 500;
const MIC_SILENCE_PEAK = 0.02;
const AUTO_STOP_SILENCE_MS = 1000; // voice conversation: recording ends by itself after this much quiet
const AUTO_NO_SPEECH_MS = 8000;    // ...or gives up if nothing was said
function micSupported() { return Boolean(navigator.mediaDevices?.getUserMedia && window.MediaRecorder); }
function micLang() {
  try { const hint = (localStorage.getItem(STT_LANG_KEY) || '').split('-')[0].toLowerCase(); return /^[a-z]{2,3}$/.test(hint) ? hint : ''; } catch { return ''; }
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
let liveDirty = false; // chat changed while the live overlay was open: refresh the page once it closes
async function sendChat(text, { viaVoice = false, live = false, language = '' } = {}) {
  const content = String(text ?? $('#chatInput')?.value ?? '').trim();
  // An empty send must not kill an ongoing dictation.
  if (!content || ui.chatSending) return { text: '', error: true };
  if (!live) cancelRecording();
  if (!live) stopSpeaking();
  const speakIt = (viaVoice || typedVoiceOn()) && voiceRepliesOn() && !live;
  if (speakIt) unlockAudio();
  let music = null;
  try { music = await extras.musicCommand?.(content, { live }); } catch (error) { music = { reply: error.message }; }
  if (music) {
    if (!ui.chat.length) ui.chat.push({ id: 'greeting', role: 'assistant', content: 'Hey, I’m APEX. Ask me a question or tell me what you would like to organise.', at: new Date().toISOString() });
    addChat({ id: newId(), role: 'user', content, at: new Date().toISOString() });
    addChat({ id: newId(), role: 'assistant', content: music.reply, at: new Date().toISOString(), mode: 'local', toolsUsed: ['music'] });
    updateSidebarCounts(); if (live) liveDirty = true; else renderCurrentPage();
    const input = $('#chatInput'); if (input) { input.value = ''; if (!live) input.focus(); }
    if (speakIt) void speakReply(music.reply);
    return { text: String(music.reply || ''), error: false };
  }
  if (!ui.chat.length) ui.chat.push({ id: 'greeting', role: 'assistant', content: 'Hey, I’m APEX. Ask me a question or tell me what you would like to organise.', at: new Date().toISOString() });
  addChat({ id: newId(), role: 'user', content, at: new Date().toISOString() });
  ui.chatSending = true;
  updateSidebarCounts();
  if (live) liveDirty = true; else renderCurrentPage();
  let outcome = { text: '', error: true };
  try {
    const response = await api.chat(ui.chat.slice(-16).map(({ role, content: message }) => ({ role, content: message })), { voice: speakIt || live, language });
    addChat({ id: newId(), role: 'assistant', content: response.text, at: new Date().toISOString(), mode: response.mode, toolsUsed: response.toolsUsed || [] });
    updateSidebarCounts();
    // "Change your voice to male/female" is saved by the server; use the new voice for this very reply (also inside Live voice,
    // where the workspace is not reloaded until it closes).
    if (['male', 'female'].includes(response.voiceGender) && ui.state?.settings) ui.state.settings.voiceGender = response.voiceGender;
    if (response.notice) notifyToast(response.notice, 'error', 7000);
    const songRequest = (response.actions || []).find((action) => action?.type === 'play_music' && action.query);
    if (songRequest) {
      // The player is started from the page itself (YouTube needs the browser), so it begins right after the answer arrives.
      void extras.playMusicQuery?.(songRequest.query).then((played) => { if (played && played.ok === false && played.text) notifyToast(played.text, 'error', 6500); });
    }
    if (speakIt) void speakReply(response.text);
    outcome = { text: String(response.text || ''), error: false };
    if (live) liveDirty = true; else await refreshWorkspace({ quiet: true });
  } catch (error) {
    addChat({ id: newId(), role: 'assistant', content: `I couldn't complete that request.\n\n${error.message}\n\nYour message is still here. Check the system status and try again.`, at: new Date().toISOString(), error: true });
    updateSidebarCounts();
    if (live) liveDirty = true; else renderCurrentPage();
    notifyToast(error.message, 'error', 5500);
    if (speakIt) void speakReply('Sorry, I could not do that. Please try again.');
  } finally {
    ui.chatSending = false;
    if (ui.page === 'assistant' && !live) renderCurrentPage();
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
  if (!form.dataset.form) return;
  const data = new FormData(form);
  const button = $('button[type="submit"]', form);
  try {
    if (form.dataset.form === 'task') {
      const title = String(data.get('title') || '').trim();
      const description = String(data.get('description') || '').trim();
      const priority = String(data.get('priority') || 'medium');
      if (!title) return notifyToast('Enter a task title first.', 'error');
      closeModal();
      await mutate(null, () => api.createTask({ title, description, priority }), (s, result) => { if (result.item && !s.tasks.some((t) => t.id === result.item.id)) s.tasks.unshift(result.item); });
      notifyToast(`Task added: ${title}`);
    } else if (form.dataset.form === 'reminder') {
      const title = String(data.get('title') || '').trim();
      const dueAt = inputDateToIso(String(data.get('dueAt') || ''));
      const notes = String(data.get('notes') || '').trim();
      if (!title || !dueAt) return notifyToast('Add a title and valid date/time.', 'error');
      if (new Date(dueAt).getTime() <= Date.now()) return notifyToast('Choose a time in the future.', 'error');
      closeModal();
      await mutate(null, () => api.createReminder({ title, dueAt, notes }), (s, result) => { if (result.item && !s.reminders.some((r) => r.id === result.item.id)) s.reminders.unshift(result.item); });
      notifyToast('Reminder saved.');
    } else if (form.dataset.form === 'note') {
      // Notes are saved through the editor's explicit Save action.
    } else if (form.dataset.form === 'model') {
      const model = String(data.get('model')), reasoningEffort = String(data.get('reasoningEffort') || 'low');
      await mutate((s) => { s.settings.model = model; s.settings.reasoningEffort = reasoningEffort; }, () => api.settings({ model, reasoningEffort }));
      notifyToast('AI runtime settings saved.');
    } else if (form.dataset.form === 'memory') {
      closeModal();
      await mutate(null, () => api.createMemory(String(data.get('content') || '').trim()), (s, result) => { if (result.item && !s.memories.some((m) => m.id === result.item.id)) s.memories.unshift(result.item); });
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
    const creating = !id || id === 'new';
    const result = await mutate(null, () => (creating ? api.createNote({ title, content, tags: ['project'] }) : api.updateNote(id, { title, content })), (s, answer) => {
      const item = answer.item; if (!item) return;
      const at = s.notes.findIndex((note) => note.id === item.id);
      if (at >= 0) s.notes[at] = item; else s.notes.unshift(item);
    });
    if (creating && result.item) ui.selectedNoteId = result.item.id;
    ui.noteDirty = false;
    renderCurrentPage();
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
        if (task) { const reopening = task.status === 'done'; const next = reopening ? 'todo' : 'done'; await mutate((s) => { const t = s.tasks.find((item) => item.id === id); if (t) t.status = next; }, () => api.updateTask(id, { status: next })); notifyToast(reopening ? 'Task reopened.' : 'Task completed.'); }
        break;
      }
      case 'delete-task':
        if (await askConfirm('Delete this task? This cannot be undone.')) { await mutate((s) => { s.tasks = s.tasks.filter((item) => item.id !== id); }, () => api.deleteTask(id)); notifyToast('Task deleted.'); }
        break;
      case 'task-filter': { const g = $('.filter-group'), a = g && $('.filter-button.active', g); if (a) ui.filterPrev = { x: a.offsetLeft, w: a.offsetWidth }; } ui.taskFilter = target.dataset.filter || 'all'; renderCurrentPage(); break;
      case 'focus-task-title': $('#taskTitle')?.focus(); break;
      case 'complete-reminder': await mutate((s) => { const r = s.reminders.find((item) => item.id === id); if (r) r.status = 'complete'; }, () => api.updateReminder(id, { status: 'complete' })); notifyToast('Reminder completed.'); break;
      case 'delete-reminder':
        if (await askConfirm('Delete this reminder?')) { await mutate((s) => { s.reminders = s.reminders.filter((item) => item.id !== id); }, () => api.deleteReminder(id)); notifyToast('Reminder deleted.'); }
        break;
      case 'select-note':
        if (ui.noteDirty && !await askConfirm('Discard unsaved note changes?')) return;
        ui.selectedNoteId = id; ui.noteDirty = false; renderCurrentPage(); break;
      case 'save-note': await saveNote(id); break;
      case 'delete-note':
        if (await askConfirm('Delete this note?')) { ui.selectedNoteId = null; ui.noteDirty = false; await mutate((s) => { s.notes = s.notes.filter((item) => item.id !== id); }, () => api.deleteNote(id)); notifyToast('Note deleted.'); }
        break;
      case 'add-memory': newMemoryModal(); break;
      case 'delete-memory':
        if (await askConfirm('Delete this saved memory?')) { await mutate((s) => { s.memories = s.memories.filter((item) => item.id !== id); }, () => api.deleteMemory(id)); notifyToast('Memory deleted.'); }
        break;
      case 'forget-all':
        if (state().memories.length && await askConfirm('Delete every saved memory? This cannot be undone.')) { await mutate((s) => { s.memories = []; }, () => api.deleteAllMemories()); notifyToast('All saved memories deleted.'); }
        break;
      case 'clear-chat':
        if (await askConfirm('Start a new conversation? The saved chat history will be cleared on all your devices.')) { stopSpeaking(); ui.chat = []; ui.chatPending.clear(); ui.chatSending = false; saveChat(); closeModal(); updateSidebarCounts(); renderCurrentPage(); try { await api.clearChat(); } catch (error) { notifyToast(`Cleared here, but other devices could not be told: ${error.message}`, 'error', 6000); } }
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
      case 'set-voice-gender': await setVoiceGender(target.dataset.gender); break;
      case 'test-voice': testVoice(); break;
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
    try { const taskId = target.dataset.id, status = target.value; await mutate((s) => { const t = s.tasks.find((item) => item.id === taskId); if (t) t.status = status; }, () => api.updateTask(taskId, { status })); notifyToast('Task status updated.'); }
    catch (error) { notifyToast(error.message, 'error'); }
  } else if (target.matches('[data-action="pick-voice"]')) {
    const gender = state().settings?.voiceGender === 'female' ? 'female' : 'male';
    saveVoiceName(gender, target.dataset.lang === 'hi' ? 'hi' : 'en', target.value);
    renderCurrentPage();
    testVoice();
  } else if (target.matches('#installDevice')) {
    ui.installTargetId = target.value || '';
    refreshInstallCard();
  } else if (target.matches('[data-action="toggle-memory"]')) {
    try { const enabled = target.checked; await mutate((s) => { s.settings.memoryEnabled = enabled; }, () => api.settings({ memoryEnabled: enabled })); notifyToast(target.checked ? 'Memory enabled. You control what gets saved.' : 'Memory disabled. Saved facts remain visible until deleted.'); }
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
  runTurn: (text, language) => sendChat(text, { viaVoice: true, live: true, language }),
  onOpen: () => { try { extras.duckMusic?.(true); } catch { /* player not ready */ } },
  onClose: () => {
    try { extras.duckMusic?.(false); } catch { /* player not ready */ }
    if (!liveDirty) return;
    liveDirty = false;
    renderCurrentPage();
    void refreshWorkspace({ quiet: true }).catch(() => {});
  },
});
function onLiveClick() {
  if (ui.page !== 'assistant' || ui.chatSending) return;
  cancelRecording();
  stopSpeaking();
  void liveApi.open();
}
MAIN.addEventListener('click', (event) => { if (event.target.closest('#micButton')) toggleListening(); else if (event.target.closest('#speakerButton')) onSpeakerClick(); else if (event.target.closest('#typedVoiceToggle')) onTypedVoiceClick(); else if (event.target.closest('#liveButton')) onLiveClick(); });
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

function startupPanel(eyebrow, title, body, extra = '') {
  MAIN.innerHTML = `<section class="panel startup-panel"><span class="eyebrow">${eyebrow}</span><h1 class="page-title">${title}</h1><div class="page-subtitle">${body}</div>${extra}</section>`;
}
// Works out why the backend cannot be used and shows a plain-language answer with the exact fix.
function showStartupProblem(info, error) {
  const base = api.base();
  const where = base ? `<code>${escapeHtml(base)}</code>` : 'this computer';
  const addressForm = `<form class="startup-form" id="backendForm"><label for="backendInput">Backend address</label><div class="startup-row"><input id="backendInput" type="url" inputmode="url" autocomplete="off" spellcheck="false" placeholder="https://your-backend.onrender.com" value="${escapeHtml(base || api.defaultBase())}" /><button class="button" type="submit">Save and retry</button></div><button class="link-button" type="button" id="backendReset">Use the default address</button></form>`;
  let eyebrow = 'APEX / STARTUP ERROR', title = 'Cannot reach the backend.', body;
  if (info?.ok && info.originAllowed === false) {
    title = 'The backend is awake, but it blocks this website.';
    body = `<p>The server at ${where} answered, but it has not been told that <code>${escapeHtml(location.origin)}</code> may use it.</p><p><strong>Fix:</strong> open Render → your service → <em>Environment</em>, and set <code>APEX_ALLOWED_ORIGINS</code> to <code>${escapeHtml(location.origin)}</code> (separate several addresses with commas), then let it redeploy and press Try again.</p>`;
  } else if (info?.ok && info.setupNeeded) {
    title = 'The backend needs one more setting.';
    body = `<p>The server is running but has no <code>APEX_ACCESS_PASSWORD</code>, so it refuses to serve the app.</p><p><strong>Fix:</strong> open Render → your service → <em>Environment</em>, add <code>APEX_ACCESS_PASSWORD</code> with a long password, redeploy, and press Try again.</p>`;
  } else if (info?.ok) {
    body = `<p>The server at ${where} is awake, but this request failed: ${escapeHtml(error?.message || 'unknown error')}</p><p>Press Try again. If it keeps failing, check the Render logs.</p>`;
  } else {
    body = `<p>${escapeHtml(error?.message || 'No answer.')} Your internet connection is fine if other sites open; the problem is the server at ${where}.</p><ul class="startup-list"><li>On Render's free plan the server sleeps and needs up to a minute to wake: press Try again.</li><li>Check the address below is your real backend address (Render → your service → the URL at the top).</li><li>Open <code>${escapeHtml((base || location.origin) + '/ping')}</code> in a new tab. If it does not show <code>{"ok":true…}</code>, the server is not running: check the Render logs.</li></ul>`;
  }
  startupPanel(eyebrow, title, body, `<div class="button-row"><button class="button primary" id="retryStartup">Try again ${svgIcon('upright', 13)}</button></div>${addressForm}`);
  $('#retryStartup')?.addEventListener('click', boot);
  $('#backendForm')?.addEventListener('submit', (event) => { event.preventDefault(); const value = $('#backendInput').value.trim(); if (value && !/^https?:\/\//i.test(value)) { notifyToast('Start the address with https://', 'error'); return; } api.setBase(value); location.reload(); });
  $('#backendReset')?.addEventListener('click', () => { api.setBase(''); location.reload(); });
}
let booting = false;
async function boot() {
  if (booting) return;
  booting = true;
  // The page ships with placeholder labels ("DEMO MODE", an old date). Show the truth while connecting instead of a wrong state.
  try {
    $('#topbarDate').textContent = new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: '2-digit' }).format(new Date()).toUpperCase();
    $('#systemPillText').textContent = 'CONNECTING';
    $('#sidebarModeLabel').textContent = '…';
    $('#sidebarStatus').textContent = 'Connecting to the backend';
  } catch { /* labels are cosmetic */ }
  loadChat();
  if (ui.page === 'assistant' && !ui.chat.length) ui.chat = [];
  const started = Date.now();
  const WAIT_LIMIT_MS = 150000; // a sleeping free-tier server can take 1–2 minutes
  try {
    for (let attempt = 1; ; attempt += 1) {
      try {
        const [health, workspace] = await Promise.all([api.health(), api.state()]);
        ui.health = health;
        api.noteServerVoice(health?.tts);
        checkVersion(health);
        ui.state = workspace;
        setHealthLabels();
        setPage(ui.page, { updateHash: false });
        void checkInstallRequest();
        void place.autoRefresh();
        return;
      } catch (error) {
        const info = await api.ping(12000);
        const definite = info.ok && (info.originAllowed === false || info.setupNeeded);
        if (definite || Date.now() - started > WAIT_LIMIT_MS || (info.ok && attempt >= 4)) { showStartupProblem(info, error); return; }
        const seconds = Math.round((Date.now() - started) / 1000);
        startupPanel('APEX / CONNECTING', info.ok ? 'Almost there…' : 'Waking up the server…', `<p>${info.ok ? 'The server answered; loading your workspace.' : 'The backend is not answering yet. On a free hosting plan it sleeps when idle and takes up to a minute or two to wake. Keep this page open; it connects by itself.'}</p><p class="startup-wait">Waiting ${seconds}s · attempt ${attempt}</p><div class="startup-bar"><i></i></div>`);
        try { window.apexSplashHide?.(); } catch { /* splash already gone */ }
        await api.sleep(info.ok ? 1500 : 3500);
      }
    }
  } finally {
    booting = false;
    try { window.apexSplashHide?.(); } catch { /* splash already gone */ }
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

const extras = initExtras({ ui, MAIN, api, escapeHtml, svgIcon, notifyToast, askConfirm, formatDate, formatRelative, pageHead, setPage, state, refreshWorkspace, mutate, showModal, sendChat });
const place = initPlace({ ui, MAIN, api, escapeHtml, notifyToast, svgIcon });
const voicelink = initVoicelink({ ui, MAIN, api, escapeHtml, notifyToast, askConfirm, formatRelative, pageHead, svgIcon });
const gmail = initGmail({ MAIN, api, escapeHtml, notifyToast, askConfirm, formatRelative });
const telegram = initTelegram({ MAIN, api, escapeHtml, notifyToast, formatRelative });
const doctor = initDoctor({ MAIN, api, escapeHtml });

// The first tap anywhere unlocks sound and speech (Safari on iPhone/iPad refuses both until the person has touched the page).
{
  const firstTap = () => { ['touchend', 'click', 'keydown'].forEach((type) => document.removeEventListener(type, firstTap, true)); unlockAudio(); };
  ['touchend', 'click', 'keydown'].forEach((type) => document.addEventListener(type, firstTap, true));
}
warmVoices(() => { if (ui.page === 'settings' && !document.querySelector('.ap-select.open')) renderCurrentPage(); });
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
// Live sync. The server tells every open page the moment anything changes (tasks, reminders, notes, chat, devices, settings...),
// so a change made on one device shows on the others within a moment. The 15-second check below stays as a safety net, and becomes
// a 4-second check whenever the live stream is not connected.
const sync = { up: false, timer: 0, stale: false };
function scheduleRefresh() {
  if (document.visibilityState !== 'visible') { sync.stale = true; return; }
  if (sync.timer) return;
  sync.timer = window.setTimeout(() => { sync.timer = 0; void refreshWorkspace({ quiet: true, preserveFocus: true }).then(() => { failedPolls = 0; setOfflineBanner(false); }).catch(() => {}); }, 100);
}
async function liveSyncLoop() {
  let wait = 1000;
  for (;;) {
    if (!ui.state) { await api.sleep(800); continue; } // not started or not signed in yet
    const controller = new AbortController();
    try {
      const response = await api.events(controller.signal);
      if (!response.ok || !response.body) throw new Error(`stream ${response.status}`);
      sync.up = true; wait = 1000; scheduleRefresh(); // catch up on anything missed while disconnected
      const reader = response.body.getReader(); const decoder = new TextDecoder(); let buffer = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let end;
        while ((end = buffer.indexOf('\n\n')) >= 0) { const block = buffer.slice(0, end); buffer = buffer.slice(end + 2); if (/^event: change/m.test(block)) scheduleRefresh(); }
      }
    } catch { /* offline, asleep or signed out: reconnect below */ }
    sync.up = false;
    try { controller.abort(); } catch { /* already closed */ }
    await api.sleep(wait); wait = Math.min(wait * 2, 15000);
  }
}
let pollTick = 0;
setInterval(async () => {
  if (document.visibilityState !== 'visible') return;
  pollTick += 1;
  if (sync.up && pollTick % 4 !== 0) return; // the live stream is doing the work; check only now and then
  try {
    await refreshWorkspace({ quiet: true, preserveFocus: true });
    failedPolls = 0; setOfflineBanner(false);
  } catch { failedPolls += 1; if (failedPolls >= 2) setOfflineBanner(true); /* a brief hiccup should not stop the interface */ }
  if (pollTick % 4 === 0) void checkInstallRequest();
}, 4000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { sync.stale = false; void checkInstallRequest(); void refreshWorkspace({ quiet: true, preserveFocus: true }).catch(() => {}); } });
window.addEventListener('online', () => { void refreshWorkspace({ quiet: true, preserveFocus: true }).catch(() => {}); });
MAIN.addEventListener('focusout', () => { window.setTimeout(() => { if (ui.renderPending && !userIsBusy() && !ui.noteDirty && !ui.chatSending && !document.querySelector('.ap-select.open, .ap-select-list.open')) { ui.renderPending = false; renderCurrentPage(); } }, 200); });
void liveSyncLoop();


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
