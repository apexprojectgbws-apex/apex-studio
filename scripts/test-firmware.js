// Tests for the firmware facts and the flash-command builder shown on the Voice device page.
//
//   node scripts/test-firmware.js
import assert from 'node:assert/strict';
import { FIRMWARE, FLASH_MAP, PARTITIONS, DEVICE_TOOLS, cleanPort, buildFlashCommand } from '../public/js/firmware.js';

let passed = 0; let failed = 0;
function test(name, fn) {
  try { fn(); passed += 1; console.log(`✓ ${name}`); }
  catch (error) { failed += 1; console.log(`✗ ${name}\n    ${error.stack?.split('\n').slice(0, 4).join('\n    ') || error}`); }
}

test('the flash map matches the board layout: bootloader, table, otadata, app, assets', () => {
  assert.deepEqual(FLASH_MAP, [['bootloader.bin', '0x0'], ['partition-table.bin', '0x8000'], ['ota_data_initial.bin', '0xd000'], ['xiaozhi.bin', '0x20000'], ['generated_assets.bin', '0x800000']]);
  const addresses = FLASH_MAP.map(([, a]) => Number.parseInt(a, 16));
  assert.deepEqual([...addresses].sort((a, b) => a - b), addresses, 'written in address order');
  assert.equal(new Set(addresses).size, addresses.length);
});

test('the partition list is consistent (no overlaps, inside 16 MB)', () => {
  const sizes = { 'KB': 1024, 'MB': 1024 * 1024 };
  const spans = PARTITIONS.map(([, address, size]) => { const [n, unit] = size.split(' '); const start = Number.parseInt(address, 16); return [start, start + Number(n) * sizes[unit]]; });
  for (let i = 1; i < spans.length; i += 1) assert.ok(spans[i][0] >= spans[i - 1][1], `partition ${i} starts after the previous ends`);
  assert.ok(spans.at(-1)[1] <= 16 * 1024 * 1024);
});

test('the flash command is the documented esptool command', () => {
  const command = buildFlashCommand('COM5');
  assert.equal(command, 'python -m esptool --chip esp32s3 -p COM5 -b 460800 --before default-reset --after hard-reset write-flash --flash-mode dio --flash-freq 80m --flash-size 16MB 0x0 bootloader.bin 0x8000 partition-table.bin 0xd000 ota_data_initial.bin 0x20000 xiaozhi.bin 0x800000 generated_assets.bin');
});

test('port names are cleaned so nothing odd can be pasted into a command', () => {
  assert.equal(cleanPort('COM3'), 'COM3');
  assert.equal(cleanPort(' COM12 '), 'COM12');
  assert.equal(cleanPort('/dev/ttyUSB0'), '/dev/ttyUSB0');
  for (const bad of ['', undefined, null, 'COM3; del *', 'COM3 && calc', '$(whoami)', 'a', 'x'.repeat(60), 'COM 3', 'COM3\n']) assert.equal(cleanPort(bad), 'COM3', JSON.stringify(bad));
  assert.ok(!buildFlashCommand('COM3; rm -rf /').includes('rm'));
});

test('firmware facts are present and sensible', () => {
  assert.equal(FIRMWARE.version, '2.6.0');
  assert.equal(FIRMWARE.board, 'apex-custom');
  assert.match(FIRMWARE.chip, /ESP32-S3/);
  assert.match(FIRMWARE.display, /SH1106/);
  assert.ok(DEVICE_TOOLS.includes('audio_speaker.set_volume') && DEVICE_TOOLS.includes('screen.set_brightness'));
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
