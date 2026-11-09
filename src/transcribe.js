import { config } from './config.js';

// Server-side speech-to-text. The browser records audio with the microphone and posts it
// here; we forward it to Groq's Whisper model and return the text. (Same approach as the
// voice input in the Claude app: record, transcribe on a server, drop the text in the box.)
const STT_MODEL = process.env.GROQ_STT_MODEL || 'whisper-large-v3-turbo';
const EXTENSIONS = {
  'audio/webm': 'webm', 'video/webm': 'webm', 'audio/mp4': 'mp4', 'audio/x-m4a': 'm4a', 'audio/m4a': 'm4a',
  'audio/ogg': 'ogg', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav',
  'audio/mpeg': 'mp3', 'audio/mpga': 'mp3', 'audio/flac': 'flac',
};
const fail = (message, status) => Object.assign(new Error(message), { status });

function publicSttError(status, message) {
  if (status === 401 || status === 403) return 'Groq rejected the API key. Check GROQ_API_KEY and try again.';
  if (status === 413) return 'That recording is too long. Try a shorter one.';
  if (status === 429) return 'Groq voice limit reached for the moment. Wait a few seconds and try again.';
  if (status === 400 && /model/i.test(message)) return `Groq could not use the speech model "${STT_MODEL}". Check GROQ_STT_MODEL.`;
  return `Voice transcription failed: ${message || `HTTP ${status}`}`;
}

export async function transcribeAudio({ audio, contentType = '', language = '' }) {
  if (!config.apiKey) throw fail('Voice input needs the Groq API key. Add GROQ_API_KEY to .env (or your hosting settings), then restart APEX Studio.', 503);
  if (!audio || !audio.length) throw fail('No audio was received.', 400);
  const type = String(contentType).split(';')[0].trim().toLowerCase();
  const extension = EXTENSIONS[type];
  if (!extension) throw fail('Unsupported audio format.', 415);

  const form = new FormData();
  form.append('file', new Blob([audio], { type }), `speech.${extension}`);
  form.append('model', STT_MODEL);
  form.append('response_format', 'json');
  form.append('temperature', '0');
  if (/^[a-z]{2,3}$/.test(language)) form.append('language', language);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const response = await fetch(`${config.apiBaseUrl}/audio/transcriptions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${config.apiKey}` },
      body: form,
      signal: controller.signal,
    });
    const raw = await response.text();
    let data = {};
    try { data = raw ? JSON.parse(raw) : {}; } catch { data = {}; }
    if (!response.ok) throw fail(publicSttError(response.status, data?.error?.message || ''), 502);
    return { text: String(data.text || '').trim(), model: STT_MODEL };
  } catch (error) {
    if (error.name === 'AbortError') throw fail('Transcription took too long. Try a shorter recording.', 504);
    if (error.status) throw error;
    throw fail('Could not reach the Groq speech service. Check the internet connection and try again.', 502);
  } finally {
    clearTimeout(timer);
  }
}
