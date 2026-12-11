// Voice device page: connect the APEX Voice hardware (ESP32 with microphone, speaker and screen) to this server,
// see its status, send it commands, test its voice and music, and find the wiring and setup steps.
import { FIRMWARE, PINS, ARDUINO_SETTINGS, WIFI_SETUP, BUTTON_HELP, serverAddress } from './firmware.js?v=2001';

export function initVoicelink(ctx) {
  const { ui, MAIN, api, escapeHtml: esc, notifyToast, askConfirm, formatRelative, pageHead } = ctx;
  const dv = { status: null, events: [], error: '', timer: null, key: '', showKey: false };
  const call = (path, method = 'GET', body) => api.request(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  const when = (value) => (value ? formatRelative(value) : '—');

  const musicBlocked = (m) => /sign in|not a bot|confirm you|HTTP Error 429|403|blocked|cookies/i.test(String(m?.lastError || '')) && m?.lastOk === false;
  function musicText(s) {
    const m = s.music || {};
    if (!m.ffmpeg) return 'ffmpeg is missing. Windows: winget install Gyan.FFmpeg';
    if (!m.ytdlp && !m.pipedServers) return s.hosted
      ? `yt-dlp is not installed on this server. Studio tries to download it by itself when it starts${m.installError ? ` (last problem: ${m.installError})` : ''}. Wait a minute and press Refresh. If it stays like this, see "Music" below.`
      : 'yt-dlp is not installed. Windows: winget install yt-dlp.yt-dlp, then restart Studio.';
    if (musicBlocked(m)) return `YouTube refused this server (${m.lastError}). Free hosting servers are often blocked. Run Studio on your computer, or see "Music" below.`;
    return `yt-dlp ${m.ytdlpVersion || ''} is ready${m.youtubeKey ? ', with a YouTube search key' : ''}.`;
  }
  const health = (ok, label, detail) => `<div class="dv-health ${ok ? 'ok' : 'bad'}"><b>${ok ? '✓' : '✕'} ${esc(label)}</b><span>${esc(detail)}</span></div>`;

  function liveHtml() {
    if (dv.error) return `<section class="panel"><p class="dv-error dv-live-msg">${esc(dv.error)}</p></section>`;
    const s = dv.status;
    if (!s) return '<section class="panel"><p class="muted dv-live-msg">Loading…</p></section>';
    const online = s.devices.filter((d) => d.online);
    const m = s.metrics || {};
    const address = serverAddress(s.wsUrl);
    const shownKey = dv.showKey && dv.key ? dv.key : s.key;
    const voices = s.speech?.voices || [];
    const readyVoice = voices.find((v) => v.ready);
    const status = `<section class="panel dv-status"><div class="panel-head"><div><h2 class="panel-title">Connect your device</h2><span class="panel-meta">TYPE THESE TWO THINGS ON THE DEVICE'S SETUP PAGE</span></div><span class="connection-state ${online.length ? 'connected' : ''}">${online.length ? `${online.length} ONLINE` : 'NO DEVICE ONLINE'}</span></div>
      <dl class="dv-facts"><div><dt>Server address</dt><dd><code>${esc(address)}</code> <button class="button small" data-dv="copy-address" type="button">Copy</button></dd></div>
      <div><dt>Device key</dt><dd><code id="dvKey">${esc(shownKey)}</code> <button class="button small" data-dv="show-key" type="button">${dv.showKey ? 'Hide' : 'Show'}</button> <button class="button small" data-dv="copy-key" type="button">Copy</button> <button class="button small" data-dv="rotate" type="button" ${s.keySource === 'env' ? 'disabled title="The key is set by APEX_DEVICE_KEY in your host settings."' : ''}>New key</button></dd></div></dl>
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
    const metrics = `<section class="dv-metrics" aria-label="Voice device numbers">${[['Questions', m.turns ?? 0], ['Last 24 h', m.turnsLast24h ?? 0], ['Songs', m.songs ?? 0], ['Errors', m.errors ?? 0], ['Hearing', `${m.avgSttMs ?? 0} ms`], ['AI', `${m.avgAiMs ?? 0} ms`], ['To first sound', `${m.avgFirstAudioMs ?? 0} ms`]].map(([k, v]) => `<div><b>${esc(String(v))}</b><span>${k}</span></div>`).join('')}</section>`;
    const rows = dv.events.length ? dv.events.map((e) => {
      if (e.kind === 'turn') return `<li class="dv-row ${e.ok === false ? 'bad' : ''}"><span class="dv-kind">TALK</span><div><p><b>You:</b> ${esc(e.user || '')}</p><p><b>APEX:</b> ${esc(e.assistant || '')}</p>${e.error ? `<p class="dv-error">${esc(e.error)}</p>` : ''}</div><time>${when(e.at)}</time></li>`;
      if (e.kind === 'music') return `<li class="dv-row ${e.ok === false ? 'bad' : ''}"><span class="dv-kind">MUSIC</span><div><p>${esc(e.text || '')}${e.error ? ` — <span class="dv-error">${esc(e.error)}</span>` : ''}</p></div><time>${when(e.at)}</time></li>`;
      return `<li class="dv-row ${e.ok === false || e.kind === 'error' ? 'bad' : ''}"><span class="dv-kind">${esc(String(e.kind || 'LINK').toUpperCase())}</span><div><p>${esc(e.text || e.error || e.message || '')}</p></div><time>${when(e.at)}</time></li>`;
    }).join('') : '<li class="dv-empty">Nothing yet. When the device hears you, it shows up here.</li>';
    const log = `<section class="panel"><div class="panel-head"><div><h2 class="panel-title">Conversations and events</h2><span class="panel-meta">NEWEST FIRST</span></div><button class="button small" data-dv="clear" type="button">Clear</button></div><ul class="dv-log">${rows}</ul></section>`;
    return `${status}${devices}${checks}${control}${metrics}${log}`;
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

  function page() { return `${pageHead('voicelink', '<button class="button" data-dv="refresh" type="button">Refresh</button>')}<div id="dvLive">${liveHtml()}</div>${firmwareHtml()}`; }

  async function load() {
    try {
      const [status, events] = await Promise.all([call('/api/device/status'), call('/api/device/events?limit=60')]);
      dv.status = status; dv.events = events.events || []; dv.error = '';
    } catch (error) { dv.error = error.message || 'Could not load the voice device status.'; }
    paint();
  }
  function paint() {
    const slot = MAIN.querySelector('#dvLive'); if (!slot) return;
    const active = document.activeElement;   // do not wipe what is being typed while the page refreshes
    if (active && slot.contains(active) && /INPUT/.test(active.tagName) && active.type !== 'range') return;
    if (active && active.id === 'dvVol') return;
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
        case 'copy-address': await copy(serverAddress(dv.status?.wsUrl), 'Server address copied.'); break;
        case 'show-key': if (!dv.showKey) dv.key = (await call('/api/device/key')).key; dv.showKey = !dv.showKey; paint(); break;
        case 'copy-key': dv.key = dv.key || (await call('/api/device/key')).key; await copy(dv.key, 'Device key copied.'); break;
        case 'rotate': if (await askConfirm('Make a new device key? Every device must be set up again with the new key.')) { const r = await call('/api/device/key/rotate', 'POST', {}); dv.key = r.key; dv.showKey = true; notifyToast('New key made. Update your device.'); await load(); } break;
        case 'clear': if (await askConfirm('Clear the conversation and event history?')) { await call('/api/device/events', 'DELETE'); dv.events = []; paint(); } break;
        case 'stop': await call('/api/device/command', 'POST', { command: 'stop' }); notifyToast('Stopped.'); break;
        case 'test-speech': { result('Testing the voice…'); const r = await call('/api/device/test-speech', 'POST', {}); result(r.ok ? `The voice works (${r.seconds} s of speech made in ${r.ms} ms).` : `The voice failed: ${r.error}`, !r.ok); break; }
        case 'test-music': { result('Searching for a song…'); const r = await call('/api/device/test-music', 'POST', { query: 'Kesariya' }); result(r.ok ? `Music works: “${r.title}” (${r.ms} ms).` : `Music failed: ${r.error}`, !r.ok); break; }
        default: break;
      }
    } catch (error) { notifyToast(error.message, 'error'); }
  });
  MAIN.addEventListener('submit', async (event) => {
    const id = event.target.id;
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
