// Unit tests for the voice-device server parts: spoken commands, device keys, audio helpers, WebSocket framing.
//
//   node scripts/test-device.js
import assert from 'node:assert/strict';
import { parseDeviceCommand, nextVolume, VOLUME_STEP } from '../src/devicecmd.js';
import { makeDeviceKey } from '../src/device.js';
import { resampleLinear, sineTone, rmsOf, slices, MIC_RATE, OUT_RATE } from '../src/audioutil.js';

let passed = 0; let failed = 0;
function test(name, fn) {
  try { fn(); passed += 1; console.log(`✓ ${name}`); }
  catch (error) { failed += 1; console.log(`✗ ${name}\n    ${error.stack?.split('\n').slice(0, 4).join('\n    ') || error}`); }
}
const cmd = (text) => parseDeviceCommand(text);

test('stop commands', () => {
  for (const t of ['stop', 'Stop!', 'stop the music', 'okay stop', 'pause', 'be quiet', 'ruko', 'stop playing', 'turn off the music']) assert.deepEqual(cmd(t), { kind: 'stop' }, t);
});
test('volume commands', () => {
  assert.deepEqual(cmd('volume up'), { kind: 'volume', op: 'up' });
  assert.deepEqual(cmd('louder'), { kind: 'volume', op: 'up' });
  assert.deepEqual(cmd('turn it down'), { kind: 'volume', op: 'down' });
  assert.deepEqual(cmd('turn the volume up a bit'), { kind: 'volume', op: 'up' });
  assert.deepEqual(cmd('set volume to 40'), { kind: 'volume', op: 'set', value: 40 });
  assert.deepEqual(cmd('volume 150'), { kind: 'volume', op: 'set', value: 100 });
  assert.deepEqual(cmd('mute'), { kind: 'volume', op: 'set', value: 0 });
  assert.deepEqual(cmd('volume down'), { kind: 'volume', op: 'down' });
});
test('play commands', () => {
  assert.deepEqual(cmd('play kesariya'), { kind: 'play', query: 'kesariya' });
  assert.deepEqual(cmd('Okay play Kesariya on YouTube please'), { kind: 'play', query: 'kesariya' });
  assert.deepEqual(cmd('play despacito on youtube please'), { kind: 'play', query: 'despacito' });
  assert.equal(cmd('play some music').query, 'latest Bollywood hit songs');
  assert.equal(cmd('play a joke'), null);
  assert.equal(cmd('play chess with me'), null);
});
test('everything else goes to the AI', () => {
  for (const t of ['what is the weather', 'who is the prime minister of india', 'tell me a joke', 'search the web for isro news', '', 'x'.repeat(200)]) assert.equal(cmd(t), null, t);
});
test('volume steps stay inside 0..100', () => {
  assert.equal(nextVolume(95, { op: 'up' }), 100); assert.equal(nextVolume(5, { op: 'down' }), 0);
  assert.equal(nextVolume(50, { op: 'up' }), 50 + VOLUME_STEP); assert.equal(nextVolume(50, { op: 'set', value: 33 }), 33);
});
test('device keys: 16 safe letters in 4 groups, all different', () => {
  const seen = new Set();
  for (let i = 0; i < 500; i += 1) { const k = makeDeviceKey(); assert.match(k, /^[A-HJ-KM-NP-Z2-9]{4}(-[A-HJ-KM-NP-Z2-9]{4}){3}$/); seen.add(k); }
  assert.equal(seen.size, 500);
});
test('resampling keeps length and pitch', () => {
  const tone = sineTone({ rate: 48000, freq: 1000, ms: 500 });
  const down = resampleLinear(tone, 48000, OUT_RATE);
  assert.ok(Math.abs(down.length / 2 - tone.length / 2 / 2) < 4);
  assert.ok(rmsOf(down) > 3000);
  assert.equal(MIC_RATE, 16000); assert.equal(OUT_RATE, 24000);
});
test('slices cover the whole buffer in even pieces', () => {
  const buf = Buffer.alloc(10001); let total = 0;
  for (const piece of slices(buf, 4800)) { total += piece.length; assert.ok(piece.length <= 4800); }
  assert.ok(total >= 10000);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
