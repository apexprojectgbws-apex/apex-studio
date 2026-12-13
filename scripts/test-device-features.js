// Tests for the voice-device features: emoji, standby and clock settings, the wake word, the music library,
// the new spoken commands, and the cleaner for runaway text in AI answers.
//
//   node scripts/test-device-features.js
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.APEX_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-features-'));
const { EMOJIS, isEmoji, isStandbyEmoji, cleanDeviceConfig, DEFAULT_DEVICE_CONFIG, tzOffsetMinutes, clockInfo, deviceConfigMessage, pickEmotion, emotionMs, matchWake } = await import('../src/emotion.js');
const { parseDeviceCommand } = await import('../src/devicecmd.js');
const { getLibrary, addSongs, removeSong, clearLibrary, playlistIdFrom, LIBRARY_MAX } = await import('../src/library.js');
const { sanitizeReply } = await import('../src/assistant.js');

let passed = 0; let failed = 0;
async function test(name, fn) {
  try { await fn(); passed += 1; console.log(`✓ ${name}`); }
  catch (error) { failed += 1; console.log(`✗ ${name}\n    ${error.stack?.split('\n').slice(0, 4).join('\n    ') || error}`); }
}

await test('there are 17 faces and the standby ones are a calm subset', () => {
  assert.equal(EMOJIS.length, 17);
  assert.ok(isEmoji('laugh') && !isEmoji('nonsense'));
  assert.ok(isStandbyEmoji('cool') && isStandbyEmoji('kiss') && !isStandbyEmoji('angry'));
});
await test('device settings are cleaned', () => {
  const c = cleanDeviceConfig({ standbyEmoji: 'angry', timezone: 'Nowhere/Land', dimSeconds: 99999, autoEmoji: false, clock24: true });
  assert.equal(c.standbyEmoji, DEFAULT_DEVICE_CONFIG.standbyEmoji);
  assert.equal(c.timezone, 'Asia/Kolkata');
  assert.ok(c.dimSeconds <= 3600);
  assert.equal(c.autoEmoji, false); assert.equal(c.clock24, true);
  const m = deviceConfigMessage({ ...DEFAULT_DEVICE_CONFIG, standbyEmoji: 'cool' });
  assert.equal(m.type, 'config'); assert.equal(m.standby, 'cool');
});
await test('time zone and clock', () => {
  assert.equal(tzOffsetMinutes('Asia/Kolkata'), 330);
  assert.equal(tzOffsetMinutes('UTC'), 0);
  const c = clockInfo('Asia/Kolkata', Date.UTC(2026, 11, 11, 11, 44, 45));
  assert.equal(c.epoch, 1796989485); assert.equal(c.tzMin, 330);
});
await test('the face follows the conversation', () => {
  assert.equal(pickEmotion('tell me a joke', 'Why did the robot cross the road?'), 'laugh');
  assert.equal(pickEmotion('hi', 'Hello!'), 'wink');
  assert.equal(pickEmotion('good night', 'Sleep well'), 'sleepy');
  assert.equal(pickEmotion('what is 2+2', 'It is 4.'), 'neutral');
  assert.equal(pickEmotion('send me a kiss', 'Mwah! 😘'), 'kiss');
  assert.ok(emotionMs('short') >= 3500 && emotionMs('x'.repeat(10000)) <= 20000);
});
await test('the wake word', () => {
  for (const t of ['Apex', 'Hey Apex.', 'a pex', 'एपेक्स', 'OK apex']) assert.ok(matchWake(t)?.matched, t);
  assert.equal(matchWake('Apex, what is the time').rest.toLowerCase().replace(/[^a-z ]/g, '').trim(), 'what is the time');
  for (const t of ['the apex of the mountain', 'Alex', 'apps', 'hello there']) assert.ok(!matchWake(t)?.matched, t);
});
await test('library voice commands', () => {
  for (const [t, kind] of [['next song', 'next'], ['Skip.', 'next'], ['Hey Apex, next', 'next'], ['previous song', 'previous'], ['go back', 'previous'], ['shuffle my library', 'shuffle'], ['play my library', 'library'], ['play my songs', 'library']]) assert.equal(parseDeviceCommand(t)?.kind, kind, t);
  assert.equal(parseDeviceCommand('play kesariya')?.kind, 'play');
  assert.equal(parseDeviceCommand('play a joke'), null);
  assert.equal(parseDeviceCommand('back'), null);
});
await test('the music library keeps one copy of each song and can be changed', async () => {
  await clearLibrary();
  await addSongs([{ id: 'dQw4w9WgXcQ', title: 'One', channel: 'A' }, { id: '3JZ_D3ELwOQ', title: 'Two', channel: 'B' }]);
  await addSongs([{ id: 'dQw4w9WgXcQ', title: 'One again', channel: 'A' }, { id: 'bad', title: 'x' }]);
  assert.equal(getLibrary().length, 2);
  await removeSong('dQw4w9WgXcQ');
  assert.deepEqual(getLibrary().map((s) => s.id), ['3JZ_D3ELwOQ']);
  await clearLibrary();
  assert.equal(getLibrary().length, 0);
  assert.equal(LIBRARY_MAX, 200);
});
await test('playlist links and ids', () => {
  assert.equal(playlistIdFrom('https://www.youtube.com/playlist?list=PLabcdefghijklmnop12'), 'PLabcdefghijklmnop12');
  assert.equal(playlistIdFrom('not a link'), '');
});
await test('runaway text in AI answers is removed', () => {
  const bad = `नमस्ते${'़'.repeat(300)} दोस्त`;
  const clean = sanitizeReply(bad);
  assert.ok(clean.length < 40, `length ${clean.length}`);
  assert.ok(sanitizeReply('aaaaaaaaaaaaaaaaaaaa hello').length < 20);
  assert.equal(sanitizeReply('Normal Hindi: मैं ठीक हूँ।'), 'Normal Hindi: मैं ठीक हूँ।');
  assert.equal(sanitizeReply('Hello, how are you?'), 'Hello, how are you?');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
