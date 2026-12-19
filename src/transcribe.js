import { config } from './config.js';
import { groqFetch } from './groqKeys.js';

// Server-side speech-to-text. The browser records audio with the microphone and posts it here;
// we send it to Groq's Whisper model and return the text.
//
// Accuracy measures:
//  - whisper-large-v3 first (more accurate than the turbo model), turbo as the backup when a limit is hit
//  - verbose_json, so low-confidence "ghost" text on silence or noise is thrown away
//  - Hindi: when Whisper hears Hindi/Urdu, the clip is decoded as Hindi (Devanagari script) and also as English,
//    and the version Whisper is more sure about wins, so Indian-accented English is not turned into Hindi script
//  - a language chosen in Settings > Voice (English or Hindi) skips the guessing completely
const STT_MODELS = [...new Set([process.env.GROQ_STT_MODEL, 'whisper-large-v3', 'whisper-large-v3-turbo'].map((item) => String(item || '').trim()).filter(Boolean))];
const EXTENSIONS = {
  'audio/webm': 'webm', 'video/webm': 'webm', 'audio/mp4': 'mp4', 'audio/x-m4a': 'm4a', 'audio/m4a': 'm4a',
  'audio/ogg': 'ogg', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav',
  'audio/mpeg': 'mp3', 'audio/mpga': 'mp3', 'audio/flac': 'flac',
};
// The hint steers Whisper towards the words APEX is really asked. In a noisy room this matters a lot: when a word is unclear,
// Whisper picks the in-vocabulary one ("play", "volume", "Apex") instead of a random look-alike.
const EN_PROMPT = 'Apex voice assistant. Words: Apex, play, stop, pause, volume, louder, next, previous, shuffle, weather, news, reminder, task, notes, email, Telegram.';
const HI_PROMPT = 'यह हिंदी में बातचीत है।';
const HALLUCINATION = /^(?:thanks?(?: you)?(?: so much)?(?: for watching)?|thank you for watching|please subscribe|bye(?:-bye)?|you|okay|ok|\.+|धन्यवाद|शुक्रिया|सबटाइटल.*|subtitles? by.*|amara\.org.*)[\s.!?।]*$/i;
// Whisper writes what it thinks the noise is: "[Music]", "(crowd noise)", "*applause*", "♪ ... ♪". None of it was said.
export function stripNoiseTags(text) {
  return String(text || '')
    .replace(/\[[^\]]{0,40}\]|\([^)]{0,40}\)|\*[^*]{0,40}\*|[♪♫♬]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
const hasDevanagari = (text) => /[ऀ-ॿ]/.test(text);
const fail = (message, status) => Object.assign(new Error(message), { status });
const cooldowns = new Map(); // model -> time (ms) until its allowance is back

function waitText(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return 'a little while';
  if (seconds < 90) return `${Math.round(seconds)} seconds`;
  return `${Math.round(seconds / 60)} minutes`;
}

function publicSttError(status, message, retryAfter) {
  if (status === 401 || status === 403) return 'Groq rejected the API key. Check GROQ_API_KEY and try again.';
  if (status === 413) return 'That recording is too long. Try a shorter one.';
  if (status === 429) return `Groq's voice allowance is used up for the moment. Try again in ${waitText(retryAfter)}, or type your question.`;
  if (status === 400 && /model/i.test(message)) return 'Groq could not use the speech model. Check GROQ_STT_MODEL.';
  return `Voice transcription failed: ${message || `HTTP ${status}`}`;
}

// One Whisper call. Returns { text, language, score } with unreliable segments already removed.
async function runWhisper(model, { audio, type, extension, language = '', prompt = '' }) {
  const form = new FormData();
  form.append('file', new Blob([audio], { type }), `speech.${extension}`);
  form.append('model', model);
  form.append('response_format', 'verbose_json');
  form.append('temperature', '0');
  if (language) form.append('language', language);
  if (prompt) form.append('prompt', prompt);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const response = await groqFetch(`${config.apiBaseUrl}/audio/transcriptions`, model, {
      method: 'POST',
      headers: {},
      body: form,
      signal: controller.signal,
    });
    const raw = await response.text();
    let data = {};
    try { data = raw ? JSON.parse(raw) : {}; } catch { data = {}; }
    if (!response.ok) {
      const retryAfter = Number.parseFloat(response.headers.get('retry-after'));
      throw Object.assign(fail(publicSttError(response.status, data?.error?.message || '', retryAfter), response.status === 429 ? 429 : 502), { upstream: response.status, retryAfter });
    }
    return cleanResult(data, prompt);
  } catch (error) {
    if (error.name === 'AbortError') throw fail('Transcription took too long. Try a shorter recording.', 504);
    if (error.status) throw error;
    throw fail('Could not reach the Groq speech service. Check the internet connection and try again.', 502);
  } finally {
    clearTimeout(timer);
  }
}

// Whisper sometimes gets stuck on quiet or noisy audio and repeats one short phrase over and over
// ("Hello, hello, hello, hello, hello, hello, ..."). A phrase of 1-4 words repeated 6+ times in a row is kept only once.
export function collapseRepeats(text) {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  const norm = (word) => word.toLowerCase().replace(/[^\p{L}\p{N}\u0900-\u097F]+/gu, '');
  for (let size = 1; size <= 4; size += 1) {
    for (let start = 0; start + size * (size === 1 ? 5 : 3) <= words.length; start += 1) {
      const unit = words.slice(start, start + size).map(norm);
      if (unit.some((word) => !word)) continue;
      let count = 1;
      while (start + (count + 1) * size <= words.length && words.slice(start + count * size, start + (count + 1) * size).every((word, i) => norm(word) === unit[i])) count += 1;
      if (count >= (size === 1 ? 5 : 3)) return collapseRepeats([...words.slice(0, start + size), ...words.slice(start + count * size)].join(' '));
    }
  }
  return words.join(' ');
}

// Whisper invents words ("Thank you.", "Thanks for watching") on silence and noise. Segments it is not sure
// are speech, and repeated-text loops, are dropped.
export function cleanResult(data, prompt = '') {
  const language = String(data.language || '').toLowerCase();
  const segments = Array.isArray(data.segments) ? data.segments : null;
  let kept;
  if (segments && segments.length) {
    kept = segments.filter((segment) => {
      const noSpeech = Number(segment.no_speech_prob ?? 0);
      const logprob = Number(segment.avg_logprob ?? 0);
      const compression = Number(segment.compression_ratio ?? 0);
      if (noSpeech > 0.6 && logprob < -1) return false;
      if (compression > 2.4) return false;
      const text = stripNoiseTags(segment.text);
      if (HALLUCINATION.test(text) && (logprob < -0.7 || noSpeech > 0.3)) return false;
      return Boolean(text);
    }).map((segment) => ({ ...segment, text: stripNoiseTags(segment.text) }));
  } else {
    const text = stripNoiseTags(data.text);
    kept = text && !HALLUCINATION.test(text) ? [{ text, avg_logprob: -0.5 }] : [];
  }
  let text = collapseRepeats(kept.map((segment) => String(segment.text || '').trim()).join(' ').replace(/\s+/g, ' ').trim());
  // The prompt only steers the script/vocabulary; if Whisper just repeats it, nothing was said.
  if (prompt && text) {
    const norm = (value) => value.toLowerCase().replace(/[^\p{L}\p{N}\u0900-\u097F\s]+/gu, ' ').split(/\s+/).filter(Boolean).map((word) => (word.length > 3 ? word.replace(/s$/, '') : word));
    const promptWords = new Set(norm(prompt));
    const words = norm(text);
    const p = prompt.replace(/\s+/g, ' ').trim().toLowerCase();
    const t = text.replace(/\s+/g, ' ').trim().toLowerCase();
    // Whisper sometimes says the hint itself when it hears only noise ("voice assistant tasks reminders notes and notes").
    // A long copy, or a text of 5+ words made almost only of hint words, is that echo. A short real phrase that uses hint words
    // ("what is the weather") is kept.
    if (p.includes(t) && t.length > 8 && t.length >= p.length * 0.5) text = '';
    else if (words.length >= 5 && words.filter((word) => promptWords.has(word)).length / words.length >= 0.8) text = '';
  }
  const score = kept.length ? kept.reduce((sum, segment) => sum + Number(segment.avg_logprob ?? -0.5), 0) / kept.length : -3;
  return { text, language, score };
}

async function transcribeWithModel(model, input) {
  const hint = input.language;
  if (hint) return runWhisper(model, { ...input, prompt: !input.hint ? '' : hint === 'hi' ? HI_PROMPT : hint === 'en' ? EN_PROMPT : '' });

  // Auto mode: let Whisper listen first. English is accepted straight away (one call, fastest).
  const first = await runWhisper(model, input);
  if (first.language === 'english') return first;
  if (!first.text) return first;

  // Heard as Hindi, Urdu, or ANY other language (Whisper sometimes guesses Tamil, Nepali, Welsh... for Indian-accented
  // speech): APEX only speaks Hindi and English, so decode the clip as Hindi and as English at the same time and keep
  // the one Whisper is more confident about.
  const hindiHeard = first.language === 'hindi' && hasDevanagari(first.text);
  // Whisper is already confident it heard Hindi: skip the extra comparison calls (about one network round trip faster).
  if (hindiHeard && first.score > -0.6) return { ...first, language: 'hindi' };
  const [hindi, english] = await Promise.all([
    hindiHeard ? first : runWhisper(model, { ...input, language: 'hi', prompt: HI_PROMPT }).catch(() => null),
    runWhisper(model, { ...input, language: 'en', prompt: EN_PROMPT }).catch(() => null),
  ]);
  if (english && english.text && (!hindi || !hindi.text || english.score > hindi.score + 0.25)) return { ...english, language: 'english' };
  if (hindi && hindi.text) return { ...hindi, language: 'hindi' };
  return english || hindi || first;
}

export async function transcribeAudio({ audio, contentType = '', language = '', hint = true }) {
  if (!config.apiKey) throw fail('Voice input needs the Groq API key. Add GROQ_API_KEY to .env (or your hosting settings), then restart APEX Studio.', 503);
  if (!audio || !audio.length) throw fail('No audio was received.', 400);
  const type = String(contentType).split(';')[0].trim().toLowerCase();
  const extension = EXTENSIONS[type];
  if (!extension) throw fail('Unsupported audio format.', 415);
  const input = { audio, type, extension, language: /^[a-z]{2,3}$/.test(language) ? language : '', hint: hint !== false };

  const now = Date.now();
  const models = STT_MODELS.filter((model) => (cooldowns.get(model) || 0) <= now);
  let lastError = null;
  for (const model of models) {
    try {
      const result = await transcribeWithModel(model, input);
      return { text: result.text, language: result.language, model };
    } catch (error) {
      lastError = error;
      if (error.upstream === 429) { cooldowns.set(model, Date.now() + Math.min(Math.max(error.retryAfter || 30, 5), 3600) * 1000); continue; }
      throw error;
    }
  }
  if (lastError) throw lastError;
  const soonest = Math.min(...STT_MODELS.map((model) => cooldowns.get(model) || now));
  throw fail(publicSttError(429, '', Math.max(1, (soonest - now) / 1000)), 429);
}
