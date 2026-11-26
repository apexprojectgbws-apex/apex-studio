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
  { id: 'server', title: 'Voice server posts events to Studio', done: false, note: '' },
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
export const DEFAULT_VOICE = { language: 'auto', wakeSensitivity: 50, volume: 70, updatedAt: null };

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
    activity: [{ id: randomUUID(), type: 'system', message: 'APEX Studio workspace created with example items.', at: now }],
    settings: { model: process.env.GROQ_MODEL || 'openai/gpt-oss-120b', reasoningEffort: process.env.GROQ_REASONING_EFFORT || 'low', memoryEnabled: false, voiceGender: 'female' },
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
if (!Array.isArray(state.xiaozhiEvents)) state.xiaozhiEvents = [];
if (!Array.isArray(state.xiaozhiMemories)) state.xiaozhiMemories = [];
if (!Array.isArray(state.xiaozhiDevices)) state.xiaozhiDevices = [];
if (!Array.isArray(state.hardware)) state.hardware = structuredClone(DEFAULT_HARDWARE);
if (!state.demo || typeof state.demo !== 'object') state.demo = structuredClone(DEFAULT_DEMO);
if (!state.spotify || typeof state.spotify !== 'object') state.spotify = null;
if (!state.settings) state.settings = { model: process.env.GROQ_MODEL || 'openai/gpt-oss-120b', reasoningEffort: 'low', memoryEnabled: false };
if (!state.settings.voice || typeof state.settings.voice !== 'object') state.settings.voice = { ...DEFAULT_VOICE };
if (!['male', 'female'].includes(state.settings.voiceGender)) state.settings.voiceGender = 'female'; // spoken voice: female unless the user asks for male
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

// Full snapshot without the large voice archive (events/memories); safe to modify.
export function getState() {
  const { xiaozhiEvents, xiaozhiMemories, spotify, ...rest } = state;
  return structuredClone(rest);
}

// Read-only live view (no copy). Callers must NOT modify what it returns.
export function readState() {
  return state;
}

// The voice archive (events, memories) is only ever replaced or appended, never edited in
// place, so the draft gets cheap array copies instead of a deep clone of up to 10,000 events.
export function updateState(mutator) {
  const operation = mutationQueue.then(async () => {
    const { xiaozhiEvents, xiaozhiMemories, ...rest } = state;
    const draft = structuredClone(rest);
    draft.xiaozhiEvents = xiaozhiEvents.slice();
    draft.xiaozhiMemories = xiaozhiMemories.slice();
    const result = await mutator(draft);
    state = draft;
    await persist();
    return { state: null, result };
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
