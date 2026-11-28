import fs from 'node:fs';
import { cloudProvider } from './cloudtts.js';
import path from 'node:path';
import { config } from './config.js';
import { VOICES, findVoiceFile, pythonCommand, runCommand, setupState } from './tts.js';

// One-time voice setup that runs by itself in the background, so nobody has to copy files by hand:
//  1. makes sure Python has Piper (pip install piper-tts) and
//  2. downloads the four voice files (English + Hindi, female + male) into models/piper.
// Nothing here ever throws or shows an error to the user: until the voices are ready, replies use the browser voice.

const BASE_URL = () => (process.env.PIPER_VOICES_BASE_URL || 'https://huggingface.co/rhasspy/piper-voices/resolve/main').replace(/\/+$/, '');
const MIN_BYTES = () => Number.parseInt(process.env.PIPER_VOICE_MIN_BYTES || '', 10) || 10_000_000;
const RETRY_GAP_MS = 5 * 60 * 1000;

let running = null;
let lastRun = 0;

const enabled = () => config.ttsEnabled && !config.hosted && !cloudProvider() && process.env.APEX_AUTO_VOICES !== 'false';
const log = (text) => console.log(`  [voices] ${text}`);

// "en_US-lessac-medium" -> "en/en_US/lessac/medium/en_US-lessac-medium"
export function voicePath(name) {
  const match = /^([a-z]{2,3})_([A-Z]{2})-(.+)-(x_low|low|medium|high)$/.exec(name);
  if (!match) return null;
  return `${match[1]}/${match[1]}_${match[2]}/${match[3]}/${match[4]}/${name}`;
}

async function download(url, target, minBytes, validate) {
  const part = `${target}.part`;
  const response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(20 * 60 * 1000) });
  if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
  const out = fs.createWriteStream(part);
  let size = 0;
  try {
    for await (const chunk of response.body) {
      size += chunk.length;
      if (!out.write(chunk)) await new Promise((resolve) => out.once('drain', resolve));
    }
    await new Promise((resolve, reject) => { out.end((error) => (error ? reject(error) : resolve())); });
    if (size < minBytes) throw new Error('the download was incomplete');
    if (validate) validate(part);
    fs.renameSync(part, target);
  } catch (error) {
    out.destroy();
    try { fs.rmSync(part, { force: true }); } catch { /* ignore */ }
    throw error;
  }
}

async function installVoice(name) {
  const rel = voicePath(name);
  if (!rel) throw new Error(`unknown voice name ${name}`);
  fs.mkdirSync(config.piperModelsDir, { recursive: true });
  const model = path.join(config.piperModelsDir, `${name}.onnx`);
  const json = `${model}.json`;
  if (!fs.existsSync(json)) {
    await download(`${BASE_URL()}/${rel}.onnx.json`, json, 2, (file) => JSON.parse(fs.readFileSync(file, 'utf8')));
  }
  if (!fs.existsSync(model)) await download(`${BASE_URL()}/${rel}.onnx`, model, MIN_BYTES());
}

async function ensurePiperPackage() {
  const py = await pythonCommand();
  if (!py) { log('Python 3 was not found, so the browser voice stays in use. Install Python from python.org to get the Piper voice.'); return false; }
  const check = () => runCommand(py.command, [...py.prefix, '-c', 'import piper'], 60000);
  if ((await check()).code === 0) return true;
  log('Installing the Piper package (one time, about a minute)...');
  const install = await runCommand(py.command, [...py.prefix, '-m', 'pip', 'install', '--disable-pip-version-check', '--no-input', 'piper-tts'], 15 * 60 * 1000);
  if (install.code !== 0) { log('Could not install Piper automatically (is the internet on?). The browser voice stays in use.'); return false; }
  return (await check()).code === 0;
}

async function runSetup() {
  const order = [VOICES.female.en, VOICES.female.hi, VOICES.male.en, VOICES.male.hi];
  const missing = order.filter((name) => !findVoiceFile(name));
  const packageOk = await ensurePiperPackage();
  if (!missing.length) { setupState.state = packageOk ? 'ready' : 'failed'; setupState.message = ''; return; }
  setupState.state = 'downloading';
  let failed = 0;
  for (const [index, name] of missing.entries()) {
    setupState.message = `Downloading voice ${index + 1} of ${missing.length}`;
    log(`${setupState.message}: ${name} (about 60 MB)...`);
    try { await installVoice(name); log(`${name} is ready.`); } catch (error) { failed += 1; log(`${name} could not be downloaded (${error.message}). It will be retried later.`); }
  }
  setupState.state = failed ? 'failed' : (packageOk ? 'ready' : 'failed');
  setupState.message = '';
}

// Starts the setup if needed; safe to call many times. Resolves when finished and never rejects.
export function ensureVoices({ force = false } = {}) {
  if (!enabled()) return Promise.resolve();
  if (running) return running;
  if (!force && Date.now() - lastRun < RETRY_GAP_MS && setupState.state !== 'idle') return Promise.resolve();
  lastRun = Date.now();
  running = runSetup()
    .catch((error) => { setupState.state = 'failed'; setupState.message = ''; log(`Voice setup stopped: ${error.message}`); })
    .finally(() => { running = null; });
  return running;
}
