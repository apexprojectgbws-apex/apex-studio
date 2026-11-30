// Optional cloud voices. Without a key, APEX speaks with the voice built into the phone or browser (instant, nothing to set up).
// With a key, the server asks a speech service to speak the reply and sends the audio (a WAV file) back to the browser;
// if the service fails, the browser's own voice takes over. Choose ONE provider by setting its key (in .env or the hosting dashboard):
//   GOOGLE_TTS_API_KEY   Google Cloud Text-to-Speech (Neural2 voices, male Hindi + Indian English)
//   AZURE_SPEECH_KEY     Azure AI Speech (hi-IN-MadhurNeural and en-IN-PrabhatNeural are male)  + AZURE_SPEECH_REGION
//   ELEVENLABS_API_KEY   ElevenLabs (free account, no card, small monthly allowance)
// Optionally force one with TTS_PROVIDER=google|azure|elevenlabs, or TTS_PROVIDER=browser to never use a cloud voice.

const RATE = 24000;
const TIMEOUT_MS = 25000;
const fail = (message, status = 502) => Object.assign(new Error(message), { status });
const env = (name) => String(process.env[name] || '').trim();

export function cloudProvider() {
  const keys = { google: env('GOOGLE_TTS_API_KEY'), azure: env('AZURE_SPEECH_KEY'), elevenlabs: env('ELEVENLABS_API_KEY') };
  const wanted = env('TTS_PROVIDER').toLowerCase();
  if (wanted === 'browser' || wanted === 'piper') return ''; // 'piper' is the old name for "no cloud voice"
  if (wanted && keys[wanted]) return wanted;
  return ['google', 'azure', 'elevenlabs'].find((name) => keys[name]) || '';
}

const DEFAULT_VOICES = {
  google: { male: { en: 'en-IN-Neural2-B', hi: 'hi-IN-Neural2-B' }, female: { en: 'en-IN-Neural2-A', hi: 'hi-IN-Neural2-A' } },
  azure: { male: { en: 'en-IN-PrabhatNeural', hi: 'hi-IN-MadhurNeural' }, female: { en: 'en-IN-NeerjaNeural', hi: 'hi-IN-SwaraNeural' } },
  // ElevenLabs voices speak every language; "Adam" and "Rachel" are ready-made voices that free accounts can use.
  elevenlabs: { male: { en: 'pNInz6obpgDQGcFmaJgB', hi: 'pNInz6obpgDQGcFmaJgB' }, female: { en: '21m00Tcm4TlvDq8ikWAM', hi: '21m00Tcm4TlvDq8ikWAM' } },
};
const ENV_PREFIX = { google: 'GOOGLE_TTS_VOICE', azure: 'AZURE_SPEECH_VOICE', elevenlabs: 'ELEVENLABS_VOICE' };

export function cloudVoice(provider, gender, lang) {
  const g = gender === 'female' ? 'female' : 'male';
  const l = lang === 'hi' ? 'hi' : 'en';
  return env(`${ENV_PREFIX[provider]}_${g.toUpperCase()}_${l.toUpperCase()}`) || (provider === 'elevenlabs' ? env(`ELEVENLABS_VOICE_${g.toUpperCase()}`) : '') || DEFAULT_VOICES[provider][g][l];
}

// ---- WAV helpers ----
export function wrapWav(pcm, rate = RATE) {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0); header.writeUInt32LE(36 + pcm.length, 4); header.write('WAVE', 8); header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24); header.writeUInt32LE(rate * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
  header.write('data', 36); header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}
// Finds the sample rate and raw audio inside a WAV file.
export function readWav(buffer) {
  if (buffer.length < 44 || buffer.toString('ascii', 0, 4) !== 'RIFF') throw fail('The voice service did not return audio.');
  let rate = RATE; let offset = 12;
  while (offset + 8 <= buffer.length) {
    const id = buffer.toString('ascii', offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    if (id === 'fmt ') rate = buffer.readUInt32LE(offset + 12);
    if (id === 'data') {
      const end = size === 0 || size > buffer.length - offset - 8 ? buffer.length : offset + 8 + size; // streamed files may carry a 0 or huge length
      return { rate, pcm: buffer.subarray(offset + 8, end) };
    }
    offset += 8 + size + (size % 2);
  }
  throw fail('The voice service returned audio that could not be read.');
}

async function post(url, { headers, body, label }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let response;
  try { response = await fetch(url, { method: 'POST', headers, body, signal: controller.signal }); }
  catch (error) { throw fail(`${label} did not answer${error.name === 'AbortError' ? ' in time' : ''}. Try again in a moment.`, 504); }
  finally { clearTimeout(timer); }
  if (!response.ok) {
    const detail = String(await response.text().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 220);
    const hint = response.status === 401 || response.status === 403 ? ' Check the API key and that the speech service is enabled for it.' : response.status === 429 ? ' The free allowance may be used up.' : '';
    throw fail(`${label} could not speak that (HTTP ${response.status}).${hint}${detail ? ` ${detail}` : ''}`, response.status === 429 ? 429 : 502);
  }
  return response;
}

const xmlEscape = (text) => text.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));

async function viaGoogle(segments, gender) {
  const key = env('GOOGLE_TTS_API_KEY');
  const parts = await Promise.all(segments.map(async (segment) => {
    const lang = segment.lang === 'hi' ? 'hi' : 'en';
    const response = await post(`https://texttospeech.googleapis.com/v1/text:synthesize?key=${encodeURIComponent(key)}`, {
      label: 'Google text-to-speech',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        input: { text: segment.text },
        voice: { languageCode: lang === 'hi' ? 'hi-IN' : 'en-IN', name: cloudVoice('google', gender, lang) },
        audioConfig: { audioEncoding: 'LINEAR16', sampleRateHertz: RATE, speakingRate: 1 },
      }),
    });
    const data = await response.json().catch(() => ({}));
    if (!data.audioContent) throw fail('Google text-to-speech returned no audio.');
    return readWav(Buffer.from(data.audioContent, 'base64'));
  }));
  return parts;
}

async function viaAzure(segments, gender) {
  const key = env('AZURE_SPEECH_KEY');
  const region = env('AZURE_SPEECH_REGION') || 'centralindia';
  const voices = segments.map((segment) => {
    const lang = segment.lang === 'hi' ? 'hi' : 'en';
    return `<voice name="${cloudVoice('azure', gender, lang)}">${xmlEscape(segment.text)}</voice>`;
  }).join('');
  const ssml = `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="en-IN">${voices}</speak>`;
  const response = await post(`https://${encodeURIComponent(region)}.tts.speech.microsoft.com/cognitiveservices/v1`, {
    label: 'Azure speech',
    headers: { 'Ocp-Apim-Subscription-Key': key, 'Content-Type': 'application/ssml+xml', 'X-Microsoft-OutputFormat': 'riff-24khz-16bit-mono-pcm', 'User-Agent': 'APEX-Studio' },
    body: ssml,
  });
  return [readWav(Buffer.from(await response.arrayBuffer()))];
}

async function viaElevenLabs(segments, gender) {
  const key = env('ELEVENLABS_API_KEY');
  const hindi = segments.some((segment) => segment.lang === 'hi');
  const voice = cloudVoice('elevenlabs', gender, hindi ? 'hi' : 'en');
  const text = segments.map((segment) => segment.text).join(' ');
  const response = await post(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}?output_format=pcm_24000`, {
    label: 'ElevenLabs',
    headers: { 'xi-api-key': key, 'Content-Type': 'application/json', Accept: 'audio/pcm' },
    body: JSON.stringify({ text, model_id: env('ELEVENLABS_MODEL') || 'eleven_flash_v2_5', voice_settings: { stability: 0.5, similarity_boost: 0.8, speed: 1 } }),
  });
  return [{ rate: RATE, pcm: Buffer.from(await response.arrayBuffer()) }];
}

const PROVIDERS = { google: viaGoogle, azure: viaAzure, elevenlabs: viaElevenLabs };

// segments: [{ text, lang: 'hi' | 'en' }]. Returns a WAV Buffer.
export async function cloudSynthesize(provider, segments, gender) {
  const run = PROVIDERS[provider];
  if (!run) throw fail('No cloud voice is set up.');
  const parts = await run(segments, gender);
  const rate = parts[0]?.rate || RATE;
  if (parts.some((part) => part.rate !== rate)) throw fail('The voice service returned mixed audio formats.');
  const pcm = Buffer.concat(parts.map((part) => part.pcm));
  if (!pcm.length) throw fail('The voice service returned empty audio.');
  return wrapWav(pcm, rate);
}
