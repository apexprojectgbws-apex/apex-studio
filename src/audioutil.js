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

// ---- Noise handling ---------------------------------------------------------------------------------------------------------
// In a loud room (an exhibition hall) the microphone hears the crowd as well as the speaker. Before speech-to-text we:
//  1. remove the DC offset and the low rumble (fans, footsteps, stage thumps) with a 2-stage 150 Hz high-pass filter,
//  2. measure the steady background level (the quietest 20 % of 20 ms frames) and find where the voice really is,
//  3. cut the clip down to that part (with a generous margin) so Whisper does not "read" the noise before and after,
//  4. raise the voice, not the background, to a good level (never more than 12 times).
// Set APEX_NOISE_FILTER=false to turn steps 1-3 off (the old behaviour: only DC removal and level).
const FRAME = 320; // 20 ms at 16 kHz
const noiseFilterOn = () => String(process.env.APEX_NOISE_FILTER ?? '').trim().toLowerCase() !== 'false';

// One-pole high-pass, applied twice (12 dB per octave). Works on Float64Array.
function highPass(samples, cutoff = 150, rate = MIC_RATE) {
  const rc = 1 / (2 * Math.PI * cutoff);
  const dt = 1 / rate;
  const alpha = rc / (rc + dt);
  for (let pass = 0; pass < 2; pass += 1) {
    let prevIn = samples[0]; let prevOut = 0;
    for (let i = 0; i < samples.length; i += 1) {
      const x = samples[i];
      const y = alpha * (prevOut + x - prevIn);
      prevIn = x; prevOut = y; samples[i] = y;
    }
  }
  return samples;
}

// Where is the voice? Returns { start, end, floor, level, snr } in samples, or null when there is no clear voice
// (very short clip, or the whole clip is the same level, which is steady noise or one long sound).
export function findSpeech(samples) {
  const frames = Math.floor(samples.length / FRAME);
  if (frames < 12) return null;
  const energy = new Float64Array(frames);
  for (let f = 0; f < frames; f += 1) {
    let sum = 0;
    for (let i = f * FRAME; i < (f + 1) * FRAME; i += 1) sum += samples[i] * samples[i];
    energy[f] = Math.sqrt(sum / FRAME);
  }
  const sorted = Array.from(energy).sort((a, b) => a - b);
  const floor = Math.max(1, sorted[Math.floor(frames * 0.2)]);
  const level = sorted[Math.floor(frames * 0.92)];
  const snr = level / floor;
  if (snr < 2) return null; // no part of the clip stands out from the rest
  const threshold = floor + (level - floor) * 0.22;
  let first = -1; let last = -1; let run = 0;
  for (let f = 0; f < frames; f += 1) {
    if (energy[f] > threshold) {
      run += 1;
      if (run >= 3) { if (first < 0) first = f - 2; last = f; }
    } else run = 0;
  }
  if (first < 0) return null;
  const pad = 15; // 300 ms of margin so soft word starts and ends are never cut
  const start = Math.max(0, (first - pad) * FRAME);
  const end = Math.min(samples.length, (last + 1 + pad + 5) * FRAME);
  return { start, end, floor, level, snr };
}

// Cleans one spoken sentence from the microphone before speech-to-text (see "Noise handling" above).
// Returns { pcm, rms, peak, silent, gain, ms, snr, trimmedMs }.
export function prepareMicAudio(pcm) {
  const count = pcm.length >> 1;
  if (!count) return { pcm: Buffer.alloc(0), rms: 0, peak: 0, silent: true, gain: 1, ms: 0, snr: 0, trimmedMs: 0, floor: 0, noisy: false };
  let sum = 0;
  for (let i = 0; i < count; i += 1) sum += pcm.readInt16LE(i * 2);
  const mean = sum / count;
  let samples = new Float64Array(count);
  for (let i = 0; i < count; i += 1) samples[i] = pcm.readInt16LE(i * 2) - mean;
  const ms = Math.round((count / MIC_RATE) * 1000);
  const filter = noiseFilterOn();
  let snr = 0; let trimmedMs = 0; let floor = 0;
  if (filter) {
    // Only the high-pass result is used for speech finding and for the output; the original is kept if the filter ate the voice.
    const filtered = highPass(Float64Array.from(samples));
    const found = findSpeech(filtered);
    if (found) {
      snr = Math.round(found.snr * 10) / 10; floor = Math.round(found.floor);
      const kept = found.end - found.start;
      // Never cut a clip below 0.4 s, and only cut when it really saves something (at least 0.3 s).
      if (kept >= MIC_RATE * 0.4 && samples.length - kept >= MIC_RATE * 0.3) { samples = filtered.subarray(found.start, found.end); trimmedMs = Math.round(((count - kept) / MIC_RATE) * 1000); }
      else samples = filtered;
    } else samples = filtered;
  }
  const n = samples.length;
  let peak = 0; let square = 0;
  for (let i = 0; i < n; i += 1) { const a = Math.abs(samples[i]); if (a > peak) peak = a; square += samples[i] * samples[i]; }
  const rms = Math.sqrt(square / n);
  const silent = rms < 12 || peak < 60;
  let gain = 1;
  if (!silent && peak < 22000) gain = Math.min(12, 26000 / peak);
  const out = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i += 1) {
    const v = Math.round(samples[i] * gain);
    out.writeInt16LE(v > 32767 ? 32767 : v < -32768 ? -32768 : v, i * 2);
  }
  return { pcm: out, rms: Math.round(rms * gain), peak: Math.round(peak * gain), silent, gain: Math.round(gain * 100) / 100, ms: Math.round((n / MIC_RATE) * 1000), snr, trimmedMs, floor, noisy: floor > 400 || (filter && snr === 0 && ms > 1500) };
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
