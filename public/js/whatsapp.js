// WhatsApp card on the Connections page: shows whether the number is linked, checks it with Meta, sends a test message.
export function initWhatsapp(ctx) {
  const { MAIN, api, escapeHtml: esc, notifyToast, formatRelative } = ctx;
  const wa = { status: null, error: '', busy: false };
  const send = (path, method, body) => api.request(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  const ICON = '<svg class="icon-svg" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20l1.2-4.1A8 8 0 1 1 8.3 19z"/><path d="M9 9.5c0 3 2.5 5.5 5.5 5.5l1-1.5-2-1-.8.8c-.9-.4-1.6-1.1-2-2l.8-.8-1-2z"/></svg>';
  const head = (state) => `<div class="connection-top"><div class="connection-icon">${ICON}</div><span class="connection-state ${state === 'CONNECTED' ? 'connected' : ''}">${state}</span></div><h3>WhatsApp</h3>`;

  function cardHtml() {
    if (wa.error) return `${head('UNAVAILABLE')}<p>${esc(wa.error)}</p><div class="connection-card-footer"><span class="connection-meta">WHATSAPP CLOUD API</span><button class="button small" data-wa="refresh">Try again</button></div>`;
    const s = wa.status;
    if (!s) return `${head('LOADING…')}<p>Checking the connection…</p>`;
    if (!s.configured) {
      return `${head('NEEDS SETUP')}<p>Chat with APEX on WhatsApp. Add <code>WHATSAPP_TOKEN</code> and <code>WHATSAPP_PHONE_NUMBER_ID</code> in the server settings, then restart. Steps are in <code>docs/WHATSAPP.md</code>.</p><div class="connection-card-footer"><span class="connection-meta">WHATSAPP CLOUD API</span></div>`;
    }
    const warns = [];
    if (!s.webhookReady) warns.push('Add <code>WHATSAPP_VERIFY_TOKEN</code> so Meta can verify the webhook.');
    if (!s.allowedCount) warns.push('Add your number to <code>WHATSAPP_ALLOWED</code> (digits only, with country code). Until then APEX ignores every message.');
    if (!s.signatureCheck) warns.push('Optional but safer: add <code>WHATSAPP_APP_SECRET</code> so only Meta can call the webhook.');
    const warn = warns.length ? `<p class="gm-warn">${warns.join('<br>')}</p>` : '';
    const last = s.lastError ? `<p class="gm-warn"><b>Last problem:</b> ${esc(s.lastError)}</p>` : '';
    const state = s.webhookReady && s.allowedCount ? 'CONNECTED' : 'ALMOST READY';
    return `${head(state)}<p>Message the WhatsApp number from ${s.allowedCount ? `your ${s.allowedCount} allowed number${s.allowedCount > 1 ? 's' : ''}` : 'an allowed number'} and APEX answers. Emails are still sent only after you say yes.</p>${warn}${last}<p class="gm-small">Webhook address for Meta: <code>${esc(location.origin)}${esc(s.webhookPath)}</code></p><div class="connection-card-footer"><span class="connection-meta">${s.received} RECEIVED / ${s.replied} REPLIED${s.lastInboundAt ? ` · LAST ${esc(formatRelative(s.lastInboundAt)).toUpperCase()}` : ''}</span><span class="gm-actions"><button class="button small" data-wa="check" ${wa.busy ? 'disabled' : ''}>Check number</button><button class="button small" data-wa="test" ${wa.busy ? 'disabled' : ''}>Send test</button></span></div>`;
  }

  function paint() { const card = MAIN.querySelector('#whatsappCard'); if (card) card.innerHTML = cardHtml(); }
  async function load() {
    try { wa.status = await api.request('/api/whatsapp/status'); wa.error = ''; }
    catch (error) { wa.error = error.message || 'Could not load the WhatsApp status.'; }
    paint();
  }
  function mountSlots() { if (MAIN.querySelector('#whatsappCard')) { paint(); void load(); } }

  MAIN.addEventListener('click', async (event) => {
    const t = event.target.closest('[data-wa]');
    if (!t || !MAIN.querySelector('#whatsappCard')?.contains(t)) return;
    try {
      switch (t.dataset.wa) {
        case 'refresh': await load(); break;
        case 'check': {
          wa.busy = true; paint();
          try { const r = await send('/api/whatsapp/check', 'POST', {}); notifyToast(`Linked to ${r.number || 'the test number'}${r.name ? ` (${r.name})` : ''}.`); wa.status = r.status || wa.status; }
          finally { wa.busy = false; paint(); }
          break;
        }
        case 'test': {
          wa.busy = true; paint(); notifyToast('Sending a test message…');
          try { const r = await send('/api/whatsapp/test', 'POST', {}); notifyToast(`Test message sent to ${r.to}. Check WhatsApp.`); wa.status = r.status || wa.status; }
          finally { wa.busy = false; paint(); }
          break;
        }
        default: break;
      }
    } catch (error) { wa.busy = false; await load(); notifyToast(error.message, 'error', 9000); }
  });

  return { cardHtml: '<article class="connection-card" id="whatsappCard"></article>', mountSlots };
}
