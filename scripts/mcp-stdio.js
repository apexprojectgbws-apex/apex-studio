// Lets MCP clients that start a program (Claude Desktop, Cursor, ...) use a running APEX Studio.
// It reads MCP messages from stdin, forwards each one to APEX's /mcp endpoint, and prints the answers.
//
//   APEX_URL     where APEX Studio runs (default http://127.0.0.1:4173)
//   APEX_MCP_TOKEN  the same token as in APEX's .env (only needed if you set one)
//
// Keep APEX Studio running (node server.js) while you use it. See docs/MCP.md.
import readline from 'node:readline';

const base = (process.env.APEX_URL || 'http://127.0.0.1:4173').replace(/\/$/, '');
const token = (process.env.APEX_MCP_TOKEN || '').trim();
const write = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
const log = (text) => process.stderr.write(`[apex-mcp] ${text}\n`);

async function forward(message) {
  const isRequest = message && message.id !== undefined && message.id !== null;
  try {
    const response = await fetch(`${base}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(message),
    });
    if (response.status === 202) return; // notification accepted, nothing to print
    const text = await response.text();
    let data = null;
    try { data = JSON.parse(text); } catch { /* not JSON */ }
    if (data && (data.jsonrpc || Array.isArray(data))) { write(data); return; }
    if (isRequest) write({ jsonrpc: '2.0', id: message.id, error: { code: -32000, message: data?.error || `APEX Studio answered ${response.status}.` } });
    else log(`APEX Studio answered ${response.status}.`);
  } catch (error) {
    log(`Cannot reach APEX Studio at ${base}. Is "node server.js" running? (${error.message})`);
    if (isRequest) write({ jsonrpc: '2.0', id: message.id, error: { code: -32000, message: `Cannot reach APEX Studio at ${base}. Start it with "node server.js".` } });
  }
}

const lines = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
const pending = new Set();
lines.on('line', (line) => {
  if (!line.trim()) return;
  let message;
  try { message = JSON.parse(line); } catch { write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error.' } }); return; }
  const job = forward(message).finally(() => pending.delete(job));
  pending.add(job);
});
// When the client closes the pipe, finish the answers still in flight, then exit.
lines.on('close', async () => { await Promise.allSettled([...pending]); process.exit(0); });
