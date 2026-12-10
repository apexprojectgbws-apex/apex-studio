// A small WebSocket toolkit (RFC 6455) with no dependencies: frame encoder/decoder shared by the client below (used for the
// speech service) and by the device server (src/wsserver.js). Works on every Node version APEX supports (Node 20 has no built-in
// WebSocket client). Text and binary messages, ping/pong, fragmentation, close.
import net from 'node:net';
import tls from 'node:tls';
import crypto from 'node:crypto';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
export const OP = { CONT: 0, TEXT: 1, BINARY: 2, CLOSE: 8, PING: 9, PONG: 10 };

// One frame. Frames sent by a client must be masked (mask = true); the test server sends unmasked ones.
export function encodeFrame(opcode, payload = Buffer.alloc(0), mask = true) {
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload), 'utf8');
  const length = body.length;
  const head = [0x80 | opcode];
  const maskBit = mask ? 0x80 : 0;
  if (length < 126) head.push(maskBit | length);
  else if (length < 65536) head.push(maskBit | 126, length >> 8, length & 255);
  else { head.push(maskBit | 127); const big = Buffer.alloc(8); big.writeBigUInt64BE(BigInt(length)); head.push(...big); }
  if (!mask) return Buffer.concat([Buffer.from(head), body]);
  const key = crypto.randomBytes(4);
  const masked = Buffer.alloc(length);
  for (let i = 0; i < length; i += 1) masked[i] = body[i] ^ key[i % 4];
  return Buffer.concat([Buffer.from(head), key, masked]);
}

// Turns a stream of bytes into whole messages. onMessage(opcode, buffer) gets text/binary messages (fragments joined),
// onControl(opcode, buffer) gets ping / pong / close.
export class FrameParser {
  constructor({ onMessage, onControl, maxBytes = 4 * 1024 * 1024 }) {
    this.buffer = Buffer.alloc(0);
    this.onMessage = onMessage; this.onControl = onControl; this.maxBytes = maxBytes;
    this.fragments = []; this.fragmentSize = 0; this.fragmentOp = 0;
  }
  push(chunk) {
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;
    for (;;) {
      const buf = this.buffer;
      if (buf.length < 2) return;
      const fin = Boolean(buf[0] & 0x80);
      const opcode = buf[0] & 0x0f;
      const masked = Boolean(buf[1] & 0x80);
      let length = buf[1] & 0x7f;
      let offset = 2;
      if (length === 126) { if (buf.length < 4) return; length = buf.readUInt16BE(2); offset = 4; }
      else if (length === 127) {
        if (buf.length < 10) return;
        const big = buf.readBigUInt64BE(2);
        if (big > BigInt(this.maxBytes)) throw new Error('message too large');
        length = Number(big); offset = 10;
      }
      if (length > this.maxBytes) throw new Error('message too large');
      const total = offset + (masked ? 4 : 0) + length;
      if (buf.length < total) return;
      let payload = buf.subarray(offset + (masked ? 4 : 0), total);
      if (masked) {
        const key = buf.subarray(offset, offset + 4);
        const plain = Buffer.alloc(length);
        for (let i = 0; i < length; i += 1) plain[i] = payload[i] ^ key[i % 4];
        payload = plain;
      } else payload = Buffer.from(payload);
      this.buffer = buf.subarray(total);
      if (opcode >= 8) { this.onControl(opcode, payload); continue; }
      if (opcode === OP.TEXT || opcode === OP.BINARY) { this.fragments = []; this.fragmentSize = 0; this.fragmentOp = opcode; }
      this.fragments.push(payload); this.fragmentSize += payload.length;
      if (this.fragmentSize > this.maxBytes) throw new Error('message too large');
      if (fin) {
        const whole = Buffer.concat(this.fragments);
        this.fragments = []; this.fragmentSize = 0;
        this.onMessage(this.fragmentOp, whole);
      }
    }
  }
}

// Opens ws:// or wss://. Resolves with { send(text), sendBinary(buffer), ping(), close(), terminate() } once the handshake is done.
// handlers: onMessage(text), onBinary(buffer), onPong(), onClose(reason)
// A refused handshake rejects with an Error that also carries .status (HTTP status) and .headers (lower-case names).
export function openWebSocket(urlString, { headers = {}, timeoutMs = 10000, handlers = {} } = {}) {
  return new Promise((resolve, reject) => {
    let url;
    try { url = new URL(urlString); } catch { reject(new Error('The address is not valid.')); return; }
    if (url.protocol !== 'ws:' && url.protocol !== 'wss:') { reject(new Error('The address must start with wss:// or ws://')); return; }
    const secure = url.protocol === 'wss:';
    const port = Number(url.port) || (secure ? 443 : 80);
    const key = crypto.randomBytes(16).toString('base64');
    let settled = false;
    let closed = false;
    let opened = false;
    let handshake = Buffer.alloc(0);
    let parser = null;
    let socket;
    const finish = (error) => {
      if (settled) return; settled = true; clearTimeout(timer);
      if (error) { try { socket.destroy(); } catch { /* ignore */ } reject(error); }
    };
    const refuse = (message, status, headers) => finish(Object.assign(new Error(message), { status: Number(status) || 0, headers: headers || {} }));
    const timer = setTimeout(() => finish(new Error('The connection timed out.')), timeoutMs);
    const onClose = (reason) => {
      if (closed) return; closed = true;
      // A failure before the handshake finished is reported by the promise only, never twice.
      if (!opened) finish(new Error(reason || 'The connection closed during the handshake.'));
      else handlers.onClose?.(reason || 'closed');
    };
    const connectOptions = { host: url.hostname.replace(/^\[|\]$/g, ''), port };
    socket = secure ? tls.connect({ ...connectOptions, servername: net.isIP(url.hostname) ? undefined : url.hostname }) : net.connect(connectOptions);
    socket.setNoDelay(true);
    socket.setKeepAlive(true, 30000);
    const api = {
      send(text) { if (closed) throw new Error('not connected'); socket.write(encodeFrame(OP.TEXT, Buffer.from(String(text), 'utf8'))); },
      sendBinary(data) { if (closed) throw new Error('not connected'); socket.write(encodeFrame(OP.BINARY, Buffer.from(data))); },
      ping() { if (!closed) socket.write(encodeFrame(OP.PING, Buffer.alloc(0))); },
      close() { if (closed) return; try { socket.write(encodeFrame(OP.CLOSE, Buffer.from([0x03, 0xe8]))); } catch { /* ignore */ } setTimeout(() => socket.destroy(), 500).unref(); },
      terminate() { socket.destroy(); },
    };
    const sendRequest = () => {
      const lines = [
        `GET ${url.pathname || '/'}${url.search || ''} HTTP/1.1`, `Host: ${url.host}`, 'Upgrade: websocket', 'Connection: Upgrade',
        `Sec-WebSocket-Key: ${key}`, 'Sec-WebSocket-Version: 13', 'User-Agent: APEX-Studio',
        ...Object.entries(headers).map(([name, value]) => `${name}: ${String(value).replace(/[\r\n]/g, ' ')}`), '', '',
      ];
      socket.write(lines.join('\r\n'));
    };
    socket.once(secure ? 'secureConnect' : 'connect', sendRequest);
    socket.on('data', (chunk) => {
      try {
        if (!parser) {
          handshake = Buffer.concat([handshake, chunk]);
          const end = handshake.indexOf('\r\n\r\n');
          if (end < 0) { if (handshake.length > 16384) finish(new Error('The server answered with something that is not a WebSocket.')); return; }
          const head = handshake.subarray(0, end).toString('latin1').split('\r\n');
          const status = /^HTTP\/1\.[01] (\d{3})/.exec(head[0] || '')?.[1];
          const fields = Object.fromEntries(head.slice(1).map((line) => { const at = line.indexOf(':'); return [line.slice(0, at).trim().toLowerCase(), line.slice(at + 1).trim()]; }));
          if (status !== '101') { refuse(status === '401' || status === '403' ? `The server refused the connection (HTTP ${status}).` : `The server answered HTTP ${status || '?'} instead of opening a WebSocket.`, status, fields); return; }
          const expected = crypto.createHash('sha1').update(key + GUID).digest('base64');
          if (fields['sec-websocket-accept'] !== expected) { finish(new Error('The server did not complete the WebSocket handshake correctly.')); return; }
          parser = new FrameParser({
            onMessage: (opcode, data) => { if (opcode === OP.TEXT) handlers.onMessage?.(data.toString('utf8')); else handlers.onBinary?.(data); },
            onControl: (opcode, data) => {
              if (opcode === OP.PING) socket.write(encodeFrame(OP.PONG, data));
              else if (opcode === OP.PONG) handlers.onPong?.();
              else if (opcode === OP.CLOSE) { try { socket.write(encodeFrame(OP.CLOSE, data.subarray(0, 2))); } catch { /* ignore */ } socket.end(); }
            },
          });
          settled = true; opened = true; clearTimeout(timer);
          resolve(api);
          const rest = handshake.subarray(end + 4);
          if (rest.length) parser.push(rest);
          return;
        }
        parser.push(chunk);
      } catch (error) { onClose(error.message); socket.destroy(); }
    });
    socket.on('error', (error) => onClose(error.code === 'ENOTFOUND' ? 'The address could not be found (check the internet connection).' : (error.code === 'ECONNREFUSED' ? 'The connection was refused.' : (error.message || 'connection error'))));
    socket.on('close', () => onClose('The connection was closed.'));
  });
}
