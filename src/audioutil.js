// Small audio helpers for the voice device: 16-bit little-endian mono PCM in Buffers.

export const MIC_RATE = 16000;   // what the device microphone sends
export const OUT_RATE = 24000;   // what the device speaker plays (speech and music)

export function rmsOf(pcm) {
  const count = pcm.length >> 1;
  if (!count) return 0;
  let sum = 0;
  for (let i = 0; i < count; i += 1) { const v = pcm.readInt16LE(i * 2); sum += v * v; }
  return Math.sqrt(sum / count);
}

// Cleans one spoken sentence from the microphone before speech-to-text: removes the DC offset the microphone has and raises
// a quiet recording to a good level (never more than 12 times, so a room of noise is not turned into a roar).
// Returns { pcm, rms, peak, silent, gain, ms }.
export function prepareMicAudio(pcm) {
  const count = pcm.length >> 1;
  if (!count) return { pcm: Buffer.alloc(0), rms: 0, peak: 0, silent: true, gain: 1, ms: 0 };
  let sum = 0;
  for (let i = 0; i < count; i += 1) sum += pcm.readInt16LE(i * 2);
  const mean = sum / count;
  let peak = 0; let square = 0;
  for (let i = 0; i < count; i += 1) {
    const v = pcm.readInt16LE(i * 2) - mean;
    const a = Math.abs(v);
    if (a > peak) peak = a;
    square += v * v;
  }
  const rms = Math.sqrt(square / count);
  const ms = Math.round((count / MIC_RATE) * 1000);
  const silent = rms < 12 || peak < 60;
  let gain = 1;
  if (!silent && peak < 22000) gain = Math.min(12, 26000 / peak);
  const out = Buffer.alloc(count * 2);
  for (let i = 0; i < count; i += 1) {
    const v = Math.round((pcm.readInt16LE(i * 2) - mean) * gain);
    out.writeInt16LE(v > 32767 ? 32767 : v < -32768 ? -32768 : v, i * 2);
  }
  return { pcm: out, rms: Math.round(rms * gain), peak: Math.round(peak * gain), silent, gain: Math.round(gain * 100) / 100, ms };
}

// A silent or very short recording is not worth sending to the speech service.
export function isWorthTranscribing(info) {
  return !info.silent && info.ms >= 350;
}

// Splits a Buffer into pieces of at most `size` bytes, each holding whole 16-bit samples.
export function* slices(buffer, size = 4096) {
  const step = Math.max(2, size - (size % 2));
  for (let at = 0; at < buffer.length; at += step) yield buffer.subarray(at, Math.min(buffer.length, at + step));
}

// Linear resampler (used only for the offline voice, which has its own sample rate).
export function resampleLinear(pcm, from, to) {
  if (from === to) return pcm;
  const count = pcm.length >> 1;
  const outCount = Math.max(0, Math.floor((count * to) / from));
  const out = Buffer.alloc(outCount * 2);
  for (let i = 0; i < outCount; i += 1) {
    const pos = (i * from) / to;
    const a = Math.floor(pos);
    const b = Math.min(count - 1, a + 1);
    const frac = pos - a;
    const v = pcm.readInt16LE(a * 2) * (1 - frac) + pcm.readInt16LE(b * 2) * frac;
    out.writeInt16LE(Math.round(v), i * 2);
  }
  return out;
}

// A sine tone, for tests and for the "test sound" button.
export function sineTone({ rate = OUT_RATE, freq = 880, ms = 300, amplitude = 0.4 } = {}) {
  const count = Math.round((rate * ms) / 1000);
  const out = Buffer.alloc(count * 2);
  const fade = Math.min(count >> 1, Math.round(rate * 0.01));
  for (let i = 0; i < count; i += 1) {
    const edge = Math.min(1, i / fade, (count - 1 - i) / fade);
    out.writeInt16LE(Math.round(Math.sin((2 * Math.PI * freq * i) / rate) * amplitude * 32767 * edge), i * 2);
  }
  return out;
}
