// Picks the best built-in browser voice (the main voice of APEX, also the backup if a cloud voice fails) and tunes it so it
// sounds like the gender the user chose.
const FEMALE_NAME = /female|woman|zira|heera|neerja|swara|kalpana|aria|jenny|samantha|susan|hazel|veena|lekha|priya|aditi|raveena|karen|tessa|moira|fiona|sara\b|emma|google\s*(?:हिन्दी|hindi)|google\s*uk\s*english\s*female|siri\s*female/i;
const MALE_NAME = /\bmale\b|\bman\b|david|mark\b|ravi|hemant|prabhat|madhur|guy\b|ryan|george|james|daniel|rishi|aarav|arjun|brian|christopher|eric|roger|thomas|alex\b|google\s*uk\s*english\s*male/i;
const NATURAL = /natural|neural|online|enhanced|premium/i;

export function scoreVoice(voice, lang, wantMale) {
  const name = String(voice.name || '');
  const tag = String(voice.lang || '').replace('_', '-');
  let score = 0;
  if (tag.toLowerCase() === lang.toLowerCase()) score += 4;
  else if (tag.toLowerCase().startsWith(lang.slice(0, 2).toLowerCase())) score += 2;
  else return -100;
  const female = FEMALE_NAME.test(name);
  const male = MALE_NAME.test(name) && !female;
  if (wantMale) { if (male) score += 20; if (female) score -= 20; }
  else { if (female) score += 20; if (male) score -= 20; }
  if (NATURAL.test(name)) score += 3;      // neural / "natural" voices sound far less robotic
  if (voice.localService === false) score += 1;
  return score;
}

// Returns { voice, knownGender } where knownGender is true when the name clearly matches the wanted gender.
export function pickBrowserVoice(synth, lang, wantMale) {
  let voices = [];
  try { voices = synth.getVoices() || []; } catch { voices = []; }
  const base = lang.slice(0, 2).toLowerCase();
  const pool = voices.filter((voice) => String(voice.lang || '').toLowerCase().startsWith(base));
  if (!pool.length) return { voice: null, knownGender: false };
  const ranked = pool.map((voice) => ({ voice, score: scoreVoice(voice, lang, wantMale) })).sort((a, b) => b.score - a.score);
  const best = ranked[0];
  const name = String(best.voice.name || '');
  const knownGender = wantMale ? MALE_NAME.test(name) && !FEMALE_NAME.test(name) : FEMALE_NAME.test(name);
  return { voice: best.voice, knownGender };
}

// Natural pacing: slightly under 1 for Hindi/English reads as calm speech. When no clearly male voice exists on the
// device, a lower pitch is the closest thing to a male voice (the voice file itself cannot be swapped).
export function tuneUtterance(utterance, { hindi, wantMale, knownGender }) {
  utterance.rate = hindi ? 0.95 : 0.98;
  if (wantMale) utterance.pitch = knownGender ? 0.92 : 0.7;
  else utterance.pitch = knownGender ? 1 : 1.12;
}

// Voices load a moment after the page opens in some browsers: touch the list early so it is filled when needed.
export function warmVoices() {
  try {
    const synth = window.speechSynthesis;
    if (!synth) return;
    synth.getVoices();
    synth.addEventListener?.('voiceschanged', () => synth.getVoices());
  } catch { /* speech synthesis not available */ }
}

// APEX speaks with the phone's or browser's own voice. A cloud voice is tried first only when the server has one set up; if that
// cannot speak (wrong key, allowance used up), this voice takes over, so APEX is never silent. It is ON by default;
// to turn it off run  localStorage.setItem('apex-browser-voice','0')  in the browser console.
export function allowBrowserVoice() {
  try { return localStorage.getItem('apex-browser-voice') !== '0'; } catch { return true; }
}
