// Facts about the APEX voice-device firmware (read from the firmware files) and the flash command builder.
// Plain data and pure functions, so they can be tested without a browser.
export const FIRMWARE = {
  name: 'XiaoZhi',
  version: '2.6.0',
  idf: 'ESP-IDF 6.1.1',
  built: '2 Dec 2026',
  board: 'apex-custom',
  chip: 'ESP32-S3 N16R8 (16 MB flash, 8 MB PSRAM)',
  display: 'SH1106 128×64 OLED (I²C)',
  mic: 'INMP441 (I²S)',
  amp: 'MAX98357A (I²S)',
  cloud: 'api.tenclass.net/xiaozhi (XiaoZhi cloud)',
};

// File and flash address, in the order they are written. Must match the firmware kit.
export const FLASH_MAP = [
  ['bootloader.bin', '0x0'],
  ['partition-table.bin', '0x8000'],
  ['ota_data_initial.bin', '0xd000'],
  ['xiaozhi.bin', '0x20000'],
  ['generated_assets.bin', '0x800000'],
];

export const PARTITIONS = [
  ['nvs (Wi-Fi, activation)', '0x9000', '16 KB'],
  ['otadata', '0xD000', '8 KB'],
  ['ota_0 (app)', '0x20000', '4032 KB'],
  ['ota_1 (app, for updates)', '0x410000', '4032 KB'],
  ['assets (font)', '0x800000', '8 MB'],
];

// Tools the firmware offers to the cloud AI by itself (not APEX tools).
export const DEVICE_TOOLS = ['get_device_status', 'audio_speaker.set_volume', 'screen.set_brightness', 'screen.set_theme', 'get_system_info', 'reboot', 'upgrade_firmware'];

// Only letters, digits and . _ / - are allowed in a port name (COM3, /dev/ttyUSB0); anything else falls back to COM3.
export function cleanPort(value) {
  const port = String(value ?? '').trim();
  return /^[A-Za-z0-9_./-]{2,40}$/.test(port) ? port : 'COM3';
}

export function buildFlashCommand(port) {
  const files = FLASH_MAP.map(([file, address]) => `${address} ${file}`).join(' ');
  return `python -m esptool --chip esp32s3 -p ${cleanPort(port)} -b 460800 --before default-reset --after hard-reset write-flash --flash-mode dio --flash-freq 80m --flash-size 16MB ${files}`;
}
