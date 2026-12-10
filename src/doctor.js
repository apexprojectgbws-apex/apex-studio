// "System check": reads the settings and says, in plain words, what is working, what is risky and how to fix it.
// It only reads; it never changes anything and never reveals a secret.
import { config } from './config.js';
import { readState } from './store.js';
import { ttsStatus } from './tts.js';
import { gmailStatus } from './gmail.js';
import { telegramStatus } from './telegram.js';
import { whatsappStatus } from './whatsapp.js';
import { deviceStatus } from './device.js';

const check = (id, status, label, detail, fix = '') => ({ id, status, label, detail, fix });

export function runDoctor(request) {
  const checks = [];
  const state = readState();

  // Brain
  if (!config.apiKey) checks.push(check('ai', 'bad', 'AI key', 'No Groq key. APEX only knows a few built-in demo commands.', 'Add GROQ_API_KEY in your host’s Environment settings (free at console.groq.com).'));
  else if (config.apiKeys.length < 2) checks.push(check('ai', 'ok', 'AI key', 'Groq is configured with one key.', 'Optional: add a second key in GROQ_API_KEYS (comma separated) so APEX keeps answering when one key’s free allowance runs out.'));
  else checks.push(check('ai', 'ok', 'AI key', `Groq is configured with ${config.apiKeys.length} keys (automatic backup when one runs out).`));

  // Safety
  if (config.accessPassword) checks.push(check('password', 'ok', 'Password protection', 'Signing in needs a password, and repeated wrong passwords are locked out for 10 minutes.'));
  else if (config.hosted) checks.push(check('password', 'bad', 'Password protection', 'This server is on the internet with no password: anyone with the link can use your assistant, your Groq allowance and your Gmail.', 'Add APEX_ACCESS_PASSWORD in your host’s Environment settings.'));
  else checks.push(check('password', 'info', 'Password protection', 'Off. That is fine while APEX only runs on this computer.', 'Set APEX_ACCESS_PASSWORD before putting it online.'));

  // Memory of the app
  if (config.hosted) checks.push(check('storage', 'warn', 'Saved data', 'Free hosting erases this server’s disk when it restarts, so tasks, notes and settings saved here can disappear.', 'Use Settings → Back up and restore regularly. Keep sign-ins in Environment settings (for example GMAIL_REFRESH_TOKEN).'));
  else checks.push(check('storage', 'ok', 'Saved data', 'Saved on this computer in the data folder.'));

  if (config.hosted && !config.gmail.publicUrl) checks.push(check('url', 'warn', 'Public address', 'The server does not know its own web address, which Gmail and Telegram connections need.', 'Set APEX_PUBLIC_URL to your https address (Render sets RENDER_EXTERNAL_URL by itself).'));

  // Voice
  const tts = ttsStatus(state.settings?.voiceGender);
  checks.push(config.ttsEnabled === false
    ? check('voice', 'info', 'Spoken replies', 'Server voice is off (APEX_TTS=false); the phone or browser voice is used.')
    : tts.ready ? check('voice', 'ok', 'Spoken replies', `Cloud voice (${tts.engine}) with the browser voice as backup.`)
      : check('voice', 'info', 'Spoken replies', 'Using the phone or browser voice. That works everywhere.', 'Optional: a cloud voice sounds better (see docs/CLOUD_VOICE.md).'));

  // Optional integrations
  const gm = gmailStatus(request);
  checks.push(!gm.configured ? check('gmail', 'info', 'Gmail', 'Not set up (optional).', 'See docs/GMAIL.md.')
    : !gm.connected ? check('gmail', 'warn', 'Gmail', 'Set up but not connected.', 'Connections → Connect Gmail.')
      : config.hosted && gm.source === 'saved' ? check('gmail', 'warn', 'Gmail', 'Connected, but the sign-in is stored on a disk that gets erased.', 'Add GMAIL_REFRESH_TOKEN in Environment settings.')
        : check('gmail', 'ok', 'Gmail', `Connected${gm.email ? ` as ${gm.email}` : ''}. Emails are sent only after you say yes.`));

  const tg = telegramStatus();
  checks.push(!tg.configured ? check('telegram', 'info', 'Telegram', 'Not set up (optional, free).', 'See docs/TELEGRAM.md.')
    : !tg.allowedCount ? check('telegram', 'warn', 'Telegram', 'Bot token found, but nobody is allowed to talk to it.', 'Message your bot to get your ID, then set TELEGRAM_ALLOWED.')
      : !tg.webhookUrl ? check('telegram', 'warn', 'Telegram', 'Bot token found but not connected yet.', 'Connections → Telegram → Connect.')
        : check('telegram', 'ok', 'Telegram', `Connected${tg.botUsername ? ` as @${tg.botUsername}` : ''}; ${tg.allowedCount} person${tg.allowedCount > 1 ? 's' : ''} allowed.`));

  const wa = whatsappStatus();
  checks.push(!wa.configured ? check('whatsapp', 'info', 'WhatsApp', 'Not set up (optional).', 'See docs/WHATSAPP.md.')
    : !wa.webhookReady || !wa.allowedCount ? check('whatsapp', 'warn', 'WhatsApp', 'Token found, but the verify word or the allowed numbers are missing.', 'Set WHATSAPP_VERIFY_TOKEN and WHATSAPP_ALLOWED.')
      : wa.lastError ? check('whatsapp', 'warn', 'WhatsApp', wa.lastError) : check('whatsapp', 'ok', 'WhatsApp', 'Set up.'));

  const dv = deviceStatus(request);
  checks.push(dv.onlineCount ? check('device', 'ok', 'Voice device (ESP32)', `${dv.onlineCount} device${dv.onlineCount > 1 ? 's' : ''} connected.`)
    : dv.devices.length ? check('device', 'warn', 'Voice device (ESP32)', 'The device was connected before but is offline now.', 'Check its power and Wi-Fi. Open the Voice device page for details.')
      : check('device', 'info', 'Voice device (ESP32)', 'No device has connected yet.', 'Open the Voice device page: it shows the address and the key to type into the device.'));
  checks.push(!dv.speech.usable ? check('devvoice', 'bad', 'Device voice', 'The device has no voice to speak with.', dv.ffmpeg.available ? 'Set a cloud voice key (docs/CLOUD_VOICE.md) or install espeak-ng.' : 'Install ffmpeg (Windows: winget install Gyan.FFmpeg), then restart APEX Studio.')
    : check('devvoice', 'ok', 'Device voice', `Speaks with: ${dv.speech.voices.filter((v) => v.ready).map((v) => v.label).join(', then ')}.`));

  checks.push(config.youtubeApiKeys.length ? check('music', 'ok', 'Music search', 'YouTube key found.') : check('music', 'info', 'Music search', 'No YouTube key; yt-dlp will search by itself.', 'Optional: YOUTUBE_API_KEY (see docs/YOUTUBE_KEYS.md).'));
  checks.push(dv.music.ready ? check('musicplay', 'ok', 'Music on the device', `ffmpeg and ${dv.music.ytdlp ? `yt-dlp ${dv.music.ytdlpVersion}` : 'a Piped server'} are ready.`)
    : check('musicplay', 'warn', 'Music on the device', `Cannot play music yet: ${!dv.music.ffmpeg ? 'ffmpeg' : 'yt-dlp'} is missing.`, 'Windows: winget install Gyan.FFmpeg and winget install yt-dlp.yt-dlp, then restart APEX Studio.'));
  checks.push(config.tavilyApiKey ? check('search', 'ok', 'Web search', 'Free sources plus Tavily.') : check('search', 'ok', 'Web search', 'Free sources (no key needed).', 'Optional: TAVILY_API_KEY makes general search more reliable.'));

  const summary = { ok: 0, warn: 0, bad: 0, info: 0 };
  for (const item of checks) summary[item.status] += 1;
  const order = { bad: 0, warn: 1, ok: 2, info: 3 };
  checks.sort((a, b) => order[a.status] - order[b.status]);
  return { checks, summary };
}
