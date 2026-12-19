// Music for the APEX hardware device: finds a song on YouTube and turns it into raw 24 kHz audio for the speaker.
//
//   1. Search     YouTube Data API (YOUTUBE_API_KEY, with the key rotation and the saved-search cache of src/extras.js).
//                 Without a key, yt-dlp searches by itself ("ytsearch1:").
//   2. Audio URL  yt-dlp prints the address of the best audio stream. (Optional backup: Piped servers listed in APEX_PIPED_API.)
//   3. Decode     ffmpeg turns that stream into 16-bit mono 24 kHz audio, which the hub sends to the speaker in real time.
//
// Needs: ffmpeg and yt-dlp installed on the computer that runs APEX Studio (the Docker image has both).
// Note: YouTube often refuses requests that come from data-centre addresses (Render and other free hosts). If music fails
// there but works on your own computer, run APEX Studio on your computer or add cookies (docs/DEVICE.md, "Music").
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { config } from './config.js';
import { youtubeSearch } from './extras.js';
import { ffmpegStatus, spawnStreamDecoder, NO_FFMPEG } from './ffmpeg.js';

const env = (name) => String(process.env[name] || '').trim();
// Where the automatic download puts yt-dlp (only used on Linux hosts such as Render when yt-dlp is not installed).
const localYtdlp = () => path.join(config.dataDir, 'bin', 'yt-dlp');
let preferLocal = false;   // true once yt-dlp is missing from the system and the downloaded copy exists
const ytdlpExe = () => env('YTDLP_PATH') || (preferLocal && fs.existsSync(localYtdlp()) ? localYtdlp() : 'yt-dlp');
const fail = (message, status = 502) => Object.assign(new Error(message), { status });
const URL_TTL_MS = 25 * 60 * 1000;
// What YouTube says when it refuses a server (a data-centre address such as Render's): worth trying another way
const YT_REFUSED = /sign in|not a bot|confirm you|HTTP Error 40[0-9]|HTTP Error 429|forbidden|po token|player response|n challenge|nsig|requested format|unable to extract|Precondition/i;

let statusCache = null;
let refreshing = false;
function probeYtdlp() {
  try {
    const run = spawnSync(ytdlpExe(), ['--version'], { timeout: 45000, windowsHide: true, encoding: 'utf8' });
    if (run.status === 0) return { available: true, version: String(run.stdout || '').trim().slice(0, 30) };
  } catch { /* not installed */ }
  return { available: false, version: '' };
}
export function ytdlpStatus(force = false) {
  // A working yt-dlp is remembered for 10 minutes. The Windows .exe needs several seconds just to start, and a check that blocks the
  // server freezes every conversation while it runs, so after the first check an old answer is returned at once and renewed in the background.
  const ttl = statusCache?.value.available ? 600000 : 60000;
  if (statusCache && !force) {
    if (Date.now() - statusCache.at >= ttl && !refreshing) {
      refreshing = true;
      const child = spawn(ytdlpExe(), ['--version'], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
      let out = ''; const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* gone */ } }, 45000);
      child.stdout.on('data', (chunk) => { out += chunk; });
      const done = (ok) => { clearTimeout(timer); refreshing = false; statusCache = { at: Date.now(), value: ok ? { available: true, version: out.trim().slice(0, 30) } : { available: false, version: '' } }; };
      child.on('error', () => done(false));
      child.on('close', (code) => done(code === 0));
    }
    return statusCache.value;
  }
  statusCache = { at: Date.now(), value: probeYtdlp() };
  return statusCache.value;
}

// Linux hosts without yt-dlp (Render's normal Node service, for example): download yt-dlp's stand-alone program once.
// It needs no Python. Set APEX_AUTO_YTDLP=false to switch this off. Windows and Mac: install yt-dlp yourself (winget / brew).
let installing = null;
export function ensureYtdlp({ refresh = false } = {}) {
  if (installing) return installing;
  if (env('YTDLP_PATH') || env('APEX_AUTO_YTDLP').toLowerCase() === 'false' || process.platform !== 'linux') return Promise.resolve(ytdlpStatus());
  const target = localYtdlp();
  const fresh = fs.existsSync(target) && Date.now() - fs.statSync(target).mtimeMs < 3 * 86400000;
  if (!refresh && ytdlpStatus(true).available && !preferLocal) return Promise.resolve(ytdlpStatus());
  if (!refresh && fresh) { preferLocal = true; return Promise.resolve(ytdlpStatus(true)); }
  const file = process.arch === 'arm64' ? 'yt-dlp_linux_aarch64' : 'yt-dlp_linux';
  installing = (async () => {
    try {
      const response = await fetch(`https://github.com/yt-dlp/yt-dlp/releases/latest/download/${file}`, { signal: AbortSignal.timeout(120000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = Buffer.from(await response.arrayBuffer());
      if (data.length < 1000000) throw new Error('the download was too small');
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const temp = `${target}.part`;
      fs.writeFileSync(temp, data, { mode: 0o755 }); fs.renameSync(temp, target);
      const check = spawnSync(target, ['--version'], { timeout: 20000, encoding: 'utf8' });
      if (check.status !== 0) throw new Error('the downloaded yt-dlp does not run on this machine');
      preferLocal = true;
      console.log(`[music] yt-dlp ${String(check.stdout).trim()} downloaded`);
    } catch (error) {
      lastRun.installError = String(error.message || error).slice(0, 200);
      console.warn(`[music] could not download yt-dlp: ${lastRun.installError}`);
    }
    return ytdlpStatus(true);
  })().finally(() => { installing = null; });
  return installing;
}

const lastRun = { ok: null, error: '', at: 0, title: '' };

// YouTube changes often and an old yt-dlp stops working. The Docker image is built once and Render may reuse that old copy, so on
// Linux (the online host) yt-dlp is updated by pip in the background when the server starts. It never delays or breaks the start.
// Turn it off with APEX_AUTO_UPDATE_YTDLP=false.
export function updateYtdlpInBackground() {
  if (process.platform !== 'linux' || env('YTDLP_PATH') || env('APEX_AUTO_UPDATE_YTDLP').toLowerCase() === 'false' || process.env.NODE_ENV !== 'production') return;
  try {
    const home = process.env.HOME || '/home/node';
    const userBin = `${home}/.local/bin`;
    if (!(process.env.PATH || '').split(':').includes(userBin)) process.env.PATH = `${userBin}:${process.env.PATH || ''}`;
    const child = spawn('pip', ['install', '--user', '--break-system-packages', '--no-cache-dir', '-q', '-U', 'yt-dlp'], { stdio: 'ignore', timeout: 120000 });
    child.on('error', () => { /* pip is not installed here: nothing to update */ });
    child.on('close', (code) => { if (code === 0) { statusCache = null; const status = ytdlpStatus(true); if (status.available) console.log(`[music] yt-dlp ${status.version} ready`); } });
  } catch { /* ignore */ }
}
export function musicStatus() {
  const yt = ytdlpStatus();
  const piped = pipedServers().length;
  return {
    ready: ffmpegStatus().available && (yt.available || piped > 0),
    ffmpeg: ffmpegStatus().available, ytdlp: yt.available, ytdlpVersion: yt.version, pipedServers: piped,
    youtubeKey: Boolean(config.youtubeApiKeys?.length), cookies: Boolean(env('YTDLP_COOKIES')),
    lastOk: lastRun.ok, lastError: lastRun.error, fallback: lastRun.fallback || '', installError: lastRun.installError || '', lastTitle: lastRun.title, lastAt: lastRun.at ? new Date(lastRun.at).toISOString() : null,
  };
}

// Runs a program and returns what it printed. Rejects on a non-zero exit or when it takes too long.
// `cancelable(...)` also gives back cancel(), so a slower attempt can be stopped as soon as a faster one has won.
function cancelable(exe, args, timeoutMs) {
  let child = null; let cancelled = false; let finish = () => {};
  const promise = new Promise((resolve, reject) => {
    try { child = spawn(exe, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }); }
    catch (error) { reject(error); return; }
    let out = ''; let err = ''; let done = false;
    finish = (fn, value) => { if (done) return; done = true; clearTimeout(timer); fn(value); };
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* gone */ } finish(reject, new Error('timeout')); }, timeoutMs);
    child.stdout.on('data', (chunk) => { out += chunk; if (out.length > 200000) out = out.slice(-200000); });
    child.stderr.on('data', (chunk) => { err += chunk; if (err.length > 20000) err = err.slice(-20000); });
    child.on('error', (error) => finish(reject, error));
    child.on('close', (code) => { if (cancelled) finish(reject, new Error('cancelled')); else if (code === 0) finish(resolve, out); else finish(reject, new Error(err.trim().split('\n').pop() || `exit ${code}`)); });
  });
  const cancel = () => { cancelled = true; try { child?.kill('SIGKILL'); } catch { /* gone */ } finish(() => {}, undefined); };
  promise.catch(() => {});
  return { promise, cancel };
}
const run = (exe, args, timeoutMs) => cancelable(exe, args, timeoutMs).promise;

// yt-dlp writes the cookie file back when it finishes, but Render's "Secret Files" folder is read-only, so a copy in the temp folder is used.
let cookieCopy = '';
function cookiesFile() {
  const source = env('YTDLP_COOKIES');
  try { fs.accessSync(source, fs.constants.W_OK); return source; } catch { /* read-only or missing: copy it */ }
  try {
    const target = path.join(os.tmpdir(), 'apex-cookies.txt');
    if (!cookieCopy || !fs.existsSync(target)) { fs.copyFileSync(source, target); cookieCopy = target; }
    return target;
  } catch { return source; }
}

function ytdlpArgs(extra) {
  const args = ['--no-warnings', '--no-playlist', '--ignore-config', '--socket-timeout', '15'];
  // Newer yt-dlp needs a JavaScript runtime to read YouTube; Node is always there because APEX itself runs on it.
  if (env('YTDLP_JS_RUNTIME').toLowerCase() !== 'none' && /^\d{4}\.\d{2}\.\d{2}/.test(ytdlpStatus().version) && ytdlpStatus().version >= '2025.11.12') args.push('--js-runtimes', 'node');
  if (env('YTDLP_COOKIES')) args.push('--cookies', cookiesFile());
  if (env('YTDLP_ARGS')) args.push(...env('YTDLP_ARGS').split(/\s+/).filter(Boolean));
  return [...args, ...extra];
}

const pipedServers = () => env('APEX_PIPED_API').split(/[\s,;]+/).filter((item) => /^https?:\/\//i.test(item)).map((item) => item.replace(/\/+$/, ''));

// ---- 1. search --------------------------------------------------------------------------------------------------------------
async function searchTrack(query) {
  let keyError = null;
  if (config.youtubeApiKeys?.length) {
    try {
      const items = await youtubeSearch(query);
      if (items.length) return items[0];
    } catch (error) { keyError = error; }
  }
  if (ytdlpStatus().available) {
    try {
      const text = await run(ytdlpExe(), ytdlpArgs(['--print', '%(id)s\t%(title)s\t%(channel)s', `ytsearch1:${query}`]), 25000);
      const [id, title, channel] = text.trim().split('\n')[0].split('\t');
      if (/^[\w-]{11}$/.test(id || '')) return { id, title: (title || query).slice(0, 140), channel: (channel || '').slice(0, 80) };
    } catch (error) { keyError = keyError || error; }
  }
  throw fail(keyError?.message || `I could not find "${query}" on YouTube.`, keyError?.status || 404);
}

// ---- 2. audio address -------------------------------------------------------------------------------------------------------
// Speed matters here: a person waits for the music to start. The YouTube clients are tried one after the other with a short head
// start each (not one after another with long waits), the first one that answers wins and the rest are stopped.
//   android_vr  first: it needs no JavaScript challenge, so it is the quickest and works on most servers
//   default     after 5 s    tv  after 9 s    ios/web_safari  after 13 s
const urlCache = new Map();
const CLIENTS = [
  { args: ['--extractor-args', 'youtube:player_client=android_vr'], delay: 0 },
  { args: [], delay: 5000 },
  { args: ['--extractor-args', 'youtube:player_client=tv'], delay: 9000 },
  { args: ['--extractor-args', 'youtube:player_client=ios,web_safari'], delay: 13000 },
];
const YT_TOTAL_MS = Number(env('APEX_YT_TIMEOUT_MS')) > 0 ? Number(env('APEX_YT_TIMEOUT_MS')) : 40000;

function youtubeAudioUrl(id) {
  const cancels = new Set();
  const promise = new Promise((resolve, reject) => {
    const errors = []; const launched = new Set(); let pending = CLIENTS.length; let finished = false;
    const end = (fn, value) => { if (finished) return; finished = true; clearTimeout(overall); for (const cancel of cancels) cancel(); fn(value); };
    const overall = setTimeout(() => end(reject, Object.assign(new Error(`timeout; ${errors.join('; ')}`.slice(0, 220)), { errors: errors.concat('timeout') })), YT_TOTAL_MS);
    const launch = (index) => {
      if (finished || launched.has(index)) return;
      launched.add(index);
      const job = cancelable(ytdlpExe(), ytdlpArgs([...CLIENTS[index].args, '-f', 'bestaudio[ext=m4a]/bestaudio/best', '-g', `https://www.youtube.com/watch?v=${id}`]), YT_TOTAL_MS);
      cancels.add(job.cancel);
      job.promise.then((text) => {
        const url = text.trim().split('\n')[0];
        if (!/^https?:\/\//.test(url)) throw new Error('no address');
        end(resolve, url);
      }).catch((error) => {
        if (finished || error.message === 'cancelled') return;
        errors.push(`yt-dlp: ${error.message}`);
        // "Video unavailable", "private", "age restricted" and the like will not change with another client: stop at once.
        if (!YT_REFUSED.test(error.message) && error.message !== 'timeout' && error.message !== 'no address') { end(reject, Object.assign(new Error(errors.join('; ')), { errors, hard: true })); return; }
        pending -= 1;
        if (pending <= 0) { end(reject, Object.assign(new Error(errors.join('; ')), { errors })); return; }
        const next = CLIENTS.findIndex((_, i) => !launched.has(i));
        if (next >= 0) launch(next);   // a refused client does not make the next one wait for its head start
      });
    };
    CLIENTS.forEach((client, index) => { if (index === 0) launch(0); else setTimeout(() => launch(index), client.delay); });
  });
  promise.catch(() => {});
  return { promise, cancel: () => { for (const cancel of cancels) cancel(); } };
}

async function audioUrl(id) {
  const hit = urlCache.get(id);
  if (hit && Date.now() - hit.at < URL_TTL_MS) return hit.url;
  const errors = [];
  let url = '';
  if (ytdlpStatus().available) {
    try { url = await youtubeAudioUrl(id).promise; }
    catch (error) { errors.push(...(error.errors?.length ? error.errors : [`yt-dlp: ${error.message}`])); }
  }
  if (!/^https?:\/\//.test(url)) {
    for (const base of pipedServers()) {
      try {
        const response = await fetch(`${base}/streams/${id}`, { signal: AbortSignal.timeout(8000) });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();
        const best = (data.audioStreams || []).filter((item) => item?.url).sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0))[0];
        if (best) { url = best.url; break; }
      } catch (error) { errors.push(`${base}: ${error.message}`); }
    }
  }
  if (!/^https?:\/\//.test(url)) {
    if (!ytdlpStatus().available && !pipedServers().length) throw fail('Music needs yt-dlp. Put yt-dlp.exe in a folder and set YTDLP_PATH in the .env file (or Windows: winget install yt-dlp.yt-dlp), then restart APEX Studio.', 503);
    const blocked = errors.some((item) => YT_REFUSED.test(item));
    const slow = !blocked && errors.every((item) => /timeout/.test(item));
    throw Object.assign(fail(`${blocked ? 'YouTube is refusing this server (it asks it to sign in). ' : slow ? 'YouTube did not answer in time. ' : 'I could not get the audio from YouTube. '}(${[...new Set(errors)].join('; ').slice(0, 200) || 'no stream'}) See docs/DEVICE.md, Music.`, 502), { youtubeFailed: true });
  }
  urlCache.set(id, { url, at: Date.now() });
  if (urlCache.size > 40) urlCache.delete(urlCache.keys().next().value);
  return url;
}

// ---- 2b. backup source ------------------------------------------------------------------------------------------------------
// When YouTube refuses the server, SoundCloud (searched through yt-dlp too) usually still answers. The song may be another
// upload or version of the title, so it is only used as a backup. Switch it off with APEX_MUSIC_FALLBACK=false.
function soundcloudJob(query) {
  if (env('APEX_MUSIC_FALLBACK').toLowerCase() === 'false' || !ytdlpStatus().available) return null;
  const job = cancelable(ytdlpExe(), ytdlpArgs(['-f', 'bestaudio/best', '--print', '%(title)s\t%(uploader)s', '--print', 'urls', `scsearch1:${query}`]), 40000);
  const promise = job.promise.then((text) => {
    const lines = text.trim().split('\n').map((line) => line.trim()).filter(Boolean);
    const url = lines.find((line) => /^https?:\/\//.test(line));
    if (!url) throw new Error('no SoundCloud result');
    const [title, channel] = (lines[0] || '').split('\t');
    return { id: 'soundcloud', title: String(title || query).slice(0, 140), channel: String(channel || 'SoundCloud').slice(0, 80), source: url };
  });
  promise.catch(() => {});
  return { promise, cancel: job.cancel };
}

// ---- 2c. the quickest way to a playing song --------------------------------------------------------------------------------------
// YouTube (search, then the audio address) and SoundCloud are asked at the same time once YouTube is slow or has recently failed,
// and the first one with a stream wins. A song that was found a short while ago is played at once from memory.
const SC_HEAD_START_MS = 9000;       // SoundCloud joins in when YouTube has not answered after this long
const YT_COOLDOWN_MS = 5 * 60000;    // after a failed YouTube try, go to SoundCloud first for this long
let youtubeBadUntil = 0;
const songCache = new Map();         // query -> { track, source, at }
const SONG_TTL_MS = 20 * 60 * 1000;

async function findStream(text, known) {
  const key = String(text).toLowerCase();
  const hit = songCache.get(key);
  if (hit && Date.now() - hit.at < SONG_TTL_MS) return { ...hit, cached: true };
  let startSc = () => {};
  let scJob = null;
  const scStarted = new Promise((resolve) => { startSc = resolve; });
  const scOutcome = scStarted.then(async () => {
    scJob = soundcloudJob(text);
    if (!scJob) return null;
    const found = await scJob.promise;
    return { track: { id: found.id, title: found.title, channel: found.channel }, source: found.source, via: 'SoundCloud' };
  }).catch(() => null);
  const youtube = (async () => {
    const track = known || await searchTrack(text);
    const source = await audioUrl(track.id);
    return { track, source, via: 'YouTube' };
  })();
  youtube.catch(() => {});
  if (Date.now() < youtubeBadUntil && !env('YTDLP_COOKIES')) startSc();   // YouTube failed a moment ago: do not wait for it again
  const timer = setTimeout(startSc, SC_HEAD_START_MS);                     // YouTube is slow: SoundCloud joins in
  try {
    const outcome = await new Promise((resolve, reject) => {
      let youtubeError = null; let scDone = false; let youtubeSettled = false;
      youtube.then((value) => { youtubeSettled = true; resolve(value); }, (error) => {
        youtubeSettled = true;
        youtubeError = error;
        if (error.status === 400) { reject(error); return; }               // "tell me which song": SoundCloud cannot help
        youtubeBadUntil = Date.now() + YT_COOLDOWN_MS;
        startSc();
        if (scDone) reject(error);
      });
      scOutcome.then((found) => {
        scDone = true;
        if (found && !youtubeSettled) youtubeBadUntil = Date.now() + YT_COOLDOWN_MS;   // YouTube was too slow: skip its wait next time
        if (found) resolve({ ...found, youtubeError });
        else if (youtubeError) reject(youtubeError);
      });
    });
    if (outcome.via === 'YouTube') youtubeBadUntil = 0;
    songCache.set(key, { track: outcome.track, source: outcome.source, via: outcome.via, at: Date.now() });
    if (songCache.size > 30) songCache.delete(songCache.keys().next().value);
    return outcome;
  } finally { clearTimeout(timer); try { scJob?.cancel(); } catch { /* already finished */ } }
}

// Test hook: lets the automatic tests play a local file instead of YouTube.
let sourceOverride = null;
export function setMusicSourceForTests(fn) { sourceOverride = fn; }

// ---- 3. play ----------------------------------------------------------------------------------------------------------------
// Returns { id, title, channel, chunks, stop } where chunks is an async iterator of raw audio Buffers (whole 16-bit samples) and
// stop() ends ffmpeg. The caller paces the chunks so the speaker is fed in real time.
export async function openTrack(query, { chunkBytes = 4800 } = {}) {
  // `query` is search text, or a library song { id, title, channel } whose YouTube id is already known (no search needed).
  const known = query && typeof query === 'object' && /^[\w-]{11}$/.test(String(query.id)) ? { id: String(query.id), title: String(query.title || '').slice(0, 140), channel: String(query.channel || '').slice(0, 80) } : null;
  const text = known ? (known.title || known.id) : String(query || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (text.length < 2) throw fail('Tell me which song or artist to play.', 400);
  if (!ffmpegStatus().available) throw fail(NO_FFMPEG, 503);
  if (!sourceOverride && !ytdlpStatus().available) await ensureYtdlp();
  let track;
  let source;
  try {
    if (sourceOverride) {
      const found = await sourceOverride(text);
      track = { id: found.id || known?.id || 'test', title: found.title || text, channel: found.channel || known?.channel || '' };
      source = found.source;
    } else {
      const found = await findStream(text, known);
      track = found.track; source = found.source;
      if (found.via === 'SoundCloud') {
        lastRun.fallback = 'SoundCloud';
        console.warn(`[music] YouTube was not usable (${String(found.youtubeError?.message || 'slow').slice(0, 120)}); playing from SoundCloud: ${track.title}`);
      } else lastRun.fallback = '';
    }
  } catch (error) {
    lastRun.ok = false; lastRun.error = String(error.message).slice(0, 240); lastRun.at = Date.now();
    throw error;
  }
  const child = spawnStreamDecoder(source);
  let stopped = false;
  let errText = '';
  child.stderr.on('data', (chunk) => { errText += chunk; if (errText.length > 4000) errText = errText.slice(-4000); });
  const stop = () => { stopped = true; try { child.kill('SIGKILL'); } catch { /* already gone */ } };
  async function* chunks() {
    let carry = Buffer.alloc(0);
    let produced = 0;
    try {
      for await (const data of child.stdout) {
        if (stopped) return;
        carry = carry.length ? Buffer.concat([carry, data]) : data;
        while (carry.length >= chunkBytes) {
          const piece = carry.subarray(0, chunkBytes);
          carry = carry.subarray(chunkBytes);
          produced += piece.length;
          yield Buffer.from(piece);
        }
      }
      const rest = carry.subarray(0, carry.length - (carry.length % 2));
      if (rest.length && !stopped) { produced += rest.length; yield Buffer.from(rest); }
      if (!stopped && produced === 0) throw fail(`ffmpeg could not play that stream${errText ? `: ${errText.trim().split('\n').pop().slice(0, 160)}` : '.'}`, 502);
      lastRun.ok = true; lastRun.error = ''; lastRun.at = Date.now(); lastRun.title = track.title;
    } catch (error) {
      if (!stopped) { lastRun.ok = false; lastRun.error = String(error.message).slice(0, 240); lastRun.at = Date.now(); }
      throw error;
    } finally { stop(); }
  }
  return { ...track, chunks: chunks(), stop };
}
