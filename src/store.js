import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { config } from './config.js';

const dataDir = config.dataDir;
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
    xiaozhiMemories: [],
    xiaozhiEvents: [],
    xiaozhiDevices: [],
    devices: [],
    installRequests: [],
    activity: [{ id: randomUUID(), type: 'system', message: 'APEX Studio workspace created with example items.', at: now }],
    settings: { model: process.env.GROQ_MODEL || 'openai/gpt-oss-120b', reasoningEffort: process.env.GROQ_REASONING_EFFORT || 'low', memoryEnabled: false },
  };
}

function ensureStore() {
  fs.mkdirSync(dataDir, { recursive: true });
  if (!fs.existsSync(stateFile)) fs.writeFileSync(stateFile, JSON.stringify(initialState(), null, 2));
}

ensureStore();
let state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
let writeQueue = Promise.resolve();
let mutationQueue = Promise.resolve();

if (!Array.isArray(state.devices)) state.devices = [];
if (!Array.isArray(state.installRequests)) state.installRequests = [];
if (!Array.isArray(state.xiaozhiEvents)) state.xiaozhiEvents = [];
if (!Array.isArray(state.xiaozhiMemories)) state.xiaozhiMemories = [];
if (!Array.isArray(state.xiaozhiDevices)) state.xiaozhiDevices = [];
if (!state.settings) state.settings = { model: process.env.GROQ_MODEL || 'openai/gpt-oss-120b', reasoningEffort: 'low', memoryEnabled: false };
if (!state.settings.model || /^gpt-6/i.test(state.settings.model)) {
  state.settings.model = process.env.GROQ_MODEL || 'openai/gpt-oss-120b';
  state.settings.reasoningEffort = 'low';
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
}

function persist() {
  const snapshot = JSON.stringify(state, null, 2);
  writeQueue = writeQueue.then(() => fs.promises.writeFile(stateFile, snapshot)).catch((error) => {
    console.error('[APEX] Could not save local data:', error.message);
  });
  return writeQueue;
}

export function getState() {
  return structuredClone(state);
}

export function updateState(mutator) {
  const operation = mutationQueue.then(async () => {
    const draft = structuredClone(state);
    const result = await mutator(draft);
    state = draft;
    await persist();
    return { state: getState(), result };
  });
  mutationQueue = operation.catch(() => {});
  return operation;
}

export function logActivity(type, message) {
  const item = { id: randomUUID(), type, message: String(message).slice(0, 300), at: new Date().toISOString() };
  state.activity.unshift(item);
  state.activity = state.activity.slice(0, 100);
  void persist();
  return item;
}

export function createId() {
  return randomUUID();
}

export async function checkDueReminders() {
  const now = Date.now();
  const due = [];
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
