// Tests for the live-information tools (web search, news, weather, places).
//
//   node scripts/test-web.js          Offline tests with pretend internet answers. No key or internet needed.
//   node scripts/test-web.js --live   Real requests to the real services (needs internet), to prove it works on this computer.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const live = process.argv.includes('--live');

// Never touch the real workspace or the real API key while testing.
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-web-test-'));
if (!live) {
  process.env.APEX_DATA_DIR = tmpDir;
  process.env.GROQ_API_KEY = 'test-key-not-real';
  process.env.APEX_DEMO_MODE = 'true';
  process.env.TAVILY_API_KEY = '';
  process.env.APEX_DEFAULT_LOCATION = '';
  delete process.env.PORT;
}

const web = await import('../src/web.js');
const { config } = await import('../src/config.js');

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try { await fn(); passed += 1; console.log(`✓ ${name}`); }
  catch (error) { failed += 1; console.log(`✗ ${name}\n    ${error.stack?.split('\n').slice(0, 3).join('\n    ') || error}`); }
}

// ---------------------------------------------------------------------------------------------
if (live) {
  console.log('LIVE test: contacting the real services. This needs internet access.\n');
  config.hosted = false;
  await test('LIVE news: top headlines', async () => {
    const r = await web.webSearch({ query: 'top headlines', topic: 'news' });
    assert.ok(r.results.length > 0, 'no headlines came back');
    console.log(`    via ${r.searched_with}: ${r.results[0].title} (${r.results[0].source || '?'})`);
  });
  await test('LIVE news: a topic (Nvidia)', async () => {
    const r = await web.webSearch({ query: 'Nvidia', topic: 'news', timeRange: 'week' });
    assert.ok(r.results.length > 0, 'no results came back');
    console.log(`    via ${r.searched_with}: ${r.results[0].title}`);
  });
  await test('LIVE general web search', async () => {
    const r = await web.webSearch({ query: 'who is the prime minister of India', topic: 'general' });
    assert.ok(r.results.length > 0, 'no results came back');
    console.log(`    via ${r.searched_with}: ${r.results[0].title}`);
  });
  await test('LIVE weather: Delhi', async () => {
    const w = await web.getWeather({ location: 'Delhi' });
    assert.ok(Number.isFinite(w.current.temperature_c));
    console.log(`    ${web.formatWeatherText(w).split('\n')[0]}`);
  });
  await test('LIVE place lookup: Jaipur', async () => {
    const p = await web.findPlace({ query: 'Jaipur' });
    assert.ok(p.places.length > 0);
    console.log(`    ${p.places[0].name} (${p.places[0].latitude}, ${p.places[0].longitude})`);
  });
  await test('LIVE my location (approximate)', async () => {
    const p = await web.getMyLocation();
    console.log(`    ${p.location} - ${p.source}`);
  });
  console.log(`\n${passed} passed, ${failed} failed.`);
  fs.rmSync(tmpDir, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
}

// ---- pretend internet ---------------------------------------------------------------------------
const realFetch = globalThis.fetch;
const calls = [];
let handler = () => new Response('not stubbed', { status: 599 });
globalThis.fetch = async (url, init = {}) => { calls.push({ url: String(url), init }); return handler(String(url), init); };
// No real DNS in the offline tests: every host name "resolves" to a public address, so only IP-address checks matter.
const dnsModule = (await import('node:dns/promises')).default;
dnsModule.lookup = async () => [{ address: '93.184.216.34', family: 4 }];
const reply = (body, status = 200, type = 'application/json') => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'Content-Type': type } });
const hoursAgo = (h) => new Date(Date.now() - h * 3600000).toUTCString();

const googleFeed = (items) => `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>"x" - Google News</title><link>https://news.google.com/</link>${items.map((i) => `<item><title>${i.title}</title><link>https://news.google.com/rss/articles/${i.id}?oc=5</link><guid isPermaLink="false">${i.id}</guid><pubDate>${i.date}</pubDate><description>&lt;a href="https://news.google.com/rss/articles/${i.id}?oc=5" target="_blank"&gt;${i.title}&lt;/a&gt;&amp;nbsp;&amp;nbsp;&lt;font color="#6f6f6f"&gt;${i.source}&lt;/font&gt;</description><source url="https://example.com">${i.source}</source></item>`).join('')}</channel></rss>`;
const NVIDIA_FEED = googleFeed([
  { id: 'A1', title: 'Nvidia posts record revenue &amp; lifts outlook - Reuters', source: 'Reuters', date: hoursAgo(3) },
  { id: 'A2', title: 'Nvidia shares rise - Mint', source: 'Mint', date: hoursAgo(26) },
  { id: 'A1b', title: 'Nvidia posts record revenue &amp; lifts outlook - Reuters', source: 'Reuters', date: hoursAgo(3) },
  { id: 'A3', title: 'Chip stocks rally on AI demand', source: 'The Hindu', date: hoursAgo(60) },
]);
const DDG_HTML = `<html><body>
<div class="result results_links results_links_deep web-result result--ad"><a rel="nofollow" class="result__a" href="//duckduckgo.com/y.js?ad_domain=shop.example&amp;u3=x">Buy cheap stuff</a><a class="result__snippet" href="#">Sponsored thing</a></div>
<div class="result results_links results_links_deep web-result"><h2 class="result__title"><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fen.wikipedia.org%2Fwiki%2FNarendra_Modi&amp;rut=abc">Narendra Modi - <b>Wikipedia</b></a></h2><a class="result__snippet" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fen.wikipedia.org%2Fwiki%2FNarendra_Modi&amp;rut=abc">Narendra Modi is the <b>14th and current prime minister of India</b> &amp; MP.</a></div>
<div class="result results_links results_links_deep web-result"><h2 class="result__title"><a rel="nofollow" class="result__a" href="https://www.pmindia.gov.in/en/">Prime Minister of India</a></h2><a class="result__snippet" href="https://www.pmindia.gov.in/en/">Official website.</a></div>
</body></html>`;
const GEO_DELHI = { results: [
  { id: 1273294, name: 'Delhi', latitude: 28.65195, longitude: 77.23149, country_code: 'IN', timezone: 'Asia/Kolkata', population: 11034555, country: 'India', admin1: 'NCT' },
  { id: 5116472, name: 'Delhi', latitude: 42.27814, longitude: -74.91599, country_code: 'US', timezone: 'America/New_York', population: 3157, country: 'United States', admin1: 'New York' },
] };
const FORECAST = {
  latitude: 28.65, longitude: 77.23, timezone: 'Asia/Kolkata',
  current: { time: '2026-11-18T11:30', interval: 900, temperature_2m: 24.36, relative_humidity_2m: 58, apparent_temperature: 25.1, precipitation: 0, weather_code: 3, wind_speed_10m: 7.9 },
  daily: { time: ['2026-11-18', '2026-11-19', '2026-11-20'], weather_code: [3, 1, 61], temperature_2m_max: [27.4, 28.1, 26.0], temperature_2m_min: [15.2, 16.0, 17.5], precipitation_probability_max: [5, 0, 60] },
};
const defaultHandler = (url) => {
  if (url.includes('news.google.com')) return reply(NVIDIA_FEED, 200, 'application/rss+xml');
  if (url.includes('geocoding-api.open-meteo.com')) return reply(GEO_DELHI);
  if (url.startsWith('https://api.open-meteo.com/')) return reply(FORECAST);
  if (url.includes('ipwho.is')) return reply({ ip: '1.2.3.4', success: true, city: 'Mumbai', region: 'Maharashtra', country: 'India', latitude: 19.07, longitude: 72.87, timezone: { id: 'Asia/Kolkata' } });
  if (url.includes('html.duckduckgo.com')) return reply(DDG_HTML, 200, 'text/html');
  return reply('nope', 404);
};
const reset = (fn = defaultHandler) => { calls.length = 0; handler = fn; web.clearWebCache(); config.tavilyApiKey = ''; config.defaultLocation = ''; config.hosted = false; config.newsRegion = 'IN'; };

// ---- parsing ------------------------------------------------------------------------------------
await test('decodeEntities handles named, decimal and hex entities', () => {
  assert.equal(web.decodeEntities('Tom &amp; Jerry &#8217;s &#x41; &quot;ok&quot; &unknown; &#99999999999;'), 'Tom & Jerry ’s A "ok" &unknown; &#99999999999;');
});
await test('newsFromRss: strips source suffix, de-duplicates, adds recency', () => {
  const items = web.newsFromRss(NVIDIA_FEED, 6);
  assert.equal(items.length, 3);
  assert.equal(items[0].title, 'Nvidia posts record revenue & lifts outlook');
  assert.equal(items[0].source, 'Reuters');
  assert.equal(items[0].hours_ago, 3);
  assert.match(items[0].published, /IST$/);
  assert.equal(items[2].title, 'Chip stocks rally on AI demand');
});
await test('newsFromRss respects the limit and tolerates junk', () => {
  assert.equal(web.newsFromRss(NVIDIA_FEED, 1).length, 1);
  assert.deepEqual(web.newsFromRss('<html>not rss</html>', 5), []);
  assert.deepEqual(web.newsFromRss(undefined, 5), []);
});
await test('parseRss reads CDATA titles', () => {
  const items = web.parseRss('<rss><channel><item><title><![CDATA[Hello & <b>world</b>]]></title><link>https://a.example/x</link><description><![CDATA[Some <i>text</i>]]></description></item></channel></rss>');
  assert.equal(items.length, 1);
  assert.equal(items[0].link, 'https://a.example/x');
  assert.equal(items[0].description, 'Some text');
});
await test('isGenericNews recognises "today\'s news" style requests only', () => {
  for (const q of ['news', 'Latest news', "today's news", 'top headlines', 'breaking news today', 'the latest news?']) assert.ok(web.isGenericNews(q), q);
  for (const q of ['Nvidia news', 'news about Nvidia', 'India vs Australia score', 'cricket news']) assert.ok(!web.isGenericNews(q), q);
});
await test('parseDdgHtml: skips ads, decodes real addresses, pairs snippets', () => {
  const r = web.parseDdgHtml(DDG_HTML, 5);
  assert.equal(r.length, 2);
  assert.equal(r[0].title, 'Narendra Modi - Wikipedia');
  assert.equal(r[0].url, 'https://en.wikipedia.org/wiki/Narendra_Modi');
  assert.equal(r[0].source, 'en.wikipedia.org');
  assert.equal(r[0].snippet, 'Narendra Modi is the 14th and current prime minister of India & MP.');
  assert.equal(r[1].url, 'https://www.pmindia.gov.in/en/');
  assert.equal(r[1].snippet, 'Official website.');
});
await test('parseDdgHtml reports a human-check page instead of "no results"', () => {
  assert.throws(() => web.parseDdgHtml('<div class="anomaly-modal">Unfortunately, bots use DuckDuckGo too.</div>', 5), /human check/);
  assert.deepEqual(web.parseDdgHtml('<html></html>', 5), []);
});

// ---- search ---------------------------------------------------------------------------------------
await test('webSearch: "top headlines" uses the Google News top-stories feed', async () => {
  reset();
  const r = await web.webSearch({ query: "today's news", topic: 'news' });
  assert.equal(r.searched_with, 'Google News');
  assert.ok(r.results.length >= 3);
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /^https:\/\/news\.google\.com\/rss\?hl=en-IN&gl=IN&ceid=IN:en$/);
});
await test('webSearch: a news topic searches the last week by default', async () => {
  reset();
  const r = await web.webSearch({ query: 'Nvidia', topic: 'news', timeRange: 'any' });
  assert.equal(r.results[0].title, 'Nvidia posts record revenue & lifts outlook');
  const url = decodeURIComponent(calls[0].url);
  assert.match(url, /q=Nvidia when:7d/);
});
await test('webSearch: day range, region and caching', async () => {
  reset();
  config.newsRegion = 'US';
  await web.webSearch({ query: 'Nvidia', topic: 'news', timeRange: 'day' });
  assert.match(decodeURIComponent(calls[0].url), /Nvidia when:1d&hl=en-US&gl=US&ceid=US:en/);
  await web.webSearch({ query: 'nvidia', topic: 'news', timeRange: 'day' });
  assert.equal(calls.length, 1, 'the repeated question should come from the cache');
});
await test('webSearch: a quiet week falls back to no date limit', async () => {
  reset((url) => (url.includes('when:7d') || url.includes('when%3A7d') ? reply(googleFeed([]), 200, 'application/rss+xml') : defaultHandler(url)));
  const r = await web.webSearch({ query: 'obscure topic', topic: 'news' });
  assert.ok(r.results.length > 0);
  assert.match(decodeURIComponent(calls[0].url), /when:7d/);
  assert.ok(calls.length >= 2);
});
await test('webSearch: falls back to DuckDuckGo when Google News fails', async () => {
  reset((url) => (url.includes('news.google.com') ? reply('boom', 503) : defaultHandler(url)));
  const r = await web.webSearch({ query: 'Narendra Modi', topic: 'news', timeRange: 'week' });
  assert.equal(r.searched_with, 'DuckDuckGo');
  assert.equal(r.results[0].url, 'https://en.wikipedia.org/wiki/Narendra_Modi');
});
await test('webSearch: general search posts a form to DuckDuckGo', async () => {
  reset();
  const r = await web.webSearch({ query: 'who is the prime minister of India', topic: 'general' });
  assert.match(r.searched_with, /DuckDuckGo/);
  assert.match(r.searched_with, /Google News \(latest\)/, 'a "who is the ..." office question also reads the newest headlines');
  const ddg = calls.find((call) => call.url.includes('html.duckduckgo.com'));
  assert.equal(ddg.init.method, 'POST');
  assert.match(String(ddg.init.body), /q=who\+is\+the\+prime\+minister\+of\+India/);
  assert.match(String(ddg.init.body), /kl=in-en/);
});
await test('cleanQuery removes spoken filler and keeps the subject', () => {
  assert.equal(web.cleanQuery('You know about Madhu Priya?'), 'Madhu Priya');
  assert.equal(web.cleanQuery('tell me about Gyan Bharti World School'), 'Gyan Bharti World School');
  assert.equal(web.cleanQuery('Can you please search for Nvidia stock price'), 'Nvidia stock price');
  assert.equal(web.cleanQuery('latest cricket score'), 'latest cricket score');
});
await test('looksLikeEntity: names and "who is" questions yes, plain facts no', () => {
  for (const q of ['Madhu Priya', 'who is Sundar Pichai', 'Gyan Bharti World School', 'tell me about Gaya']) assert.ok(web.looksLikeEntity(q), q);
  for (const q of ['india vs australia score today', 'bitcoin price 2026', 'weather tomorrow']) assert.ok(!web.looksLikeEntity(q), q);
});
await test('isPrivateAddress blocks local and private network addresses only', () => {
  for (const a of ['127.0.0.1', '10.1.2.3', '192.168.0.9', '172.20.0.1', '169.254.169.254', '::1', 'fd00::1', '::ffff:10.0.0.1', '0.0.0.0']) assert.ok(web.isPrivateAddress(a), a);
  for (const a of ['8.8.8.8', '93.184.216.34', '2606:4700:4700::1111']) assert.ok(!web.isPrivateAddress(a), a);
});
await test('extractExcerpt: description plus first real paragraphs, no scripts or menus', () => {
  const html = '<html><head><meta name="description" content="Gyan Bharti World School is a CBSE school in Gaya, Bihar."><script>var x=1;</script></head><body><nav><p>Home About Contact us today for more information on admissions</p></nav><p>Hi</p><p>The school offers classes from nursery to class twelve with science, commerce and arts streams.</p></body></html>';
  const text = web.extractExcerpt(html);
  assert.match(text, /CBSE school in Gaya/);
  assert.match(text, /nursery to class twelve/);
  assert.doesNotMatch(text, /var x|Home About/);
});
await test('webSearch: "who is" questions add Wikipedia, put it first, and read the top page', async () => {
  const wikiJson = { query: { pages: [
    { pageid: 2, title: 'Gyan Bharti Model Residential Complex', index: 2, extract: 'A school in Bihar.', fullurl: 'https://en.wikipedia.org/wiki/Gyan_Bharti' },
    { pageid: 1, title: 'Madhu Priya', index: 1, extract: 'Madhu Priya is an Indian singer.', fullurl: 'https://en.wikipedia.org/wiki/Madhu_Priya' },
  ] } };
  reset((url) => {
    if (url.includes('wikipedia.org/w/api.php')) return reply(wikiJson);
    if (url.includes('www.pmindia.gov.in')) return reply('<html><head><meta name="description" content="Official page of the Prime Minister of India with news and speeches."></head><body><p>The Prime Minister leads the Union Council of Ministers of India.</p></body></html>', 200, 'text/html');
    return defaultHandler(url);
  });
  const r = await web.webSearch({ query: 'who is Madhu Priya', topic: 'general' });
  assert.match(r.searched_with, /Wikipedia/);
  assert.match(r.searched_with, /DuckDuckGo/);
  assert.equal(r.results[0].title, 'Madhu Priya (Wikipedia)');
  assert.equal(r.results[0].source, 'en.wikipedia.org');
  assert.ok(r.results.every((item) => !('kind' in item)));
  // A page that never mentions the name asked about ("Madhu Priya") is dropped, however well it ranks.
  assert.ok(!r.results.some((item) => String(item.url).includes('pmindia.gov.in')));
});
await test('webSearch: pages on private addresses are never opened', async () => {
  const ddg = `<html><body><div class="result"><h2><a class="result__a" href="http://127.0.0.1:4374/secret">Local thing</a></h2><a class="result__snippet">local</a></div><div class="result"><h2><a class="result__a" href="http://192.168.1.5/admin">Router</a></h2><a class="result__snippet">router</a></div></body></html>`;
  reset((url) => (url.includes('html.duckduckgo.com') ? reply(ddg, 200, 'text/html') : defaultHandler(url)));
  const r = await web.webSearch({ query: 'local things', topic: 'general' });
  assert.equal(r.results.length, 2);
  assert.ok(r.results.every((item) => !item.excerpt));
  assert.ok(!calls.some((call) => call.url.includes('127.0.0.1') || call.url.includes('192.168.1.5')));
});
await test('webSearch: when nothing is found, a shorter version of the question is tried', async () => {
  let ddgCalls = 0;
  reset((url, init) => {
    if (url.includes('html.duckduckgo.com')) { ddgCalls += 1; return reply(/q=tell\+me\+about/.test(String(init.body)) || /Zzyzx\+Road\+history\+please/.test(String(init.body)) ? '<html><body></body></html>' : DDG_HTML, 200, 'text/html'); }
    return defaultHandler(url);
  });
  const r = await web.webSearch({ query: 'Zzyzx Road history please everything', topic: 'general' });
  assert.ok(r.results.length > 0, 'the shorter query should have found results');
  assert.ok(ddgCalls >= 2);
});
await test('play_music tool returns the song for the browser to start', async () => {
  const { executeTool, TOOL_DEFINITIONS } = await import('../src/tools.js');
  assert.ok(TOOL_DEFINITIONS.some((tool) => tool.name === 'play_music' && tool.clientOnly));
  const result = await executeTool('play_music', { query: '  latest   Bollywood hit songs ' });
  assert.deepEqual([result.success, result.query], [true, 'latest Bollywood hit songs']);
  await assert.rejects(() => executeTool('play_music', { query: ' ' }), /Tell me which song/);
});
await test('webSearch: falls back to Bing when DuckDuckGo is blocked', async () => {
  const bing = '<?xml version="1.0"?><rss><channel><item><title>Result One</title><link>https://www.example.org/one</link><description>First &amp; best</description></item></channel></rss>';
  reset((url) => (url.includes('duckduckgo') ? reply('<div class="anomaly-modal"></div>', 200, 'text/html') : url.includes('bing.com') ? reply(bing, 200, 'application/rss+xml') : defaultHandler(url)));
  const r = await web.webSearch({ query: 'anything', topic: 'general' });
  assert.equal(r.searched_with, 'Bing RSS');
  assert.equal(r.results[0].snippet, 'First & best');
  assert.equal(r.results[0].source, 'example.org');
});
await test('webSearch: a Tavily key is used first, and a bad key falls back safely', async () => {
  reset((url, init) => {
    if (url.includes('api.tavily.com')) return reply({ results: [{ title: 'Tavily hit', url: 'https://www.site.com/a', content: 'Body text', score: 0.9, published_date: new Date().toISOString() }] });
    return defaultHandler(url, init);
  });
  config.tavilyApiKey = 'tvly-test';
  const r = await web.webSearch({ query: 'something', topic: 'general' });
  assert.equal(r.searched_with, 'Tavily');
  assert.equal(calls[0].init.headers.Authorization, 'Bearer tvly-test');
  assert.deepEqual(JSON.parse(calls[0].init.body), { query: 'something', topic: 'general', max_results: 5, include_answer: false });
  assert.equal(r.results[0].source, 'site.com');
  reset((url) => (url.includes('api.tavily.com') ? reply({ detail: 'bad key' }, 401) : defaultHandler(url)));
  config.tavilyApiKey = 'tvly-bad';
  const r2 = await web.webSearch({ query: 'something else', topic: 'general' });
  assert.equal(r2.searched_with, 'DuckDuckGo');
});
await test('webSearch: reports a clear error when nothing can be reached', async () => {
  reset(() => { throw new TypeError('fetch failed'); });
  await assert.rejects(() => web.webSearch({ query: 'x', topic: 'general' }), (error) => error instanceof web.WebError && /couldn't reach any search service/.test(error.message));
  await assert.rejects(() => web.webSearch({ query: '   ', topic: 'general' }), /what to search for/);
});
await test('webSearch: reports "no results" without inventing any', async () => {
  reset((url) => (url.includes('duckduckgo') ? reply('<html></html>', 200, 'text/html') : reply('<rss><channel></channel></rss>', 200, 'application/rss+xml')));
  const r = await web.webSearch({ query: 'zzzz qqqq', topic: 'general' });
  assert.deepEqual(r.results, []);
  assert.match(r.note, /No results/);
});

// ---- weather and places ---------------------------------------------------------------------------
await test('getWeather: looks up a city and shapes the answer', async () => {
  reset();
  const w = await web.getWeather({ location: 'Delhi' });
  assert.equal(w.location, 'Delhi, NCT, India');
  assert.equal(w.current.condition, 'Overcast');
  assert.equal(w.current.temperature_c, 24.4);
  assert.equal(w.current.humidity_percent, 58);
  assert.equal(w.current.wind_kmh, 8);
  assert.equal(w.forecast.length, 3);
  assert.deepEqual(w.forecast[2], { date: '2026-11-20', condition: 'Light rain', max_c: 26, min_c: 18, rain_chance_percent: 60 });
  assert.match(calls.find((c) => c.url.startsWith('https://api.open-meteo.com/')).url, /latitude=28.6519.*longitude=77.2315/);
  const text = web.formatWeatherText(w);
  assert.match(text, /Weather in Delhi, NCT, India: Overcast, 24.4°C/);
  assert.match(text, /Tomorrow: Mainly clear, 16–28°C, rain chance 0%/);
});
await test('getWeather: a country/region hint picks the right city', async () => {
  reset();
  const w = await web.getWeather({ location: 'Delhi, United States' });
  assert.equal(w.location, 'Delhi, New York, United States');
  assert.match(calls.find((c) => c.url.startsWith('https://api.open-meteo.com/')).url, /latitude=42.2781/);
});
await test('getWeather: unknown place gives a clear error', async () => {
  reset((url) => (url.includes('geocoding') ? reply({ generationtime_ms: 0.2 }) : defaultHandler(url)));
  await assert.rejects(() => web.getWeather({ location: 'Qwertyville' }), /couldn't find a place called "Qwertyville"/);
});
await test('getWeather: no place uses the default location setting', async () => {
  reset();
  config.defaultLocation = 'Delhi';
  const w = await web.getWeather({ location: '' });
  assert.equal(w.location, 'Delhi, NCT, India');
  assert.ok(!('location_source' in w));
});
await test('getWeather: with no setting it uses the approximate IP location when run locally', async () => {
  reset();
  const w = await web.getWeather({ location: 'my location' });
  assert.equal(w.location, 'Mumbai, Maharashtra, India');
  assert.match(w.location_source, /approximate/);
  assert.match(calls.find((c) => c.url.startsWith('https://api.open-meteo.com/')).url, /latitude=19.07/);
  assert.match(web.formatWeatherText(w), /Location taken from this computer/);
});
await test('getWeather: when hosted online and no setting, it asks instead of guessing', async () => {
  reset();
  config.hosted = true;
  await assert.rejects(() => web.getWeather({ location: '' }), /Ask which city|APEX_DEFAULT_LOCATION/);
  assert.ok(!calls.some((c) => c.url.includes('ipwho.is')), 'must not use the server\'s own IP when hosted');
});
await test('getWeather: second IP service is used when the first fails', async () => {
  reset((url) => (url.includes('ipwho.is') ? reply('x', 500) : url.includes('ipapi.co') ? reply({ city: 'Pune', region: 'Maharashtra', country_name: 'India', latitude: 18.52, longitude: 73.85, timezone: 'Asia/Kolkata' }) : defaultHandler(url)));
  const p = await web.getMyLocation();
  assert.equal(p.location, 'Pune, Maharashtra, India');
  assert.equal(p.approximate, true);
});
await test('getWeather: weather service errors become readable errors', async () => {
  web.clearWeatherHistory();
  reset((url) => (url.startsWith('https://api.open-meteo.com/') || url.includes('api.met.no') || url.includes('wttr.in') ? reply('down', 500) : defaultHandler(url)));
  await assert.rejects(() => web.getWeather({ location: 'Delhi' }), /no weather service answered \(Open-Meteo returned HTTP 500; MET Norway returned HTTP 500; wttr\.in returned HTTP 500\)/);
});
await test('findPlace: returns candidates with country, coordinates and timezone', async () => {
  reset();
  const r = await web.findPlace({ query: 'Delhi' });
  assert.equal(r.places.length, 2);
  assert.deepEqual(r.places[0], { name: 'Delhi, NCT, India', region: 'NCT', country: 'India', latitude: 28.6519, longitude: 77.2315, timezone: 'Asia/Kolkata', population: 11034555 });
});

// ---- demo-mode phrases ----------------------------------------------------------------------------------
await test('detectLiveRequest: weather phrases', () => {
  assert.deepEqual(web.detectLiveRequest("What's the weather in Delhi today?"), { type: 'weather', location: 'Delhi' });
  assert.deepEqual(web.detectLiveRequest('weather in New York'), { type: 'weather', location: 'New York' });
  assert.deepEqual(web.detectLiveRequest('what is the weather like'), { type: 'weather', location: '' });
  assert.deepEqual(web.detectLiveRequest('weather forecast for tomorrow'), { type: 'weather', location: '' });
  assert.deepEqual(web.detectLiveRequest('How hot is the temperature in Chennai right now?'), { type: 'weather', location: 'Chennai' });
});
await test('detectLiveRequest: news phrases', () => {
  assert.deepEqual(web.detectLiveRequest('Tell the recent news about Nvidia'), { type: 'news', query: 'Nvidia' });
  assert.deepEqual(web.detectLiveRequest("what's the latest news today?"), { type: 'news', query: 'top headlines' });
  assert.deepEqual(web.detectLiveRequest('latest Nvidia news'), { type: 'news', query: 'Nvidia' });
  assert.deepEqual(web.detectLiveRequest('any news'), { type: 'news', query: 'top headlines' });
});
await test('detectLiveRequest: leaves other commands alone', () => {
  for (const text of ['Add a task to check the weather', 'Remind me to read the news in 10 minutes', 'Save a note called News with content: hi', 'Calculate (12 + 8) / 4', 'play Despacito', 'help', '']) {
    assert.equal(web.detectLiveRequest(text), null, text);
  }
});

// ---- tools and the full assistant loop --------------------------------------------------------------------
const { executeTool, TOOL_DEFINITIONS } = await import('../src/tools.js');
const assistant = await import('../src/assistant.js');

await test('tools: the four new tools are registered with valid schemas', () => {
  for (const name of ['web_search', 'get_weather', 'find_place', 'get_my_location']) {
    const tool = TOOL_DEFINITIONS.find((t) => t.name === name);
    assert.ok(tool, name);
    assert.equal(tool.parameters.type, 'object');
    assert.equal(tool.parameters.additionalProperties, false);
    for (const key of Object.keys(tool.parameters.properties)) assert.ok(tool.parameters.required.includes(key), `${name}.${key} must be required`);
  }
  assert.equal(new Set(TOOL_DEFINITIONS.map((t) => t.name)).size, TOOL_DEFINITIONS.length, 'tool names must be unique');
});
await test('tools: executeTool runs each new tool', async () => {
  reset();
  assert.equal((await executeTool('web_search', { query: 'Nvidia', topic: 'news', time_range: 'week' })).results.length, 3);
  assert.equal((await executeTool('get_weather', { location: 'Delhi' })).current.condition, 'Overcast');
  assert.equal((await executeTool('find_place', { query: 'Delhi' })).places.length, 2);
  assert.equal((await executeTool('get_my_location', {})).location, 'Mumbai, Maharashtra, India');
});

const completion = (message) => reply({ choices: [{ message }] });
const toolCall = (id, name, args) => ({ role: 'assistant', content: null, tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] });
const groqBodies = () => calls.filter((c) => c.url.includes('api.groq.com')).map((c) => JSON.parse(c.init.body));

await test('assistant: searches, feeds the results back, and answers (and drops an old refusal)', async () => {
  let step = 0;
  reset((url, init) => {
    if (!url.includes('api.groq.com')) return defaultHandler(url, init);
    step += 1;
    return step === 1 ? completion(toolCall('call_1', 'web_search', { query: 'Nvidia', topic: 'news', time_range: 'week' }))
      : completion({ role: 'assistant', content: 'Nvidia posted record revenue, per Reuters, about 3 hours ago.' });
  });
  const result = await assistant.chat({
    messages: [
      { role: 'user', content: 'Tell the recent news about Nvidia' },
      { role: 'assistant', content: 'I’m not able to pull live news updates, so I can’t give you the latest about Nvidia. You can check a news site.' },
      { role: 'user', content: 'Tell the recent news about Nvidia' },
    ],
    settings: {},
  });
  assert.equal(result.text, 'Nvidia posted record revenue, per Reuters, about 3 hours ago.');
  assert.deepEqual(result.toolsUsed, ['web_search']);
  assert.equal(result.mode, 'live');
  const [first, second] = groqBodies();
  assert.ok(first.tools.some((t) => t.function.name === 'web_search'));
  assert.equal(first.tool_choice, 'auto');
  assert.match(first.messages[0].content, /Right now it is .*\(India time\)/);
  assert.match(first.messages[0].content, /LIVE INFORMATION/);
  assert.ok(!first.messages.some((m) => m.role === 'assistant' && /not able to pull live news/.test(m.content || '')), 'the old refusal must not reach the model');
  const toolMessage = second.messages.find((m) => m.role === 'tool');
  assert.equal(toolMessage.tool_call_id, 'call_1');
  assert.match(toolMessage.content, /Nvidia posts record revenue/);
});
await test('assistant: instructions know the team and the school, and do not frame APEX as an exhibition helper', async () => {
  reset((url) => (url.includes('api.groq.com') ? completion({ role: 'assistant', content: 'Hi! Nice to hear from you.' }) : defaultHandler(url)));
  await assistant.chat({ messages: [{ role: 'user', content: 'who built you?' }], settings: {} });
  const prompt = groqBodies()[0].messages[0].content;
  for (const wanted of ['Krish', 'Web App Developer', 'Amit', 'Product Manager', 'Mifzal', 'Hardware Builder', 'Varenyam', 'Electrical Worker', 'Shlok', 'Web App and Hardware Tester',
    'Madhu Priya is the Founder and Director', 'Gyan Bharti World School', 'Romit Kumar', 'Atri', 'play_music']) assert.ok(prompt.includes(wanted), `the instructions miss: ${wanted}`);
  assert.match(prompt, /Do NOT steer conversations towards a science exhibition/);
  assert.doesNotMatch(prompt, /user is building a school science-exhibition assistant/);
  assert.match(prompt, /Never say that OpenAI/);
  assert.match(prompt, /mention him ONLY when the user asks/);
  assert.match(prompt, /Talk about Madhu Priya ONLY when the user asks about her/);
  assert.match(prompt, /do NOT mention the school/);
  assert.doesNotMatch(prompt, /70505|wheelchair/);
  assert.doesNotMatch(prompt, /built by a student team at Gyan Bharti/);
});
await test('assistant: play_music is handed to the browser as an action, and old "I can\'t play music" replies are dropped', async () => {
  let step = 0;
  reset((url) => {
    if (!url.includes('api.groq.com')) return defaultHandler(url);
    step += 1;
    return step === 1 ? completion(toolCall('m1', 'play_music', { query: 'latest Bollywood hit songs' })) : completion({ role: 'assistant', content: 'Playing some Bollywood hits for you.' });
  });
  const result = await assistant.chat({
    messages: [
      { role: 'user', content: 'play any Bollywood music' },
      { role: 'assistant', content: 'I’m sorry, I can’t play music, but I can help you look up a Bollywood track.' },
      { role: 'user', content: 'You can play music, just play any Bollywood music' },
    ],
    settings: {},
  });
  assert.deepEqual(result.toolsUsed, ['play_music']);
  assert.deepEqual(result.actions, [{ type: 'play_music', query: 'latest Bollywood hit songs' }]);
  const [first] = groqBodies();
  assert.ok(first.tools.some((t) => t.function.name === 'play_music'));
  assert.ok(!first.messages.some((m) => m.role === 'assistant' && /can.t play music/.test(m.content || '')), 'the old music refusal must not reach the model');
});
await test('transcribe: a looping "hello hello hello ..." is collapsed, real repeats and normal speech are kept', async () => {
  const { collapseRepeats, cleanResult } = await import('../src/transcribe.js');
  assert.equal(collapseRepeats('Hello, hello, hello, hello, hello, hello, hello, hello'), 'Hello,');
  assert.equal(collapseRepeats('Hello hello hello'), 'Hello hello hello');
  assert.equal(collapseRepeats('what is the weather in Delhi today'), 'what is the weather in Delhi today');
  assert.equal(collapseRepeats('you are you are you are you are you are you are good'), 'you are good');
  assert.equal(cleanResult({ language: 'english', text: 'ok', segments: [{ text: 'play music play music play music play music play music play music', avg_logprob: -0.3, no_speech_prob: 0.01, compression_ratio: 1.2 }] }).text, 'play music');
});
await test('assistant: a failing search is reported to the model, not thrown', async () => {
  let step = 0;
  web.clearWeatherHistory();
  reset((url, init) => {
    if (url.includes('api.groq.com')) { step += 1; return step === 1 ? completion(toolCall('c1', 'get_weather', { location: 'Delhi' })) : completion({ role: 'assistant', content: 'The weather service is down right now.' }); }
    if (url.startsWith('https://api.open-meteo.com/') || url.includes('api.met.no') || url.includes('wttr.in')) return reply('down', 500);
    return defaultHandler(url, init);
  });
  const result = await assistant.chat({ messages: [{ role: 'user', content: 'weather in Delhi' }], settings: {} });
  assert.equal(result.text, 'The weather service is down right now.');
  assert.deepEqual(result.toolsUsed, [], 'a failed tool must not be listed as used');
  assert.match(groqBodies()[1].messages.find((m) => m.role === 'tool').content, /no weather service answered/);
});
await test('assistant: a model that keeps calling tools is stopped and made to answer', async () => {
  reset((url, init) => {
    if (!url.includes('api.groq.com')) return defaultHandler(url, init);
    const body = JSON.parse(init.body);
    return !body.tools ? completion({ role: 'assistant', content: 'Here is what I found.' }) : completion(toolCall(`c${calls.length}`, 'web_search', { query: 'loop', topic: 'general', time_range: 'any' }));
  });
  const result = await assistant.chat({ messages: [{ role: 'user', content: 'keep searching' }], settings: {} });
  assert.equal(result.text, 'Here is what I found.');
  const bodies = groqBodies();
  assert.equal(bodies.length, 4); // the tool loop is capped at 4 rounds to save Groq tokens
  assert.equal(bodies.at(-1).tools, undefined, 'the last round sends no tools');
  assert.ok(bodies.at(-1).messages.every((m) => m.role !== 'tool' && !m.tool_calls), 'tool results are folded into plain text');
  assert.match(bodies.at(-1).messages.at(-1).content, /Do not call any tool/);
});
await test('assistant: demo mode (no AI key) answers weather and news by itself', async () => {
  reset();
  const saved = config.apiKey;
  config.apiKey = '';
  try {
    const weather = await assistant.chat({ messages: [{ role: 'user', content: "What's the weather in Delhi today?" }], settings: {} });
    assert.equal(weather.mode, 'local', 'weather is answered directly, with or without an AI key');
    assert.deepEqual(weather.toolsUsed, ['get_weather']);
    assert.match(weather.text, /Weather in Delhi, NCT, India: Overcast/);
    const news = await assistant.chat({ messages: [{ role: 'user', content: 'Tell the recent news about Nvidia' }], settings: {} });
    assert.deepEqual(news.toolsUsed, ['web_search']);
    assert.match(news.text, /1\. Nvidia posts record revenue & lifts outlook — Reuters · 3 h ago/);
    reset((url) => { throw new TypeError('fetch failed'); });
    const offline = await assistant.chat({ messages: [{ role: 'user', content: 'latest news' }], settings: {} });
    assert.match(offline.text, /I couldn't get that information: I couldn't reach any search service/);
    const calc = await assistant.chat({ messages: [{ role: 'user', content: 'Calculate (12 + 8) / 4' }], settings: {} });
    assert.match(calc.text, /= 5/, 'the old demo commands must still work');
  } finally { config.apiKey = saved; }
});

// ---- 1.8.6: search before answering, famous names, current office holders ----------------------------------------
const BIHAR_FEED = googleFeed([
  { id: 'B1', title: 'Samrat Choudhary takes oath as Bihar CM, first BJP leader to hold post - Scroll.in', source: 'Scroll.in', date: hoursAgo(24 * 20) },
  { id: 'B2', title: 'Bihar Chief Minister Samrat Choudhary reviews flood preparedness - The Hindu', source: 'The Hindu', date: hoursAgo(30) },
]);
const wikidataReply = (items) => ({ search: items });
await test('needsLiveGrounding: office holders, "current/latest", names and bare names are searched; chit-chat is not', () => {
  for (const q of ['Who is the current chief minister of Bihar', 'who is the chief minister of bihar?', 'Techno Gamerz', 'yash actor', 'Yash Actor', 'tell me about Yash',
    'do you know Techno Gamerz', 'who is the prime minister of India', 'latest iPhone', 'बिहार के मुख्यमंत्री कौन हैं', 'Who is the CEO of Google', 'Elvish Yadav', 'search for Mr Beast']) assert.ok(web.needsLiveGrounding(q), q);
  for (const q of ['hi', 'hello apex', 'how are you', 'what is photosynthesis', 'play tumhi ho', 'set a reminder at 5', "what's the weather in Delhi", 'who made you', 'who are you',
    'tell me a joke', '2+2', 'thank you', 'change your voice to male', 'who is Madhu Priya', 'open the tasks', 'explain gravity', 'good morning', 'I am bored']) assert.ok(!web.needsLiveGrounding(q), q);
});
await test('helpers: nameOnly, newsWords, isCurrentFactQuery', () => {
  assert.equal(web.nameOnly('Yash actor'), 'Yash');
  assert.equal(web.nameOnly('who is Techno Gamerz youtuber'), 'Techno Gamerz');
  assert.equal(web.newsWords('who is the current chief minister of Bihar'), 'chief minister of Bihar');
  assert.ok(web.isCurrentFactQuery('who is the chief minister of Bihar'));
  assert.ok(web.isCurrentFactQuery('current captain of India'));
  assert.ok(!web.isCurrentFactQuery('what is photosynthesis'));
  assert.ok(web.looksLikeEntity('yash actor') && web.looksLikeEntity('techno gamerz youtuber'));
  assert.ok(!web.looksLikeEntity('how do planes fly'));
});
await test('webSearch: the newest headlines come first for "current chief minister" and carry a freshness note', async () => {
  reset((url) => {
    if (url.includes('news.google.com')) return reply(BIHAR_FEED, 200, 'application/rss+xml');
    if (url.includes('wikipedia.org')) return reply({ query: { pages: [{ index: 1, title: 'Chief Minister of Bihar', extract: 'The Chief Minister of Bihar is the head of government of the Indian state of Bihar.', fullurl: 'https://en.wikipedia.org/wiki/Chief_Minister_of_Bihar' }] } });
    if (url.includes('wikidata.org')) return reply(wikidataReply([]));
    if (url.includes('html.duckduckgo.com')) return reply(DDG_HTML, 200, 'text/html');
    return reply('nope', 404);
  });
  const r = await web.webSearch({ query: 'who is the current chief minister of Bihar', topic: 'general' });
  assert.equal(r.results[0].newest, true);
  assert.match(r.results[0].title, /Samrat Choudhary/);
  assert.match(r.freshness_note, /newer than your own memory/);
  assert.match(r.searched_with, /^Google News \(latest\)/);
  const newsCall = calls.find((c) => c.url.includes('news.google.com'));
  assert.match(decodeURIComponent(newsCall.url), /chief minister of Bihar when:30d/);
});
await test('webSearch: a famous name is recognised through Wikidata even when Wikipedia and the engines find nothing', async () => {
  reset((url) => {
    if (url.includes('wikidata.org')) return reply(wikidataReply([{ id: 'Q1', label: 'Techno Gamerz', description: 'Indian YouTuber', concepturi: 'http://www.wikidata.org/entity/Q1' }]));
    if (url.includes('wikipedia.org')) return reply({ query: { pages: [] } });
    return reply('blocked', 403);
  });
  const r = await web.webSearch({ query: 'Techno Gamerz', topic: 'general' });
  assert.match(r.searched_with, /Wikidata/);
  assert.match(r.results[0].title, /Techno Gamerz — Indian YouTuber/);
  const wd = calls.find((c) => c.url.includes('wikidata.org'));
  assert.match(wd.url, /wbsearchentities/);
});
await test('webSearch: "yash actor" searches Wikidata with the name only', async () => {
  reset((url) => {
    if (url.includes('wikidata.org')) return reply(wikidataReply([{ id: 'Q2', label: 'Yash', description: 'Indian actor', concepturi: 'http://www.wikidata.org/entity/Q2' }]));
    return reply('blocked', 403);
  });
  const r = await web.webSearch({ query: 'yash actor', topic: 'general' });
  assert.match(r.results[0].title, /Yash — Indian actor/);
  assert.match(decodeURIComponent(calls.find((c) => c.url.includes('wikidata.org')).url), /search=yash&/i);
});
await test('parseDdgLite and parseMojeek read result pages', () => {
  const lite = `<table><tr><td><a rel="nofollow" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org%2Fa" class='result-link'>Example A</a></td></tr><tr><td class='result-snippet'>About A &amp; more</td></tr></table>`;
  const a = web.parseDdgLite(lite, 5);
  assert.equal(a.length, 1);
  assert.equal(a[0].url, 'https://example.org/a');
  assert.equal(a[0].snippet, 'About A & more');
  const moj = `<ul class="results-standard"><li><h2><a class="title" href="https://example.net/x">Example &amp; X</a></h2><p class="s">Short text here</p></li></ul>`;
  const b = web.parseMojeek(moj, 5);
  assert.equal(b.length, 1);
  assert.equal(b[0].title, 'Example & X');
  assert.equal(b[0].url, 'https://example.net/x');
});
await test('webSearch: when DuckDuckGo blocks, the next engines are tried (Lite, Bing, Mojeek)', async () => {
  reset((url) => {
    if (url.includes('mojeek.com')) return reply(`<li><a class="title" href="https://example.net/ok">Found it</a><p class="s">Text</p></li>`, 200, 'text/html');
    return reply('blocked', 403);
  });
  const r = await web.webSearch({ query: 'some obscure topic words', topic: 'general' });
  assert.match(r.searched_with, /Mojeek/);
  assert.equal(r.results[0].title, 'Found it');
});
await test('assistant: a "current chief minister" question is searched on the server BEFORE the model answers', async () => {
  reset((url) => {
    if (url.includes('api.groq.com')) return reply({ choices: [{ message: { role: 'assistant', content: 'Samrat Choudhary has been Bihar\'s chief minister since April 2026.' } }] });
    if (url.includes('news.google.com')) return reply(BIHAR_FEED, 200, 'application/rss+xml');
    if (url.includes('html.duckduckgo.com')) return reply(DDG_HTML, 200, 'text/html');
    if (url.includes('wikipedia.org')) return reply({ query: { pages: [] } });
    if (url.includes('wikidata.org')) return reply(wikidataReply([]));
    return reply('nope', 404);
  });
  const out = await assistant.chat({ messages: [{ role: 'user', content: 'Who is the current chief minister of Bihar?' }], settings: {} });
  assert.match(out.text, /Samrat Choudhary/);
  assert.ok(out.toolsUsed.includes('web_search'));
  const [first] = groqBodies();
  const system = first.messages.filter((m) => m.role === 'system');
  assert.equal(system.length, 2, 'the search results travel as a second system message');
  assert.match(system[1].content, /LIVE SEARCH RESULTS/);
  assert.match(system[1].content, /\[NEWEST\] Samrat Choudhary takes oath as Bihar CM/);
  assert.match(system[1].content, /NEWER than your training data/);
});
await test('assistant: if that search fails, the model is told to say so and not answer from memory', async () => {
  reset((url) => {
    if (url.includes('api.groq.com')) return reply({ choices: [{ message: { role: 'assistant', content: 'I could not look that up right now.' } }] });
    throw new TypeError('fetch failed');
  });
  await assistant.chat({ messages: [{ role: 'user', content: 'Who is the prime minister of India?' }], settings: {} });
  const system = groqBodies().filter((b) => b.model !== 'groq/compound-mini')[0].messages.filter((m) => m.role === 'system');
  assert.match(system[1].content, /search for the user's last message could not run/);
  assert.match(system[1].content, /do not answer from memory/);
});
await test('assistant: normal chat is NOT searched (no extra system message, no delay)', async () => {
  reset((url) => (url.includes('api.groq.com') ? reply({ choices: [{ message: { role: 'assistant', content: 'Doing great!' } }] }) : reply('nope', 404)));
  await assistant.chat({ messages: [{ role: 'user', content: 'how are you today' }], settings: {} });
  assert.equal(groqBodies()[0].messages.filter((m) => m.role === 'system').length, 1);
  assert.equal(calls.filter((c) => !c.url.includes('api.groq.com')).length, 0);
});

// ---- 1.8.7: engines asked together, Bing/Yahoo pages, YouTube channel, news mentions, Groq fall-back, Search test ----------------
const b64u = (text) => Buffer.from(text).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const BING_HTML = `<html><body><ol id="b_results">
<li class="b_algo" data-id><h2><a href="https://www.bing.com/ck/a?!&&p=abc&u=a1${b64u('https://www.sportskeeda.com/youtube/who-is-techno-gamerz')}&ntb=1">Who is Techno Gamerz? Age, real name &amp; more</a></h2><div class="b_caption"><p class="b_lineclamp2">Techno Gamerz is an Indian gaming YouTuber, real name Ujjwal Chaurasia.</p></div></li>
<li class="b_algo"><h2><a href="https://www.redbull.com/in-en/athlete/ujjwal-chaurasia-techno-gamerz">Ujjwal Techno Gamerz Chaurasia | Red Bull</a></h2><div class="b_caption"><p>Gamer profile.</p></div></li>
</ol></body></html>`;
const YAHOO_HTML = `<html><body><div class="dd algo algo-sr relsrch"><div class="compTitle"><h3 class="title"><a href="https://r.search.yahoo.com/_ylt=Aw/RV=2/RE=1/RO=10/RU=${encodeURIComponent('https://afkgaming.com/gaming/general/who-is-techno-gamerz')}/RK=2/RS=zz-"><span>afkgaming.com › gaming › general</span>Who Is Techno Gamerz?</a></h3></div><div class="compText aAbs"><p><span class="fc-falcon">Techno Gamerz is an Indian YouTuber known for GTA 5.</span></p></div></div></body></html>`;
await test('parseBingHtml decodes Bing redirect links and reads titles and snippets', () => {
  assert.equal(web.bingTarget(`https://www.bing.com/ck/a?!&&p=1&u=a1${b64u('https://example.org/x?y=1')}&ntb=1`), 'https://example.org/x?y=1');
  assert.equal(web.bingTarget('https://example.net/direct'), 'https://example.net/direct');
  const items = web.parseBingHtml(BING_HTML, 5);
  assert.equal(items.length, 2);
  assert.equal(items[0].url, 'https://www.sportskeeda.com/youtube/who-is-techno-gamerz');
  assert.equal(items[0].title, 'Who is Techno Gamerz? Age, real name & more');
  assert.match(items[0].snippet, /Ujjwal Chaurasia/);
  assert.equal(items[1].source, 'redbull.com');
});
await test('parseYahooHtml decodes Yahoo redirect links and removes the site prefix from the title', () => {
  const items = web.parseYahooHtml(YAHOO_HTML, 5);
  assert.equal(items.length, 1);
  assert.equal(items[0].url, 'https://afkgaming.com/gaming/general/who-is-techno-gamerz');
  assert.equal(items[0].title, 'Who Is Techno Gamerz?');
  assert.match(items[0].snippet, /GTA 5/);
});
await test('webSearch: every engine is asked at once and the results are mixed (no duplicates)', async () => {
  reset((url) => {
    if (url.includes('html.duckduckgo.com')) return reply(DDG_HTML, 200, 'text/html');
    if (url.includes('bing.com/search')) return reply(BING_HTML, 200, 'text/html');
    if (url.includes('search.yahoo.com')) return reply(YAHOO_HTML, 200, 'text/html');
    return reply('blocked', 403);
  });
  const r = await web.webSearch({ query: 'some gaming channel facts', topic: 'general', maxResults: 6 });
  assert.match(r.searched_with, /DuckDuckGo/);
  assert.match(r.searched_with, /Bing/);
  assert.match(r.searched_with, /Yahoo/);
  const urls = r.results.map((item) => item.url);
  assert.equal(new Set(urls).size, urls.length);
  for (const host of ['duckduckgo', 'bing.com/search', 'search.yahoo', 'lite.duckduckgo', 'mojeek']) assert.ok(calls.some((c) => c.url.includes(host)), host);
});
await test('webSearch: a blocked or hanging engine does not stop the others', async () => {
  reset((url) => {
    if (url.includes('html.duckduckgo.com')) return reply('<div class="anomaly-modal"></div>', 202, 'text/html');
    if (url.includes('search.yahoo.com')) throw new TypeError('fetch failed');
    if (url.includes('bing.com/search')) return reply(BING_HTML, 200, 'text/html');
    return reply('nope', 404);
  });
  const r = await web.webSearch({ query: 'anything at all here', topic: 'general' });
  assert.equal(r.searched_with, 'Bing');
  assert.equal(r.results.length, 2);
});
await test('webSearch: a name Wikipedia does not know is looked up as a YouTube channel (and remembered)', async () => {
  config.youtubeApiKeys = ['yt-test-key'];
  const handlerYt = (url) => {
    if (url.includes('googleapis.com/youtube/v3/search')) return reply({ items: [{ id: { channelId: 'UC1' }, snippet: { channelId: 'UC1', title: 'Techno Gamerz' } }, { id: { channelId: 'UC2' }, snippet: { channelId: 'UC2', title: 'Totally Other Channel' } }] });
    if (url.includes('googleapis.com/youtube/v3/channels')) return reply({ items: [
      { id: 'UC1', snippet: { title: 'Techno Gamerz', description: 'GTA 5 and gaming videos in Hindi.', country: 'IN', publishedAt: '2014-05-01T00:00:00Z' }, statistics: { subscriberCount: '45000000', videoCount: '900' } },
      { id: 'UC2', snippet: { title: 'Totally Other Channel', description: 'x' }, statistics: { subscriberCount: '10', videoCount: '1' } }] });
    if (url.includes('wikipedia.org')) return reply({ query: { pages: [] } });
    return reply('blocked', 403);
  };
  reset(handlerYt);
  config.youtubeApiKeys = ['yt-test-key'];
  const r = await web.webSearch({ query: 'Who is Techno gamerz', topic: 'general' });
  assert.match(r.searched_with, /YouTube/);
  assert.match(r.results[0].title, /Techno Gamerz \(YouTube channel\)/);
  assert.match(r.results[0].snippet, /4\.5 crore subscribers/);
  assert.ok(!r.results.some((item) => /Totally Other/.test(item.title)), 'only the channel whose name matches is kept');
  const ytCalls = calls.filter((c) => c.url.includes('googleapis.com/youtube')).length;
  assert.equal(ytCalls, 2);
  calls.length = 0;
  await web.webSearch({ query: 'Techno gamerz youtuber', topic: 'general' });
  assert.equal(calls.filter((c) => c.url.includes('googleapis.com/youtube')).length, 0, 'the channel is remembered: no new YouTube points spent');
  config.youtubeApiKeys = [];
});
await test('webSearch: YouTube is NOT asked when Wikipedia already knows the name', async () => {
  reset((url) => {
    if (url.includes('wikipedia.org')) return reply({ query: { pages: [{ index: 1, title: 'Yash (actor)', extract: 'Naveen Kumar Gowda, known as Yash, is an Indian actor.', fullurl: 'https://en.wikipedia.org/wiki/Yash_(actor)' }] } });
    return reply('nope', 404);
  });
  config.youtubeApiKeys = ['yt-test-key'];
  const r = await web.webSearch({ query: 'yash actor', topic: 'general' });
  assert.match(r.results[0].title, /Yash \(actor\)/);
  assert.equal(calls.filter((c) => c.url.includes('googleapis.com/youtube')).length, 0);
  config.youtubeApiKeys = [];
});
await test('webSearch: news headlines that mention a name are added (marked as headlines) for people questions', async () => {
  const feed = googleFeed([{ id: 'T1', title: 'Techno Gamerz becomes first Asian gamer to hit 50M YouTube subscribers - Outlook Respawn', source: 'Outlook Respawn', date: hoursAgo(24 * 200) }]);
  reset((url) => (url.includes('news.google.com') ? reply(feed, 200, 'application/rss+xml') : reply('blocked', 403)));
  const r = await web.webSearch({ query: 'Techno Gamerz', topic: 'general' });
  assert.match(r.results[0].title, /first Asian gamer/);
  assert.equal(r.results[0].headline, true);
  assert.match(decodeURIComponent(calls.find((c) => c.url.includes('news.google.com')).url), /"Techno Gamerz"/);
  const text = web.groundingText(r);
  assert.match(text, /\[news headline\]/);
});
await test('webSearch: when every free source is empty, Groq\'s own web search is the last resort', async () => {
  reset((url, init) => {
    if (url.includes('api.groq.com')) return reply({ choices: [{ message: { role: 'assistant', content: 'Techno Gamerz is Ujjwal Chaurasia, an Indian gaming YouTuber.', executed_tools: [{ type: 'search', search_results: { results: [{ title: 'Techno Gamerz - Wikipedia-like page', url: 'https://example.org/tg', content: 'Indian YouTuber.' }] } }] } }] });
    return reply('blocked', 403);
  });
  const r = await web.webSearch({ query: 'some channel nobody indexes', topic: 'general' });
  assert.equal(r.searched_with, 'Groq web search');
  assert.match(r.results[0].snippet, /Ujjwal Chaurasia/);
  assert.equal(r.results[1].url, 'https://example.org/tg');
  const body = JSON.parse(calls.find((c) => c.url.includes('api.groq.com')).init.body);
  assert.equal(body.model, 'groq/compound-mini');
});
await test('webSearch: Groq is not used when the free engines already found something', async () => {
  reset();
  await web.webSearch({ query: 'plain topic words', topic: 'general' });
  assert.ok(!calls.some((c) => c.url.includes('api.groq.com')));
});
await test('diagnoseSearch reports each source separately', async () => {
  reset((url) => {
    if (url.includes('bing.com/search')) return reply(BING_HTML, 200, 'text/html');
    if (url.includes('wikipedia.org')) throw new TypeError('fetch failed');
    return reply('blocked', 403);
  });
  const rows = await web.diagnoseSearch('Techno Gamerz');
  const bing = rows.find((row) => row.source === 'Bing');
  assert.ok(bing.ok && bing.count === 2 && /Techno Gamerz/.test(bing.first));
  const wiki = rows.find((row) => row.source === 'Wikipedia');
  assert.equal(wiki.ok, false);
  assert.match(wiki.error, /could not connect/);
  assert.ok(rows.some((row) => row.source === 'Yahoo'));
  assert.ok(!rows.some((row) => /Groq/.test(row.source)), 'Groq is only tried with deep=true');
});
await test('assistant: with nothing found, a plain "who is <name>" may use general knowledge (labelled); an office question may not', async () => {
  reset((url, init) => (url.includes('api.groq.com') ? (String(init?.body).includes('groq/compound') ? reply('no', 404) : reply({ choices: [{ message: { role: 'assistant', content: 'ok' } }] })) : reply('blocked', 403)));
  await assistant.chat({ messages: [{ role: 'user', content: 'Who is Techno gamerz' }], settings: {} });
  const sys = groqBodies().filter((b) => b.model !== 'groq/compound-mini').pop().messages.filter((m) => m.role === 'system');
  assert.match(sys[1].content, /You may say what you already know/);
  assert.match(sys[1].content, /never invent details/);
  reset((url, init) => (url.includes('api.groq.com') ? (String(init?.body).includes('groq/compound') ? reply('no', 404) : reply({ choices: [{ message: { role: 'assistant', content: 'ok' } }] })) : reply('blocked', 403)));
  await assistant.chat({ messages: [{ role: 'user', content: 'Who is the current chief minister of Bihar' }], settings: {} });
  const sys2 = groqBodies().filter((b) => b.model !== 'groq/compound-mini').pop().messages.filter((m) => m.role === 'system');
  assert.match(sys2[1].content, /do not answer from memory about who currently holds an office/);
});

await test('Wikipedia and Wikidata get a descriptive User-Agent; other sites keep the browser one', async () => {
  const seen = {};
  reset((url, init) => { const host = new URL(url).hostname; seen[host] = init?.headers || {}; return reply({ query: { pages: [] }, search: [] }); });
  await web.webSearch({ query: 'who is Madhu Priya', topic: 'general' });
  assert.match(seen['en.wikipedia.org']['User-Agent'], /^APEX-Studio\//);
  assert.match(seen['en.wikipedia.org']['Api-User-Agent'], /^APEX-Studio\//);
  assert.match(seen['www.wikidata.org']['User-Agent'], /^APEX-Studio\//);
  assert.match(seen['www.bing.com']['User-Agent'], /^Mozilla/);
});
await test('Wikipedia HTTP 429 is retried once after a short wait', async () => {
  let hits = 0;
  reset((url) => {
    if (url.includes('wikipedia.org/w/api.php')) { hits += 1; return hits === 1 ? reply('slow down', 429) : reply({ query: { pages: [{ pageid: 1, title: 'Yash (actor)', index: 1, extract: 'Naveen Kumar Gowda, known as Yash, is an Indian actor.', fullurl: 'https://en.wikipedia.org/wiki/Yash_(actor)' }] } }); }
    return reply('blocked', 403);
  });
  const r = await web.webSearch({ query: 'Yash Actor', topic: 'general' });
  assert.equal(hits, 2);
  assert.match(r.results[0].title, /Yash \(actor\)/);
});
await test('relevantTo keeps pages that mention the name and drops the rest (Gamers/Gamerz count as the same word)', () => {
  const list = [
    { title: 'Yahoo Mail | Email with smart features', snippet: 'Get the Yahoo Mail app', url: 'https://mail.yahoo.com' },
    { title: 'Yash (actor) - Wikipedia', snippet: 'Indian actor', url: 'https://en.wikipedia.org/wiki/Yash' },
    { title: 'Techno Gamers channel', snippet: '', url: 'https://youtube.com/x' },
  ];
  assert.deepEqual(web.relevantTo('Yash Actor', list).map((item) => item.title), ['Yash (actor) - Wikipedia']);
  assert.equal(web.relevantTo('Techno Gamerz', list).length, 1);
  assert.equal(web.relevantTo('Who is the current chief minister of Bihar', list).length, 3, 'office questions are not filtered');
});
await test('DuckDuckGo instant answer is used as an encyclopedia source when Wikipedia is unavailable', async () => {
  reset((url) => {
    if (url.includes('wikipedia.org') || url.includes('wikidata.org')) return reply('too many requests', 429);
    if (url.includes('api.duckduckgo.com')) return reply({ Heading: 'Yash (actor)', AbstractText: 'Naveen Kumar Gowda, known as Yash, is an Indian actor who works in Kannada films.', AbstractSource: 'Wikipedia', AbstractURL: 'https://en.wikipedia.org/wiki/Yash_(actor)', RelatedTopics: [] });
    return reply('blocked', 403);
  });
  const r = await web.webSearch({ query: 'Yash Actor', topic: 'general' });
  assert.match(r.searched_with, /DuckDuckGo summary/);
  assert.match(r.results[0].snippet, /Kannada/);
});
await test('YouTube channel match is strict, and skipped for actors and singers', async () => {
  config.youtubeApiKeys = ['yt-key'];
  const ytHandler = (url) => {
    if (url.includes('youtube/v3/search')) return reply({ items: [{ id: { channelId: 'C1' } }, { id: { channelId: 'C2' } }] });
    if (url.includes('youtube/v3/channels')) return reply({ items: [{ id: 'C1', snippet: { title: 'Lil yash', description: '' }, statistics: { subscriberCount: '10' } }, { id: 'C2', snippet: { title: 'Yash Gaming', description: '' }, statistics: { subscriberCount: '5000' } }] });
    return reply('blocked', 403);
  };
  reset(ytHandler);
  const loose = await web.youtubeChannelProvider({ query: 'Yash Gamerz Unique' });
  assert.equal(loose.length, 0, 'unrelated channel names do not match');
  reset(ytHandler);
  const short = await web.youtubeChannelProvider({ query: 'Yash' });
  assert.deepEqual(short.map((item) => item.title), ['Yash Gaming (YouTube channel)'], '"Lil yash" is too different from "Yash"');
  reset(ytHandler);
  await web.webSearch({ query: 'Zorblax Actor', topic: 'general' }).catch(() => {});
  assert.ok(!calls.some((call) => call.url.includes('youtube/v3')), 'no YouTube lookup for an actor');
  config.youtubeApiKeys = [];
});

await test('latency: a search engine that never answers does not hold the answer back', async () => {
  reset((url) => {
    if (url.includes('duckduckgo.com') || url.includes('yahoo.com') || url.includes('mojeek.com')) return new Promise(() => {});
    if (url.includes('bing.com/search') && url.includes('format=rss')) return reply('<rss><channel><item><title>Zorblax Fact</title><link>https://example.com/z</link><description>Zorblax is a thing</description></item></channel></rss>', 200, 'application/rss+xml');
    return reply('blocked', 403);
  });
  const started = Date.now();
  const r = await web.webSearch({ query: 'Zorblax fact', topic: 'general' });
  const took = Date.now() - started;
  assert.ok(r.results.length >= 1, 'the fast engine result is used');
  assert.ok(took < 3000, `took ${took} ms`);
});

globalThis.fetch = realFetch;
console.log(`\n${passed} passed, ${failed} failed.`);
fs.rmSync(tmpDir, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
