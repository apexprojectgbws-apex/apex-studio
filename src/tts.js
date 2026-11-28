import { spawn } from 'node:child_process';
import { cloudProvider, cloudSynthesize, cloudVoice } from './cloudtts.js';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { config, ROOT } from './config.js';

// Text-to-speech with Piper (runs on this computer, works offline).
// scripts/piper_worker.py stays running in the background so each voice model is loaded once.
// The browser posts the sentence to POST /api/tts and gets a WAV file back to play.

const WORKER_SCRIPT = path.join(ROOT, 'scripts', 'piper_worker.py');
const MAX_CHARS = 600;
const START_TIMEOUT_MS = 60000; // the first start imports Piper and can be slow
const SPEAK_TIMEOUT_MS = 45000;

const fail = (message, status = 503) => Object.assign(new Error(message), { status });

let worker = null;
let queue = Promise.resolve(); // one sentence at a time

// Where voice files are looked for: models/piper first, then the usual places in the APEX project folders
// (for example apex/backend/models/piper from the first APEX backend), so existing downloads are found automatically.
const SEARCH_DIRS = (() => {
  const dirs = [config.piperModelsDir];
  let folder = ROOT;
  for (let level = 0; level < 6; level += 1) {
    dirs.push(
      path.join(folder, 'models', 'piper'), path.join(folder, 'apex', 'backend', 'models', 'piper'),
      path.join(folder, 'backend', 'models', 'piper'), path.join(folder, 'models'), path.join(folder, 'piper'),
    );
    // Also look inside the folders next to this one, e.g. "D:\\Users\\Public\\APEX - An AI voice assistant\\apex\\backend\\models\\piper".
    try {
      for (const entry of fs.readdirSync(folder, { withFileTypes: true }).slice(0, 60)) {
        if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name === 'node_modules') continue;
        const child = path.join(folder, entry.name);
        dirs.push(path.join(child, 'apex', 'backend', 'models', 'piper'), path.join(child, 'backend', 'models', 'piper'), path.join(child, 'models', 'piper'));
      }
    } catch { /* unreadable folder */ }
    const parent = path.dirname(folder);
    if (parent === folder) break;
    folder = parent;
  }
  return [...new Set(dirs)];
})();
const voiceCache = new Map(); // name -> { file, at }

// Full path of a voice's .onnx file if both it and its .onnx.json exist in one of the folders, otherwise null.
export function findVoiceFile(name) {
  const cached = voiceCache.get(name);
  if (cached && Date.now() - cached.at < (cached.file ? 30000 : 2000)) return cached.file;
  let file = null;
  for (const dir of SEARCH_DIRS) {
    const model = path.join(dir, `${name}.onnx`);
    try { if (fs.existsSync(model) && fs.existsSync(`${model}.json`) && fs.statSync(model).size > 0) { file = model; break; } } catch { /* unreadable folder */ }
  }
  voiceCache.set(name, { file, at: Date.now() });
  return file;
}
const voiceFilesExist = (voice) => Boolean(findVoiceFile(voice));

// What the one-time voice setup (src/voicesetup.js) is doing right now.
export const setupState = { state: 'idle', message: '' };

// The command that starts Python 3 on this computer (python, py -3 or python3), or null.
export function runCommand(command, args, timeoutMs = 30000) {
  return new Promise((resolve) => {
    let stdout = ''; let stderr = ''; let done = false;
    const finish = (result) => { if (!done) { done = true; clearTimeout(timer); resolve({ stdout, stderr, ...result }); } };
    let child;
    try { child = spawn(command, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PYTHONUTF8: '1' } }); }
    catch (error) { resolve({ code: -1, stdout, stderr, error }); return; }
    const timer = setTimeout(() => { try { child.kill(); } catch { /* gone */ } finish({ code: -2, error: new Error('timed out') }); }, timeoutMs);
    child.stdout.on('data', (chunk) => { stdout = (stdout + chunk.toString('utf8')).slice(-4000); });
    child.stderr.on('data', (chunk) => { stderr = (stderr + chunk.toString('utf8')).slice(-4000); });
    child.on('error', (error) => finish({ code: -1, error }));
    child.on('close', (code) => finish({ code }));
  });
}
let pythonCache = null;
export async function pythonCommand() {
  if (pythonCache?.command) return pythonCache;
  if (pythonCache?.failedAt && Date.now() - pythonCache.failedAt < 60000) return null;
  const explicit = (process.env.PIPER_PYTHON || '').trim();
  const candidates = explicit ? [[explicit]] : process.platform === 'win32' ? [['python'], ['py', '-3'], ['python3']] : [['python3'], ['python']];
  for (const [command, ...prefix] of candidates) {
    const result = await runCommand(command, [...prefix, '-c', 'import sys; print(sys.version_info[0])'], 20000);
    if (result.code === 0 && result.stdout.trim() === '3') { pythonCache = { command, prefix }; return pythonCache; }
  }
  pythonCache = { failedAt: Date.now() };
  return null;
}

// Male is the default. "female" is used after the user asks for it.
export const VOICES = {
  female: { en: config.piperVoice, hi: config.piperHindiVoice },
  male: { en: config.piperMaleVoice, hi: config.piperMaleHindiVoice },
};
export const normalizeGender = (value) => (value === 'female' ? 'female' : 'male');

export function ttsStatus(gender = 'male') {
  const g = normalizeGender(gender);
  const cloud = cloudProvider();
  if (cloud) {
    // A cloud voice (hosted copies): every voice is always available, nothing needs installing.
    return {
      engine: cloud, enabled: config.ttsEnabled, gender: g, ready: config.ttsEnabled, voice: cloudVoice(cloud, g, 'en'),
      hindiReady: config.ttsEnabled, hindiVoice: cloudVoice(cloud, g, 'hi'),
      femaleReady: true, femaleHindiReady: true, maleReady: true, maleHindiReady: true, setup: { ...setupState },
    };
  }
  return {
    engine: 'piper',
    enabled: config.ttsEnabled,
    gender: g,
    // ready = the English voice of the chosen gender (or the other gender as a backup) exists
    ready: config.ttsEnabled && Boolean(resolveVoice('en', g)),
    voice: VOICES[g].en,
    hindiReady: config.ttsEnabled && Boolean(resolveVoice('hi', g)),
    hindiVoice: VOICES[g].hi,
    femaleReady: voiceFilesExist(VOICES.female.en),
    femaleHindiReady: voiceFilesExist(VOICES.female.hi),
    maleReady: voiceFilesExist(VOICES.male.en),
    maleHindiReady: voiceFilesExist(VOICES.male.hi),
    setup: { ...setupState },
  };
}

// The voice of the wanted gender if its files exist, otherwise the other gender, otherwise null.
export function resolveVoice(lang, gender = 'male') {
  const first = normalizeGender(gender);
  const order = [first, first === 'male' ? 'female' : 'male'];
  for (const g of order) {
    const name = VOICES[g][lang === 'hi' ? 'hi' : 'en'];
    if (voiceFilesExist(name)) {
      if (g !== first && !fallbackWarned.has(`${first}-${lang}`)) {
        fallbackWarned.add(`${first}-${lang}`);
        console.warn(`  [APEX] The ${first} ${lang === 'hi' ? 'Hindi' : 'English'} voice (${VOICES[first][lang === 'hi' ? 'hi' : 'en']}) is not installed, so the ${g} voice is being used instead. Restart APEX with internet access so it can download it.`);
      }
      return name;
    }
  }
  return null;
}
const fallbackWarned = new Set();

// Splits the text into sentences and gives each the right language: Devanagari sentences are spoken by
// the Hindi voice, everything else by the English voice, so mixed answers sound right.
export function splitSegments(text) {
  const parts = text.match(/[\s\S]+?(?:[.!?\u0964\u0965]+(?=\s|$)|$)/g) || [text]; // a dot inside 28.5 does not end a sentence
  const segments = [];
  for (const part of parts) {
    const sentence = part.trim();
    if (!sentence) continue;
    const dev = (sentence.match(/[\u0900-\u097F]/g) || []).length;
    const lat = (sentence.match(/[A-Za-z]/g) || []).length;
    const lang = dev === 0 && lat === 0 ? (segments.at(-1)?.lang || 'en') : (dev > 0 && dev >= lat ? 'hi' : 'en');
    const last = segments.at(-1);
    if (last && last.lang === lang) last.text += ` ${sentence}`;
    else segments.push({ lang, text: sentence });
  }
  return segments;
}

function spawnError(error) {
  if (error?.code === 'ENOENT') return fail('Python was not found on this computer.');
  return fail(`Could not start Piper: ${error?.message || 'unknown error'}`);
}

function failAll(w, error) {
  for (const entry of w.pending.values()) entry.reject(error);
  w.pending.clear();
}

function killWorker(w) {
  if (!w || w.dead) return;
  w.dead = true;
  try { w.child?.kill(); } catch { /* already gone */ }
  failAll(w, fail('The Piper helper was stopped.'));
}

function startWorker(py) {
  const w = { child: null, pending: new Map(), buffer: '', tail: '', dead: false, ready: null };
  w.ready = new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(py.command, [...py.prefix, WORKER_SCRIPT, config.piperModelsDir, String(config.piperLengthScale)], {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' },
      });
    } catch (error) {
      w.dead = true;
      reject(spawnError(error));
      return;
    }
    w.child = child;
    child.stdin.on('error', () => { /* the exit handler reports it */ });
    child.on('error', (error) => { w.dead = true; const problem = spawnError(error); reject(problem); failAll(w, problem); });
    child.stderr.on('data', (chunk) => { w.tail = (w.tail + chunk.toString('utf8')).slice(-800); });
    child.stdout.on('data', (chunk) => {
      w.buffer += chunk.toString('utf8');
      let newline;
      while ((newline = w.buffer.indexOf('\n')) >= 0) {
        const line = w.buffer.slice(0, newline).trim();
        w.buffer = w.buffer.slice(newline + 1);
        if (!line) continue;
        let message;
        try { message = JSON.parse(line); } catch { continue; }
        if (message.ready) resolve();
        else if (message.fatal) { w.dead = true; const problem = fail(message.fatal); reject(problem); failAll(w, problem); }
        else if (message.id && w.pending.has(message.id)) {
          const entry = w.pending.get(message.id);
          w.pending.delete(message.id);
          if (message.ok) entry.resolve();
          else entry.reject(fail(`Piper could not speak that: ${message.error || 'unknown error'}`, 500));
        }
      }
    });
    child.on('exit', () => {
      w.dead = true;
      const lastLine = w.tail.trim().split(/\r?\n/).pop();
      const problem = fail(`The Piper helper stopped${lastLine ? `: ${lastLine}` : '.'}`);
      reject(problem);
      failAll(w, problem);
    });
  });
  w.ready.catch(() => { /* reported to whoever is waiting */ });
  return w;
}

async function waitReady(w) {
  let timer;
  try {
    await Promise.race([
      w.ready,
      new Promise((_, reject) => { timer = setTimeout(() => reject(fail('Piper took too long to start.', 504)), START_TIMEOUT_MS); }),
    ]);
  } catch (error) {
    killWorker(w);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function speakOnce(text, gender) {
  if (!config.ttsEnabled) throw fail('Voice replies are switched off (APEX_TTS=false in .env).');
  const cloud = cloudProvider();
  if (cloud) {
    const parts = splitSegments(text).map((item) => ({ text: item.text, lang: item.lang === 'hi' ? 'hi' : 'en' }));
    if (!parts.length) throw fail('There is nothing to say.', 400);
    return cloudSynthesize(cloud, parts, gender);
  }
  const segments = splitSegments(text).map((item) => {
    const voice = resolveVoice(item.lang, gender);
    if (!voice) {
      const wanted = VOICES[normalizeGender(gender)][item.lang === 'hi' ? 'hi' : 'en'];
      throw Object.assign(fail(`The Piper voice "${wanted}" is not installed on the computer that runs APEX yet.`), { voiceMissing: true });
    }
    return { text: item.text, voice, model: findVoiceFile(voice) };
  });
  if (!segments.length) throw fail('There is nothing to say.', 400);
  if (!worker || worker.dead) {
    const py = await pythonCommand();
    if (!py) throw fail('Python was not found on this computer, so the browser voice is used.');
    worker = startWorker(py);
  }
  const w = worker;
  await waitReady(w);

  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'apex-tts-'));
  const out = path.join(dir, 'speech.wav');
  const id = crypto.randomUUID();
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        w.pending.delete(id);
        reject(fail('Piper took too long to speak that.', 504));
        killWorker(w); // start fresh next time
      }, SPEAK_TIMEOUT_MS);
      w.pending.set(id, {
        resolve: () => { clearTimeout(timer); resolve(); },
        reject: (error) => { clearTimeout(timer); reject(error); },
      });
      try { w.child.stdin.write(`${JSON.stringify({ id, segments, out })}\n`); }
      catch (error) { clearTimeout(timer); w.pending.delete(id); reject(fail(`Could not talk to Piper: ${error.message}`)); }
    });
    return await fs.promises.readFile(out);
  } finally {
    fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

// Makes written text easier to speak: removes markdown and links, says symbols as words, and adds the punctuation
// that gives Piper natural pauses.
export function prepareSpeech(rawText) {
  let text = String(rawText ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ' ');
  text = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\[([^\]]+)\]\((?:https?:\/\/)[^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/[*_`#>~|]+/g, ' ')
    .replace(/^\s*[-•·]\s+/gm, ', ')
    .replace(/\p{Extended_Pictographic}|\uFE0F|\u200D/gu, ' ')
    .replace(/₹\s?(\d[\d,.]*)/g, '$1 rupees')
    .replace(/(\d)\s?%/g, '$1 percent')
    .replace(/\s&\s/g, ' and ')
    .replace(/\.{2,}|…/g, ', ')
    .replace(/\s*[\n\r]+\s*/g, '. ')
    .replace(/\s*[–—]\s*/g, ', ')
    .replace(/\(([^)]{1,60})\)/g, ', $1, ')
    .replace(/([.!?\u0964])\s*[.,]+/g, '$1')
    .replace(/,\s*,+/g, ',')
    .replace(/\s+([,.!?\u0964])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  if (text && !/[.!?\u0964]$/.test(text)) text += /[\u0900-\u097F]/.test(text) ? '\u0964' : '.';
  return text;
}

// Returns a Buffer holding a WAV file. gender is "female" or "male" (the default for APEX is male).
export function synthesize(rawText, { gender = 'male' } = {}) {
  const text = prepareSpeech(rawText).slice(0, MAX_CHARS);
  if (!text) return Promise.reject(fail('There is nothing to say.', 400));
  const g = normalizeGender(gender);
  const result = queue.then(() => speakOnce(text, g));
  queue = result.catch(() => {});
  return result;
}

// Loads the voices ahead of time so the first spoken answer is not slow.
export async function warmUpTts(gender = 'male') {
  if (cloudProvider()) return false; // cloud voices need no warm-up (and every call uses allowance)
  const status = ttsStatus(gender);
  if (!status.ready) return false;
  try {
    await synthesize('Hello.', { gender });
    if (status.hindiReady) await synthesize('\u0928\u092e\u0938\u094d\u0924\u0947\u0964', { gender });
    return true;
  } catch (error) { console.warn(`  Piper warm-up failed: ${error.message}`); return false; }
}

export function stopTts() {
  killWorker(worker);
  worker = null;
}
