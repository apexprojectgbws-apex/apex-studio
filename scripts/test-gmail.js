// Tests for sending email through Gmail. Offline: Google and Groq are pretend (fetch is replaced), nothing is really sent.
//
//   node scripts/test-gmail.js
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'apex-gmail-test-'));
process.env.APEX_DATA_DIR = tmpDir;
process.env.GROQ_API_KEY = 'test-key-not-real';
process.env.APEX_DEMO_MODE = 'false';
process.env.TAVILY_API_KEY = 'x';
process.env.APEX_DEFAULT_LOCATION = '';
process.env.GMAIL_CLIENT_ID = 'test-client.apps.googleusercontent.com';
process.env.GMAIL_CLIENT_SECRET = 'GOCSPX-test-secret';
process.env.GMAIL_ADDRESS = 'apex.test@gmail.com';
process.env.APEX_CONTACTS = 'Amit=amit@example.com;Krish Kumar=krish@example.com';
process.env.APEX_GOOGLE_OAUTH_BASE = 'https://oauth.test';
process.env.APEX_GMAIL_API_BASE = 'https://gmail.test';
process.env.APEX_GOOGLE_AUTH_URL = 'https://accounts.test/auth';
for (const key of ['GMAIL_REFRESH_TOKEN', 'GMAIL_SIGNATURE', 'APEX_PUBLIC_URL', 'RENDER_EXTERNAL_URL', 'PORT', 'GEMINI_API_KEY', 'CEREBRAS_API_KEY', 'OPENROUTER_API_KEY', 'FALLBACK_API_KEY']) process.env[key] = '';

const calls = [];
let handler = () => new Response('{}', { status: 404 });
globalThis.fetch = async (url, init = {}) => { calls.push({ url: String(url), init, body: init.body ? String(init.body) : '' }); return handler(String(url), init); };
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

const gmail = await import('../src/gmail.js');
const { config } = await import('../src/config.js');
const { readState, getState } = await import('../src/store.js');
const { executeTool, TOOL_DEFINITIONS } = await import('../src/tools.js');
const { mcpTools, handleMcpMessage } = await import('../src/mcp.js');
const { chat, selectTools } = await import('../src/assistant.js');
config.apiKey = 'test-key-not-real'; config.apiKeys = ['test-key-not-real'];

let passed = 0; let failed = 0;
async function test(name, fn) {
  try { calls.length = 0; handler = () => new Response('{}', { status: 404 }); await fn(); passed += 1; console.log(`✓ ${name}`); }
  catch (error) { failed += 1; console.log(`✗ ${name}\n    ${error.stack?.split('\n').slice(0, 4).join('\n    ') || error}`); }
}

// ---- pretend request / response for the HTTP routes ----
const req = (method, headers = {}) => ({ method, headers: { host: 'apex.test', 'x-forwarded-proto': 'https', ...headers } });
function api(method, pathname, body) {
  const out = {};
  const h = { sendJson: (res, status, data) => { out.status = status; out.data = data; }, readJson: async () => body || {}, badRequest: (res, m) => { out.status = 400; out.data = { error: m }; } };
  return gmail.handleGmailApi(req(method), {}, new URL(`https://apex.test${pathname}`), h).then(() => out);
}
async function callback(query) {
  const out = { body: '' };
  const res = { writeHead: (status, headers) => { out.status = status; out.headers = headers; }, end: (html) => { out.body = html; } };
  await gmail.handleGmailCallback(req('GET'), res, new URL(`https://apex.test/api/gmail/callback?${query}`));
  return out;
}
const decodeRaw = (raw) => {
  const mime = Buffer.from(raw, 'base64url').toString('utf8');
  const [head, ...rest] = mime.split('\r\n\r\n');
  const headers = Object.fromEntries(head.split('\r\n').filter((l) => !l.startsWith(' ')).map((l) => [l.slice(0, l.indexOf(':')).toLowerCase(), l.slice(l.indexOf(':') + 1).trim()]));
  return { mime, headers, headLines: head.split('\r\n'), body: Buffer.from(rest.join('\r\n\r\n').replace(/\r\n/g, ''), 'base64').toString('utf8') };
};
const idToken = (email) => `x.${Buffer.from(JSON.stringify({ email })).toString('base64url')}.y`;
const sentRequests = () => calls.filter((c) => c.url === 'https://gmail.test/gmail/v1/users/me/messages/send');

let lastState = '';
async function connectGmail({ refresh = 'rt-123', scope = 'https://www.googleapis.com/auth/gmail.send openid email' } = {}) {
  const started = await api('POST', '/api/gmail/connect');
  lastState = new URL(started.data.url).searchParams.get('state');
  handler = (url) => (url === 'https://oauth.test/token' ? json({ access_token: 'at-1', refresh_token: refresh || undefined, expires_in: 3600, scope, id_token: idToken('apex.test@gmail.com') }) : json({}, 404));
  return callback(`code=abc&state=${lastState}`);
}

// ======================================= tests =======================================
await test('message: addresses, base64 body and one-line headers (no header injection)', () => {
  const raw = gmail.buildRawMessage({ to: ['a@example.com', 'b@example.com'], subject: 'Hello\r\nBcc: evil@example.com', body: 'Line one\nLine two' });
  const m = decodeRaw(raw);
  assert.equal(m.headers.to, 'a@example.com, b@example.com');
  assert.ok(!m.headLines.some((l) => /^bcc:/i.test(l)), 'no Bcc header may appear');
  assert.equal(m.headers.subject, 'Hello Bcc: evil@example.com');
  assert.equal(m.body, 'Line one\r\nLine two');
  assert.match(m.headers['content-type'], /charset="UTF-8"/);
  assert.throws(() => gmail.buildRawMessage({ to: ['not an email'], subject: 's', body: 'b' }), /valid email/);
  assert.throws(() => gmail.buildRawMessage({ to: ['a@b.com\r\nBcc: x@y.com'], subject: 's', body: 'b' }), /valid email/);
});

await test('message: Hindi subject and body survive (UTF-8, encoded-words under 75 characters)', () => {
  const subject = 'नमस्ते, कल की प्रदर्शनी की तैयारी के बारे में जरूरी जानकारी';
  const raw = gmail.buildRawMessage({ to: ['a@example.com'], subject, body: 'नमस्ते दोस्त, कल मिलते हैं।' });
  const m = decodeRaw(raw);
  const words = m.headLines.join(' ').match(/=\?UTF-8\?B\?[^?]+\?=/g);
  assert.ok(words && words.length >= 2, 'long subject is split in several encoded words');
  for (const w of words) assert.ok(w.length <= 75, `encoded word too long: ${w.length}`);
  const decoded = words.map((w) => Buffer.from(w.slice(10, -2), 'base64').toString('utf8')).join('');
  assert.equal(decoded, subject);
  assert.equal(m.body, 'नमस्ते दोस्त, कल मिलते हैं।');
});

await test('recipients: addresses, contact names, several people, clear errors', () => {
  assert.deepEqual(gmail.resolveRecipients('Someone@Example.com'), ['someone@example.com']);
  assert.deepEqual(gmail.resolveRecipients('amit'), ['amit@example.com']);
  assert.deepEqual(gmail.resolveRecipients('Krish'), ['krish@example.com']);
  assert.deepEqual(gmail.resolveRecipients('Amit and bob@example.org'), ['amit@example.com', 'bob@example.org']);
  assert.deepEqual(gmail.resolveRecipients('Priya Sharma <priya@example.com>'), ['priya@example.com']);
  assert.deepEqual(gmail.resolveRecipients('a.and.b@example.com'), ['a.and.b@example.com'], 'the word "and" inside an address must not split it');
  assert.throws(() => gmail.resolveRecipients('Zorro'), /no contact named "Zorro".*email address/);
  assert.throws(() => gmail.resolveRecipients(''), /Who should/);
  assert.throws(() => gmail.resolveRecipients('a@x.com, b@x.com, c@x.com, d@x.com, e@x.com, f@x.com'), /At most 5/);
  assert.throws(() => gmail.resolveRecipients('a@@x.com'), /no contact/);
});

await test('not connected: status says so, drafting is refused with a clear message', async () => {
  const status = (await api('GET', '/api/gmail/status')).data;
  assert.equal(status.configured, true);
  assert.equal(status.connected, false);
  assert.equal(status.redirectUri, 'https://apex.test/api/gmail/callback');
  assert.throws(() => gmail.draftEmail({ to: 'amit', subject: 's', body: 'b' }, { turnId: 't' }), /not connected.*Connect Gmail/i);
});

await test('connect: Google address has the send scope, offline access, a one-time state and the return address', async () => {
  const started = await api('POST', '/api/gmail/connect');
  assert.equal(started.status, 200);
  const url = new URL(started.data.url);
  assert.equal(url.origin + url.pathname, 'https://accounts.test/auth');
  assert.equal(url.searchParams.get('client_id'), 'test-client.apps.googleusercontent.com');
  assert.equal(url.searchParams.get('redirect_uri'), 'https://apex.test/api/gmail/callback');
  assert.match(url.searchParams.get('scope'), /gmail\.send/);
  assert.equal(url.searchParams.get('access_type'), 'offline');
  assert.equal(url.searchParams.get('prompt'), 'consent');
  assert.equal(url.searchParams.get('login_hint'), 'apex.test@gmail.com');
  assert.match(url.searchParams.get('state'), /^[0-9a-f]{48}$/);
  assert.ok(!started.data.url.includes('GOCSPX'), 'the secret never goes to the browser');
});

await test('callback: wrong or missing state, denied access and missing permission are refused and save nothing', async () => {
  assert.equal((await callback('code=abc&state=nope')).status, 400);
  assert.match((await callback('code=abc&state=nope')).body, /expired/);
  assert.equal((await callback('error=access_denied')).status, 400);
  assert.equal(readState().gmail, null);
  const noScope = await connectGmail({ scope: 'openid email' });
  assert.equal(noScope.status, 400);
  assert.match(noScope.body, /send permission/);
  const noRefresh = await connectGmail({ refresh: '' });
  assert.equal(noRefresh.status, 502);
  assert.equal(readState().gmail, null);
});

await test('callback: good sign-in is saved, shown as connected, never leaked to the browser state', async () => {
  const page = await connectGmail();
  assert.equal(page.status, 200);
  assert.match(page.body, /Gmail is connected/);
  assert.match(page.body, /apex\.test@gmail\.com/);
  assert.ok(!page.body.includes('rt-123'), 'locally the token is not shown on the page');
  assert.equal(page.headers['Cache-Control'], 'no-store');
  const tokenCall = calls.find((c) => c.url === 'https://oauth.test/token');
  const form = new URLSearchParams(tokenCall.body);
  assert.equal(form.get('grant_type'), 'authorization_code');
  assert.equal(form.get('redirect_uri'), 'https://apex.test/api/gmail/callback');
  assert.equal(form.get('client_secret'), 'GOCSPX-test-secret');
  assert.equal(readState().gmail.refreshToken, 'rt-123');
  assert.ok(!('gmail' in getState()), 'GET /api/state must not contain the sign-in');
  const status = await api('GET', '/api/gmail/status');
  assert.equal(status.data.connected, true);
  assert.equal(status.data.email, 'apex.test@gmail.com');
  assert.ok(!JSON.stringify(status.data).includes('rt-123'));
  assert.equal((await callback(`code=abc&state=${lastState}`)).status, 400, 'a state value works only once');
});

await test('callback on an online host shows the refresh token once, to be saved as GMAIL_REFRESH_TOKEN', async () => {
  config.hosted = true;
  try {
    const page = await connectGmail({ refresh: 'rt-online' });
    assert.match(page.body, /GMAIL_REFRESH_TOKEN/);
    assert.ok(page.body.includes('rt-online'));
    assert.equal((await api('GET', '/api/gmail/status')).data.hosted, true);
  } finally { config.hosted = false; await connectGmail(); }
});

await test('draft then confirm: nothing is sent in the same turn; sent in a later turn exactly once', async () => {
  handler = (url) => (url.endsWith('/messages/send') ? json({ id: 'msg-1', threadId: 't1' }) : json({}, 404));
  const draft = await executeTool('draft_email', { to: 'amit', subject: 'Demo at 5', body: 'Hi Amit, the demo starts at 5 pm.' }, { turnId: 'turn-1' });
  assert.equal(draft.status, 'waiting_for_the_user_to_confirm');
  assert.deepEqual(draft.to, ['amit@example.com']);
  await assert.rejects(() => executeTool('confirm_send_email', {}, { turnId: 'turn-1' }), /has not confirmed/);
  assert.equal(sentRequests().length, 0, 'no email may leave in the draft turn');
  const sent = await executeTool('confirm_send_email', {}, { turnId: 'turn-2' });
  assert.equal(sent.success, true);
  assert.equal(sentRequests().length, 1);
  const request = sentRequests()[0];
  assert.equal(request.init.headers.Authorization, 'Bearer at-1');
  const m = decodeRaw(JSON.parse(request.body).raw);
  assert.equal(m.headers.to, 'amit@example.com');
  assert.equal(m.headers.subject, 'Demo at 5');
  assert.equal(m.body, 'Hi Amit, the demo starts at 5 pm.');
  await assert.rejects(() => executeTool('confirm_send_email', {}, { turnId: 'turn-3' }), /no email waiting/);
  assert.equal(sentRequests().length, 1, 'never twice');
});

await test('cancel throws the draft away; a new draft replaces an older one', async () => {
  await executeTool('draft_email', { to: 'a@example.com', subject: 'One', body: 'first' }, { turnId: 'a' });
  await executeTool('cancel_email', {}, { turnId: 'b' });
  await assert.rejects(() => executeTool('confirm_send_email', {}, { turnId: 'c' }), /no email waiting/);
  await executeTool('draft_email', { to: 'a@example.com', subject: 'One', body: 'first' }, { turnId: 'a' });
  await executeTool('draft_email', { to: 'b@example.com', subject: 'Two', body: 'second' }, { turnId: 'a' });
  handler = (url) => (url.endsWith('/messages/send') ? json({ id: 'm' }) : json({}, 404));
  await executeTool('confirm_send_email', {}, { turnId: 'z' });
  assert.equal(decodeRaw(JSON.parse(sentRequests()[0].body).raw).headers.subject, 'Two');
});

await test('safety: email tools refuse to run without a chat turn, and are hidden from MCP and the voice device', async () => {
  for (const name of ['draft_email', 'confirm_send_email', 'cancel_email', 'save_contact', 'list_contacts']) {
    await assert.rejects(() => executeTool(name, { to: 'a@b.com', subject: 's', body: 'b', name: 'n', email: 'a@b.com' }), /only be used from the APEX assistant chat/);
    assert.ok(TOOL_DEFINITIONS.find((t) => t.name === name)?.noMcp, `${name} must be marked noMcp`);
    assert.ok(!mcpTools().some((t) => t.name === name), `${name} must not be listed for MCP clients`);
  }
  const answer = await handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'draft_email', arguments: { to: 'a@b.com', subject: 's', body: 'b' } } });
  assert.equal(answer.error?.code, -32602);
});

await test('Gmail errors become plain messages; an old access token is refreshed once', async () => {
  const draftAndSend = async (turn) => { await executeTool('draft_email', { to: 'a@example.com', subject: 'S', body: 'B' }, { turnId: turn }); return executeTool('confirm_send_email', {}, { turnId: `${turn}-next` }); };
  // 401 with the cached token -> new token from the refresh token -> success
  let sends = 0;
  handler = (url) => {
    if (url === 'https://oauth.test/token') return json({ access_token: 'at-2', expires_in: 3600 });
    sends += 1; return sends === 1 ? json({ error: { message: 'Invalid Credentials' } }, 401) : json({ id: 'ok' });
  };
  await draftAndSend('r1');
  const order = calls.map((c) => (c.url.includes('oauth') ? 'token' : 'send'));
  assert.deepEqual(order, ['send', 'token', 'send']);
  assert.equal(sentRequests()[1].init.headers.Authorization, 'Bearer at-2');
  assert.equal(new URLSearchParams(calls[1].body).get('grant_type'), 'refresh_token');
  // API turned off
  handler = () => json({ error: { code: 403, message: 'Gmail API has not been used in project 123 before or it is disabled.', status: 'PERMISSION_DENIED' } }, 403);
  await assert.rejects(() => draftAndSend('r2'), /not turned on.*Enable/);
  // draft stays so the user can try again
  handler = () => json({ error: { code: 403, message: 'Request had insufficient authentication scopes.' } }, 403);
  await assert.rejects(() => executeTool('confirm_send_email', {}, { turnId: 'r3' }), /permission to send/);
  handler = () => json({ error: { code: 429, message: 'Rate Limit Exceeded' } }, 429);
  await assert.rejects(() => executeTool('confirm_send_email', {}, { turnId: 'r4' }), /sending limit/);
  // expired / removed sign-in
  const original = config.gmail.refreshToken;
  handler = (url) => (url === 'https://oauth.test/token' ? json({ error: 'invalid_grant' }, 400) : json({ error: { message: 'x' } }, 401));
  await assert.rejects(() => executeTool('confirm_send_email', {}, { turnId: 'r5' }), /expired or was removed.*Connect Gmail/);
  assert.equal(config.gmail.refreshToken, original);
  handler = () => { throw new TypeError('fetch failed'); };
  await assert.rejects(() => executeTool('confirm_send_email', {}, { turnId: 'r6' }), /Could not reach/);
  await connectGmail(); // fresh sign-in for the next tests
  await executeTool('cancel_email', {}, { turnId: 'c' });
});

await test('test email goes to the connected address; custom address is validated', async () => {
  handler = (url) => (url.endsWith('/messages/send') ? json({ id: 'm' }) : json({}, 404));
  const ok = await api('POST', '/api/gmail/test', {});
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.data.to, ['apex.test@gmail.com']);
  assert.equal(decodeRaw(JSON.parse(sentRequests().at(-1).body).raw).headers.to, 'apex.test@gmail.com');
  assert.equal((await api('POST', '/api/gmail/test', { to: 'nonsense' })).status, 400);
});

await test('contacts: save, replace, list (with fixed ones from APEX_CONTACTS), remove, validate', async () => {
  const added = await api('POST', '/api/gmail/contacts', { name: 'Shlok', email: 'Shlok@Example.com' });
  assert.equal(added.status, 201);
  assert.equal(added.data.contact.email, 'shlok@example.com');
  assert.deepEqual(gmail.resolveRecipients('shlok'), ['shlok@example.com']);
  await api('POST', '/api/gmail/contacts', { name: 'shlok', email: 'new@example.com' });
  assert.equal(gmail.listContacts().filter((c) => c.name.toLowerCase() === 'shlok').length, 1, 'same name replaces, not duplicates');
  assert.deepEqual(gmail.resolveRecipients('Shlok'), ['new@example.com']);
  const list = (await api('GET', '/api/gmail/contacts')).data.contacts;
  assert.ok(list.some((c) => c.name === 'Amit' && c.fixed));
  assert.equal((await api('POST', '/api/gmail/contacts', { name: 'Bad', email: 'nope' })).status, 400);
  const mine = list.find((c) => c.name.toLowerCase() === 'shlok');
  assert.equal((await api('DELETE', `/api/gmail/contacts/${mine.id}`)).status, 200);
  assert.equal((await api('DELETE', '/api/gmail/contacts/env-amit')).status, 404);
  const viaTool = await executeTool('save_contact', { name: 'Mifzal', email: 'mifzal@example.com' }, { turnId: 't' });
  assert.equal(viaTool.success, true);
  assert.deepEqual((await executeTool('list_contacts', {}, { turnId: 't' })).contacts.map((c) => c.name).sort(), ['Amit', 'Krish Kumar', 'Mifzal']);
});

await test('assistant: email tools are chosen for email messages (and for a bare "yes" while a draft waits)', async () => {
  const names = (messages) => selectTools(messages).map((t) => t.function.name);
  assert.ok(names([{ role: 'user', content: 'Send an email to Amit about the demo' }]).includes('draft_email'));
  assert.ok(names([{ role: 'user', content: 'Gmail pe mail bhejo' }]).includes('draft_email'));
  assert.ok(!names([{ role: 'user', content: 'What is the weather in Gaya?' }]).includes('draft_email'));
  assert.ok(!names([{ role: 'user', content: 'yes' }]).includes('confirm_send_email'));
  await executeTool('draft_email', { to: 'amit', subject: 'S', body: 'B' }, { turnId: 'p' });
  assert.ok(names([{ role: 'user', content: 'yes' }]).includes('confirm_send_email'), 'a pending draft keeps the send tool available');
  await executeTool('cancel_email', {}, { turnId: 'p' });
});

await test('assistant end to end: a model that drafts and confirms in ONE turn sends nothing; "yes" in the next turn sends', async () => {
  const plan = [];
  const toolCall = (name, args) => ({ role: 'assistant', content: null, tool_calls: [{ id: `c${Math.random()}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }] });
  const say = (content) => ({ role: 'assistant', content });
  handler = (url, init) => {
    if (url.includes('groq.com')) { const message = plan.shift(); return message ? json({ choices: [{ message }] }) : json({ error: { message: 'script ended' } }, 500); }
    if (url.endsWith('/messages/send')) return json({ id: 'sent-1' });
    return json({}, 404);
  };
  // Turn 1: the (misbehaving) model drafts and immediately tries to confirm.
  plan.push(toolCall('draft_email', { to: 'amit', subject: 'Demo', body: 'Demo at five.' }));
  plan.push(toolCall('confirm_send_email', {}));
  plan.push(say('I drafted it. Shall I send it to amit@example.com?'));
  const first = await chat({ messages: [{ role: 'user', content: 'Email Amit that the demo is at five' }], settings: {} });
  assert.match(first.text, /Shall I send/);
  assert.equal(sentRequests().length, 0, 'nothing sent in the draft turn');
  const groqBodies = calls.filter((c) => c.url.includes('groq.com')).map((c) => JSON.parse(c.body));
  assert.match(groqBodies[0].messages[0].content, /EMAIL: APEX CAN send email/, 'email rules are added when email tools are in use');
  const toolReply = groqBodies[2].messages.filter((m) => m.role === 'tool').map((m) => m.content).join('\n');
  assert.match(toolReply, /has not confirmed/);
  // Turn 2: the user says yes.
  calls.length = 0;
  plan.push(toolCall('confirm_send_email', {}));
  plan.push(say('Done, I sent it.'));
  const second = await chat({ messages: [{ role: 'user', content: 'Email Amit that the demo is at five' }, { role: 'assistant', content: first.text }, { role: 'user', content: 'yes' }], settings: {} });
  assert.match(second.text, /sent/i);
  assert.equal(sentRequests().length, 1);
  assert.ok(second.toolsUsed.includes('confirm_send_email'));
});

await test('safety limit per hour stops runaway sending', async () => {
  handler = (url) => (url.endsWith('/messages/send') ? json({ id: 'm' }) : json({}, 404));
  const used = (await api('GET', '/api/gmail/status')).data.sentLastHour;
  config.gmail.maxPerHour = used + 1;
  await gmail.sendEmail({ to: ['a@example.com'], subject: 'ok', body: 'ok' });
  await assert.rejects(() => gmail.sendEmail({ to: ['a@example.com'], subject: 'too many', body: 'x' }), /safety limit/);
  config.gmail.maxPerHour = 20;
});

await test('signature setting is added under the draft', async () => {
  config.gmail.signature = 'Sent by APEX';
  try {
    const draft = gmail.draftEmail({ to: 'amit', subject: 'S', body: 'Hello' }, { turnId: 'sig' });
    assert.equal(draft.body, 'Hello\n\nSent by APEX');
  } finally { config.gmail.signature = ''; gmail.cancelEmail(); }
});

await test('disconnect revokes at Google, removes the saved sign-in and blocks sending', async () => {
  handler = (url) => (url === 'https://oauth.test/revoke' ? json({}) : json({}, 404));
  const out = await api('POST', '/api/gmail/disconnect', {});
  assert.equal(out.status, 200);
  assert.equal(out.data.stillConnectedByEnvironment, false);
  assert.equal(new URLSearchParams(calls[0].body).get('token'), 'rt-123');
  assert.equal(readState().gmail, null);
  assert.equal((await api('GET', '/api/gmail/status')).data.connected, false);
  assert.throws(() => gmail.draftEmail({ to: 'amit', subject: 's', body: 'b' }, { turnId: 'd' }), /not connected/i);
});

fs.rmSync(tmpDir, { recursive: true, force: true });
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
