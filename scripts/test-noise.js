// Noise-robustness tests (no network, no API key): audio clean-up, command repair, wake word, Whisper noise tags.
import assert from 'node:assert/strict';
import { prepareMicAudio, isWorthTranscribing, MIC_RATE } from '../src/audioutil.js';
import { parseDeviceCommand as parse } from '../src/devicecmd.js';
import { matchWake } from '../src/emotion.js';
import { cleanResult, stripNoiseTags, collapseRepeats } from '../src/transcribe.js';
import { wrapWav } from '../src/cloudtts.js';

// Deterministic noise
let seed = 12345; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296 - 0.5; };
// A clip: lead s of noise, speech s of voice-like sound (150 Hz + harmonics, syllable rhythm), tail s of noise; noise amp, voice amp, 50 Hz hum amp.
function clip({ lead = 1.2, speech = 1.5, tail = 1.2, noise = 600, voice = 3000, hum = 0 }) {
  const total = Math.round((lead + speech + tail) * MIC_RATE);
  const buf = Buffer.alloc(total * 2);
  for (let i = 0; i < total; i += 1) {
    const t = i / MIC_RATE;
    let v = rnd() * 2 * noise + hum * Math.sin(2 * Math.PI * 50 * t);
    if (t >= lead && t < lead + speech) {
      const syl = 0.5 + 0.5 * Math.sin(2 * Math.PI * 4 * (t - lead));
      let tone = 0; for (let h = 1; h <= 5; h += 1) tone += Math.sin(2 * Math.PI * 150 * h * t) / h;
      v += voice * syl * tone;
    }
    buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(v))), i * 2);
  }
  return buf;
}
const secs = (info) => info.ms / 1000;

// 1. Voice in a noisy room: lead/tail noise is cut, the voice (1.5 s) is fully kept with margin.
for (const [noise, voice] of [[300, 3000], [800, 3000], [1500, 4000]]) {
  const info = prepareMicAudio(clip({ noise, voice }));
  assert.ok(!info.silent && isWorthTranscribing(info), `noise ${noise}: should be worth transcribing`);
  assert.ok(secs(info) >= 1.5 && secs(info) <= 2.9, `noise ${noise}: kept ${secs(info)}s, expected between 1.5 and 2.9 of 3.9`);
  assert.ok(info.trimmedMs > 500, `noise ${noise}: should trim the noise-only ends (trimmed ${info.trimmedMs} ms)`);
  assert.ok(info.snr >= 2, `noise ${noise}: snr ${info.snr}`);
  assert.ok(info.peak <= 32767 && info.pcm.length === info.ms * MIC_RATE / 1000 * 2, 'output length matches ms');
}

// 2. Mains hum / rumble at 50 Hz is removed (hum alone must not look like speech or survive as the loudest thing).
const hum = prepareMicAudio(clip({ speech: 0.01, noise: 100, voice: 0, hum: 4000 }));
const humRaw = hum.rms / hum.gain; // level before the automatic gain; 4000 amplitude sine = 2828 rms originally
assert.ok(humRaw < 1400, `50 Hz hum should be at least halved (rms ${Math.round(humRaw)} of 2828)`);
const humSpeech = prepareMicAudio(clip({ noise: 300, voice: 3000, hum: 6000 }));
assert.ok(secs(humSpeech) >= 1.5, 'voice survives loud hum');

// 3. Steady noise only: no voice found, nothing cut, flagged as noisy for long clips.
const steady = prepareMicAudio(clip({ lead: 1.5, speech: 0, tail: 1.5, noise: 2500 }));
assert.equal(steady.trimmedMs, 0, 'steady noise is not trimmed');
assert.equal(steady.noisy, true, 'steady loud noise is reported as noisy');

// 4. A quiet room still works: clean voice, no noise. Short clips are never cut below 0.4 s.
const quiet = prepareMicAudio(clip({ lead: 0.3, speech: 0.8, tail: 0.3, noise: 5, voice: 2000 }));
assert.ok(secs(quiet) >= 0.8, `quiet clip keeps the voice (${secs(quiet)}s)`);
assert.equal(quiet.noisy, false);
// Pure silence stays silent; empty input is safe.
assert.equal(prepareMicAudio(clip({ lead: 1, speech: 0, tail: 1, noise: 2 })).silent, true);
assert.equal(prepareMicAudio(Buffer.alloc(0)).silent, true);
// Switching the filter off restores the old behaviour (no trimming).
process.env.APEX_NOISE_FILTER = 'false';
const off = prepareMicAudio(clip({ noise: 600 }));
assert.equal(off.trimmedMs, 0); assert.ok(Math.abs(secs(off) - 3.9) < 0.01);
delete process.env.APEX_NOISE_FILTER;
// The cleaned audio is still a valid WAV for Whisper.
assert.equal(wrapWav(prepareMicAudio(clip({})).pcm, MIC_RATE).subarray(0, 4).toString(), 'RIFF');

// 5. Commands heard through noise.
const kinds = [
  ['uh apex play stay', 'play', 'stay'], ['plays stay', 'play', 'stay'], ['blay despacito', 'play', 'despacito'], ['um play believer apex', 'play', 'believer'],
  ['play thank you', 'play', 'thank you'], ['stap', 'stop'], ['stop the music thank you', 'stop'], ['hey apex stop', 'stop'], ['so the volume up', 'volume'],
  ['volum up please', 'volume'], ['next song thanks', 'next'], ['mute now', 'volume'], ['stop', 'stop'], ['play Believer', 'play', 'believer'],
];
for (const [text, kind, query] of kinds) {
  const got = parse(text);
  assert.equal(got?.kind, kind, `"${text}" should be ${kind}, got ${JSON.stringify(got)}`);
  if (query) assert.equal(got.query.toLowerCase(), query, `"${text}" query`);
}
for (const text of ['pray for me', 'tell me a joke', 'the weather is nice', 'what is the volume of a sphere', 'play', 'I could not stop laughing yesterday', 'so what is your name', 'who is the next prime minister']) {
  assert.equal(parse(text), null, `"${text}" must stay a normal question, got ${JSON.stringify(parse(text))}`);
}

// 6. Wake word heard through noise.
for (const text of ['Apex', 'hey apex', 'uh apex what time is it', 'um hey apex', 'a pex', 'ape x play stay', 'Apecks', 'okay apex stop']) assert.equal(matchWake(text).matched, true, `wake: ${text}`);
for (const text of ['the weather is nice today', 'maximum speed', 'apple pie', 'hello everyone', 'ex']) assert.equal(matchWake(text).matched, false, `not wake: ${text}`);
assert.equal(matchWake('uh apex what time is it').rest, 'what time is it');

// 7. Whisper noise tags and prompt echoes.
assert.equal(stripNoiseTags('[Music] play stay ♪'), 'play stay');
assert.equal(stripNoiseTags('(crowd noise) hello *clap*'), 'hello');
assert.equal(cleanResult({ segments: [{ text: ' [Applause]', avg_logprob: -0.3, no_speech_prob: 0.2 }] }).text, '');
assert.equal(cleanResult({ segments: [{ text: ' What is the weather today?', avg_logprob: -0.3, no_speech_prob: 0.1 }] }, 'Apex voice assistant. Words: Apex, play, stop, pause, volume, louder, next, weather, news.').text, 'What is the weather today?');
assert.equal(cleanResult({ text: 'Apex voice assistant. Words: Apex, play, stop, pause, volume, louder, next, weather, news.' }, 'Apex voice assistant. Words: Apex, play, stop, pause, volume, louder, next, weather, news.').text, '');

// 8. Whisper echoing its own hint on noise is thrown away; real sentences and Hindi loops are handled.
const HINT = 'Apex voice assistant. Words: Apex, play, stop, pause, volume, louder, next, previous, shuffle, weather, news, reminder, task, notes, email, Telegram.';
assert.equal(cleanResult({ text: 'voice assistant tasks reminders notes and notes' }, HINT).text, '');
assert.equal(cleanResult({ text: 'Apex voice assistant words play stop volume next' }, HINT).text, '');
assert.equal(cleanResult({ text: 'What is the weather in Gaya today' }, HINT).text, 'What is the weather in Gaya today');
assert.equal(cleanResult({ text: 'add a task to buy milk' }, HINT).text, 'add a task to buy milk');
assert.equal(collapseRepeats('विलाइन दुबारे विटार दुबारे विटार दुबारे विटार दुबारे').split(' ').length < 8, true);
assert.equal(collapseRepeats('no no no'), 'no no no');
assert.equal(collapseRepeats('hello hello hello hello hello hello hello'), 'hello');

console.log('noise tests passed');
