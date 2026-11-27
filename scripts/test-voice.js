// Checks the Piper voices on this computer: speaks an English and a Hindi sentence with each installed voice
// and saves the WAV files in data/voice-test/ so you can listen to them.
//   Run:  npm run test:voice
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../src/config.js';
import { synthesize, ttsStatus, stopTts, VOICES } from '../src/tts.js';
import { ensureVoices } from '../src/voicesetup.js';

const outDir = path.join(ROOT, 'data', 'voice-test');
fs.mkdirSync(outDir, { recursive: true });
const samples = {
  en: 'Hello, I am APEX. Your voice assistant is working.',
  hi: 'नमस्ते, मैं एपेक्स हूँ। आपका वॉयस असिस्टेंट काम कर रहा है।',
};
let failures = 0;
console.log('Checking Piper and the voice files (the first run downloads about 250 MB)...');
await ensureVoices({ force: true });
console.log(`Models folder: ${path.join(ROOT, 'models', 'piper')}\n`);
for (const gender of ['female', 'male']) {
  const status = ttsStatus(gender);
  for (const lang of ['en', 'hi']) {
    const name = VOICES[gender][lang];
    const installed = lang === 'en' ? status[`${gender}Ready`] : status[`${gender}HindiReady`];
    if (!installed) { console.log(`SKIP  ${gender.padEnd(6)} ${lang}  ${name} (files not installed)`); continue; }
    try {
      // Speak with this exact gender; the text language decides the voice.
      const started = Date.now();
      const audio = await synthesize(samples[lang], { gender });
      const file = path.join(outDir, `${gender}-${lang}.wav`);
      fs.writeFileSync(file, audio);
      console.log(`PASS  ${gender.padEnd(6)} ${lang}  ${name}  ${(audio.length / 1024).toFixed(0)} KB in ${((Date.now() - started) / 1000).toFixed(1)}s -> ${file}`);
    } catch (error) {
      failures += 1;
      console.log(`FAIL  ${gender.padEnd(6)} ${lang}  ${name}: ${error.message}`);
    }
  }
}
stopTts();
console.log(failures ? `\n${failures} test(s) failed. Fix the message above, then run this again.` : '\nDone. Open the .wav files in data\\voice-test to listen.');
process.exit(failures ? 1 : 0);
