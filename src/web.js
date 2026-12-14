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
import { readState } from './store.js';
import { groqFetch } from './groqKeys.js';

export class WebError extends Error {}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 APEXStudio/1.6';
const WIKI_UA = 'APEX-Studio/1.8 (school science-exhibition voice assistant; educational use; https://github.com/) Node.js';
const WIKIMEDIA_HOST = /(?:^|\.)(?:wikipedia|wikidata|wikimedia)\.org$/i;
const MAX_BODY = 1_500_000;
const TIME_RANGES = ['day', 'week', 'month', 'year'];

// ---- small helpers ----------------------------------------------------------------------------
const safeJson = (text) => { try { const data = JSON.parse(text); return data && typeof data === 'object' ? data : {}; } catch { return {}; } };
const clip = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const round = (value, digits = 0) => (Number.isFinite(Number(value)) && value !== null && value !== '' ? Number(Number(value).toFixed(digits)) : null);

async function httpRequest(url, { method = 'GET', headers = {}, body, timeoutMs = 6000, _retried = false } = {}) {
  let response;
  let wikimedia = false;
  try { wikimedia = WIKIMEDIA_HOST.test(new URL(url).hostname); } catch { /* ignore */ }
  // Wikipedia and Wikidata refuse (HTTP 429) requests that look like a browser; they ask for a descriptive User-Agent.
  const agent = wikimedia ? { 'User-Agent': WIKI_UA, 'Api-User-Agent': WIKI_UA } : { 'User-Agent': UA };
  try {
    response = await fetch(url, { method, headers: { ...agent, 'Accept-Language': 'en', ...headers }, body, redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
    if (response.status === 429 && wikimedia && !_retried) {
      const wait = Math.min(2000, Math.max(300, Number(response.headers?.get?.('retry-after') || 1) * 1000));
      await new Promise((resolve) => setTimeout(resolve, wait));
      return httpRequest(url, { method, headers, body, timeoutMs, _retried: true });
    }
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
  const response = await httpRequest(`https://www.bing.com/search?${new URLSearchParams({ q: query, format: 'rss', mkt: `en-${region}`, setlang: 'en', cc: region })}`, { timeoutMs: 7000 });
  if (!response.ok) throw new WebError(`HTTP ${response.status}`);
  return parseRss(response.text).slice(0, limit).map((item) => {
    let site = '';
    try { site = new URL(item.link).hostname.replace(/^www\./, ''); } catch { /* ignore */ }
    return { title: clip(item.title, 220), source: site || undefined, snippet: clip(item.description, 320), url: clip(item.link, 300), ...timeInfo(item.pubDate) };
  }).filter((item) => item.title);
}


// ---- Wikidata (free, no key): recognises people and things by name, even small channels and spelling variants ---------------
// "Techno Gamerz" -> "Indian YouTuber"; "Yash" -> "Indian actor". It only says WHO or WHAT something is, so it complements the pages.
async function wikidataProvider({ query, limit }) {
  const name = nameOnly(query) || query;
  const lang = /[ऀ-ॿ]/.test(name) ? 'hi' : 'en';
  const params = new URLSearchParams({ action: 'wbsearchentities', search: name.slice(0, 100), language: lang, uselang: lang, type: 'item', limit: String(Math.min(5, limit)), format: 'json' });
  const response = await httpRequest(`https://www.wikidata.org/w/api.php?${params}`, { timeoutMs: 5000 });
  if (!response.ok) throw new WebError(`HTTP ${response.status}`);
  const found = safeJson(response.text).search;
  return (Array.isArray(found) ? found : []).filter((item) => item && item.label).map((item) => ({
    title: clip(`${item.label}${item.description ? ` — ${item.description}` : ''} (Wikidata)`, 220), source: 'wikidata.org',
    snippet: clip(item.description ? `${item.label}: ${item.description}.` : item.label, 200), url: clip(item.concepturi || `https://www.wikidata.org/wiki/${item.id}`, 200), kind: 'encyclopedia',
  }));
}

// DuckDuckGo "lite" page: a plainer page that often still answers when the main HTML page asks for a human check.
export function parseDdgLite(html, limit) {
  const source = String(html || '');
  const results = [];
  const linkPattern = /<a\b[^>]*\bclass=['"]result-link['"][^>]*>([\s\S]*?)<\/a>/gi;
  let match;
  const entries = [];
  while ((match = linkPattern.exec(source))) {
    const tag = match[0];
    const href = /\bhref=['"]([^'"]*)['"]/i.exec(tag)?.[1] || '';
    entries.push({ index: match.index, url: ddgTarget(href), title: stripTags(match[1]) });
  }
  const snippets = [];
  const snippetPattern = /<td\b[^>]*\bclass=['"]result-snippet['"][^>]*>([\s\S]*?)<\/td>/gi;
  while ((match = snippetPattern.exec(source))) snippets.push({ index: match.index, text: stripTags(match[1]) });
  entries.forEach((entry, i) => {
    if (!entry.url || !entry.title) return;
    const next = entries[i + 1]?.index ?? Infinity;
    const snippet = snippets.find((item) => item.index > entry.index && item.index < next);
    let site = '';
    try { site = new URL(entry.url).hostname.replace(/^www\./, ''); } catch { /* ignore */ }
    results.push({ title: clip(entry.title, 220), source: site || undefined, snippet: clip(snippet?.text, 320), url: clip(entry.url, 300) });
  });
  return results.slice(0, limit);
}
async function ddgLiteProvider({ query, limit }) {
  const form = new URLSearchParams({ q: query, kl: `${(config.newsRegion || 'IN').toLowerCase()}-en` });
  const response = await httpRequest('https://lite.duckduckgo.com/lite/', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Referer: 'https://lite.duckduckgo.com/' }, body: form.toString(), timeoutMs: 7000,
  });
  if (!response.ok && response.status !== 202) throw new WebError(`HTTP ${response.status}`);
  return parseDdgLite(response.text, limit);
}

// Mojeek: an independent search engine that does not block cloud servers.
export function parseMojeek(html, limit) {
  const source = String(html || '');
  const results = [];
  const itemPattern = /<li\b[^>]*>([\s\S]*?)<\/li>/gi;
  let match;
  while ((match = itemPattern.exec(source)) && results.length < limit) {
    const block = match[1];
    const link = /<a\b[^>]*\bclass="[^"]*\btitle\b[^"]*"[^>]*\bhref="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/i.exec(block)
      || /<a\b[^>]*\bhref="(https?:\/\/[^"]+)"[^>]*\bclass="[^"]*\btitle\b[^"]*"[^>]*>([\s\S]*?)<\/a>/i.exec(block);
    if (!link) continue;
    const snippet = /<p\b[^>]*\bclass="[^"]*\bs\b[^"]*"[^>]*>([\s\S]*?)<\/p>/i.exec(block)?.[1];
    let site = '';
    try { site = new URL(decodeEntities(link[1])).hostname.replace(/^www\./, ''); } catch { /* ignore */ }
    const title = stripTags(link[2]);
    if (!title) continue;
    results.push({ title: clip(title, 220), source: site || undefined, snippet: clip(stripTags(snippet || ''), 320), url: clip(decodeEntities(link[1]), 300) });
  }
  return results;
}
async function mojeekProvider({ query, limit }) {
  const response = await httpRequest(`https://www.mojeek.com/search?${new URLSearchParams({ q: query })}`, { timeoutMs: 7000 });
  if (!response.ok) throw new WebError(`HTTP ${response.status}`);
  return parseMojeek(response.text, limit);
}

// Newest headlines for "current ..." questions (last month first, then any date).
async function recentNewsProvider({ query, limit }) {
  const words = newsWords(query) || query;
  for (const range of ['month', 'year']) {
    const response = await httpRequest(googleNewsUrl(words, range, false), { timeoutMs: 7000 });
    if (!response.ok) throw new WebError(`HTTP ${response.status}`);
    const items = newsFromRss(response.text, limit);
    if (items.length) return items;
  }
  return [];
}

// ---- More engines: Bing and Yahoo result pages (no key), YouTube channels, news mentions, Groq's built-in web search ----------
const decodeBase64Url = (value) => {
  try { return Buffer.from(String(value).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'); } catch { return ''; }
};
// Bing hides the real address in  https://www.bing.com/ck/a?...&u=a1<base64 of the address>
export function bingTarget(href) {
  const raw = decodeEntities(String(href || ''));
  if (!/^https?:\/\/(?:www\.)?bing\.com\/(?:ck\/a|aclick)/i.test(raw)) return /^https?:\/\//i.test(raw) ? raw : '';
  try {
    const u = new URL(raw).searchParams.get('u') || '';
    if (/^a1/.test(u)) { const target = decodeBase64Url(u.slice(2)); if (/^https?:\/\//i.test(target)) return target; }
  } catch { /* ignore */ }
  return '';
}
export function parseBingHtml(html, limit) {
  const parts = String(html || '').split(/<li\b[^>]*\bclass="[^"]*\bb_algo\b[^"]*"[^>]*>/i).slice(1);
  const results = [];
  for (const part of parts) {
    const block = part.split(/<\/li>/i)[0];
    const link = /<h2\b[^>]*>\s*<a\b[^>]*\bhref="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i.exec(block);
    if (!link) continue;
    const url = bingTarget(link[1]);
    const title = stripTags(link[2]);
    if (!url || !title) continue;
    const after = block.slice(block.indexOf(link[0]) + link[0].length);
    const snippet = /<p\b[^>]*>([\s\S]*?)<\/p>/i.exec(after)?.[1] || /<div\b[^>]*\bclass="[^"]*b_caption[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(after)?.[1] || '';
    let site = '';
    try { site = new URL(url).hostname.replace(/^www\./, ''); } catch { /* ignore */ }
    results.push({ title: clip(title, 220), source: site || undefined, snippet: clip(stripTags(snippet), 320), url: clip(url, 300) });
    if (results.length >= limit) break;
  }
  return results;
}
async function bingHtmlProvider({ query, limit }) {
  const region = config.newsRegion || 'IN';
  const response = await httpRequest(`https://www.bing.com/search?${new URLSearchParams({ q: query, setlang: 'en', cc: region, mkt: `en-${region}` })}`, { timeoutMs: 7000 });
  if (!response.ok) throw new WebError(`HTTP ${response.status}`);
  return parseBingHtml(response.text, limit);
}

export function yahooTarget(href) {
  const raw = decodeEntities(String(href || ''));
  const ru = /\/RU=([^/]+)\/R[KV]=/i.exec(raw);
  if (ru) { try { const target = decodeURIComponent(ru[1]); if (/^https?:\/\//i.test(target)) return target; } catch { /* ignore */ } }
  return /^https?:\/\//i.test(raw) && !/search\.yahoo\.com\/(?:search|_ylt)/i.test(raw) ? raw : '';
}
export function parseYahooHtml(html, limit) {
  const parts = String(html || '').split(/<div\b[^>]*\bclass="[^"]*\balgo\b[^"]*"[^>]*>/i).slice(1);
  const results = [];
  for (const part of parts) {
    const head = /<h3\b[^>]*>([\s\S]*?)<\/h3>/i.exec(part);
    const link = head ? /<a\b[^>]*\bhref="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i.exec(head[1]) : null;
    if (!link) continue;
    const url = yahooTarget(link[1]);
    let title = stripTags(link[2]);
    if (!url || !title) continue;
    // Yahoo puts "site.com › path" in front of the title inside the same link: remove it (only when it really is the site's address).
    try { const host = new URL(url).hostname.replace(/^www\./, '').toLowerCase(); if (title.toLowerCase().startsWith(host)) title = title.slice(host.length).replace(/^(?:\s*›\s*\S+)*\s*/, '').trim() || title; } catch { /* ignore */ }
    const snippet = /<div\b[^>]*\bclass="[^"]*compText[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(part)?.[1] || /<p\b[^>]*>([\s\S]*?)<\/p>/i.exec(part)?.[1] || '';
    let site = '';
    try { site = new URL(url).hostname.replace(/^www\./, ''); } catch { /* ignore */ }
    results.push({ title: clip(title, 220), source: site || undefined, snippet: clip(stripTags(snippet), 320), url: clip(url, 300) });
    if (results.length >= limit) break;
  }
  return results;
}
async function yahooProvider({ query, limit }) {
  const region = String(config.newsRegion || 'IN').toLowerCase();
  let status = 0;
  for (const host of [`${region}.search.yahoo.com`, 'search.yahoo.com']) {
    const response = await httpRequest(`https://${host}/search?${new URLSearchParams({ p: query, ei: 'UTF-8' })}`, { timeoutMs: 7000 });
    if (response.ok) return parseYahooHtml(response.text, limit);
    status = response.status;
  }
  throw new WebError(`HTTP ${status}`);
}

// Headlines that mention the name (any date): enough to recognise a YouTuber, actor or sportsperson that has no Wikipedia page.
async function newsMentionsProvider({ query, limit }) {
  const words = nameOnly(query) || query;
  const response = await httpRequest(googleNewsUrl(`"${words}"`, null, false), { timeoutMs: 7000 });
  if (!response.ok) throw new WebError(`HTTP ${response.status}`);
  return newsFromRss(response.text, Math.min(4, limit));
}

// A YouTube channel by name (uses YOUTUBE_API_KEY, the same key as the music player). Only asked when Wikipedia knows nothing
// about the name, and remembered for hours, because every channel search spends 100 of the free 10,000 daily points.
const compact = (value) => String(value || '').toLowerCase().replace(/z/g, 's').replace(/[^a-z0-9ऀ-ॿ]/g, '');
const formatCount = (value) => { const n = Number(value); if (!Number.isFinite(n)) return ''; if (n >= 1e7) return `${(n / 1e7).toFixed(1)} crore`; if (n >= 1e5) return `${(n / 1e5).toFixed(1)} lakh`; return String(n); };
export async function youtubeChannelProvider({ query }) {
  const keys = config.youtubeApiKeys || [];
  if (!keys.length) throw new WebError('no YouTube key');
  const name = nameOnly(query) || query;
  if (compact(name).length < 3) return [];
  const cacheKey = `ytchannel|${compact(name)}`;
  const cached = cacheGet(cacheKey);
  if (cached) return cached;
  let lastError = 'failed';
  for (const key of keys) {
    const search = await httpRequest(`https://www.googleapis.com/youtube/v3/search?${new URLSearchParams({ part: 'snippet', type: 'channel', q: name.slice(0, 80), maxResults: '5', key })}`, { timeoutMs: 7000 });
    if (!search.ok) { lastError = `YouTube HTTP ${search.status}`; continue; }
    const ids = (safeJson(search.text).items || []).map((item) => item?.snippet?.channelId || item?.id?.channelId).filter(Boolean).slice(0, 5);
    if (!ids.length) { cacheSet(cacheKey, [], 6 * 3600 * 1000); return []; }
    const detail = await httpRequest(`https://www.googleapis.com/youtube/v3/channels?${new URLSearchParams({ part: 'snippet,statistics', id: ids.join(','), key })}`, { timeoutMs: 7000 });
    if (!detail.ok) { lastError = `YouTube HTTP ${detail.status}`; continue; }
    const want = compact(name);
    const channels = (safeJson(detail.text).items || []).filter((item) => {
      const title = compact(item?.snippet?.title);
      if (title.length < 3) return false;
      if (title === want || title.startsWith(want) || want.startsWith(title)) return true;
      // Otherwise the names must be close in length ("Techno Gamerz" matches "TechnoGamerz Official", not "Lil yash" for "Yash").
      return (title.includes(want) || want.includes(title)) && Math.min(title.length, want.length) / Math.max(title.length, want.length) >= 0.6;
    }).sort((a, b) => Number(b?.statistics?.subscriberCount || 0) - Number(a?.statistics?.subscriberCount || 0)).slice(0, 2);
    const out = channels.map((item) => {
      const stats = item.statistics || {};
      const facts = [stats.hiddenSubscriberCount ? '' : (stats.subscriberCount ? `${formatCount(stats.subscriberCount)} subscribers` : ''), stats.videoCount ? `${stats.videoCount} videos` : '', item.snippet?.country ? `country ${item.snippet.country}` : '', item.snippet?.publishedAt ? `started ${String(item.snippet.publishedAt).slice(0, 4)}` : ''].filter(Boolean).join(', ');
      return {
        title: clip(`${item.snippet?.title} (YouTube channel)`, 220), source: 'youtube.com',
        snippet: clip(`YouTube channel "${item.snippet?.title}"${facts ? `: ${facts}` : ''}. ${item.snippet?.description || ''}`, 420),
        url: `https://www.youtube.com/channel/${item.id}`, kind: 'encyclopedia',
      };
    });
    cacheSet(cacheKey, out, 6 * 3600 * 1000);
    return out;
  }
  throw new WebError(lastError);
}

// Groq's own web-search model ("compound"): used only as a last resort when every free engine found nothing, with the same Groq key.
async function groqSearchProvider({ query, limit }) {
  if (!config.apiKey) throw new WebError('no Groq key');
  const model = 'groq/compound-mini';
  const response = await groqFetch(`${config.apiBaseUrl}/chat/completions`, model, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(22000),
    body: JSON.stringify({ model, temperature: 0.1, max_tokens: 500, messages: [
      { role: 'system', content: 'Search the web for the user\'s question. Reply with the key facts in at most 4 short sentences, using only what the search results say. If you cannot find it, say so.' },
      { role: 'user', content: query },
    ] }),
  }).catch((error) => { throw new WebError(error?.name === 'TimeoutError' ? 'the request timed out' : 'could not connect'); });
  if (!response.ok) throw new WebError(`HTTP ${response.status}`);
  const message = (await response.json().catch(() => ({})))?.choices?.[0]?.message || {};
  const found = (Array.isArray(message.executed_tools) ? message.executed_tools : []).flatMap((tool) => tool?.search_results?.results || []);
  const out = [];
  const answer = clip(message.content, 600);
  if (answer && !/^(?:i (?:could not|couldn.t|can.t|cannot)|sorry)/i.test(answer)) out.push({ title: 'Web answer (Groq search)', source: 'groq.com', snippet: answer });
  for (const item of found) {
    if (!item?.title || !item?.url) continue;
    let site = '';
    try { site = new URL(item.url).hostname.replace(/^www\./, ''); } catch { /* ignore */ }
    out.push({ title: clip(item.title, 220), source: site || undefined, snippet: clip(item.content, 320), url: clip(item.url, 300) });
  }
  return out.slice(0, limit);
}

// All free engines are asked AT THE SAME TIME (a blocked or slow one no longer delays the others), and their results are mixed
// rank by rank, so one engine's mistake does not decide the answer.
const urlKey = (item) => String(item.url || item.title || '').toLowerCase().replace(/^https?:\/\/(?:www\.)?/, '').replace(/[?#].*$/, '').replace(/\/+$/, '');
// All engines are asked at once, but nobody waits for the slowest one: once an engine has results, the others get a short
// grace time (ENGINE_GRACE_MS) and then everything still running is left behind. A hard cap (ENGINE_CAP_MS) covers the rest.
const ENGINE_GRACE_MS = 700;
const ENGINE_CAP_MS = 4500;
async function searchEngines(engines, args) {
  const settled = [];
  await new Promise((resolve) => {
    let pending = engines.length;
    let graceTimer = null;
    const finish = () => { clearTimeout(graceTimer); clearTimeout(capTimer); resolve(); };
    const capTimer = setTimeout(finish, ENGINE_CAP_MS);
    if (!pending) { finish(); return; }
    engines.forEach(async ([name, provider]) => {
      let item;
      try { item = { name, ok: true, results: await provider(args) }; } catch (error) { item = { name, ok: false, error: `${name}: ${error?.message || 'failed'}` }; }
      settled.push(item);
      pending -= 1;
      if (!pending) finish();
      else if (item.ok && item.results.length && !graceTimer) graceTimer = setTimeout(finish, ENGINE_GRACE_MS);
    });
  });
  for (const [name] of engines) if (!settled.some((item) => item.name === name)) settled.push({ name, ok: false, error: `${name}: too slow` });
  settled.sort((a, b) => engines.findIndex(([n]) => n === a.name) - engines.findIndex(([n]) => n === b.name));
  const lists = settled.filter((item) => item.ok && item.results.length);
  const merged = [];
  const seen = new Set();
  const used = [];
  for (let rank = 0; merged.length < args.limit && lists.some((list) => list.results[rank]); rank += 1) {
    for (const list of lists) {
      const item = list.results[rank];
      if (!item || merged.length >= args.limit) continue;
      const key = urlKey(item);
      if (seen.has(key)) continue;
      seen.add(key); merged.push(item);
      if (!used.includes(list.name)) used.push(list.name);
    }
  }
  return { name: used.join(' + '), results: merged, failures: settled.filter((item) => !item.ok).map((item) => item.error), answered: settled.some((item) => item.ok) };
}

// ---- Wikipedia (free, no key): short, reliable summaries for people, places and organisations ----------------
// DuckDuckGo "instant answer": a small JSON summary (mostly from Wikipedia) that is not blocked by the human check.
async function ddgInstantProvider({ query, limit }) {
  const name = nameOnly(query) || query;
  const response = await httpRequest(`https://api.duckduckgo.com/?${new URLSearchParams({ q: name.slice(0, 100), format: 'json', no_html: '1', skip_disambig: '1', no_redirect: '1' })}`, { timeoutMs: 5000 });
  if (!response.ok) throw new WebError(`HTTP ${response.status}`);
  const data = safeJson(response.text) || {};
  const out = [];
  if (data.AbstractText) out.push({ title: clip(`${data.Heading || name} (DuckDuckGo summary)`, 220), source: data.AbstractSource || 'duckduckgo.com', snippet: clip(data.AbstractText, 600), url: clip(data.AbstractURL || `https://duckduckgo.com/?q=${encodeURIComponent(name)}`, 300), kind: 'encyclopedia' });
  else if (data.Answer && typeof data.Answer === 'string') out.push({ title: clip(`${name} (DuckDuckGo answer)`, 220), source: 'duckduckgo.com', snippet: clip(data.Answer, 400), url: `https://duckduckgo.com/?q=${encodeURIComponent(name)}`, kind: 'encyclopedia' });
  for (const topic of (Array.isArray(data.RelatedTopics) ? data.RelatedTopics : []).slice(0, 3)) {
    if (topic?.Text && topic.FirstURL) out.push({ title: clip(topic.Text.split(' - ')[0], 160), source: 'duckduckgo.com', snippet: clip(topic.Text, 300), url: clip(topic.FirstURL, 300), kind: 'encyclopedia' });
  }
  return out.slice(0, limit);
}
async function wikipediaProvider({ query, limit }) {
  const lang = /[ऀ-ॿ]/.test(query) ? 'hi' : 'en';
  const params = new URLSearchParams({
    action: 'query', generator: 'search', gsrsearch: query, gsrlimit: String(Math.min(3, limit)), gsrnamespace: '0',
    prop: 'extracts|info', exintro: '1', explaintext: '1', exchars: '700', exlimit: 'max', inprop: 'url', redirects: '1', format: 'json', formatversion: '2',
  });
  const response = await httpRequest(`https://${lang}.wikipedia.org/w/api.php?${params}`, { timeoutMs: 6000 });
  if (!response.ok) throw new WebError(`HTTP ${response.status}`);
  const pages = safeJson(response.text)?.query?.pages;
  const list = Array.isArray(pages) ? pages : Object.values(pages || {});
  return list.filter((page) => page && page.title && page.extract)
    .sort((a, b) => (a.index ?? 99) - (b.index ?? 99))
    .map((page) => ({ title: clip(`${page.title} (Wikipedia)`, 220), source: `${lang}.wikipedia.org`, snippet: clip(page.extract, 600), url: clip(page.fullurl || `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(String(page.title).replace(/ /g, '_'))}`, 300), kind: 'encyclopedia' }));
}

// Questions about a person, place or thing ("who is ...", "tell me about ...", a plain name) are the ones Wikipedia helps with.
const ENTITY_QUESTION = /^(?:who(?:'s| is| was| are)|what(?:'s| is| was| are)|where(?:'s| is)|tell me about|about|define|meaning of|biography of|history of)\b/i;
// Words that describe a person but are not part of the name: "Yash actor" -> "Yash".
const DESCRIPTOR_WORDS = /\b(?:actor|actress|youtuber|you tuber|gamer|gaming|streamer|vlogger|influencer|singer|rapper|cricketer|footballer|player|politician|leader|director|producer|writer|author|comedian|famous|popular|indian|real name|age|biography|wiki|wikipedia|channel|net worth|family|wife|husband)\b/gi;
const DESCRIPTOR_TEST = new RegExp(DESCRIPTOR_WORDS.source, 'i'); // no g flag: .test() on a g regex remembers its position
export function nameOnly(query) {
  const q = String(query || '').replace(/^(?:who(?:'s| is| was| are)|what(?:'s| is| was| are)|tell me about|about|do you know)\s+/i, '').replace(DESCRIPTOR_WORDS, ' ').replace(/\s+/g, ' ').trim();
  return q;
}
// Words that identify the thing asked about ("Yash Actor" -> yash). Letters z/s are treated alike because speech-to-text
// often hears "gamers" for "Gamerz".
const fold = (text) => String(text || '').toLowerCase().replace(/z/g, 's').replace(/[^a-z0-9ऀ-ॿ]+/g, ' ');
export function nameTokens(query) {
  return fold(nameOnly(query)).split(' ').filter((word) => word.length >= 3 || /[ऀ-ॿ]/.test(word));
}
// Drops web results that never mention the name (random "Yahoo Mail" or foreign-language pages for a person's name).
export function relevantTo(query, results) {
  const tokens = nameTokens(query).filter((word) => !/^(?:the|and|for|with|from|this|that|are|was)$/.test(word));
  // Only for names: questions about an office or a current fact are not filtered.
  if (!tokens.length || tokens.length > 4 || isCurrentFactQuery(query)) return results;
  return results.filter((item) => {
    const text = fold(`${item.title} ${item.snippet} ${item.url}`);
    const hits = tokens.filter((word) => text.includes(word)).length;
    return hits >= (tokens.length <= 2 ? tokens.length : Math.ceil(tokens.length * 0.6));
  });
}
const NON_CREATOR = /\b(?:actor|actress|singer|rapper|cricketer|footballer|politician|leader|director|producer|writer|author|comedian|minister)\b/i; // not a YouTube creator: skip the channel lookup
export function looksLikeEntity(query) {
  const q = String(query || '').trim().replace(/[?!.]+$/g, '');
  if (!q) return false;
  if (ENTITY_QUESTION.test(q)) return true;
  const words = q.split(/\s+/);
  if (words.length > 6 || /\d/.test(q)) return false;
  if (words.filter((word) => /^[A-Zऀ-ॿ]/.test(word)).length >= Math.min(2, words.length)) return true;
  // Speech-to-text often returns names in small letters ("yash actor", "techno gamerz"): a short phrase with a describing word is a name too.
  return words.length <= 4 && (DESCRIPTOR_TEST.test(q) || /[ऀ-ॿ]/.test(q)) && !/^(?:how|why|when|which|is|are|can|do|does|did|will|should|what)\b/i.test(q);
}

// "Who is the current chief minister of Bihar", "latest iPhone", "India captain now": answers that change over time. For these
// the newest news headlines are searched too, because older web pages and the AI's own memory are often out of date.
const OFFICE_WORDS = /मुख्यमंत्री|प्रधानमंत्री|राष्ट्रपति|राज्यपाल|मंत्री|विधायक|सांसद|कप्तान|\b(?:chief minister|cm|prime minister|pm|president|vice[- ]president|governor|home minister|finance minister|defence minister|minister|mla|mp|speaker|ceo|chairman|managing director|captain|coach|chief justice|chief secretary|commissioner|dgp|principal|director|head|leader|champion|winner|holder)\b/i;
const FRESH_WORDS = /\b(?:current(?:ly)?|present|incumbent|new|newest|latest|recent(?:ly)?|now|today|right now|at the moment|this (?:year|month|week)|abhi|वर्तमान|मौजूदा|अभी|आज|नया|नए)\b/i;
export function isCurrentFactQuery(query) {
  const q = String(query || '');
  if (!q.trim()) return false;
  if (FRESH_WORDS.test(q)) return true;
  return OFFICE_WORDS.test(q) && /\b(?:who|which|name|kaun)\b|कौन|कौन-?सा|कौनसा/i.test(q);
}
// The short search words for the news lookup: "who is the current chief minister of Bihar" -> "chief minister of Bihar".
export function newsWords(query) {
  return String(query || '').replace(/[?!.]+$/g, '')
    .replace(/^(?:who(?:'s| is| was| are)|what(?:'s| is| was| are)|tell me|do you know|which|name)\s+/i, '')
    .replace(/\b(?:the|current(?:ly)?|present|incumbent|new|newest|latest|recent|right now|now|today|at the moment|please|is|are|of the|name of)\b/gi, ' ')
    .replace(/\s+/g, ' ').trim();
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
    new Promise((resolve) => { setTimeout(resolve, 1500); }),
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

  // 1) Providers that are asked one after another (news, or Tavily when a key is set). 2) All free engines at once.
  const first = [];
  if (generic) first.push(['Google News', googleNewsProvider]);
  if (config.tavilyApiKey) first.push(['Tavily', tavilyProvider]);
  if (kind === 'news' && !generic) first.push(['Google News', googleNewsProvider]);
  const engines = [['DuckDuckGo', ddgProvider], ['DuckDuckGo Lite', ddgLiteProvider], ['Bing', bingHtmlProvider], ['Bing RSS', bingProvider], ['Yahoo', yahooProvider], ['Mojeek', mojeekProvider]];

  const effectiveQuery = generic ? 'top news headlines today' : q;
  // News defaults to the last week; if that finds nothing, look again without the date limit.
  let range = userRange || (kind === 'news' && !generic ? 'week' : null);
  const none = { name: '', results: [], failures: [], answered: false };
  // General questions also ask Wikipedia, Wikidata and the news at the same time when they are about a person, place or thing,
  // and the newest news when the answer can change over time ("current chief minister").
  const wantWiki = kind === 'general' && looksLikeEntity(effectiveQuery);
  const wantFresh = kind === 'general' && isCurrentFactQuery(effectiveQuery);
  const side = (name, provider, extra = {}) => runProviders([[name, provider]], { query: effectiveQuery, kind, range: null, limit, generic, ...extra });
  const wikiRun = wantWiki ? side('Wikipedia', wikipediaProvider) : Promise.resolve(none);
  const dataRun = wantWiki ? side('Wikidata', wikidataProvider) : Promise.resolve(none);
  const freshRun = wantFresh ? side('Google News', recentNewsProvider, { limit: 5 }) : Promise.resolve(none);
  const instantRun = wantWiki ? side('DuckDuckGo summary', ddgInstantProvider) : Promise.resolve(none);
  const mentionRun = wantWiki && !wantFresh ? side('Google News', newsMentionsProvider) : Promise.resolve(none);

  const search = async (text, searchRange) => {
    const failures = [];
    let answered = false;
    if (first.length) {
      const outcome = await runProviders(first, { query: text, kind, range: searchRange, limit, generic });
      failures.push(...outcome.failures); answered = answered || outcome.answered;
      if (outcome.results.length) return { ...outcome, failures, answered };
    }
    const outcome = await searchEngines(engines, { query: text, kind, range: searchRange, limit, generic });
    // A person or thing was asked about: keep only pages that mention the name.
    const kept = wantWiki ? relevantTo(effectiveQuery, outcome.results) : outcome.results;
    return { ...outcome, results: kept, failures: [...failures, ...outcome.failures], answered: answered || outcome.answered };
  };
  let outcome = await search(effectiveQuery, range);
  if (!outcome.results.length && outcome.answered && range && !userRange) {
    range = null;
    const again = await search(effectiveQuery, range);
    if (again.results.length) outcome = { ...again, failures: [...outcome.failures, ...again.failures] };
  }
  // Still nothing: try a shorter version of the question once, then just the name.
  const shorter = !generic && !outcome.results.length ? simplerQuery(effectiveQuery) : '';
  if (shorter) {
    const again = await search(shorter, null);
    outcome = again.results.length ? { ...again, failures: [...outcome.failures, ...again.failures] } : { ...outcome, answered: outcome.answered || again.answered, failures: [...outcome.failures, ...again.failures] };
  }
  const bare = wantWiki && !outcome.results.length ? nameOnly(effectiveQuery) : '';
  if (bare && bare.toLowerCase() !== effectiveQuery.toLowerCase() && bare.toLowerCase() !== (shorter || '').toLowerCase()) {
    const again = await search(bare, null);
    if (again.results.length) outcome = { ...again, failures: [...outcome.failures, ...again.failures] };
  }
  // The side sources get a few seconds at most: a slow one is left behind rather than making the answer wait.
  const capped = (run, name) => Promise.race([run, new Promise((resolve) => { setTimeout(() => resolve({ ...none, failures: [`${name}: too slow`] }), 3500); })]);
  const [wiki, data, fresh, mention, instant] = await Promise.all([capped(wikiRun, 'Wikipedia'), capped(dataRun, 'Wikidata'), capped(freshRun, 'Google News'), capped(mentionRun, 'Google News'), capped(instantRun, 'DuckDuckGo summary')]);
  // A name Wikipedia does not know (many YouTubers and gamers): ask YouTube for the channel.
  const channel = wantWiki && kind === 'general' && !wiki.results.length && !NON_CREATOR.test(q) && (config.youtubeApiKeys || []).length ? await side('YouTube', youtubeChannelProvider) : none;

  let results = outcome.results;
  let names = outcome.name ? [outcome.name] : [];
  const encyclopedia = [...channel.results.slice(0, 1), ...wiki.results.slice(0, 2), ...instant.results.slice(0, wiki.results.length ? 1 : 2), ...data.results.slice(0, 2)];
  const encyclopediaNames = [...(channel.results.length ? ['YouTube'] : []), ...(wiki.results.length ? ['Wikipedia'] : []), ...(instant.results.length ? ['DuckDuckGo summary'] : []), ...(data.results.length ? ['Wikidata'] : [])];
  if (encyclopedia.length) {
    // "Who is ..." questions put the encyclopedia first; for other questions it follows the first web result.
    const lead = ENTITY_QUESTION.test(effectiveQuery) || !results.length || looksLikeEntity(effectiveQuery);
    results = dedupeResults(lead ? [...encyclopedia, ...results] : [...results.slice(0, 1), ...encyclopedia, ...results.slice(1)]);
    names = lead ? [...encyclopediaNames, ...names] : [...names, ...encyclopediaNames];
  }
  // Headlines that mention the name come last: they help when nothing else knows it.
  if (mention.results.length) { results = dedupeResults([...results, ...mention.results.map((item) => ({ ...item, kind: 'mention' }))]); names = [...names, 'Google News']; }
  // The newest headlines go first for "current ..." questions: they are newer than the AI's memory and than most web pages.
  if (fresh.results.length) {
    results = [...fresh.results.slice(0, 4).map((item) => ({ ...item, kind: 'latest-news' })), ...results];
    names = ['Google News (latest)', ...names];
  }
  const failures = [...outcome.failures, ...wiki.failures, ...data.failures, ...fresh.failures, ...mention.failures, ...channel.failures, ...instant.failures];
  // Every free source came back empty: ask Groq's own web search (same key) as the last resort.
  if (!results.length && kind === 'general' && config.apiKey) {
    const groq = await runProviders([['Groq search', groqSearchProvider]], { query: effectiveQuery, kind, range: null, limit, generic });
    failures.push(...groq.failures);
    if (groq.results.length) { results = groq.results; names = ['Groq web search']; }
  }
  results = results.slice(0, limit + (fresh.results.length ? 4 : 0) + (encyclopedia.length ? 2 : 0) + (mention.results.length ? 2 : 0));
  const anyAnswered = outcome.answered || wiki.answered || data.answered || fresh.answered || mention.answered || channel.answered || instant.answered;
  if (!results.length && !anyAnswered) {
    throw new WebError(`I couldn't reach any search service right now (${failures.join('; ') || 'no connection'}). Check the internet connection and try again.`);
  }
  if (kind === 'general' && results.length) await addExcerpts(results, 2);
  const value = {
    query: asked, ...(q !== asked ? { searched_for: q } : {}), topic: kind, searched_with: names.join(' + ') || undefined, retrieved_at: nowIst(),
    ...(userRange ? { time_range: userRange } : {}),
    ...(fresh.results.length ? { freshness_note: 'Items marked newest are the latest news headlines. They are newer than your own memory and than older web pages: when they disagree, they are right.' } : {}),
    results: results.map(({ kind: resultKind, ...item }) => ({ ...item, ...(resultKind === 'latest-news' ? { newest: true } : {}), ...(resultKind === 'mention' ? { headline: true } : {}) })),
    ...(results.length ? {} : { note: 'No results were found. Say so plainly; do not guess an answer.' }),
  };
  cacheSet(cacheKey, value, 4 * 60 * 1000);
  return value;
}

// For the Settings / "Test search" page: asks every source separately and reports what each one answered on THIS computer or server.
export async function diagnoseSearch(query = 'Techno Gamerz', { deep = false } = {}) {
  const name = clip(query, 100) || 'Techno Gamerz';
  const args = { query: name, kind: 'general', range: null, limit: 5, generic: false };
  const sources = [
    ['Wikipedia', wikipediaProvider], ['Wikidata', wikidataProvider], ['DuckDuckGo summary', ddgInstantProvider], ['Google News (mentions)', newsMentionsProvider], ['Google News (latest)', recentNewsProvider],
    ['DuckDuckGo', ddgProvider], ['DuckDuckGo Lite', ddgLiteProvider], ['Bing', bingHtmlProvider], ['Bing RSS', bingProvider], ['Yahoo', yahooProvider], ['Mojeek', mojeekProvider],
  ];
  if (config.tavilyApiKey) sources.push(['Tavily', tavilyProvider]);
  if ((config.youtubeApiKeys || []).length) sources.push(['YouTube channel (uses 101 free points)', youtubeChannelProvider]);
  if (deep && config.apiKey) sources.push(['Groq web search (uses Groq allowance)', groqSearchProvider]);
  return Promise.all(sources.map(async ([label, provider]) => {
    const started = Date.now();
    try {
      const results = await provider(args);
      return { source: label, ok: true, count: results.length, ms: Date.now() - started, first: results[0] ? clip(results[0].title, 90) : '' };
    } catch (error) {
      return { source: label, ok: false, count: 0, ms: Date.now() - started, error: error?.message || 'failed' };
    }
  }));
}

// ---- Places and weather (Open-Meteo, no key) ----------------------------------------------------------
const uniqueLabel = (parts) => {
  const seen = new Set();
  return parts.filter((part) => { const key = String(part || '').toLowerCase(); if (!key || seen.has(key)) return false; seen.add(key); return true; }).join(', ');
};
async function nominatimSearch(name, count) {
  const params = new URLSearchParams({ q: name, format: 'jsonv2', limit: String(count), addressdetails: '1', 'accept-language': 'en' });
  const response = await httpRequest(`https://nominatim.openstreetmap.org/search?${params}`, { timeoutMs: 7000, headers: { 'User-Agent': NO_KEY_UA } });
  if (!response.ok) throw new WebError(`the backup place lookup failed (HTTP ${response.status})`);
  const parsed = JSON.parse(response.text || '[]');
  const rows = Array.isArray(parsed) ? parsed : [];
  return rows.filter((row) => ['place', 'boundary'].includes(row.category) || row.type === 'administrative' || row.addresstype).map((row) => {
    const a = row.address || {};
    return { name: a.city || a.town || a.village || a.municipality || a.county || row.name || name, admin1: a.state || undefined, country: a.country || undefined, country_code: String(a.country_code || '').toUpperCase() || undefined, latitude: Number(row.lat), longitude: Number(row.lon) };
  });
}

async function geocode(name, count = 5) {
  const raw = clip(name, 100);
  const parts = raw.split(',').map((part) => part.trim()).filter(Boolean);
  const head = parts[0] || raw;
  const hints = parts.slice(1).map((part) => part.toLowerCase());
  const key = `geo|${head.toLowerCase()}|${hints.join('|')}|${count}`;
  const cached = cacheGet(key);
  if (cached) return cached;
  let list;
  try {
    const response = await httpRequest(`https://geocoding-api.open-meteo.com/v1/search?${new URLSearchParams({ name: head, count: String(count), language: 'en', format: 'json' })}`, { timeoutMs: 6000 });
    if (!response.ok) throw new WebError(`the place lookup failed (HTTP ${response.status})`);
    const found = safeJson(response.text).results;
    list = Array.isArray(found) ? found : [];
  } catch (primaryError) {
    // Open-Meteo's place search is rate-limited on shared hosting too: OpenStreetMap's search is the backup.
    try { list = await nominatimSearch(head, count); }
    catch { throw primaryError; }
  }
  if (hints.length) {
    const matching = list.filter((place) => hints.some((hint) => [place.country, place.country_code, place.admin1, place.admin2].some((value) => value && String(value).toLowerCase() === hint)));
    if (matching.length) list = matching;
    list.hinted = matching.length > 0;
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

// "Gaya Bihar", "weather of Gaya Bihar India" or a whole sentence from the AI: the place name is found by trying the words in turn.
// Words such as "weather" or "of" are ignored, and the other words (Bihar, India) are used to pick the right city.
const GEO_FILLER = /^(?:i|i'd|id|i'm|im|like|to|know|the|a|an|weather|forecast|temperature|temp|of|in|at|for|near|tell|me|can|you|could|would|please|what|whats|what's|is|how|hows|how's|today|tonight|tomorrow|now|right|current|currently|city|town|village|district|state|country|report|about|give|show|get|check|say|hello|hey|hi|apex|ka|ki|ke|mein|me|batao|bataiye)$/i;
async function geocodeLoose(name, count = 5) {
  const direct = await geocode(name, count);
  if (direct.length) return direct;
  const tokens = String(name || '').replace(/[,.;:!?()"]/g, ' ').split(/\s+/).filter(Boolean).filter((word) => !GEO_FILLER.test(word));
  const n = tokens.length;
  if (!n) return [];
  const attempts = [];
  for (let len = Math.min(3, n); len >= 1; len -= 1) {
    for (let i = 0; i + len <= n; i += 1) attempts.push([tokens.slice(i, i + len).join(' '), [...tokens.slice(0, i), ...tokens.slice(i + len)]]);
  }
  let backup = [];
  for (const [head, hints] of attempts.slice(0, 8)) {
    const list = await geocode([head, ...hints].join(', '), count);
    if (!list.length) continue;
    if (!hints.length || list.hinted) return list;
    if (!backup.length) backup = list;
  }
  return backup;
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

// The place the user shared from their browser or phone (Settings > Location). Used first, because it is exact and works when APEX is
// hosted in the cloud (where the server's own address would show a data centre instead of the user).
const SAVED_LOCATION_MAX_AGE_MS = 45 * 24 * 60 * 60 * 1000;
export function savedLocation() {
  const loc = readState().settings?.location;
  if (!loc || loc.enabled === false || !Number.isFinite(loc.latitude) || !Number.isFinite(loc.longitude)) return null;
  if (loc.savedAt && Date.now() - new Date(loc.savedAt).getTime() > SAVED_LOCATION_MAX_AGE_MS) return null;
  return loc;
}
// Turns coordinates into a place name (free service, no key). Falls back to the coordinates themselves.
export async function reverseGeocode(latitude, longitude) {
  const fallback = `${round(latitude, 2)}, ${round(longitude, 2)}`;
  const known = cacheGet(`rev|${round(latitude, 2)}|${round(longitude, 2)}`);
  if (known) return known;
  const attempts = [
    async () => {
      const params = new URLSearchParams({ latitude: String(latitude), longitude: String(longitude), localityLanguage: 'en' });
      const response = await httpRequest(`https://api.bigdatacloud.net/data/reverse-geocode-client?${params}`, { timeoutMs: 5000 });
      const data = safeJson(response.text);
      return uniqueLabel([data.city || data.locality, data.principalSubdivision, data.countryName]);
    },
    async () => {
      const params = new URLSearchParams({ format: 'jsonv2', lat: String(latitude), lon: String(longitude), zoom: '10', 'accept-language': 'en' });
      const response = await httpRequest(`https://nominatim.openstreetmap.org/reverse?${params}`, { timeoutMs: 6000, headers: { 'User-Agent': NO_KEY_UA } });
      const a = safeJson(response.text).address || {};
      return uniqueLabel([a.city || a.town || a.village || a.suburb || a.county || a.state_district, a.state, a.country]);
    },
  ];
  for (const attempt of attempts) {
    try { const label = await attempt(); if (label) { cacheSet(`rev|${round(latitude, 2)}|${round(longitude, 2)}`, label, 24 * 3600 * 1000); return label; } } catch { /* try the next service */ }
  }
  return fallback;
}

async function homeLocation() {
  const saved = savedLocation();
  if (saved) {
    // A label that is only numbers means the place name could not be found earlier: try again now.
    if (!saved.label || /^-?\d+(?:\.\d+)?,\s*-?\d+(?:\.\d+)?$/.test(String(saved.label))) saved.label = await reverseGeocode(saved.latitude, saved.longitude);
  }
  if (saved) return { label: saved.label || `${round(saved.latitude, 2)}, ${round(saved.longitude, 2)}`, latitude: saved.latitude, longitude: saved.longitude, timezone: saved.timezone, source: 'the location you shared from your browser or phone', approximate: false };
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
  const places = await geocodeLoose(q, 5);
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


// ---- Weather providers --------------------------------------------------------------------------------------
// Open-Meteo is free but shared hosting (Render, school Wi-Fi) is often rate-limited (HTTP 429). So MET Norway and wttr.in are tried
// next, and the last good forecast is kept for 12 hours as a final fallback. All three are turned into the Open-Meteo shape.
const NO_KEY_UA = 'APEX-Studio/2.2 (school science-exhibition voice assistant; educational use) Node.js';
const staleWeather = new Map();
const wmoFromSymbol = (symbol) => {
  const base = String(symbol || '').replace(/_(?:day|night|polartwilight)$/, '');
  if (/thunder/.test(base)) return 95;
  const table = { clearsky: 0, fair: 1, partlycloudy: 2, cloudy: 3, fog: 45, lightrain: 61, rain: 63, heavyrain: 65, lightrainshowers: 80, rainshowers: 81, heavyrainshowers: 82,
    lightsleet: 66, sleet: 67, heavysleet: 67, lightsleetshowers: 66, sleetshowers: 67, heavysleetshowers: 67, lightsnow: 71, snow: 73, heavysnow: 75, lightsnowshowers: 85, snowshowers: 85, heavysnowshowers: 86 };
  return table[base] ?? 3;
};
/** True when the sun is above the horizon at a place (NOAA sun-position formulas). Used so the weather card can show a moon at night. */
export function isDaytime(latitude, longitude, when = new Date()) {
  const lat = Number(latitude), lon = Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || !(when instanceof Date) || Number.isNaN(when.getTime())) return true;
  const rad = Math.PI / 180;
  const n = when.getTime() / 86400000 + 2440587.5 - 2451545.0; // days since J2000
  const g = (357.529 + 0.98560028 * n) % 360;
  const q = (280.459 + 0.98564736 * n) % 360;
  const lambda = (q + 1.915 * Math.sin(g * rad) + 0.02 * Math.sin(2 * g * rad)) * rad;
  const eps = (23.439 - 0.00000036 * n) * rad;
  const declination = Math.asin(Math.sin(eps) * Math.sin(lambda));
  const rightAscensionHours = (((Math.atan2(Math.cos(eps) * Math.sin(lambda), Math.cos(lambda)) / rad) % 360) + 360) % 360 / 15;
  const gmstHours = ((18.697374558 + 24.06570982441908 * n) % 24 + 24) % 24;
  const hourAngle = (gmstHours + lon / 15 - rightAscensionHours) * 15 * rad;
  const elevation = Math.asin(Math.sin(lat * rad) * Math.sin(declination) + Math.cos(lat * rad) * Math.cos(declination) * Math.cos(hourAngle)) / rad;
  return elevation > -0.833;
}
const localDate = (isoTime, timezone) => {
  if (typeof timezone === 'number') return new Date(new Date(isoTime).getTime() + timezone * 3600000).toISOString().slice(0, 10);
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: timezone || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(isoTime)); }
  catch { return String(isoTime).slice(0, 10); }
};
const localHour = (isoTime, timezone) => {
  if (typeof timezone === 'number') return new Date(new Date(isoTime).getTime() + timezone * 3600000).getUTCHours();
  try { return Number(new Intl.DateTimeFormat('en-GB', { timeZone: timezone || 'UTC', hour: '2-digit', hourCycle: 'h23' }).format(new Date(isoTime))); }
  catch { return new Date(isoTime).getUTCHours(); }
};

export function normalizeMetNo(data, timezone) {
  const series = data?.properties?.timeseries;
  if (!Array.isArray(series) || !series.length) throw new WebError('MET Norway sent an unreadable answer');
  const now = series[0];
  const d = now.data?.instant?.details || {};
  if (!Number.isFinite(d.air_temperature)) throw new WebError('MET Norway sent an unreadable answer');
  const hour = now.data?.next_1_hours || now.data?.next_6_hours;
  const days = new Map();
  for (const entry of series) {
    const t = entry.data?.instant?.details?.air_temperature;
    if (!Number.isFinite(t)) continue;
    const date = localDate(entry.time, timezone);
    const day = days.get(date) || { max: -Infinity, min: Infinity, symbol: null, symbolGap: 99, rain: 0 };
    day.max = Math.max(day.max, t); day.min = Math.min(day.min, t);
    const gap = Math.abs(localHour(entry.time, timezone) - 13);
    const symbol = entry.data?.next_6_hours?.summary?.symbol_code || entry.data?.next_1_hours?.summary?.symbol_code;
    if (symbol && gap < day.symbolGap) { day.symbol = symbol; day.symbolGap = gap; }
    day.rain += Number(entry.data?.next_1_hours?.details?.precipitation_amount || 0);
    days.set(date, day);
  }
  const dates = [...days.keys()].sort().slice(0, 3);
  return {
    source: 'MET Norway', timezone: typeof timezone === 'string' ? timezone : undefined,
    current: {
      time: now.time, temperature_2m: d.air_temperature, apparent_temperature: d.air_temperature, relative_humidity_2m: d.relative_humidity,
      precipitation: now.data?.next_1_hours?.details?.precipitation_amount ?? 0, weather_code: wmoFromSymbol(hour?.summary?.symbol_code), wind_speed_10m: Number.isFinite(d.wind_speed) ? d.wind_speed * 3.6 : null,
    },
    daily: {
      time: dates, weather_code: dates.map((date) => wmoFromSymbol(days.get(date).symbol)),
      temperature_2m_max: dates.map((date) => days.get(date).max), temperature_2m_min: dates.map((date) => days.get(date).min),
      precipitation_probability_max: dates.map(() => null),
    },
  };
}

export function normalizeWttr(data, timezone) {
  const now = data?.current_condition?.[0];
  const list = Array.isArray(data?.weather) ? data.weather : [];
  if (!now || !Number.isFinite(Number(now.temp_C))) throw new WebError('wttr.in sent an unreadable answer');
  const text = (node) => clip(node?.[0]?.value, 60) || undefined;
  const rain = (day) => { const values = (day.hourly || []).map((h) => Number(h.chanceofrain)).filter(Number.isFinite); return values.length ? Math.max(...values) : null; };
  const noon = (day) => (day.hourly || []).find((h) => String(h.time) === '1200') || (day.hourly || [])[4] || {};
  return {
    source: 'wttr.in', timezone,
    current: { time: now.localObsDateTime || '', temperature_2m: Number(now.temp_C), apparent_temperature: Number(now.FeelsLikeC), relative_humidity_2m: Number(now.humidity), precipitation: Number(now.precipMM), wind_speed_10m: Number(now.windspeedKmph), weather_code: -1, condition_text: text(now.weatherDesc) },
    daily: {
      time: list.slice(0, 3).map((day) => day.date), weather_code: list.slice(0, 3).map(() => -1), condition_text: list.slice(0, 3).map((day) => text(noon(day).weatherDesc)),
      temperature_2m_max: list.slice(0, 3).map((day) => Number(day.maxtempC)), temperature_2m_min: list.slice(0, 3).map((day) => Number(day.mintempC)), precipitation_probability_max: list.slice(0, 3).map(rain),
    },
  };
}

async function fetchOpenMeteo(place) {
  const params = new URLSearchParams({
    latitude: String(place.latitude), longitude: String(place.longitude),
    current: 'temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
    timezone: 'auto', forecast_days: '3',
  });
  const response = await httpRequest(`https://api.open-meteo.com/v1/forecast?${params}`, { timeoutMs: 8000 });
  if (!response.ok) throw new WebError(`Open-Meteo returned HTTP ${response.status}`);
  const data = safeJson(response.text);
  if (!data.current || typeof data.current !== 'object') throw new WebError('Open-Meteo sent an unreadable answer');
  return { ...data, source: 'Open-Meteo' };
}
async function fetchMetNo(place) {
  const url = `https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${Number(place.latitude).toFixed(4)}&lon=${Number(place.longitude).toFixed(4)}`;
  const response = await httpRequest(url, { timeoutMs: 8000, headers: { 'User-Agent': NO_KEY_UA } });
  if (!response.ok) throw new WebError(`MET Norway returned HTTP ${response.status}`);
  // Without a time zone name (the backup place search has none) the day boundaries come from the longitude.
  return normalizeMetNo(safeJson(response.text), place.timezone || Math.round(Number(place.longitude) / 15));
}
async function fetchWttr(place) {
  const response = await httpRequest(`https://wttr.in/${Number(place.latitude).toFixed(3)},${Number(place.longitude).toFixed(3)}?format=j1`, { timeoutMs: 9000, headers: { 'User-Agent': 'curl/8.5.0' } });
  if (!response.ok) throw new WebError(`wttr.in returned HTTP ${response.status}`);
  return normalizeWttr(safeJson(response.text), place.timezone);
}

/** Forgets the last good forecasts kept as the final fallback (used by tests). */
export function clearWeatherHistory() { staleWeather.clear(); }

async function loadForecast(place) {
  const key = `weather|${Number(place.latitude).toFixed(2)}|${Number(place.longitude).toFixed(2)}`;
  const fresh = cacheGet(key);
  if (fresh) return fresh;
  const failures = [];
  for (const provider of [fetchOpenMeteo, fetchMetNo, fetchWttr]) {
    try {
      const data = await provider(place);
      cacheSet(key, data, 15 * 60 * 1000);
      staleWeather.set(key, { data, at: Date.now() });
      return data;
    } catch (error) { failures.push(error instanceof WebError ? error.message : 'a weather service failed'); }
  }
  const old = staleWeather.get(key);
  if (old && Date.now() - old.at < 12 * 3600 * 1000) return { ...old.data, stale: true };
  throw new WebError(`no weather service answered (${failures.join('; ')})`);
}

export async function getWeather({ location } = {}) {
  const asked = clip(location, 100);
  let place;
  if (!asked || SELF_LOCATION.test(asked)) place = await homeLocation();
  else {
    const found = await geocodeLoose(asked, 5);
    if (!found.length) throw new WebError(`I couldn't find a place called "${asked}". Try the city name with its country.`);
    place = found[0];
  }
  const data = await loadForecast(place);
  const current = data.current;
  const daily = data.daily && typeof data.daily === 'object' ? data.daily : {};
  const days = Array.isArray(daily.time) ? daily.time : [];
  const daytime = isDaytime(place.latitude, place.longitude, new Date());
  const rawCondition = current.condition_text || describeWeather(current.weather_code);
  // At night "Clear sky" and "Sunny" would be wrong words.
  const condition = daytime ? rawCondition : rawCondition.replace(/^clear sky$/i, 'Clear night').replace(/^(?:sunny|clear)$/i, 'Clear night');
  return {
    location: place.label,
    ...(place.approximate ? { location_source: place.source } : {}),
    timezone: data.timezone || place.timezone,
    local_time: current.time,
    current: {
      condition, is_day: daytime,
      temperature_c: round(current.temperature_2m, 1), feels_like_c: round(current.apparent_temperature, 1),
      humidity_percent: round(current.relative_humidity_2m), wind_kmh: round(current.wind_speed_10m), precipitation_mm: round(current.precipitation, 1),
    },
    forecast: days.slice(0, 3).map((date, i) => ({
      date, condition: daily.condition_text?.[i] || describeWeather(daily.weather_code?.[i]),
      max_c: round(daily.temperature_2m_max?.[i]), min_c: round(daily.temperature_2m_min?.[i]), rain_chance_percent: round(daily.precipitation_probability_max?.[i]),
    })),
    source: data.source || 'Open-Meteo',
    ...(data.stale ? { stale: true, note: 'The weather services did not answer just now, so this is the last forecast APEX saved.' } : {}),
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
  if (/\b(weather|forecast|temperature|mausam)\b|मौसम/i.test(text)) {
    const hindi = /^(.{2,60}?)\s+(?:ka|ki|ke)\s+(?:mausam|weather|temperature)\b/i.exec(text);
    if (hindi) return { type: 'weather', location: hindi[1].replace(/^(?:aaj|abhi|apex|hey|ok)\s+/i, '').trim() };
    const place = /\b(?:in|at|for|of|near)\s+(?!(?:the|today|tonight|tomorrow|now)\b)([A-Za-z][A-Za-z .,'-]{1,80}?)(?:\s+(?:today|tonight|tomorrow|now|right now|this\s+(?:week|weekend|morning|evening|afternoon)))?$/i.exec(text);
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


// ---- Search before answering -----------------------------------------------------------------------------------
// The AI model's memory is old and it sometimes answers without searching ("Nitish Kumar" as Bihar's chief minister long after
// that changed). So for questions about real people, offices and anything "current" or "latest", APEX searches FIRST, on the server,
// and hands the results to the model together with the question. The model cannot skip this step.
const NOT_FACT_LOOKUP = /\b(?:remind(?:er)?|task|note|notes|memory|remember|play|song|music|weather|forecast|temperature|calculate|volume|timer|alarm)\b|\b(?:who|what)\s+(?:are|made|built|created|developed|designed|trained|is your|is apex)\s+(?:you|apex|your)\b|\bwho\s+am\s+i\b|\byour\s+(?:name|team|developer|creator|voice)\b|\bapex\b|madhu\s*priya|romit\s*kumar|gyan\s*bharti|\b(?:krish|mifzal|varenyam|shlok)\b/i;
const FACT_QUESTION = /^(?:hey |ok |okay |so |and )?(?:apex[, ]+)?(?:(?:can|could|would) you (?:please )?(?:tell|say) (?:me )?)?(?:who(?:'s| is| was| are| were| won| became| plays| played)?\b|whose\b|where(?:'s| is| was)\b|do you know\b|you know\b|tell me about\b|what do you know about\b|what(?:'s| is| was| are)\s+(?:the )?(?:latest|current|new|price|score|net worth|age|real name|full name)\b|search\b|google\b|look up\b|find out\b|information (?:about|on)\b|info (?:about|on)\b|kaun\b|कौन)/i;
const NAME_COMMAND = /^(?:hi|hello|hey|hii|yo|ok|okay|yes|no|yeah|thanks|thank you|thx|bye|good\s+\w+|stop|start|open|close|set|add|create|make|change|switch|turn|call|send|show|tell|please|help|what|how|why|are|is|do|does|did|can|could|will|would|should|i|my|me|we|you|it)\b/i;

// Rankings and records change all the time (the most-subscribed channel, the richest person, the best-selling phone): never answer them from memory.
const CHANGING_SUPERLATIVE = /\b(?:most[- ](?:subscribed|viewed|followed|liked|watched|popular|streamed|downloaded)|richest|highest[- ]grossing|best[- ]selling|top[- ]?(?:\d+|ten|five|three)|number\s*(?:one|1)|no\.?\s*1|world record|ranking|ranked|how many (?:subscribers|followers|views))\b/i;

export function needsLiveGrounding(rawText) {
  const text = String(rawText || '').trim().replace(/\s+/g, ' ');
  if (!text || text.length > 220) return false;
  const plain = text.replace(/[?!.,;:।]+$/g, '').trim();
  if (!plain || NOT_FACT_LOOKUP.test(plain)) return false;
  if (/^[\d\s+\-*/().%^=x×÷]+$/.test(plain)) return false; // arithmetic
  if (CHANGING_SUPERLATIVE.test(plain)) return true;
  // "what is photosynthesis" is general knowledge; only searched when it also asks for something current or names a person or place.
  const properNoun = plain.split(/\s+/).slice(1).some((word) => /^[A-Z][a-z]|^[ऀ-ॿ]/.test(word)) || /[ऀ-ॿ]/.test(plain);
  if (isCurrentFactQuery(plain) && (FACT_QUESTION.test(plain) || OFFICE_WORDS.test(plain) || /\?$/.test(text))) return true;
  if (OFFICE_WORDS.test(plain) && /\b(?:who|which|kaun)\b|कौन/i.test(plain)) return true;
  // "latest iPhone", "newest Samsung phone": a fresh-ness word together with a thing's name.
  if (FRESH_WORDS.test(plain) && plain.split(/\s+/).length <= 6 && !NAME_COMMAND.test(plain)) return true;
  if (FACT_QUESTION.test(plain)) {
    if (/^where\b/i.test(plain) && !properNoun) return false;
    return true;
  }
  // A bare name said or typed on its own ("Techno Gamerz", "yash actor"): look it up.
  const words = plain.split(/\s+/);
  if (words.length <= 4 && !NAME_COMMAND.test(plain) && !/\d/.test(plain) && looksLikeEntity(plain)) return true;
  return false;
}

// Compact search results the model can read: titles, dates and short facts only, at most about 3,000 characters.
export function groundingText(result) {
  const lines = [];
  for (const item of result.results || []) {
    const bits = [item.newest ? '[NEWEST] ' : '', item.headline ? '[news headline] ' : '', item.title, item.source ? ` — ${item.source}` : '', item.published ? ` (${item.published})` : ''].join('');
    const detail = clip(item.excerpt || item.snippet || '', 330);
    lines.push(`- ${bits}${detail ? `: ${detail}` : ''}`);
  }
  let text = lines.join('\n');
  if (text.length > 3000) text = `${text.slice(0, 3000)} …`;
  return text;
}

export async function groundingSearch(text, { timeoutMs = 7000 } = {}) {
  let timer;
  try {
    const result = await Promise.race([
      webSearch({ query: text, topic: 'general', timeRange: 'any' }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new WebError('the search took too long')), timeoutMs); }),
    ]);
    const body = groundingText(result);
    const currentFact = isCurrentFactQuery(text);
    if (!body) return { ok: true, empty: true, currentFact, searchedWith: result.searched_with || '', text: '' };
    return { ok: true, empty: false, currentFact, searchedWith: result.searched_with || '', retrievedAt: result.retrieved_at, note: result.freshness_note || '', text: body };
  } catch (error) {
    return { ok: false, currentFact: isCurrentFactQuery(text), error: error instanceof WebError ? error.message : 'the search failed', text: '' };
  } finally { clearTimeout(timer); }
}
