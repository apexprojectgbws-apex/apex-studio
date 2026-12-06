import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, '..');

function loadEnvFile() {
  const file = path.join(ROOT, '.env');
  if (!fs.existsSync(file)) return;
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const index = line.indexOf('=');
    if (index < 1) continue;
    const key = line.slice(0, index).trim();
    let value = line.slice(index + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    if (!process.env[key]) process.env[key] = value;
  }
}

loadEnvFile();
const allowedEfforts = new Set(['low', 'medium', 'high']);
// Hosting platforms (Render, Railway, Fly, Koyeb...) set PORT and need the server
// to listen on all network interfaces. Locally the defaults stay private to this computer.
const onPlatform = Boolean(process.env.PORT);
const dataDir = process.env.APEX_DATA_DIR ? path.resolve(process.env.APEX_DATA_DIR) : path.join(ROOT, 'data');
export const config = {
  host: process.env.APEX_HOST || (onPlatform ? '0.0.0.0' : '127.0.0.1'),
  port: Number.parseInt(process.env.PORT || process.env.APEX_PORT || '4173', 10),
  dataDir,
  accessPassword: process.env.APEX_ACCESS_PASSWORD || '',
  accessUser: process.env.APEX_ACCESS_USER || 'apex',
  // Secret for the MCP endpoint (/mcp). Empty = only programs on this same computer may use it.
  mcpToken: (process.env.APEX_MCP_TOKEN || '').trim(),
  // XiaoZhi (xiaozhi.me): the agent's "MCP endpoint" (wss://api.xiaozhi.me/mcp/?token=...). It can also be pasted on the XiaoZhi page.
  xiaozhiEndpoint: ((process.env.APEX_VOICE_ENDPOINT || process.env.APEX_XIAOZHI_MCP_ENDPOINT) || '').trim(),
  // Secret for POST /api/ingest/events (another program sending XiaoZhi conversations). Empty = that door is closed.
  xiaozhiIngestToken: (process.env.APEX_XIAOZHI_INGEST_TOKEN || '').trim(),
  allowPublicWithoutPassword: (process.env.APEX_ALLOW_PUBLIC_NO_AUTH || '').toLowerCase() === 'true',
  // One Groq key, or several separated by commas / semicolons / spaces. When one key is rate-limited the next is used.
  apiKeys: [...new Set(`${process.env.GROQ_API_KEY || ''},${process.env.GROQ_API_KEYS || ''}`.split(/[\s,;]+/).map((k) => k.trim()).filter(Boolean))],
  apiKey: (process.env.GROQ_API_KEY || process.env.GROQ_API_KEYS || '').split(/[\s,;]+/).map((k) => k.trim()).filter(Boolean)[0] || '',
  model: process.env.GROQ_MODEL || 'openai/gpt-oss-120b',
  apiBaseUrl: (process.env.GROQ_BASE_URL || 'https://api.groq.com/openai/v1').replace(/\/$/, ''),
  reasoningEffort: allowedEfforts.has(process.env.GROQ_REASONING_EFFORT || 'low')
    ? (process.env.GROQ_REASONING_EFFORT || 'low') : 'low',
  demoMode: (process.env.APEX_DEMO_MODE || 'true').toLowerCase() !== 'false',
  // One key, or several separated by commas / semicolons / spaces. When one key's daily quota is used up, the next is tried.
  youtubeApiKeys: [...new Set((process.env.YOUTUBE_API_KEY || '').split(/[\s,;]+/).map((k) => k.trim()).filter(Boolean))],
  youtubeApiKey: (process.env.YOUTUBE_API_KEY || '').split(/[\s,;]+/).map((k) => k.trim()).filter(Boolean)[0] || '',
  youtubeRegion: (process.env.YOUTUBE_REGION || 'IN').trim().toUpperCase().slice(0, 2),
  frontendUrl: (process.env.APEX_FRONTEND_URL || '').replace(/\/$/, ''),
  // Live information (news, weather, web search). Everything works without any key; Tavily is optional and makes general search more reliable.
  tavilyApiKey: (process.env.TAVILY_API_KEY || '').trim(),
  defaultLocation: (process.env.APEX_DEFAULT_LOCATION || '').trim().slice(0, 100),
  newsRegion: /^[A-Za-z]{2}$/.test((process.env.NEWS_REGION || '').trim()) ? process.env.NEWS_REGION.trim().toUpperCase() : 'IN',
  // Spoken replies: the phone or browser voice by default; a cloud voice only if its key is set (docs/CLOUD_VOICE.md). APEX_TTS=false turns the server voice off.
  ttsEnabled: (process.env.APEX_TTS || 'true').toLowerCase() !== 'false',
  // Gmail (sending email from the assistant). Client ID and secret come from Google Cloud (see docs/GMAIL.md).
  gmail: {
    clientId: (process.env.GMAIL_CLIENT_ID || '').trim(),
    clientSecret: (process.env.GMAIL_CLIENT_SECRET || '').trim(),
    // On a host whose disk is erased at every restart (Render free), the sign-in is kept in this variable instead of data/state.json.
    refreshToken: (process.env.GMAIL_REFRESH_TOKEN || '').trim(),
    // The Gmail address that is connected (only shown in the app; Gmail itself decides the real sender).
    address: (process.env.GMAIL_ADDRESS || '').trim().slice(0, 200),
    // Public address of this server, used for the Google sign-in return address. Render sets RENDER_EXTERNAL_URL by itself.
    publicUrl: (process.env.APEX_PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '').trim().replace(/\/+$/, ''),
    // Optional line added under every email the assistant sends, for example "Sent by APEX".
    signature: (process.env.GMAIL_SIGNATURE || '').replace(/\\n/g, '\n').trim().slice(0, 300),
    // Optional contacts that always exist, even after a restart: Amit=amit@example.com;Krish=krish@example.com
    contacts: (process.env.APEX_CONTACTS || '').trim(),
    maxPerHour: Math.min(100, Math.max(1, Number.parseInt(process.env.GMAIL_MAX_PER_HOUR || '20', 10) || 20)),
  },
  hosted: onPlatform,
  requestTimeoutMs: 45000,
  maxRequestBytes: 1024 * 1024,
};
