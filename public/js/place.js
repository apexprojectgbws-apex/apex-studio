// Location and weather. The browser (or phone) shares its position only when the person presses "Use my location" and allows it.
// The server keeps the last shared place, so weather questions in chat, by voice and on the ESP32 all use it.
export function initPlace(ctx) {
  const { ui, MAIN, api, escapeHtml: esc, notifyToast, svgIcon } = ctx;
  const KEY = 'apex-geo';
  const friendly = (text) => (/work out where|which city/i.test(String(text || '')) ? 'Press “Use my location” so APEX can show the weather where you are.' : String(text || ''));
  const p = { weather: null, error: '', loading: false, busy: false, loaded: false, at: 0 };
  const pref = () => { try { return localStorage.getItem(KEY) || ''; } catch { return ''; } };
  const setPref = (value) => { try { value ? localStorage.setItem(KEY, value) : localStorage.removeItem(KEY); } catch { /* storage blocked */ } };
  const saved = () => ui.state?.settings?.location || null;
  const sharing = () => Boolean(saved() && saved().enabled !== false);

  const ICONS = [[/thunder/i, '⛈️'], [/snow/i, '🌨️'], [/rain|drizzle|shower/i, '🌧️'], [/fog/i, '🌫️'], [/overcast/i, '☁️'], [/partly|mainly/i, '⛅'], [/clear|sunny/i, '☀️']];
  const iconFor = (text) => (ICONS.find(([re]) => re.test(text || '')) || [0, '🌡️'])[1];
  const dayName = (iso, i) => (i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short' }));

  function weatherBody() {
    const w = p.weather;
    if (p.loading && !w) return '<div class="empty-inline">Checking the weather…</div>';
    if (!w) {
      return `<div class="place-empty"><p>${esc(p.error || 'Share your location to see the weather where you are.')}</p><div class="button-row"><button class="button primary small" data-place="share">Use my location</button><button class="button small" data-place="refresh">Try again</button></div></div>`;
    }
    const c = w.current;
    return `<div class="place-now"><div class="place-icon" aria-hidden="true">${iconFor(c.condition)}</div><div><div class="place-temp">${esc(String(c.temperature_c))}°C</div><div class="place-cond">${esc(c.condition)}</div></div></div>
    <div class="place-facts"><span>Feels ${esc(String(c.feels_like_c))}°C</span><span>Humidity ${esc(String(c.humidity_percent))}%</span><span>Wind ${esc(String(c.wind_kmh))} km/h</span></div>
    <div class="place-days">${(w.forecast || []).map((d, i) => `<div class="place-day"><strong>${esc(dayName(d.date, i))}</strong><span aria-hidden="true">${iconFor(d.condition)}</span><small>${esc(String(d.min_c ?? '?'))}–${esc(String(d.max_c ?? '?'))}°C</small>${d.rain_chance_percent !== null && d.rain_chance_percent !== undefined ? `<small>Rain ${esc(String(d.rain_chance_percent))}%</small>` : ''}</div>`).join('')}</div>`;
  }
  function weatherCardHtml() {
    const where = p.weather?.location || saved()?.label || '';
    const note = sharing() ? 'YOUR LOCATION' : 'APPROXIMATE';
    const via = String(p.weather?.source || 'weather').toUpperCase();
    return `<article class="panel place-card" id="placeWeatherSlot"><div class="panel-head"><div><h2 class="panel-title">Weather${where ? ` · ${esc(where)}` : ''}</h2><span class="panel-meta">${note} / ${esc(via)}</span></div><div class="button-row"><button class="icon-button tiny" data-place="refresh" aria-label="Refresh weather" title="Refresh">${svgIcon('refresh', 16)}</button></div></div><div class="panel-body" data-place-body>${weatherBody()}${sharing() || !p.weather ? '' : '<div class="place-hint">This place is a guess from the internet connection. <button class="link-button" data-place="share">Use my exact location</button></div>'}</div></article>`;
  }
  function settingsCardHtml() {
    const loc = saved();
    const on = sharing();
    return `<section class="settings-card" id="placeSettingsSlot"><span class="eyebrow">LOCATION</span><h3>Your location</h3><p>Lets APEX show the weather where you are and answer "near me" questions. Your browser asks for permission first. Only the last shared place is saved, in this workspace, and you can remove it at any time.</p>
    <div class="side-stat-row"><span>Status</span><strong>${on ? 'SHARED' : 'NOT SHARED'}</strong></div>${on ? `<div class="side-stat-row"><span>Place</span><strong>${esc(loc.label || '—')}</strong></div><div class="side-stat-row"><span>Updated</span><strong>${esc(loc.savedAt ? new Date(loc.savedAt).toLocaleString() : '—')}</strong></div>` : ''}
    <div class="button-row" style="margin-top:12px"><button class="button primary small" data-place="share">${on ? 'Update my location' : 'Use my location'}</button>${on ? '<button class="button small" data-place="stop">Stop sharing</button>' : ''}</div></section>`;
  }

  function paint() {
    const slot = MAIN.querySelector('#placeWeatherSlot');
    if (slot) slot.outerHTML = weatherCardHtml();
    const settingsSlot = MAIN.querySelector('#placeSettingsSlot');
    if (settingsSlot) settingsSlot.outerHTML = settingsCardHtml();
  }
  async function loadWeather({ force = false } = {}) {
    if (p.loading) return;
    if (p.loaded && !force && Date.now() - p.at < 10 * 60 * 1000) return;
    p.loading = true; paint();
    try {
      const out = await api.request('/api/weather');
      p.weather = out.weather || null; p.error = out.weather ? '' : friendly(out.error);
    } catch (error) { p.weather = null; p.error = friendly(error.message); }
    p.loading = false; p.loaded = true; p.at = Date.now(); paint();
  }
  function readPosition() {
    return new Promise((resolve, reject) => {
      if (!('geolocation' in navigator)) return reject(new Error('This browser cannot share a location.'));
      if (!window.isSecureContext) return reject(new Error('Location only works on a secure (https) page.'));
      navigator.geolocation.getCurrentPosition(resolve, (error) => {
        reject(new Error(error.code === 1 ? 'Location permission was blocked. Allow it from the lock icon in the address bar, then try again.' : error.code === 3 ? 'Finding your location took too long. Try again.' : 'Your position could not be found.'));
      }, { enableHighAccuracy: false, timeout: 15000, maximumAge: 10 * 60 * 1000 });
    });
  }
  async function share({ quiet = false } = {}) {
    if (p.busy) return;
    p.busy = true;
    try {
      const pos = await readPosition();
      const tz = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { return undefined; } })();
      const out = await api.request('/api/location', { method: 'POST', body: JSON.stringify({ latitude: pos.coords.latitude, longitude: pos.coords.longitude, accuracy: pos.coords.accuracy, timezone: tz }) });
      ui.state.settings = { ...(ui.state.settings || {}), location: out.location };
      setPref('on');
      if (!quiet) notifyToast(`Location saved: ${out.location.label}`);
      p.loaded = false; await loadWeather({ force: true });
    } catch (error) { if (!quiet) notifyToast(error.message, 'error', 6500); }
    finally { p.busy = false; paint(); }
  }
  async function stop() {
    try { await api.request('/api/location', { method: 'DELETE' }); } catch (error) { notifyToast(error.message, 'error'); return; }
    if (ui.state?.settings) delete ui.state.settings.location;
    setPref('off'); p.loaded = false; p.weather = null; notifyToast('Location removed.');
    await loadWeather({ force: true });
  }
  document.addEventListener('click', (event) => {
    const button = event.target.closest?.('[data-place]');
    if (!button) return;
    const action = button.dataset.place;
    if (action === 'share') void share();
    else if (action === 'stop') void stop();
    else if (action === 'refresh') { p.loaded = false; void loadWeather({ force: true }); }
  });
  // After a person has shared once (and not turned it off), quietly keep the saved place fresh when permission is still granted.
  async function autoRefresh() {
    if (pref() !== 'on' || !sharing()) return;
    try {
      const status = await navigator.permissions?.query?.({ name: 'geolocation' });
      if (status && status.state !== 'granted') return;
      const age = Date.now() - new Date(saved().savedAt || 0).getTime();
      if (age > 30 * 60 * 1000) await share({ quiet: true });
    } catch { /* permissions API missing: skip silently */ }
  }
  function mountSlots() {
    if (MAIN.querySelector('#placeWeatherSlot') && !p.loading) void loadWeather();
  }
  return { weatherCardHtml, settingsCardHtml, mountSlots, autoRefresh };
}
