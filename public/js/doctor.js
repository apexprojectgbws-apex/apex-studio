// System check panel on the Connections page: what works, what is risky, and exactly how to fix it.
export function initDoctor(ctx) {
  const { MAIN, api, escapeHtml: esc } = ctx;
  const dr = { data: null, error: '', loading: false };
  const WORD = { ok: 'OK', warn: 'CHECK', bad: 'FIX', info: 'OPTIONAL' };

  function bodyHtml() {
    if (dr.error) return `<p class="dr-note">${esc(dr.error)}</p>`;
    if (!dr.data) return '<p class="dr-note">Checking…</p>';
    return `<ul class="dr-list">${dr.data.checks.map((c) => `<li class="dr-item dr-${esc(c.status)}"><span class="dr-dot" aria-hidden="true"></span><div><div class="dr-top"><b>${esc(c.label)}</b><span class="dr-tag">${WORD[c.status] || ''}</span></div><p>${esc(c.detail)}</p>${c.fix ? `<p class="dr-fix"><b>How:</b> ${esc(c.fix)}</p>` : ''}</div></li>`).join('')}</ul>`;
  }
  function headMeta() {
    const s = dr.data?.summary;
    if (!s) return 'READING SETTINGS';
    return s.bad ? `${s.bad} TO FIX` : s.warn ? `${s.warn} TO CHECK` : 'ALL GOOD';
  }
  function panelInner() {
    return `<div class="panel-head"><div><h2 class="panel-title">System check</h2><span class="panel-meta">${headMeta()}</span></div><button class="button small" type="button" data-dr="refresh" ${dr.loading ? 'disabled' : ''}>Run again</button></div>${bodyHtml()}`;
  }
  function paint() { const el = MAIN.querySelector('#doctorPanel'); if (el) el.innerHTML = panelInner(); }
  async function load() {
    dr.loading = true; paint();
    try { dr.data = await api.request('/api/doctor'); dr.error = ''; }
    catch (error) { dr.error = error.message || 'Could not run the system check.'; }
    dr.loading = false; paint();
  }
  function mountSlots() { if (MAIN.querySelector('#doctorPanel')) { paint(); void load(); } }

  MAIN.addEventListener('click', (event) => {
    const t = event.target.closest('[data-dr]');
    if (t && MAIN.querySelector('#doctorPanel')?.contains(t)) void load();
  });

  return { panelHtml: '<section class="panel dr-panel" id="doctorPanel"></section>', mountSlots };
}
