// End-to-end test of the voice device: the REAL firmware code (compiled for a computer, see firmware host_test/sim) talks to the
// REAL APEX Studio server. Groq, yt-dlp and espeak are replaced by small fakes; ffmpeg is the real one.
//   APEX_SIM=/path/to/sim node scripts/e2e-device.js          (skips itself when APEX_SIM is not set)
import { spawn, execFileSync } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SIM = process.env.APEX_SIM || '';
if (!SIM || !fs.existsSync(SIM)) { console.log('e2e-device: skipped (set APEX_SIM to the firmware simulator).'); process.exit(0); }

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-e2e-'));
const KEY = 'ABCD-EFGH-JKMN-PQRS';
let failures = 0;
const check = (ok, label, extra = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${ok ? '' : `  ${extra}`}`); if (!ok) failures += 1; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((res) => { const s = http.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
async function until(fn, ms, label) { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(100); } throw new Error(`timeout: ${label}`); }

// ---- fakes ----
const tone = path.join(tmp, 'tone.wav');
execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=30', '-ar', '44100', '-ac', '2', tone]);
const espeak = path.join(tmp, 'espeak-fake');
fs.writeFileSync(espeak, `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "eSpeak NG fake"; exit 0; fi\ncat > /dev/null\nexec ffmpeg -v error -f lavfi -i "sine=frequency=300:duration=2.5" -ar 22050 -ac 1 -f wav -\n`, { mode: 0o755 });
const ytdlp = path.join(tmp, 'yt-dlp-fake');
fs.writeFileSync(ytdlp, `#!/bin/sh\nfor a in "$@"; do case "$a" in --version) echo 2099.01.01; exit 0;; --print) printf 'abc12345678\\tFake Song\\tFake Channel\\n'; exit 0;; -g) echo "$FAKE_TONE_URL"; exit 0;; esac; done\nexit 1\n`, { mode: 0o755 });

const toneServer = http.createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'audio/wav' }); fs.createReadStream(tone).pipe(res); });
const groq = { stt: 0, llm: 0, sawWebSearchTool: false, lastUser: '' };
const SPOKEN = ['tell me a joke', 'play despacito please', 'volume down', 'search the web for the latest news about space'];
const groqServer = http.createServer((req, res) => {
  const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => {
    const body = Buffer.concat(chunks);
    const json = (o) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.url.includes('/audio/transcriptions')) {
      const text = SPOKEN[Math.min(groq.stt, SPOKEN.length - 1)]; groq.stt += 1;
      return json({ text, language: 'english', segments: [{ text, no_speech_prob: 0.01, avg_logprob: -0.2, compression_ratio: 1.2 }] });
    }
    if (req.url.includes('/chat/completions')) {
      groq.llm += 1;
      let data = {}; try { data = JSON.parse(body.toString()); } catch { /* ignore */ }
      if ((data.tools || []).some((t) => t?.function?.name === 'web_search')) groq.sawWebSearchTool = true;
      const users = (data.messages || []).filter((m) => m.role === 'user'); groq.lastUser = String(users.at(-1)?.content || '');
      const reply = /joke/i.test(groq.lastUser) ? 'Why did the robot cross the road? Do you want to hear another one?' : 'It is a test answer.';
      return json({ choices: [{ index: 0, message: { role: 'assistant', content: reply }, finish_reason: 'stop' }], usage: { total_tokens: 10 } });
    }
    res.writeHead(404); res.end('{}');
  });
});
await Promise.all([new Promise((r) => toneServer.listen(0, '127.0.0.1', r)), new Promise((r) => groqServer.listen(0, '127.0.0.1', r))]);

// ---- the Studio server ----
const port = await freePort();
const env = {
  ...process.env, APEX_PORT: String(port), APEX_HOST: '127.0.0.1', APEX_DATA_DIR: path.join(tmp, 'data'), APEX_DEVICE_KEY: KEY,
  GROQ_BASE_URL: `http://127.0.0.1:${groqServer.address().port}/openai/v1`, GROQ_API_KEY: 'test-key', APEX_DEVICE_TTS: 'espeak',
  ESPEAK_PATH: espeak, YTDLP_PATH: ytdlp, FAKE_TONE_URL: `http://127.0.0.1:${toneServer.address().port}/tone.wav`, PORT: '',
};
delete env.PORT;
const server = spawn('node', ['server.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
let serverLog = ''; server.stdout.on('data', (d) => { serverLog += d; }); server.stderr.on('data', (d) => { serverLog += d; });
const base = `http://127.0.0.1:${port}`;
const api = async (p, opt = {}) => { const r = await fetch(base + p, { ...opt, headers: { 'Content-Type': 'application/json', ...(opt.headers || {}) } }); return { status: r.status, data: await r.json().catch(() => ({})) }; };

// ---- the firmware simulator ----
function startSim(key) {
  const child = spawn(SIM, [], { env: { ...process.env, SIM_SERVER: base, SIM_KEY: key }, stdio: ['pipe', 'pipe', 'pipe'] });
  const sim = { child, out: '', states: [], status: null };
  child.stdout.on('data', (d) => {
    sim.out += d;
    for (const line of String(d).split('\n')) {
      const s = line.match(/^STATE (.+)$/); if (s) sim.states.push(s[1]);
      const st = line.match(/^STATUS (.*)$/);
      if (st) { sim.status = Object.fromEntries([...st[1].matchAll(/(\w+)=("[^"]*"|\S+)/g)].map((m) => [m[1], m[2].replace(/^"|"$/g, '')])); }
    }
  });
  sim.send = (line) => child.stdin.write(`${line}\n`);
  sim.state = () => sim.states.at(-1);
  sim.waitState = (name, ms = 15000) => until(() => sim.states.includes(name) && (sim.mark = sim.states.length), ms, `state ${name}`);
  sim.fresh = async (name, ms = 20000) => { const from = sim.states.length; await until(() => sim.states.slice(from).includes(name), ms, `new state ${name}`); };
  sim.stat = async () => { sim.status = null; sim.send('status'); await until(() => sim.status, 3000, 'status'); return sim.status; };
  sim.stop = () => { try { child.kill('SIGTERM'); } catch { /* gone */ } };
  return sim;
}

const sims = [];
try {
  await until(async () => { try { return (await api('/api/device/status')).status === 200; } catch { return false; } }, 20000, 'server start');
  const st0 = (await api('/api/device/status')).data;
  check(st0.ffmpeg?.available === true, 'server sees ffmpeg');
  check(st0.speech?.usable === true, 'a voice is usable (fake espeak)', JSON.stringify(st0.speech));
  check(st0.music?.ready === true, 'music is ready (fake yt-dlp)', JSON.stringify(st0.music));

  // 1. wrong key
  const bad = startSim('WXYZ-WXYZ-WXYZ-WXYZ'); sims.push(bad);
  await sleep(4000);
  check((await api('/api/device/status')).data.onlineCount === 0, 'a wrong device key never gets in');
  bad.stop();

  // 2. right key
  const sim = startSim(KEY); sims.push(sim);
  await sim.waitState('Ready', 20000);
  check((await api('/api/device/status')).data.onlineCount === 1, 'device with the right key connects');
  await sim.stat();

  // 3. talk: button -> listening -> thinking -> speaking, and the answer is audible
  sim.send('speak 1500'); sim.send('press');
  await sim.fresh('Listening', 5000); await sim.fresh('Thinking', 15000); await sim.fresh('Speaking', 20000);
  await sleep(1500);
  let s = await sim.stat();
  check(Number(s.spk_loud) > 2000, 'the speaker plays the spoken answer', `spk_loud=${s.spk_loud}`);
  check(/robot/i.test(s.bot), 'the answer text reaches the screen', s.bot);
  check(/joke/i.test(s.user) && /joke/i.test(groq.lastUser), 'the question reached the AI as text');
    check(Number(s.i2s_bad) === 0, 'I2S is configured as 32-bit stereo on one shared clock');
  check(Number(s.mic_frames) > 24000, 'microphone sound is read at 24 kHz');

  // 4. follow-up after a question (the answer ended with "?")
  await sim.fresh('Listening', 25000);
  check(true, 'device listens again by itself after a question');
  sim.send('speak 1500');   // the follow-up: speak "play despacito" (second STT text)
  await sim.fresh('Music', 30000);
  await sleep(2500);
  const before = await sim.stat();
  await sleep(1500);
  const after = await sim.stat();
  check(Number(after.spk_loud) - Number(before.spk_loud) > 20000, 'music keeps playing on the speaker', `${before.spk_loud} -> ${after.spk_loud}`);
  check((await api('/api/device/events')).data.events.some((e) => e.kind === 'music' && e.ok !== false), 'music start is logged');

  // 5. stop with the button
  sim.send('press');
  await sim.fresh('Ready', 8000);
  await sleep(600);
  const quietA = await sim.stat(); await sleep(1200); const quietB = await sim.stat();
  check(Number(quietB.spk_loud) === Number(quietA.spk_loud), 'sound stops after the button press');

  // 6. spoken volume command (no AI call)
  const llmBefore = groq.llm; const volBefore = Number((await sim.stat()).volume);
  console.log('      states so far:', sim.states.join(' > '), '| stt calls:', groq.stt);
  sim.send('speak 1200'); sim.send('press');
  await sim.fresh('Listening', 5000);
  await until(async () => Number((await sim.stat()).volume) !== volBefore, 20000, 'volume change');
  const vs = await sim.stat();
  check(Number(vs.volume) < volBefore, 'spoken "volume down" lowers the volume', `${volBefore} -> ${vs.volume}`);
  check(groq.llm === llmBefore, 'volume commands do not use the AI allowance');
  await sim.fresh('Ready', 20000).catch(() => {});

  // 6b. a question that needs the internet: the AI must be offered web search
  sim.send('press'); await sim.fresh('Listening', 8000); await sim.fresh('Speaking', 25000);
  check(groq.sawWebSearchTool, 'the AI is offered the web_search tool for a news question');

  // 7. remote commands from the Studio page
  const say = await api('/api/device/command', { method: 'POST', body: JSON.stringify({ command: 'say', text: 'Hello from the Studio page.' }) });
  check(say.status === 200, 'Studio can make the device speak');
  const loud0 = Number((await sim.stat()).spk_loud);
  await until(async () => /Studio page/.test((await sim.stat()).bot), 10000, 'remote say text');
  await until(async () => Number((await sim.stat()).spk_loud) > loud0 + 5000, 10000, 'remote say audio');
  const v = await api('/api/device/command', { method: 'POST', body: JSON.stringify({ command: 'volume', value: 33 }) });
  await sleep(600);
  check(v.status === 200 && Number((await sim.stat()).volume) === 33, 'Studio can set the volume on the device');
  await api('/api/device/command', { method: 'POST', body: JSON.stringify({ command: 'stop' }) });
  await sim.fresh('Ready', 8000);
  check(true, 'Studio can stop the device');

  // 8. key set by APEX_DEVICE_KEY is protected
  const rot = await api('/api/device/key/rotate', { method: 'POST', body: '{}' });
  check(rot.status === 400, 'a key set in the environment cannot be rotated from the page', JSON.stringify(rot));
  sim.send('quit');
} catch (error) {
  failures += 1; console.log(`FAIL  ${error.message}`);
  console.log('--- server log ---\n' + serverLog.slice(-2500)); sims.forEach((x) => console.log('--- sim ---\n' + x.out.slice(-1500)));
} finally {
  sims.forEach((x) => x.stop()); server.kill('SIGTERM'); toneServer.close(); groqServer.close();
  await sleep(300); fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} check(s) failed` : '\nAll end-to-end checks passed');
process.exit(failures ? 1 : 0);
