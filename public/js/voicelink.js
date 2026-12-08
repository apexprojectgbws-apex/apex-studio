// Voice device page: connect APEX Studio to your voice hardware agent (its MCP endpoint), see status, calls and metrics,
// and find the facts and flash command for the device firmware.
import { FIRMWARE, FLASH_MAP, PARTITIONS, DEVICE_TOOLS, cleanPort, buildFlashCommand } from './firmware.js?v=1120';

export function initVoicelink(ctx) {
  const { ui, MAIN, api, escapeHtml: esc, notifyToast, askConfirm, formatRelative, pageHead } = ctx;
  const xz = { status: null, events: [], error: '', timer: null, busy: false };
  const send = (path, method, body) => api.request(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  const STATE = { connected: ['CONNECTED', 'connected'], connecting: ['CONNECTING…', ''], waiting: ['RETRYING', ''], error: ['CHECK ADDRESS', ''], off: ['NOT CONNECTED', ''] };

  function liveHtml() {
    if (xz.error) return `<section class="panel"><p class="xz-error xz-live-msg">${esc(xz.error)}</p></section>`;
    const s = xz.status;
    if (!s) return '<section class="panel"><p class="muted xz-live-msg">Loading…</p></section>';
    const [label, cls] = STATE[s.state] || STATE.off;
    const m = s.metrics || {};
    const when = (value) => (value ? formatRelative(value) : '—');
    const status = `<section class="panel xz-status"><div class="panel-head"><div><h2 class="panel-title">Connection</h2><span class="panel-meta">APEX → VOICE DEVICE MCP ENDPOINT</span></div><span class="connection-state ${cls}">${label}</span></div>
      <dl class="xz-facts"><div><dt>Endpoint</dt><dd>${s.endpoint ? esc(s.endpoint) : 'Not set yet'}</dd></div><div><dt>Connected since</dt><dd>${when(s.since)}</dd></div><div><dt>Last message</dt><dd>${when(s.lastSeenAt)}</dd></div>${s.error ? `<div><dt>Last problem</dt><dd class="xz-error">${esc(s.error)}</dd></div>` : ''}</dl>
      <div class="button-row xz-actions"><button class="button small" data-xz="reconnect" ${s.configured ? '' : 'disabled'}>Reconnect</button><button class="button small" data-xz="disconnect" ${s.configured ? '' : 'disabled'}>Disconnect</button><button class="button small" data-xz="forget" ${s.source === 'page' ? '' : 'disabled'}>Remove saved address</button></div></section>`;
    const note = s.hosted && s.configured && !s.envSet
      ? '<section class="panel"><p class="xz-error xz-live-msg"><b>Important when hosted online:</b> the address you pasted here is kept on the server\'s temporary disk and is erased whenever the server restarts or is redeployed. Add it once as the environment variable <b>APEX_VOICE_ENDPOINT</b> in your hosting dashboard so it always reconnects by itself.</p></section>'
      : '';
    const metrics = `<section class="xz-metrics" aria-label="Voice device metrics">${[['Calls', m.calls ?? 0], ['Last 24 h', m.callsLast24h ?? 0], ['Errors', m.errors ?? 0], ['Average reply', `${m.avgMs ?? 0} ms`], ['Slowest 5%', `${m.p95Ms ?? 0} ms`]].map(([k, v]) => `<div><b>${esc(String(v))}</b><span>${k}</span></div>`).join('')}</section>`;
    const tools = `<section class="panel"><div class="panel-head"><div><h2 class="panel-title">Tools your device can use</h2><span class="panel-meta">${(s.tools || []).length} TOOLS</span></div></div><div class="xz-chips">${(s.tools || []).map((name) => `<span>${esc(name)}</span>`).join('')}</div></section>`;
    const rows = xz.events.length ? xz.events.map((e) => {
      if (e.kind === 'tool') return `<li class="xz-row ${e.ok === false ? 'bad' : ''}"><span class="xz-kind">TOOL</span><div><strong>${esc(e.name)}</strong> <small>${e.ok === false ? 'failed' : 'ok'} · ${Number(e.ms) || 0} ms</small><p>${esc(e.summary || '')}</p></div><time>${when(e.at)}</time></li>`;
      if (e.kind === 'conversation') return `<li class="xz-row"><span class="xz-kind">${e.role === 'assistant' ? 'APEX' : 'USER'}</span><div><p>${esc(e.text || '')}</p></div><time>${when(e.at)}</time></li>`;
      return `<li class="xz-row"><span class="xz-kind">LINK</span><div><p>${esc(e.text || '')}</p></div><time>${when(e.at)}</time></li>`;
    }).join('') : '<li class="xz-empty">Nothing yet. Once your voice device asks APEX for something, it shows up here.</li>';
    const log = `<section class="panel"><div class="panel-head"><div><h2 class="panel-title">Conversations and calls</h2><span class="panel-meta">NEWEST FIRST</span></div><button class="button small" data-xz="clear">Clear</button></div><ul class="xz-log">${rows}</ul></section>`;
    return `${status}${note}${metrics}${tools}${log}`;
  }

  function firmwareHtml() {
    const f = FIRMWARE;
    const facts = [['Firmware', `${f.name} ${f.version} (${f.idf}), built ${f.built}`], ['Board', `${f.board}: ${f.chip}`], ['Display', f.display], ['Microphone', f.mic], ['Speaker amplifier', f.amp], ['Cloud', f.cloud]];
    const flash = `<details class="fw-details"><summary>Flash or update the firmware</summary>
      <ol class="xz-steps"><li>Install Python, then once: <code>python -m pip install esptool</code>. Plug the board in with a USB <b>data</b> cable.</li><li>Easiest: use the <b>APEX firmware kit</b> and double-click <code>Flash-APEX.bat</code>. It checks the files, can back up the board first, finds the port and flashes.</li><li>Manual way: open PowerShell in the folder with the 5 firmware files and run the command below. Wi-Fi and activation are kept.</li><li>If it cannot connect: hold <b>BOOT</b>, tap <b>RESET</b>, release BOOT, then run it again. Try <code>-b 115200</code> for a weak cable.</li></ol>
      <div class="fw-row"><div class="field"><label for="fwPort">Port</label><input id="fwPort" type="text" value="COM3" maxlength="40" autocomplete="off" spellcheck="false" /></div><button class="button small" type="button" data-fw="copy">Copy command</button></div>
      <code class="fw-code" id="fwCommand">${esc(buildFlashCommand('COM3'))}</code>
      <table class="fw-table"><thead><tr><th>File</th><th>Address</th></tr></thead><tbody>${FLASH_MAP.map(([file, address]) => `<tr><td>${esc(file)}</td><td>${esc(address)}</td></tr>`).join('')}</tbody></table></details>`;
    const first = `<details class="fw-details"><summary>First start and pairing</summary>
      <ol class="xz-steps"><li>With no Wi-Fi saved, the screen shows <b>Wi-Fi Configuration Mode</b> and a <b>Hotspot</b> name. Join it with your phone and open the address shown (normally 192.168.4.1).</li><li>Choose your Wi-Fi. Leave <b>Custom OTA URL</b> empty.</li><li>If the screen shows a code, enter it on xiaozhi.me to bind the device to your agent.</li><li>Paste the agent's MCP endpoint in the box above and press <b>Save and connect</b>.</li><li>To watch the board: <code>python -m serial.tools.miniterm COM3 115200</code>.</li></ol></details>`;
    const parts = `<details class="fw-details"><summary>Flash map (16 MB)</summary><table class="fw-table"><thead><tr><th>Partition</th><th>Address</th><th>Size</th></tr></thead><tbody>${PARTITIONS.map(([name, address, size]) => `<tr><td>${esc(name)}</td><td>${esc(address)}</td><td>${esc(size)}</td></tr>`).join('')}</tbody></table></details>`;
    return `<section class="panel xz-firmware"><div class="panel-head"><div><h2 class="panel-title">Device firmware</h2><span class="panel-meta">${esc(f.name.toUpperCase())} ${esc(f.version)} · ${esc(f.board.toUpperCase())} BOARD</span></div></div>
      <dl class="xz-facts">${facts.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>${flash}${first}${parts}
      <p class="muted fw-note">The device also has its own tools for the cloud AI:</p><div class="xz-chips">${DEVICE_TOOLS.map((name) => `<span>${esc(name)}</span>`).join('')}</div></section>`;
  }

  function page() {
    const how = `<section class="panel"><div class="panel-head"><div><h2 class="panel-title">Set up in 3 steps</h2><span class="panel-meta">YOUR VOICE AGENT CONSOLE</span></div></div><ol class="xz-steps"><li>Open the console of your voice agent, open the agent, and find <b>MCP endpoint</b> (MCP 接入点). Copy the address that starts with <code>wss://</code>.</li><li>Paste it below and press <b>Save and connect</b>. Keep APEX Studio running.</li><li>Say to your device: <i>"What tasks do I have?"</i> or <i>"Ask APEX who is the chief minister of Bihar"</i>.</li></ol>
      <form id="xzForm" class="xz-form"><div class="field"><label for="xzEndpoint">MCP endpoint address</label><input id="xzEndpoint" name="endpoint" type="password" autocomplete="off" spellcheck="false" placeholder="wss://…/mcp/?token=…" /></div><button class="button primary" type="submit">Save and connect</button></form></section>`;
    return `${pageHead('voicelink', '<button class="button" data-xz="refresh">Refresh</button>')}${how}<div id="xzLive">${liveHtml()}</div>${firmwareHtml()}`;
  }

  async function load() {
    try {
      const [status, events] = await Promise.all([api.request('/api/voicelink/status'), api.request('/api/voicelink/events?limit=60')]);
      xz.status = status; xz.events = events.events || []; xz.error = '';
    } catch (error) { xz.error = error.message || 'Could not load the voice device status.'; }
    paint();
  }
  function paint() { const slot = MAIN.querySelector('#xzLive'); if (slot) slot.innerHTML = liveHtml(); }
  function mountSlots() {
    clearInterval(xz.timer); xz.timer = null;
    if (ui.page !== 'voicelink') return;
    void load();
    xz.timer = setInterval(() => { if (ui.page !== 'voicelink') { clearInterval(xz.timer); xz.timer = null; } else if (!document.hidden) void load(); }, 5000);
  }

  MAIN.addEventListener('click', async (event) => {
    const t = event.target.closest('[data-xz]');
    if (!t) return;
    try {
      switch (t.dataset.xz) {
        case 'refresh': await load(); break;
        case 'reconnect': xz.status = await send('/api/voicelink/reconnect', 'POST', {}); notifyToast('Reconnecting to the voice device…'); paint(); break;
        case 'disconnect': xz.status = await send('/api/voicelink/disconnect', 'POST', {}); notifyToast('Disconnected from the voice device.'); paint(); break;
        case 'forget': if (await askConfirm('Remove the saved address from APEX Studio?')) { xz.status = await send('/api/voicelink/endpoint', 'DELETE'); notifyToast('Saved address removed.'); paint(); } break;
        case 'clear': if (await askConfirm('Clear the conversation and call history?')) { await send('/api/voicelink/events', 'DELETE'); xz.events = []; paint(); } break;
        default: break;
      }
    } catch (error) { notifyToast(error.message, 'error'); }
  });
  MAIN.addEventListener('input', (event) => {
    if (event.target.id !== 'fwPort') return;
    const out = MAIN.querySelector('#fwCommand');
    if (out) out.textContent = buildFlashCommand(event.target.value);
  });
  MAIN.addEventListener('click', async (event) => {
    const t = event.target.closest('[data-fw="copy"]');
    if (!t) return;
    const text = buildFlashCommand(MAIN.querySelector('#fwPort')?.value);
    const field = MAIN.querySelector('#fwPort');
    if (field && field.value.trim() !== cleanPort(field.value)) notifyToast('That port name looked odd, so COM3 was used.');
    try { await navigator.clipboard.writeText(text); notifyToast('Command copied.'); }
    catch { notifyToast('Could not copy. Select the command and copy it by hand.', 'error'); }
  });
  MAIN.addEventListener('submit', async (event) => {
    if (event.target.id !== 'xzForm') return;
    event.preventDefault();
    const input = event.target.querySelector('#xzEndpoint');
    try {
      xz.status = await send('/api/voicelink/endpoint', 'PUT', { endpoint: input.value });
      input.value = ''; notifyToast('Saved. Connecting…'); paint();
      setTimeout(() => { void load(); }, 2500);
    } catch (error) { notifyToast(error.message, 'error'); }
  });

  return { renderers: { voicelink: page }, mountSlots };
}
