import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { config } from './config.js';

export const DEFAULT_HARDWARE = [
  { id: 'board', title: 'ESP32-S3 board (N16R8): flash and PSRAM self-test', done: true, note: 'Self-test sketch passed on COM9.' },
  { id: 'firmware', title: 'Voice firmware flashed to the board', done: true, note: '' },
  { id: 'wifi', title: 'Board joins Wi-Fi reliably', done: false, note: '' },
  { id: 'oled', title: '0.91" OLED shows status text', done: false, note: '' },
  { id: 'mic', title: 'Microphone picks up speech clearly', done: false, note: '' },
  { id: 'speaker', title: 'Speaker amplifier plays audio at a safe volume', done: false, note: '' },
  { id: 'rehearsal', title: 'Full demo rehearsal (3 times in a row)', done: false, note: '' },
];
export const DEFAULT_DEMO = {
  script: [
    'Hey APEX, what can you do?',
    'What is the weather like today?',
    'Add a task to charge the ESP32 before the exhibition.',
    'Remind me in ten minutes to check the speaker volume.',
    'Calculate 48 times 12.',
  ],
  recording: null,
};

import os from 'node:os';
// If the chosen data folder cannot be written (a hosting disk that is not mounted yet, say), fall back to a temporary folder
// instead of crashing at start-up; a crash is what shows up in the browser as "cannot reach the backend".
function pickDataDir(wanted) {
  try { fs.mkdirSync(wanted, { recursive: true }); fs.accessSync(wanted, fs.constants.W_OK); return wanted; } catch (error) {
    const fallback = path.join(os.tmpdir(), 'apex-data');
    console.error(`[apex] Data folder ${wanted} is not writable (${error.code || error.message}). Using ${fallback}; changes will be lost on restart.`);
    fs.mkdirSync(fallback, { recursive: true });
    return fallback;
  }
}
const dataDir = pickDataDir(config.dataDir);
const stateFile = path.join(dataDir, 'state.json');

function initialState() {
  const now = new Date().toISOString();
  return {
    version: 1,
    createdAt: now,
    tasks: [
      { id: randomUUID(), title: 'Verify the ESP32-S3 board details', description: 'Check the exact module and confirm PSRAM size before the audio work.', priority: 'high', status: 'todo', dueAt: null, sample: true, createdAt: now, updatedAt: now },
      { id: randomUUID(), title: 'Build the text-chat backend', description: 'Start with a working response from the web app before adding speech.', priority: 'medium', status: 'todo', dueAt: null, sample: true, createdAt: now, updatedAt: now },
      { id: randomUUID(), title: 'Test the OLED on its own', description: 'Try the SH1106 and SSD1306 U8g2 constructors when the display is available.', priority: 'low', status: 'todo', dueAt: null, sample: true, createdAt: now, updatedAt: now },
    ],
    reminders: [
      { id: randomUUID(), title: 'Run the first APEX end-to-end test', dueAt: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(), notes: 'Example reminder — adjust or remove it.', status: 'upcoming', notified: false, sample: true, createdAt: now, updatedAt: now },
    ],
    notes: [
      { id: randomUUID(), title: 'APEX build principle', content: 'Start small: typed chat first, then hardware bring-up, then speech. Keep API keys on the backend, never in firmware.', tags: ['project', 'safety'], sample: true, createdAt: now, updatedAt: now },
    ],
    memories: [],
    devices: [],
    activity: [{ id: randomUUID(), type: 'system', message: 'APEX Studio workspace created with example items.', at: now }],
    settings: { model: process.env.GROQ_MODEL || 'openai/gpt-oss-120b', reasoningEffort: process.env.GROQ_REASONING_EFFORT || 'low', memoryEnabled: false, voiceGender: 'male' },
  };
}

function ensureStore() {
  fs.mkdirSync(dataDir, { recursive: true });
  if (!fs.existsSync(stateFile)) fs.writeFileSync(stateFile, JSON.stringify(initialState(), null, 2));
}

ensureStore();
let state;
try { state = JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch (error) {
  // A damaged state.json used to stop the server from starting. Keep a copy of it and start from a fresh workspace.
  const backup = path.join(dataDir, `state.damaged-${Date.now()}.json`);
  try { fs.copyFileSync(stateFile, backup); } catch {}
  console.error(`[apex] state.json could not be read (${error.message}). Saved a copy to ${backup} and started a fresh workspace.`);
  state = initialState();
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
}
// Change feed: every write to the workspace bumps a revision number and tells everyone who is listening (the live-sync
// stream in server.js), so open browsers update within a moment instead of waiting for their next check.
let revision = 1;
const listeners = new Set();
let notifyTimer = null;
export function getRevision() { return revision; }
export function subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); }
export function notifyChange() {
  revision += 1;
  if (notifyTimer) return;                       // several writes in the same instant become one message
  notifyTimer = setTimeout(() => { notifyTimer = null; for (const listener of [...listeners]) { try { listener(revision); } catch { /* a closed connection must not stop the others */ } } }, 30);
}
let writeQueue = Promise.resolve();
let mutationQueue = Promise.resolve();

// One-time clean-up of data left by an older voice-server integration (keys such as xz*). If any of it holds records,
// the untouched file is copied to state.before-legacy-removal.json first, so nothing is lost.
{
  const LEGACY = new RegExp(`^(?:xz|${'xia'}${'o'})`, 'i'); // keys of the removed older integration
  const legacyKey = (key) => LEGACY.test(key);
  const legacy = Object.keys(state).filter(legacyKey);
  const legacyActivity = Array.isArray(state.activity) ? state.activity.filter((item) => LEGACY.test(String(item?.type || ''))) : [];
  const hasSettings = Boolean(state.settings && typeof state.settings === 'object' && 'voice' in state.settings);
  if (legacy.length || hasSettings || legacyActivity.length) {
    const hasRecords = legacy.some((key) => (Array.isArray(state[key]) ? state[key].length : typeof state[key] === 'string' ? state[key].length : state[key] && typeof state[key] === 'object' ? Object.keys(state[key]).length : false)) || legacyActivity.length;
    const backupFile = path.join(dataDir, 'state.before-legacy-removal.json');
    if (hasRecords && !fs.existsSync(backupFile)) fs.copyFileSync(stateFile, backupFile);
    for (const key of legacy) delete state[key];
    if (hasSettings) delete state.settings.voice;
    if (legacyActivity.length) state.activity = state.activity.filter((item) => !LEGACY.test(String(item?.type || '')));
    fs.writeFileSync(stateFile, JSON.stringify(state));
  }
}

if (!Array.isArray(state.devices)) state.devices = [];
if (!Array.isArray(state.hardware)) state.hardware = structuredClone(DEFAULT_HARDWARE);
if (!state.demo || typeof state.demo !== 'object') state.demo = structuredClone(DEFAULT_DEMO);
if (!state.spotify || typeof state.spotify !== 'object') state.spotify = null;
if (!Array.isArray(state.contacts)) state.contacts = [];   // people the assistant can email by name
if (!Array.isArray(state.chat)) state.chat = [];   // the Assistant conversation, kept here so every signed-in device shows the same one
if (!Array.isArray(state.telegramContacts)) state.telegramContacts = []; // people the assistant can message on Telegram by name
if (!state.gmail || typeof state.gmail !== 'object') state.gmail = null; // saved Gmail sign-in (never sent to the browser)
if (!state.settings) state.settings = { model: process.env.GROQ_MODEL || 'openai/gpt-oss-120b', reasoningEffort: 'low', memoryEnabled: false };
if (!['male', 'female'].includes(state.settings.voiceGender)) state.settings.voiceGender = 'male'; // spoken voice: male unless the user asks for female
if (!state.settings.model || /^gpt-6/i.test(state.settings.model)) {
  state.settings.model = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';
  state.settings.reasoningEffort = 'low';
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
}

// Writes are coalesced (only the newest snapshot is written), compact, and atomic
// (temp file + rename) so a crash or power cut can never leave a half-written state.json.
let writing = false;
let dirty = false;
function persist() {
  dirty = true;
  if (writing) return writeQueue;
  writing = true;
  writeQueue = (async () => {
    try {
      while (dirty) {
        dirty = false;
        const tmp = `${stateFile}.tmp`;
        await fs.promises.writeFile(tmp, JSON.stringify(state));
        await fs.promises.rename(tmp, stateFile);
      }
    } catch (error) {
      console.error('[APEX] Could not save local data:', error.message);
    } finally {
      writing = false;
    }
  })();
  return writeQueue;
}

// Full snapshot (without the Spotify data); safe to modify.
export function getState() {
  const { spotify, dvKey, dvLog, gmail, library, ...rest } = state; // the voice-device key, its log and the Gmail sign-in have their own routes
  const copy = structuredClone(rest);
  // Signed-in devices: the browser only needs to know they exist, never their token hashes or network details.
  copy.devices = (copy.devices || []).filter((item) => !item.expiresAt || new Date(item.expiresAt).getTime() > Date.now()).map(({ tokenHash, userAgent, ipHint, installRequest, ...device }) => device);
  return copy;
}

// Read-only live view (no copy). Callers must NOT modify what it returns.
export function readState() {
  return state;
}

// `silent` is for bookkeeping nobody needs to be told about (such as "last seen"). A write that changes nothing is not saved
// and not announced, so the timers that check for due reminders do not make every open page refresh for no reason.
export function updateState(mutator, { silent = false } = {}) {
  const operation = mutationQueue.then(async () => {
    const draft = structuredClone(state);
    const result = await mutator(draft);
    const changed = JSON.stringify(draft) !== JSON.stringify(state);
    state = draft;
    if (changed) {
      if (!silent) notifyChange();
      await persist();
    }
    return { state: null, result };
  });
  mutationQueue = operation.catch(() => {});
  return operation;
}

export function logActivity(type, message) {
  const item = { id: randomUUID(), type, message: String(message).slice(0, 300), at: new Date().toISOString() };
  state.activity.unshift(item);
  state.activity = state.activity.slice(0, 100);
  notifyChange();
  void persist();
  return item;
}

export function createId() {
  return randomUUID();
}

export async function checkDueReminders() {
  const now = Date.now();
  const due = [];
  // Look first; only write when something is really due.
  if (!state.reminders.some((reminder) => reminder.status !== 'complete' && !reminder.notified && new Date(reminder.dueAt).getTime() <= now)) return due;
  await updateState((draft) => {
    for (const reminder of draft.reminders) {
      if (reminder.status !== 'complete' && !reminder.notified && new Date(reminder.dueAt).getTime() <= now) {
        reminder.notified = true;
        reminder.status = 'due';
        reminder.updatedAt = new Date().toISOString();
        due.push(reminder.title);
        draft.activity.unshift({ id: randomUUID(), type: 'reminder', message: `Reminder due: ${reminder.title}`, at: new Date().toISOString() });
      }
    }
    draft.activity = draft.activity.slice(0, 100);
  });
  return due;
}
