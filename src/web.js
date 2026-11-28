// Live information for APEX: web search, news, weather and places.
//
// Everything here runs on the Node.js backend (never in the browser or on the ESP32), uses no npm packages,
// and works WITHOUT any extra key:
//   - News:    Google News RSS (top stories, or a search)
//   - Weather: Open-Meteo (free, no key)
//   - Places:  Open-Meteo geocoding (free, no key)
//   - Search:  DuckDuckGo, then Bing, as free fallbacks; Wikipedia is added for "who/what is ..." style questions,
//              and the top pages are read for a short excerpt so the assistant has real facts to answer from
// An optional TAVILY_API_KEY (free tier) is tried first for web search and makes it more reliable.
import dns from 'node:dns/promises';
import net from 'node:net';
import { config } from './config.js';

export class WebError extends Error {}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 APEXStudio/1.6';
const MAX_BODY = 1_500_000;
const TIME_RANGES = ['day', 'week', 'month', 'year'];

// ---- small helpers ----------------------------------------------------------------------------
const safeJson = (text) => { try { const data = JSON.parse(text); return data && typeof data === 'object' ? data : {}; } catch { return {}; } };
const clip = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const round = (value, digits = 0) => (Number.isFinite(Number(value)) && value !== null && value !== '' ? Number(Number(value).toFixed(digits)) : null);

async function httpRequest(url, { method = 'GET', headers = {}, body, timeoutMs = 6000 } = {}) {
  let response;
  try {
    response = await fetch(url, { method, headers: { 'User-Agent': UA, 'Accept-Language': 'en', ...headers }, body, redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') throw new WebError('the request timed out');
    throw new WebError('could not connect');
  }
  let text;
  try { text = (await response.text()).slice(0, MAX_BODY); }
  catch (error) { throw new WebError(error?.name === 'TimeoutError' || error?.name === 'AbortError' ? 'the request timed out' : 'the reply was cut off'); }
  return { ok: response.ok, status: response.status, text };
}

const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' };
export function decodeEntities(value) {
  return String(value ?? '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, entity) => {
    if (entity[0] === '#') {
      const code = entity[1].toLowerCase() === 'x' ? Number.parseInt(entity.slice(2), 16) : Number.parseInt(entity.slice(1), 10);
      try { return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole; } catch { return whole; }
    }
    const replacement = NAMED_ENTITIES[entity.toLowerCase()];
    return replacement === undefined ? whole : replacement;
  });
}
const stripTags = (html) => decodeEntities(String(html ?? '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();

function xmlTag(block, name) {
  const match = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i').exec(block);
  if (!match) return '';
  return match[1].replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1');
}
export function parseRss(xml) {
  const items = [];
  const itemPattern = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let match;
  while ((match = itemPattern.exec(String(xml || '')))) {
    const block = match[1];
    items.push({
      title: stripTags(xmlTag(block, 'title')),
      link: decodeEntities(xmlTag(block, 'link')).trim(),
      description: stripTags(decodeEntities(xmlTag(block, 'description'))),
      pubDate: xmlTag(block, 'pubDate').trim(),
      source: stripTags(xmlTag(block, 'source')),
    });
  }
  return items;
}

function timeInfo(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (!value || Number.isNaN(date.getTime())) return {};
  return {
    published: `${new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(date)} IST`,
    hours_ago: Math.max(0, Math.round((Date.now() - date.getTime()) / 3600000)),
  };
}
const nowIst = () => `${new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(new Date())} IST`;

// A tiny in-memory cache so a repeated question does not hit the network again straight away.
const cache = new Map();
function cacheGet(key) {
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.value;
  cache.delete(key);
  return null;
}
function cacheSet(key, value, ttlMs) {
  cache.set(key, { value, until: Date.now() + ttlMs });
  if (cache.size > 100) cache.delete(cache.keys().next().value);
}
export function clearWebCache() { cache.clear(); }

// ---- Web search ---------------------------------------------------------------------------------
const GENERIC_NEWS = /^(?:(?:the|my|today'?s|todays|latest|top|breaking|recent|current|big|major|main|general)\s+)*(?:news|headlines|top stories|stories|updates)(?:\s+(?:today|now|right now|this morning|please))?$/i;
export const isGenericNews = (query) => GENERIC_NEWS.test(String(query || '').trim().replace(/[?!.,]+$/g, ''));

function googleNewsUrl(query, range, generic) {
  const region = config.newsRegion || 'IN';
  const edition = `hl=en-${region}&gl=${region}&ceid=${region}:en`;
  if (generic) return `https://news.google.com/rss?${edition}`;
  const when = { day: '1d', week: '7d', month: '30d', year: '365d' }[range];
  return `https://news.google.com/rss/search?q=${encodeURIComponent(when ? `${query} when:${when}` : query)}&${edition}`;
}
export function newsFromRss(xml, limit) {
  const seen = new Set();
  const results = [];
  for (const item of parseRss(xml)) {
    let title = item.title;
    if (item.source && title.endsWith(` - ${item.source}`)) title = title.slice(0, -(item.source.length + 3)).trim();
    const key = title.toLowerCase();
    if (!title || seen.has(key)) continue;
    seen.add(key);
    results.push({ title: clip(title, 220), source: clip(item.source, 80) || undefined, ...timeInfo(item.pubDate) });
    if (results.length >= limit) break;
  }
  return results;
}
async function googleNewsProvider({ query, range, limit, generic }) {
  const response = await httpRequest(googleNewsUrl(query, range, generic), { timeoutMs: 7000 });
  if (!response.ok) throw new WebError(`HTTP ${response.status}`);
  return newsFromRss(response.text, limit);
}

async function tavilyProvider({ query, kind, range, limit }) {
  const body = { query, topic: kind === 'news' ? 'news' : 'general', max_results: limit, include_answer: false, ...(range ? { time_range: range } : {}) };
  const response = await httpRequest('https://api.tavily.com/search', {
    method: 'POST', headers: { Authorization: `Bearer ${config.tavilyApiKey}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body), timeoutMs: 9000,
  });
  if (response.status === 401 || response.status === 403) throw new WebError('the Tavily key was rejected');
  if ([429, 432, 433].includes(response.status)) throw new WebError('the Tavily usage limit was reached');
  if (!response.ok) throw new WebError(`HTTP ${response.status}`);
  const data = safeJson(response.text);
  return (Array.isArray(data.results) ? data.results : []).slice(0, limit).map((item) => {
    let site = '';
    try { site = new URL(item.url).hostname.replace(/^www\./, ''); } catch { /* no usable address */ }
    return { title: clip(item.title, 220), source: site || undefined, snippet: clip(item.content, 320), url: clip(item.url, 300), ...timeInfo(item.published_date) };
  }).filter((item) => item.title);
}

// DuckDuckGo's plain-HTML results page. Parsed defensively; if its layout changes we just fall through to Bing.
function ddgTarget(href) {
  const raw = decodeEntities(href).trim();
  if (!raw) return '';
  try {
    const url = new URL(raw.startsWith('//') ? `https:${raw}` : raw, 'https://duckduckgo.com');
    if (url.hostname.endsWith('duckduckgo.com')) {
      const real = url.searchParams.get('uddg');
      if (!real) return '';          // ads and internal links carry no real target
      const target = new URL(real);
      return /^https?:$/.test(target.protocol) ? target.href : '';
    }
    return /^https?:$/.test(url.protocol) ? url.href : '';
  } catch { return ''; }
}
export function parseDdgHtml(html, limit) {
  const source = String(html || '');
  if (/anomaly-modal|g-recaptcha|unusual traffic/i.test(source) && !/result__a/.test(source)) throw new WebError('DuckDuckGo asked for a human check');
  const links = [];
  const linkPattern = /<a\b([^>]*\bclass="[^"]*\bresult__a\b[^"]*"[^>]*)>([\s\S]*?)<\/a>/gi;
  let match;
  while ((match = linkPattern.exec(source))) {
    const href = /\bhref="([^"]*)"/i.exec(match[1])?.[1] || '';
    links.push({ index: match.index, url: ddgTarget(href), title: stripTags(match[2]) });
  }
  const snippets = [];
  const snippetPattern = /<(a|td|div|span)\b[^>]*\bclass="[^"]*\bresult__snippet\b[^"]*"[^>]*>([\s\S]*?)<\/\1>/gi;
  while ((match = snippetPattern.exec(source))) snippets.push({ index: match.index, text: stripTags(match[2]) });
  const results = [];
  links.forEach((link, i) => {
    if (!link.url || !link.title) return;
    const next = links[i + 1]?.index ?? Infinity;
    const snippet = snippets.find((s) => s.index > link.index && s.index < next);
    let site = '';
    try { site = new URL(link.url).hostname.replace(/^www\./, ''); } catch { /* ignore */ }
    results.push({ title: clip(link.title, 220), source: site || undefined, snippet: clip(snippet?.text, 320), url: clip(link.url, 300) });
  });
  return results.slice(0, limit);
}
async function ddgProvider({ query, range, limit }) {
  const region = (config.newsRegion || 'IN').toLowerCase();
  const form = new URLSearchParams({ q: query, kl: `${region}-en` });
  const df = { day: 'd', week: 'w', month: 'm', year: 'y' }[range];
  if (df) form.set('df', df);
  const response = await httpRequest('https://html.duckduckgo.com/html/', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Referer: 'https://html.duckduckgo.com/' }, body: form.toString(), timeoutMs: 7000,
  });
  if (!response.ok && response.status !== 202) throw new WebError(`HTTP ${response.status}`);
  return parseDdgHtml(response.text, limit);
}

async function bingProvider({ query, limit }) {
  const region = config.newsRegion || 'IN';
  const response = await httpRequest(`https://www.bing.com/search?${new URLSearchParams({ q: query, format: 'rss', mkt: `en-${region}` })}`, { timeoutMs: 7000 });
  if (!response.ok) throw new WebError(`HTTP ${response.status}`);
  return parseRss(response.text).slice(0, limit).map((item) => {
    let site = '';
    try { site = new URL(item.link).hostname.replace(/^www\./, ''); } catch { /* ignore */ }
    return { title: clip(item.title, 220), source: site || undefined, snippet: clip(item.description, 320), url: clip(item.link, 300), ...timeInfo(item.pubDate) };
  }).filter((item) => item.title);
}


// ---- Wikipedia (free, no key): short, reliable summaries for people, places and organisations ----------------
async function wikipediaProvider({ query, limit }) {
  const lang = /[ऀ-ॿ]/.test(query) ? 'hi' : 'en';
  const params = new URLSearchParams({
    action: 'query', generator: 'search', gsrsearch: query, gsrlimit: String(Math.min(3, limit)), gsrnamespace: '0',
    prop: 'extracts|info', exintro: '1', explaintext: '1', exchars: '500', exlimit: 'max', inprop: 'url', redirects: '1', format: 'json', formatversion: '2',
  });
  const response = await httpRequest(`https://${lang}.wikipedia.org/w/api.php?${params}`, { timeoutMs: 6000 });
  if (!response.ok) throw new WebError(`HTTP ${response.status}`);
  const pages = safeJson(response.text)?.query?.pages;
  const list = Array.isArray(pages) ? pages : Object.values(pages || {});
  return list.filter((page) => page && page.title && page.extract)
    .sort((a, b) => (a.index ?? 99) - (b.index ?? 99))
    .map((page) => ({ title: clip(`${page.title} (Wikipedia)`, 220), source: `${lang}.wikipedia.org`, snippet: clip(page.extract, 420), url: clip(page.fullurl || `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(String(page.title).replace(/ /g, '_'))}`, 300), kind: 'encyclopedia' }));
}

// Questions about a person, place or thing ("who is ...", "tell me about ...", a plain name) are the ones Wikipedia helps with.
const ENTITY_QUESTION = /^(?:who(?:'s| is| was| are)|what(?:'s| is| was| are)|where(?:'s| is)|tell me about|about|define|meaning of|biography of|history of)\b/i;
export function looksLikeEntity(query) {
  const q = String(query || '').trim().replace(/[?!.]+$/g, '');
  if (!q) return false;
  if (ENTITY_QUESTION.test(q)) return true;
  const words = q.split(/\s+/);
  return words.length <= 5 && !/\d/.test(q) && words.filter((word) => /^[A-Zऀ-ॿ]/.test(word)).length >= Math.min(2, words.length);
}

// Takes the filler out of a spoken question so Wikipedia and the search engines get the real subject:
// "you know about Madhu Priya?" -> "Madhu Priya".
export function cleanQuery(query) {
  let q = String(query || '').replace(/\s+/g, ' ').trim().replace(/[?!.]+$/g, '');
  q = q.replace(/^(?:hey |ok |okay )?(?:apex[, ]+)?(?:(?:can|could|would|will) you )?(?:please )?/i, '')
    .replace(/^(?:do )?you (?:know|have (?:any )?(?:info|information|details))(?: anything)? (?:about|on|of)\s+/i, '')
    .replace(/^(?:tell me|let me know|give me (?:some )?(?:info|information|details))(?: more)? (?:about|on|of)\s+/i, '')
    .replace(/^(?:search|look up|find|google)(?: for| up)?\s+/i, '');
  return q.trim() || String(query || '').trim();
}

// ---- Reading the top pages --------------------------------------------------------------------------------------
// Only public web addresses are ever opened: no localhost, no private network ranges (the address comes from a search result).
export function isPrivateAddress(address) {
  const ip = String(address || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  if (net.isIPv6(ip)) {
    if (ip === '::1' || ip === '::') return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(ip);
    if (mapped) return isPrivateAddress(mapped[1]);
    return /^f[cd]/.test(ip) || /^fe[89ab]/.test(ip);
  }
  return true; // not an address at all
}
async function isPublicUrl(raw) {
  let url;
  try { url = new URL(raw); } catch { return false; }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || (url.port && !['80', '443'].includes(url.port))) return false;
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return false;
  if (net.isIP(host)) return !isPrivateAddress(host);
  try {
    const records = await dns.lookup(host, { all: true });
    return records.length > 0 && records.every((record) => !isPrivateAddress(record.address));
  } catch { return false; }
}

// A short plain-text excerpt of a web page: its description plus the first real paragraphs.
export function extractExcerpt(html, max = 600) {
  const source = String(html || '').replace(/<(script|style|noscript|svg|nav|header|footer|aside|form)\b[\s\S]*?<\/\1>/gi, ' ');
  const meta = (name) => {
    const tag = new RegExp(`<meta\\b[^>]*(?:name|property)=["']${name}["'][^>]*>`, 'i').exec(source)?.[0];
    return tag ? decodeEntities(/\bcontent=["']([^"']*)["']/i.exec(tag)?.[1] || '') : '';
  };
  const parts = [];
  const description = clip(meta('description') || meta('og:description'), 300);
  if (description.length >= 40) parts.push(description);
  const paragraphPattern = /<p\b[^>]*>([\s\S]*?)<\/p>/gi;
  let match; let used = 0;
  while ((match = paragraphPattern.exec(source)) && used < 3) {
    const text = stripTags(match[1]);
    if (text.length < 60 || /^(?:cookie|we use cookies|accept|sign in|subscribe|copyright)/i.test(text)) continue;
    if (description && description.toLowerCase().includes(text.slice(0, 60).toLowerCase())) continue;
    parts.push(text); used += 1;
  }
  return clip(parts.join(' '), max);
}
async function pageExcerpt(url) {
  if (!(await isPublicUrl(url))) return '';
  const response = await httpRequest(url, { timeoutMs: 4000, headers: { Accept: 'text/html,application/xhtml+xml' } });
  if (!response.ok || !/<html|<p\b|<meta/i.test(response.text.slice(0, 5000))) return '';
  return extractExcerpt(response.text);
}
// Adds a page excerpt to the first few web results (in parallel, never longer than ~5 seconds in total, never fails the search).
async function addExcerpts(results, count = 2) {
  const targets = results.filter((item) => item.url && item.kind !== 'encyclopedia' && !/\.wikipedia\.org$/.test(item.source || '')).slice(0, count);
  await Promise.race([
    Promise.allSettled(targets.map(async (item) => { const excerpt = await pageExcerpt(item.url); if (excerpt) item.excerpt = excerpt; })),
    new Promise((resolve) => { setTimeout(resolve, 5200); }),
  ]);
}

// The same page often comes back from several sources; keep the first copy.
function dedupeResults(list) {
  const seen = new Set();
  return list.filter((item) => {
    let key = String(item.title || '').toLowerCase();
    try { const url = new URL(item.url); key = `${url.hostname.replace(/^www\./, '')}${url.pathname.replace(/\/+$/, '')}`; } catch { /* no address: compare titles */ }
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// A shorter version of the question, tried when the full wording finds nothing.
function simplerQuery(query) {
  const words = String(query || '').replace(/["“”]/g, '').split(/\s+/).filter((word) => word.length > 2 && !/^(?:the|and|for|with|about|from|that|this|what|who|are|was|tell|know|please)$/i.test(word));
  const shorter = words.slice(0, 5).join(' ');
  return shorter && shorter.toLowerCase() !== String(query || '').toLowerCase() ? shorter : '';
}

async function runProviders(providers, args) {
  const failures = [];
  let answered = false;
  for (const [name, provider] of providers) {
    try {
      const results = await provider(args);
      answered = true;
      if (results.length) return { name, results, failures, answered };
    } catch (error) {
      failures.push(`${name}: ${error?.message || 'failed'}`);
    }
  }
  return { name: '', results: [], failures, answered };
}

export async function webSearch({ query, topic = 'general', timeRange = 'any', maxResults } = {}) {
  const asked = clip(query, 200);
  if (!asked) throw new WebError('Tell me what to search for.');
  const kind = topic === 'news' ? 'news' : 'general';
  const q = kind === 'general' ? cleanQuery(asked) : asked;
  const userRange = TIME_RANGES.includes(timeRange) ? timeRange : null;
  const generic = kind === 'news' && isGenericNews(q);
  const limit = Math.min(8, Math.max(1, Math.round(Number(maxResults)) || (kind === 'news' ? 6 : 5)));
  const cacheKey = `search|${kind}|${userRange || ''}|${q.toLowerCase()}`;
  const cached = cacheGet(cacheKey);
  if (cached) return cached;

  const google = ['Google News', googleNewsProvider];
  const tavily = ['Tavily', tavilyProvider];
  const providers = [];
  if (generic) providers.push(google);
  if (config.tavilyApiKey) providers.push(tavily);
  if (kind === 'news' && !generic) providers.push(google);
  providers.push(['DuckDuckGo', ddgProvider], ['Bing', bingProvider]);

  const effectiveQuery = generic ? 'top news headlines today' : q;
  // News defaults to the last week; if that finds nothing, look again without the date limit.
  let range = userRange || (kind === 'news' && !generic ? 'week' : null);
  // General questions also ask Wikipedia at the same time when they are about a person, place or thing.
  const wantWiki = kind === 'general' && looksLikeEntity(effectiveQuery);
  const wikiRun = wantWiki ? runProviders([['Wikipedia', wikipediaProvider]], { query: effectiveQuery, kind, range: null, limit, generic }) : Promise.resolve({ name: '', results: [], failures: [], answered: false });
  let outcome = await runProviders(providers, { query: effectiveQuery, kind, range, limit, generic });
  if (!outcome.results.length && outcome.answered && range && !userRange) {
    range = null;
    const again = await runProviders(providers, { query: effectiveQuery, kind, range, limit, generic });
    if (again.results.length) outcome = { ...again, failures: [...outcome.failures, ...again.failures] };
  }
  // Still nothing: try a shorter version of the question once.
  const shorter = !generic && !outcome.results.length ? simplerQuery(effectiveQuery) : '';
  if (shorter) {
    const again = await runProviders(providers, { query: shorter, kind, range: null, limit, generic });
    if (again.results.length) outcome = { ...again, failures: [...outcome.failures, ...again.failures] };
    else outcome = { ...outcome, answered: outcome.answered || again.answered, failures: [...outcome.failures, ...again.failures] };
  }
  const wiki = await wikiRun;

  let results = outcome.results;
  let names = outcome.name ? [outcome.name] : [];
  if (wiki.results.length) {
    // "Who is ..." questions put the encyclopedia first; for other questions it follows the first web result.
    const lead = ENTITY_QUESTION.test(effectiveQuery) || !results.length;
    results = dedupeResults(lead ? [...wiki.results.slice(0, 2), ...results] : [...results.slice(0, 1), ...wiki.results.slice(0, 1), ...results.slice(1)]).slice(0, limit);
    names = lead ? ['Wikipedia', ...names] : [...names, 'Wikipedia'];
  }
  if (!results.length && !outcome.answered && !wiki.answered) {
    throw new WebError(`I couldn't reach any search service right now (${[...outcome.failures, ...wiki.failures].join('; ') || 'no connection'}). Check the internet connection and try again.`);
  }
  if (kind === 'general' && results.length) await addExcerpts(results, 2);
  const value = {
    query: asked, ...(q !== asked ? { searched_for: q } : {}), topic: kind, searched_with: names.join(' + ') || undefined, retrieved_at: nowIst(),
    ...(userRange ? { time_range: userRange } : {}),
    results: results.map(({ kind: resultKind, ...item }) => item),
    ...(results.length ? {} : { note: 'No results were found. Say so plainly; do not guess an answer.' }),
  };
  cacheSet(cacheKey, value, 4 * 60 * 1000);
  return value;
}

// ---- Places and weather (Open-Meteo, no key) ----------------------------------------------------------
const uniqueLabel = (parts) => {
  const seen = new Set();
  return parts.filter((part) => { const key = String(part || '').toLowerCase(); if (!key || seen.has(key)) return false; seen.add(key); return true; }).join(', ');
};
async function geocode(name, count = 5) {
  const raw = clip(name, 100);
  const parts = raw.split(',').map((part) => part.trim()).filter(Boolean);
  const head = parts[0] || raw;
  const hints = parts.slice(1).map((part) => part.toLowerCase());
  const key = `geo|${head.toLowerCase()}|${hints.join('|')}|${count}`;
  const cached = cacheGet(key);
  if (cached) return cached;
  const response = await httpRequest(`https://geocoding-api.open-meteo.com/v1/search?${new URLSearchParams({ name: head, count: String(count), language: 'en', format: 'json' })}`, { timeoutMs: 6000 });
  if (!response.ok) throw new WebError(`the place lookup failed (HTTP ${response.status})`);
  const found = safeJson(response.text).results;
  let list = Array.isArray(found) ? found : [];
  if (hints.length) {
    const matching = list.filter((place) => hints.some((hint) => [place.country, place.country_code, place.admin1, place.admin2].some((value) => value && String(value).toLowerCase() === hint)));
    if (matching.length) list = matching;
  }
  const places = list.filter((place) => Number.isFinite(place.latitude) && Number.isFinite(place.longitude)).map((place) => ({
    label: uniqueLabel([place.name, place.admin1, place.country]),
    name: place.name, region: place.admin1 || undefined, country: place.country || undefined,
    latitude: round(place.latitude, 4), longitude: round(place.longitude, 4),
    timezone: place.timezone || undefined, population: Number.isFinite(place.population) ? place.population : undefined,
  }));
  cacheSet(key, places, 60 * 60 * 1000);
  return places;
}

// Approximate location from this computer's internet address. Only meaningful when APEX runs on the same
// network as the user (locally); a cloud server would report its own data centre, so it is skipped when hosted.
async function ipLocation() {
  const cached = cacheGet('ip-location');
  if (cached) return cached;
  const attempts = [
    async () => {
      const response = await httpRequest('https://ipwho.is/', { timeoutMs: 5000 });
      const data = safeJson(response.text);
      if (!response.ok || data.success === false || !Number.isFinite(data.latitude) || !Number.isFinite(data.longitude)) throw new WebError('lookup failed');
      return { label: uniqueLabel([data.city, data.region, data.country]), latitude: round(data.latitude, 4), longitude: round(data.longitude, 4), timezone: data.timezone?.id || undefined };
    },
    async () => {
      const response = await httpRequest('https://ipapi.co/json/', { timeoutMs: 5000 });
      const data = safeJson(response.text);
      if (!response.ok || data.error || !Number.isFinite(data.latitude) || !Number.isFinite(data.longitude)) throw new WebError('lookup failed');
      return { label: uniqueLabel([data.city, data.region, data.country_name]), latitude: round(data.latitude, 4), longitude: round(data.longitude, 4), timezone: data.timezone || undefined };
    },
  ];
  for (const attempt of attempts) {
    try { const value = await attempt(); cacheSet('ip-location', value, 60 * 60 * 1000); return value; }
    catch { /* try the next service */ }
  }
  throw new WebError("I couldn't work out where this computer is. Ask the user which city they are in.");
}

async function homeLocation() {
  if (config.defaultLocation) {
    const found = await geocode(config.defaultLocation, 3);
    if (!found.length) throw new WebError(`APEX_DEFAULT_LOCATION is set to "${config.defaultLocation}" but that place was not found. Check the spelling in .env.`);
    return { ...found[0], source: 'the APEX_DEFAULT_LOCATION setting', approximate: false };
  }
  if (!config.hosted) {
    const place = await ipLocation();
    return { ...place, source: "this computer's internet connection (approximate; it can show the internet provider's city)", approximate: true };
  }
  throw new WebError('I do not know where the user is. Ask which city they are in, or set APEX_DEFAULT_LOCATION in the backend .env.');
}

export async function getMyLocation() {
  const place = await homeLocation();
  return { location: place.label, latitude: place.latitude, longitude: place.longitude, timezone: place.timezone, source: place.source, approximate: place.approximate };
}

export async function findPlace({ query } = {}) {
  const q = clip(query, 100);
  if (!q) throw new WebError('Tell me which place to look up.');
  const places = await geocode(q, 5);
  if (!places.length) throw new WebError(`I couldn't find a place called "${q}". Try the city name with its country.`);
  return { query: q, places: places.map(({ label, region, country, latitude, longitude, timezone, population }) => ({ name: label, region, country, latitude, longitude, timezone, population })) };
}

const WEATHER_CODES = {
  0: 'Clear sky', 1: 'Mainly clear', 2: 'Partly cloudy', 3: 'Overcast', 45: 'Fog', 48: 'Freezing fog',
  51: 'Light drizzle', 53: 'Drizzle', 55: 'Heavy drizzle', 56: 'Light freezing drizzle', 57: 'Freezing drizzle',
  61: 'Light rain', 63: 'Rain', 65: 'Heavy rain', 66: 'Light freezing rain', 67: 'Freezing rain',
  71: 'Light snow', 73: 'Snow', 75: 'Heavy snow', 77: 'Snow grains', 80: 'Light rain showers', 81: 'Rain showers', 82: 'Violent rain showers',
  85: 'Light snow showers', 86: 'Heavy snow showers', 95: 'Thunderstorm', 96: 'Thunderstorm with hail', 99: 'Severe thunderstorm with hail',
};
const describeWeather = (code) => WEATHER_CODES[Number(code)] || 'Unknown conditions';
const SELF_LOCATION = /^(?:here|my\s+(?:current\s+)?(?:location|city|area|place)|(?:the\s+)?current\s+location|near\s+me|me|home|where\s+i\s+am|local|my\s+place)$/i;

export async function getWeather({ location } = {}) {
  const asked = clip(location, 100);
  let place;
  if (!asked || SELF_LOCATION.test(asked)) place = await homeLocation();
  else {
    const found = await geocode(asked, 5);
    if (!found.length) throw new WebError(`I couldn't find a place called "${asked}". Try the city name with its country.`);
    place = found[0];
  }
  const key = `weather|${place.latitude}|${place.longitude}`;
  let data = cacheGet(key);
  if (!data) {
    const params = new URLSearchParams({
      latitude: String(place.latitude), longitude: String(place.longitude),
      current: 'temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m',
      daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
      timezone: 'auto', forecast_days: '3',
    });
    const response = await httpRequest(`https://api.open-meteo.com/v1/forecast?${params}`, { timeoutMs: 8000 });
    if (!response.ok) throw new WebError(`the weather service returned HTTP ${response.status}`);
    data = safeJson(response.text);
    if (!data.current || typeof data.current !== 'object') throw new WebError('the weather service sent an unreadable answer');
    cacheSet(key, data, 10 * 60 * 1000);
  }
  const current = data.current;
  const daily = data.daily && typeof data.daily === 'object' ? data.daily : {};
  const days = Array.isArray(daily.time) ? daily.time : [];
  return {
    location: place.label,
    ...(place.approximate ? { location_source: place.source } : {}),
    timezone: data.timezone || place.timezone,
    local_time: current.time,
    current: {
      condition: describeWeather(current.weather_code),
      temperature_c: round(current.temperature_2m, 1), feels_like_c: round(current.apparent_temperature, 1),
      humidity_percent: round(current.relative_humidity_2m), wind_kmh: round(current.wind_speed_10m), precipitation_mm: round(current.precipitation, 1),
    },
    forecast: days.slice(0, 3).map((date, i) => ({
      date, condition: describeWeather(daily.weather_code?.[i]),
      max_c: round(daily.temperature_2m_max?.[i]), min_c: round(daily.temperature_2m_min?.[i]), rain_chance_percent: round(daily.precipitation_probability_max?.[i]),
    })),
    source: 'Open-Meteo',
  };
}

// ---- Plain-text answers for demo mode (no AI key) -------------------------------------------------------
const agoText = (hours) => (hours === undefined ? '' : hours < 1 ? ' · just now' : hours < 48 ? ` · ${hours} h ago` : ` · ${Math.round(hours / 24)} days ago`);
export function formatSearchText(result) {
  if (!result.results.length) return `I searched for “${result.query}” but found nothing. Try different words.`;
  const lines = result.results.map((item, i) => `${i + 1}. ${item.title}${item.source ? ` — ${item.source}` : ''}${agoText(item.hours_ago)}${item.snippet || item.excerpt ? `\n   ${item.snippet || item.excerpt}` : ''}`);
  return `${result.topic === 'news' ? 'Here are the latest headlines' : 'Here is what I found'} (${result.searched_with}):\n\n${lines.join('\n')}`;
}
export function formatWeatherText(w) {
  const c = w.current;
  const today = w.forecast[0];
  const next = w.forecast[1];
  const range = (day) => `${day.min_c ?? '?'}–${day.max_c ?? '?'}°C${day.rain_chance_percent !== null ? `, rain chance ${day.rain_chance_percent}%` : ''}`;
  return [
    `Weather in ${w.location}: ${c.condition}, ${c.temperature_c}°C (feels like ${c.feels_like_c}°C). Humidity ${c.humidity_percent}%, wind ${c.wind_kmh} km/h.`,
    today ? `Today: ${today.condition}, ${range(today)}.` : '',
    next ? `Tomorrow: ${next.condition}, ${range(next)}.` : '',
    w.location_source ? `(Location taken from ${w.location_source}.)` : '',
  ].filter(Boolean).join('\n');
}

// Recognises simple weather and news questions so demo mode (no AI key) can answer them too.
export function detectLiveRequest(rawText) {
  const text = String(rawText || '').trim().replace(/[?!.\s]+$/, '');
  if (!text || text.length > 200) return null;
  if (/\b(task|remind|reminder|note|notes|memory|remember)\b/i.test(text)) return null;
  if (/\b(weather|forecast|temperature)\b/i.test(text)) {
    const place = /\b(?:in|at|for|of|near)\s+(?!(?:the|today|tonight|tomorrow|now)\b)([A-Za-z][A-Za-z .'-]{1,60}?)(?:\s+(?:today|tonight|tomorrow|now|right now|this\s+(?:week|weekend|morning|evening|afternoon)))?$/i.exec(text);
    return { type: 'weather', location: place ? place[1].trim() : '' };
  }
  if (/\b(news|headlines)\b/i.test(text)) {
    const about = /\b(?:news|headlines)\s+(?:about|on|for|of|regarding|related to)\s+(.+)$/i.exec(text);
    let topic = about ? about[1] : text
      .replace(/\b(what'?s|what is|what are|any|show me|tell me|tell|give me|get me|the|latest|recent|today'?s|todays|top|breaking|current|new|please|can you|could you|me|now|today|right now|on|in|from|of|about|is|are|there)\b/gi, ' ')
      .replace(/\b(news|headlines)\b/gi, ' ');
    topic = topic.replace(/\s+/g, ' ').trim();
    return { type: 'news', query: topic || 'top headlines' };
  }
  return null;
}
export async function runLiveRequest(request) {
  try {
    if (request.type === 'weather') return { tool: 'get_weather', text: formatWeatherText(await getWeather({ location: request.location })) };
    return { tool: 'web_search', text: formatSearchText(await webSearch({ query: request.query, topic: 'news' })) };
  } catch (error) {
    const reason = error instanceof WebError ? error.message : 'something went wrong';
    return { tool: request.type === 'weather' ? 'get_weather' : 'web_search', text: `I couldn't get that information: ${reason}` };
  }
}
