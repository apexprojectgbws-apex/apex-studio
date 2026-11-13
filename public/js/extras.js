// APEX Studio extras: live voice status, presentation mode, search, hardware checklist,
// demo script + fallback recording, daily summary, voice settings, backup restore, Spotify,
// and conversation export. Wired into app.js through initExtras().
const REC_KEY = 'apex-demo-recording';
const STATE_LABEL = { listening: 'LISTENING', thinking: 'THINKING', speaking: 'SPEAKING', idle: 'IDLE', offline: 'NO RECENT EVENTS', error: 'ERROR' };
const SAMPLE_RECORDING = {
  title: 'Built-in sample conversation',
  messages: [
    { role: 'user', text: 'Hey APEX, what can you do?' },
    { role: 'assistant', text: 'I can answer questions, manage your tasks and reminders, do quick calculations and keep notes.' },
    { role: 'user', text: 'Add a task to charge the ESP32 before the exhibition.' },
    { role: 'assistant', text: 'Done. I added "Charge the ESP32 before the exhibition" to your task list.' },
    { role: 'user', text: 'Remind me in ten minutes to check the speaker volume.' },
    { role: 'assistant', text: 'Okay. I will remind you in ten minutes to check the speaker volume.' },
  ],
};

export function initExtras(ctx) {
  const { ui, MAIN, api, escapeHtml: esc, svgIcon, notifyToast, askConfirm, formatRelative, formatDate, pageHead, setPage, state, refreshWorkspace, showModal, brandText } = ctx;
  const x = { search: { q: '', results: null, loading: false }, live: null, summary: null, summaryBusy: false, spotify: null, spotifyNow: null, spotifyNote: '', restoreMode: 'merge', playId: 0, present: null, spotifyFree: (() => { try { return localStorage.getItem('apex-sp-free') === '1'; } catch { return false; } })() };
  const setSpotifyFree = (value) => { x.spotifyFree = value; try { if (value) localStorage.setItem('apex-sp-free', '1'); else localStorage.removeItem('apex-sp-free'); } catch { /* optional */ } };
  const send = (path, method, body) => api.request(path, { method, body: JSON.stringify(body ?? {}) });
  const ms = (value) => (Number.isFinite(value) ? (value >= 1000 ? `${(value / 1000).toFixed(2)} s` : `${Math.round(value)} ms`) : '—');
  const sleep = (time) => new Promise((resolve) => setTimeout(resolve, time));

  // ---- Live voice status -------------------------------------------------------
  function liveCardHtml(live) {
    const head = `<div class="panel-head"><div><h2 class="panel-title">Live voice status</h2><span class="panel-meta">UPDATES EVERY 5 SECONDS</span></div><button class="button small" data-x="present-open">Presentation mode ${svgIcon('upright', 13)}</button></div>`;
    let body;
    if (!live) body = '<div class="empty-inline">Checking voice devices…</div>';
    else if (!live.devices.length) body = '<div class="empty-inline">No voice device has reported yet. When the voice server posts its first event, the device appears here.</div>';
    else body = `<div class="x-live-list">${live.devices.map((d) => `<div class="x-live-row"><span class="x-dot ${esc(d.state)}" aria-hidden="true"></span><div class="x-live-main"><strong>${esc(brandText(d.name))}</strong><small>${esc(STATE_LABEL[d.state] || d.state)} · last event ${esc(formatRelative(d.lastEventAt))}${Number.isFinite(d.lastLatencyMs) ? ` · last response ${esc(ms(d.lastLatencyMs))}` : ''}</small>${d.lastUserText ? `<p class="x-live-said"><b>You</b> ${esc(d.lastUserText)}</p>` : ''}${d.lastAssistantText ? `<p class="x-live-said"><b>APEX</b> ${esc(d.lastAssistantText)}</p>` : ''}</div></div>`).join('')}</div>`;
    return `${head}<div class="panel-body">${body}<p class="settings-footnote">Status is inferred from the events your voice server sends. A device that is quiet shows as idle, then "no recent events" after 10 minutes.</p></div>`;
  }
  async function fetchLive() {
    try { x.live = await api.request('/api/voice/live'); } catch { return; }
    const slot = MAIN.querySelector('#liveCardSlot');
    if (slot) slot.innerHTML = liveCardHtml(x.live);
    if (x.present) paintPresent();
  }
  setInterval(() => { if (document.visibilityState === 'visible' && MAIN.querySelector('#liveCardSlot') && !x.present) void fetchLive(); }, 5000);

  // ---- Daily summary --------------------------------------------------------------
  function summaryHtml() {
    const s = x.summary;
    return `<div class="panel-head"><div><h2 class="panel-title">Daily summary</h2><span class="panel-meta">LAST 24 HOURS</span></div><div class="button-row">${s ? '<button class="button small" data-x="summary-download">Download .txt</button>' : ''}<button class="button small primary" data-x="summary" ${x.summaryBusy ? 'disabled' : ''}>${x.summaryBusy ? 'Writing…' : s ? 'Write again' : 'Write today’s summary'}</button></div></div><div class="panel-body">${s ? `<p class="x-summary">${esc(s.text).replace(/\n/g, '<br>')}</p><p class="settings-footnote">${s.mode === 'ai' ? 'Written by the AI model from your activity.' : 'Built from your activity without AI.'}${s.note ? ` AI was unavailable: ${esc(s.note)}` : ''}</p>` : '<div class="empty-inline">Press the button to summarise voice messages, tasks and hardware progress from the last 24 hours.</div>'}</div>`;
  }
  function paintSummary() { const slot = MAIN.querySelector('#xSummarySlot'); if (slot) slot.innerHTML = summaryHtml(); }

  // ---- Search ---------------------------------------------------------------------------
  const TYPE_LABEL = { task: 'TASK', reminder: 'REMINDER', note: 'NOTE', memory: 'MEMORY', voice: 'VOICE' };
  function searchResultsHtml() {
    const s = x.search;
    if (s.q.trim().length < 2) return '<div class="empty-inline">Type at least two letters. Search covers tasks, notes, reminders, saved memories and voice transcripts.</div>';
    if (s.loading && !s.results) return '<div class="empty-inline">Searching…</div>';
    if (!s.results) return '';
    if (!s.results.length) return `<div class="empty-inline">No matches for “${esc(s.q.trim())}”.</div>`;
    return `<div class="x-result-list">${s.results.map((r) => `<button class="x-result" data-x="go" data-to="${esc(r.page)}" data-rid="${esc(r.id)}" data-key="${esc(r.conversationKey || '')}"><span class="x-result-type">${TYPE_LABEL[r.type] || 'ITEM'}</span><span class="x-result-main"><strong>${esc(r.title)}</strong><small>${esc(r.snippet)}</small></span><time>${esc(r.at ? formatDate(r.at, { month: 'short', day: 'numeric' }) : '')}</time></button>`).join('')}</div><p class="settings-footnote">${s.results.length} result${s.results.length === 1 ? '' : 's'}</p>`;
  }
  function renderSearch() {
    return `${pageHead('search')}<form class="x-search-form" onsubmit="return false"><label class="search-field"><span>${svgIcon('search', 16)}</span><input id="xSearchInput" type="search" value="${esc(x.search.q)}" placeholder="Search everything…" aria-label="Search everything" autocomplete="off" maxlength="80" /></label></form><div id="xSearchResults">${searchResultsHtml()}</div>`;
  }
  let searchTimer = 0;
  function onSearchInput(value) {
    x.search.q = value;
    clearTimeout(searchTimer);
    const paint = () => { const box = MAIN.querySelector('#xSearchResults'); if (box) box.innerHTML = searchResultsHtml(); };
    if (value.trim().length < 2) { x.search.results = null; paint(); return; }
    searchTimer = setTimeout(async () => {
      const asked = x.search.q;
      x.search.loading = true;
      try {
        const data = await api.request(`/api/search?q=${encodeURIComponent(asked.trim())}`);
        if (x.search.q === asked) { x.search.results = data.results || []; }
      } catch (error) { if (x.search.q === asked) { x.search.results = []; notifyToast(error.message, 'error'); } }
      x.search.loading = false;
      paint();
    }, 250);
  }

  // ---- Hardware checklist -------------------------------------------------------------
  const hardwareItems = () => (state().hardware || []).map((item) => ({ ...item }));
  async function saveHardware(items) { await send('/api/hardware', 'PUT', { items }); await refreshWorkspace({ quiet: true }); }
  function renderHardware() {
    const items = state().hardware || [];
    const done = items.filter((item) => item.done).length;
    const pct = items.length ? Math.round((done / items.length) * 100) : 0;
    const rows = items.map((item) => `<div class="x-hw-row ${item.done ? 'is-done' : ''}"><button class="check-button ${item.done ? 'done' : ''}" data-x="hw-toggle" data-hid="${esc(item.id)}" aria-label="${item.done ? 'Mark not done' : 'Mark done'}: ${esc(item.title)}">${item.done ? svgIcon('check', 12) : ''}</button><div class="x-hw-main"><div class="x-hw-title">${esc(item.title)}</div><input class="x-hw-note" data-x-note data-hid="${esc(item.id)}" maxlength="500" placeholder="Notes, measurements, photo link…" value="${esc(item.note || '')}" aria-label="Notes for ${esc(item.title)}" /></div><button class="row-icon-button" data-x="hw-delete" data-hid="${esc(item.id)}" aria-label="Delete ${esc(item.title)}" title="Delete item">${svgIcon('x', 14)}</button></div>`).join('');
    return `${pageHead('hardware')}<section class="panel"><div class="panel-head"><div><h2 class="panel-title">Build progress</h2><span class="panel-meta">${done} OF ${items.length} DONE</span></div><strong class="x-pct">${pct}%</strong></div><div class="panel-body"><div class="x-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}" aria-label="Hardware checklist progress"><span style="width:${pct}%"></span></div></div></section>
    <section class="panel" style="margin-top:17px"><div class="panel-head"><h2 class="panel-title">Checklist</h2><span class="panel-meta">TICK ITEMS OFF AS YOU TEST</span></div><div class="panel-body">${rows || '<div class="empty-inline">No items yet. Add your first one below.</div>'}<div class="x-hw-add"><input id="xHwNew" maxlength="120" placeholder="Add a check, e.g. Battery lasts one hour" aria-label="New checklist item" /><button class="button primary" data-x="hw-add">${svgIcon('plus', 14)} Add</button></div></div></section>`;
  }

  // ---- Demo script + fallback recording -----------------------------------------------------
  function getRecording() {
    const saved = state().demo?.recording;
    if (saved?.messages?.length) return saved;
    try { const local = JSON.parse(localStorage.getItem(REC_KEY) || 'null'); if (local?.messages?.length) return local; } catch { /* no local copy */ }
    return null;
  }
  async function saveDemo(patch) {
    const current = state().demo || { script: [], recording: null };
    const next = { script: current.script || [], recording: current.recording || null, ...patch };
    const result = await send('/api/demo', 'PUT', next);
    try { if (result.demo.recording) localStorage.setItem(REC_KEY, JSON.stringify(result.demo.recording)); else localStorage.removeItem(REC_KEY); } catch { /* storage optional */ }
    await refreshWorkspace({ quiet: true });
  }
  function renderDemo() {
    const demo = state().demo || { script: [], recording: null };
    const rec = getRecording();
    const script = (demo.script || []).map((line, i) => `<div class="x-script-row"><span class="x-script-n">${String(i + 1).padStart(2, '0')}</span><span class="x-script-q">${esc(line)}</span><button class="button small" data-x="demo-ask" data-i="${i}">Ask APEX</button></div>`).join('');
    return `${pageHead('demo', '<button class="button primary" data-x="present-open">Presentation mode ' + svgIcon('upright', 13) + '</button>')}
    <div class="x-two-col"><section class="panel"><div class="panel-head"><div><h2 class="panel-title">Demo script</h2><span class="panel-meta">QUESTIONS TO ASK ON THE DAY</span></div></div><div class="panel-body">${script || '<div class="empty-inline">No script yet. Write one below.</div>'}<div class="field" style="margin-top:14px"><label for="xScriptText">Edit script <span class="muted">(one question per line, up to 20)</span></label><textarea id="xScriptText" rows="6" maxlength="4000">${esc((demo.script || []).join('\n'))}</textarea></div><button class="button primary" data-x="script-save">Save script ${svgIcon('check', 14)}</button></div></section>
    <section class="panel"><div class="panel-head"><div><h2 class="panel-title">Fallback recording</h2><span class="panel-meta">IF WI-FI OR THE BOARD FAILS</span></div></div><div class="panel-body"><p class="x-note-text">${rec ? `Saved: <strong>${esc(rec.title)}</strong> (${rec.messages.length} messages). It plays from this browser even without the server.` : 'No recording saved. Open Conversations, choose one and press “Use as demo recording”. Until then the built-in sample plays.'}</p><div class="button-row"><button class="button primary" data-x="play">${svgIcon('arrow', 14)} Play ${rec ? 'recording' : 'sample'}</button>${rec && state().demo?.recording ? '<button class="button" data-x="rec-remove">Remove recording</button>' : ''}</div></div></section></div>`;
  }
  async function playMessages(title, messages) {
    const id = ++x.playId;
    showModal(title, '<div class="x-play" id="xPlay" aria-live="polite"></div><div class="modal-form-actions"><button class="button primary" data-action="close-modal">Close</button></div>', 'DEMO / PLAYBACK');
    const box = document.getElementById('xPlay');
    for (let i = 0; i < messages.length; i += 1) {
      await sleep(i ? 1300 : 300);
      if (id !== x.playId || !box.isConnected) return;
      const m = messages[i];
      const row = document.createElement('div');
      row.className = `x-play-msg ${m.role === 'assistant' ? 'assistant' : 'user'}`;
      const who = document.createElement('b'); who.textContent = m.role === 'assistant' ? 'APEX' : 'YOU';
      const body = document.createElement('p'); body.textContent = m.text;
      row.append(who, body); box.append(row); box.scrollTop = box.scrollHeight;
    }
  }

  // ---- Conversation export -----------------------------------------------------------------------
  function findConversation(id) { return (ui.xiaozhiConversations || []).find((item) => item.id === id); }
  function conversationText(c) {
    const stamp = (t) => new Date(t).toLocaleString();
    return `APEX conversation\n${brandText(c.deviceName)} · started ${stamp(c.startedAt)} · ${c.messageCount} messages\n\n${(c.messages || []).map((m) => `[${stamp(m.timestamp)}] ${m.role === 'assistant' ? 'APEX' : 'User'}: ${m.text}`).join('\n')}\n`;
  }
  function downloadText(name, content) {
    const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
    const link = document.createElement('a'); link.href = url; link.download = name; document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function printConversation(c) {
    const rows = (c.messages || []).map((m) => `<div class="m ${m.role === 'assistant' ? 'a' : 'u'}"><b>${m.role === 'assistant' ? 'APEX' : 'User'}</b> <small>${esc(new Date(m.timestamp).toLocaleString())}</small><p>${esc(m.text)}</p></div>`).join('');
    const html = `<!doctype html><meta charset="utf-8"><title>APEX conversation</title><style>body{font:14px/1.5 system-ui,sans-serif;margin:32px;color:#111}h1{font-size:20px;margin:0 0 4px}.meta{color:#666;margin-bottom:20px}.m{margin:0 0 14px;padding:10px 14px;border-left:3px solid #111;break-inside:avoid}.m.a{border-color:#999;background:#f4f4f1}small{color:#777}p{margin:4px 0 0;white-space:pre-wrap}</style><h1>APEX conversation</h1><div class="meta">${esc(brandText(c.deviceName))} · ${esc(new Date(c.startedAt).toLocaleString())} · ${c.messageCount} messages</div>${rows}`;
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:fixed;width:0;height:0;border:0;visibility:hidden';
    frame.srcdoc = html;
    frame.onload = () => { try { frame.contentWindow.focus(); frame.contentWindow.print(); } catch { notifyToast('Could not open the print dialog.', 'error'); } setTimeout(() => frame.remove(), 60000); };
    document.body.append(frame);
  }
  function conversationButtons(c) {
    if (!c || !(c.messages || []).length) return '';
    return `<div class="x-conv-actions"><button class="button small" data-x="conv-txt" data-cid="${esc(c.id)}">Download .txt</button><button class="button small" data-x="conv-print" data-cid="${esc(c.id)}">Print / PDF</button><button class="button small" data-x="conv-demo" data-cid="${esc(c.id)}">Use as demo recording</button></div>`;
  }

  // ---- Settings cards: voice + backup ---------------------------------------------------------------
  function voiceSettingsCard() {
    const v = state().settings.voice || { language: 'auto', wakeSensitivity: 50, volume: 70 };
    return `<section class="settings-card"><span class="eyebrow">07 / VOICE DEVICE</span><h3>Language, wake word and volume</h3><p>Saved here, then read by your voice server from <code>GET /api/voice/config</code>. Studio cannot change the board by itself; the voice server must apply these values.</p><div class="field"><label for="xVoiceLang">Speech language</label><select id="xVoiceLang"><option value="auto" ${v.language === 'auto' ? 'selected' : ''}>Auto-detect</option><option value="en" ${v.language === 'en' ? 'selected' : ''}>English</option><option value="hi" ${v.language === 'hi' ? 'selected' : ''}>Hindi</option></select></div><div class="field"><label for="xVoiceSens">Wake-word sensitivity <output id="xVoiceSensOut">${v.wakeSensitivity}</output>%</label><input class="x-range" id="xVoiceSens" type="range" min="0" max="100" step="5" value="${v.wakeSensitivity}" /></div><div class="field"><label for="xVoiceVol">Speaker volume <output id="xVoiceVolOut">${v.volume}</output>%</label><input class="x-range" id="xVoiceVol" type="range" min="0" max="100" step="5" value="${v.volume}" /></div><button class="button primary" data-x="voice-save">Save voice settings ${svgIcon('check', 14)}</button></section>`;
  }
  function backupCard() {
    return `<section class="settings-card"><span class="eyebrow">08 / BACKUP</span><h3>Back up and restore</h3><p>Export a JSON copy of your tasks, reminders, notes, memories, hardware checklist and demo script, and bring it back later. Voice conversations are not part of the backup.</p><div class="button-row"><button class="button" data-action="export-data">Export backup ${svgIcon('upright', 13)}</button><button class="button" data-x="restore-pick" data-mode="merge">Restore (add missing)</button><button class="button danger" data-x="restore-pick" data-mode="replace">Restore (replace all)</button></div><input type="file" id="xRestoreFile" accept="application/json,.json" hidden /><p class="settings-footnote">“Add missing” keeps everything you have and adds items from the file. “Replace all” swaps your lists for the file’s.</p></section>`;
  }
  async function restoreFromFile(file) {
    if (!file) return;
    let parsed;
    try { parsed = JSON.parse(await file.text()); } catch { return notifyToast('That file is not valid JSON.', 'error'); }
    if (x.restoreMode === 'replace' && !(await askConfirm('Replace your tasks, reminders, notes and memories with this backup? This cannot be undone.'))) return;
    try {
      const result = await send('/api/restore', 'POST', { mode: x.restoreMode, data: parsed.data && typeof parsed.data === 'object' ? parsed.data : parsed });
      const c = result.counts || {};
      notifyToast(`Backup restored: ${c.tasks ?? 0} tasks, ${c.reminders ?? 0} reminders, ${c.notes ?? 0} notes, ${c.memories ?? 0} memories ${x.restoreMode === 'replace' ? 'loaded' : 'added'}.`);
      await refreshWorkspace({ quiet: true });
    } catch (error) { notifyToast(error.message, 'error', 6000); }
  }

  // ---- Spotify ------------------------------------------------------------------------------------------------
  function spotifyInner() {
    const sp = x.spotify;
    const now = x.spotifyNow;
    const connected = Boolean(sp?.connected);
    const state = !sp ? 'CHECKING' : connected ? 'CONNECTED' : sp.configured ? 'NOT CONNECTED' : 'NEEDS SETUP';
    let copy; let buttons = '';
    if (!sp) copy = 'Checking Spotify…';
    else if (!sp.configured) {
      copy = `Create an app at developer.spotify.com, add this redirect address to it, then put SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET in the backend .env and restart: <code>${esc(sp.redirectUri)}</code>`;
      buttons = '<button class="button small" data-x="sp-copy">Copy redirect address</button>';
    } else if (!connected) {
      copy = 'Sign in to Spotify so APEX can show what is playing and control playback. Controls need Spotify Premium and a device that is open (phone or computer).';
      buttons = '<button class="button small primary" data-x="sp-login">Connect Spotify</button>';
    } else {
      copy = now?.active ? `${now.playing ? 'Playing' : 'Paused'}: <strong>${esc(now.title || 'Unknown track')}</strong>${now.artists ? ` · ${esc(now.artists)}` : ''}${now.device ? ` on ${esc(now.device)}` : ''}` : 'Nothing is playing. Open Spotify on a device and start a song, then press refresh.';
      if (x.spotifyFree) {
        copy += '<br><span class="x-sp-note x-sp-free">Free Spotify account: APEX shows what is playing. Spotify only allows play, pause and skip from outside its own app on Premium, so use the Spotify app for those.</span>';
        buttons = '<button class="button small" data-x="sp-refresh">Refresh</button><button class="button small" data-x="sp-retry">Try controls again</button><button class="button small danger" data-x="sp-disconnect">Disconnect</button>';
      } else {
        if (x.spotifyNote) copy += `<br><span class="x-sp-note">${esc(x.spotifyNote)}</span>`;
        buttons = `<button class="row-icon-button" data-x="sp-prev" aria-label="Previous track" title="Previous">⏮</button><button class="row-icon-button" data-x="sp-toggle" aria-label="${now?.playing ? 'Pause' : 'Play'}" title="${now?.playing ? 'Pause' : 'Play'}">${now?.playing ? '⏸' : '▶'}</button><button class="row-icon-button" data-x="sp-next" aria-label="Next track" title="Next">⏭</button><button class="button small" data-x="sp-refresh">Refresh</button><button class="button small danger" data-x="sp-disconnect">Disconnect</button>`;
      }
    }
    return `<div class="connection-top"><div class="connection-icon">${svgIcon('music', 21)}</div><span class="connection-state ${connected ? 'connected' : ''}">${state}</span></div><h3>Spotify</h3><p>${copy}</p><div class="connection-card-footer"><span class="connection-meta">INTEGRATION / OAUTH</span><div class="button-row">${buttons}</div></div>`;
  }
  function paintSpotify() { const card = MAIN.querySelector('#xSpotifyCard'); if (card) card.innerHTML = spotifyInner(); }
  async function loadSpotify() {
    try {
      x.spotify = await api.request('/api/spotify/status');
      paintSpotify();
      if (x.spotify.connected) {
        try { x.spotifyNow = await api.request('/api/spotify/now'); x.spotifyNote = ''; }
        catch (error) { x.spotifyNote = error.message; if (/connect Spotify again/i.test(error.message)) x.spotify.connected = false; }
        paintSpotify();
      }
    } catch { /* leave the card as it was */ }
  }
  async function spotifyControl(action) {
    try { x.spotifyNow = await send('/api/spotify/control', 'POST', { action }); x.spotifyNote = ''; setSpotifyFree(false); }
    catch (error) {
      x.spotifyNote = error.message;
      if (/Premium/i.test(error.message)) { setSpotifyFree(true); x.spotifyNote = ''; }
    }
    paintSpotify();
  }

  // ---- Presentation mode ----------------------------------------------------------------------------------------
  function paintPresent() {
    const el = x.present?.el;
    if (!el || !el.isConnected) return;
    const live = x.live;
    const top = live?.devices?.[0];
    el.querySelector('#xpState').textContent = top ? (STATE_LABEL[top.state] || top.state.toUpperCase()) : 'WAITING FOR THE VOICE DEVICE';
    el.querySelector('#xpState').dataset.state = top?.state || 'offline';
    const feed = el.querySelector('#xpFeed');
    const items = (live?.recent || []).slice(-5);
    feed.replaceChildren(...items.map((m, i) => {
      const row = document.createElement('div');
      row.className = `xp-msg ${m.role === 'assistant' ? 'assistant' : 'user'}${i === items.length - 1 ? ' latest' : ''}`;
      const who = document.createElement('b'); who.textContent = m.role === 'assistant' ? 'APEX' : 'YOU';
      const body = document.createElement('p'); body.textContent = m.text;
      row.append(who, body); return row;
    }));
    const m = x.present.metrics;
    el.querySelector('#xpStats').innerHTML = `<div><span>LAST RESPONSE</span><strong>${esc(ms(top?.lastLatencyMs))}</strong></div><div><span>AVERAGE (24 H)</span><strong>${esc(ms(m?.avgResponseMs))}</strong></div><div><span>MESSAGES (24 H)</span><strong>${m ? m.messageCount : '—'}</strong></div>`;
  }
  function closePresent() {
    const p = x.present; if (!p) return;
    clearInterval(p.timer); clearInterval(p.metricsTimer);
    document.removeEventListener('keydown', p.onKey, true);
    p.el.remove(); x.present = null;
    const shell = document.getElementById('appShell'); if (shell) shell.inert = false;
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
  }
  function openPresent() {
    if (x.present) return;
    const el = document.createElement('div');
    el.className = 'x-present'; el.id = 'xPresent'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Presentation mode');
    el.innerHTML = '<button class="x-present-close" data-x="present-close" aria-label="Exit presentation mode">EXIT ✕</button><img class="x-present-logo" src="/assets/apex-logo-white.png" alt="APEX" /><div class="x-present-state" id="xpState" role="status" aria-live="polite">…</div><div class="x-present-feed" id="xpFeed" aria-live="polite"></div><div class="x-present-stats" id="xpStats"></div>';
    document.body.append(el);
    const shell = document.getElementById('appShell'); if (shell) shell.inert = true;
    const onKey = (event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closePresent(); } };
    document.addEventListener('keydown', onKey, true);
    x.present = { el, onKey, metrics: null, timer: setInterval(() => { if (document.visibilityState === 'visible') void fetchLive(); }, 2000), metricsTimer: 0 };
    const loadMetrics = async () => { try { const m = await api.xiaozhiMetrics('24h'); if (x.present) { x.present.metrics = m; paintPresent(); } } catch { /* optional */ } };
    x.present.metricsTimer = setInterval(loadMetrics, 15000);
    el.addEventListener('click', onClick);
    el.querySelector('.x-present-close').focus({ preventScroll: true });
    try { el.requestFullscreen?.().catch(() => {}); } catch { /* fullscreen is optional */ }
    paintPresent(); void fetchLive(); void loadMetrics();
  }

  // ---- Events ------------------------------------------------------------------------------------------------------------
  async function onClick(event) {
    const t = event.target.closest('[data-x]');
    if (!t) return;
    const act = t.dataset.x;
    try {
      switch (act) {
        case 'present-open': openPresent(); break;
        case 'present-close': closePresent(); break;
        case 'go': {
          if (t.dataset.to === 'notes' && t.dataset.rid) ui.selectedNoteId = t.dataset.rid;
          if (t.dataset.to === 'conversations') { ui.xiaozhiConversationOffset = 0; if (t.dataset.key) ui.selectedXiaoZhiConversationId = t.dataset.key; }
          if (ui.noteDirty && !(await askConfirm('You have unsaved note changes. Leave this page and discard them?'))) break;
          ui.noteDirty = false;
          setPage(t.dataset.to);
          break;
        }
        case 'summary': {
          x.summaryBusy = true; paintSummary();
          try { x.summary = await send('/api/summary/daily', 'POST', {}); } finally { x.summaryBusy = false; paintSummary(); }
          break;
        }
        case 'summary-download': if (x.summary) downloadText(`apex-summary-${new Date().toISOString().slice(0, 10)}.txt`, `APEX daily summary\n\n${x.summary.text}\n`); break;
        case 'hw-toggle': { const items = hardwareItems(); const item = items.find((i) => i.id === t.dataset.hid); if (item) { item.done = !item.done; await saveHardware(items); } break; }
        case 'hw-delete': { if (await askConfirm('Delete this checklist item?')) { await saveHardware(hardwareItems().filter((i) => i.id !== t.dataset.hid)); } break; }
        case 'hw-add': {
          const input = MAIN.querySelector('#xHwNew'); const title = input?.value.trim();
          if (!title) { notifyToast('Type the check you want to add first.', 'error'); break; }
          const items = hardwareItems(); if (items.length >= 40) { notifyToast('The checklist is full (40 items).', 'error'); break; }
          items.push({ id: `hw_${Date.now().toString(36)}`, title, done: false, note: '' });
          await saveHardware(items); break;
        }
        case 'script-save': {
          const lines = String(MAIN.querySelector('#xScriptText')?.value || '').split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 20);
          await saveDemo({ script: lines }); notifyToast('Demo script saved.'); break;
        }
        case 'demo-ask': {
          const line = (state().demo?.script || [])[Number(t.dataset.i)];
          if (line) { setPage('assistant'); await ctx.sendChat(line); }
          break;
        }
        case 'play': { const rec = getRecording() || SAMPLE_RECORDING; await playMessages(rec.title, rec.messages); break; }
        case 'rec-remove': if (await askConfirm('Delete the saved fallback recording?')) { await saveDemo({ recording: null }); notifyToast('Recording removed.'); } break;
        case 'conv-txt': { const c = findConversation(t.dataset.cid); if (c) downloadText(`apex-conversation-${new Date().toISOString().slice(0, 10)}.txt`, conversationText(c)); break; }
        case 'conv-print': { const c = findConversation(t.dataset.cid); if (c) printConversation(c); break; }
        case 'conv-demo': {
          const c = findConversation(t.dataset.cid); if (!c) break;
          const messages = (c.messages || []).slice(0, 60).map((m) => ({ role: m.role, text: m.text }));
          await saveDemo({ recording: { title: `${brandText(c.deviceName)} · ${formatDate(c.startedAt, { dateStyle: 'medium', timeStyle: 'short' })}`, messages } });
          notifyToast('Saved as your fallback demo recording.'); break;
        }
        case 'voice-save': {
          const body = { language: MAIN.querySelector('#xVoiceLang')?.value, wakeSensitivity: Number(MAIN.querySelector('#xVoiceSens')?.value), volume: Number(MAIN.querySelector('#xVoiceVol')?.value) };
          await send('/api/voice/settings', 'PUT', body); await refreshWorkspace({ quiet: true }); notifyToast('Voice settings saved.'); break;
        }
        case 'restore-pick': x.restoreMode = t.dataset.mode === 'replace' ? 'replace' : 'merge'; MAIN.querySelector('#xRestoreFile')?.click(); break;
        case 'sp-copy': try { await navigator.clipboard.writeText(x.spotify?.redirectUri || ''); notifyToast('Redirect address copied.'); } catch { notifyToast('Clipboard blocked. Copy the address from the card.', 'error'); } break;
        case 'sp-login': { const r = await send('/api/spotify/login', 'POST', {}); if (r.url) location.href = r.url; break; }
        case 'sp-refresh': await loadSpotify(); break;
        case 'sp-retry': setSpotifyFree(false); x.spotifyNote = ''; paintSpotify(); break;
        case 'sp-prev': await spotifyControl('previous'); break;
        case 'sp-next': await spotifyControl('next'); break;
        case 'sp-toggle': await spotifyControl(x.spotifyNow?.playing ? 'pause' : 'play'); break;
        case 'sp-disconnect': if (await askConfirm('Disconnect Spotify from APEX Studio?')) { await send('/api/spotify/disconnect', 'POST', {}); setSpotifyFree(false); x.spotifyNow = null; x.spotifyNote = ''; await loadSpotify(); notifyToast('Spotify disconnected.'); } break;
        default: break;
      }
    } catch (error) { notifyToast(error.message, 'error', 6000); }
  }
  MAIN.addEventListener('click', onClick);
  document.getElementById('modalBody')?.addEventListener('click', onClick);
  MAIN.addEventListener('input', (event) => {
    const t = event.target;
    if (t.id === 'xSearchInput') onSearchInput(t.value);
    else if (t.id === 'xVoiceSens') MAIN.querySelector('#xVoiceSensOut').textContent = t.value;
    else if (t.id === 'xVoiceVol') MAIN.querySelector('#xVoiceVolOut').textContent = t.value;
  });
  MAIN.addEventListener('change', async (event) => {
    const t = event.target;
    if (t.matches('[data-x-note]')) {
      const items = hardwareItems(); const item = items.find((i) => i.id === t.dataset.hid);
      if (item && item.note !== t.value.trim()) { item.note = t.value.trim(); try { await saveHardware(items); notifyToast('Note saved.'); } catch (error) { notifyToast(error.message, 'error'); } }
    } else if (t.id === 'xRestoreFile') { const file = t.files?.[0]; t.value = ''; await restoreFromFile(file); }
  });
  MAIN.addEventListener('keydown', (event) => { if (event.key === 'Enter' && event.target.id === 'xHwNew') { event.preventDefault(); MAIN.querySelector('[data-x="hw-add"]')?.click(); } });

  // Called by app.js after every page render to fill the async slots.
  function mountSlots() {
    if (MAIN.querySelector('#liveCardSlot')) { MAIN.querySelector('#liveCardSlot').innerHTML = liveCardHtml(x.live); void fetchLive(); }
    if (MAIN.querySelector('#xSummarySlot')) paintSummary();
    if (MAIN.querySelector('#xSpotifyCard')) { paintSpotify(); void loadSpotify(); }
    if (ui.page === 'search') MAIN.querySelector('#xSearchInput')?.focus({ preventScroll: true });
  }

  return {
    renderers: { search: renderSearch, hardware: renderHardware, demo: renderDemo },
    mountSlots, voiceSettingsCard, backupCard, conversationButtons, openPresent,
    spotifyCardHtml: '<article class="connection-card" id="xSpotifyCard"></article>',
    liveSlotHtml: '<section class="panel x-live" id="liveCardSlot" style="margin-bottom:17px"></section>',
    summarySlotHtml: '<section class="panel" id="xSummarySlot" style="margin-top:17px"></section>',
  };
}
