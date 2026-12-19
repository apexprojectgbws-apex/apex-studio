// The spoken voice of the APEX hardware device (text -> 24 kHz raw audio that the speaker plays).
//
// Several voices are tried in this order until one works (change the order with APEX_DEVICE_TTS=cloud,edge,gtts,espeak):
//   cloud   a Google / Azure / ElevenLabs voice, only when its key is set in .env (docs/CLOUD_VOICE.md)
//   edge    Microsoft's free neural voices (no key, no account). Needs ffmpeg.
//   gtts    Google Translate's free voice (no key, one female voice). Needs ffmpeg.
//   espeak  the offline robot voice, only when espeak-ng is installed on this computer (works without internet or ffmpeg)
// A voice that keeps failing is skipped for two minutes, so a broken one never slows every answer down.
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { config } from './config.js';
import { cloudProvider, cloudSynthesize, readWav } from './cloudtts.js';
import { prepareSpeech } from './tts.js';
import { openWebSocket } from './wsclient.js';
import { decodeToPcm, ffmpegStatus, NO_FFMPEG } from './ffmpeg.js';
import { OUT_RATE, resampleLinear } from './audioutil.js';

const env = (name) => String(process.env[name] || '').trim();
const fail = (message, status = 502) => Object.assign(new Error(message), { status });
const DEVANAGARI = /[ऀ-ॿ]/g;
const LATIN = /[A-Za-z]/g;
const MAX_PIECE = 170;       // Google's free voice accepts about 200 characters at a time
const SKIP_AFTER_FAILS = 2;
const SKIP_FOR_MS = 120000;

// ---- Text -> pieces -----------------------------------------------------------------------------------------------------
export function pieceLang(text) {
  const dev = (text.match(DEVANAGARI) || []).length;
  const lat = (text.match(LATIN) || []).length;
  return dev > 0 && dev >= lat ? 'hi' : 'en';
}

// Short sentences are joined (fewer requests, smoother speech), long ones are cut at a comma or a space.
export function splitForSpeech(rawText) {
  const text = prepareSpeech(rawText).slice(0, 900);
  if (!text) return [];
  const sentences = text.match(/[^.!?।॥]+(?:[.!?।॥]+|$)/g) || [text];
  const pieces = [];
  const push = (value) => { const clean = value.trim(); if (clean && /[\p{L}\p{N}]/u.test(clean)) pieces.push(clean); };
  let current = '';
  for (const sentence of sentences) {
    let rest = sentence.trim();
    if (!rest) continue;
    while (rest.length > MAX_PIECE) {
      let cut = rest.lastIndexOf(',', MAX_PIECE);
      if (cut < 40) cut = rest.lastIndexOf(' ', MAX_PIECE);
      if (cut < 20) cut = MAX_PIECE;
      if (current) { push(current); current = ''; }
      push(rest.slice(0, cut + 1));
      rest = rest.slice(cut + 1).trim();
    }
    if (!rest) continue;
    // The first sentence goes out on its own, so the speaker starts sooner while the rest is being made.
    if (!pieces.length && !current && rest.length >= 12) { push(rest); continue; }
    if (current && (current.length + rest.length + 1 > MAX_PIECE || pieceLang(current) !== pieceLang(rest))) { push(current); current = rest; }
    else current = current ? `${current} ${rest}` : rest;
  }
  push(current);
  return pieces.map((piece) => ({ text: piece, lang: pieceLang(piece) }));
}

// ---- Voice names ----------------------------------------------------------------------------------------------------------
const EDGE_VOICES = { female: { en: 'en-US-AriaNeural', hi: 'hi-IN-SwaraNeural' }, male: { en: 'en-US-GuyNeural', hi: 'hi-IN-MadhurNeural' } };
export function edgeVoice(gender, lang) {
  const g = gender === 'male' ? 'male' : 'female';
  const l = lang === 'hi' ? 'hi' : 'en';
  return env(`EDGE_TTS_VOICE_${g.toUpperCase()}_${l.toUpperCase()}`) || EDGE_VOICES[g][l];
}

// ---- Microsoft Edge voices (free read-aloud service) ------------------------------------------------------------------
const EDGE_TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4';
const EDGE_URL = () => env('EDGE_TTS_URL') || 'wss://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1';
const edgeChromium = () => env('EDGE_TTS_CHROMIUM') || '143.0.3650.75';
let clockSkewSeconds = 0;

// The service wants a token made from the current time (rounded to 5 minutes) and a fixed secret.
export function edgeSecMsGec(nowMs = Date.now(), skewSeconds = 0) {
  let ticks = Math.floor(nowMs / 1000 + skewSeconds) + 11644473600;
  ticks -= ticks % 300;
  return crypto.createHash('sha256').update(`${BigInt(ticks) * 10000000n}${EDGE_TOKEN}`, 'ascii').digest('hex').toUpperCase();
}
const xmlEscape = (text) => text.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
const edgeStamp = () => `${new Date().toUTCString().replace(/^(\w+), (\d+) (\w+) (\d+) ([\d:]+) GMT$/, '$1 $3 $2 $4 $5')} GMT+0000 (Coordinated Universal Time)`;

export function edgeSsml(text, voice, lang) {
  return `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='${lang === 'hi' ? 'hi-IN' : 'en-US'}'><voice name='${voice}'><prosody pitch='+0Hz' rate='+0%' volume='+0%'>${xmlEscape(text)}</prosody></voice></speak>`;
}

async function edgeFetchMp3(text, lang, gender, retried = false) {
  const major = edgeChromium().split('.')[0];
  const url = `${EDGE_URL()}?TrustedClientToken=${EDGE_TOKEN}&Sec-MS-GEC=${edgeSecMsGec(Date.now(), clockSkewSeconds)}&Sec-MS-GEC-Version=1-${edgeChromium()}&ConnectionId=${crypto.randomUUID().replace(/-/g, '')}`;
  const headers = {
    Pragma: 'no-cache', 'Cache-Control': 'no-cache', Origin: 'chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold',
    'Accept-Language': 'en-US,en;q=0.9', Cookie: `muid=${crypto.randomBytes(16).toString('hex').toUpperCase()};`,
    'User-Agent': `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36 Edg/${major}.0.0.0`,
  };
  const audio = [];
  let finished; let failed; let socket; let timer;
  const done = new Promise((resolve, reject) => { finished = resolve; failed = reject; });
  try {
    socket = await openWebSocket(url, {
      headers, timeoutMs: 9000,
      handlers: {
        onMessage: (message) => { if (/Path:turn\.end/i.test(message)) finished(); },
        onBinary: (data) => {
          if (data.length < 2) return;
          const headLength = data.readUInt16BE(0);
          if (/Path:audio/i.test(data.subarray(2, 2 + headLength).toString('utf8'))) audio.push(data.subarray(2 + headLength));
        },
        onClose: (reason) => failed(new Error(`The Microsoft voice closed the connection (${reason}).`)),
      },
    });
  } catch (error) {
    // A wrong clock makes the service answer 403 with its own time in the Date header: adopt it and try once more.
    if (error.status === 403 && !retried && error.headers?.date) {
      const theirs = Date.parse(error.headers.date);
      if (Number.isFinite(theirs)) { clockSkewSeconds = Math.round((theirs - Date.now()) / 1000); return edgeFetchMp3(text, lang, gender, true); }
    }
    throw error;
  }
  try {
    const stamp = edgeStamp();
    socket.send(`X-Timestamp:${stamp}\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"false"},"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}}\r\n`);
    socket.send(`X-RequestId:${crypto.randomUUID().replace(/-/g, '')}\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:${stamp}Z\r\nPath:ssml\r\n\r\n${edgeSsml(text, edgeVoice(gender, lang), lang)}`);
    timer = setTimeout(() => failed(new Error('The Microsoft voice did not answer in time.')), 15000);
    await done;
  } finally {
    clearTimeout(timer);
    try { socket.close(); } catch { /* already closed */ }
  }
  const mp3 = Buffer.concat(audio);
  if (!mp3.length) throw new Error('The Microsoft voice returned no audio.');
  return mp3;
}

// ---- Google Translate voice (free, no key) ---------------------------------------------------------------------------------
async function gttsFetchMp3(text, lang) {
  const base = env('GTTS_URL') || 'https://translate.google.com/translate_tts';
  const url = `${base}?ie=UTF-8&client=tw-ob&tl=${lang === 'hi' ? 'hi' : 'en'}&q=${encodeURIComponent(text)}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(12000), headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36', Referer: 'https://translate.google.com/' } });
  if (!response.ok) throw new Error(`The Google Translate voice answered HTTP ${response.status}.`);
  const mp3 = Buffer.from(await response.arrayBuffer());
  if (mp3.length < 200) throw new Error('The Google Translate voice returned no audio.');
  return mp3;
}

// ---- eSpeak (offline) ------------------------------------------------------------------------------------------------------
const espeakExe = () => env('ESPEAK_PATH') || 'espeak-ng';
let espeakChecked = null;
function espeakReady() {
  if (espeakChecked && Date.now() - espeakChecked.at < 60000) return espeakChecked.ok;
  let ok = false;
  try { ok = spawnSync(espeakExe(), ['--version'], { timeout: 4000, windowsHide: true }).status === 0; } catch { ok = false; }
  espeakChecked = { at: Date.now(), ok };
  return ok;
}
function espeakPcm(text, lang, gender) {
  return new Promise((resolve, reject) => {
    const voice = `${lang === 'hi' ? 'hi' : 'en-us'}${gender === 'male' ? '' : '+f3'}`;
    let child;
    try { child = spawn(espeakExe(), ['--stdin', '--stdout', '-v', voice, '-s', '158'], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }); }
    catch (error) { reject(error); return; }
    const out = [];
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('eSpeak took too long.')); }, 10000);
    child.on('error', (error) => { clearTimeout(timer); reject(error); });
    child.stdout.on('data', (chunk) => out.push(chunk));
    child.on('close', () => {
      clearTimeout(timer);
      try { const wav = readWav(Buffer.concat(out)); resolve(resampleLinear(wav.pcm, wav.rate, OUT_RATE)); } catch (error) { reject(error); }
    });
    child.stdin.on('error', () => {});
    child.stdin.end(text);
  });
}

// ---- The list of voices ------------------------------------------------------------------------------------------------------
const needFfmpeg = () => { if (!ffmpegStatus().available) throw fail(NO_FFMPEG, 503); };
const PROVIDERS = {
  cloud: {
    label: () => `Cloud voice (${cloudProvider() || 'not set'})`,
    ready: () => Boolean(cloudProvider()) && config.ttsEnabled,
    async run(piece, gender) {
      const wav = await cloudSynthesize(cloudProvider(), [{ text: piece.text, lang: piece.lang }], gender);
      const parsed = readWav(wav);
      return parsed.rate === OUT_RATE ? parsed.pcm : resampleLinear(parsed.pcm, parsed.rate, OUT_RATE);
    },
  },
  edge: {
    label: () => 'Microsoft free voice',
    ready: () => ffmpegStatus().available,
    async run(piece, gender) { needFfmpeg(); return decodeToPcm(await edgeFetchMp3(piece.text, piece.lang, gender)); },
  },
  gtts: {
    label: () => 'Google Translate free voice',
    ready: () => ffmpegStatus().available,
    async run(piece) { needFfmpeg(); return decodeToPcm(await gttsFetchMp3(piece.text, piece.lang)); },
  },
  espeak: {
    label: () => 'eSpeak offline voice',
    ready: () => espeakReady(),
    async run(piece, gender) { return espeakPcm(piece.text, piece.lang, gender); },
  },
};
const order = () => (env('APEX_DEVICE_TTS') || 'cloud,edge,gtts,espeak').toLowerCase().split(/[\s,;]+/).filter((name) => PROVIDERS[name]);
const health = new Map(); // name -> { fails, skipUntil, lastError, lastOkAt, lastMs }
const stat = (name) => { if (!health.has(name)) health.set(name, { fails: 0, skipUntil: 0, lastError: '', lastOkAt: 0, lastMs: 0 }); return health.get(name); };

export function speechStatus() {
  const list = order().map((name) => {
    const provider = PROVIDERS[name]; const info = stat(name);
    let ready = false;
    try { ready = Boolean(provider.ready()); } catch { ready = false; }
    return { id: name, label: provider.label(), ready, skipped: info.skipUntil > Date.now(), lastError: info.lastError, lastOkAt: info.lastOkAt ? new Date(info.lastOkAt).toISOString() : null, lastMs: info.lastMs };
  });
  return { voices: list, usable: list.some((item) => item.ready), ffmpeg: ffmpegStatus().available };
}

// Makes one piece of text into audio with the first voice that works.
export async function synthesizePiece(piece, gender = 'female') {
  const errors = [];
  for (const name of order()) {
    const provider = PROVIDERS[name]; const info = stat(name);
    let ready = false;
    try { ready = Boolean(provider.ready()); } catch { ready = false; }
    if (!ready || info.skipUntil > Date.now()) continue;
    const started = Date.now();
    try {
      const pcm = await provider.run(piece, gender);
      if (!pcm || pcm.length < 200) throw new Error('empty audio');
      info.fails = 0; info.lastOkAt = Date.now(); info.lastMs = Date.now() - started; info.lastError = '';
      return pcm;
    } catch (error) {
      info.fails += 1; info.lastError = String(error.message || error).slice(0, 200);
      if (info.fails >= SKIP_AFTER_FAILS) info.skipUntil = Date.now() + SKIP_FOR_MS;
      errors.push(`${name}: ${info.lastError}`);
    }
  }
  throw fail(errors.length ? `No voice could speak: ${errors.join(' | ')}` : `No voice is ready. ${ffmpegStatus().available ? 'Set a cloud voice key or install espeak-ng.' : NO_FFMPEG}`, 503);
}

// Yields the spoken audio piece by piece; while one piece plays on the device the next one is already being made.
export async function* speechStream(text, { gender = 'female' } = {}) {
  const pieces = splitForSpeech(text);
  if (!pieces.length) return;
  // Two pieces ahead are made while the current one plays, so there is no gap between sentences.
  const jobs = [];
  const start = (i) => { if (i < pieces.length && !jobs[i]) { jobs[i] = synthesizePiece(pieces[i], gender); jobs[i].catch(() => {}); } };
  start(0); start(1);
  for (let i = 0; i < pieces.length; i += 1) {
    start(i + 1); start(i + 2);
    yield await jobs[i];
    jobs[i] = null;
  }
}

export async function speechToPcm(text, options) {
  const parts = [];
  for await (const pcm of speechStream(text, options)) parts.push(pcm);
  return Buffer.concat(parts);
}
