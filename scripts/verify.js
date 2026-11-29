const base = process.env.APEX_VERIFY_URL || 'http://127.0.0.1:4173';

// If the server is password protected, run: set APEX_VERIFY_PASSWORD=yourpassword
// The app uses a short-lived browser session token, not HTTP Basic authentication.
let authHeaders = {};
const verifyOrigin = process.env.APEX_VERIFY_ORIGIN || '';
async function get(path) {
  const response = await fetch(`${base}${path}`, { headers: { ...(verifyOrigin ? { Origin: verifyOrigin } : {}), ...authHeaders } });
  if (!response.ok) throw new Error(`${path} returned HTTP ${response.status}`);
  return response;
}
async function signInForVerification() {
  const password = process.env.APEX_VERIFY_PASSWORD;
  if (!password) return;
  const response = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(verifyOrigin ? { Origin: verifyOrigin } : {}) },
    body: JSON.stringify({
      password,
      deviceId: `apex_verify_${process.pid}_device`,
      deviceName: 'APEX deployment verification',
      deviceType: 'desktop',
      browser: 'Node verification script',
      platform: process.platform,
    }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.token) throw new Error(`Verification sign-in failed: ${payload.error || response.status}`);
  authHeaders = { Authorization: `Bearer ${payload.token}` };
}

async function main() {
  console.log(`Checking APEX Studio at ${base}`);
  await signInForVerification();
  if (verifyOrigin) {
    const preflight = await fetch(`${base}/api/health`, {
      method: 'OPTIONS',
      headers: { Origin: verifyOrigin, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'authorization' },
    });
    if (preflight.status !== 204 || preflight.headers.get('access-control-allow-origin') !== verifyOrigin) {
      throw new Error('The deployed backend did not allow the configured frontend origin. Check APEX_ALLOWED_ORIGINS.');
    }
    console.log('✓ Deployed frontend CORS preflight');
  }
  const healthResponse = await get('/api/health');
  const health = await healthResponse.json();
  if (health.status !== 'online') throw new Error('Backend health did not report online.');
  console.log('✓ Backend health route');

  const state = await (await get('/api/state')).json();
  for (const key of ['tasks', 'reminders', 'notes', 'memories', 'activity', 'settings']) {
    if (!(key in state)) throw new Error(`Workspace is missing the ${key} collection.`);
  }
  console.log('✓ Workspace data shape');

  const search = await (await get('/api/search?q=apex')).json();
  if (!Array.isArray(search.results)) throw new Error('Search route is incomplete.');
  const music = await (await get('/api/music/status')).json();
  if (typeof music.configured !== 'boolean') throw new Error('Music status route is incomplete.');
  console.log('✓ Search and music status');

  const html = await (await get('/')).text();
  if (!html.includes('APEX Studio') || !html.includes('/js/app.js')) throw new Error('App shell could not be found.');
  if (!html.includes('app.css?v=') || !html.includes('max-width:28px')) throw new Error('Cache-safe, size-bounded logo markup is missing.');
  console.log('✓ Main HTML page');

  if (process.env.APEX_VERIFY_SITE_URL) {
    const siteBase = process.env.APEX_VERIFY_SITE_URL.replace(/\/$/, '');
    const site = await fetch(siteBase);
    if (!site.ok) throw new Error(`Deployed frontend returned HTTP ${site.status}.`);
    const siteHtml = await site.text();
    if (!siteHtml.includes('APEX Studio') || !siteHtml.includes('/js/app.js')) throw new Error('Deployed frontend HTML is missing the APEX app shell.');
    const siteConfig = await fetch(`${siteBase}/config.js`);
    if (!siteConfig.ok) throw new Error('Deployed frontend config.js could not be loaded.');
    const configText = await siteConfig.text();
    if (!configText.includes(base)) throw new Error('Deployed frontend config.js does not point to the backend being verified.');
    console.log('✓ Deployed Firebase frontend and backend URL configuration');
  }

  const missingAsset = await fetch(`${base}/assets/this-file-should-not-exist.js`, { headers: authHeaders });
  if (missingAsset.status !== 404) throw new Error('Missing static assets must return HTTP 404.');
  console.log('✓ Missing static assets return 404 instead of the app shell');

  const css = await (await get('/css/app.css')).text();
  if (!css.includes('@font-face') || !css.includes('Bebas Neue') || !css.includes('Anurati') || !css.includes('font-size: 14px') || !/\.side-card-title\s*\{\s*font-size:\s*14px/.test(css) || !css.includes('max-width: 28px')) throw new Error('Logo bounds, readable side-panel typography, or local fonts are missing.');
  if (!css.includes('.side-card-head .panel-meta') || !css.includes('.nav-item::before') || !css.includes('prefers-reduced-motion')) throw new Error('Sidebar alignment or accessible motion styling is missing.');
  if (!css.includes('html[data-theme=\"dark\"]') || !/scrollbar-color:\s*rgba/.test(css) || !css.includes('.theme-options') || !/appearance:\s*none/.test(css)) throw new Error('Theme switching, refined dropdowns, or translucent scrollbars are missing.');
  console.log('✓ Styles, readable typography, theme palettes, dropdowns, and supplied fonts');

  for (const assetPath of ['/assets/apex-logo-black.png', '/assets/apex-logo-white.png']) {
    const logo = await (await get(assetPath)).arrayBuffer();
    if (logo.byteLength < 1000) throw new Error(`Logo asset did not load: ${assetPath}`);
  }
  console.log('✓ User-supplied APEX logo variants');

  const js = await (await get('/js/app.js')).text();
  if (!js.includes('function renderOverview') || !js.includes('function renderAssistant')) throw new Error('Main UI modules were not served.');
  if (!js.includes('function playUiSound') || !js.includes('SOUND_STORAGE_KEY')) throw new Error('The optional interface sound module is missing.');
  if (!js.includes('soundToggle')) throw new Error('The interface sound control is missing from the frontend.');
  if (!js.includes("function svgIcon") || !js.includes("case 'set-theme'") || !js.includes("case 'show-api-setup'") || !js.includes("Plan Spotify integration")) throw new Error('SVG icons or Connections/Settings interactions are missing.');
  if (!js.includes("sidebar.addEventListener('click', handleClick)")) throw new Error('Sidebar event delegation is missing; Connections and Settings may not respond to clicks.');
  if (!html.includes('data-page="connections"') || !html.includes('data-page="devices"') || !html.includes('data-page="settings"') || !js.includes('connections: renderConnections') || !js.includes('settings: renderSettings') || !js.includes('async function renderDevices')) throw new Error('Connections/Settings navigation or page renderer is missing.');
  if (js.includes("$('#primaryNav').addEventListener('click', handleClick)")) throw new Error('Only the workspace nav has a click listener; the system navigation would not respond.');
  if (!/app\.js\?v=[\w-]+/.test(html) || !/app\.css\?v=[\w-]+/.test(html)) throw new Error('Navigation fix cache-busting version is missing.');
  const extrasJs = await (await get('/js/extras.js')).text();
  if (!extrasJs.includes('initExtras') || !extrasJs.includes('restoreFromFile')) throw new Error('Extras module (search, hardware, demo, backup) is missing.');
  const apiJs = await (await get('/js/api.js')).text();
  if (!apiJs.includes('/api/auth/login') || !apiJs.includes('apex-device-id')) throw new Error('Device sign-in and browser identification are missing.');
  if (!js.includes('revoke-device') || !js.includes('logout-others')) throw new Error('Device session management actions are missing.');
  console.log('✓ Frontend JavaScript, SVG icon system, Devices, Connections and Settings interactions');

  const mark = await (await get('/assets/fonts/BebasNeue-Regular.ttf')).arrayBuffer();
  if (mark.byteLength < 1000) throw new Error('The Bebas Neue font file did not load.');
  const anurati = await (await get('/assets/fonts/Anurati.otf')).arrayBuffer();
  if (anurati.byteLength < 1000) throw new Error('The Anurati font file did not load.');
  console.log('✓ Bebas Neue and Anurati font delivery');

  if (health.demoMode) {
    const response = await fetch(`${base}/api/chat`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'Calculate (12 + 8) / 4' }] }),
    });
    const result = await response.json();
    if (!response.ok || !result.text?.includes('5')) throw new Error('Demo calculator test failed.');
    console.log('✓ Demo assistant + calculator');
  } else {
    console.log('• Live AI is configured; run Connections → Test connection to verify the key.');
  }
  console.log('\nAPEX Studio verification passed.');
}

main().catch((error) => {
  console.error(`\nVerification failed: ${error.message}`);
  console.error('Start the app in another terminal with: node server.js');
  process.exitCode = 1;
});
