// Gmail for APEX Studio: the assistant can send an email from your Gmail account to any address.
//
// How it works
//   1. You press "Connect Gmail" once (Connections page). Google asks for ONE permission: "Send email on your behalf".
//   2. APEX keeps Google's long-lived "refresh token" (in data/state.json, or in GMAIL_REFRESH_TOKEN on a host such as Render).
//   3. To send, APEX trades that token for a short-lived access token and calls the Gmail API over HTTPS (works on Render:
//      no SMTP ports are used).
//   4. The assistant only DRAFTS (draft_email). It cannot send. The server sends the draft itself when your very next message is
//      a clear "yes" (see answerPendingEmail), cancels it on a clear "no", and throws it away when you ask for changes, so an
//      old or rejected draft can never be sent by mistake.
import crypto from 'node:crypto';
import { config } from './config.js';
import { readState, updateState, createId, logActivity } from './store.js';

// The Google addresses can be pointed somewhere else only by the test script.
const AUTH_URL = process.env.APEX_GOOGLE_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth';
const OAUTH_BASE = (process.env.APEX_GOOGLE_OAUTH_BASE || 'https://oauth2.googleapis.com').replace(/\/$/, '');
const GMAIL_BASE = (process.env.APEX_GMAIL_API_BASE || 'https://gmail.googleapis.com').replace(/\/$/, '');
const SCOPES = 'https://www.googleapis.com/auth/gmail.send openid email';

export const NOT_CONNECTED = 'Gmail is not connected yet. Ask the user to open Connections in APEX Studio and press Connect Gmail.';
const DRAFT_LIFETIME_MS = 10 * 60 * 1000;
const MAX_RECIPIENTS = 5;

const httpError = (status, message) => Object.assign(new Error(message), { status });
const text = (value, max) => String(value ?? '').trim().slice(0, max);
const oneLine = (value, max) => String(value ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// ---- Addresses and contacts --------------------------------------------------------------------------------------
const EMAIL_RE = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
export const isEmail = (value) => typeof value === 'string' && value.length <= 254 && EMAIL_RE.test(value) && !value.includes('..');

function envContacts() {
  const list = [];
  for (const part of config.gmail.contacts.split(/[;\n]+/)) {
    const at = part.indexOf('=');
    if (at < 1) continue;
    const name = oneLine(part.slice(0, at), 60);
    const email = part.slice(at + 1).trim().toLowerCase();
    if (name && isEmail(email)) list.push({ id: `env-${name.toLowerCase()}`, name, email, fixed: true });
  }
  return list;
}

export function listContacts() {
  const saved = (readState().contacts || []).map((item) => ({ id: item.id, name: item.name, email: item.email, fixed: false }));
  const names = new Set(saved.map((item) => item.name.toLowerCase()));
  return [...saved, ...envContacts().filter((item) => !names.has(item.name.toLowerCase()))].sort((a, b) => a.name.localeCompare(b.name));
}

export async function saveContact({ name, email }) {
  const cleanName = oneLine(name, 60);
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (!cleanName) throw httpError(400, 'A contact needs a name.');
  if (!isEmail(cleanEmail)) throw httpError(400, `"${oneLine(email, 80)}" is not a valid email address.`);
  let item;
  await updateState((draft) => {
    draft.contacts = Array.isArray(draft.contacts) ? draft.contacts : [];
    item = draft.contacts.find((entry) => entry.name.toLowerCase() === cleanName.toLowerCase());
    if (item) item.email = cleanEmail;
    else { item = { id: createId(), name: cleanName, email: cleanEmail }; draft.contacts.unshift(item); }
    draft.contacts = draft.contacts.slice(0, 200);
  });
  logActivity('system', `Contact saved: ${cleanName}`);
  return { id: item.id, name: item.name, email: item.email, fixed: false };
}

export async function deleteContact(id) {
  let removed = false;
  await updateState((draft) => {
    const before = (draft.contacts || []).length;
    draft.contacts = (draft.contacts || []).filter((item) => item.id !== id);
    removed = draft.contacts.length !== before;
  });
  return removed;
}

// "amit", "Amit Kumar" or "someone@gmail.com" -> one address. Several are allowed, separated by a comma, a semicolon or the word "and".
export function resolveRecipients(raw) {
  const parts = String(raw ?? '').split(/\s*[;,]\s*|\s+and\s+/i).map((part) => part.trim()).filter(Boolean);
  if (!parts.length) throw httpError(400, 'Who should the email go to? Ask the user for a name from their contacts or an email address.');
  if (parts.length > MAX_RECIPIENTS) throw httpError(400, `At most ${MAX_RECIPIENTS} people per email.`);
  const contacts = listContacts();
  const out = [];
  for (const part of parts) {
    const angle = /<([^<>\s]+@[^<>\s]+)>/.exec(part);
    const candidate = (angle ? angle[1] : part).replace(/^mailto:/i, '').trim().toLowerCase();
    if (isEmail(candidate)) { if (!out.includes(candidate)) out.push(candidate); continue; }
    const wanted = part.toLowerCase().replace(/\s+/g, ' ');
    let match = contacts.filter((item) => item.name.toLowerCase() === wanted);
    if (!match.length) match = contacts.filter((item) => item.name.toLowerCase().split(' ')[0] === wanted);
    if (!match.length) match = contacts.filter((item) => item.name.toLowerCase().includes(wanted) && wanted.length >= 3);
    if (match.length > 1) throw httpError(400, `More than one contact matches "${oneLine(part, 60)}": ${match.map((item) => item.name).join(', ')}. Ask the user which one.`);
    if (!match.length) throw httpError(400, `There is no contact named "${oneLine(part, 60)}" and it is not an email address. Ask the user for the email address (and offer to save it as a contact with save_contact).`);
    if (!out.includes(match[0].email)) out.push(match[0].email);
  }
  return out;
}

// ---- Building the message ----------------------------------------------------------------------------------------
// Subject lines with Hindi (or any non-English) letters need RFC 2047 "encoded words". Each piece stays under 75 characters.
function encodeSubject(subject) {
  if (/^[\x20-\x7e]*$/.test(subject)) return subject;
  const pieces = [];
  let current = '';
  for (const char of subject) {
    if (Buffer.byteLength(current + char, 'utf8') > 42) { pieces.push(current); current = ''; }
    current += char;
  }
  if (current) pieces.push(current);
  return pieces.map((piece) => `=?UTF-8?B?${Buffer.from(piece, 'utf8').toString('base64')}?=`).join('\r\n ');
}

export function buildRawMessage({ to, subject, body }) {
  const recipients = (Array.isArray(to) ? to : [to]).map((item) => String(item).trim());
  if (!recipients.length || !recipients.every(isEmail)) throw httpError(400, 'That is not a valid email address.');
  const cleanSubject = oneLine(subject, 150);
  const bodyBase64 = Buffer.from(String(body ?? '').replace(/\r\n|\r|\n/g, '\r\n'), 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n');
  const message = [
    `To: ${recipients.join(', ')}`,
    `Subject: ${encodeSubject(cleanSubject)}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    bodyBase64,
  ].join('\r\n');
  return Buffer.from(message, 'utf8').toString('base64url');
}

// ---- Google sign-in tokens ---------------------------------------------------------------------------------------
const hasClient = () => Boolean(config.gmail.clientId && config.gmail.clientSecret);
const refreshToken = () => config.gmail.refreshToken || readState().gmail?.refreshToken || '';
export const isConnected = () => hasClient() && Boolean(refreshToken());

let access = { token: '', until: 0 };

async function tokenRequest(params) {
  let response;
  try {
    response = await fetch(`${OAUTH_BASE}/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: config.gmail.clientId, client_secret: config.gmail.clientSecret, ...params }),
      signal: AbortSignal.timeout(15000),
    });
  } catch { throw httpError(502, 'Could not reach Google. Check the internet connection and try again.'); }
  const data = await response.json().catch(() => ({}));
  if (response.ok) return data;
  const code = String(data.error || '');
  if (code === 'invalid_grant') { access = { token: '', until: 0 }; throw httpError(401, 'The Gmail sign-in has expired or was removed. Open Connections in APEX Studio and press Connect Gmail again.'); }
  if (code === 'invalid_client' || code === 'unauthorized_client') throw httpError(502, 'Google did not accept the Gmail client ID or secret. Check GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET.');
  if (code === 'redirect_uri_mismatch') throw httpError(502, 'The return address is not on the allowed list in Google Cloud. Add it under Authorized redirect URIs.');
  throw httpError(502, `Google sign-in failed (${oneLine(data.error_description || code || response.status, 120)}).`);
}

async function accessToken(force = false) {
  if (!hasClient()) throw httpError(409, 'Gmail is not set up on the server. Add GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET to the settings (see docs/GMAIL.md).');
  const token = refreshToken();
  if (!token) throw httpError(409, NOT_CONNECTED);
  if (!force && access.token && access.until > Date.now() + 30000) return access.token;
  const data = await tokenRequest({ grant_type: 'refresh_token', refresh_token: token });
  access = { token: data.access_token, until: Date.now() + (Number(data.expires_in) || 3000) * 1000 };
  return access.token;
}

// ---- Sending ---------------------------------------------------------------------------------------------------------
const sentTimes = [];
function checkRateLimit() {
  const cutoff = Date.now() - 60 * 60 * 1000;
  while (sentTimes.length && sentTimes[0] < cutoff) sentTimes.shift();
  if (sentTimes.length >= config.gmail.maxPerHour) throw httpError(429, `APEX has already sent ${config.gmail.maxPerHour} emails in the last hour, which is its safety limit. Try again later.`);
}

export async function sendEmail({ to, subject, body }) {
  const recipients = Array.isArray(to) ? to : resolveRecipients(to);
  const cleanSubject = oneLine(subject, 150);
  const cleanBody = text(body, 8000);
  if (!cleanSubject) throw httpError(400, 'The email needs a subject.');
  if (!cleanBody) throw httpError(400, 'The email needs some text.');
  const raw = buildRawMessage({ to: recipients, subject: cleanSubject, body: cleanBody });
  checkRateLimit();

  let result;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const token = await accessToken(attempt > 0);
    let response;
    try {
      response = await fetch(`${GMAIL_BASE}/gmail/v1/users/me/messages/send`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ raw }),
        signal: AbortSignal.timeout(20000),
      });
    } catch { throw httpError(502, 'Could not reach Gmail. Check the internet connection and try again.'); }
    const data = await response.json().catch(() => ({}));
    if (response.ok) { result = data; break; }
    if (response.status === 401 && attempt === 0) { access = { token: '', until: 0 }; continue; } // the access token was refused: get a fresh one once
    const message = String(data?.error?.message || '');
    const reason = String(data?.error?.errors?.[0]?.reason || data?.error?.status || '');
    if (/has not been used in project|accessNotConfigured|SERVICE_DISABLED/i.test(message + reason)) throw httpError(502, 'The Gmail API is not turned on in the Google Cloud project. Open APIs and Services, Library, Gmail API, and press Enable.');
    if (response.status === 403 && /insufficient|scope/i.test(message + reason)) throw httpError(403, 'Google did not give APEX permission to send. Press Connect Gmail again and allow "Send email on your behalf".');
    if (response.status === 429 || /rateLimit|dailyLimit|userRateLimit/i.test(reason)) throw httpError(429, 'Gmail says its sending limit is reached for now. Try again later.');
    if (response.status === 401) throw httpError(401, 'The Gmail sign-in has expired or was removed. Open Connections in APEX Studio and press Connect Gmail again.');
    if (response.status === 400) throw httpError(400, `Gmail did not accept the email: ${oneLine(message, 140) || 'invalid message'}.`);
    throw httpError(502, `Gmail error ${response.status}: ${oneLine(message, 140) || 'unknown problem'}.`);
  }
  sentTimes.push(Date.now());
  logActivity('system', `Email sent to ${recipients.join(', ')} · ${cleanSubject}`.slice(0, 280));
  return { id: result?.id || null, to: recipients, subject: cleanSubject };
}

// ---- Draft, then confirm ---------------------------------------------------------------------------------------------------
let pending = null;      // one draft at a time: this is a single-user workspace
let sending = false;

export const hasPendingEmail = () => Boolean(pending && Date.now() - pending.createdAt < DRAFT_LIFETIME_MS);

// Reading the user's reply to "Shall I send it?". Words are compared one by one (English, Hinglish and Hindi), so "yes, send it"
// is a yes, while "yes but make it shorter" or "no" is not.
const words = (value) => String(value ?? '').toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
const NEGATIVE = new Set(['no', 'nope', 'nah', 'not', 'don', 'dont', 'wait', 'hold', 'stop', 'cancel', 'change', 'edit', 'modify', 'instead', 'rewrite', 'redo', 'different', 'but', 'however', 'wrong', 'incorrect', 'mistake', 'add', 'remove', 'replace', 'update', 'make', 'shorter', 'longer', 'rather', 'actually', 'never', 'without', 'delete', 'discard', 'another', 'else', 'nahi', 'nahin', 'mat', 'ruko', 'ruk', 'badlo', 'badal', 'galat', 'नहीं', 'नही', 'मत', 'रुको', 'रुक', 'बदलो', 'बदल', 'गलत', 'कैंसल', 'रद्द', 'लेकिन', 'मगर', 'पर', 'lekin', 'magar', 'par', 'छोटा', 'chhota']);
const YES_START = new Set(['yes', 'yeah', 'yep', 'yup', 'ya', 'yea', 'y', 'sure', 'ok', 'okay', 'k', 'confirm', 'confirmed', 'send', 'go', 'do', 'proceed', 'absolutely', 'definitely', 'of', 'please', 'fine', 'good', 'perfect', 'alright', 'haan', 'han', 'haa', 'ji', 'theek', 'thik', 'bhej', 'bhejo', 'kar', 'karo', 'हाँ', 'हां', 'हा', 'जी', 'ठीक', 'भेज', 'भेजो', 'कर', 'करो']);
const CANCEL_WORDS = new Set(['no', 'nope', 'nah', 'cancel', 'stop', 'dont', 'don', 'not', 'never', 'nahi', 'nahin', 'mat', 'नहीं', 'नही', 'मत', 'कैंसल', 'रद्द', 'discard', 'forget', 'रहने']);
const CANCEL_FILLER = new Set(['t', 'send', 'it', 'that', 'the', 'email', 'mail', 'please', 'mind', 'nevermind', 'now', 'bhejo', 'bhej', 'karo', 'do', 'दो', 'भेजो', 'भेज', 'करो', 'ever', 'thanks', 'thank', 'you']);

export function isAffirmative(message) {
  const raw = String(message ?? '');
  const tokens = words(raw).split(' ').filter(Boolean);
  if (!tokens.length || tokens.length > 8 || raw.includes('?') || raw.includes('@')) return false;
  if (tokens.some((t) => NEGATIVE.has(t))) return false;
  return YES_START.has(tokens[0]);
}

export function isCancelOnly(message) {
  const tokens = words(message).split(' ').filter(Boolean);
  if (!tokens.length || tokens.length > 6) return false;
  return tokens.some((t) => CANCEL_WORDS.has(t)) && tokens.every((t) => CANCEL_WORDS.has(t) || CANCEL_FILLER.has(t));
}

export function draftEmail({ to, subject, body }, ctx = {}) {
  if (!isConnected()) throw httpError(409, NOT_CONNECTED);
  const recipients = resolveRecipients(to);
  const cleanSubject = oneLine(subject, 150);
  let cleanBody = text(body, 6000);
  if (!cleanSubject) throw httpError(400, 'The email needs a subject. Write a short one from what the user asked.');
  if (!cleanBody) throw httpError(400, 'The email needs some text. Write it from what the user asked.');
  if (config.gmail.signature && !cleanBody.endsWith(config.gmail.signature)) cleanBody = `${cleanBody}\n\n${config.gmail.signature}`;
  pending = { to: recipients, subject: cleanSubject, body: cleanBody, createdAt: Date.now(), turnId: ctx.turnId || null };
  return {
    status: 'draft_saved_not_sent',
    to: recipients, subject: cleanSubject, body: cleanBody,
    next: 'NOT SENT. You cannot send it; APEX sends it by itself when the user answers yes. Tell the user who it goes to and ask "Shall I send it?". If they want changes, call draft_email again with the full updated email.',
  };
}

// Sends the saved draft. Only the chat code calls this, and only when the user's own latest message is a clear yes.
export async function confirmEmail(ctx = {}) {
  if (!pending || Date.now() - pending.createdAt > DRAFT_LIFETIME_MS) { pending = null; throw httpError(409, 'There is no email waiting to be sent (drafts expire after 10 minutes). Ask the user to repeat the request.'); }
  if (!isAffirmative(ctx.userMessage)) throw httpError(409, 'The user has not said yes.');
  if (pending.turnId && ctx.turnId === pending.turnId) throw httpError(409, 'The user has not confirmed yet.');
  if (sending) throw httpError(409, 'An email is already being sent.');
  sending = true;
  const draft = pending;
  try {
    const sent = await sendEmail({ to: draft.to, subject: draft.subject, body: draft.body });
    pending = null;
    return { success: true, sent: true, to: sent.to, subject: sent.subject };
  } finally { sending = false; }
}

export function cancelEmail() {
  const had = Boolean(pending);
  pending = null;
  return { success: true, cancelled: had };
}

export const pendingDraft = () => (hasPendingEmail() ? { to: [...pending.to], subject: pending.subject, body: pending.body } : null);

// Called at the start of every chat turn. If a draft is waiting, the user's message decides what happens to it, without the AI:
//   a clear yes      -> the draft is sent now, and this returns the answer to show
//   a plain no       -> the draft is thrown away
//   anything else    -> (changes, a new topic) the draft is thrown away as out of date, and the AI continues as usual
// So only the very next message can send a draft, and it always sends exactly the draft that was shown.
export async function answerPendingEmail(message, { voice = false } = {}) {
  if (!pending) return null;
  if (!hasPendingEmail()) { pending = null; return null; }
  const hindi = /[\u0900-\u097F]/.test(String(message || ''));
  if (isAffirmative(message)) {
    const draft = pending;
    try {
      const sent = await confirmEmail({ turnId: `confirm-${createId()}`, userMessage: message });
      const who = sent.to.join(', ');
      const textOut = hindi ? `ठीक है, ईमेल ${who} को भेज दिया।`
        : voice ? `Done, I sent it to ${who}.`
          : `✓ Sent to ${who}.\nSubject: ${sent.subject}`;
      return { text: textOut, toolsUsed: ['send_email'], sent: true };
    } catch (error) {
      if (!pending) pending = draft; // keep the draft so the user can say yes again after fixing the problem
      return { text: `I could not send it: ${error.message} The draft is still saved, so say yes to try again.`, toolsUsed: [], sent: false };
    }
  }
  pending = null;
  if (isCancelOnly(message)) return { text: hindi ? 'ठीक है, ईमेल नहीं भेजा।' : 'Okay, I won\'t send it. Tell me if you want a different email.', toolsUsed: [], sent: false, cancelled: true };
  return null;
}

// ---- Connect / status ------------------------------------------------------------------------------------------------
const pendingLogins = new Map(); // state nonce -> { at, redirectUri }

function publicBase(request) {
  if (config.gmail.publicUrl) return config.gmail.publicUrl;
  const host = String(request?.headers?.host || `127.0.0.1:${config.port}`);
  const forwarded = String(request?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim();
  const local = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/.test(host);
  return `${forwarded || (local ? 'http' : 'https')}://${host}`;
}
const redirectUriFor = (request) => `${publicBase(request)}/api/gmail/callback`;

export function gmailStatus(request) {
  const saved = readState().gmail;
  const fromEnv = Boolean(config.gmail.refreshToken);
  const cutoff = Date.now() - 60 * 60 * 1000;
  return {
    configured: hasClient(),
    connected: isConnected(),
    email: saved?.email || config.gmail.address || '',
    source: fromEnv ? 'environment' : saved?.refreshToken ? 'saved' : 'none',
    connectedAt: saved?.connectedAt || null,
    hosted: config.hosted,
    redirectUri: redirectUriFor(request),
    sentLastHour: sentTimes.filter((time) => time >= cutoff).length,
    limitPerHour: config.gmail.maxPerHour,
    contacts: listContacts().length,
  };
}

function startLogin(request) {
  if (!hasClient()) throw httpError(409, 'Add GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET to the settings first (see docs/GMAIL.md).');
  const now = Date.now();
  for (const [key, value] of pendingLogins) if (now - value.at > 10 * 60 * 1000) pendingLogins.delete(key);
  if (pendingLogins.size > 20) pendingLogins.clear();
  const nonce = crypto.randomBytes(24).toString('hex');
  const redirectUri = redirectUriFor(request);
  pendingLogins.set(nonce, { at: now, redirectUri });
  const params = new URLSearchParams({
    client_id: config.gmail.clientId, redirect_uri: redirectUri, response_type: 'code', scope: SCOPES,
    access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state: nonce,
  });
  if (config.gmail.address) params.set('login_hint', config.gmail.address);
  return `${AUTH_URL}?${params}`;
}

function idTokenEmail(idToken) {
  try { return String(JSON.parse(Buffer.from(String(idToken).split('.')[1], 'base64url').toString('utf8')).email || '').slice(0, 200); }
  catch { return ''; }
}

async function disconnect() {
  const token = readState().gmail?.refreshToken;
  access = { token: '', until: 0 };
  if (token && hasClient()) {
    try { await fetch(`${OAUTH_BASE}/revoke`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token }), signal: AbortSignal.timeout(8000) }); }
    catch { /* revoking is a courtesy; the saved sign-in is removed either way */ }
  }
  await updateState((draft) => { draft.gmail = null; });
  pending = null;
  logActivity('system', 'Gmail was disconnected.');
}

// ---- Pages shown after Google sends the browser back ---------------------------------------------------------------
function page(title, bodyHtml, status = 200) {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)} · APEX Studio</title>
<style>:root{color-scheme:light dark}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#000;color:#fff;font:16px/1.55 system-ui,sans-serif;padding:20px}main{max-width:560px;width:100%;border:1px solid #333;border-radius:14px;padding:26px;background:#0d0d0d}h1{font-size:22px;margin:0 0 10px}p{margin:10px 0;color:#d4d4d4}code,input{font:13px ui-monospace,Consolas,monospace}input{width:100%;box-sizing:border-box;background:#000;color:#fff;border:1px solid #444;border-radius:8px;padding:10px}a.btn,button{display:inline-block;margin-top:12px;background:#fff;color:#000;border:0;border-radius:999px;padding:10px 18px;font:600 14px system-ui;text-decoration:none;cursor:pointer}.warn{border-left:3px solid #fff;padding-left:12px}.small{font-size:13px;color:#a3a3a3}ol{padding-left:20px;color:#d4d4d4}</style></head><body><main>${bodyHtml}</main></body></html>`;
  return { status, html };
}

async function finishLogin(request, query) {
  if (query.get('error')) return page('Gmail not connected', `<h1>Gmail was not connected</h1><p>Google said: <code>${esc(query.get('error'))}</code>. Nothing was changed.</p><a class="btn" href="/#connections">Back to APEX Studio</a>`, 400);
  const login = pendingLogins.get(String(query.get('state') || ''));
  pendingLogins.delete(String(query.get('state') || ''));
  if (!login || Date.now() - login.at > 10 * 60 * 1000) return page('Link expired', '<h1>This sign-in link expired</h1><p>Go back to APEX Studio, open <b>Connections</b> and press <b>Connect Gmail</b> again.</p><a class="btn" href="/#connections">Back to APEX Studio</a>', 400);
  const code = String(query.get('code') || '');
  if (!code) return page('Gmail not connected', '<h1>Google did not send a code</h1><p>Try pressing <b>Connect Gmail</b> again.</p><a class="btn" href="/#connections">Back to APEX Studio</a>', 400);
  let data;
  try { data = await tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: login.redirectUri }); }
  catch (error) { return page('Gmail not connected', `<h1>Gmail was not connected</h1><p>${esc(error.message)}</p><a class="btn" href="/#connections">Back to APEX Studio</a>`, 502); }
  if (!data.refresh_token) return page('Gmail not connected', '<h1>Google did not give a long-lasting sign-in</h1><p>Open <a href="https://myaccount.google.com/permissions" style="color:#fff">myaccount.google.com/permissions</a>, remove <b>APEX Studio</b>, then press <b>Connect Gmail</b> again.</p><a class="btn" href="/#connections">Back to APEX Studio</a>', 502);
  if (!String(data.scope || '').includes('gmail.send')) return page('Permission missing', '<h1>The send permission was not ticked</h1><p>On the Google screen, tick <b>Send email on your behalf</b>, then press <b>Connect Gmail</b> again.</p><a class="btn" href="/#connections">Back to APEX Studio</a>', 400);
  const email = idTokenEmail(data.id_token) || config.gmail.address;
  access = { token: data.access_token, until: Date.now() + (Number(data.expires_in) || 3000) * 1000 };
  await updateState((draft) => { draft.gmail = { refreshToken: data.refresh_token, email, connectedAt: new Date().toISOString() }; });
  logActivity('system', `Gmail connected${email ? `: ${email}` : ''}.`);
  const keep = config.hosted && !config.gmail.refreshToken
    ? `<div class="warn"><p><b>One more step, because this server is online.</b> Its disk is erased whenever it restarts, so the sign-in must also be kept in a setting. In the Render dashboard open <b>Environment</b>, add a variable named <code>GMAIL_REFRESH_TOKEN</code> and paste this value, then save:</p><input id="t" readonly value="${esc(data.refresh_token)}" onclick="this.select()"><button type="button" onclick="var i=document.getElementById('t');i.select();navigator.clipboard&&navigator.clipboard.writeText(i.value);this.textContent='Copied'">Copy</button><p class="small">Keep it private. It lets APEX send email from this Gmail account. Remove it any time at myaccount.google.com/permissions.</p></div>`
    : '';
  return page('Gmail connected', `<h1>Gmail is connected ✓</h1><p>${email ? `APEX can now send email from <b>${esc(email)}</b>.` : 'APEX can now send email from your Gmail account.'} It only gets the permission to <b>send</b>; it cannot read your inbox.</p>${keep}<a class="btn" href="/#connections">Back to APEX Studio</a>`);
}

export async function handleGmailCallback(request, response, url) {
  const { status, html } = await finishLogin(request, url.searchParams);
  response.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex' });
  response.end(html);
}

// ---- Signed-in routes ----------------------------------------------------------------------------------------------------
export async function handleGmailApi(request, response, url, h) {
  const { pathname } = url;
  const method = request.method || 'GET';
  if (!pathname.startsWith('/api/gmail/')) return false;
  const send = (status, data) => { h.sendJson(response, status, data); return true; };
  try {
    if (method === 'GET' && pathname === '/api/gmail/status') return send(200, gmailStatus(request));
    if (method === 'POST' && pathname === '/api/gmail/connect') return send(200, { url: startLogin(request) });
    if (method === 'POST' && pathname === '/api/gmail/disconnect') {
      await disconnect();
      return send(200, { ok: true, stillConnectedByEnvironment: Boolean(config.gmail.refreshToken), status: gmailStatus(request) });
    }
    if (method === 'POST' && pathname === '/api/gmail/test') {
      const body = (await h.readJson(request, 8 * 1024)) || {};
      const own = readState().gmail?.email || config.gmail.address;
      const target = String(body.to || own || '').trim();
      if (!isEmail(target.toLowerCase())) return send(400, { error: 'Type the address to send the test email to.' });
      const sent = await sendEmail({ to: [target.toLowerCase()], subject: 'APEX Studio test email', body: 'This is a test email from your APEX Studio assistant. Gmail is connected and sending works.' });
      return send(200, { ok: true, to: sent.to });
    }
    if (method === 'GET' && pathname === '/api/gmail/contacts') return send(200, { contacts: listContacts() });
    if (method === 'POST' && pathname === '/api/gmail/contacts') {
      const body = (await h.readJson(request, 8 * 1024)) || {};
      return send(201, { contact: await saveContact({ name: body.name, email: body.email }), contacts: listContacts() });
    }
    const contactMatch = pathname.match(/^\/api\/gmail\/contacts\/([^/]+)$/);
    if (method === 'DELETE' && contactMatch) {
      const removed = await deleteContact((() => { try { return decodeURIComponent(contactMatch[1]); } catch { return ''; } })());
      if (!removed) return send(404, { error: 'That contact was not found (contacts from APEX_CONTACTS can only be changed in the settings).' });
      return send(200, { ok: true, contacts: listContacts() });
    }
  } catch (error) {
    return send(error.status || 500, { error: error.message || 'Gmail request failed.' });
  }
  return send(404, { error: 'API route not found.' });
}
