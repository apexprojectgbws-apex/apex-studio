// Recognises "change your voice to male / female" in English, Hindi (Devanagari) and Hinglish.
// Pure functions, no side effects, so they can be tested on their own (scripts/test-voicecmd.js).

const DEVANAGARI = /[ऀ-ॿ]/;

// Speech-to-text sometimes hears "male" as "mail", so that is accepted too (only together with a voice word).
const MALE = /\b(?:male|man|boy|guy|masculine|mail|purush|aadmi|admi|ladka|mard|gents)\b|पुरुष|मर्द|आदमी|लड़का|लड़के|लडका|मेल/i;
const FEMALE = /\b(?:female|woman|girl|lady|feminine|femail|mahila|aurat|ladki|stri)\b|महिला|औरत|लड़की|लडकी|फीमेल|फिमेल|स्त्री/i;
const VOICE_WORD = /\b(?:voice|speak|talk|sound|tone|awaaz|avaaz|aawaz|avaz)\b|आवाज़?|स्वर|बोलो|बात/i;
const CHANGE_WORD = /\b(?:change|switch|set|use|make|turn|go|become|be|respond|reply|answer|swap|toggle|back|prefer|want|need|put|update|badlo|badal|karo|kar do|chahiye)\b|बदल|करो|कीजिए|कीजिये|चाहिए|चाहता|चाहती|कर दो/i;
const QUESTION_START = /^(?:is|are|do|does|did|what|which|who|how|why|when|kya|कौन|क्या)\b/i;
const POLITE_REQUEST = /\b(?:can|could|would|will)\s+you\b|\bplease\b|\bkindly\b/i;

const wordCount = (text) => text.trim().split(/\s+/).filter(Boolean).length;

// Returns null when the message is not a voice command, otherwise
// { gender: 'male' | 'female' | 'toggle', hindi: boolean }.
export function detectVoiceCommand(raw) {
  const text = String(raw ?? '').trim().replace(/[?!.,;:।]+$/g, '').trim();
  if (!text || text.length > 160) return null;
  const words = wordCount(text);
  if (words > 18) return null;
  const hindi = DEVANAGARI.test(text);
  const hasVoice = VOICE_WORD.test(text);
  const male = MALE.test(text);
  const female = FEMALE.test(text);

  if (male && female) return null; // "male or female?" is a question, not a command
  if (male || female) {
    const gender = male ? 'male' : 'female';
    const hasChange = CHANGE_WORD.test(text);
    // "Is your voice male?" is a question; "can you change your voice to male" is a request.
    if (QUESTION_START.test(text) && !POLITE_REQUEST.test(text) && !/\b(?:change|switch|set|use|make)\b|बदल/i.test(text)) return null;
    if (hasVoice && (hasChange || words <= 6)) return { gender, hindi };
    // "go back to female", "switch to male" with no voice word, but only when it is a short sentence.
    if (!hasVoice && words <= 6 && /\b(?:back|switch|change|go)\b/i.test(text) && /\b(?:to|back)\b/i.test(text)) return { gender, hindi };
    return null;
  }

  // "change your voice" with no gender: flip to the other one.
  if (hasVoice && words <= 6 && (/\b(?:change|switch|swap|toggle)\b/i.test(text) || /बदल|badlo|badal/i.test(text))) return { gender: 'toggle', hindi };
  return null;
}

// What APEX says back. Hindi replies use the right gendered verb for the voice that is now speaking.
export function voiceCommandReply(kind, { hindi = false, gender = 'female', missing = [] } = {}) {
  const word = { male: ['male', 'पुरुष'], female: ['female', 'महिला'] }[gender];
  if (kind === 'already') {
    return hindi ? `मैं पहले से ही ${word[1]} आवाज़ में बोल रही हूँ।`.replace('बोल रही हूँ', gender === 'male' ? 'बोल रहा हूँ' : 'बोल रही हूँ')
      : `I'm already using the ${word[0]} voice.`;
  }
  if (kind === 'unavailable') {
    return hindi
      ? `अभी मैं ${word[1]} आवाज़ में नहीं बोल सकती, क्योंकि उसकी आवाज़ फ़ाइल इंस्टॉल नहीं है। models/piper फ़ोल्डर में ${missing.join(' और ')} जोड़ें, फिर दोबारा कहें।`
      : `I can't switch to the ${word[0]} voice yet because its voice file isn't installed. Add ${missing.join(' and ')} to the models/piper folder, then ask me again.`;
  }
  // 'changed'
  let text = hindi
    ? `ठीक है, अब मैं ${word[1]} आवाज़ में ${gender === 'male' ? 'बात करूँगा' : 'बात करूँगी'}।`
    : `Done. I've switched to the ${word[0]} voice, and I'll use it from now on.`;
  if (missing.length) {
    text += hindi
      ? ` हिंदी में ${missing.join(' और ')} न होने से पुरानी आवाज़ ही चलेगी।`
      : ` I couldn't find ${missing.join(' and ')}, so that language will keep the other voice until you add it.`;
  }
  return text;
}
