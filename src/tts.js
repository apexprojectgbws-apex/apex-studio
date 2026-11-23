import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { config, ROOT } from './config.js';

// Text-to-speech with Piper (runs on this computer, works offline).
// scripts/piper_worker.py stays running in the background so each voice model is loaded once.
// The browser posts the sentence to POST /api/tts and gets a WAV file back to play.

const WORKER_SCRIPT = path.join(ROOT, 'scripts', 'piper_worker.py');
const DEVANAGARI = /[ऀ-ॿ]/;
const MAX_CHARS = 600;
const START_TIMEOUT_MS = 60000; // the first start imports Piper and can be slow
const SPEAK_TIMEOUT_MS = 45000;

const fail = (message, status = 503) => Object.assign(new Error(message), { status });

let worker = null;
let queue = Promise.resolve(); // one sentence at a time

const voiceFilesExist = (voice) => {
  const model = path.join(config.piperModelsDir, `${voice}.onnx`);
  return fs.existsSync(model) && fs.existsSync(`${model}.json`);
};

export function ttsStatus() {
  return {
    engine: 'piper',
    enabled: config.ttsEnabled,
    ready: config.ttsEnabled && voiceFilesExist(config.piperVoice),
    voice: config.piperVoice,
    hindiReady: config.ttsEnabled && voiceFilesExist(config.piperHindiVoice),
    hindiVoice: config.piperHindiVoice,
  };
}

function spawnError(error) {
  if (error?.code === 'ENOENT') {
    return fail(`Python was not found ("${config.piperPython}"). Install Python 3.10 or newer and tick "Add python.exe to PATH", or set PIPER_PYTHON in .env.`);
  }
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

function startWorker() {
  const w = { child: null, pending: new Map(), buffer: '', tail: '', dead: false, ready: null };
  w.ready = new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(config.piperPython, [WORKER_SCRIPT, config.piperModelsDir, String(config.piperLengthScale)], {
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

async function speakOnce(text) {
  if (!config.ttsEnabled) throw fail('Voice replies are switched off (APEX_TTS=false in .env).');
  const voice = DEVANAGARI.test(text) ? config.piperHindiVoice : config.piperVoice;
  if (!voiceFilesExist(voice)) {
    throw fail(`The Piper voice "${voice}" was not found. Copy ${voice}.onnx and ${voice}.onnx.json into the models/piper folder of APEX Studio.`);
  }
  if (!worker || worker.dead) worker = startWorker();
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
      try { w.child.stdin.write(`${JSON.stringify({ id, text, voice, out })}\n`); }
      catch (error) { clearTimeout(timer); w.pending.delete(id); reject(fail(`Could not talk to Piper: ${error.message}`)); }
    });
    return await fs.promises.readFile(out);
  } finally {
    fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

// Returns a Buffer holding a WAV file.
export function synthesize(rawText) {
  const text = String(rawText ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_CHARS);
  if (!text) return Promise.reject(fail('There is nothing to say.', 400));
  const result = queue.then(() => speakOnce(text));
  queue = result.catch(() => {});
  return result;
}

// Loads the English voice ahead of time so the first spoken answer is not slow.
export async function warmUpTts() {
  if (!ttsStatus().ready) return false;
  try { await synthesize('Hello.'); return true; }
  catch (error) { console.warn(`  Piper warm-up failed: ${error.message}`); return false; }
}

export function stopTts() {
  killWorker(worker);
  worker = null;
}
