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

const { chat, selectTools, sanitizeReply, answerOnlyMessages } = await import('../src/assistant.js');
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

await test('a model that keeps calling tools still gets to answer (no "Tool choice is none" error)', async () => {
  let toolRounds = 0; let finalHadTools = null;
  handler = (url, init) => {
    if (!url.includes('chat/completions')) return new Response('{}', { status: 404 });
    const body = JSON.parse(init.body);
    if (body.tool_choice === 'none' && body.tools) return json({ error: { message: 'Tool choice is none, but model called a tool' } }, 400);
    if (body.tools) { toolRounds += 1; return json({ choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: `c${toolRounds}`, type: 'function', function: { name: 'calculate', arguments: '{"expression":"43*73/29"}' } }] } }] }); }
    finalHadTools = Boolean(body.tools);
    return json({ choices: [{ message: { role: 'assistant', content: 'It is about 108.34.' } }] });
  };
  const answer = await chat({ messages: [{ role: 'user', content: 'calculate 43*73/29' }] });
  assert.equal(answer.text, 'It is about 108.34.', JSON.stringify(answer));
  assert.equal(finalHadTools, false);
  assert.ok(toolRounds >= 1 && toolRounds <= 3, `tool rounds: ${toolRounds}`);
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

// ---- 2.2.1: tool-choice error, LaTeX, weather fallbacks, rankings ----
await test('LaTeX maths in an answer is turned into plain writing', () => {
  const out = sanitizeReply('* **Calculation** – \\(43 \\times 73 \\div 29 = 108.3448\\) (approximately 108.34). And \\[\\frac{1}{2} \\approx 0.5\\] or $$x^{2}$$.');
  assert.ok(!/\\/.test(out), out);
  assert.match(out, /43 × 73 ÷ 29 = 108\.3448/);
  assert.match(out, /\(1\)\/\(2\) ≈ 0\.5/);
  assert.match(out, /x\^2/);
  assert.equal(sanitizeReply('C:\\Users\\apex is a path'), 'C:\\Users\\apex is a path');
});

await test('answerOnlyMessages folds tool results into plain text', () => {
  const out = answerOnlyMessages([
    { role: 'system', content: 'sys' }, { role: 'user', content: 'weather?' },
    { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'get_weather', arguments: '{"location":"Gaya"}' } }] },
    { role: 'tool', tool_call_id: 'c1', content: '{"error":"rate limited"}' },
  ]);
  assert.ok(out.every((m) => !m.tool_calls && m.role !== 'tool'));
  const note = out.at(-1);
  assert.equal(note.role, 'system');
  assert.match(note.content, /get_weather\(\{"location":"Gaya"\}\) -> \{"error":"rate limited"\}/);
  assert.match(note.content, /Do not call any tool/);
});

const metFixture = () => {
  const series = [];
  for (let d = 13; d <= 16; d += 1) for (const h of [0, 6, 12, 18]) {
    series.push({ time: `2026-12-${d}T${String(h).padStart(2, '0')}:00:00Z`, data: { instant: { details: { air_temperature: 15 + h / 2 - (d - 13), relative_humidity: 55, wind_speed: 2 } }, next_1_hours: { summary: { symbol_code: 'partlycloudy_day' }, details: { precipitation_amount: 0 } }, next_6_hours: { summary: { symbol_code: d === 14 ? 'rain' : 'clearsky_day' }, details: { precipitation_amount: 0 } } } });
  }
  return { properties: { timeseries: series } };
};
const rateLimitedOpenMeteo = (url) => {
  if (url.includes('//api.open-meteo.com')) return new Response('Too Many Requests', { status: 429 });
  if (url.includes('api.met.no')) return json(metFixture());
  return weatherHandler(url);
};

await test('weather: MET Norway answers when Open-Meteo says HTTP 429', async () => {
  web.clearWebCache();
  handler = rateLimitedOpenMeteo;
  const report = await web.getWeather({ location: 'Delhi' });
  assert.equal(report.source, 'MET Norway');
  assert.equal(report.current.temperature_c, 15);
  assert.equal(report.current.wind_kmh, 7);
  assert.equal(report.forecast.length, 3);
  assert.equal(report.forecast[1].condition, 'Rain');
  assert.equal(report.forecast[0].rain_chance_percent, null);
  assert.match(web.formatWeatherText(report), /Weather in Delhi, India/);
});

await test('weather: wttr.in is the next backup and the last good forecast is the final one', async () => {
  web.clearWebCache();
  const wttr = { current_condition: [{ temp_C: '22', FeelsLikeC: '21', humidity: '50', windspeedKmph: '9', precipMM: '0.0', localObsDateTime: '2026-12-13 08:00 AM', weatherDesc: [{ value: 'Sunny' }] }], weather: [1, 2, 3].map((n) => ({ date: `2026-12-1${2 + n}`, maxtempC: String(25 + n), mintempC: String(10 + n), hourly: [{ time: '1200', chanceofrain: '10', weatherDesc: [{ value: 'Sunny' }] }] })) };
  handler = (url) => (url.includes('//api.open-meteo.com') || url.includes('api.met.no') ? new Response('', { status: 503 }) : url.includes('wttr.in') ? json(wttr) : weatherHandler(url));
  const report = await web.getWeather({ location: 'Gaya, Bihar, India' });
  assert.equal(report.source, 'wttr.in');
  assert.equal(report.current.condition, 'Sunny');
  assert.equal(report.forecast[0].max_c, 26);
  web.clearWebCache();
  handler = (url) => (url.includes('geocoding') ? weatherHandler(url) : new Response('', { status: 503 }));
  const stale = await web.getWeather({ location: 'Gaya, Bihar, India' });
  assert.equal(stale.stale, true);
  assert.equal(stale.current.temperature_c, 22);
  web.clearWebCache();
  handler = (url) => (url.includes('geocoding') ? json({ results: [{ name: 'Pune', admin1: 'Maharashtra', country: 'India', latitude: 18.52, longitude: 73.86, timezone: 'Asia/Kolkata' }] }) : new Response('', { status: 503 }));
  await assert.rejects(() => web.getWeather({ location: 'Pune' }), /no weather service answered/);
});

await test('weather: a place is still found when the Open-Meteo place search is rate-limited', async () => {
  web.clearWebCache();
  handler = (url) => {
    if (url.includes('geocoding-api.open-meteo.com')) return new Response('', { status: 429 });
    if (url.includes('nominatim.openstreetmap.org/search')) return json([{ category: 'place', type: 'city', lat: '25.5941', lon: '85.1376', name: 'Patna', address: { city: 'Patna', state: 'Bihar', country: 'India', country_code: 'in' } }]);
    if (url.includes('//api.open-meteo.com')) return new Response('', { status: 429 });
    if (url.includes('api.met.no')) return json(metFixture());
    return new Response('{}', { status: 404 });
  };
  const report = await web.getWeather({ location: 'Patna' });
  assert.match(report.location, /Patna, Bihar, India/);
  assert.equal(report.source, 'MET Norway');
});

await test('rankings and records are searched, not answered from memory', () => {
  for (const q of ['most subscribed youtube channel', 'Who is the richest person in the world?', 'top 10 richest people', 'how many subscribers does MrBeast have']) assert.equal(web.needsLiveGrounding(q), true, q);
  for (const q of ['what is photosynthesis', 'tell me a joke', 'play top 10 songs']) assert.equal(web.needsLiveGrounding(q), false, q);
});

globalThis.fetch = realFetch;
console.log(`\n${passed} passed, ${failed} failed`);
fs.rmSync(tmpDir, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
