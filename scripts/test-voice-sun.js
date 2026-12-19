// Tests for the male-voice choice (public/js/voicepick.js) and the day/night check used by the weather card.
import { pickBrowserVoice, tuneUtterance, listVoices } from '../public/js/voicepick.js';
import { isDaytime } from '../src/web.js';

let passed = 0, failed = 0;
const check = (name, ok, detail = '') => { if (ok) { passed += 1; console.log(`✓ ${name}`); } else { failed += 1; console.log(`✗ ${name} ${detail}`); } };
const synthOf = (voices) => ({ getVoices: () => voices });
const v = (name, lang, localService = true) => ({ name, lang, localService });
const store = {};
globalThis.localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, x) => { store[k] = String(x); }, removeItem: (k) => { delete store[k]; } };
const tuned = (picked, opts) => { const u = {}; tuneUtterance(u, { hindi: false, wantMale: true, ...opts, knownGender: picked.knownGender }); return u; };

// 1. A real male voice wins over the default Google US English.
{
  const synth = synthOf([v('Google US English', 'en-US', false), v('Google UK English Male', 'en-GB', false), v('Google UK English Female', 'en-GB', false)]);
  const p = pickBrowserVoice(synth, 'en-IN', true);
  check('male picks a voice named male', p.voice.name === 'Google UK English Male' && p.knownGender === true, JSON.stringify(p));
  check('known male voice keeps a natural pitch', tuned(p).pitch >= 0.9);
  const f = pickBrowserVoice(synth, 'en-IN', false);
  check('female still uses Google US English', f.voice.name === 'Google US English' && f.knownGender === true);
}
// 2. Phone voices with no gender in the name: pitch goes clearly lower.
{
  const synth = synthOf([v('English United States', 'en-US'), v('English United Kingdom', 'en-GB'), v('English India', 'en-IN')]);
  const p = pickBrowserVoice(synth, 'en-IN', true);
  check('male without a male-named voice is not "known"', p.knownGender === false);
  check('male pitch is lowered, but gently (no alien sound)', tuned(p).pitch <= 0.85 && tuned(p).pitch >= 0.78, String(tuned(p).pitch));
}
// 3. The bug: a voice picked by hand used to count as "known male" and kept a female sound.
{
  const synth = synthOf([v('English United States', 'en-US'), v('English United Kingdom', 'en-GB')]);
  localStorage.setItem('apex-voice-male-en', 'English United Kingdom');
  const p = pickBrowserVoice(synth, 'en-IN', true);
  check('hand-picked unnamed voice is used', p.voice.name === 'English United Kingdom' && p.chosen === true);
  check('hand-picked unnamed voice is not treated as known male', p.knownGender === false);
  check('hand-picked unnamed voice gets the gentle male pitch', tuned(p).pitch <= 0.85 && tuned(p).pitch >= 0.78, String(tuned(p).pitch));
  localStorage.setItem('apex-voice-male-en', 'Microsoft David');
  const named = pickBrowserVoice(synthOf([v('Microsoft David', 'en-US')]), 'en-IN', true);
  check('hand-picked voice named male is known male', named.knownGender === true && tuned(named).pitch >= 0.9);
  localStorage.removeItem('apex-voice-male-en');
}
// 4. Settings list: male voices come first for a male choice.
{
  const synth = synthOf([v('Google US English', 'en-US'), v('English India', 'en-IN'), v('Microsoft Ravi', 'en-IN')]);
  const male = listVoices(synth, 'en', true).map((x) => x.name);
  check('male list starts with the male voice', male[0] === 'Microsoft Ravi', male.join(','));
  const female = listVoices(synth, 'en', false).map((x) => x.name);
  check('female list still starts with Google US English', female[0] === 'Google US English', female.join(','));
}
// 5. Day and night from the sun's position.
{
  const at = (lat, lon, iso) => isDaytime(lat, lon, new Date(iso));
  check('Gaya 10:24 pm is night', at(24.8, 85.0, '2026-12-13T16:54:00Z') === false);
  check('Gaya noon is day', at(24.8, 85.0, '2026-12-14T06:30:00Z') === true);
  check('Gaya 05:50 is still night', at(24.8, 85.0, '2026-12-14T00:20:00Z') === false);
  check('Gaya 07:10 is day', at(24.8, 85.0, '2026-12-14T01:40:00Z') === true);
  check('Gaya 18:00 is night', at(24.8, 85.0, '2026-12-14T12:30:00Z') === false);
  check('London midnight is night', at(51.5, -0.1, '2026-12-14T00:00:00Z') === false);
  check('Sydney afternoon is day', at(-33.9, 151.2, '2026-12-14T03:00:00Z') === true);
  check('bad input falls back to day', isDaytime(NaN, 10, new Date()) === true);
}
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
