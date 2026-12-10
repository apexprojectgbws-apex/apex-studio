// A small WebSocket SERVER (RFC 6455) with no dependencies. APEX voice devices (the ESP32 firmware) connect to it.
// It reuses the frame encoder / decoder of src/wsclient.js. Server frames are never masked, client frames always are.
//
//   server.on('upgrade', (request, socket, head) => { const ws = acceptWebSocket(request, socket, head, { onText, onBinary, onClose }); ... });
//
// The returned connection has: sendText(text), sendBinary(buffer) -> boolean (false = the network buffer is full, wait for drained()),
// drained() -> Promise, ping(), close(code), terminate(), isOpen, queuedBytes, remoteAddress.
import crypto from 'node:crypto';
import { FrameParser, encodeFrame, OP } from './wsclient.js';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const PING_EVERY_MS = 15000;
const DEAD_AFTER_MS = 50000;

function refuse(socket, status, message) {
  try {
    socket.end(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(message)}\r\n\r\n${message}`);
  } catch { socket.destroy(); }
  return null;
}

// Returns the connection, or null when the request is not a valid WebSocket upgrade (the socket is then answered and closed).
export function acceptWebSocket(request, socket, head, { onText, onBinary, onClose, onPong, maxBytes = 2 * 1024 * 1024 } = {}) {
  const key = String(request.headers['sec-websocket-key'] || '');
  const upgrade = String(request.headers.upgrade || '').toLowerCase();
  if (upgrade !== 'websocket' || !/^[A-Za-z0-9+/=]{16,40}$/.test(key)) return refuse(socket, 400, 'Bad WebSocket request');
  if (String(request.headers['sec-websocket-version'] || '') !== '13') return refuse(socket, 426, 'WebSocket version 13 is required');

  const accept = crypto.createHash('sha1').update(key + GUID).digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  socket.setNoDelay(true);
  socket.setKeepAlive(true, 30000);
  socket.setTimeout(0);

  let open = true;
  let lastHeard = Date.now();
  let closeSent = false;
  const waiters = [];
  const connection = {
    get isOpen() { return open; },
    get queuedBytes() { return socket.writableLength; },
    get remoteAddress() { return String(socket.remoteAddress || ''); },
    sendText(text) { if (!open) return false; return socket.write(encodeFrame(OP.TEXT, Buffer.from(String(text), 'utf8'), false)); },
    sendBinary(data) { if (!open) return false; return socket.write(encodeFrame(OP.BINARY, data, false)); },
    // Resolves when the network buffer has room again, or when the connection closes.
    drained() {
      if (!open || !socket.writableNeedDrain) return Promise.resolve();
      return new Promise((resolve) => { waiters.push(resolve); });
    },
    ping() { if (open) socket.write(encodeFrame(OP.PING, Buffer.alloc(0), false)); },
    close(code = 1000) {
      if (!open) return;
      if (!closeSent) { closeSent = true; try { socket.write(encodeFrame(OP.CLOSE, Buffer.from([code >> 8, code & 255]), false)); } catch { /* ignore */ } }
      setTimeout(() => socket.destroy(), 400).unref();
    },
    terminate() { socket.destroy(); },
  };

  const finish = (reason) => {
    if (!open) return;
    open = false;
    clearInterval(timer);
    while (waiters.length) waiters.shift()();
    try { onClose?.(reason || 'closed'); } catch (error) { console.error('[APEX] device close handler failed:', error.message); }
  };
  const timer = setInterval(() => {
    if (Date.now() - lastHeard > DEAD_AFTER_MS) { finish('no signal from the device'); socket.destroy(); return; }
    try { connection.ping(); } catch { /* the close handler runs */ }
  }, PING_EVERY_MS);
  timer.unref?.();

  const parser = new FrameParser({
    maxBytes,
    onMessage: (opcode, data) => {
      lastHeard = Date.now();
      try {
        if (opcode === OP.TEXT) onText?.(data.toString('utf8'));
        else onBinary?.(data);
      } catch (error) { console.error('[APEX] device message handler failed:', error.message); }
    },
    onControl: (opcode, data) => {
      lastHeard = Date.now();
      if (opcode === OP.PING) { try { socket.write(encodeFrame(OP.PONG, data, false)); } catch { /* ignore */ } }
      else if (opcode === OP.PONG) onPong?.();
      else if (opcode === OP.CLOSE) {
        if (!closeSent) { closeSent = true; try { socket.write(encodeFrame(OP.CLOSE, data.subarray(0, 2), false)); } catch { /* ignore */ } }
        socket.end();
      }
    },
  });
  const feed = (chunk) => {
    try { parser.push(chunk); } catch (error) { finish(error.message); socket.destroy(); }
  };
  socket.on('data', feed);
  socket.on('drain', () => { while (waiters.length) waiters.shift()(); });
  socket.on('error', (error) => finish(error.code === 'ECONNRESET' ? 'the device disconnected' : (error.message || 'connection error')));
  socket.on('close', () => finish('closed'));
  if (head && head.length) queueMicrotask(() => feed(head)); // after the caller has stored the returned connection
  return connection;
}
