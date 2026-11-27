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
function parseXiaoZhiDeviceTokens(value = '') {
  return String(value).split(';').map((entry) => {
    const separator = entry.indexOf(':');
    if (separator < 1) return null;
    const deviceId = entry.slice(0, separator).trim();
    const token = entry.slice(separator + 1).trim();
    if (!/^[a-zA-Z0-9_-]{1,120}$/.test(deviceId) || token.length < 24) return null;
    return { deviceId, token };
  }).filter(Boolean);
}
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
  xiaozhiIngestToken: process.env.APEX_VOICE_INGEST_TOKEN || process.env.APEX_XIAOZHI_INGEST_TOKEN || '',
  xiaozhiDeviceTokens: parseXiaoZhiDeviceTokens(process.env.APEX_VOICE_DEVICE_TOKENS || process.env.APEX_XIAOZHI_DEVICE_TOKENS || ''),
  allowPublicWithoutPassword: (process.env.APEX_ALLOW_PUBLIC_NO_AUTH || '').toLowerCase() === 'true',
  apiKey: process.env.GROQ_API_KEY || '',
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
  // Spoken replies (Piper, runs on this computer). Put the voice files in models/piper/.
  ttsEnabled: (process.env.APEX_TTS || 'true').toLowerCase() !== 'false',
  piperPython: (process.env.PIPER_PYTHON || '').trim() || (process.platform === 'win32' ? 'python' : 'python3'),
  piperModelsDir: path.resolve(ROOT, (process.env.PIPER_MODELS_DIR || '').trim() || path.join('models', 'piper')),
  piperVoice: (process.env.PIPER_VOICE || '').trim() || 'en_US-lessac-medium',
  piperHindiVoice: (process.env.PIPER_HINDI_VOICE || '').trim() || 'hi_IN-priyamvada-medium',
  // Default voice is female. The male voices are used after the user says "change your voice to male".
  piperMaleVoice: (process.env.PIPER_MALE_VOICE || '').trim() || 'en_US-ryan-medium',
  piperMaleHindiVoice: (process.env.PIPER_MALE_HINDI_VOICE || '').trim() || 'hi_IN-pratham-medium',
  piperLengthScale: Number.parseFloat(process.env.PIPER_LENGTH_SCALE || '') > 0 ? Number.parseFloat(process.env.PIPER_LENGTH_SCALE) : 1,
  hosted: onPlatform,
  requestTimeoutMs: 45000,
  maxRequestBytes: 1024 * 1024,
};
