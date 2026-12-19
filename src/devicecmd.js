// Quick spoken commands for the APEX hardware device. They are understood right here, without asking the AI, so they are
// instant and use none of the Groq allowance:  stop  |  volume up / down / 40 / max / mute  |  play <song or artist>
// Everything else goes to the assistant (which can search the web, set reminders and so on).

const clean = (text) => String(text || '')
  .toLowerCase()
  .replace(/[“”"'`’]/g, '')
  .replace(/[.,!?;:।]+/g, ' ')
  .replace(/\s+/g, ' ')
  .trim();

const STOP = /^(?:(?:ok|okay|hey)\s+)?(?:apex\s+)?(?:please\s+)?(?:stop|pause|cancel|quiet|silence|enough|be quiet|shut up|stop it|stop that|ruko|ruk jao|band karo|chup|चुप|रुको|बंद करो|बंद कर)(?:\s+(?:the\s+)?(?:music|song|playing|playback|audio|talking|it|this|that|please))*$/;
const STOP_SONG = /^(?:please\s+)?(?:stop|pause|turn off|switch off|band karo)\s+(?:the\s+)?(?:music|song|gaana|gana)(?:\s+please)?$/;

const WORD_NUMBERS = { zero: 0, ten: 10, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100, 'one hundred': 100, full: 100, max: 100, maximum: 100 };

function volumeCommand(text) {
  const turn = text.match(/^(?:please\s+)?(?:turn|bring|pump|crank)\s+(?:it|the sound|the volume|volume|the music|this|that)?\s*(up|down)(?:\s+(?:a bit|a little|please|the volume|the sound))*$/);
  if (turn) return { kind: 'volume', op: turn[1] };
  if (!/\b(?:volume|louder|quieter|softer|awaaz|awaz|आवाज़|आवाज)\b|^(?:mute|unmute)$/.test(text)) return null;
  if (/^(?:mute|unmute)\b/.test(text) || /\bmute\b/.test(text)) return { kind: 'volume', op: 'set', value: /\bunmute\b/.test(text) ? 60 : 0 };
  const numeric = text.match(/\b(\d{1,3})\s*(?:percent|%)?\b/);
  const worded = Object.keys(WORD_NUMBERS).sort((a, b) => b.length - a.length).find((word) => new RegExp(`\\b${word}\\b`).test(text));
  if (/\b(?:set|make|put|change|to|at)\b/.test(text) || (numeric && /^(?:volume\s+)?\d/.test(text.replace(/^(?:set|make)\s+(?:the\s+)?/, '')))) {
    if (numeric) return { kind: 'volume', op: 'set', value: Math.max(0, Math.min(100, Number(numeric[1]))) };
    if (worded) return { kind: 'volume', op: 'set', value: WORD_NUMBERS[worded] };
  }
  if (/\b(?:up|increase|raise|higher|louder|more|badhao|badha|zyada|ज्यादा|बढ़ाओ)\b/.test(text)) return { kind: 'volume', op: 'up' };
  if (/\b(?:down|decrease|lower|reduce|quieter|softer|less|kam|कम|घटाओ|ghatao)\b/.test(text)) return { kind: 'volume', op: 'down' };
  if (numeric) return { kind: 'volume', op: 'set', value: Math.max(0, Math.min(100, Number(numeric[1]))) };
  if (worded) return { kind: 'volume', op: 'set', value: WORD_NUMBERS[worded] };
  return null;
}

const PLAY = /^(?:(?:ok|okay|hey)\s+)?(?:apex\s+)?(?:please\s+)?(?:can you\s+|could you\s+)?(?:play|put on|start playing|start|bajao|baja do|chala do|chalao)\s+(.+?)(?:\s+(?:please|on youtube|from youtube|on yt|for me))*$/;

function playCommand(text) {
  const match = text.match(PLAY);
  if (!match) return null;
  let query = match[1]
    .replace(/^(?:me\s+)?(?:some|any|a|an|the|my)\s+/, '')
    .replace(/^(?:song|songs|music|track|tracks|gaana|gana)\s+(?:called|named|by|of|from)?\s*/, (m) => (m.trim() === 'music' || /song|track|gaana|gana/.test(m) ? '' : m))
    .replace(/\s+(?:song|songs|gaana|gana)$/, ' song')
    .trim();
  if (!query || /^(?:it|that|this|again|something|anything|music|songs?|gaana|gana)$/.test(query)) query = 'latest Bollywood hit songs';
  if (/^(?:a\s+)?(?:game|video game|role|part|trick|joke|prank|cricket|football|chess|with)\b/.test(query)) return null;
  if (query.length < 2 || query.length > 120) return null;
  return { kind: 'play', query };
}

// ---- Music library commands ("next song", "previous song", "shuffle my library", "play my library") ----------------------------
const LEAD = '(?:(?:ok|okay|hey)\\s+)?(?:apex\\s+)?(?:please\\s+)?';
const NEXT = new RegExp(`^${LEAD}(?:play\\s+)?(?:the\\s+)?(?:next|skip)(?:\\s+(?:this|the|a))?(?:\\s+(?:song|track|one|gaana|gana))?(?:\\s+please)?$|^${LEAD}(?:agla|अगला)(?:\\s+(?:gaana|gana|गाना|गीत))?$`);
const PREVIOUS = new RegExp(`^${LEAD}(?:play\\s+)?(?:the\\s+)?(?:(?:previous|prev)(?:\\s+(?:song|track|one|gaana|gana))?|(?:last|back)\\s+(?:song|track|one|gaana|gana))(?:\\s+please)?$|^${LEAD}go back$|^${LEAD}(?:pichla|पिछला)(?:\\s+(?:gaana|gana|गाना|गीत))?$`);
const SHUFFLE = new RegExp(`^${LEAD}(?:shuffle|mix)(?:\\s+(?:play|on))?(?:\\s+(?:my|the|all))?(?:\\s+(?:music|library|songs?|playlist|favou?rites?))?(?:\\s+please)?$|^${LEAD}play\\s+(?:my|the)\\s+(?:library|playlist)\\s+(?:on\\s+)?shuffle$`);
const LIBRARY = new RegExp(`^${LEAD}(?:can you\\s+|could you\\s+)?(?:play|start|put on|open|bajao|chalao)\\s+(?:all\\s+)?(?:of\\s+)?(?:my|the|meri|mera)\\s+(?:saved\\s+)?(?:music\\s+)?(?:library|playlist|songs|saved songs|favou?rites?|gaane|gaana|लाइब्रेरी|प्लेलिस्ट)(?:\\s+please)?$|^${LEAD}(?:play|start)\\s+(?:from\\s+)?(?:my\\s+)?library$|^${LEAD}मेरी\\s+(?:लाइब्रेरी|प्लेलिस्ट)\\s+(?:चलाओ|बजाओ)$`);
function libraryCommand(text) {
  if (NEXT.test(text)) return { kind: 'next' };
  if (PREVIOUS.test(text)) return { kind: 'previous' };
  if (SHUFFLE.test(text)) return { kind: 'shuffle' };
  if (LIBRARY.test(text)) return { kind: 'library' };
  return null;
}

// ---- Noise-tolerant commands ----------------------------------------------------------------------------------------------------
// In a loud room speech-to-text often adds a stray word in front ("uh apex play stay"), hears the verb wrongly ("plays", "stap"),
// or adds a polite tail ("stop the music thank you"). The text is repaired in small, safe steps and the SAME strict command rules
// are applied to the repaired text, so a normal sentence is never turned into a command.
const APEX_WORDS = new Set(['apex', 'apeks', 'apecs', 'apx', 'epex', 'epics', 'apix', 'apax', 'apeex', 'abex', 'ipex', 'aipex', 'eipex', 'apecks', 'apez', 'epecs']);
const LEADING_NOISE = new Set(['um', 'umm', 'uh', 'uhh', 'ah', 'oh', 'hmm', 'hm', 'mm', 'so', 'and', 'the', 'well', 'then', 'ok', 'okay', 'hey', 'hi', 'hello', 'yo', 'a', 'please', 'ए', 'अरे', 'हे']);
const VERB_FIXES = {
  play: ['plays', 'plei', 'pley', 'plae', 'blay', 'plea', 'playy', 'plai', 'pla'],
  stop: ['stops', 'stopp', 'stap', 'stup', 'stoop', 'stawp', 'sto'],
  pause: ['paws', 'pauze', 'pawse', 'paus'],
  next: ['nex', 'nekst', 'nest', 'neckst', 'nexxt'],
  skip: ['skipp', 'skib'],
  previous: ['previus', 'previos', 'prvious', 'previus'],
  shuffle: ['shufle', 'shufful', 'shuffel'],
  volume: ['volum', 'vollume', 'volyum', 'wolume', 'walume', 'volumn', 'volyoom', 'volue', 'volumme'],
  louder: ['lauder', 'lowder', 'louter'],
  quieter: ['quiter', 'quieter', 'quietter', 'kwaiter'],
  mute: ['moot', 'mut', 'mutt'],
};
const FIX_LOOKUP = new Map(Object.entries(VERB_FIXES).flatMap(([good, bad]) => bad.map((word) => [word, good])));
// Tails that are never part of the command itself.
const POLITE_TAIL = /(?:\s+(?:thank you|thanks|thankyou|please|now|right now|apex|sir|madam|ok|okay|yeah|yes|you))+$/;
const LIGHT_TAIL = /(?:\s+(?:please|now|right now|apex|sir|madam))+$/;

export function repairCommandText(rawText) {
  let tokens = clean(rawText).split(' ').filter(Boolean);
  if (!tokens.length || tokens.length > 14) return { light: '', full: '' };
  // 1. "<noise> apex <command>": everything up to and including a wake word in the first four words goes.
  const at = tokens.slice(0, 4).findIndex((word) => APEX_WORDS.has(word));
  if (at >= 0 && at < tokens.length - 1) tokens = tokens.slice(at + 1);
  // 2. leading stray words ("uh", "so", "the", "hey")
  let dropped = 0;
  while (dropped < 3 && tokens.length > 1 && LEADING_NOISE.has(tokens[0])) { tokens.shift(); dropped += 1; }
  // 3. the verb itself, mis-heard by one of the known ways
  if (FIX_LOOKUP.has(tokens[0])) tokens[0] = FIX_LOOKUP.get(tokens[0]);
  else if (tokens.length > 1 && FIX_LOOKUP.has(tokens[1]) && ['please', 'can', 'could'].includes(tokens[0])) tokens[1] = FIX_LOOKUP.get(tokens[1]);
  const text = tokens.join(' ');
  // 4. a polite tail: removed for stop / volume / library commands; only please/now/apex for "play" (so a song called "Thank You" survives)
  const full = text.replace(POLITE_TAIL, '').trim();
  const light = text.replace(LIGHT_TAIL, '').trim();
  return { light, full };
}

function parseStrict(text) {
  if (!text || text.length > 140) return null;
  if (STOP.test(text) || STOP_SONG.test(text)) return { kind: 'stop' };
  const library = libraryCommand(text);
  if (library) return library;
  const volume = volumeCommand(text);
  if (volume && text.split(' ').length <= 8) return volume;
  return playCommand(text);
}

// Returns { kind: 'stop' } | { kind: 'volume', op, value? } | { kind: 'play', query } | { kind: 'next' | 'previous' | 'shuffle' | 'library' } | null
export function parseDeviceCommand(rawText) {
  const exact = parseStrict(clean(rawText));
  if (exact) return exact;
  const { light, full } = repairCommandText(rawText);
  // Spoken-style tail words ("thank you") are dropped only for non-play commands, so a song called "Thank You" stays whole.
  const first = parseStrict(light);
  if (first) return first;
  if (full && full !== light) { const command = parseStrict(full); if (command && command.kind !== 'play') return command; }
  return null;
}

export const VOLUME_STEP = 15;

export function nextVolume(current, command) {
  const now = Number.isFinite(current) ? current : 70;
  if (command.op === 'up') return Math.min(100, now + VOLUME_STEP);
  if (command.op === 'down') return Math.max(0, now - VOLUME_STEP);
  return Math.max(0, Math.min(100, Math.round(command.value)));
}
