// Checks the cloud voices without calling the real services: fetch is replaced by a fake that records the request.
import assert from 'node:assert/strict';
import { cloudProvider, cloudSynthesize, cloudVoice, wrapWav, readWav } from '../src/cloudtts.js';
import { synthesize, ttsStatus } from '../src/tts.js';

let passed = 0;
async function test(name, fn) { try { await fn(); passed += 1; console.log(`✓ ${name}`); } catch (error) { console.log(`✗ ${name}\n  ${error.stack}`); process.exitCode = 1; } }
const clear = () => { for (const key of ['GOOGLE_TTS_API_KEY', 'AZURE_SPEECH_KEY', 'ELEVENLABS_API_KEY', 'TTS_PROVIDER']) delete process.env[key]; };
const pcm = Buffer.alloc(4800, 1); // 100 ms at 24 kHz
const realFetch = globalThis.fetch;
let calls = [];
function fakeFetch(handler) { calls = []; globalThis.fetch = async (url, options) => { calls.push({ url: String(url), options }); return handler(String(url), options); }; }

await test('no key: the browser voice is used; keys pick the provider; TTS_PROVIDER can force one', () => {
  clear(); assert.equal(cloudProvider(), '');
  process.env.AZURE_SPEECH_KEY = 'a'; assert.equal(cloudProvider(), 'azure');
  process.env.GOOGLE_TTS_API_KEY = 'g'; assert.equal(cloudProvider(), 'google');
  process.env.TTS_PROVIDER = 'azure'; assert.equal(cloudProvider(), 'azure');
  process.env.TTS_PROVIDER = 'browser'; assert.equal(cloudProvider(), '');
  process.env.TTS_PROVIDER = 'elevenlabs'; assert.equal(cloudProvider(), 'google'); // forced provider has no key: falls back to auto
  clear();
});
await test('default voices are the male ones for English and Hindi', () => {
  assert.equal(cloudVoice('google', 'male', 'hi'), 'hi-IN-Neural2-B');
  assert.equal(cloudVoice('google', 'male', 'en'), 'en-IN-Neural2-B');
  assert.equal(cloudVoice('azure', 'male', 'hi'), 'hi-IN-MadhurNeural');
  assert.equal(cloudVoice('google', 'female', 'hi'), 'hi-IN-Neural2-A');
  process.env.GOOGLE_TTS_VOICE_MALE_HI = 'hi-IN-Neural2-C'; assert.equal(cloudVoice('google', 'male', 'hi'), 'hi-IN-Neural2-C'); delete process.env.GOOGLE_TTS_VOICE_MALE_HI;
});
await test('wav helpers round-trip', () => {
  const wav = wrapWav(pcm, 24000); const back = readWav(wav);
  assert.equal(back.rate, 24000); assert.equal(back.pcm.length, pcm.length);
});
await test('Google: one request per language, male Hindi voice, joined into one WAV', async () => {
  clear(); process.env.GOOGLE_TTS_API_KEY = 'KEY123';
  fakeFetch(async () => new Response(JSON.stringify({ audioContent: wrapWav(pcm, 24000).toString('base64') }), { status: 200 }));
  const wav = await synthesize('नमस्ते दोस्त। How are you?', { gender: 'male' });
  assert.equal(calls.length, 2);
  const bodies = calls.map((call) => JSON.parse(call.options.body));
  assert.equal(bodies[0].voice.name, 'hi-IN-Neural2-B'); assert.equal(bodies[0].voice.languageCode, 'hi-IN');
  assert.equal(bodies[1].voice.name, 'en-IN-Neural2-B');
  assert.ok(calls[0].url.includes('key=KEY123'));
  assert.equal(readWav(wav).pcm.length, pcm.length * 2);
  assert.equal(ttsStatus('male').engine, 'google'); assert.equal(ttsStatus('male').maleHindiReady, true);
  clear();
});
await test('Azure: one SSML request with the male voices, text is escaped', async () => {
  clear(); process.env.AZURE_SPEECH_KEY = 'K'; process.env.AZURE_SPEECH_REGION = 'centralindia';
  fakeFetch(async () => new Response(wrapWav(pcm, 24000), { status: 200 }));
  const wav = await cloudSynthesize('azure', [{ text: 'नमस्ते।', lang: 'hi' }, { text: 'Tom & <Jerry>.', lang: 'en' }], 'male');
  assert.equal(calls.length, 1);
  assert.ok(calls[0].url.startsWith('https://centralindia.tts.speech.microsoft.com/'));
  assert.ok(calls[0].options.body.includes('hi-IN-MadhurNeural') && calls[0].options.body.includes('en-IN-PrabhatNeural'));
  assert.ok(calls[0].options.body.includes('Tom &amp; &lt;Jerry&gt;.'));
  assert.equal(calls[0].options.headers['Ocp-Apim-Subscription-Key'], 'K');
  assert.equal(readWav(wav).rate, 24000);
  clear();
});
await test('ElevenLabs: raw PCM is wrapped as WAV', async () => {
  clear(); process.env.ELEVENLABS_API_KEY = 'EL';
  fakeFetch(async () => new Response(pcm, { status: 200 }));
  const wav = await cloudSynthesize('elevenlabs', [{ text: 'नमस्ते।', lang: 'hi' }], 'male');
  assert.ok(calls[0].url.includes('/v1/text-to-speech/pNInz6obpgDQGcFmaJgB?output_format=pcm_24000'));
  assert.equal(calls[0].options.headers['xi-api-key'], 'EL');
  assert.equal(readWav(wav).pcm.length, pcm.length);
  clear();
});
await test('a service error gives a clear message without the API key', async () => {
  clear(); process.env.GOOGLE_TTS_API_KEY = 'SECRETKEY';
  fakeFetch(async () => new Response('{"error":{"message":"API has not been used"}}', { status: 403 }));
  await assert.rejects(() => synthesize('Hello there.', { gender: 'male' }), (error) => /403/.test(error.message) && !error.message.includes('SECRETKEY'));
  clear();
});
globalThis.fetch = realFetch;
console.log(process.exitCode ? '\nSome cloud voice tests failed.' : `\ncloud voice tests passed (${passed}).`);
