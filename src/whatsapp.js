// WhatsApp for APEX Studio (Meta WhatsApp Cloud API, free test number).
//
// How it works
//   - You message the Meta test number from WhatsApp. Meta calls  POST /api/whatsapp/webhook  on this server.
//   - APEX answers with the same assistant brain as the web chat (chat()), then sends the reply through the Graph API.
//   - Only the numbers in WHATSAPP_ALLOWED are answered. Everyone else is ignored, so strangers cannot use your assistant
//     (or your Groq quota). With WHATSAPP_ALLOWED empty, nobody is answered.
//   - Emails still use the safe "draft, then yes" flow: APEX shows the draft and sends only after you reply "yes".
//   - If WHATSAPP_APP_SECRET is set, every webhook call must carry a valid X-Hub-Signature-256 from Meta.
import crypto from 'node:crypto';
import { logActivity } from './store.js';
import { answerChannelMessage, rateLimited, splitText } from './channel-chat.js';

// The environment is read when needed (not once at start-up) so the test script can change it.
const env = (name) => String(process.env[name] || '').trim();
const GRAPH = () => (env('APEX_WHATSAPP_API_BASE') || 'https://graph.facebook.com/v25.0').replace(/\/+$/, '');
const digits = (value) => String(value ?? '').replace(/\D+/g, '');
const allowedNumbers = () => [...new Set(env('WHATSAPP_ALLOWED').split(/[,;\n]+/).map(digits).filter((n) => n.length >= 8))];

export const MAX_WA_TEXT = 3800;          // WhatsApp allows 4096 characters; stay below it.
const MAX_BODY_BYTES = 256 * 1024;

const runtime = { lastInboundAt: null, lastReplyAt: null, lastError: '', received: 0, replied: 0, ignored: 0 };
const seen = new Set();                    // message ids already handled (Meta may deliver a message twice)
const queues = new Map();                  // number -> promise, so one person's messages are answered in order

const httpError = (status, message) => Object.assign(new Error(message), { status });

export function isConfigured() { return Boolean(env('WHATSAPP_TOKEN') && env('WHATSAPP_PHONE_NUMBER_ID')); }

export function whatsappStatus() {
  const allowed = allowedNumbers();
  return {
    configured: isConfigured(),
    phoneNumberId: env('WHATSAPP_PHONE_NUMBER_ID') || null,
    businessAccountId: env('WHATSAPP_WABA_ID') || null,
    webhookReady: Boolean(env('WHATSAPP_VERIFY_TOKEN')),
    signatureCheck: Boolean(env('WHATSAPP_APP_SECRET')),
    allowedCount: allowed.length,
    allowedHint: allowed.map((n) => `${n.slice(0, 2)}••••••${n.slice(-3)}`),
    webhookPath: '/api/whatsapp/webhook',
    lastInboundAt: runtime.lastInboundAt,
    lastReplyAt: runtime.lastReplyAt,
    lastError: runtime.lastError,
    received: runtime.received,
    replied: runtime.replied,
    ignored: runtime.ignored,
  };
}

// ---- Talking to Meta ---------------------------------------------------------------------------------------------
// Turns Meta's error into a sentence a student can act on.
export function explainGraphError(status, payload) {
  const err = payload?.error || {};
  const code = Number(err.code);
  const detail = String(err.message || '').slice(0, 300);
  if (code === 190 || status === 401) return 'WhatsApp token is invalid or expired. Temporary tokens last 24 hours: create a permanent System user token and put it in WHATSAPP_TOKEN.';
  if (code === 131031) return 'Meta has locked this WhatsApp Business account (error 131031). Open Meta Business Support Home, complete the Business info (website, category) and press Request review. Telegram works meanwhile.';
  if (code === 131030) return 'That number is not on the allowed list in Meta (API Setup → To → Manage phone number list). Add and verify it there.';
  if (code === 131047 || code === 131026) return 'WhatsApp only allows free text within 24 hours of the person’s last message. Send any message to the test number from your phone first, then try again.';
  if (code === 131009 || code === 100) return `Meta rejected the request: ${detail || 'invalid parameter'}. Check WHATSAPP_PHONE_NUMBER_ID.`;
  if (code === 4 || code === 80007 || code === 130429) return 'Meta says too many messages were sent. Wait a minute and try again.';
  return detail ? `Meta error: ${detail}` : `Meta returned status ${status}.`;
}

async function graph(path, { method = 'GET', body } = {}) {
  const token = env('WHATSAPP_TOKEN');
  if (!token) throw httpError(409, 'WhatsApp is not set up yet. Add WHATSAPP_TOKEN and WHATSAPP_PHONE_NUMBER_ID in the server settings.');
  const response = await fetch(`${GRAPH()}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(20000),
  });
  let payload = null;
  try { payload = await response.json(); } catch { /* not JSON */ }
  if (!response.ok) {
    const message = explainGraphError(response.status, payload);
    runtime.lastError = message;
    throw httpError(502, message); // never 401: the app would think the APEX sign-in expired
  }
  return payload || {};
}

// WhatsApp has its own mini-formatting: *bold*, _italic_. Convert what the assistant writes (Markdown) to it.
export function toWhatsAppText(markdown) {
  return String(markdown ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/```[a-z]*\n?([\s\S]*?)```/gi, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/^#{1,6}\s+(.+)$/gm, '*$1*')
    .replace(/\*\*(.+?)\*\*/gs, '*$1*')
    .replace(/__(.+?)__/gs, '_$1_')
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, '$1 ($2)')
    .replace(/^\s*[-*]\s+/gm, '• ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function splitMessage(text, max = MAX_WA_TEXT) { return splitText(text, max); }

export async function sendWhatsAppText(to, text) {
  const phoneId = env('WHATSAPP_PHONE_NUMBER_ID');
  if (!phoneId) throw httpError(409, 'WHATSAPP_PHONE_NUMBER_ID is missing.');
  const target = digits(to);
  if (target.length < 8) throw httpError(400, 'That WhatsApp number is not valid.');
  const parts = splitMessage(toWhatsAppText(text));
  let last = null;
  for (const part of parts) {
    if (!part) continue;
    last = await graph(`/${encodeURIComponent(phoneId)}/messages`, {
      method: 'POST',
      body: { messaging_product: 'whatsapp', recipient_type: 'individual', to: target, type: 'text', text: { preview_url: false, body: part } },
    });
  }
  runtime.lastReplyAt = new Date().toISOString();
  runtime.replied += 1;
  runtime.lastError = '';
  return last;
}

async function markRead(messageId) {
  try {
    await graph(`/${encodeURIComponent(env('WHATSAPP_PHONE_NUMBER_ID'))}/messages`, { method: 'POST', body: { messaging_product: 'whatsapp', status: 'read', message_id: messageId } });
  } catch { /* the blue ticks are optional */ }
}

export async function checkWhatsApp() {
  const phoneId = env('WHATSAPP_PHONE_NUMBER_ID');
  if (!phoneId) throw httpError(409, 'WHATSAPP_PHONE_NUMBER_ID is missing.');
  const info = await graph(`/${encodeURIComponent(phoneId)}?fields=display_phone_number,verified_name,quality_rating`);
  runtime.lastError = '';
  return { number: info.display_phone_number || null, name: info.verified_name || null, quality: info.quality_rating || null };
}

// ---- Handling a message --------------------------------------------------------------------------------------------
export const answerWhatsAppMessage = (number, text) => answerChannelMessage(`wa:${number}`, text, 'WhatsApp');

async function handleIncoming(message) {
  const from = digits(message.from);
  const id = String(message.id || '');
  if (id) {
    if (seen.has(id)) return;
    seen.add(id);
    if (seen.size > 500) seen.delete(seen.values().next().value);
  }
  runtime.received += 1;
  runtime.lastInboundAt = new Date().toISOString();
  if (!allowedNumbers().includes(from)) {
    runtime.ignored += 1;
    logActivity('whatsapp', 'A WhatsApp message from a number that is not on the allowed list was ignored.');
    return;
  }
  if (id) void markRead(id);
  try {
    if (rateLimited(`wa:${from}`)) { await sendWhatsAppText(from, 'You are sending messages very fast. Please wait a few minutes and try again.'); return; }
    if (message.type !== 'text' || !message.text?.body) {
      await sendWhatsAppText(from, 'I can read text messages only for now. Please type your request.');
      return;
    }
    const text = String(message.text.body).trim().slice(0, 2000);
    if (!text) return;
    const reply = await answerWhatsAppMessage(from, text);
    await sendWhatsAppText(from, reply);
    logActivity('whatsapp', 'APEX answered a WhatsApp message.');
  } catch (error) {
    runtime.lastError = error.message;
    console.error('[APEX] WhatsApp reply failed:', error.message);
  }
}

// Meta sends { entry: [{ changes: [{ value: { messages: [...], statuses: [...] } }] }] }
export async function processWebhookPayload(payload) {
  const jobs = [];
  for (const entry of Array.isArray(payload?.entry) ? payload.entry : []) {
    for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
      const value = change?.value || {};
      for (const status of Array.isArray(value.statuses) ? value.statuses : []) {
        if (status?.status === 'failed') {
          const reason = status.errors?.[0];
          runtime.lastError = reason ? explainGraphError(400, { error: { code: reason.code, message: reason.title || reason.message } }) : 'A WhatsApp message failed to deliver.';
        }
      }
      for (const message of Array.isArray(value.messages) ? value.messages : []) {
        const from = digits(message?.from);
        if (!from) continue;
        const previous = queues.get(from) || Promise.resolve();
        const job = previous.then(() => handleIncoming(message)).catch(() => {});
        queues.set(from, job);
        job.finally(() => { if (queues.get(from) === job) queues.delete(from); });
        jobs.push(job);
      }
    }
  }
  await Promise.all(jobs);
}

// ---- HTTP ------------------------------------------------------------------------------------------------------------
function safeEqual(a, b) {
  const x = crypto.createHash('sha256').update(String(a)).digest();
  const y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
}

export function validSignature(rawBody, header) {
  const secret = env('WHATSAPP_APP_SECRET');
  if (!secret) return true;
  const given = String(header || '');
  if (!given.startsWith('sha256=')) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const got = given.slice(7);
  if (!/^[0-9a-f]{64}$/i.test(got)) return false;
  return crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(got.toLowerCase(), 'hex'));
}

async function readRaw(request, limit = MAX_BODY_BYTES) {
  const chunks = [];
  let total = 0;
  for await (const chunk of request) {
    total += chunk.length;
    if (total > limit) throw httpError(413, 'Request body is too large.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function plain(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  response.end(body);
}

// Public door for Meta (no APEX sign-in): protected by the verify word (GET) and the signature (POST).
export async function handleWhatsappWebhook(request, response, url) {
  const method = request.method || 'GET';
  if (method === 'GET') {
    const verifyToken = env('WHATSAPP_VERIFY_TOKEN');
    const mode = url.searchParams.get('hub.mode');
    const given = url.searchParams.get('hub.verify_token') || '';
    const challenge = url.searchParams.get('hub.challenge') || '';
    if (verifyToken && mode === 'subscribe' && safeEqual(given, verifyToken) && /^[\w.-]{1,200}$/.test(challenge)) return plain(response, 200, challenge);
    return plain(response, 403, 'Verification failed.');
  }
  if (method !== 'POST') return plain(response, 405, 'Method not allowed.');
  let raw;
  try { raw = await readRaw(request); } catch (error) { return plain(response, error.status || 400, error.message); }
  if (!validSignature(raw, request.headers['x-hub-signature-256'])) return plain(response, 403, 'Bad signature.');
  let payload;
  try { payload = JSON.parse(raw.toString('utf8')); } catch { return plain(response, 400, 'Body must be JSON.'); }
  plain(response, 200, 'OK');                      // answer Meta at once; replying can take a few seconds
  void processWebhookPayload(payload).catch((error) => { runtime.lastError = error.message; });
}

// Signed-in routes used by the Connections card.
export async function handleWhatsappApi(request, response, url, h) {
  const { pathname } = url;
  const method = request.method || 'GET';
  if (!pathname.startsWith('/api/whatsapp/')) return false;
  const send = (status, data) => { h.sendJson(response, status, data); return true; };
  try {
    if (method === 'GET' && pathname === '/api/whatsapp/status') return send(200, whatsappStatus());
    if (method === 'POST' && pathname === '/api/whatsapp/check') return send(200, { ok: true, ...(await checkWhatsApp()), status: whatsappStatus() });
    if (method === 'POST' && pathname === '/api/whatsapp/test') {
      const body = (await h.readJson(request, 8 * 1024)) || {};
      const to = allowedNumbers()[0];
      if (!to) return send(409, { error: 'Add your number to WHATSAPP_ALLOWED first.' });
      await sendWhatsAppText(to, String(body.text || '').trim().slice(0, 500) || 'Hello from APEX! WhatsApp is working.');
      return send(200, { ok: true, to: `${to.slice(0, 2)}••••••${to.slice(-3)}`, status: whatsappStatus() });
    }
  } catch (error) {
    return send(error.status || 500, { error: error.message || 'WhatsApp request failed.' });
  }
  return send(404, { error: 'API route not found.' });
}
