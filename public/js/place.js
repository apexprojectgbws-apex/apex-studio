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

  // Thin line weather icons (they follow the text colour, so they work on the light and dark themes).
  const SUN = '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M18.7 5.3l-1.6 1.6M6.9 17.1l-1.6 1.6"/>';
  const CLOUD = '<path d="M7 18.5h10a4 4 0 0 0 .6-7.95A5.6 5.6 0 0 0 6.7 9.9 4.3 4.3 0 0 0 7 18.5Z"/>';
  const CLOUD_HI = '<path d="M7 15.5h10a3.6 3.6 0 0 0 .5-7.15A5.2 5.2 0 0 0 7.6 7.4 4.1 4.1 0 0 0 7 15.5Z"/>';
  const MOON = '<path d="M20 14.2A8.2 8.2 0 1 1 9.8 4a6.6 6.6 0 0 0 10.2 10.2Z"/>';
  const PARTLY_NIGHT = '<path d="M10.2 3.4a4.3 4.3 0 1 0 5.4 5.4 3.5 3.5 0 0 1-5.4-5.4Z"/><path d="M9 20h8.3a3.4 3.4 0 0 0 .4-6.8 4.6 4.6 0 0 0-8.7 1A3 3 0 0 0 9 20Z"/>';
  const SHAPES = {
    clear: SUN,
    partly: '<circle cx="8.5" cy="8.5" r="3"/><path d="M8.5 2.5v1.4M2.5 8.5h1.4M4.3 4.3l1 1M12.7 4.3l-1 1"/><path d="M9 20h8.3a3.4 3.4 0 0 0 .4-6.8 4.6 4.6 0 0 0-8.7 1A3 3 0 0 0 9 20Z"/>',
    cloud: CLOUD,
    fog: '<path d="M7 13h10a3.6 3.6 0 0 0 .5-7.15A5.2 5.2 0 0 0 7.6 4.9 4.1 4.1 0 0 0 7 13Z"/><path d="M4 17h16M7 20.5h10"/>',
    drizzle: `${CLOUD_HI}<path d="M9 18.5v1.2M13 18.5v1.2M17 18.5v1.2"/>`,
    rain: `${CLOUD_HI}<path d="m8.5 18-1 2.6M12.5 18l-1 2.6M16.5 18l-1 2.6"/>`,
    snow: `${CLOUD_HI}<path d="M8.5 18.6v.1M12 20v.1M15.5 18.6v.1"/>`,
    thunder: `${CLOUD_HI}<path d="m12.6 15.8-2 3h3l-1.8 3"/>`,
    none: '<circle cx="12" cy="12" r="8"/><path d="M12 8v5M12 16v.1"/>',
  };
  const kindOf = (text) => { const t = String(text || ''); if (/thunder/i.test(t)) return 'thunder'; if (/snow/i.test(t)) return 'snow'; if (/drizzle/i.test(t)) return 'drizzle'; if (/rain|shower/i.test(t)) return 'rain'; if (/fog/i.test(t)) return 'fog'; if (/overcast/i.test(t)) return 'cloud'; if (/partly|mainly/i.test(t)) return 'partly'; if (/clear|sunny/i.test(t)) return 'clear'; return 'none'; };
  const iconFor = (text, size = 30, night = false) => { const kind = kindOf(text); const shape = night && kind === 'clear' ? MOON : night && kind === 'partly' ? PARTLY_NIGHT : SHAPES[kind]; return `<svg class="wx-icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${shape}</svg>`; };
  const dayName = (iso, i) => (i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short' }));

  function weatherBody() {
    const w = p.weather;
    if (p.loading && !w) return '<div class="empty-inline">Checking the weather…</div>';
    if (!w) {
      return `<div class="place-empty"><p>${esc(p.error || 'Share your location to see the weather where you are.')}</p><div class="button-row"><button class="button primary small" data-place="share">Use my location</button><button class="button small" data-place="refresh">Try again</button></div><form class="place-city" data-place-city><input type="text" name="city" placeholder="Or type your city, e.g. Gaya, Bihar" maxlength="100" autocomplete="off" /><button class="button small" type="submit">Set city</button></form></div>`;
    }
    const c = w.current;
    return `<div class="place-now"><div class="place-icon" aria-hidden="true">${iconFor(c.condition, 44, c.is_day === false)}</div><div><div class="place-temp">${esc(String(c.temperature_c))}°C</div><div class="place-cond">${esc(c.condition)}</div></div></div>
    <div class="place-facts"><span>Feels ${esc(String(c.feels_like_c))}°C</span><span>Humidity ${esc(String(c.humidity_percent))}%</span><span>Wind ${esc(String(c.wind_kmh))} km/h</span></div>
    <div class="place-days">${(w.forecast || []).map((d, i) => `<div class="place-day"><strong>${esc(dayName(d.date, i))}</strong><span aria-hidden="true">${iconFor(d.condition, 22)}</span><small>${esc(String(d.min_c ?? '?'))}–${esc(String(d.max_c ?? '?'))}°C</small>${d.rain_chance_percent !== null && d.rain_chance_percent !== undefined ? `<small>Rain ${esc(String(d.rain_chance_percent))}%</small>` : ''}</div>`).join('')}</div>`;
  }
  function weatherCardHtml() {
    const where = p.weather?.location || saved()?.label || '';
    const note = sharing() ? 'YOUR LOCATION' : 'APPROXIMATE';
    const via = String(p.weather?.source || 'weather').toUpperCase();
    return `<article class="panel place-card" id="placeWeatherSlot"><div class="panel-head"><div><h2 class="panel-title">Weather${where ? ` · ${esc(where)}` : ''}</h2><span class="panel-meta">${note} / ${esc(via)}</span></div><div class="button-row"><button class="icon-button tiny" data-place="refresh" aria-label="Refresh weather" title="Refresh">${svgIcon('refresh', 16)}</button></div></div><div class="panel-body" data-place-body>${weatherBody()}${sharing() || !p.weather ? '' : '<div class="place-hint">This place is a guess from the internet connection, so it can be wrong. <button class="link-button" data-place="share">Use my exact location</button> <span>or type your city in Settings, Location.</span></div>'}</div></article>`;
  }
  function settingsCardHtml() {
    const loc = saved();
    const on = sharing();
    return `<section class="settings-card" id="placeSettingsSlot"><span class="eyebrow">LOCATION</span><h3>Your location</h3><p>Lets APEX show the weather where you are and answer "near me" questions. Your browser asks for permission first. Only the last shared place is saved, in this workspace, and you can remove it at any time.</p>
    <div class="side-stat-row"><span>Status</span><strong>${on ? 'SHARED' : 'NOT SHARED'}</strong></div>${on ? `<div class="side-stat-row"><span>Place</span><strong>${esc(loc.label || '—')}</strong></div><div class="side-stat-row"><span>Updated</span><strong>${esc(loc.savedAt ? new Date(loc.savedAt).toLocaleString() : '—')}</strong></div>` : ''}
    <form class="place-city" data-place-city><input type="text" name="city" placeholder="Or type your city, e.g. Gaya, Bihar" maxlength="100" autocomplete="off" /><button class="button small" type="submit">Set city</button></form>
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
    const once = (options) => new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition(resolve, reject, options));
    if (!('geolocation' in navigator)) return Promise.reject(new Error('This browser cannot share a location. Type your city below instead.'));
    if (!window.isSecureContext) return Promise.reject(new Error('Location only works on a secure (https) page.'));
    const explain = (error) => new Error(error.code === 1
      ? 'Location permission is blocked. Click the lock icon in the address bar, clear the blocked location permission, then press the button again. Or type your city below.'
      : error.code === 3 ? 'Finding your location took too long. Try again, or type your city below.'
      : 'Your browser could not find your position (Firefox sometimes cannot reach its location service). Type your city below instead.');
    // Firefox often answers "position unavailable" or "timeout" the first time; one more try with a longer wait and GPS-quality mode helps.
    return once({ enableHighAccuracy: false, timeout: 12000, maximumAge: 10 * 60 * 1000 }).catch((first) => {
      if (first.code === 1) throw explain(first);
      return once({ enableHighAccuracy: true, timeout: 20000, maximumAge: 0 }).catch((second) => { throw explain(second); });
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
    } catch (error) { if (!quiet) { p.error = error.message; p.weather = null; notifyToast(error.message, 'error', 8000); } }
    finally { p.busy = false; paint(); }
  }
  async function stop() {
    try { await api.request('/api/location', { method: 'DELETE' }); } catch (error) { notifyToast(error.message, 'error'); return; }
    if (ui.state?.settings) delete ui.state.settings.location;
    setPref('off'); p.loaded = false; p.weather = null; notifyToast('Location removed.');
    await loadWeather({ force: true });
  }
  document.addEventListener('submit', async (event) => {
    const form = event.target.closest?.('[data-place-city]');
    if (!form) return;
    event.preventDefault();
    const city = String(new FormData(form).get('city') || '').trim();
    if (!city) return;
    try {
      const out = await api.request('/api/location', { method: 'POST', body: JSON.stringify({ city }) });
      ui.state.settings = { ...(ui.state.settings || {}), location: out.location };
      setPref('on'); notifyToast(`Place set: ${out.location.label}`);
      p.loaded = false; await loadWeather({ force: true });
    } catch (error) { notifyToast(error.message, 'error', 6500); }
  });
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
    if (pref() !== 'on' || !sharing() || saved().typed) return;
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
