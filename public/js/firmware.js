// Facts about the APEX Voice firmware (the Arduino sketch in APEX_Voice_Firmware) shown on the Voice device page.
// Plain data and pure functions, so they can be tested without a browser.
export const FIRMWARE = {
  name: 'APEX Voice',
  version: '1.1.0',
  protocol: 1,
  board: 'ESP32-S3 DevKit N16R8',
  chip: 'ESP32-S3 (16 MB flash, 8 MB PSRAM)',
  display: 'SH1106 128×64 OLED (I²C, address 0x3C)',
  mic: 'INMP441 (I²S)',
  amp: 'MAX98357A (I²S) with a 4 Ω speaker',
};

// Default wiring (the same as the APEX wiring diagram). Every pin can be changed on the device's setup page.
export const PINS = [
  ['Microphone + amplifier', 'BCLK / SCK', 'GPIO 5', 'shared by both'],
  ['Microphone + amplifier', 'LRC / WS', 'GPIO 6', 'shared by both'],
  ['Microphone INMP441', 'SD (data out)', 'GPIO 4', 'L/R pin to GND'],
  ['Amplifier MAX98357A', 'DIN (data in)', 'GPIO 7', 'SD pin to 3V3, GAIN open'],
  ['OLED SH1106', 'SDA', 'GPIO 1', 'VCC 3V3'],
  ['OLED SH1106', 'SCL', 'GPIO 2', ''],
  ['Button', 'one side', 'GPIO 0 (BOOT)', 'other side to GND'],
];

// Arduino IDE settings (Tools menu). A wrong value here is the most common reason for "it does not start".
export const ARDUINO_SETTINGS = [
  ['Board', 'ESP32S3 Dev Module (Arduino-ESP32 core 3.x)'],
  ['PSRAM', 'OPI PSRAM'],
  ['Flash Size', '16MB (128Mb)'],
  ['Partition Scheme', '16M Flash (3MB APP/9.9MB FATFS)'],
  ['USB CDC On Boot', 'Enabled (so the serial monitor works)'],
  ['Upload Speed', '921600 (use 115200 if upload fails)'],
];

export const WIFI_SETUP = [
  'Power the device. With no Wi-Fi saved, it opens its own Wi-Fi called APEX-Setup-XXXX (the password is shown on its screen).',
  'Join that Wi-Fi with your phone. The setup page opens by itself (or go to 192.168.4.1).',
  'Pick your home Wi-Fi, type its password, paste the Server address and Device key from this page, and press Save.',
  'The device restarts, joins your Wi-Fi and shows Ready. Press the button and talk.',
];

export const BUTTON_HELP = [
  ['Tap while Ready', 'Start listening. Stop talking and it answers by itself.'],
  ['Tap while listening', 'Finish now.'],
  ['Tap while it talks', 'Stop and listen again.'],
  ['Say “Apex” while Ready', 'Same as a tap: it starts listening (needs Wi-Fi and Studio). “Apex, what is the time” works in one go.'],
  ['Tap while music plays', 'Stop the music. Two quick taps: next song from your library.'],
  ['Hold 3 seconds', 'Open the setup page again (Wi-Fi, server, pins).'],
];

// Only letters, digits and . _ / - are allowed in a port name (COM3, /dev/ttyUSB0); anything else falls back to COM3.
export function cleanPort(value) {
  const port = String(value ?? '').trim();
  return /^[A-Za-z0-9_./-]{2,40}$/.test(port) ? port : 'COM3';
}

// Device keys look like ABCD-EFGH-JKMN-PQRS (no 0, O, 1, I or L). Used to check what is pasted in the form.
export function isDeviceKey(value) {
  return /^[A-HJ-KM-NP-Z2-9]{4}(-[A-HJ-KM-NP-Z2-9]{4}){3}$/.test(String(value ?? '').trim().toUpperCase());
}

// The address the device needs, from the address of this page: http://host:port or https://host.
export function serverAddress(wsUrl) {
  return String(wsUrl || '').replace(/^wss:/i, 'https:').replace(/^ws:/i, 'http:').replace(/\/device\/ws\/?$/i, '');
}
