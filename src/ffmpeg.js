// ffmpeg is used to turn compressed audio (MP3 from a speech service, a YouTube audio stream) into the raw 16-bit audio the
// device speaker plays. Install it once: Windows  winget install Gyan.FFmpeg   |   the Docker image of APEX already contains it.
import { spawn, spawnSync } from 'node:child_process';
import { OUT_RATE } from './audioutil.js';

const exe = () => String(process.env.FFMPEG_PATH || 'ffmpeg').trim() || 'ffmpeg';
let checked = null;

export function ffmpegStatus(force = false) {
  if (checked && !force && Date.now() - checked.at < 60000) return checked.value;
  let value;
  try {
    const run = spawnSync(exe(), ['-version'], { timeout: 30000, windowsHide: true, encoding: 'utf8' });
    value = run.status === 0 ? { available: true, version: String(run.stdout || '').split('\n')[0].replace(/^ffmpeg version\s+/i, '').slice(0, 60) } : { available: false, version: '' };
  } catch { value = { available: false, version: '' }; }
  checked = { at: Date.now(), value };
  return value;
}

export const NO_FFMPEG = 'ffmpeg is not installed on the computer that runs APEX Studio. Install it (download the ffmpeg "essentials" build and set FFMPEG_PATH in the .env file, or Windows: winget install Gyan.FFmpeg), then restart APEX Studio.';

const baseArgs = ['-hide_banner', '-loglevel', 'error', '-nostdin'];
const outArgs = ['-vn', '-ac', '1', '-ar', String(OUT_RATE), '-f', 's16le', 'pipe:1'];

// Compressed audio in a Buffer -> raw 24 kHz mono 16-bit audio in a Buffer.
export function decodeToPcm(input) {
  return new Promise((resolve, reject) => {
    let child;
    try { child = spawn(exe(), [...baseArgs, '-i', 'pipe:0', ...outArgs], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }); }
    catch { reject(Object.assign(new Error(NO_FFMPEG), { status: 503 })); return; }
    const out = []; let errText = ''; let done = false;
    const timer = setTimeout(() => { if (!done) { done = true; child.kill('SIGKILL'); reject(new Error('ffmpeg took too long.')); } }, 20000);
    child.on('error', () => { if (done) return; done = true; clearTimeout(timer); reject(Object.assign(new Error(NO_FFMPEG), { status: 503 })); });
    child.stdout.on('data', (chunk) => out.push(chunk));
    child.stderr.on('data', (chunk) => { errText += chunk; });
    child.stdin.on('error', () => { /* ffmpeg closed early; the exit code tells the story */ });
    child.on('close', (code) => {
      if (done) return; done = true; clearTimeout(timer);
      const pcm = Buffer.concat(out);
      if (code !== 0 && !pcm.length) reject(new Error(`ffmpeg could not read the audio${errText ? `: ${errText.trim().slice(0, 160)}` : '.'}`));
      else resolve(pcm.subarray(0, pcm.length - (pcm.length % 2)));
    });
    child.stdin.end(input);
  });
}

// A live decoder for a long audio stream (music). `source` is a URL or a file path. Returns the child process; read child.stdout.
export function spawnStreamDecoder(source, { seconds = 0 } = {}) {
  const isUrl = /^https?:\/\//i.test(source);
  const args = [
    ...baseArgs,
    ...(isUrl ? ['-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '4', '-rw_timeout', '15000000'] : []),
    ...(seconds > 0 ? ['-ss', String(seconds)] : []),
    '-i', source, ...outArgs,
  ];
  return spawn(exe(), args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
}
