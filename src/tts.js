import { cloudProvider, cloudSynthesize, cloudVoice } from './cloudtts.js';
import { config } from './config.js';

// Spoken replies.
// By default APEX speaks with the voice built into the phone or browser (nothing to install, no waiting, works on any host).
// Only when a cloud voice key is set (GOOGLE_TTS_API_KEY, AZURE_SPEECH_KEY or ELEVENLABS_API_KEY, see docs/CLOUD_VOICE.md)
// does the browser post the sentence to POST /api/tts and get a WAV file back from that service.

const MAX_CHARS = 600;
const fail = (message, status = 503) => Object.assign(new Error(message), { status });

export const normalizeGender = (value) => (value === 'female' ? 'female' : 'male');

export function ttsStatus(gender = 'male') {
  const g = normalizeGender(gender);
  const cloud = cloudProvider();
  if (cloud) {
    // A cloud voice: every voice is always available, nothing needs installing.
    return {
      engine: cloud, enabled: config.ttsEnabled, gender: g, ready: config.ttsEnabled, voice: cloudVoice(cloud, g, 'en'),
      hindiReady: config.ttsEnabled, hindiVoice: cloudVoice(cloud, g, 'hi'),
      femaleReady: true, femaleHindiReady: true, maleReady: true, maleHindiReady: true,
    };
  }
  // No cloud voice: the browser or phone speaks. ready=false tells the page not to ask the server at all.
  return {
    engine: 'browser', enabled: config.ttsEnabled, gender: g, ready: false, voice: '', hindiReady: false, hindiVoice: '',
    femaleReady: false, femaleHindiReady: false, maleReady: false, maleHindiReady: false,
  };
}

// Splits the text into sentences and gives each the right language: Devanagari sentences are spoken by
// the Hindi voice, everything else by the English voice, so mixed answers sound right.
export function splitSegments(text) {
  const parts = text.match(/[\s\S]+?(?:[.!?\u0964\u0965]+(?=\s|$)|$)/g) || [text]; // a dot inside 28.5 does not end a sentence
  const segments = [];
  for (const part of parts) {
    const sentence = part.trim();
    if (!sentence) continue;
    const dev = (sentence.match(/[\u0900-\u097F]/g) || []).length;
    const lat = (sentence.match(/[A-Za-z]/g) || []).length;
    const lang = dev === 0 && lat === 0 ? (segments.at(-1)?.lang || 'en') : (dev > 0 && dev >= lat ? 'hi' : 'en');
    const last = segments.at(-1);
    if (last && last.lang === lang) last.text += ` ${sentence}`;
    else segments.push({ lang, text: sentence });
  }
  return segments;
}

// Makes written text easier to speak: removes markdown and links, says symbols as words, and adds the punctuation
// that gives the voice natural pauses.
export function prepareSpeech(rawText) {
  let text = String(rawText ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ' ');
  text = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\[([^\]]+)\]\((?:https?:\/\/)[^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/[*_`#>~|]+/g, ' ')
    .replace(/^\s*[-•·]\s+/gm, ', ')
    .replace(/\p{Extended_Pictographic}|\uFE0F|\u200D/gu, ' ')
    .replace(/₹\s?(\d[\d,.]*)/g, '$1 rupees')
    .replace(/(\d)\s?%/g, '$1 percent')
    .replace(/\s&\s/g, ' and ')
    .replace(/\.{2,}|…/g, ', ')
    .replace(/\s*[\n\r]+\s*/g, '. ')
    .replace(/\s*[–—]\s*/g, ', ')
    .replace(/\(([^)]{1,60})\)/g, ', $1, ')
    .replace(/([.!?\u0964])\s*[.,]+/g, '$1')
    .replace(/,\s*,+/g, ',')
    .replace(/\s+([,.!?\u0964])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  if (text && !/[.!?\u0964]$/.test(text)) text += /[\u0900-\u097F]/.test(text) ? '\u0964' : '.';
  return text;
}

// Returns a Buffer holding a WAV file made by the cloud voice. gender is "female" or "male" (the default for APEX is male).
export async function synthesize(rawText, { gender = 'male' } = {}) {
  const text = prepareSpeech(rawText).slice(0, MAX_CHARS);
  if (!text) throw fail('There is nothing to say.', 400);
  if (!config.ttsEnabled) throw fail('Voice replies are switched off (APEX_TTS=false in .env).');
  const cloud = cloudProvider();
  if (!cloud) throw fail('No server voice is set up, so the phone or browser voice is used.');
  const parts = splitSegments(text).map((item) => ({ text: item.text, lang: item.lang === 'hi' ? 'hi' : 'en' }));
  if (!parts.length) throw fail('There is nothing to say.', 400);
  return cloudSynthesize(cloud, parts, normalizeGender(gender));
}
