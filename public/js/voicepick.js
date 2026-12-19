// Picks the best built-in browser voice (the main voice of APEX, also the backup if a cloud voice fails) and tunes it so it
// sounds like the gender the user chose.
//
// How the choice is made (in this order):
//   1. A voice the user picked by hand in Settings > Assistant voice (saved per gender and language in this browser).
//   2. A voice whose name clearly says male or female (Microsoft David / Zira, Hemant / Kalpana, Madhur / Swara, Google ... Female ...).
//   3. The best voice for the language; a lower or higher pitch then moves it towards the wanted gender.
// The name, and the voice address (voiceURI), are both checked: Android puts "#female_1" / "#male_1" in the address, and iPhones
// put the voice name at the end of it ("com.apple.voice.compact.en-IN.Rishi").
const FEMALE_NAME = /female|woman|girl|zira|heera|neerja|swara|kalpana|aria\b|jenny|samantha|susan|hazel|veena|lekha|priya|aditi|raveena|karen|tessa|moira|fiona|sara\b|emma|libby|sonia|natasha|clara|michelle|\bana\b|elsa|nanami|allison|ava\b|nicky|zoe\b|kate\b|serena|martha|catherine|victoria|shelley|sandy|joelle|kathy|ellen|milena|laura|monica|paulina|amelie|anna\b|yuna|mei-?jia|ting-?ting|sin-?ji|kyoko|google\s*(?:हिन्दी|hindi)|siri\s*female|[#-]female|female[_-]/i;
const MALE_NAME = /\bmale\b|\bman\b|\bboy\b|david|\bmark\b|\bravi\b|hemant|prabhat|madhur|\bguy\b|ryan|george|james|daniel|rishi|aarav|arjun|brian|christopher|eric\b|roger|thomas|alex\b|sean\b|connor|liam|andrew|steffan|mitchell|keita|aaron|arthur|\bfred\b|gordon|oliver|albert|bruce|ralph|junior|\bevan\b|nathan|\blee\b|\btom\b|jorge|diego|luca\b|maged|xander|google\s*uk\s*english\s*male|siri\s*male|#male|male[_-]/i;
const NATURAL = /natural|neural|online|enhanced|premium/i;
const KEY = (gender, base) => `apex-voice-${gender === 'female' ? 'female' : 'male'}-${base}`;

// In Chrome the English voice defaults to "Google US English" (en-US) unless the user picked another one in Settings.
const DEFAULT_ENGLISH = /^google us english$/i;
const isDefaultEnglish = (voice) => DEFAULT_ENGLISH.test(String(voice.name || '').trim()) && /^en[-_]us$/i.test(String(voice.lang || ''));

// What the voice says about itself: 'female', 'male' or '' (the name does not tell).
const voiceText = (voice) => `${voice?.name || ''} ${voice?.voiceURI || ''}`;
// Android's own voices say their gender only in a short code inside the address: en-us-x-iol-local is male, en-us-x-iob-local is female.
const ANDROID_MALE = /-x-(?:iol|iom|tpd|end|ahp|rjs|gbb|gbd|aub|aud|hid|hic)\b/i;
const ANDROID_FEMALE = /-x-(?:iob|iog|sfg|tpc|tpf|ene|gba|gbc|fis|aua|auc|hia|hie)\b/i;
export function voiceGenderOf(voice) {
  const text = typeof voice === 'string' ? voice : voiceText(voice);
  if (ANDROID_MALE.test(text)) return 'male';
  if (ANDROID_FEMALE.test(text)) return 'female';
  if (FEMALE_NAME.test(text)) return 'female';
  if (MALE_NAME.test(text)) return 'male';
  return '';
}
// The value that identifies a voice in a saved choice. Some Android voices share one name, so the voice address is used when there is one.
export const voiceKey = (voice) => String(voice?.voiceURI || voice?.name || '');
const isFemaleName = (voice) => voiceGenderOf(voice) === 'female';
const isMaleName = (voice) => voiceGenderOf(voice) === 'male';
const isOpposite = (voice, wantMale) => { const g = voiceGenderOf(voice); return wantMale ? g === 'female' : g === 'male'; };

export function scoreVoice(voice, lang, wantMale) {
  const name = String(voice.name || '');
  const tag = String(voice.lang || '').replace('_', '-');
  let score = 0;
  if (tag.toLowerCase() === lang.toLowerCase()) score += 4;
  else if (tag.toLowerCase().startsWith(lang.slice(0, 2).toLowerCase())) score += 2;
  else return -100;
  const female = isFemaleName(voice);
  const male = isMaleName(voice);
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
// Voices that clearly belong to the other gender are left out, so "Female" never lists David or Mark (and "Male" never lists Zira).
// If that would leave nothing, everything is shown so the person can still choose.
export function listVoices(synth, base, wantMale) {
  const lang = base === 'hi' ? 'hi-IN' : 'en-IN';
  const forLanguage = allVoices(synth).filter((voice) => String(voice.lang || '').replace('_', '-').toLowerCase().startsWith(base));
  const suitable = forLanguage.filter((voice) => !isOpposite(voice, wantMale));
  return (suitable.length ? suitable : forLanguage)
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
  const known = (voice) => (wantMale ? isMaleName(voice) : isFemaleName(voice));
  const saved = getSavedVoiceName(wantMale ? 'male' : 'female', base);
  if (saved) {
    const own = pool.find((voice) => voiceKey(voice) === saved) || pool.find((voice) => voice.name === saved);
    // A voice saved for the wrong gender (for example David saved under Female) is ignored.
    if (own && !isOpposite(own, wantMale)) return { voice: own, knownGender: known(own), chosen: true };
  }
  // In Chrome the default English voice for "female" stays Google US English (as it always was).
  if (base === 'en' && !wantMale) {
    const google = pool.find(isDefaultEnglish);
    if (google) return { voice: google, knownGender: true, chosen: false };
  }
  const ranked = pool.map((voice) => ({ voice, score: scoreVoice(voice, lang, wantMale) })).sort((a, b) => b.score - a.score);
  const bestKnown = ranked.find((item) => known(item.voice));
  if (bestKnown) return { voice: bestKnown.voice, knownGender: true, chosen: false };
  // No voice names the wanted gender. Never use a voice that names the OTHER gender when something neutral exists, and when the
  // device has two or more neutral voices let male and female use different ones, so the two choices do not sound the same.
  const neutral = ranked.filter((item) => !voiceGenderOf(item.voice));
  if (neutral.length) {
    const nonDefault = neutral.filter((item) => !isDefaultEnglish(item.voice));
    const list = wantMale && nonDefault.length ? nonDefault : neutral;
    const pick = wantMale && list.length > 1 ? list[list.length - 1] : list[0];
    return { voice: pick.voice, knownGender: false, chosen: false };
  }
  return { voice: ranked[0].voice, knownGender: false, chosen: false };
}

// Natural pacing: slightly under 1 for Hindi/English reads as calm speech. When no clearly male voice exists on the
// device, a lower pitch is the closest thing to a male voice (some phone voices ignore pitch, so Settings lets you pick one by hand).
export function tuneUtterance(utterance, { hindi, wantMale, knownGender }) {
  utterance.rate = hindi ? 0.95 : 0.98;
  // A real male voice is left alone. When none exists the pitch is lowered only a little: a strong drop (below about 0.8) makes the
  // browser voice sound like a robot or an alien.
  if (wantMale) { utterance.pitch = knownGender ? 1 : 0.82; if (!knownGender) utterance.rate = hindi ? 0.93 : 0.95; }
  else utterance.pitch = knownGender ? 1 : 1.12;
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
