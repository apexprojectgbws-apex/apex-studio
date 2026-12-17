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
const groq = { stt: 0, llm: 0, sawWebSearchTool: false, lastUser: '', override: [], calls: 0 };
const SPOKEN = ['tell me a joke', 'play despacito please', 'volume down', 'search the web for the latest news about space'];
const groqServer = http.createServer((req, res) => {
  const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => {
    const body = Buffer.concat(chunks);
    const json = (o) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.url.includes('/audio/transcriptions')) {
      groq.calls += 1;
      let text;
      if (groq.override.length) text = groq.override.shift();
      else { text = SPOKEN[Math.min(groq.stt, SPOKEN.length - 1)]; groq.stt += 1; }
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

  // the simulated microphone "hears" a word every time it listens, so keep the wake word off until its own test
  await api('/api/device/config', { method: 'PATCH', body: JSON.stringify({ wakeEnabled: false }) });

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
    check(Number(s.emo) === 2, 'the screen gets a laughing face for a joke (auto emoji)', `emo=${s.emo}`);
  check(s.clock === '1', 'the device received the time from the server', `clock=${s.clock}`);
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
  // 9. emoji from Studio (preview), standby emoji, auto-emoji switch
  await api('/api/device/command', { method: 'POST', body: JSON.stringify({ command: 'emoji', name: 'love', ms: 8000 }) });
  await until(async () => Number((await sim.stat()).emo) === 3, 5000, 'emoji preview');
  check(true, 'Studio can show an emoji on the device screen');
  const badEmoji = await api('/api/device/command', { method: 'POST', body: JSON.stringify({ command: 'emoji', name: 'nonsense' }) });
  check(badEmoji.status === 400, 'an unknown emoji is refused');
  await api('/api/device/config', { method: 'PATCH', body: JSON.stringify({ standbyEmoji: 'cool', clock24: true }) });
  await until(async () => Number((await sim.stat()).standby) === 6, 5000, 'standby emoji');
  check(true, 'the standby emoji changed from Studio reaches the device');
  const cfg = (await api('/api/device/config')).data.config;
  check(cfg.standbyEmoji === 'cool' && cfg.clock24 === true && cfg.autoEmoji === true, 'the settings are saved on the server', JSON.stringify(cfg));
  // firmware 1.2.2: the spoken voice is shown on the device, and short messages (Telegram) appear on its screen
  check(Number((await sim.stat()).voice) === 1, 'the device is told the spoken voice when it connects (male by default)');
  await api('/api/settings', { method: 'PATCH', body: JSON.stringify({ voiceGender: 'female' }) });
  await until(async () => Number((await sim.stat()).voice) === 2, 5000, 'voice gender change reaches the device');
  check(true, 'changing the voice in Studio updates the device screen');
  await api('/api/settings', { method: 'PATCH', body: JSON.stringify({ voiceGender: 'male' }) });
  await until(async () => Number((await sim.stat()).voice) === 1, 5000, 'voice back to male');
  const note1 = await api('/api/device/command', { method: 'POST', body: JSON.stringify({ command: 'notify', kind: 'telegram', text: 'Riya: new message' }) });
  await until(async () => { const t = await sim.stat(); return t.nk === '1' && t.notice === 'Riya: new message'; }, 5000, 'Telegram notice on the device');
  check(note1.status === 200, 'a Telegram notification appears on the device screen');
  check((await api('/api/device/command', { method: 'POST', body: JSON.stringify({ command: 'notify', text: '   ' }) })).status === 400, 'an empty screen message is refused');
  const refuse = await api('/api/device/config', { method: 'PATCH', body: JSON.stringify({ standbyEmoji: 'angry', timezone: 'Nowhere/Land' }) });
  check(refuse.data.config.standbyEmoji === 'cool' && refuse.data.config.timezone === 'Asia/Kolkata', 'invalid emoji and time zone values are ignored');

  // 10. the wake word "Apex"
  const armWake = async (said) => {
    groq.override = [said];
    sim.send('speak 0');                     // the simulated room is quiet until we speak
    await api('/api/device/config', { method: 'PATCH', body: JSON.stringify({ wakeEnabled: true }) });
    await until(async () => (await sim.stat()).ww === '1', 8000, 'device waits for the wake word');
    await sleep(1200);                       // the microphone first listens to the quiet room for half a second
    sim.send('speak 1200');
  };
  const waitIdle = async () => { await until(async () => (await sim.stat()).state === 'Ready', 25000, 'back to Ready'); };
  await waitIdle();
  const callsBefore = groq.calls; const from1 = sim.states.length;
  await armWake('Apex.');
  await until(() => sim.states.slice(from1).includes('Listening'), 20000, 'wake word starts listening');
  check(groq.calls > callsBefore, 'the burst of speech was checked by the server');
  check(true, 'saying "Apex" in standby switches the device to listening');
  await api('/api/device/config', { method: 'PATCH', body: JSON.stringify({ wakeEnabled: false }) });
  sim.send('press'); await sleep(500);                      // finish the listening (the answer follows)
  await until(async () => ['Ready'].includes((await sim.stat()).state), 40000, 'ready after wake turn');
  // "Apex, what is the time" in one go: answered without a second question
  const from2 = sim.states.length;
  await armWake('Apex what is the time');
  await until(() => sim.states.slice(from2).includes('Speaking'), 30000, 'wake word with a command');
  await api('/api/device/config', { method: 'PATCH', body: JSON.stringify({ wakeEnabled: false }) });
  check(!sim.states.slice(from2).includes('Listening'), 'wake word plus command is answered without a second listen', sim.states.slice(from2).join('>'));
  check(/test answer/i.test((await sim.stat()).bot), 'the command after "Apex" reached the AI', (await sim.stat()).bot);
  await until(async () => (await sim.stat()).state === 'Ready', 40000, 'ready after command');
  // anything else is ignored
  const from3 = sim.states.length; const calls3 = groq.calls;
  await armWake('hello there everyone');
  await until(() => groq.calls > calls3, 20000, 'speech checked');
  await sleep(2500);
  await api('/api/device/config', { method: 'PATCH', body: JSON.stringify({ wakeEnabled: false }) });
  check(!sim.states.slice(from3).some((x) => ['Listening', 'Thinking', 'Speaking'].includes(x)), 'speech without "Apex" is ignored', sim.states.slice(from3).join('>'));

  // 11. music library (synced with the web app)
  const lib0 = await api('/api/library');
  check(lib0.status === 200 && lib0.data.items.length === 0, 'the library starts empty');
  const songs = [['dQw4w9WgXcQ', 'Song One', 'Chan A'], ['3JZ_D3ELwOQ', 'Song Two', 'Chan B'], ['9bZkp7q19f0', 'Song Three', 'Chan C']];
  for (const [id, title, channel] of songs) await api('/api/library', { method: 'POST', body: JSON.stringify({ id, title, channel }) });
  const dup = await api('/api/library', { method: 'POST', body: JSON.stringify({ id: songs[0][0], title: 'Song One', channel: 'Chan A' }) });
  check(dup.data.items.length === 3 && dup.data.added === 0, 'adding the same song twice keeps one copy');
  check((await api('/api/library', { method: 'POST', body: JSON.stringify({ id: 'short', title: 'x' }) })).status === 400, 'an invalid video id is refused');
  await until(async () => Number((await sim.stat()).lib) === 3, 5000, 'library count on the device');
  check(true, 'the device is told how many songs the library has');
  const play = await api('/api/device/command', { method: 'POST', body: JSON.stringify({ command: 'library', announce: false }) });
  check(play.status === 200 && play.data.started === true, 'Studio can start the library on the device');
  await until(async () => (await sim.stat()).state === 'Music' && Number((await sim.stat()).total) === 3, 30000, 'library playing');
  const p1 = Number((await sim.stat()).pos);
  await sleep(1500);
  check(Number((await sim.stat()).spk_loud) > 0 && p1 === 1, 'the library plays from song 1 of 3', `pos=${p1}`);
  await api('/api/device/command', { method: 'POST', body: JSON.stringify({ command: 'next' }) });
  await until(async () => Number((await sim.stat()).pos) === 2, 20000, 'next song');
  check(true, 'next song from Studio moves to song 2');
  sim.send('press'); await sleep(150); sim.send('press');           // two quick taps = next
  await until(async () => Number((await sim.stat()).pos) === 3, 20000, 'double tap next');
  check(true, 'a double tap on the button plays the next song');
  await api('/api/device/command', { method: 'POST', body: JSON.stringify({ command: 'prev' }) });
  await until(async () => Number((await sim.stat()).pos) === 2, 20000, 'previous song');
  check(true, 'previous song works');
  await api('/api/device/command', { method: 'POST', body: JSON.stringify({ command: 'stop' }) });
  await sim.fresh('Ready', 8000);
  const del = await api(`/api/library/${songs[1][0]}`, { method: 'DELETE' });
  check(del.status === 200 && del.data.items.length === 2, 'a song can be removed from the library');
  await until(async () => Number((await sim.stat()).lib) === 2, 5000, 'library count after delete');
  check(true, 'the device is told when the library changes');
  const empty = await api('/api/library?all=true', { method: 'DELETE' });
  check(empty.status === 200 && empty.data.items.length === 0, 'the library can be cleared');
  const playEmpty = await api('/api/device/command', { method: 'POST', body: JSON.stringify({ command: 'library', announce: false }) });
  check(playEmpty.status === 200 && playEmpty.data.started === false, 'playing an empty library says so instead of failing');
  await api('/api/device/command', { method: 'POST', body: JSON.stringify({ command: 'stop' }) });

  // 12. the open /ping page and the allowed web addresses
  const ping = await fetch(`${base}/ping`, { headers: { Origin: 'https://apex-studio---anylink.web.app' } }).then((r) => r.json());
  check(ping.ok === true && ping.originAllowed === true, 'the Firebase address is allowed by default', JSON.stringify(ping));
  const pingBad = await fetch(`${base}/ping`, { headers: { Origin: 'https://evil.example' } }).then((r) => r.json());
  check(pingBad.ok === true && pingBad.originAllowed === false, '/ping tells a blocked website why it is blocked');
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
