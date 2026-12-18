// Music when YouTube refuses the server: yt-dlp is tried with other YouTube clients, then SoundCloud plays instead.
// Uses a pretend yt-dlp and a tiny local web server, so it needs no internet.   node scripts/test-music-fallback.js
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-music-'));
const log = path.join(dir, 'calls.txt');
// one second of silence as a WAV file
const wav = Buffer.alloc(44 + 48000, 0); wav.write('RIFF', 0); wav.writeUInt32LE(36 + 48000, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(24000, 24); wav.writeUInt32LE(48000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(48000, 40);
const server = http.createServer((request, response) => { response.writeHead(200, { 'content-type': 'audio/wav', 'content-length': wav.length }); response.end(wav); });
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const url = `http://127.0.0.1:${server.address().port}/stay.wav`;
const fake = path.join(dir, 'yt-dlp');
fs.writeFileSync(fake, `#!/usr/bin/env node
const fs = require('fs'); const args = process.argv.slice(2).join(' ');
fs.appendFileSync(${JSON.stringify(log)}, args + '\\n');
if (args.includes('--version')) { console.log('2026.01.01'); process.exit(0); }
if (args.includes('ytsearch1:')) { console.log('dQw4w9WgXcQ\\tStay\\tSomeone'); process.exit(0); }
if (args.includes('scsearch1:')) { console.log('Stay (SoundCloud)\\tA Singer'); console.log(${JSON.stringify(url)}); process.exit(0); }
console.error("ERROR: [youtube] dQw4w9WgXcQ: Sign in to confirm you're not a bot"); process.exit(1);
`, { mode: 0o755 });
process.env.YTDLP_PATH = fake; process.env.YOUTUBE_API_KEY = ''; delete process.env.APEX_MUSIC_FALLBACK;
const { openTrack, ytdlpStatus } = await import('../src/music.js');
const { ffmpegStatus } = await import('../src/ffmpeg.js');

let passed = 0; let failed = 0;
async function test(name, fn) { try { await fn(); passed += 1; console.log(`✓ ${name}`); } catch (error) { failed += 1; console.log(`✗ ${name}\n    ${error.message}`); } }
if (!ffmpegStatus().available || !ytdlpStatus().available) { console.log('skipped: ffmpeg is not installed here'); server.close(); process.exit(0); }

await test('YouTube refuses, so other YouTube clients are tried and then SoundCloud plays', async () => {
  const track = await openTrack('stay');
  assert.equal(track.title, 'Stay (SoundCloud)');
  let bytes = 0; for await (const chunk of track.chunks) bytes += chunk.length;
  assert.ok(bytes > 20000, `only ${bytes} bytes of sound`);
  const calls = fs.readFileSync(log, 'utf8').split('\n').filter((line) => line.includes('-g'));
  assert.equal(calls.length, 4, `expected 4 YouTube tries, got ${calls.length}`);
  assert.ok(calls.some((line) => line.includes('player_client=android_vr')) && calls.some((line) => line.includes('player_client=tv')));
});
await test('with the backup switched off the clear error is shown', async () => {
  process.env.APEX_MUSIC_FALLBACK = 'false';
  await assert.rejects(() => openTrack('stay again please'), (error) => /refusing this server/.test(error.message) && error.status === 502);
  delete process.env.APEX_MUSIC_FALLBACK;
});
await test('an empty request is refused without any backup search', async () => {
  await assert.rejects(() => openTrack(' '), (error) => error.status === 400);
});
server.close(); fs.rmSync(dir, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
