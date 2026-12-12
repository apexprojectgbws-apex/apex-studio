// Where the APEX backend lives.
//  - Opened from this computer (localhost): same server, no address needed.
//  - Served by the backend itself (for example your Render address): same server, no address needed.
//  - Served by Firebase Hosting (*.web.app / *.firebaseapp.com): the backend is the Render address below.
//  - You can always override it: open  <your page>/?api=https://your-backend.onrender.com  once (it is remembered),
//    or use "Change backend address" on the start-up error screen. "?api=reset" forgets the override.
(function () {
  var DEFAULT_BACKEND = 'https://apex-studio-zbgb.onrender.com';
  var host = window.location.hostname;
  var isFirebase = /\.(web\.app|firebaseapp\.com)$/i.test(host);
  var saved = '';
  try {
    var asked = new URLSearchParams(window.location.search).get('api');
    if (asked === 'reset') localStorage.removeItem('apex-api-base');
    else if (asked && /^https?:\/\//i.test(asked)) localStorage.setItem('apex-api-base', asked.replace(/\/+$/, ''));
    saved = localStorage.getItem('apex-api-base') || '';
  } catch (e) { /* storage blocked: use the defaults */ }
  window.APEX_DEFAULT_BACKEND = DEFAULT_BACKEND;
  window.APEX_API_BASE = saved || (isFirebase ? DEFAULT_BACKEND : '');
})();
