// Tests for weather answers, tool selection and the backup AI providers. Offline: fetch is replaced by pretend answers.
//
//   node scripts/test-llm.js
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-llm-test-'));
process.env.APEX_DATA_DIR = tmpDir;
process.env.GROQ_API_KEY = 'test-key-not-real';
process.env.APEX_DEMO_MODE = 'false';
process.env.TAVILY_API_KEY = 'x'; // not empty, so a real .env value is not loaded; search is not used here
process.env.APEX_DEFAULT_LOCATION = '';
delete process.env.PORT;
for (const key of ['GEMINI_API_KEY', 'CEREBRAS_API_KEY', 'OPENROUTER_API_KEY', 'FALLBACK_API_KEY']) process.env[key] = 'x'.slice(0, 0) || '';

const realFetch = globalThis.fetch;
const calls = [];
let handler = () => new Response('{}', { status: 404 });
globalThis.fetch = async (url, init = {}) => { calls.push({ url: String(url), body: init.body ? String(init.body) : '' }); return handler(String(url), init); };
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', ...headers } });

const { chat, selectTools } = await import('../src/assistant.js');
const { config } = await import('../src/config.js');
const fb = await import('../src/fallbackllm.js');
const web = await import('../src/web.js');
config.apiKey = 'test-key-not-real'; config.apiKeys = ['test-key-not-real'];

let passed = 0; let failed = 0;
async function test(name, fn) {
  try { calls.length = 0; fb.resetFallbackState(); await fn(); passed += 1; console.log(`✓ ${name}`); }
  catch (error) { failed += 1; console.log(`✗ ${name}\n    ${error.stack?.split('\n').slice(0, 3).join('\n    ') || error}`); }
}

const GAYA = { name: 'Gaya', admin1: 'Bihar', country: 'India', country_code: 'IN', latitude: 24.7955, longitude: 85.0002, timezone: 'Asia/Kolkata', population: 463454 };
const OTHER_GAYA = { name: 'Gaya', admin1: 'Dosso', country: 'Niger', country_code: 'NE', latitude: 11.88, longitude: 3.45, timezone: 'Africa/Niamey' };
const weatherHandler = (url) => {
  if (url.includes('geocoding-api.open-meteo.com')) {
    const name = new URL(url).searchParams.get('name').toLowerCase();
    return json(name === 'gaya' ? { results: [OTHER_GAYA, GAYA] } : (name === 'delhi' ? { results: [{ name: 'Delhi', admin1: 'Delhi', country: 'India', latitude: 28.65, longitude: 77.23, timezone: 'Asia/Kolkata' }] } : {}));
  }
  if (url.includes('api.open-meteo.com')) return json({ timezone: 'Asia/Kolkata', current: { time: '2026-12-04T17:30', temperature_2m: 24.1, apparent_temperature: 23.5, relative_humidity_2m: 40, precipitation: 0, weather_code: 1, wind_speed_10m: 8 }, daily: { time: ['2026-12-04', '2026-12-05', '2026-12-06'], weather_code: [1, 2, 3], temperature_2m_max: [27, 28, 26], temperature_2m_min: [14, 15, 13], precipitation_probability_max: [0, 5, 10] } });
  return new Response('{}', { status: 404 });
};

await test('weather: the place is found from "Gaya Bihar", from a sentence and with commas', async () => {
  handler = weatherHandler;
  for (const phrase of ['Gaya Bihar', 'Gaya, Bihar, India', 'know the weather of Gaya Bihar', "I'd like to know the weather of Gaya Bihar India"]) {
    const report = await web.getWeather({ location: phrase });
    assert.match(report.location, /Gaya, Bihar, India/, phrase);
  }
  await assert.rejects(() => web.getWeather({ location: 'Zzzxqv' }), /couldn't find a place/);
});

await test('weather questions are detected with commas, Hindi order and without a place', () => {
  assert.equal(web.detectLiveRequest('Can you tell me the weather of Gaya, Bihar, India?').location, 'Gaya, Bihar, India');
  assert.equal(web.detectLiveRequest('weather in Delhi today').location, 'Delhi');
  assert.equal(web.detectLiveRequest('Gaya ka mausam').location, 'Gaya');
  assert.equal(web.detectLiveRequest('what is the weather').location, '');
  assert.equal(web.detectLiveRequest('remind me about the weather'), null);
});

await test('a weather question is answered directly: no AI call at all', async () => {
  handler = weatherHandler;
  const answer = await chat({ messages: [{ role: 'user', content: 'Can you tell me the weather of Gaya, Bihar, India?' }] });
  assert.equal(answer.mode, 'local');
  assert.match(answer.text, /Weather in Gaya, Bihar, India: Mainly clear, 24.1°C/);
  assert.ok(!calls.some((call) => call.url.includes('chat/completions')), 'Groq was not called');
});

await test('tools: only the ones a message could need are sent', () => {
  const names = (text) => selectTools([{ role: 'user', content: text }]).map((tool) => tool.function.name);
  assert.deepEqual(names('Tell me a joke'), []);
  assert.deepEqual(names('How are you today'), []);
  assert.ok(names('what is the latest news').includes('web_search'));
  assert.ok(names('what time is it').includes('get_current_time'));
  assert.ok(names('Add a task to charge the ESP32').includes('create_task'));
  assert.ok(names('remind me at 6 to call mom').includes('create_reminder'));
  assert.ok(names('what is 15 % 4 + 2').includes('calculate'));
  assert.ok(names('play a song by Arijit').includes('play_music'));
  assert.ok(names('save a note about the demo').includes('create_note'));
  assert.ok(names('remember that I like tea').includes('save_memory'));
  assert.ok(selectTools([{ role: 'user', content: 'add a task' }, { role: 'assistant', content: 'Which title?' }, { role: 'user', content: 'Charge the board' }]).some((tool) => tool.function.name === 'create_task'), 'a follow-up keeps the tools of the question before it');
  const joke = 'x'.repeat(10);
  assert.ok(JSON.stringify(selectTools([{ role: 'user', content: joke }])).length < JSON.stringify(selectTools([{ role: 'user', content: 'task reminder note remember play search time' }])).length);
});

await test('a plain chat sends no tool definitions to Groq', async () => {
  handler = (url) => (url.includes('chat/completions') ? json({ choices: [{ message: { role: 'assistant', content: 'Why did the robot cross the road?' } }] }) : new Response('{}', { status: 404 }));
  const answer = await chat({ messages: [{ role: 'user', content: 'Tell me a joke' }] });
  assert.match(answer.text, /robot/);
  const sent = JSON.parse(calls.find((call) => call.url.includes('chat/completions')).body);
  assert.equal(sent.tools, undefined);
});

await test('backup providers are only used when their keys are set', () => {
  assert.equal(fb.fallbackProviders({}).length, 0);
  const list = fb.fallbackProviders({ GEMINI_API_KEY: 'g1, g2', CEREBRAS_API_KEY: 'c', FALLBACK_API_KEY: 'k', FALLBACK_BASE_URL: 'https://x.example/v1/', FALLBACK_MODEL: 'm' });
  assert.deepEqual(list.map((item) => item.name), ['gemini', 'cerebras', 'custom']);
  assert.equal(list[0].key, 'g1');
  assert.equal(list[2].base, 'https://x.example/v1');
});

await test('when Groq is used up the backup provider answers', async () => {
  process.env.GEMINI_API_KEY = 'gem-key';
  handler = (url, init) => {
    if (url.includes('api.groq.com') || url.includes(config.apiBaseUrl)) return json({ error: { message: 'Rate limit reached for model. Please try again in 7m12s. tokens per day (TPD)' } }, 429, { 'retry-after': '432' });
    if (url.includes('generativelanguage.googleapis.com')) {
      const body = JSON.parse(init.body);
      assert.ok(!JSON.stringify(body.tools || []).includes('additionalProperties'), 'schema words the backup may reject are removed');
      assert.equal(init.headers.Authorization, 'Bearer gem-key');
      return json({ choices: [{ message: { role: 'assistant', content: 'Hello from the backup.' } }] });
    }
    return new Response('{}', { status: 404 });
  };
  const answer = await chat({ messages: [{ role: 'user', content: 'Tell me a joke, who is the best?' }] });
  assert.equal(answer.text, 'Hello from the backup.');
  assert.match(answer.settings.model, /^gemini:/);
  delete process.env.GEMINI_API_KEY;
});

await test('a backup whose model name is outdated picks a current one from its own list', async () => {
  process.env.GEMINI_API_KEY = 'gem-key';
  let tries = 0;
  handler = (url, init) => {
    if (url.includes(config.apiBaseUrl)) return json({ error: { message: 'Rate limit reached. Please try again in 1m.' } }, 429);
    if (url.endsWith('/models')) return json({ data: [{ id: 'models/gemini-9-pro' }, { id: 'models/gemini-9-flash-lite' }] });
    if (url.endsWith('/chat/completions')) { tries += 1; return JSON.parse(init.body).model === 'gemini-9-flash-lite' ? json({ choices: [{ message: { content: 'ok' } }] }) : json({ error: { message: 'model not found' } }, 404); }
    return new Response('{}', { status: 404 });
  };
  const answer = await chat({ messages: [{ role: 'user', content: 'Hello there' }] });
  assert.equal(answer.text, 'ok'); assert.equal(tries, 2);
  assert.equal(answer.settings.model, 'gemini:gemini-9-flash-lite');
  delete process.env.GEMINI_API_KEY;
});

await test('no backup set up: the usual allowance message is kept', async () => {
  handler = (url) => (url.includes(config.apiBaseUrl) ? json({ error: { message: 'Rate limit reached. Please try again in 30s.' } }, 429) : new Response('{}', { status: 404 }));
  const answer = await chat({ messages: [{ role: 'user', content: 'Tell me a joke' }] }).catch((error) => error);
  assert.match(String(answer.message || answer.notice || answer.text), /allowance/i);
});

globalThis.fetch = realFetch;
console.log(`\n${passed} passed, ${failed} failed`);
fs.rmSync(tmpDir, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
