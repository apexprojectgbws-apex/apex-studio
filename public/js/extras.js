// APEX Studio extras: search, hardware checklist, demo script + fallback recording, daily summary,
// backup restore and YouTube music. Wired into app.js through initExtras().
const REC_KEY = 'apex-demo-recording';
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
  const { ui, MAIN, api, escapeHtml: esc, svgIcon, notifyToast, askConfirm, formatRelative, formatDate, pageHead, setPage, state, refreshWorkspace, mutate, showModal } = ctx;
  const x = { search: { q: '', results: null, loading: false }, summary: null, summaryBusy: false, music: { configured: null, q: '', items: [], index: -1, loading: false, error: '', title: '' }, restoreMode: 'merge', playId: 0 };
  const send = (path, method, body) => api.request(path, { method, body: JSON.stringify(body ?? {}) });
  const sleep = (time) => new Promise((resolve) => setTimeout(resolve, time));

  // ---- Daily summary --------------------------------------------------------------
  function summaryHtml() {
    const s = x.summary;
    return `<div class="panel-head"><div><h2 class="panel-title">Daily summary</h2><span class="panel-meta">LAST 24 HOURS</span></div><div class="button-row">${s ? '<button class="button small" data-x="summary-download">Download .txt</button>' : ''}<button class="button small primary" data-x="summary" ${x.summaryBusy ? 'disabled' : ''}>${x.summaryBusy ? 'Writing…' : s ? 'Write again' : 'Write today’s summary'}</button></div></div><div class="panel-body">${s ? `<p class="x-summary">${esc(s.text).replace(/\n/g, '<br>')}</p><p class="settings-footnote">${s.mode === 'ai' ? 'Written by the AI model from your activity.' : 'Built from your activity without AI.'}${s.note ? ` AI was unavailable: ${esc(s.note)}` : ''}</p>` : '<div class="empty-inline">Press the button to summarise tasks and hardware progress from the last 24 hours.</div>'}</div>`;
  }
  function paintSummary() { const slot = MAIN.querySelector('#xSummarySlot'); if (slot) slot.innerHTML = summaryHtml(); }

  // ---- Search ---------------------------------------------------------------------------
  const TYPE_LABEL = { task: 'TASK', reminder: 'REMINDER', note: 'NOTE', memory: 'MEMORY' };
  function searchResultsHtml() {
    const s = x.search;
    if (s.q.trim().length < 2) return '<div class="empty-inline">Type at least two letters. Search covers tasks, notes, reminders and saved memories.</div>';
    if (s.loading && !s.results) return '<div class="empty-inline">Searching…</div>';
    if (!s.results) return '';
    if (!s.results.length) return `<div class="empty-inline">No matches for “${esc(s.q.trim())}”.</div>`;
    return `<div class="x-result-list">${s.results.map((r) => `<button class="x-result" data-x="go" data-to="${esc(r.page)}" data-rid="${esc(r.id)}"><span class="x-result-type">${TYPE_LABEL[r.type] || 'ITEM'}</span><span class="x-result-main"><strong>${esc(r.title)}</strong><small>${esc(r.snippet)}</small></span><time>${esc(r.at ? formatDate(r.at, { month: 'short', day: 'numeric' }) : '')}</time></button>`).join('')}</div><p class="settings-footnote">${s.results.length} result${s.results.length === 1 ? '' : 's'}</p>`;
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
  async function saveHardware(items) { await mutate((s) => { s.hardware = items; }, () => send('/api/hardware', 'PUT', { items }), (s, result) => { if (Array.isArray(result.items)) s.hardware = result.items; }); }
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
    const result = await mutate((s) => { s.demo = next; }, () => send('/api/demo', 'PUT', next), (s, answer) => { if (answer.demo) s.demo = answer.demo; });
    try { if (result.demo.recording) localStorage.setItem(REC_KEY, JSON.stringify(result.demo.recording)); else localStorage.removeItem(REC_KEY); } catch { /* storage optional */ }
  }
  function renderDemo() {
    const demo = state().demo || { script: [], recording: null };
    const rec = getRecording();
    const script = (demo.script || []).map((line, i) => `<div class="x-script-row"><span class="x-script-n">${String(i + 1).padStart(2, '0')}</span><span class="x-script-q">${esc(line)}</span><button class="button small" data-x="demo-ask" data-i="${i}">Ask APEX</button></div>`).join('');
    return `${pageHead('demo')}
    <div class="x-two-col"><section class="panel"><div class="panel-head"><div><h2 class="panel-title">Demo script</h2><span class="panel-meta">QUESTIONS TO ASK ON THE DAY</span></div></div><div class="panel-body">${script || '<div class="empty-inline">No script yet. Write one below.</div>'}<div class="field" style="margin-top:14px"><label for="xScriptText">Edit script <span class="muted">(one question per line, up to 20)</span></label><textarea id="xScriptText" rows="6" maxlength="4000">${esc((demo.script || []).join('\n'))}</textarea></div><button class="button primary" data-x="script-save">Save script ${svgIcon('check', 14)}</button></div></section>
    <section class="panel"><div class="panel-head"><div><h2 class="panel-title">Fallback recording</h2><span class="panel-meta">IF WI-FI OR THE BOARD FAILS</span></div></div><div class="panel-body"><p class="x-note-text">${rec ? `Saved: <strong>${esc(rec.title)}</strong> (${rec.messages.length} messages). It plays from this browser even without the server.` : 'No recording saved. The built-in sample plays.'}</p><div class="button-row"><button class="button primary" data-x="play">${svgIcon('arrow', 14)} Play ${rec ? 'recording' : 'sample'}</button>${rec && state().demo?.recording ? '<button class="button" data-x="rec-remove">Remove recording</button>' : ''}</div></div></section></div>`;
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

  // ---- Text download ------------------------------------------------------------------------------
  function downloadText(name, content) {
    const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
    const link = document.createElement('a'); link.href = url; link.download = name; document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ---- Settings card: backup ---------------------------------------------------------------
  function backupCard() {
    return `<section class="settings-card"><span class="eyebrow">08 / BACKUP</span><h3>Back up and restore</h3><p>Export a JSON copy of your tasks, reminders, notes, memories, hardware checklist and demo script, and bring it back later.</p><div class="button-row"><button class="button" data-action="export-data">Export backup ${svgIcon('upright', 13)}</button><button class="button" data-x="restore-pick" data-mode="merge">Restore (add missing)</button><button class="button danger" data-x="restore-pick" data-mode="replace">Restore (replace all)</button></div><input type="file" id="xRestoreFile" accept="application/json,.json" hidden /><p class="settings-footnote">“Add missing” keeps everything you have and adds items from the file. “Replace all” swaps your lists for the file’s.</p></section>`;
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

  // ---- Music (YouTube) -----------------------------------------------------------------------------------------
  // Search uses the official YouTube Data API through the backend; playback uses YouTube's own embedded
  // player in a small floating box that keeps playing while you move between pages.
  let yt = null; let ytReady = null; let mini = null; let ytLoaded = false; let ytPending = ''; let ytErrors = 0;
  function loadYouTubeApi() {
    if (window.YT?.Player) return Promise.resolve();
    if (ytReady) return ytReady;
    ytReady = new Promise((resolve, reject) => {
      const previous = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => { try { previous?.(); } catch { /* ignore */ } resolve(); };
      const tag = document.createElement('script');
      tag.src = 'https://www.youtube.com/iframe_api'; tag.async = true;
      tag.onerror = () => { ytReady = null; reject(new Error('Could not load the YouTube player. Check the internet connection.')); };
      document.head.appendChild(tag);
    });
    return ytReady;
  }
  function ensureMini() {
    if (mini) return mini;
    mini = document.createElement('div');
    mini.className = 'x-mini'; mini.hidden = true;
    mini.innerHTML = '<div class="x-mini-head"><strong id="xMiniTitle">Music</strong><button type="button" class="x-mini-x" data-xm="close" aria-label="Stop and close player">×</button></div><div class="x-mini-video"><div id="xMiniPlayer"></div></div><div class="x-mini-ctl"><button type="button" class="row-icon-button" data-xm="prev" aria-label="Previous song"><svg class="icon-svg" viewBox="0 0 24 24" width="18" height="18" fill="currentColor" stroke="none" aria-hidden="true"><path d="M6 5h2v14H6zM20 5v14L9.5 12z"/></svg></button><button type="button" class="row-icon-button" data-xm="toggle" aria-label="Play or pause"><svg class="icon-svg" viewBox="0 0 24 24" width="18" height="18" fill="currentColor" stroke="none" aria-hidden="true"><path d="M5 5v14l8-7zM15 5h3v14h-3z"/></svg></button><button type="button" class="row-icon-button" data-xm="next" aria-label="Next song"><svg class="icon-svg" viewBox="0 0 24 24" width="18" height="18" fill="currentColor" stroke="none" aria-hidden="true"><path d="M16 5h2v14h-2zM4 5v14l10.5-7z"/></svg></button></div>';
    document.body.appendChild(mini);
    mini.addEventListener('click', (event) => {
      const t = event.target.closest('[data-xm]'); if (!t) return;
      const action = t.dataset.xm;
      if (action === 'close') stopMusic();
      else if (action === 'prev') playIndex(x.music.index - 1);
      else if (action === 'next') playIndex(x.music.index + 1);
      else if (action === 'toggle') toggleMusic();
    });
    enableMiniDrag(mini);
    return mini;
  }
  // The player can be dragged by its title bar and snaps to the nearest corner of the page area.
  // It never covers the navigation sidebar: the allowed area starts at the sidebar's right edge.
  const CORNER_KEY = 'apex-mini-corner';
  let miniCorner = 'br';
  try { const saved = localStorage.getItem(CORNER_KEY); if (['tl', 'tr', 'bl', 'br'].includes(saved)) miniCorner = saved; } catch { /* storage optional */ }
  function miniArea() {
    const gap = 16;
    const bar = document.getElementById('sidebar');
    let barRight = 0;
    if (bar) {
      if (window.innerWidth <= 960) {
        // Drawer mode: the sidebar slides in over the page, so use its final width (not the mid-animation position).
        if (bar.classList.contains('open')) barRight = Math.min(300, window.innerWidth * 0.86);
      } else {
        const r = bar.getBoundingClientRect();
        if (r.width > 0 && r.right > 0 && getComputedStyle(bar).visibility !== 'hidden') barRight = r.right;
      }
    }
    return { left: barRight ? Math.round(barRight) + gap : gap, right: window.innerWidth - gap, top: gap, bottom: window.innerHeight - gap };
  }
  function miniCornerPos(corner) {
    const a = miniArea(); const w = mini.offsetWidth; const h = mini.offsetHeight;
    const left = Math.max(Math.min(a.left, a.right - w), corner.endsWith('l') ? a.left : a.right - w);
    const top = Math.max(a.top, corner.startsWith('t') ? a.top : a.bottom - h);
    return { left, top };
  }
  function placeMini(corner = miniCorner, animate = false) {
    if (!mini || mini.hidden) return;
    const pos = miniCornerPos(corner);
    mini.classList.toggle('snap', animate);
    mini.style.left = `${pos.left}px`; mini.style.top = `${pos.top}px`; mini.style.right = 'auto'; mini.style.bottom = 'auto';
  }
  function enableMiniDrag(box) {
    const head = box.querySelector('.x-mini-head');
    let drag = null;
    head.addEventListener('pointerdown', (event) => {
      if (event.button > 0 || event.target.closest('button')) return;
      const rect = box.getBoundingClientRect();
      drag = { id: event.pointerId, dx: event.clientX - rect.left, dy: event.clientY - rect.top };
      head.setPointerCapture(event.pointerId);
      box.classList.add('dragging'); box.classList.remove('snap');
      event.preventDefault();
    });
    head.addEventListener('pointermove', (event) => {
      if (!drag || event.pointerId !== drag.id) return;
      const a = miniArea();
      const left = Math.min(Math.max(event.clientX - drag.dx, a.left), Math.max(a.left, a.right - box.offsetWidth));
      const top = Math.min(Math.max(event.clientY - drag.dy, a.top), Math.max(a.top, a.bottom - box.offsetHeight));
      box.style.left = `${left}px`; box.style.top = `${top}px`; box.style.right = 'auto'; box.style.bottom = 'auto';
    });
    const finish = (event) => {
      if (!drag || event.pointerId !== drag.id) return;
      drag = null; box.classList.remove('dragging');
      const rect = box.getBoundingClientRect();
      const cx = rect.left + rect.width / 2; const cy = rect.top + rect.height / 2;
      const a = miniArea();
      miniCorner = `${cy < (a.top + a.bottom) / 2 ? 't' : 'b'}${cx < (a.left + a.right) / 2 ? 'l' : 'r'}`;
      try { localStorage.setItem(CORNER_KEY, miniCorner); } catch { /* storage optional */ }
      placeMini(miniCorner, true);
    };
    head.addEventListener('pointerup', finish);
    head.addEventListener('pointercancel', finish);
    window.addEventListener('resize', () => placeMini());
    // When the sidebar drawer opens the player slides to the right of it, and slides back when it closes.
    const bar = document.getElementById('sidebar');
    if (bar && 'MutationObserver' in window) new MutationObserver(() => placeMini(miniCorner, true)).observe(bar, { attributes: true, attributeFilter: ['class'] });
  }
  function toggleMusic() { if (!yt) return; try { (yt.getPlayerState() === 1 ? yt.pauseVideo : yt.playVideo).call(yt); } catch { /* player not ready */ } }
  function stopMusic() {
    try { yt?.destroy(); } catch { /* ignore */ }
    yt = null; ytLoaded = false; ytPending = ''; ytErrors = 0;
    if (mini) { mini.hidden = true; const holder = mini.querySelector('.x-mini-video'); holder.innerHTML = ''; }
    x.music.index = -1; x.music.title = ''; paintMusic();
  }
  async function playIndex(index) {
    const m = x.music;
    if (!m.items.length) return;
    if (index < 0) index = m.items.length - 1;
    if (index >= m.items.length) index = 0;
    const dir = index >= m.index ? 1 : -1;
    for (let tries = 0; m.items[index]?.bad && tries < m.items.length; tries += 1) index = (index + dir + m.items.length) % m.items.length;
    const item = m.items[index];
    if (!item || item.bad) { m.error = 'None of these videos can be played here. Try another search.'; stopMusic(); return; }
    m.index = index; m.title = item.title; m.error = '';
    ensureMini().hidden = false; requestAnimationFrame(() => placeMini());
    mini.querySelector('#xMiniTitle').textContent = item.title;
    try { await loadYouTubeApi(); }
    catch (error) { m.error = error.message; paintMusic(); return; }
    if (yt && ytLoaded) { yt.loadVideoById(item.id); }
    else if (yt) { ytPending = item.id; }
    else {
      ytLoaded = false;
      // Build the iframe ourselves so we can send the page origin as the referrer (YouTube requires one).
      const holder = mini.querySelector('.x-mini-video'); holder.innerHTML = '';
      const frame = document.createElement('iframe');
      frame.src = `https://www.youtube.com/embed/${item.id}?enablejsapi=1&autoplay=1&playsinline=1&rel=0&modestbranding=1&origin=${encodeURIComponent(location.origin)}`;
      frame.allow = 'autoplay; encrypted-media; picture-in-picture'; frame.referrerPolicy = 'strict-origin-when-cross-origin'; frame.title = 'YouTube music player';
      holder.appendChild(frame);
      yt = new window.YT.Player(frame, {
        events: {
          onReady: (event) => {
            ytLoaded = true; applyDuck();
            try { if (ytPending) { event.target.loadVideoById(ytPending); ytPending = ''; } else event.target.playVideo(); } catch { /* autoplay may need a click */ }
          },
          onStateChange: (event) => { if (!yt) return; if (event.data === 1) ytErrors = 0; if (event.data === 0) playIndex(x.music.index + 1); },
          onError: (event) => {
            if (!yt) return; // player was stopped; ignore late events
            const code = event?.data;
            const reasons = { 2: 'YouTube rejected the video link', 5: 'the browser player failed', 100: 'the video was removed or is private', 101: 'the owner blocks playing it outside YouTube', 150: 'the owner blocks playing it outside YouTube', 153: 'YouTube did not receive a page address (referrer)' };
            const why = reasons[code] || 'unknown reason';
            if (code === 2 || code === 5 || code === 153) { x.music.error = `YouTube error ${code}: ${why}. Use the ↗ button to open the song on YouTube.`; stopMusic(); return; }
            ytErrors += 1;
            const failed = x.music.items[x.music.index]; if (failed) failed.bad = true;
            if (ytErrors >= Math.max(1, x.music.items.length)) { x.music.error = `None of these videos can be played here (last error ${code ?? '?'}: ${why}). Use the ↗ button to open a song on YouTube, or try another search.`; stopMusic(); return; }
            paintMusic(); playIndex(x.music.index + 1);
          },
        },
      });
    }
    paintMusic();
  }
  async function searchMusic(query, { autoplay = false } = {}) {
    const m = x.music; const q = String(query || '').trim();
    if (!q) { m.error = 'Type a song or artist first.'; paintMusic(); return { ok: false, text: m.error }; }
    m.q = q; m.loading = true; m.error = ''; paintMusic();
    try {
      const data = await api.request(`/api/music/search?q=${encodeURIComponent(q)}`);
      m.items = data.items || [];
      m.index = -1; // old position no longer matches the new list
      if (!m.items.length) m.error = 'No playable results. Try another name.';
    } catch (error) { m.items = []; m.error = error.message; }
    m.loading = false; paintMusic();
    if (m.error) return { ok: false, text: m.error };
    if (autoplay) { await playIndex(0); return { ok: true, text: `Playing “${m.items[0].title}” from YouTube. The player is at the bottom right of this page.` }; }
    return { ok: true, text: '' };
  }
  // ---- Spoken/typed music commands ----
  // Turns what the person said into a song search, or null when it is not a "play ..." request.
  const DEVANAGARI = /[ऀ-ॿ]/;
  const HI_PLAY_END = /\s+(?:(?:गाना|गाने|गीत|सॉन्ग|song)\s+)?(?:चलाओ|चला\s*दो|चलाइए|चलाइये|चला\s*दीजिए|चलाना|बजाओ|बजा\s*दो|बजाइए|सुनाओ|सुना\s*दो|सुनाइए|लगाओ|लगा\s*दो|लगाइए)$/;
  const GENERIC_SONG = /^(?:(?:some|a|any|one|random|good|nice|new|latest)\s+)*(?:music|song|songs|tune|tunes|track|tracks|gaana|gana)$/i;
  const MUSIC_NOUN = /\b(?:music|songs?|tracks?|tunes?|gaana|gane|bollywood|hollywood|punjabi|lofi|lo-fi|playlist)\b/i;
  const LEAD_FILLER = /^(?:(?:so|just|and|then|now|ok|okay|hey|well|please|pls|apex)[,\s]+)+/i;
  function musicQueryOne(raw) {
    let t = String(raw || '').trim().replace(/^(hey|ok|okay)\s+apex[,!. ]*/i, '').replace(/[.!?।,]+$/g, '').trim();
    t = t.replace(/^(?:(?:can|could|will|would)\s+you\s+)?(?:please\s+|pls\s+)?/i, '').replace(LEAD_FILLER, '');
    let query = '';
    const english = /^play\s+(?!(?:a\s+)?(?:game|quiz)\b)(.{2,})$/i.exec(t)
      // looser phrasings are only accepted when a music word is in the sentence ("playing any Bollywood music", "put on some songs")
      || (MUSIC_NOUN.test(t) && (/^playing\s+(.{2,})$/i.exec(t) || /^(?:i\s+(?:want|wanna)\s+to\s+(?:hear|listen\s+to)|put\s+on|let(?:'|’)?s\s+(?:hear|listen\s+to))\s+(.{2,})$/i.exec(t)));
    if (english) query = english[1];
    else if (DEVANAGARI.test(t) || /\b(?:chalao|chala do|bajao|baja do|sunao|suna do)$/i.test(t)) {
      const hindi = HI_PLAY_END.exec(t) || /\s+(?:chalao|chala do|bajao|baja do|sunao|suna do)$/i.exec(t);
      if (!hindi) return null;
      query = t.slice(0, hindi.index).replace(/^(?:कृपया|प्लीज़|प्लीज)\s+/, '').replace(/^(?:गाना|गाने|गीत|सॉन्ग|song)\s+/i, '').trim();
      if (!query) query = 'latest hit songs';
    } else return null;
    // "play me X", "play X please / on youtube / for me / now"
    query = query.replace(/^me\s+/i, '');
    for (let i = 0; i < 3; i += 1) query = query.replace(/\s+(?:please|pls|on\s+youtube|from\s+youtube|on\s+yt|for\s+me|right\s+now|now)$/i, '');
    query = query.replace(/^(?:any|some)\s+(?=\S+\s+\S)/i, '').replace(/^(the\s+)?(song|music|track)\s+/i, '').replace(/^(?:गाना|गाने|गीत)\s+/, '').trim();
    if (GENERIC_SONG.test(query) || /^(?:(?:कुछ|कोई|एक|अच्छा|अच्छे|नया|नए|बढ़िया)\s*)+$/.test(query)) query = 'latest hit songs';
    return query.length >= 2 ? query : null;
  }
  // The request may be one of several sentences ("You can play music. So just play any Bollywood song."): the last one that asks for music wins.
  function musicQuery(raw) {
    const sentences = String(raw || '').trim().split(/(?<=[.!?।])\s+/).filter(Boolean);
    for (let i = sentences.length - 1; i >= 0; i -= 1) { const query = musicQueryOne(sentences[i]); if (query) return query; }
    return null;
  }
  // While the live voice screen listens, the music plays quietly so it does not drown out (or confuse) the microphone.
  let ducked = false; let volumeBefore = 100;
  function applyDuck() {
    if (!yt || !ytLoaded) return;
    try {
      if (ducked) { const now = yt.getVolume(); if (now > 25) volumeBefore = now; yt.setVolume(18); }
      else yt.setVolume(volumeBefore);
    } catch { /* player not ready */ }
  }
  function duckMusic(on) { ducked = Boolean(on); applyDuck(); }
  // The AI assistant asked for a song through its play_music tool: search YouTube and start the first result.
  async function playMusicQuery(query) {
    const q = String(query || '').trim();
    if (!q) return { ok: false, text: 'No song was given.' };
    if (x.music.configured === false) return { ok: false, text: 'YouTube search is not set up yet. Add YOUTUBE_API_KEY to the backend .env and restart, then try again.' };
    try { return await searchMusic(q, { autoplay: true }); } catch (error) { return { ok: false, text: error?.message || 'Could not start the music.' }; }
  }
  // Typed or spoken chat commands: "play <song>", "pause", "resume", "next song", "stop music" (also in Hindi).
  async function musicCommand(text, { live = false } = {}) {
    const t = String(text || '').trim().replace(/^(hey|ok|okay)\s+apex[,!. ]*/i, '').replace(/[.!?।,]+$/g, '').trim().replace(/\s+(?:please|pls)$/i, '');
    const hindi = DEVANAGARI.test(t);
    const query = musicQuery(text);
    if (query) {
      if (x.music.configured === false) return { reply: 'YouTube search is not set up yet. Add YOUTUBE_API_KEY to the backend .env and restart, then try again.' };
      const result = await searchMusic(query, { autoplay: true });
      if (!result.ok) return { reply: result.text };
      if (live) return { reply: hindi ? `${x.music.title} चल रहा है।` : `Playing ${x.music.title}.` };
      return { reply: result.text };
    }
    if (/^(?:(?:stop|close)\s+(?:the\s+)?(?:music|song|player)|(?:stop|quit)\s+playing|(?:गाना|संगीत|म्यूज़िक|म्यूजिक)\s+(?:बंद|बन्द)\s*(?:करो|कर\s*दो)|(?:बंद|बन्द)\s*(?:करो|कर\s*दो)\s+(?:गाना|संगीत|म्यूज़िक|म्यूजिक))$/i.test(t) || (yt && /^(?:stop|बंद करो|बन्द करो)$/i.test(t))) { stopMusic(); return { reply: hindi ? 'संगीत बंद कर दिया।' : 'Music stopped.' }; }
    if (yt && /^(?:pause|resume|continue|play)(?:\s+(?:the\s+)?(?:music|song))?$|^(?:रुको|रोको|फिर\s*से\s*चलाओ|चालू\s*करो)$/i.test(t)) {
      const pausing = /^(?:pause|रुको|रोको)/i.test(t);
      let playing = false; try { playing = yt.getPlayerState() === 1; } catch { /* not ready */ }
      if (pausing === playing) toggleMusic();
      return { reply: pausing ? (hindi ? 'रोक दिया।' : 'Paused.') : (hindi ? 'फिर से चल रहा है।' : 'Resumed.') };
    }
    if (/^(?:(?:next|skip)(?:\s+(?:song|track))?|अगला(?:\s+गाना)?)$/i.test(t) && x.music.items.length) { await playIndex(x.music.index + 1); return { reply: hindi ? `अगला: ${x.music.title}।` : `Next: “${x.music.title}”.` }; }
    if (/^(?:(?:previous|go back)(?:\s+(?:song|track))?|पिछला(?:\s+गाना)?)$/i.test(t) && x.music.items.length) { await playIndex(x.music.index - 1); return { reply: hindi ? `पिछला: ${x.music.title}।` : `Previous: “${x.music.title}”.` }; }
    return null;
  }
  function musicInner() {
    const m = x.music;
    const configured = m.configured;
    const state = m.stale ? 'UPDATE SERVER' : configured === null ? 'CHECKING' : configured ? 'READY' : 'NEEDS SETUP';
    let copy; let body = '';
    if (m.stale) copy = 'The server files are older than this page. Copy the new <code>src</code> folder from the 1.5.2 zip into your app folder, restart with <code>node server.js</code>, then refresh.';
    else if (configured === null) copy = 'Checking YouTube…';
    else if (!configured) copy = 'Free setup: get a YouTube Data API key (steps in the README), add <code>YOUTUBE_API_KEY=your-key</code> to the backend .env, then restart the server.';
    else {
      copy = m.title ? `Now playing: <strong>${esc(m.title)}</strong>. Use the player at the bottom right, or type “play song name” in the Assistant chat.` : 'Search a song or artist, then press play. Music plays from this computer through YouTube.';
      body = `<form class="x-music-form" data-x-form="music"><input id="xMusicInput" type="search" placeholder="Song or artist" maxlength="120" value="${esc(m.q)}" autocomplete="off" /><button class="button small primary" type="submit" data-x="music-search" ${m.loading ? 'disabled' : ''}>${m.loading ? 'Searching…' : 'Search'}</button></form>`;
      if (m.error) body += `<p class="x-sp-note" role="alert">${esc(/quota/i.test(m.error) ? 'YouTube\u2019s free search limit for today has been used up. Search works again tomorrow, or add a new YouTube API key in your .env file.' : m.error)}</p>`;
      if (m.items.length) body += `<ul class="x-music-list">${m.items.map((item, i) => `<li class="${i === m.index ? 'on' : ''}${item.bad ? ' bad' : ''}"><div><strong>${esc(item.title)}</strong><small>${esc(item.channel)}${item.bad ? ' · not playable here' : ''}</small></div><a class="row-icon-button" href="https://www.youtube.com/watch?v=${esc(item.id)}" target="_blank" rel="noopener noreferrer" aria-label="Open ${esc(item.title)} on YouTube" title="Open on YouTube">↗</a><button class="row-icon-button" data-x="music-play" data-i="${i}" aria-label="Play ${esc(item.title)}">${i === m.index ? '♪' : '▶'}</button></li>`).join('')}</ul>`;
    }
    return `<div class="connection-top"><div class="connection-icon">${svgIcon('music', 21)}</div><span class="connection-state ${configured ? 'connected' : ''}">${state}</span></div><h3>Music (YouTube)</h3><p>${copy}</p>${body}<div class="connection-card-footer"><span class="connection-meta">INTEGRATION / YOUTUBE</span><div class="button-row"><button class="button small" data-x="go" data-to="voicelink" title="Keep a list of songs that the APEX device can play">Device music library</button>${m.title ? '<button class="button small danger" data-x="music-stop">Stop</button>' : ''}</div></div>`;
  }
  function paintMusic() {
    const card = MAIN.querySelector('#xMusicCard'); if (!card) return;
    const keep = card.contains(document.activeElement) && document.activeElement.id === 'xMusicInput';
    card.innerHTML = musicInner();
    if (keep) { const input = card.querySelector('#xMusicInput'); input?.focus(); input?.setSelectionRange(input.value.length, input.value.length); }
  }
  async function loadMusic() {
    try { x.music.configured = (await api.request('/api/music/status')).configured; x.music.stale = false; }
    catch { x.music.stale = true; }
    paintMusic();
  }

  // ---- Events ------------------------------------------------------------------------------------------------------------
  async function onClick(event) {
    const t = event.target.closest('[data-x]');
    if (!t) return;
    const act = t.dataset.x;
    try {
      switch (act) {
        case 'go': {
          if (t.dataset.to === 'notes' && t.dataset.rid) ui.selectedNoteId = t.dataset.rid;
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
        case 'restore-pick': x.restoreMode = t.dataset.mode === 'replace' ? 'replace' : 'merge'; MAIN.querySelector('#xRestoreFile')?.click(); break;
        case 'music-search': { await searchMusic(MAIN.querySelector('#xMusicInput')?.value); break; }
        case 'music-play': await playIndex(Number(t.dataset.i)); break;
        case 'music-stop': stopMusic(); break;
        default: break;
      }
    } catch (error) { notifyToast(error.message, 'error', 6000); }
  }
  MAIN.addEventListener('click', onClick);
  document.getElementById('modalBody')?.addEventListener('click', onClick);
  MAIN.addEventListener('input', (event) => {
    const t = event.target;
    if (t.id === 'xMusicInput') x.music.q = t.value;
    else if (t.id === 'xSearchInput') onSearchInput(t.value);
  });
  MAIN.addEventListener('change', async (event) => {
    const t = event.target;
    if (t.matches('[data-x-note]')) {
      const items = hardwareItems(); const item = items.find((i) => i.id === t.dataset.hid);
      if (item && item.note !== t.value.trim()) { item.note = t.value.trim(); try { await saveHardware(items); notifyToast('Note saved.'); } catch (error) { notifyToast(error.message, 'error'); } }
    } else if (t.id === 'xRestoreFile') { const file = t.files?.[0]; t.value = ''; await restoreFromFile(file); }
  });
  MAIN.addEventListener('submit', (event) => { if (event.target.matches('[data-x-form="music"]')) { event.preventDefault(); void searchMusic(MAIN.querySelector('#xMusicInput')?.value); } });
  MAIN.addEventListener('keydown', (event) => { if (event.key === 'Enter' && event.target.id === 'xHwNew') { event.preventDefault(); MAIN.querySelector('[data-x="hw-add"]')?.click(); } });

  // Called by app.js after every page render to fill the async slots.
  function mountSlots() {
    if (MAIN.querySelector('#xSummarySlot')) paintSummary();
    if (MAIN.querySelector('#xMusicCard')) { paintMusic(); void loadMusic(); }
    if (ui.page === 'search') MAIN.querySelector('#xSearchInput')?.focus({ preventScroll: true });
  }

  return {
    renderers: { search: renderSearch, hardware: renderHardware, demo: renderDemo },
    mountSlots, backupCard,
    musicCardHtml: '<article class="connection-card" id="xMusicCard"></article>', spotifyCardHtml: '<article class="connection-card" id="xMusicCard"></article>', musicCommand, playMusicQuery, duckMusic,
    summarySlotHtml: '<section class="panel" id="xSummarySlot" style="margin-top:17px"></section>',
  };
}
