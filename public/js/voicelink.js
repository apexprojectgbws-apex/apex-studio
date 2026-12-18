// Voice device page: connect the APEX Voice hardware (ESP32 with microphone, speaker and screen) to this server,
// see its status, send it commands, test its voice and music, and find the wiring and setup steps.
import { faceIcon } from './faceicons.js?v=2302';
import { FIRMWARE, PINS, ARDUINO_SETTINGS, WIFI_SETUP, BUTTON_HELP, serverAddress } from './firmware.js?v=2311';

export function initVoicelink(ctx) {
  const { ui, MAIN, api, escapeHtml: esc, notifyToast, askConfirm, formatRelative, pageHead } = ctx;
  const refreshIcon = typeof ctx.svgIcon === 'function' ? `<span class="button-icon">${ctx.svgIcon('refresh', 15)}</span> ` : '';
  const dv = { status: null, events: [], error: '', timer: null, key: '', showKey: false, lib: { items: [], max: 200, configured: true, results: [], q: '', busy: '', note: '', noteBad: false, loaded: false } };
  const ZONES = ['Asia/Kolkata', 'UTC', 'Asia/Dubai', 'Asia/Dhaka', 'Asia/Kathmandu', 'Asia/Singapore', 'Asia/Tokyo', 'Europe/London', 'Europe/Paris', 'America/New_York', 'America/Chicago', 'America/Los_Angeles', 'Australia/Sydney'];
  const call = (path, method = 'GET', body) => api.request(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  const when = (value) => (value ? formatRelative(value) : '—');

  const musicBlocked = (m) => /sign in|not a bot|confirm you|HTTP Error 429|403|blocked|cookies/i.test(String(m?.lastError || '')) && m?.lastOk === false;
  function musicText(s) {
    const m = s.music || {};
    if (!m.ffmpeg) return 'ffmpeg is missing. Download the ffmpeg "essentials" build and set FFMPEG_PATH in the .env file, then restart Studio.';
    if (!m.ytdlp && !m.pipedServers) return s.hosted
      ? `yt-dlp is not installed on this server. Studio tries to download it by itself when it starts${m.installError ? ` (last problem: ${m.installError})` : ''}. Wait a minute and press Refresh. If it stays like this, see "Music" below.`
      : 'yt-dlp is not installed. Save yt-dlp.exe in a folder, set YTDLP_PATH in the .env file, then restart Studio.';
    if (musicBlocked(m)) return `YouTube refused this server (${m.lastError}). Free hosting servers are often blocked. Run Studio on your computer, or see "Music" below.`;
    return `yt-dlp ${m.ytdlpVersion || ''} is ready${m.youtubeKey ? ', with a YouTube search key' : ''}.`;
  }
  const health = (ok, label, detail) => `<div class="dv-health ${ok ? 'ok' : 'bad'}"><b>${ok ? '✓' : '✕'} ${esc(label)}</b><span>${esc(detail)}</span></div>`;

  function deviceAddress(s) {
    const lan = s?.lan || {};
    const ip = (lan.addresses || []).find((a) => !a.virtual) || (lan.addresses || [])[0];
    if (/^(localhost|127\.|\[?::1)/.test(location.hostname) && lan.loopbackOnly && lan.door?.active && ip) return `http://${ip.address}:${lan.door.port}`;
    return serverAddress(s?.wsUrl);
  }
  function liveHtml() {
    if (dv.error) return `<section class="panel"><p class="dv-error dv-live-msg">${esc(dv.error)}</p></section>`;
    const s = dv.status;
    if (!s) return '<section class="panel"><p class="muted dv-live-msg">Loading…</p></section>';
    const online = s.devices.filter((d) => d.online);
    const m = s.metrics || {};
    const lan = s.lan || {};
    const onThisPc = /^(localhost|127\.|\[?::1)/.test(location.hostname);
    const lanIps = (lan.addresses || []).filter((a) => !a.virtual);
    const address = deviceAddress(s);
    const shownKey = dv.showKey && dv.key ? dv.key : s.key;
    const voices = s.speech?.voices || [];
    const readyVoice = voices.find((v) => v.ready);
    const status = `<section class="panel dv-status"><div class="panel-head"><div><h2 class="panel-title">Connect your device</h2><span class="panel-meta">TYPE THESE TWO THINGS ON THE DEVICE'S SETUP PAGE</span></div><span class="connection-state ${online.length ? 'connected' : ''}">${online.length ? `${online.length} ONLINE` : 'NO DEVICE ONLINE'}</span></div>
      <dl class="dv-facts"><div><dt>Server address</dt><dd><code>${esc(address)}</code> <button class="button small" data-dv="copy-address" type="button">Copy</button></dd></div>
      <div><dt>Device key</dt><dd><code id="dvKey">${esc(shownKey)}</code> <button class="button small" data-dv="show-key" type="button">${dv.showKey ? 'Hide' : 'Show'}</button> <button class="button small" data-dv="copy-key" type="button">Copy</button> <button class="button small" data-dv="rotate" type="button" ${s.keySource === 'env' ? 'disabled title="The key is set by APEX_DEVICE_KEY in your host settings."' : ''}>New key</button></dd></div></dl>
      ${onThisPc && lan.loopbackOnly ? (lan.door?.active && lanIps.length ? `<p class="muted">This is your computer's Wi-Fi address, so the device can find it. Keep the computer and the device on the same Wi-Fi, keep this Studio window open, and if Windows asks, press <b>Allow</b> (Private networks).${lanIps.length > 1 ? ` Other addresses of this computer: ${lanIps.slice(1).map((a) => `<code>http://${esc(a.address)}:${lan.door.port}</code>`).join(', ')}.` : ''}</p>` : `<p class="dv-error">${lan.door?.active ? 'This computer has no Wi-Fi or network address right now, so the device cannot reach it. Connect the computer to Wi-Fi, then press Refresh.' : `The device link did not start${lan.door?.error ? ` (${esc(lan.door.error)})` : ''}. Close other copies of Studio and start it again.`}</p>`) : ''}
      ${s.hosted && address.startsWith('http://') ? '<p class="dv-error">This server is not using https. A hosted server should be reached over https so the key travels safely.</p>' : ''}
      ${s.hosted && s.keySource !== 'env' ? '<p class="muted">Tip: on a free host the saved key is erased on restart. Add the key once as the environment variable <b>APEX_DEVICE_KEY</b> so it never changes.</p>' : ''}</section>`;
    const devices = `<section class="panel"><div class="panel-head"><div><h2 class="panel-title">Devices</h2><span class="panel-meta">${s.devices.length} SEEN</span></div></div>${s.devices.length ? `<ul class="dv-log">${s.devices.map((d) => `<li class="dv-row ${d.online ? '' : 'off'}"><span class="dv-kind">${d.online ? 'ONLINE' : 'OFFLINE'}</span><div><strong>${esc(d.name || d.id)}</strong> <small>${esc(d.id)} · firmware ${esc(d.fw || '?')}${d.online ? ` · ${esc(d.state || 'idle')}` : ''}</small>${d.online ? `<p>${d.rssi != null ? `Wi-Fi ${esc(String(d.rssi))} dBm · ` : ''}${d.heap != null ? `memory ${Math.round(d.heap / 1024)} KB free · ` : ''}${d.uptime != null ? `up ${Math.round(d.uptime / 60)} min` : ''}</p>` : ''}</div><time>${when(d.lastSeenAt)}</time></li>`).join('')}</ul>` : '<p class="dv-empty">No device has connected yet. Follow “Set up the device” below.</p>'}</section>`;
    const checks = `<section class="panel"><div class="panel-head"><div><h2 class="panel-title">Server check</h2><span class="panel-meta">WHAT THE DEVICE NEEDS FROM THIS SERVER</span></div></div><div class="dv-healths">
      ${health(s.ai, 'AI (Groq key)', s.ai ? 'ready' : 'Add GROQ_API_KEY in your settings.')}
      ${health(s.ffmpeg?.available, 'ffmpeg', s.ffmpeg?.available ? 'installed' : 'Not installed. Windows: winget install Gyan.FFmpeg')}
      ${health(Boolean(readyVoice), 'Spoken voice', readyVoice ? `${readyVoice.label}` : 'No voice ready. Check ffmpeg, or install espeak-ng.')}
      ${health(s.music?.ready && !musicBlocked(s.music), 'Music', musicText(s))}
    </div><div class="button-row dv-actions"><button class="button small" data-dv="test-speech" type="button">Test the voice</button><button class="button small" data-dv="test-music" type="button">Test music search</button></div><p class="muted" id="dvTestResult"></p></section>`;
    const control = `<section class="panel"><div class="panel-head"><div><h2 class="panel-title">Control the device</h2><span class="panel-meta">${online.length ? 'SENT TO THE FIRST ONLINE DEVICE' : 'NEEDS A DEVICE ONLINE'}</span></div></div>
      <form id="dvSay" class="dv-form dv-inline"><input id="dvSayText" maxlength="300" placeholder="Make the device say…" autocomplete="off" /><button class="button" type="submit" ${online.length ? '' : 'disabled'}>Say</button></form>
      <form id="dvPlay" class="dv-form dv-inline"><input id="dvPlayText" maxlength="100" placeholder="Play a song or artist…" autocomplete="off" /><button class="button" type="submit" ${online.length ? '' : 'disabled'}>Play</button></form>
      <div class="dv-inline"><label for="dvVol">Volume <b id="dvVolNum">${Number(s.volume) || 0}</b></label><input id="dvVol" type="range" min="0" max="100" value="${Number(s.volume) || 0}" /><button class="button small" data-dv="stop" type="button" ${online.length ? '' : 'disabled'}>Stop sound</button></div></section>`;

    const cfg = s.config || {};
    const emojis = s.emojis || [];
    const canSend = online.length > 0;
    const tick = (key, label, hint) => `<label class="dv-check"><input type="checkbox" data-dvcfg="${key}" ${cfg[key] ? 'checked' : ''} /><span><b>${esc(label)}</b>${hint ? `<small>${esc(hint)}</small>` : ''}</span></label>`;
    const zones = ZONES.includes(cfg.timezone) || !cfg.timezone ? ZONES : [cfg.timezone, ...ZONES];
    const screenPanel = `<section class="panel dv-screen"><div class="panel-head"><div><h2 class="panel-title">Screen, emoji and standby</h2><span class="panel-meta">WHAT THE DEVICE SHOWS WHEN IT IS WAITING</span></div></div>
      <h3 class="dv-sub">Standby face</h3><p class="muted dv-hint">The face shown next to the clock while the device waits for “Apex”.</p>
      <div class="dv-emojis" role="group" aria-label="Standby face">${emojis.filter((e) => e.pick).map((e) => `<button type="button" class="dv-emoji ${cfg.standbyEmoji === e.id ? 'on' : ''}" data-dv="standby" data-name="${esc(e.id)}" aria-pressed="${cfg.standbyEmoji === e.id}" title="${esc(e.label)}"><span>${faceIcon(e.id, 28)}</span><small>${esc(e.label)}</small></button>`).join('')}</div>
      <h3 class="dv-sub">Show a face now</h3><p class="muted dv-hint">Try any face on the device screen for a few seconds.</p>
      <div class="dv-emojis" role="group" aria-label="Show a face now">${emojis.map((e) => `<button type="button" class="dv-emoji" data-dv="emoji-show" data-name="${esc(e.id)}" ${canSend ? '' : 'disabled'} title="${esc(e.label)}"><span>${faceIcon(e.id, 28)}</span><small>${esc(e.label)}</small></button>`).join('')}</div>
      <div class="dv-checks">${tick('autoEmoji', 'Faces that follow the conversation', 'Laughing at a joke, sleepy at good night, thinking while it works.')}${tick('wakeEnabled', 'Wake word “Apex”', 'Say Apex while the device is idle and it starts listening.')}${tick('showClock', 'Show the time in standby', '')}${tick('clock24', '24-hour clock', '')}</div>
      <div class="dv-selects"><label>Time zone<select data-dvcfg="timezone">${zones.map((z) => `<option value="${esc(z)}" ${cfg.timezone === z ? 'selected' : ''}>${esc(z)}</option>`).join('')}</select></label>
      <label>Dim the screen after<select data-dvcfg="dimSeconds">${[[0, 'Never'], [30, '30 seconds'], [60, '1 minute'], [120, '2 minutes'], [300, '5 minutes']].map(([v, l]) => `<option value="${v}" ${Number(cfg.dimSeconds) === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label></div>
      <p class="muted dv-hint">${s.wakeReady ? 'Hearing “Apex” needs the device to be on Wi-Fi with this server running, and it uses a little of your free speech-to-text allowance. The button always works, also while music plays.' : 'The wake word needs a Groq key and a working voice on this server (see Server check above). The button works without it.'}</p></section>`;
    const L = dv.lib;
    const playing = online.find((d) => d.nowPlaying)?.nowPlaying;
    const libraryPanel = `<section class="panel dv-library"><div class="panel-head"><div><h2 class="panel-title">Music library</h2><span class="panel-meta">${L.items.length} OF ${L.max} SONGS · SYNCED WITH THE DEVICE</span></div></div>
      ${playing ? `<p class="dv-now"><b>Now playing:</b> ${esc(playing.title)}${playing.total > 1 ? ` <small>(song ${playing.pos} of ${playing.total})</small>` : ''}</p>` : ''}
      <div class="button-row dv-actions"><button class="button small" data-dv="lib-play" type="button" ${canSend && L.items.length ? '' : 'disabled'}>Play library</button><button class="button small" data-dv="lib-shuffle" type="button" ${canSend && L.items.length ? '' : 'disabled'}>Shuffle</button><button class="button small" data-dv="prev" type="button" ${canSend ? '' : 'disabled'}>Previous</button><button class="button small" data-dv="next" type="button" ${canSend ? '' : 'disabled'}>Next</button><button class="button small" data-dv="stop" type="button" ${canSend ? '' : 'disabled'}>Stop</button></div>
      ${L.configured ? `<form id="dvLibSearch" class="dv-form dv-inline"><input id="dvLibQ" type="text" maxlength="120" placeholder="Search YouTube for a song or artist…" value="${esc(L.q)}" autocomplete="off" /><button class="button" type="submit" ${L.busy ? 'disabled' : ''}>${L.busy === 'search' ? 'Searching…' : 'Search'}</button></form>
      <form id="dvLibImport" class="dv-form dv-inline"><input id="dvLibList" type="text" maxlength="200" placeholder="Or paste a public YouTube playlist link…" autocomplete="off" /><button class="button" type="submit" ${L.busy ? 'disabled' : ''}>${L.busy === 'import' ? 'Adding…' : 'Add playlist'}</button></form>`
      : '<p class="dv-error">YouTube search is not set up. Add <code>YOUTUBE_API_KEY=your-key</code> to the server settings (the same key as in the Connections tab), then restart. Songs already in the library still play.</p>'}
      ${L.note ? `<p class="${L.noteBad ? 'dv-error' : 'muted'}" role="status">${esc(L.note)}</p>` : ''}
      ${L.results.length ? `<h3 class="dv-sub">Search results</h3><ul class="dv-songs">${L.results.map((r, i) => `<li><div><strong>${esc(r.title)}</strong><small>${esc(r.channel || '')}</small></div><button class="button small" data-dv="lib-add" data-i="${i}" type="button" ${r.inLibrary ? 'disabled' : ''}>${r.inLibrary ? 'Added' : 'Add'}</button></li>`).join('')}</ul>` : ''}
      <h3 class="dv-sub">Your library</h3>
      ${L.items.length ? `<ul class="dv-songs">${L.items.map((r, i) => `<li><div><strong>${i + 1}. ${esc(r.title)}</strong><small>${esc(r.channel || '')}</small></div><span class="dv-song-actions"><button class="button small" data-dv="lib-one" data-id="${esc(r.id)}" type="button" ${canSend ? '' : 'disabled'} aria-label="Play ${esc(r.title)}">Play</button><button class="button small danger" data-dv="lib-del" data-id="${esc(r.id)}" type="button" aria-label="Remove ${esc(r.title)}">Remove</button></span></li>`).join('')}</ul><div class="button-row dv-actions"><button class="button small danger" data-dv="lib-clear" type="button">Clear library</button></div>` : '<p class="dv-empty">No songs yet. Search above and press Add. You can also say “Apex, play my library”.</p>'}
    </section>`;
    const metrics = `<section class="dv-metrics" aria-label="Voice device numbers">${[['Questions', m.turns ?? 0], ['Last 24 h', m.turnsLast24h ?? 0], ['Songs', m.songs ?? 0], ['Errors', m.errors ?? 0], ['Hearing', `${m.avgSttMs ?? 0} ms`], ['AI', `${m.avgAiMs ?? 0} ms`], ['To first sound', `${m.avgFirstAudioMs ?? 0} ms`]].map(([k, v]) => `<div><b>${esc(String(v))}</b><span>${k}</span></div>`).join('')}</section>`;
    const rows = dv.events.length ? dv.events.map((e) => {
      if (e.kind === 'turn') return `<li class="dv-row ${e.ok === false ? 'bad' : ''}"><span class="dv-kind">TALK</span><div><p><b>You:</b> ${esc(e.user || '')}</p><p><b>APEX:</b> ${esc(e.assistant || '')}</p>${e.error ? `<p class="dv-error">${esc(e.error)}</p>` : ''}</div><time>${when(e.at)}</time></li>`;
      if (e.kind === 'music') return `<li class="dv-row ${e.ok === false ? 'bad' : ''}"><span class="dv-kind">MUSIC</span><div><p>${esc(e.text || '')}${e.error ? ` — <span class="dv-error">${esc(e.error)}</span>` : ''}</p></div><time>${when(e.at)}</time></li>`;
      return `<li class="dv-row ${e.ok === false || e.kind === 'error' ? 'bad' : ''}"><span class="dv-kind">${esc(String(e.kind || 'LINK').toUpperCase())}</span><div><p>${esc(e.text || e.error || e.message || '')}</p></div><time>${when(e.at)}</time></li>`;
    }).join('') : '<li class="dv-empty">Nothing yet. When the device hears you, it shows up here.</li>';
    const log = `<section class="panel"><div class="panel-head"><div><h2 class="panel-title">Conversations and events</h2><span class="panel-meta">NEWEST FIRST</span></div><button class="button small" data-dv="clear" type="button">Clear</button></div><ul class="dv-log">${rows}</ul></section>`;
    return `${status}${devices}${checks}${control}${screenPanel}${libraryPanel}${metrics}${log}`;
  }

  function firmwareHtml() {
    const f = FIRMWARE;
    const wiring = `<details class="fw-details" open><summary>Wiring (default pins)</summary><table class="fw-table"><thead><tr><th>Part</th><th>Pin</th><th>ESP32-S3</th><th>Note</th></tr></thead><tbody>${PINS.map(([a, b, c, d]) => `<tr><td>${esc(a)}</td><td>${esc(b)}</td><td>${esc(c)}</td><td>${esc(d)}</td></tr>`).join('')}</tbody></table><p class="muted">The microphone and the amplifier share BCLK and LRC. All other power pins: VDD/VIN to 3V3, GND to GND.</p></details>`;
    const flash = `<details class="fw-details"><summary>Put the firmware on the board (Arduino IDE)</summary><ol class="dv-steps"><li>Install the Arduino IDE 2.x and, in Boards Manager, <b>esp32 by Espressif</b> version 3.x.</li><li>Open <code>APEX_Voice/APEX_Voice.ino</code> from the firmware folder. No extra libraries are needed.</li><li>Choose these settings in the Tools menu:</li></ol><table class="fw-table"><tbody>${ARDUINO_SETTINGS.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</tbody></table><ol class="dv-steps" start="4"><li>Plug the board in with a USB <b>data</b> cable, pick its port, and press Upload.</li><li>If the upload cannot start: hold <b>BOOT</b>, tap <b>RESET</b>, release BOOT, and upload again.</li><li>Open the Serial Monitor at 115200 to watch what the device is doing.</li></ol></details>`;
    const setup = `<details class="fw-details"><summary>Set up the device (Wi-Fi and this server)</summary><ol class="dv-steps">${WIFI_SETUP.map((step) => `<li>${esc(step)}</li>`).join('')}</ol><table class="fw-table"><thead><tr><th>Button</th><th>What it does</th></tr></thead><tbody>${BUTTON_HELP.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</tbody></table></details>`;
    const music = `<details class="fw-details"><summary>Music: how to make it work</summary><ol class="dv-steps"><li>Studio needs <b>ffmpeg</b> and <b>yt-dlp</b> on the computer that runs it. On Windows (PowerShell): <code>winget install Gyan.FFmpeg</code> and <code>winget install yt-dlp.yt-dlp</code>, then close PowerShell, open it again and run <code>node server.js</code>.</li><li>Press <b>Test music search</b> above. It should say “Music works”. Then type a song in <b>Play a song</b>, or tell the device “play Kesariya”.</li><li>If Studio runs on Render and YouTube refuses it, run Studio on your computer instead and put your computer's address (for example <code>http://192.168.1.5:4173</code>) into the device's setup page. Both must be on the same Wi-Fi. Find the address with <code>ipconfig</code> (IPv4 Address).</li><li>Optional: add a YouTube Data API key as <code>YOUTUBE_API_KEY</code> for quicker searching. It is not needed for yt-dlp.</li></ol></details>`;
    return `<section class="panel dv-firmware"><div class="panel-head"><div><h2 class="panel-title">Set up the device</h2><span class="panel-meta">${esc(f.name.toUpperCase())} ${esc(f.version)} · ${esc(f.board.toUpperCase())}</span></div></div>
      <dl class="dv-facts">${[['Board', f.chip], ['Display', f.display], ['Microphone', f.mic], ['Speaker amplifier', f.amp]].map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>${music}${wiring}${flash}${setup}</section>`;
  }

  function page() { return `${pageHead('voicelink', `<button class="button" data-dv="refresh" type="button">${refreshIcon}Refresh</button>`)}<div id="dvLive">${liveHtml()}</div>${firmwareHtml()}`; }

  async function load() {
    try {
      const [status, events, lib] = await Promise.all([call('/api/device/status'), call('/api/device/events?limit=60'), call('/api/library').catch(() => null)]);
      dv.status = status; dv.events = events.events || []; dv.error = '';
      if (lib) { dv.lib.items = lib.items || []; dv.lib.max = lib.max || 200; dv.lib.configured = lib.configured !== false; dv.lib.loaded = true; }
    } catch (error) { dv.error = error.message || 'Could not load the voice device status.'; }
    paint();
  }
  function paint() {
    const slot = MAIN.querySelector('#dvLive'); if (!slot) return;
    const active = document.activeElement;   // do not wipe what is being typed while the page refreshes
    if (active && slot.contains(active) && /INPUT/.test(active.tagName) && active.type !== 'range') return;
    if (active && active.id === 'dvVol') return;
    if (active && active.tagName === 'SELECT' && slot.contains(active)) return;
    if (MAIN.querySelector('.ap-select.open')) return;   // a dropdown is open: leave it alone until it closes
    slot.innerHTML = liveHtml();
  }
  function mountSlots() {
    clearInterval(dv.timer); dv.timer = null;
    if (ui.page !== 'voicelink') return;
    void load();
    dv.timer = setInterval(() => { if (ui.page !== 'voicelink') { clearInterval(dv.timer); dv.timer = null; } else if (!document.hidden) void load(); }, 5000);
  }
  const copy = async (text, done) => { try { await navigator.clipboard.writeText(text); notifyToast(done); } catch { notifyToast('Could not copy. Select the text and copy it by hand.', 'error'); } };
  const result = (text, bad) => { const el = MAIN.querySelector('#dvTestResult'); if (el) { el.textContent = text; el.className = bad ? 'dv-error' : 'muted'; } };

  MAIN.addEventListener('click', async (event) => {
    const t = event.target.closest('[data-dv]');
    if (!t) return;
    try {
      switch (t.dataset.dv) {
        case 'refresh': await load(); break;
        case 'copy-address': await copy(deviceAddress(dv.status), 'Server address copied.'); break;
        case 'show-key': if (!dv.showKey) dv.key = (await call('/api/device/key')).key; dv.showKey = !dv.showKey; paint(); break;
        case 'copy-key': dv.key = dv.key || (await call('/api/device/key')).key; await copy(dv.key, 'Device key copied.'); break;
        case 'rotate': if (await askConfirm('Make a new device key? Every device must be set up again with the new key.')) { const r = await call('/api/device/key/rotate', 'POST', {}); dv.key = r.key; dv.showKey = true; notifyToast('New key made. Update your device.'); await load(); } break;
        case 'clear': if (await askConfirm('Clear the conversation and event history?')) { await call('/api/device/events', 'DELETE'); dv.events = []; paint(); } break;
        case 'stop': await call('/api/device/command', 'POST', { command: 'stop' }); notifyToast('Stopped.'); break;
        case 'test-speech': { result('Testing the voice…'); const r = await call('/api/device/test-speech', 'POST', {}); result(r.ok ? `The voice works (${r.seconds} s of speech made in ${r.ms} ms).` : `The voice failed: ${r.error}`, !r.ok); break; }
        case 'test-music': { result('Searching for a song…'); const r = await call('/api/device/test-music', 'POST', { query: 'Kesariya' }); result(r.ok ? `Music works: “${r.title}” (${r.ms} ms).` : `Music failed: ${r.error}`, !r.ok); break; }
        case 'standby': await call('/api/device/config', 'PATCH', { standbyEmoji: t.dataset.name }); notifyToast('Standby face changed.'); await load(); break;
        case 'emoji-show': await call('/api/device/command', 'POST', { command: 'emoji', name: t.dataset.name, ms: 6000 }); break;
        case 'next': case 'prev': await call('/api/device/command', 'POST', { command: t.dataset.dv }); break;
        case 'lib-play': case 'lib-shuffle': { const r = await call('/api/device/command', 'POST', { command: 'library', shuffle: t.dataset.dv === 'lib-shuffle' }); notifyToast(r.started === false ? 'The library is empty.' : 'Playing your library on the device.'); break; }
        case 'lib-one': { await call('/api/device/command', 'POST', { command: 'library', id: t.dataset.id }); notifyToast('Playing on the device.'); break; }
        case 'lib-add': {
          const item = dv.lib.results[Number(t.dataset.i)]; if (!item) break;
          const r = await call('/api/library', 'POST', { id: item.id, title: item.title, channel: item.channel });
          dv.lib.items = r.items || dv.lib.items; item.inLibrary = true; dv.lib.note = `Added “${item.title}”. The device now knows ${dv.lib.items.length} song${dv.lib.items.length === 1 ? '' : 's'}.`; dv.lib.noteBad = false; paint(); break;
        }
        case 'lib-del': { const r = await call(`/api/library/${encodeURIComponent(t.dataset.id)}`, 'DELETE'); dv.lib.items = r.items || []; dv.lib.results.forEach((x) => { if (x.id === t.dataset.id) x.inLibrary = false; }); paint(); break; }
        case 'lib-clear': if (await askConfirm('Remove every song from the library?')) { const r = await call('/api/library?all=true', 'DELETE'); dv.lib.items = r.items || []; dv.lib.results.forEach((x) => { x.inLibrary = false; }); paint(); } break;
        default: break;
      }
    } catch (error) { notifyToast(error.message, 'error'); }
  });
  MAIN.addEventListener('change', async (event) => {
    const key = event.target.dataset?.dvcfg; if (!key) return;
    const el = event.target;
    const value = el.type === 'checkbox' ? el.checked : (key === 'dimSeconds' ? Number(el.value) : el.value);
    try { await call('/api/device/config', 'PATCH', { [key]: value }); notifyToast('Saved. The device updates by itself.'); await load(); }
    catch (error) { notifyToast(error.message, 'error'); await load(); }
  });
  MAIN.addEventListener('submit', async (event) => {
    const id = event.target.id;
    if (id === 'dvLibSearch' || id === 'dvLibImport') {
      event.preventDefault();
      const L = dv.lib; const input = event.target.querySelector('input'); const text = input.value.trim(); if (!text || L.busy) return;
      L.busy = id === 'dvLibSearch' ? 'search' : 'import'; L.note = ''; if (id === 'dvLibSearch') L.q = text;
      paint();
      try {
        if (id === 'dvLibSearch') { const r = await call(`/api/library/search?q=${encodeURIComponent(text)}`); L.results = r.items || []; L.note = L.results.length ? '' : 'Nothing found. Try other words.'; L.noteBad = false; }
        else { const r = await call('/api/library/import', 'POST', { playlist: text }); L.items = r.items || L.items; L.note = `Added ${r.added ?? 0} song${r.added === 1 ? '' : 's'} from the playlist.`; L.noteBad = false; input.value = ''; }
      } catch (error) { L.note = /quota/i.test(error.message) ? 'YouTube\u2019s free search limit for today is used up. It works again tomorrow, or add another key.' : error.message; L.noteBad = true; }
      finally { L.busy = ''; document.activeElement?.blur?.(); paint(); }
      return;
    }
    if (id !== 'dvSay' && id !== 'dvPlay') return;
    event.preventDefault();
    const input = event.target.querySelector('input'); const text = input.value.trim();
    if (!text) return;
    try {
      await call('/api/device/command', 'POST', id === 'dvSay' ? { command: 'say', text } : { command: 'play', query: text });
      input.value = ''; notifyToast(id === 'dvSay' ? 'Sent. The device will say it.' : 'Sent. The device will play it.');
    } catch (error) { notifyToast(error.message, 'error'); }
  });
  let volTimer = null;
  MAIN.addEventListener('input', (event) => {
    if (event.target.id !== 'dvVol') return;
    const value = Number(event.target.value);
    const num = MAIN.querySelector('#dvVolNum'); if (num) num.textContent = String(value);
    clearTimeout(volTimer);
    volTimer = setTimeout(() => { call('/api/device/command', 'POST', { command: 'volume', value }).catch((error) => notifyToast(error.message, 'error')); }, 250);
  });

  return { renderers: { voicelink: page }, mountSlots };
}
