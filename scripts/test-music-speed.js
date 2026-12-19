// Music speed: when YouTube is SLOW (yt-dlp hangs, as on a weak free server) SoundCloud joins in and plays within seconds,
// and a song asked for twice is played from memory.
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
if (args.includes('scsearch1:')) { setTimeout(() => { console.log('Stay (SoundCloud)\\tA Singer'); console.log(${JSON.stringify(url)}); process.exit(0); }, 1500); }
else setTimeout(() => process.exit(0), 120000);   // YouTube: hangs
`, { mode: 0o755 });
process.env.YTDLP_PATH = fake; process.env.YOUTUBE_API_KEY = ''; delete process.env.APEX_MUSIC_FALLBACK;
const { openTrack, ytdlpStatus } = await import('../src/music.js');
const { ffmpegStatus } = await import('../src/ffmpeg.js');
let passed = 0; let failed = 0;
async function test(name, fn) { try { await fn(); passed += 1; console.log(`✓ ${name}`); } catch (error) { failed += 1; console.log(`✗ ${name}\n    ${error.message}`); } }
if (!ffmpegStatus().available || !ytdlpStatus().available) { console.log('skipped: ffmpeg is not installed here'); server.close(); process.exit(0); }

let firstMs = 0;
await test('YouTube hangs, SoundCloud joins in and the song plays within about 15 seconds (not minutes)', async () => {
  const began = Date.now();
  const track = await openTrack('stay');
  firstMs = Date.now() - began;
  assert.equal(track.title, 'Stay (SoundCloud)');
  assert.ok(firstMs < 15000, `took ${firstMs} ms`);
  let bytes = 0; for await (const chunk of track.chunks) bytes += chunk.length;
  assert.ok(bytes > 20000);
});
await test('the same song asked again plays at once from memory', async () => {
  const began = Date.now();
  const track = await openTrack('Stay');
  const ms = Date.now() - began;
  assert.ok(ms < 1500, `took ${ms} ms`);
  track.stop();
});
await test('after a failed YouTube try, the next song goes to SoundCloud first (no 9 second wait)', async () => {
  const began = Date.now();
  const track = await openTrack('another song');
  const ms = Date.now() - began;
  assert.equal(track.title, 'Stay (SoundCloud)');
  assert.ok(ms < 6000, `took ${ms} ms`);
  track.stop();
});
server.close(); fs.rmSync(dir, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
