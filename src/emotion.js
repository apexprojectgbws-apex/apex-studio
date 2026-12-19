// Emoji faces for the OLED, the standby settings, the "Apex" wake word and the Hindi/English emotion picker.
// Everything here is plain logic without any outside service, so it is fast and covered by tests (scripts/test-device-features.js).

// The faces the firmware can draw (firmware/Emoji.h draws the same names). `pick` marks the ones that can be chosen for standby.
export const EMOJIS = [
  { id: 'neutral', label: 'Calm', pick: true }, { id: 'happy', label: 'Happy', pick: true }, { id: 'laugh', label: 'Laughing', pick: true },
  { id: 'love', label: 'Love', pick: true }, { id: 'kiss', label: 'Kiss', pick: true }, { id: 'wink', label: 'Wink', pick: true }, { id: 'cool', label: 'Cool', pick: true },
  { id: 'surprised', label: 'Surprised', pick: true }, { id: 'sleepy', label: 'Sleepy', pick: true }, { id: 'music', label: 'Music', pick: true },
  { id: 'thinking', label: 'Thinking', pick: false }, { id: 'sad', label: 'Sad', pick: false }, { id: 'cry', label: 'Crying', pick: false },
  { id: 'angry', label: 'Angry', pick: false }, { id: 'confused', label: 'Confused', pick: false }, { id: 'listening', label: 'Listening', pick: false },
  { id: 'error', label: 'Error', pick: false },
];
const EMOJI_IDS = new Set(EMOJIS.map((item) => item.id));
export const isEmoji = (name) => EMOJI_IDS.has(String(name));
export const isStandbyEmoji = (name) => EMOJIS.some((item) => item.id === name && item.pick);

export const DEFAULT_DEVICE_CONFIG = Object.freeze({
  autoEmoji: true,          // the face changes with the conversation
  standbyEmoji: 'neutral',  // the face shown while waiting
  wakeEnabled: true,        // say "Apex" to wake the device
  wakeWord: 'apex',
  showClock: true,
  clock24: false,           // false = 12-hour clock with AM/PM
  timezone: 'Asia/Kolkata',
  dimSeconds: 60,           // dim the screen after this long in standby (0 = never)
});

const clipWord = (value) => String(value ?? '').toLowerCase().replace(/[^a-z0-9ऀ-ॿ ]/g, '').replace(/\s+/g, ' ').trim().slice(0, 20);
export function validTimezone(name) {
  try { new Intl.DateTimeFormat('en-US', { timeZone: name }); return true; } catch { return false; }
}
// Takes any object (a saved setting or a request body) and returns a safe, complete configuration.
export function cleanDeviceConfig(input, base = DEFAULT_DEVICE_CONFIG) {
  const src = input && typeof input === 'object' ? input : {};
  const out = { ...DEFAULT_DEVICE_CONFIG, ...(base && typeof base === 'object' ? base : {}) };
  if (typeof src.autoEmoji === 'boolean') out.autoEmoji = src.autoEmoji;
  if (isStandbyEmoji(src.standbyEmoji)) out.standbyEmoji = src.standbyEmoji;
  if (typeof src.wakeEnabled === 'boolean') out.wakeEnabled = src.wakeEnabled;
  const word = clipWord(src.wakeWord);
  if (src.wakeWord !== undefined && word.length >= 3) out.wakeWord = word;
  if (typeof src.showClock === 'boolean') out.showClock = src.showClock;
  if (typeof src.clock24 === 'boolean') out.clock24 = src.clock24;
  if (typeof src.timezone === 'string' && validTimezone(src.timezone)) out.timezone = src.timezone;
  if (src.dimSeconds !== undefined && Number.isFinite(Number(src.dimSeconds))) out.dimSeconds = Math.max(0, Math.min(3600, Math.round(Number(src.dimSeconds))));
  if (!isStandbyEmoji(out.standbyEmoji)) out.standbyEmoji = DEFAULT_DEVICE_CONFIG.standbyEmoji;
  if (!out.wakeWord || out.wakeWord.length < 3) out.wakeWord = DEFAULT_DEVICE_CONFIG.wakeWord;
  if (!validTimezone(out.timezone)) out.timezone = DEFAULT_DEVICE_CONFIG.timezone;
  return out;
}

// Minutes the local time is ahead of UTC for a time zone right now (330 for Asia/Kolkata).
export function tzOffsetMinutes(timezone, at = Date.now()) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: timezone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(at));
    const get = (type) => Number(parts.find((p) => p.type === type)?.value);
    const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
    return Math.round((asUtc - Math.floor(at / 1000) * 1000) / 60000);
  } catch { return 330; }
}
// What the device needs to run its clock: UTC seconds plus the zone's offset (the device never needs a time server).
export const clockInfo = (timezone, at = Date.now()) => ({ epoch: Math.floor(at / 1000), tzMin: tzOffsetMinutes(timezone, at) });

// What goes to the device (only the fields the firmware reads).
export function deviceConfigMessage(cfg, voiceGender) {
  const c = cleanDeviceConfig(cfg);
  const message = { type: 'config', autoEmoji: c.autoEmoji, standby: c.standbyEmoji, wake: c.wakeEnabled, clock: c.showClock, clock24: c.clock24, dim: c.dimSeconds };
  if (voiceGender === 'male' || voiceGender === 'female') message.voice = voiceGender;   // shown on the device screen (firmware 1.2.2 and newer; older firmware ignores it)
  return message;
}

// ---- Choosing a face for what was said --------------------------------------------------------------------------------------
const RULES = [
  ['kiss', /\b(kiss(?:es|ing)?|mwah|muah|xoxo|flying\s+kiss|blow\s+(?:me\s+)?a\s+kiss)\b|😘|😗|😙|😚|चुम्मा|चुम्मी|पप्पी/i],
  ['sleepy', /\b(good\s*night|sleep|sleepy|tired|bedtime|nighty)\b|शुभ\s*रात्रि|सो\s*जा|नींद|थक/i],
  ['love', /\b(i\s*love\s*you|love\s*you|i\s*like\s*you|you(?:'|’)?re\s+the\s+best|so\s+sweet|pyaar|pyar)\b|❤|♥|प्यार|दिल/i],
  ['laugh', /\b(ha\s*ha|haha+|lol|joke|funny|hilarious|laugh|chutkula)\b|हा\s*हा|हँस|हंस|चुटकुल|मज़ेदार|मजेदार/i],
  ['sad', /\b(sorry|unfortunately|sad|i\s+can(?:'|’)?t|i\s+cannot|i\s+could\s*n(?:'|’)?o?t|not\s+able\s+to|failed|no\s+results|bad\s+news|passed\s+away|died)\b|माफ़|माफ|दुख|दुःख|अफ़सोस|अफसोस|नहीं\s+कर\s+सक|नहीं\s+मिल/i],
  ['angry', /\b(angry|furious|hate\s+you|shut\s+up)\b|गुस्सा|नफ़रत/i],
  ['surprised', /\b(wow|whoa|oh\s+my|amazing|incredible|unbelievable|really\s*\?|no\s+way|seriously\s*\?)\b|वाह|अरे|हैरान|कमाल/i],
  ['cool', /\b(cool|awesome|nice\s+one|sweet|stylish|swag)\b|मस्त|ज़बरदस्त|जबरदस्त/i],
  ['wink', /\b(hello|hi|hey|namaste|good\s*(?:morning|afternoon|evening)|welcome|nice\s+to\s+meet)\b|नमस्ते|नमस्कार|सुप्रभात|स्वागत/i],
  ['happy', /\b(thank|thanks|great|wonderful|excellent|glad|happy|congrat|congratulations|you(?:'|’)?re\s+welcome|of\s+course|sure|done|yes)\b|धन्यवाद|शुक्रिया|बधाई|शानदार|बढ़िया|बढ़िया|खुश|बिल्कुल|ज़रूर|जरूर|ठीक\s+है/i],
  ['confused', /\b(i\s+(?:did\s*n(?:'|’)?o?t|don(?:'|’)?t)\s+(?:understand|catch|know)|not\s+sure|unclear|what\s+do\s+you\s+mean|confus|no\s+idea)\b|समझ\s+नहीं|पता\s+नहीं|कौन\s+सा/i],
];
// `user` is what the person said, `reply` is what APEX answers. The reply is judged first, then the question.
export function pickEmotion(user = '', reply = '') {
  const answer = String(reply || '').slice(0, 600);
  const question = String(user || '').slice(0, 300);
  for (const [name, pattern] of RULES) if (pattern.test(answer)) return name;
  for (const [name, pattern] of RULES) if (['kiss', 'love', 'laugh', 'sleepy', 'angry', 'wink'].includes(name) && pattern.test(question)) return name;
  return 'neutral';
}
// How long a face stays, from how long the answer takes to say (about 14 characters per second).
export const emotionMs = (reply) => Math.max(3500, Math.min(20000, Math.round(String(reply || '').length / 14 * 1000) + 1500));

// ---- The wake word -----------------------------------------------------------------------------------------------------------
const WAKE_ALIASES = {
  apex: ['apex', 'apeks', 'apecs', 'apx', 'epex', 'epics', 'apix', 'apax', 'apeex', 'abex', 'ipex', 'aipex', 'eipex', 'apecks', 'apez', 'epecs', 'apeks.', 'apexs', 'एपेक्स', 'अपेक्स', 'ऐपेक्स', 'एपैक्स', 'अपैक्स', 'एपीक्स', 'एपेक्ष', 'एपक्स'],
};
function editDistance(a, b) {
  const m = a.length; const n = b.length;
  if (Math.abs(m - n) > 2) return 3;
  const row = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i += 1) {
    let prev = row[0]; row[0] = i;
    for (let j = 1; j <= n; j += 1) {
      const keep = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = keep;
    }
  }
  return row[n];
}
const tokensOf = (text) => String(text || '').toLowerCase().replace(/[“”"'`’]/g, '').replace(/[.,!?;:।\-–—()]+/g, ' ').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
const FILLERS = new Set(['hey', 'hi', 'ok', 'okay', 'hello', 'oh', 'um', 'uh', 'umm', 'hmm', 'yo', 'hay', 'so', 'ए', 'हे', 'अरे', 'ओके', 'हेलो', 'हाय']);
function sounds(token, word) {
  const aliases = WAKE_ALIASES[word] || [word];
  if (aliases.includes(token)) return true;
  if (/[ऀ-ॿ]/.test(token)) return false;
  return word.length >= 5 ? editDistance(token, word) <= 1 : token === word;
}
// Looks for the wake word at the START of what was heard ("Apex", "Hey Apex", "OK Apex what time is it").
// Returns { matched, rest } where rest is whatever followed the wake word (the command, if there was one).
export function matchWake(text, word = 'apex') {
  const w = clipWord(word) || 'apex';
  const tokens = tokensOf(text);
  if (!tokens.length) return { matched: false, rest: '' };
  let at = 0;
  while (at < 3 && at < tokens.length - 1 && FILLERS.has(tokens[at])) at += 1;
  const one = tokens[at];
  const two = tokens[at + 1] !== undefined ? `${tokens[at]}${tokens[at + 1]}` : '';
  let used = 0;
  if (one && sounds(one, w)) used = 1;
  else if (two && /^[a-z]{1,3}$/.test(tokens[at]) && sounds(two, w)) used = 2; // "a pex"
  if (!used) return { matched: false, rest: '' };
  return { matched: true, rest: tokens.slice(at + used).join(' ').replace(/^(?:please|plz|are you there|you there|wake up|उठो)\b\s*/, '').trim() };
}
