// Gmail card on the Connections page: connect once, send a test email, manage the contacts the assistant can email by name.
export function initGmail(ctx) {
  const { MAIN, api, escapeHtml: esc, notifyToast, askConfirm, formatRelative } = ctx;
  const gm = { status: null, contacts: [], error: '', busy: false, open: false };
  const send = (path, method, body) => api.request(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  const ICON = '<svg class="icon-svg" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="5.5" width="17" height="13" rx="2"/><path d="m4 7 8 6 8-6"/></svg>';

  function contactsHtml() {
    const rows = gm.contacts.length
      ? gm.contacts.map((c) => `<li class="gm-contact"><span><b>${esc(c.name)}</b><small>${esc(c.email)}</small></span>${c.fixed ? '<em>fixed</em>' : `<button class="button small" type="button" data-gm="remove" data-id="${esc(c.id)}" aria-label="Remove ${esc(c.name)}">Remove</button>`}</li>`).join('')
      : '<li class="gm-empty">No contacts yet. Add one, then say “email Amit”.</li>';
    return `<details class="gm-contacts" ${gm.open ? 'open' : ''}><summary>Contacts (${gm.contacts.length})</summary><ul class="gm-list">${rows}</ul>
      <form class="gm-form" id="gmContactForm"><input name="name" type="text" placeholder="Name" maxlength="60" autocomplete="off" required /><input name="email" type="email" placeholder="email@example.com" maxlength="254" autocomplete="off" required /><button class="button small" type="submit">Add</button></form></details>`;
  }

  function cardHtml() {
    if (gm.error) return `<div class="connection-top"><div class="connection-icon">${ICON}</div><span class="connection-state">UNAVAILABLE</span></div><h3>Gmail</h3><p>${esc(gm.error)}</p><div class="connection-card-footer"><span class="connection-meta">EMAIL / GMAIL API</span><button class="button small" data-gm="refresh">Try again</button></div>`;
    const s = gm.status;
    if (!s) return `<div class="connection-top"><div class="connection-icon">${ICON}</div><span class="connection-state">LOADING…</span></div><h3>Gmail</h3><p>Checking the connection…</p>`;
    if (!s.configured) {
      return `<div class="connection-top"><div class="connection-icon">${ICON}</div><span class="connection-state">NEEDS SETUP</span></div><h3>Gmail</h3><p>Let APEX send emails from your Gmail. Add <code>GMAIL_CLIENT_ID</code> and <code>GMAIL_CLIENT_SECRET</code> in the server settings, then restart. Steps are in <code>docs/GMAIL.md</code>.</p><div class="connection-card-footer"><span class="connection-meta">EMAIL / GMAIL API</span></div>`;
    }
    if (!s.connected) {
      return `<div class="connection-top"><div class="connection-icon">${ICON}</div><span class="connection-state">NOT CONNECTED</span></div><h3>Gmail</h3><p>Press Connect, sign in with Google and allow <b>Send email on your behalf</b>. APEX can only send; it cannot read your inbox.</p><p class="gm-small">Return address to allow in Google Cloud: <code>${esc(s.redirectUri)}</code></p><div class="connection-card-footer"><span class="connection-meta">EMAIL / GMAIL API</span><button class="button small primary" data-gm="connect" ${gm.busy ? 'disabled' : ''}>Connect Gmail</button></div>`;
    }
    const who = s.email ? `<b>${esc(s.email)}</b>` : 'your Gmail account';
    const keep = s.hosted && s.source === 'saved'
      ? '<p class="gm-warn"><b>Do this once:</b> this server forgets saved sign-ins when it restarts. Add the setting <code>GMAIL_REFRESH_TOKEN</code> in your host’s dashboard (the connect page showed the value). Until then, press Connect Gmail again after a restart.</p>' : '';
    const stillEnv = s.source === 'environment' ? '<p class="gm-small">Sign-in is stored in the server setting GMAIL_REFRESH_TOKEN.</p>' : '';
    return `<div class="connection-top"><div class="connection-icon">${ICON}</div><span class="connection-state connected">CONNECTED</span></div><h3>Gmail</h3><p>APEX can send email from ${who}. Say “send an email to …”; it reads the draft back and sends only after you say yes.</p>${keep}${stillEnv}${contactsHtml()}<div class="connection-card-footer"><span class="connection-meta">SENT / ${s.sentLastHour} OF ${s.limitPerHour} PER HOUR${s.connectedAt ? ` · SINCE ${esc(formatRelative(s.connectedAt)).toUpperCase()}` : ''}</span><span class="gm-actions"><button class="button small" data-gm="test" ${gm.busy ? 'disabled' : ''}>Send test email</button><button class="button small" data-gm="disconnect">Disconnect</button></span></div>`;
  }

  function paint() { const card = MAIN.querySelector('#gmailCard'); if (card) card.innerHTML = cardHtml(); }
  async function load() {
    try {
      const [status, list] = await Promise.all([api.request('/api/gmail/status'), api.request('/api/gmail/contacts')]);
      gm.status = status; gm.contacts = list.contacts || []; gm.error = '';
    } catch (error) { gm.error = error.message || 'Could not load the Gmail status.'; }
    paint();
  }
  function mountSlots() { if (MAIN.querySelector('#gmailCard')) { paint(); void load(); } }

  MAIN.addEventListener('toggle', (event) => { if (event.target.classList?.contains('gm-contacts')) gm.open = event.target.open; }, true);
  MAIN.addEventListener('click', async (event) => {
    const t = event.target.closest('[data-gm]');
    if (!t || !MAIN.querySelector('#gmailCard')?.contains(t)) return;
    try {
      switch (t.dataset.gm) {
        case 'refresh': await load(); break;
        case 'connect': { gm.busy = true; paint(); const { url } = await send('/api/gmail/connect', 'POST', {}); window.location.assign(url); return; }
        case 'test': {
          gm.busy = true; paint(); notifyToast('Sending a test email…');
          try { const r = await send('/api/gmail/test', 'POST', {}); notifyToast(`Test email sent to ${(r.to || [])[0] || 'you'}. Check the inbox.`); }
          finally { gm.busy = false; await load(); }
          break;
        }
        case 'disconnect': {
          if (!(await askConfirm('Disconnect Gmail? APEX will no longer be able to send email.'))) break;
          const r = await send('/api/gmail/disconnect', 'POST', {});
          notifyToast(r.stillConnectedByEnvironment ? 'Saved sign-in removed. The server setting GMAIL_REFRESH_TOKEN still connects Gmail; delete it in the host dashboard to finish.' : 'Gmail disconnected.');
          await load(); break;
        }
        case 'remove': { const r = await send(`/api/gmail/contacts/${encodeURIComponent(t.dataset.id)}`, 'DELETE'); gm.contacts = r.contacts || []; paint(); break; }
        default: break;
      }
    } catch (error) { gm.busy = false; paint(); notifyToast(error.message, 'error', 7000); }
  });
  MAIN.addEventListener('submit', async (event) => {
    if (event.target.id !== 'gmContactForm') return;
    event.preventDefault();
    const form = new FormData(event.target);
    try {
      const r = await send('/api/gmail/contacts', 'POST', { name: form.get('name'), email: form.get('email') });
      gm.contacts = r.contacts || []; gm.open = true; paint(); notifyToast('Contact saved.');
    } catch (error) { notifyToast(error.message, 'error'); }
  });

  return { cardHtml: '<article class="connection-card" id="gmailCard"></article>', mountSlots };
}
