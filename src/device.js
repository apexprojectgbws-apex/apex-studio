// The APEX voice device hub: everything the ESP32 hardware talks to. No third-party voice service is involved.
//
//   device  --(WebSocket /device/ws)-->  this file  -->  Groq speech-to-text -> APEX assistant (web search, tasks...) -> voice
//                                                    -->  YouTube music (src/music.js)
//
// The protocol is documented in docs/DEVICE.md. In short:
//   device -> server  text JSON: hello, listen (start/stop), stop, status, ping        binary: microphone audio (16-bit mono, 16 kHz)
//   server -> device  text JSON: hello_ok, state, text, audio (start/end/stop), volume, notice, error, pong
//                     binary: speaker audio (16-bit mono, 24 kHz), sent in real time with a small lead
import crypto from 'node:crypto';
import { config } from './config.js';
import { readState, updateState, createId } from './store.js';
import { acceptWebSocket } from './wsserver.js';
import { chat } from './assistant.js';
import { transcribeAudio } from './transcribe.js';
import { wrapWav } from './cloudtts.js';
import { prepareMicAudio, isWorthTranscribing, slices, MIC_RATE, OUT_RATE } from './audioutil.js';
import { speechStream, speechStatus, speechToPcm } from './speech.js';
import { openTrack, musicStatus } from './music.js';
import { ffmpegStatus } from './ffmpeg.js';
import { parseDeviceCommand, nextVolume } from './devicecmd.js';

export const PROTOCOL = 1;
const WS_PATH = '/device/ws';
const LOG_LIMIT = 300;
const HELLO_TIMEOUT_MS = 8000;
const MAX_MIC_BYTES = MIC_RATE * 2 * 20;       // 20 seconds of speech at most
const LEAD_MS = 2500;                          // how far ahead of real time audio is sent (the device buffers 8 seconds)
const FRAME_BYTES = 4800;                      // 100 ms of speaker audio
const HISTORY_TURNS = 8;
const HISTORY_KEEP_MS = 30 * 60 * 1000;
const MUSIC_MAX_MS = (Number.parseInt(process.env.APEX_MUSIC_MAX_MIN || '60', 10) || 60) * 60 * 1000;
const clip = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const normalizeKey = (value) => String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const hashOf = (value) => crypto.createHash('sha256').update(String(value)).digest();
const sameKey = (a, b) => crypto.timingSafeEqual(hashOf(normalizeKey(a)), hashOf(normalizeKey(b)));

// ---- Device key ---------------------------------------------------------------------------------------------------------------
// The device proves who it is with a secret key typed into its setup page. APEX_DEVICE_KEY (environment) wins; otherwise a key
// is created once and kept in the data file. Without a valid key the server refuses the device.
const KEY_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export function makeDeviceKey() {
  const bytes = crypto.randomBytes(16);
  const chars = Array.from(bytes, (b) => KEY_ALPHABET[b % KEY_ALPHABET.length]).join('');
  return `${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}-${chars.slice(12, 16)}`;
}
export const deviceKeySource = () => (process.env.APEX_DEVICE_KEY ? 'env' : 'saved');
export function currentDeviceKey() {
  const fromEnv = String(process.env.APEX_DEVICE_KEY || '').trim();
  return fromEnv || String(readState().dvKey || '');
}
export async function ensureDeviceKey() {
  if (currentDeviceKey()) return;
  await updateState((draft) => { if (!draft.dvKey) draft.dvKey = makeDeviceKey(); });
}
export async function rotateDeviceKey() {
  if (process.env.APEX_DEVICE_KEY) throw Object.assign(new Error('The key is set by APEX_DEVICE_KEY in your environment settings. Change it there.'), { status: 400 });
  await updateState((draft) => { draft.dvKey = makeDeviceKey(); });
  for (const session of sessions.values()) session.kick('The device key was changed.');
  return currentDeviceKey();
}

// ---- Log and metrics ---------------------------------------------------------------------------------------------------------
export async function recordEvent(event) {
  const item = { id: createId(), at: new Date().toISOString(), ...event };
  await updateState((draft) => {
    if (!Array.isArray(draft.dvLog)) draft.dvLog = [];
    draft.dvLog.unshift(item);
    draft.dvLog = draft.dvLog.slice(0, LOG_LIMIT);
  });
  return item;
}
const note = (event) => { void recordEvent(event).catch(() => {}); };

export function deviceMetrics(log = readState().dvLog || []) {
  const turns = log.filter((item) => item.kind === 'turn');
  const avg = (key) => { const list = turns.map((item) => Number(item[key])).filter((v) => Number.isFinite(v) && v > 0); return list.length ? Math.round(list.reduce((a, b) => a + b, 0) / list.length) : 0; };
  const day = Date.now() - 24 * 3600 * 1000;
  return {
    turns: turns.length, turnsLast24h: turns.filter((item) => Date.parse(item.at) >= day).length,
    errors: log.filter((item) => item.kind === 'error' || item.ok === false).length,
    avgSttMs: avg('sttMs'), avgAiMs: avg('aiMs'), avgFirstAudioMs: avg('firstAudioMs'),
    songs: log.filter((item) => item.kind === 'music' && item.ok !== false).length,
  };
}

// ---- Sessions ----------------------------------------------------------------------------------------------------------------
const sessions = new Map();   // device id -> Session (connected right now)
const recent = new Map();     // device id -> { id, name, fw, lastSeenAt, ip } of devices that were connected before
const histories = new Map();  // device id -> { at, messages }
const failedByIp = new Map(); // ip -> { count, until }
let totalConnections = 0;

class Session {
  constructor(conn, ip) {
    this.conn = conn; this.ip = ip;
    this.authed = false; this.id = ''; this.name = 'APEX'; this.fw = ''; this.lang = '';
    this.connectedAt = Date.now(); this.lastSeenAt = Date.now();
    this.turn = 0;                // bumped whenever something new starts or the user interrupts; stale work stops itself
    this.listening = false; this.mic = []; this.micBytes = 0;
    this.status = {}; this.state = 'connecting';
    this.helloTimer = setTimeout(() => { if (!this.authed) { this.send({ type: 'error', code: 'hello_timeout', message: 'No hello received.' }); this.conn.close(1008); } }, HELLO_TIMEOUT_MS);
    this.helloTimer.unref?.();
  }

  send(message) { try { return this.conn.isOpen ? this.conn.sendText(JSON.stringify(message)) : false; } catch { return false; } }
  kick(reason) { this.send({ type: 'error', code: 'kicked', message: reason }); this.conn.close(1000); }
  stale(turn) { return turn !== this.turn || !this.conn.isOpen; }
  history() {
    const entry = histories.get(this.id);
    if (!entry || Date.now() - entry.at > HISTORY_KEEP_MS) { const fresh = { at: Date.now(), messages: [] }; histories.set(this.id, fresh); return fresh; }
    entry.at = Date.now();
    return entry;
  }

  // ---- incoming ----
  onText(text) {
    this.lastSeenAt = Date.now();
    let message;
    try { message = JSON.parse(text); } catch { return; }
    if (!message || typeof message !== 'object') return;
    if (!this.authed) { if (message.type === 'hello') this.onHello(message); return; }
    switch (message.type) {
      case 'listen':
        if (message.mode === 'start') this.listenStart();
        else if (message.mode === 'stop') void this.listenStop();
        else if (message.mode === 'cancel') this.listenCancel();
        break;
      case 'stop': this.interrupt(); this.send({ type: 'state', state: 'idle' }); break;
      case 'status': this.status = { rssi: Number(message.rssi) || 0, heap: Number(message.heap) || 0, psram: Number(message.psram) || 0, uptime: Number(message.uptime) || 0, ssid: clip(message.ssid, 40) }; break;
      case 'ping': this.send({ type: 'pong', t: message.t ?? null }); break;
      case 'volume': { const value = Math.round(Number(message.value)); if (Number.isFinite(value)) void setVolume(Math.max(0, Math.min(100, value))); break; }
      default: break;
    }
  }
  onBinary(data) {
    this.lastSeenAt = Date.now();
    if (!this.authed || !this.listening) return;
    const room = MAX_MIC_BYTES - this.micBytes;
    if (room <= 0) return;
    const part = data.length > room ? data.subarray(0, room) : data;
    this.mic.push(Buffer.from(part)); this.micBytes += part.length;
  }
  onClose(reason) {
    clearTimeout(this.helloTimer);
    this.turn += 1;
    if (this.authed && sessions.get(this.id) === this) {
      sessions.delete(this.id);
      const info = recent.get(this.id); if (info) info.lastSeenAt = new Date().toISOString();
      note({ kind: 'connection', device: this.id, text: `Disconnected: ${clip(reason, 100)}` });
    }
  }

  onHello(message) {
    const ip = this.ip;
    const failed = failedByIp.get(ip);
    if (failed && failed.until > Date.now() && failed.count >= 8) { this.send({ type: 'error', code: 'rate_limited', message: 'Too many wrong keys. Wait ten minutes.' }); this.conn.close(1008); return; }
    const key = currentDeviceKey();
    if (!key || !sameKey(message.key, key)) {
      const entry = failed && failed.until > Date.now() ? failed : { count: 0, until: Date.now() + 10 * 60 * 1000 };
      entry.count += 1; failedByIp.set(ip, entry);
      if (failedByIp.size > 500) failedByIp.delete(failedByIp.keys().next().value);
      this.send({ type: 'error', code: 'bad_key', message: 'The device key is wrong. Copy it from APEX Studio, Voice device page.' });
      note({ kind: 'error', text: 'A device was refused: wrong device key.', device: clip(message.id, 40) });
      this.conn.close(1008);
      return;
    }
    failedByIp.delete(ip);
    const id = clip(message.id, 40).replace(/[^\w.:-]/g, '') || `dev-${crypto.randomBytes(3).toString('hex')}`;
    const old = sessions.get(id);
    if (old && old !== this) { old.send({ type: 'error', code: 'replaced', message: 'Another connection took over.' }); old.conn.close(1000); old.turn += 1; sessions.delete(id); }
    clearTimeout(this.helloTimer);
    this.authed = true; this.id = id; this.name = clip(message.name, 40) || 'APEX'; this.fw = clip(message.fw, 20);
    this.lang = /^(?:en|hi)$/.test(String(message.lang || '')) ? message.lang : '';
    this.state = 'idle'; totalConnections += 1;
    sessions.set(id, this);
    recent.set(id, { id, name: this.name, fw: this.fw, ip, lastSeenAt: new Date().toISOString() });
    const volume = volumeNow();
    this.send({ type: 'hello_ok', protocol: PROTOCOL, session: createId().slice(0, 8), volume, micRate: MIC_RATE, outRate: OUT_RATE, maxListenMs: MAX_MIC_BYTES / (MIC_RATE * 2) * 1000, voiceReady: speechStatus().usable });
    note({ kind: 'connection', device: id, text: `Connected: ${this.name}${this.fw ? ` (firmware ${this.fw})` : ''}` });
  }

  // ---- microphone ----
  listenStart() {
    this.interrupt();
    this.listening = true; this.mic = []; this.micBytes = 0; this.state = 'listening';
  }
  listenCancel() { this.listening = false; this.mic = []; this.micBytes = 0; this.state = 'idle'; }
  async listenStop() {
    if (!this.listening) return;
    this.listening = false;
    const pcm = Buffer.concat(this.mic); this.mic = []; this.micBytes = 0;
    const turn = ++this.turn;
    try { await this.handleUtterance(pcm, turn); }
    catch (error) {
      if (this.stale(turn)) return;
      console.error('[APEX] device turn failed:', error.message);
      note({ kind: 'error', device: this.id, text: clip(error.message, 200) });
      await this.speakSafely(this.friendlyError(error), turn);
    } finally { if (!this.stale(turn)) { this.state = 'idle'; this.send({ type: 'state', state: 'idle' }); } }
  }
  friendlyError(error) {
    const status = Number(error?.status);
    const text = String(error?.message || '');
    if (status === 429) return 'I am a little busy right now. Please try again in a minute.';
    if (/needs the Groq API key|API key/i.test(text)) return 'My AI key is missing. Please add it in APEX Studio.';
    if (status === 400 || status === 415) return 'Sorry, I could not understand that recording.';
    return 'Sorry, something went wrong. Please try again.';
  }

  interrupt() { this.turn += 1; this.state = 'idle'; this.send({ type: 'audio', mode: 'stop' }); }

  async handleUtterance(pcm, turn) {
    const started = Date.now();
    const info = prepareMicAudio(pcm);
    if (!isWorthTranscribing(info)) { this.send({ type: 'notice', level: 'info', code: 'nospeech', text: "I didn't hear anything." }); return; }
    this.state = 'thinking'; this.send({ type: 'state', state: 'thinking' });
    const heard = await transcribeAudio({ audio: wrapWav(info.pcm, MIC_RATE), contentType: 'audio/wav', language: this.lang });
    const sttMs = Date.now() - started;
    if (this.stale(turn)) return;
    const said = clip(heard.text, 400);
    if (!said || !/[\p{L}\p{N}]/u.test(said)) { this.send({ type: 'notice', level: 'info', code: 'nospeech', text: "I didn't catch that." }); await this.speakSafely(heard.language === 'hindi' ? 'माफ़ कीजिए, मैं समझ नहीं पाया।' : "Sorry, I didn't catch that.", turn); return; }
    this.send({ type: 'text', role: 'user', text: said });

    const command = parseDeviceCommand(said);
    if (command?.kind === 'stop') { this.send({ type: 'state', state: 'idle' }); note({ kind: 'turn', device: this.id, user: said, assistant: '(stopped)', sttMs, ok: true }); return; }
    if (command?.kind === 'volume') {
      const value = nextVolume(volumeNow(), command);
      await setVolume(value);
      this.send({ type: 'volume', value });
      const reply = value === 0 ? 'Muted.' : `Volume ${value} percent.`;
      this.send({ type: 'text', role: 'assistant', text: reply });
      await this.speak(reply, turn, { sttMs, said });
      return;
    }
    if (command?.kind === 'play') { await this.playMusic(command.query, turn, { sttMs, said, announce: true }); return; }

    const memory = this.history();
    memory.messages.push({ role: 'user', content: said });
    memory.messages = memory.messages.slice(-HISTORY_TURNS * 2);
    const aiStarted = Date.now();
    let answer;
    try { answer = await chat({ messages: memory.messages, settings: readState().settings, voice: true, language: this.lang }); }
    catch (error) { memory.messages.pop(); throw error; }
    const aiMs = Date.now() - aiStarted;
    if (this.stale(turn)) return;
    const reply = clip(answer.text, 1200) || 'I have nothing to say about that.';
    memory.messages.push({ role: 'assistant', content: reply });
    this.send({ type: 'text', role: 'assistant', text: reply });
    const play = (answer.actions || []).find((action) => action.type === 'play_music');
    if (play) { await this.playMusic(play.query, turn, { sttMs, aiMs, said, introText: reply }); return; }
    await this.speak(reply, turn, { sttMs, aiMs, said });
  }

  // ---- speaker ----
  // Sends audio to the device in real time. `source` yields Buffers of 16-bit mono 24 kHz audio. Returns false if interrupted.
  async pushAudio(source, turn, { kind = 'speech', title = '', maxMs = 0, onFirst, announceStart = true } = {}) {
    if (announceStart) this.send({ type: 'audio', mode: 'start', kind, title: clip(title, 80), rate: OUT_RATE });
    this.state = kind === 'music' ? 'playing' : 'speaking';
    let anchor = Date.now(); let sentMs = 0; let first = true;
    for await (const piece of source) {
      for (const frame of slices(piece, FRAME_BYTES)) {
        if (this.stale(turn)) return false;
        const now = Date.now();
        if (sentMs < now - anchor) anchor = now - sentMs;             // we were slower than real time: the device already has less buffered
        const ahead = sentMs - (now - anchor);
        if (ahead > LEAD_MS) { await sleep(ahead - LEAD_MS); if (this.stale(turn)) return false; }
        if (!this.conn.sendBinary(frame)) {
          await Promise.race([this.conn.drained(), sleep(4000)]);
          if (this.conn.queuedBytes > 1024 * 1024) { this.conn.terminate(); return false; } // the device stopped reading
        }
        sentMs += (frame.length / 2 / OUT_RATE) * 1000;
        if (first) { first = false; onFirst?.(); }
        if (maxMs && sentMs > maxMs) { this.send({ type: 'audio', mode: 'end', kind }); return true; }
      }
    }
    if (this.stale(turn)) return false;
    this.send({ type: 'audio', mode: 'end', kind });
    return true;
  }

  async speak(text, turn, meta = {}) {
    const began = Date.now();
    let firstAudioMs = 0;
    let ok = true; let failure = '';
    try {
      const stream = speechStream(text, { gender: readState().settings.voiceGender === 'female' ? 'female' : 'male' });
      await this.pushAudio(stream, turn, { kind: 'speech', onFirst: () => { firstAudioMs = Date.now() - began; } });
    } catch (error) {
      ok = false; failure = error.message;
      // If some of the answer was already played, let it finish; otherwise just tell the device that nothing is coming.
      this.send({ type: 'audio', mode: firstAudioMs ? 'end' : 'stop', kind: 'speech' });
      this.send({ type: 'notice', level: 'error', code: 'tts', text: clip(error.message, 160) });
    }
    if (meta.said !== undefined) note({ kind: 'turn', device: this.id, user: meta.said, assistant: clip(text, 400), sttMs: meta.sttMs, aiMs: meta.aiMs, firstAudioMs, ok, ...(failure ? { error: clip(failure, 200) } : {}) });
    return ok;
  }
  async speakSafely(text, turn) { try { await this.speak(text, turn); } catch { /* the notice was already sent */ } }

  async playMusic(query, turn, { sttMs, aiMs, said, announce = false, introText = '' } = {}) {
    const opening = openTrack(query);
    opening.catch(() => {});
    const intro = introText || (announce ? `Okay, playing ${clip(query, 60)}.` : '');
    if (announce) this.send({ type: 'text', role: 'assistant', text: intro });
    if (intro) await this.speak(intro, turn, said !== undefined ? { sttMs, aiMs, said } : {});
    if (this.stale(turn)) { opening.then((track) => track.stop()).catch(() => {}); return; }
    let track;
    try { track = await opening; }
    catch (error) {
      note({ kind: 'music', device: this.id, ok: false, text: clip(query, 80), error: clip(error.message, 200) });
      this.send({ type: 'notice', level: 'error', code: 'music', text: clip(error.message, 160) });
      await this.speakSafely(error.status === 503 ? 'Music is not set up on the server yet.' : "Sorry, I couldn't play that song.", turn);
      return;
    }
    if (this.stale(turn)) { track.stop(); return; }
    this.send({ type: 'text', role: 'assistant', text: `Now playing: ${clip(track.title, 80)}` });
    note({ kind: 'music', device: this.id, ok: true, text: clip(track.title, 100), channel: clip(track.channel, 60), query: clip(query, 80) });
    try { await this.pushAudio(track.chunks, turn, { kind: 'music', title: track.title, maxMs: MUSIC_MAX_MS }); }
    catch (error) {
      if (!this.stale(turn)) { note({ kind: 'music', device: this.id, ok: false, text: clip(track.title, 100), error: clip(error.message, 200) }); this.send({ type: 'audio', mode: 'stop' }); this.send({ type: 'notice', level: 'error', code: 'music', text: clip(error.message, 160) }); }
    } finally { track.stop(); }
  }

  // ---- commands sent from APEX Studio ----
  async remoteSay(text) { this.interrupt(); const turn = this.turn; this.send({ type: 'text', role: 'assistant', text: clip(text, 300) }); await this.speak(text, turn); if (!this.stale(turn)) this.send({ type: 'state', state: 'idle' }); }
  async remotePlay(query) { this.interrupt(); const turn = this.turn; await this.playMusic(query, turn, { announce: true }); }
  remoteStop() { this.interrupt(); this.send({ type: 'state', state: 'idle' }); }
  remoteVolume(value) { this.send({ type: 'volume', value }); }
}

// ---- Volume (one value for the whole system, kept in the data file) ----------------------------------------------------------
export const volumeNow = () => { const v = Number(readState().dvVolume); return Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : 70; };
async function setVolume(value) { await updateState((draft) => { draft.dvVolume = value; }); for (const session of sessions.values()) session.remoteVolume(value); }

// ---- WebSocket entry --------------------------------------------------------------------------------------------------------
const requestIp = (request) => String(request.headers['x-forwarded-for'] || request.socket.remoteAddress || '').split(',')[0].trim() || 'unknown';

export function isDeviceUpgrade(request) {
  try { return new URL(request.url || '/', 'http://x').pathname === WS_PATH; } catch { return false; }
}
export function handleDeviceUpgrade(request, socket, head) {
  if (!isDeviceUpgrade(request)) { socket.destroy(); return; }
  const ip = requestIp(request);
  let session = null;
  const conn = acceptWebSocket(request, socket, head, {
    onText: (text) => session?.onText(text),
    onBinary: (data) => session?.onBinary(data),
    onClose: (reason) => session?.onClose(reason),
    maxBytes: 256 * 1024,
  });
  if (!conn) return;
  session = new Session(conn, ip);
}

// ---- Status for the Studio page ---------------------------------------------------------------------------------------------
export function publicWsUrl(request) {
  const host = String(request?.headers?.['x-forwarded-host'] || request?.headers?.host || '').split(',')[0].trim();
  const proto = String(request?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim();
  const secure = proto ? proto === 'https' : Boolean(config.hosted);
  const envUrl = String(process.env.APEX_PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '').trim().replace(/\/+$/, '');
  if (envUrl) return `${envUrl.replace(/^http/i, 'ws')}${WS_PATH}`;
  return host ? `${secure ? 'wss' : 'ws'}://${host}${WS_PATH}` : '';
}
const maskKey = (key) => (key ? `${key.slice(0, 4)}-••••-••••-${key.slice(-4)}` : '');

function describe(session) {
  return { id: session.id, name: session.name, fw: session.fw, ip: session.ip, state: session.state, online: true, connectedAt: new Date(session.connectedAt).toISOString(), lastSeenAt: new Date(session.lastSeenAt).toISOString(), ...session.status };
}
export function deviceStatus(request) {
  const online = [...sessions.values()].map(describe);
  const offline = [...recent.values()].filter((item) => !sessions.has(item.id)).map((item) => ({ ...item, online: false }));
  return {
    key: maskKey(currentDeviceKey()), keySource: deviceKeySource(), wsUrl: publicWsUrl(request), protocol: PROTOCOL,
    devices: [...online, ...offline], onlineCount: online.length, totalConnections,
    speech: speechStatus(), music: musicStatus(), ffmpeg: ffmpegStatus(), volume: volumeNow(),
    ai: Boolean(config.apiKey), hosted: Boolean(config.hosted), keepAwake: Boolean(keepTimer), metrics: deviceMetrics(),
  };
}

// ---- Keep a free Render instance awake ---------------------------------------------------------------------------------------
let keepTimer = null;
const publicUrl = () => String(process.env.APEX_PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '').trim().replace(/\/$/, '');
export function startKeepAlive() {
  clearInterval(keepTimer); keepTimer = null;
  if (!config.hosted || !publicUrl() || process.env.APEX_KEEP_AWAKE === 'false') return false;
  keepTimer = setInterval(() => { fetch(`${publicUrl()}/healthz`, { signal: AbortSignal.timeout(15000), headers: { 'User-Agent': 'APEX-Studio-keepalive' } }).catch(() => {}); }, 8 * 60 * 1000);
  keepTimer.unref?.();
  return true;
}

// ---- API (signed in) -----------------------------------------------------------------------------------------------------------
function pickSession(id) {
  if (id) return sessions.get(String(id));
  return [...sessions.values()][0];
}
export async function handleDeviceApi(request, response, url, h) {
  const { pathname } = url;
  const method = request.method || 'GET';
  if (!pathname.startsWith('/api/device')) return false;
  const send = (status, data) => { h.sendJson(response, status, data); return true; };
  if (method === 'GET' && pathname === '/api/device/status') return send(200, deviceStatus(request));
  if (method === 'GET' && pathname === '/api/device/key') { await ensureDeviceKey(); return send(200, { key: currentDeviceKey(), source: deviceKeySource(), wsUrl: publicWsUrl(request) }); }
  if (method === 'POST' && pathname === '/api/device/key/rotate') {
    try { return send(200, { key: await rotateDeviceKey(), source: 'saved' }); } catch (error) { return send(error.status || 500, { error: error.message }); }
  }
  if (method === 'GET' && pathname === '/api/device/events') {
    const limit = Math.min(200, Math.max(1, Number.parseInt(url.searchParams.get('limit') || '60', 10) || 60));
    const kind = url.searchParams.get('kind');
    return send(200, { events: (readState().dvLog || []).filter((item) => !kind || item.kind === kind).slice(0, limit) });
  }
  if (method === 'DELETE' && pathname === '/api/device/events') { await updateState((draft) => { draft.dvLog = []; }); return send(200, { success: true }); }
  if (method === 'POST' && pathname === '/api/device/test-speech') {
    const started = Date.now();
    try {
      const pcm = await speechToPcm('Hello! This is APEX. My voice is working.', { gender: readState().settings.voiceGender === 'female' ? 'female' : 'male' });
      return send(200, { ok: true, ms: Date.now() - started, seconds: Math.round((pcm.length / 2 / OUT_RATE) * 10) / 10, speech: speechStatus() });
    } catch (error) { return send(200, { ok: false, error: error.message, speech: speechStatus() }); }
  }
  if (method === 'POST' && pathname === '/api/device/test-music') {
    const body = await h.readJson(request);
    const started = Date.now();
    try {
      const track = await openTrack(String(body?.query || 'Kesariya').slice(0, 100));
      let got = 0;
      for await (const piece of track.chunks) { got += piece.length; if (got > 48000) break; }
      track.stop();
      return send(200, { ok: got > 0, title: track.title, ms: Date.now() - started });
    } catch (error) { return send(200, { ok: false, error: error.message, music: musicStatus() }); }
  }
  if (method === 'POST' && pathname === '/api/device/command') {
    const body = await h.readJson(request);
    const session = pickSession(body?.device);
    if (!session) return send(409, { error: 'No device is connected right now.' });
    const cmd = String(body?.command || '');
    if (cmd === 'say') { const text = clip(body.text, 300); if (!text) return send(400, { error: 'Type what the device should say.' }); void session.remoteSay(text).catch(() => {}); return send(200, { success: true }); }
    if (cmd === 'play') { const query = clip(body.query, 100); if (query.length < 2) return send(400, { error: 'Type a song or artist.' }); void session.remotePlay(query).catch(() => {}); return send(200, { success: true }); }
    if (cmd === 'stop') { session.remoteStop(); return send(200, { success: true }); }
    if (cmd === 'volume') { const value = Math.max(0, Math.min(100, Math.round(Number(body.value)))); if (!Number.isFinite(value)) return send(400, { error: 'Volume must be a number from 0 to 100.' }); await setVolume(value); return send(200, { success: true, volume: value }); }
    return send(400, { error: 'Unknown command.' });
  }
  return send(404, { error: 'Device route not found.' });
}
