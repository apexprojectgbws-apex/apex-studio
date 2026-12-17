// Telegram card on the Connections page: shows the bot, connects the webhook, checks it, sends a test message.
export function initTelegram(ctx) {
  const { MAIN, api, escapeHtml: esc, notifyToast, formatRelative } = ctx;
  const tg = { status: null, error: '', busy: false };
  const send = (path, method, body) => api.request(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  const ICON = '<svg class="icon-svg" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 4 3 11l5.5 2L10 19l3-4 4.5 3.5z"/><path d="m8.5 13 8-6"/></svg>';
  const head = (state) => `<div class="connection-top"><div class="connection-icon">${ICON}</div><span class="connection-state ${state === 'CONNECTED' ? 'connected' : ''}">${state}</span></div><h3>Telegram</h3>`;

  function cardHtml() {
    if (tg.error) return `${head('UNAVAILABLE')}<p>${esc(tg.error)}</p><div class="connection-card-footer"><span class="connection-meta">TELEGRAM BOT</span><button class="button small" data-tg="refresh">Try again</button></div>`;
    const s = tg.status;
    if (!s) return `${head('LOADING…')}<p>Checking the connection…</p>`;
    if (!s.configured) {
      return `${head('NEEDS SETUP')}<p>Talk to APEX from your phone, by typing or with voice notes. Create a bot with <b>@BotFather</b> in Telegram, then add <code>TELEGRAM_BOT_TOKEN</code> in the server settings and restart. Steps: <code>docs/TELEGRAM.md</code>.</p><div class="connection-card-footer"><span class="connection-meta">TELEGRAM BOT / FREE</span></div>`;
    }
    const warns = [];
    if (!s.allowedCount) warns.push('Message your bot once: it replies with your Telegram ID. Put that number in <code>TELEGRAM_ALLOWED</code>. Until then APEX answers nobody.');
    if (!s.webhookUrl) warns.push('Press <b>Connect</b> so Telegram knows where to send your messages.');
    const warn = warns.length ? `<p class="gm-warn">${warns.join('<br>')}</p>` : '';
    const who = (s.people || []).length ? `<p>Can message: ${s.people.map((person) => esc(person.name || `ID ${person.hint}`) + (person.ready ? '' : ' (waiting for Start)')).join(', ')}</p>` : '';
    const last = s.lastError ? `<p class="gm-warn"><b>Last problem:</b> ${esc(s.lastError)}</p>` : '';
    const state = s.webhookUrl && s.allowedCount ? 'CONNECTED' : 'ALMOST READY';
    const bot = s.botUsername ? `Open <b>@${esc(s.botUsername)}</b> in Telegram` : 'Open your bot in Telegram';
    return `${head(state)}<p>${bot}, press Start, then type or send a voice note. Reminders that are due are sent to you here. Emails are sent only after you say yes.</p>${who}${warn}${last}<div class="connection-card-footer"><span class="connection-meta">${s.received} RECEIVED / ${s.replied} SENT / ${s.voiceNotes} VOICE${s.lastInboundAt ? ` · LAST ${esc(formatRelative(s.lastInboundAt)).toUpperCase()}` : ''}</span><span class="gm-actions"><button class="button small primary" data-tg="connect" ${tg.busy ? 'disabled' : ''}>${s.webhookUrl ? 'Reconnect' : 'Connect'}</button><button class="button small" data-tg="check" ${tg.busy ? 'disabled' : ''}>Check</button><button class="button small" data-tg="test" ${tg.busy ? 'disabled' : ''}>Send test</button></span></div>`;
  }

  function paint() { const card = MAIN.querySelector('#telegramCard'); if (card) card.innerHTML = cardHtml(); }
  async function load() {
    try { tg.status = await api.request('/api/telegram/status'); tg.error = ''; }
    catch (error) { tg.error = error.message || 'Could not load the Telegram status.'; }
    paint();
  }
  function mountSlots() { if (MAIN.querySelector('#telegramCard')) { paint(); void load(); } }

  MAIN.addEventListener('click', async (event) => {
    const t = event.target.closest('[data-tg]');
    if (!t || !MAIN.querySelector('#telegramCard')?.contains(t)) return;
    const run = async (path, done) => {
      tg.busy = true; paint();
      try { const r = await send(path, 'POST', {}); tg.status = r.status || tg.status; notifyToast(done(r)); }
      finally { tg.busy = false; paint(); }
    };
    try {
      switch (t.dataset.tg) {
        case 'refresh': await load(); break;
        case 'connect': await run('/api/telegram/connect', (r) => `Connected${r.bot ? ` to @${r.bot}` : ''}. Now message your bot.`); break;
        case 'check': await run('/api/telegram/check', (r) => `Bot @${r.bot || '?'} is reachable${r.pending ? `, ${r.pending} message(s) waiting` : ''}.`); break;
        case 'test': await run('/api/telegram/test', () => 'Test message sent. Check Telegram.'); break;
        default: break;
      }
    } catch (error) { tg.busy = false; await load(); notifyToast(error.message, 'error', 9000); }
  });

  return { cardHtml: '<article class="connection-card" id="telegramCard"></article>', mountSlots };
}
