// The APEX music library: songs you pick in APEX Studio (found with the YouTube Data API) that the voice device can play.
// The list lives in the workspace data file, so Studio and the device always see the same songs ("synced").
//   GET    /api/library                 the saved songs
//   POST   /api/library                 { id, title, channel }  add one song (from a search result)
//   DELETE /api/library/<id>            remove one song         (DELETE /api/library?all=true removes everything)
//   POST   /api/library/import          { playlist }            add the songs of a public YouTube playlist (link or id)
// Playing is done through /api/device/command (cmd "library"), because the device controls its own speaker.
import { config } from './config.js';
import { readState, updateState, logActivity } from './store.js';
import { youtubeSearch } from './extras.js';

export const LIBRARY_MAX = 200;
const VIDEO_ID = /^[\w-]{11}$/;
const clip = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const decode = (v) => String(v || '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const cleanSong = (song) => ({ id: String(song.id), title: clip(decode(song.title), 140) || 'Untitled', channel: clip(decode(song.channel), 80), addedAt: song.addedAt || new Date().toISOString() });

export const getLibrary = () => (Array.isArray(readState().library) ? readState().library.filter((song) => VIDEO_ID.test(String(song?.id))) : []);
export const libraryInfo = () => { const items = getLibrary(); return { count: items.length, updatedAt: readState().libraryUpdatedAt || null }; };

// Adds songs (skipping ones already there). Returns { added, total, full }.
export async function addSongs(songs) {
  let added = 0; let full = false;
  await updateState((draft) => {
    const list = Array.isArray(draft.library) ? draft.library : [];
    for (const song of songs) {
      if (!song || !VIDEO_ID.test(String(song.id)) || list.some((item) => item.id === song.id)) continue;
      if (list.length >= LIBRARY_MAX) { full = true; break; }
      list.push(cleanSong(song)); added += 1;
    }
    draft.library = list;
    if (added) draft.libraryUpdatedAt = new Date().toISOString();
  });
  return { added, total: getLibrary().length, full };
}
export async function removeSong(id) {
  let removed = false;
  await updateState((draft) => {
    const list = Array.isArray(draft.library) ? draft.library : [];
    const next = list.filter((item) => item.id !== id);
    removed = next.length !== list.length;
    draft.library = next;
    if (removed) draft.libraryUpdatedAt = new Date().toISOString();
  });
  return removed;
}
export async function clearLibrary() { await updateState((draft) => { draft.library = []; draft.libraryUpdatedAt = new Date().toISOString(); }); }

export function playlistIdFrom(text) {
  const raw = String(text || '').trim();
  const fromUrl = /[?&]list=([\w-]{10,64})/.exec(raw);
  if (fromUrl) return fromUrl[1];
  return /^[\w-]{10,64}$/.test(raw) ? raw : '';
}
// Reads a public playlist (1 quota unit per 50 songs, much cheaper than a search).
export async function fetchPlaylist(playlistId, limit = 100) {
  const keys = config.youtubeApiKeys || [];
  if (!keys.length) throw Object.assign(new Error('YouTube is not set up. Add YOUTUBE_API_KEY to the backend .env, then restart.'), { status: 409 });
  let failure = null; let pageToken = ''; const songs = [];
  for (const key of keys) {
    failure = null; songs.length = 0; pageToken = '';
    try {
      do {
        const params = new URLSearchParams({ part: 'snippet', maxResults: '50', playlistId, key, ...(pageToken ? { pageToken } : {}) });
        const response = await fetch(`https://www.googleapis.com/youtube/v3/playlistItems?${params}`, { signal: AbortSignal.timeout(15000) });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
          const reason = data?.error?.errors?.[0]?.reason || '';
          if (reason === 'playlistNotFound' || response.status === 404) throw Object.assign(new Error('That playlist was not found. It must be public or unlisted.'), { status: 404, final: true });
          throw Object.assign(new Error(`YouTube said: ${data?.error?.message || response.status}`), { status: 502 });
        }
        for (const item of data.items || []) {
          const id = item?.snippet?.resourceId?.videoId;
          const title = item?.snippet?.title;
          if (VIDEO_ID.test(String(id)) && title && !/^(private|deleted) video$/i.test(title)) songs.push({ id, title, channel: String(item.snippet.videoOwnerChannelTitle || '').replace(/ - Topic$/, '') });
        }
        pageToken = data.nextPageToken || '';
      } while (pageToken && songs.length < limit);
      return songs.slice(0, limit);
    } catch (error) { failure = error; if (error.final) throw error; }
  }
  throw failure || new Error('YouTube playlist could not be read.');
}

export async function handleLibraryApi(request, response, url, h) {
  const { pathname } = url;
  if (!pathname.startsWith('/api/library')) return false;
  const method = request.method || 'GET';
  const send = (status, data) => { h.sendJson(response, status, data); return true; };
  const configured = Boolean((config.youtubeApiKeys || []).length);
  if (method === 'GET' && pathname === '/api/library') return send(200, { items: getLibrary(), max: LIBRARY_MAX, configured, updatedAt: readState().libraryUpdatedAt || null });
  if (method === 'GET' && pathname === '/api/library/search') {
    if (!configured) return send(409, { error: 'YouTube search is not set up. Add YOUTUBE_API_KEY to the backend .env, then restart.' });
    const q = clip(url.searchParams.get('q'), 120);
    if (q.length < 2) return send(400, { error: 'Type a song or artist to search.' });
    try {
      const have = new Set(getLibrary().map((song) => song.id));
      return send(200, { items: (await youtubeSearch(q)).map((song) => ({ ...song, inLibrary: have.has(song.id) })) });
    } catch (error) { return send(error.status || 502, { error: error.message || 'YouTube search failed.' }); }
  }
  if (method === 'POST' && pathname === '/api/library') {
    const body = await h.readJson(request);
    if (!VIDEO_ID.test(String(body?.id))) return send(400, { error: 'That is not a valid YouTube video.' });
    const result = await addSongs([{ id: body.id, title: body.title, channel: body.channel }]);
    if (result.full) return send(409, { error: `The library is full (${LIBRARY_MAX} songs). Remove some first.`, ...result });
    if (result.added) logActivity('system', `Music library: added "${clip(body.title, 60)}".`);
    return send(200, { ...result, items: getLibrary() });
  }
  if (method === 'POST' && pathname === '/api/library/import') {
    const body = await h.readJson(request);
    const playlistId = playlistIdFrom(body?.playlist);
    if (!playlistId) return send(400, { error: 'Paste a YouTube playlist link (it contains list=…).' });
    try {
      const songs = await fetchPlaylist(playlistId, 100);
      const result = await addSongs(songs);
      logActivity('system', `Music library: imported ${result.added} songs from a playlist.`);
      return send(200, { ...result, found: songs.length, items: getLibrary() });
    } catch (error) { return send(error.status || 502, { error: error.message }); }
  }
  if (method === 'DELETE' && pathname === '/api/library') {
    if (url.searchParams.get('all') !== 'true') return send(400, { error: 'Add ?all=true to remove every song.' });
    await clearLibrary(); logActivity('system', 'Music library cleared.');
    return send(200, { items: [] });
  }
  const one = /^\/api\/library\/([\w-]{11})$/.exec(pathname);
  if (method === 'DELETE' && one) {
    const removed = await removeSong(one[1]);
    return send(removed ? 200 : 404, removed ? { items: getLibrary() } : { error: 'That song is not in the library.' });
  }
  return send(404, { error: 'Library route not found.' });
}
