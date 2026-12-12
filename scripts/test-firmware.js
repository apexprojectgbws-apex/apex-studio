// Tests for the firmware facts shown on the Voice device page.
//
//   node scripts/test-firmware.js
import assert from 'node:assert/strict';
import { FIRMWARE, PINS, ARDUINO_SETTINGS, WIFI_SETUP, cleanPort, isDeviceKey, serverAddress } from '../public/js/firmware.js';
import { makeDeviceKey } from '../src/device.js';

let passed = 0; let failed = 0;
function test(name, fn) {
  try { fn(); passed += 1; console.log(`✓ ${name}`); }
  catch (error) { failed += 1; console.log(`✗ ${name}\n    ${error.stack?.split('\n').slice(0, 4).join('\n    ') || error}`); }
}

test('firmware facts match the sketch', () => {
  assert.equal(FIRMWARE.name, 'APEX Voice');
  assert.equal(FIRMWARE.version, '1.1.0');
  assert.match(FIRMWARE.chip, /ESP32-S3/);
  assert.match(FIRMWARE.display, /SH1106/);
});

test('the wiring table uses the diagram pins and no pin is used twice by different parts', () => {
  const pin = (label) => PINS.find((row) => row[1].startsWith(label))[2];
  assert.equal(pin('BCLK'), 'GPIO 5'); assert.equal(pin('LRC'), 'GPIO 6'); assert.equal(pin('SD (data out)'), 'GPIO 4');
  assert.equal(pin('DIN'), 'GPIO 7'); assert.equal(pin('SDA'), 'GPIO 1'); assert.equal(pin('SCL'), 'GPIO 2');
  const used = PINS.map((row) => row[2]).filter((p) => !/shared/.test(p));
  assert.equal(new Set(used).size, used.length);
});

test('Arduino settings name PSRAM and the 16 MB partition scheme', () => {
  const map = Object.fromEntries(ARDUINO_SETTINGS);
  assert.match(map.PSRAM, /OPI/); assert.match(map['Partition Scheme'], /16M Flash/); assert.match(map.Board, /ESP32S3/);
  assert.ok(WIFI_SETUP.length >= 4);
});

test('port names are cleaned so nothing odd can be pasted into a command', () => {
  assert.equal(cleanPort(' COM12 '), 'COM12'); assert.equal(cleanPort('/dev/ttyUSB0'), '/dev/ttyUSB0');
  for (const bad of ['', undefined, null, 'COM3; del *', '$(whoami)', 'a', 'x'.repeat(60), 'COM 3']) assert.equal(cleanPort(bad), 'COM3', JSON.stringify(bad));
});

test('device keys: generated keys pass the page check and typos do not', () => {
  for (let i = 0; i < 200; i += 1) assert.ok(isDeviceKey(makeDeviceKey()));
  assert.ok(isDeviceKey(' abcd-efgh-jkmn-pqrs '));
  for (const bad of ['', 'ABCD-EFGH-JKMN', 'ABCD-EFGH-JKMN-PQR0', 'ABCDEFGHJKMNPQRS', 'ABCD-EFGH-JKMN-PQRSX']) assert.ok(!isDeviceKey(bad), bad);
});

test('server address is derived from the websocket address', () => {
  assert.equal(serverAddress('wss://apex.onrender.com/device/ws'), 'https://apex.onrender.com');
  assert.equal(serverAddress('ws://192.168.1.5:4173/device/ws'), 'http://192.168.1.5:4173');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
