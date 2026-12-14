// Picks the best built-in browser voice (the main voice of APEX, also the backup if a cloud voice fails) and tunes it so it
// sounds like the gender the user chose.
//
// How the choice is made (in this order):
//   1. A voice the user picked by hand in Settings > Assistant voice (saved per gender and language in this browser).
//   2. A voice whose name clearly says male or female (Microsoft David / Zira, Hemant / Kalpana, Madhur / Swara, Google ... Female ...).
//   3. The best voice for the language; a lower or higher pitch then moves it towards the wanted gender.
const FEMALE_NAME = /female|woman|girl|zira|heera|neerja|swara|kalpana|aria\b|jenny|samantha|susan|hazel|veena|lekha|priya|aditi|raveena|karen|tessa|moira|fiona|sara\b|emma|libby|sonia|natasha|clara|michelle|ana\b|elsa|nanami|google\s*(?:हिन्दी|hindi)|siri\s*female/i;
const MALE_NAME = /\bmale\b|\bman\b|\bboy\b|david|\bmark\b|ravi\b|hemant|prabhat|madhur|\bguy\b|ryan|george|james|daniel|rishi|aarav|arjun|brian|christopher|eric\b|roger|thomas|alex\b|sean\b|connor|liam|andrew|steffan|mitchell|keita|google\s*uk\s*english\s*male|siri\s*male/i;
const NATURAL = /natural|neural|online|enhanced|premium/i;
const KEY = (gender, base) => `apex-voice-${gender === 'female' ? 'female' : 'male'}-${base}`;

// In Chrome the English voice defaults to "Google US English" (en-US) unless the user picked another one in Settings.
const DEFAULT_ENGLISH = /^google us english$/i;
const isDefaultEnglish = (voice) => DEFAULT_ENGLISH.test(String(voice.name || '').trim()) && /^en[-_]us$/i.test(String(voice.lang || ''));

const isFemaleName = (name) => FEMALE_NAME.test(name);
const isMaleName = (name) => MALE_NAME.test(name) && !FEMALE_NAME.test(name);

export function scoreVoice(voice, lang, wantMale) {
  const name = String(voice.name || '');
  const tag = String(voice.lang || '').replace('_', '-');
  let score = 0;
  if (tag.toLowerCase() === lang.toLowerCase()) score += 4;
  else if (tag.toLowerCase().startsWith(lang.slice(0, 2).toLowerCase())) score += 2;
  else return -100;
  const female = isFemaleName(name);
  const male = isMaleName(name);
  if (wantMale) { if (male) score += 20; if (female) score -= 20; }
  else { if (female) score += 20; if (male) score -= 20; }
  if (NATURAL.test(name)) score += 3;      // neural / "natural" voices sound far less robotic
  if (voice.localService === false) score += 1;
  return score;
}

const storageGet = (key) => { try { return localStorage.getItem(key) || ''; } catch { return ''; } };
const storageSet = (key, value) => { try { if (value) localStorage.setItem(key, value); else localStorage.removeItem(key); } catch { /* storage unavailable */ } };

export function getSavedVoiceName(gender, base) { return storageGet(KEY(gender, base)); }
export function saveVoiceName(gender, base, name) { storageSet(KEY(gender, base), name); }

function allVoices(synth) {
  try { return Array.from(synth.getVoices() || []); } catch { return []; }
}

// Every voice for a language ("en" or "hi"), best match for the wanted gender first. Used by the Settings page.
export function listVoices(synth, base, wantMale) {
  const lang = base === 'hi' ? 'hi-IN' : 'en-IN';
  return allVoices(synth)
    .filter((voice) => String(voice.lang || '').replace('_', '-').toLowerCase().startsWith(base))
    .map((voice) => ({ voice, score: scoreVoice(voice, lang, wantMale) }))
    .sort((a, b) => (base === 'en' && !wantMale ? Number(isDefaultEnglish(b.voice)) - Number(isDefaultEnglish(a.voice)) : 0) || b.score - a.score || String(a.voice.name).localeCompare(String(b.voice.name)))
    .map((item) => item.voice);
}

// Returns { voice, knownGender, chosen } where knownGender is true when the name clearly matches the wanted gender
// (or the user chose that voice), and chosen is true when it is the user's own pick.
export function pickBrowserVoice(synth, lang, wantMale) {
  const base = lang.slice(0, 2).toLowerCase();
  const pool = allVoices(synth).filter((voice) => String(voice.lang || '').replace('_', '-').toLowerCase().startsWith(base));
  if (!pool.length) return { voice: null, knownGender: false, chosen: false };
  const saved = getSavedVoiceName(wantMale ? 'male' : 'female', base);
  if (saved) {
    const own = pool.find((voice) => voice.name === saved);
    if (own) return { voice: own, knownGender: wantMale ? isMaleName(own.name) : isFemaleName(own.name), chosen: true };
  }
  if (base === 'en' && !wantMale) {
    const google = pool.find(isDefaultEnglish);
    if (google) return { voice: google, knownGender: true, chosen: false };
  }
  const ranked = pool.map((voice) => ({ voice, score: scoreVoice(voice, lang, wantMale) })).sort((a, b) => b.score - a.score);
  let best = ranked[0];
  let name = String(best.voice.name || '');
  let knownGender = wantMale ? isMaleName(name) : isFemaleName(name);
  if (!knownGender && wantMale && base === 'en') {
    // No voice says "male": keep Chrome's default English voice (Google US English) and lower its pitch.
    const google = pool.find(isDefaultEnglish);
    if (google) { best = { voice: google }; name = String(google.name || ''); }
  }
  return { voice: best.voice, knownGender, chosen: false };
}

// Natural pacing: slightly under 1 for Hindi/English reads as calm speech. When no clearly male voice exists on the
// device, a lower pitch is the closest thing to a male voice (some phone voices ignore pitch, so Settings lets you pick one by hand).
export function tuneUtterance(utterance, { hindi, wantMale, knownGender }) {
  utterance.rate = hindi ? 0.95 : 0.98;
  if (wantMale) { utterance.pitch = knownGender ? 0.95 : 0.55; if (!knownGender) utterance.rate = hindi ? 0.9 : 0.93; }
  else utterance.pitch = knownGender ? 1 : 1.15;
}

// What Settings shows for one language: the voice that will speak and whether it is a real male/female voice.
export function describeVoice(synth, base, wantMale) {
  const lang = base === 'hi' ? 'hi-IN' : 'en-IN';
  const { voice, knownGender, chosen } = pickBrowserVoice(synth, lang, wantMale);
  return { voice, knownGender, chosen };
}

// Voices load a moment after the page opens in some browsers: touch the list early so it is filled when needed.
// onChange (optional) is called when the browser finishes loading its voice list.
export function warmVoices(onChange) {
  try {
    const synth = window.speechSynthesis;
    if (!synth) return;
    synth.getVoices();
    synth.addEventListener?.('voiceschanged', () => { synth.getVoices(); try { onChange?.(); } catch { /* ignore */ } });
  } catch { /* speech synthesis not available */ }
}

// APEX speaks with the phone's or browser's own voice. A cloud voice is tried first only when the server has one set up; if that
// cannot speak (wrong key, allowance used up), this voice takes over, so APEX is never silent. It is ON by default;
// to turn it off run  localStorage.setItem('apex-browser-voice','0')  in the browser console.
export function allowBrowserVoice() {
  try { return localStorage.getItem('apex-browser-voice') !== '0'; } catch { return true; }
}
