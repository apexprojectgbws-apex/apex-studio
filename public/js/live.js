// APEX live voice mode: a hands-free conversation.
// The microphone stays open while the blurred overlay is showing. A small voice-activity detector
// notices when you start and stop talking, the clip is transcribed on the server, APEX answers,
// speaks the answer, and then goes straight back to listening. No mic button clicks in between.
import { createOrb } from './live-orb.js?v=172';

const PREROLL_MS = 450;       // audio kept from just before speech was noticed, so the first word is not clipped
const BARGE_PREROLL_MS = 1400; // audio kept while APEX is talking, so an interruption keeps its first words
const START_MS = 90;          // how long the voice must be above the threshold before a phrase starts
const BARGE_MS = 320;         // ...and while APEX is talking (so a cough or an echo does not interrupt it)
const SILENCE_MS = 760;      // quiet this long = you finished talking
const TAIL_MS = 300;          // silence kept at the end of a clip
const MIN_VOICED_MS = 260;    // clips with less speech than this are thrown away (clicks, bumps)
const MIN_PEAK = 0.03;        // ...and clips that never got this loud
const MAX_UTTER_MS = 30000;   // a single phrase is cut after 30 seconds
const CALIBRATE_MS = 850;     // measure the room's background noise first
const TARGET_RATE = 16000;
const SORRY_LINE = 'Sorry, I could not do that. Please try again.';

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
const ICON_MIC = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"/></svg>';
const ICON_MIC_OFF = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 9.3V6a3 3 0 0 0-5.9-.8M9 9v2a3 3 0 0 0 4.6 2.5"/><path d="M5.5 11.5a6.5 6.5 0 0 0 10.2 5.3M18.5 11.5a6.4 6.4 0 0 1-.4 2.2M12 18v3M3 3l18 18"/></svg>';
const ICON_END = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';

// Turn recorded frames into a 16 kHz mono 16-bit WAV file (what the speech-to-text service needs).
export function encodeWav(frames, inRate) {
  let total = 0;
  for (const item of frames) total += item.buf.length;
  const pcm = new Float32Array(total);
  let offset = 0;
  for (const item of frames) { pcm.set(item.buf, offset); offset += item.buf.length; }
  const ratio = inRate / TARGET_RATE;
  const down = ratio > 1;
  const outRate = down ? TARGET_RATE : Math.round(inRate);
  const outLen = down ? Math.floor(total / ratio) : total;
  const out = new Int16Array(outLen);
  for (let i = 0; i < outLen; i += 1) {
    let from = i; let to = i + 1;
    if (down) { from = Math.floor(i * ratio); to = Math.min(total, Math.max(from + 1, Math.floor((i + 1) * ratio))); }
    let sum = 0;
    for (let k = from; k < to; k += 1) sum += pcm[k];
    const value = clamp(sum / (to - from), -1, 1);
    out[i] = value < 0 ? Math.round(value * 0x8000) : Math.round(value * 0x7fff);
  }
  const header = new ArrayBuffer(44);
  const view = new DataView(header);
  const text = (pos, str) => { for (let i = 0; i < str.length; i += 1) view.setUint8(pos + i, str.charCodeAt(i)); };
  text(0, 'RIFF'); view.setUint32(4, 36 + out.length * 2, true); text(8, 'WAVE'); text(12, 'fmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, outRate, true); view.setUint32(28, outRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  text(36, 'data'); view.setUint32(40, out.length * 2, true);
  return new Blob([header, out], { type: 'audio/wav' });
}

export function initLive(deps) {
  const { api, notifyToast, speechText, makeUtterance, getLang, setLang, runTurn } = deps;
  let s = null; // the running session, or null when live mode is closed
  let overlay = null;
  let els = {};
  let orb = null;

  const STATUS = {
    starting: 'Allow the microphone to begin…',
    listening: 'Listening',
    hearing: 'Hearing you…',
    transcribing: 'Thinking…',
    thinking: 'Thinking…',
    speaking: 'Speaking · talk or tap to interrupt',
  };

  function isActive() { return Boolean(s && s.active); }

  function setPhase(phase) {
    if (!s) return;
    s.phase = phase;
    if (!overlay) return;
    overlay.dataset.phase = phase;
    els.status.textContent = s.muted && (phase === 'listening' || phase === 'hearing') ? 'Mic muted · tap the mic to talk' : STATUS[phase] || '';
    orb?.setState(phase === 'transcribing' || phase === 'thinking' ? 'thinking' : phase === 'listening' ? 'idle' : 'active');
    orb?.setDim(s.muted && (phase === 'listening' || phase === 'hearing'));
  }
  function setUser(text) { if (els.user) { els.user.textContent = text ? `You: ${text}` : ''; } }
  function setApex(text) { if (els.apex) { els.apex.textContent = text || ''; els.apex.scrollTop = 0; } }
  function syncLanguageButtons() {
    if (!els.languages) return;
    const current = getLang() || 'auto';
    for (const button of els.languages.querySelectorAll('[data-lang]')) {
      const active = button.dataset.lang === current;
      button.classList.toggle('is-selected', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
  }

  // ---- sound level shown by the sphere: your voice while you talk, APEX's voice while it talks ----
  function levelNow() {
    if (!s) return 0;
    if (s.phase === 'speaking') {
      if (s.play && s.outAnalyser) {
        s.outAnalyser.getFloatTimeDomainData(s.outBuf);
        let sum = 0;
        for (let i = 0; i < s.outBuf.length; i += 1) sum += s.outBuf[i] * s.outBuf[i];
        const rms = Math.sqrt(sum / s.outBuf.length);
        const box = els.apex;
        if (box && s.play.dur > 0 && box.scrollHeight > box.clientHeight + 2) {
          const progress = clamp((s.ctx.currentTime - s.play.start) / s.play.dur, 0, 1);
          box.scrollTop = (box.scrollHeight - box.clientHeight) * progress;
        }
        return clamp(Math.pow(rms / 0.18, 0.7), 0, 1);
      }
      if (s.synth) return 0.3 + 0.35 * Math.abs(Math.sin(performance.now() / 120)) * (0.6 + 0.4 * Math.sin(performance.now() / 530));
      return 0;
    }
    if (s.muted || s.phase === 'transcribing' || s.phase === 'thinking') return 0;
    return clamp(Math.pow(Math.max(0, s.rms - s.floor * 1.5) / 0.12, 0.7), 0, 1);
  }

  // ---- listening: voice activity detection on the open microphone ----
  function resetVad() {
    if (!s) return;
    s.speechActive = false; s.utter = []; s.run = 0; s.ring = []; s.ringMs = 0;
  }

  function onFrame(buf) {
    if (!s || !s.active || !buf || !buf.length) return;
    const ms = (buf.length / s.ctx.sampleRate) * 1000;
    s.t += ms;
    let sum = 0;
    for (let i = 0; i < buf.length; i += 1) sum += buf[i] * buf[i];
    const rms = Math.sqrt(sum / buf.length);
    s.rms = rms;

    const listens = s.phase === 'listening' || s.phase === 'hearing' || s.phase === 'speaking';
    if (s.muted || !listens || performance.now() < s.ignoreUntil) { resetVad(); return; }

    const item = { buf, ms };
    s.ring.push(item); s.ringMs += ms;
    const keepMs = s.phase === 'speaking' ? BARGE_PREROLL_MS : PREROLL_MS; // longer while APEX talks: noticing an interruption takes a moment
    while (s.ring.length > 1 && s.ringMs - s.ring[0].ms >= keepMs) s.ringMs -= s.ring.shift().ms;

    const speaking = s.phase === 'speaking';
    if (!s.calibrated) {
      s.calSum += rms * ms; s.calMs += ms;
      if (s.calMs >= CALIBRATE_MS) { s.floor = clamp(s.calSum / s.calMs, 0.002, 0.03); s.calibrated = true; }
      return;
    }
    const startThr = clamp(s.floor * 2.35 + 0.004, 0.012, 0.085);
    const thr = speaking ? Math.max(startThr * 1.8, 0.045) : startThr;
    const endThr = thr * 0.6;
    const need = speaking ? BARGE_MS : START_MS;

    if (!s.speechActive) {
      if (rms > thr) s.run += ms;
      else {
        s.run = Math.max(0, s.run - ms * 0.75); // leaky: the short dips between syllables do not reset the count
        if (!speaking) s.floor = clamp(rms < s.floor ? s.floor * 0.8 + rms * 0.2 : s.floor * 0.998 + rms * 0.002, 0.002, 0.04);
      }
      if (s.run >= need) beginUtterance(speaking);
      return;
    }

    s.utter.push(item); s.uMs += ms;
    s.peak = Math.max(s.peak, rms);
    if (rms > endThr) { s.lastVoiceT = s.t; s.lastVoiceIdx = s.utter.length - 1; s.voicedMs += ms; }
    if (s.t - s.lastVoiceT >= SILENCE_MS || s.uMs >= MAX_UTTER_MS) finishUtterance();
  }

  function beginUtterance(fromBarge) {
    s.speechActive = true;
    s.utter = s.ring.slice();
    s.uMs = s.utter.reduce((total, item) => total + item.ms, 0);
    s.peak = s.utter.reduce((top, item) => {
      let sq = 0; for (let i = 0; i < item.buf.length; i += 1) sq += item.buf[i] * item.buf[i];
      return Math.max(top, Math.sqrt(sq / item.buf.length));
    }, 0);
    s.lastVoiceT = s.t; s.lastVoiceIdx = s.utter.length - 1; s.voicedMs = s.run; s.run = 0;
    if (fromBarge) { s.turn += 1; stopPlayback(s); }
    setPhase('hearing');
  }

  function finishUtterance() {
    const avg = s.uMs / Math.max(1, s.utter.length);
    const keep = Math.min(s.utter.length, s.lastVoiceIdx + 1 + Math.ceil(TAIL_MS / Math.max(1, avg)));
    const frames = s.utter.slice(0, keep);
    const good = s.voicedMs >= MIN_VOICED_MS && s.peak >= MIN_PEAK;
    resetVad();
    if (!good) { setPhase('listening'); return; }
    void processUtterance(frames);
  }

  function backToListening(session) {
    if (s !== session || !session.active) return;
    session.ignoreUntil = performance.now() + 350;
    resetVad();
    setPhase('listening');
  }

  // ---- one turn: transcribe -> ask APEX -> speak ----
  async function processUtterance(frames) {
    const session = s;
    const my = ++session.turn;
    const alive = () => s === session && session.active && session.turn === my;
    setPhase('transcribing');
    let text = '';
    try {
      const result = await api.transcribe(encodeWav(frames, session.ctx.sampleRate), getLang());
      text = String(result?.text || '').trim();
    } catch (error) {
      if (!alive()) return;
      notifyToast(error?.message || 'Voice transcription failed.', 'error', 5000);
      backToListening(session);
      return;
    }
    if (!alive()) return;
    if (!text) { backToListening(session); return; }
    setUser(text); setApex('');
    setPhase('thinking');
    let result;
    try { result = await runTurn(text, getLang() || 'auto'); } catch { result = { text: '', error: true }; }
    if (!alive()) return;
    const failed = !result || result.error || !result.text;
    const reply = failed ? SORRY_LINE : String(result.text);
    setApex(reply);
    await speak(session, my, reply);
    if (!alive()) return;
    backToListening(session);
  }

  // ---- speaking: Piper audio through the Web Audio graph (so the sphere can follow it), browser voice as backup ----
  function decode(ctx, data) {
    return new Promise((resolve, reject) => {
      const promise = ctx.decodeAudioData(data, resolve, reject);
      if (promise && promise.catch) promise.catch(reject);
    });
  }
  function stopPlayback(session) {
    if (!session) return;
    if (session.play) {
      const play = session.play; session.play = null;
      try { play.src.onended = null; play.src.stop(); } catch { /* already stopped */ }
      play.resolve();
    }
    if (session.synth) {
      session.synth = false;
      try { window.speechSynthesis?.cancel(); } catch { /* not available */ }
      if (session.synthResolve) { const done = session.synthResolve; session.synthResolve = null; done(); }
    }
  }
  function speechSentences(text) {
    const parts = String(text || '').match(/[^.!?।॥]+[.!?।॥]?/gu) || [String(text || '')];
    return parts.map((part) => part.trim()).filter(Boolean);
  }
  async function playBuffer(session, buffer, alive) {
    if (!buffer || !alive()) return;
    setPhase('speaking');
    await new Promise((resolve) => {
      const src = session.ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(session.outAnalyser);
      session.play = { src, start: session.ctx.currentTime, dur: buffer.duration, resolve };
      src.onended = () => { if (session.play && session.play.src === src) session.play = null; resolve(); };
      try { src.start(); } catch { session.play = null; resolve(); }
    });
  }
  async function speak(session, my, text) {
    const alive = () => s === session && session.active && session.turn === my;
    const clean = speechText(text);
    if (!clean) return;
    const sentences = speechSentences(clean);
    if (!sentences.length) return;
    let pending = null;
    for (let index = 0; index < sentences.length; index += 1) {
      if (!alive()) return;
      let buffer = null;
      try {
        const blob = await (pending || api.speak(sentences[index]));
        pending = null;
        if (!alive()) return;
        buffer = await decode(session.ctx, await blob.arrayBuffer());
      } catch { buffer = null; }
      if (!alive()) return;
      if (index + 1 < sentences.length) pending = api.speak(sentences[index + 1]);
      if (buffer) await playBuffer(session, buffer, alive);
      else {
        const utterance = makeUtterance(sentences[index]);
        if (!utterance || !window.speechSynthesis) continue;
        setPhase('speaking');
        session.synth = true;
        await new Promise((resolve) => {
          session.synthResolve = resolve;
          utterance.onend = () => resolve();
          utterance.onerror = () => resolve();
          try { window.speechSynthesis.cancel(); window.speechSynthesis.speak(utterance); } catch { resolve(); }
        });
        session.synth = false; session.synthResolve = null;
      }
    }
  }

  function interrupt() {
    if (!s || s.phase !== 'speaking') return;
    s.turn += 1;
    stopPlayback(s);
    backToListening(s);
  }

  // ---- overlay ----
  function build() {
    overlay = document.createElement('div');
    overlay.className = 'apex-live';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'Live voice conversation with APEX');
    overlay.dataset.phase = 'starting';
    overlay.innerHTML = `
      <div class="apex-live-top"><span class="apex-live-eyebrow">APEX / LIVE VOICE</span><span class="apex-live-status" role="status" aria-live="polite"></span></div>
      <div class="apex-live-stage"><canvas class="apex-live-orb" aria-hidden="true"></canvas></div>
      <div class="apex-live-bottom">
        <div class="apex-live-captions" aria-live="polite"><p class="cap-user"></p><p class="cap-apex"></p></div>
        <div class="apex-live-controls">
          <button type="button" class="apex-live-btn" data-live="mute" aria-pressed="false" aria-label="Mute microphone" title="Mute microphone">${ICON_MIC}</button>
          <button type="button" class="apex-live-btn apex-live-end" data-live="end" aria-label="End live conversation" title="End live conversation (Esc)">${ICON_END}<span>End</span></button>
        </div>
        <p class="apex-live-hint">Just talk. I answer when you pause. Talk over me to interrupt.</p>
      </div>`;
    document.body.appendChild(overlay);
    els = {
      status: overlay.querySelector('.apex-live-status'),
      user: overlay.querySelector('.cap-user'),
      apex: overlay.querySelector('.cap-apex'),
      mute: overlay.querySelector('[data-live="mute"]'),
      languages: overlay.querySelector('.apex-live-languages'),
      end: overlay.querySelector('[data-live="end"]'),
      stage: overlay.querySelector('.apex-live-stage'),
      canvas: overlay.querySelector('canvas'),
    };
    els.mute.addEventListener('click', toggleMute);
    els.languages.addEventListener('click', (event) => {
      const button = event.target.closest('[data-lang]');
      if (!button) return;
      setLang(button.dataset.lang === 'auto' ? '' : button.dataset.lang);
      syncLanguageButtons();
      notifyToast(`Live speech language: ${button.textContent.trim()}.`, 'success', 1800);
    });
    syncLanguageButtons();
    els.end.addEventListener('click', close);
    els.stage.addEventListener('click', interrupt);
    orb = createOrb(els.canvas, { getLevel: levelNow });
    document.body.classList.add('apex-live-open');
    document.getElementById('appShell')?.setAttribute('inert', '');
    void overlay.offsetWidth;
    overlay.classList.add('is-open');
    orb.start();
    els.end.focus({ preventScroll: true });
  }

  function toggleMute() {
    if (!s) return;
    s.muted = !s.muted;
    const track = s.stream?.getAudioTracks?.()[0];
    if (track) track.enabled = !s.muted;
    resetVad();
    if (els.mute) {
      els.mute.innerHTML = s.muted ? ICON_MIC_OFF : ICON_MIC;
      els.mute.setAttribute('aria-pressed', s.muted ? 'true' : 'false');
      const label = s.muted ? 'Unmute microphone' : 'Mute microphone';
      els.mute.setAttribute('aria-label', label); els.mute.title = label;
      els.mute.classList.toggle('is-off', s.muted);
    }
    if (s.phase === 'hearing') s.phase = 'listening';
    setPhase(s.phase);
  }

  function onKey(event) {
    if (!s) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); return; }
    if (event.key === 'Tab' && overlay) {
      const items = [els.mute, els.end].filter(Boolean);
      if (!items.length) return;
      const index = items.indexOf(document.activeElement);
      event.preventDefault();
      const next = event.shiftKey ? (index <= 0 ? items.length - 1 : index - 1) : (index === items.length - 1 ? 0 : index + 1);
      items[next].focus();
    }
  }
  function onVisible() {
    if (s && s.ctx && s.ctx.state === 'suspended' && !document.hidden) s.ctx.resume().catch(() => {});
  }

  async function open() {
    if (s) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!navigator.mediaDevices?.getUserMedia || !AudioCtx || !window.isSecureContext) {
      notifyToast('Live voice needs a modern browser opened on https or localhost.', 'error', 6000);
      return;
    }
    let ctx;
    try { ctx = new AudioCtx({ latencyHint: 'interactive' }); } catch { try { ctx = new AudioCtx(); } catch { ctx = null; } }
    if (!ctx) { notifyToast('This browser cannot process audio.', 'error', 5000); return; }
    try { void ctx.resume(); } catch { /* resumed after the first sound */ }

    const mine = {
      active: true, phase: 'starting', ctx, stream: null, node: null, source: null, sink: null, outAnalyser: null, outBuf: null,
      muted: false, rms: 0, floor: 0.006, calibrated: false, calSum: 0, calMs: 0, t: 0,
      ring: [], ringMs: 0, utter: [], uMs: 0, run: 0, speechActive: false, peak: 0, voicedMs: 0, lastVoiceT: 0, lastVoiceIdx: 0,
      turn: 0, ignoreUntil: 0, play: null, synth: false, synthResolve: null,
    };
    s = mine;
    build();
    setPhase('starting');
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('visibilitychange', onVisible);

    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch (error) {
      if (s === mine) close();
      const name = error?.name || '';
      if (name === 'NotAllowedError' || name === 'SecurityError') notifyToast('Microphone is blocked. Click the lock icon in the address bar, allow Microphone, then try again.', 'error', 7000);
      else if (name === 'NotFoundError' || name === 'OverconstrainedError') notifyToast('No microphone was found. Plug one in and try again.', 'error', 5500);
      else if (name === 'NotReadableError') notifyToast('The microphone is being used by another app. Close it and try again.', 'error', 6000);
      else notifyToast('Could not start the microphone. Try again.', 'error', 4500);
      return;
    }
    if (s !== mine) { stream.getTracks().forEach((track) => track.stop()); return; }
    mine.stream = stream;
    const track = stream.getAudioTracks()[0];
    if (track) track.onended = () => { if (s === mine) { notifyToast('The microphone was disconnected. Live voice ended.', 'error', 5000); close(); } };

    try {
      mine.source = ctx.createMediaStreamSource(stream);
      mine.sink = ctx.createGain(); mine.sink.gain.value = 0; mine.sink.connect(ctx.destination);
      mine.outAnalyser = ctx.createAnalyser(); mine.outAnalyser.fftSize = 1024;
      mine.outBuf = new Float32Array(mine.outAnalyser.fftSize);
      mine.outAnalyser.connect(ctx.destination);
      let node = null;
      if (ctx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
        try {
          await ctx.audioWorklet.addModule(new URL('./live-worklet.js?v=172', import.meta.url).href);
          node = new AudioWorkletNode(ctx, 'apex-capture', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit' });
          node.port.onmessage = (event) => onFrame(event.data);
        } catch { node = null; }
      }
      if (!node) {
        node = ctx.createScriptProcessor(2048, 1, 1);
        node.onaudioprocess = (event) => onFrame(new Float32Array(event.inputBuffer.getChannelData(0)));
      }
      if (s !== mine) { try { node.disconnect(); } catch { /* closed */ } return; }
      mine.node = node;
      mine.source.connect(node);
      node.connect(mine.sink);
    } catch {
      if (s === mine) close();
      notifyToast('Could not start listening in this browser.', 'error', 5000);
      return;
    }
    if (s !== mine) return;
    setPhase('listening');
  }

  function close() {
    if (!s) return;
    const session = s;
    stopPlayback(session);
    try { window.speechSynthesis?.cancel(); } catch { /* not available */ }
    session.active = false;
    s = null;
    session.turn += 1;
    try { session.stream?.getTracks().forEach((track) => { track.onended = null; track.stop(); }); } catch { /* already stopped */ }
    try { if (session.node) { session.node.disconnect(); if (session.node.port) session.node.port.onmessage = null; if ('onaudioprocess' in session.node) session.node.onaudioprocess = null; } } catch { /* closed */ }
    try { session.source?.disconnect(); } catch { /* closed */ }
    try { void session.ctx.close(); } catch { /* closed */ }
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('visibilitychange', onVisible);
    const closing = overlay; const closingOrb = orb;
    overlay = null; orb = null; els = {};
    if (closing) {
      closing.classList.remove('is-open');
      window.setTimeout(() => { closingOrb?.destroy(); closing.remove(); }, 320);
    }
    document.body.classList.remove('apex-live-open');
    document.getElementById('appShell')?.removeAttribute('inert');
    document.getElementById('liveButton')?.focus({ preventScroll: true });
  }

  window.addEventListener('pagehide', close);
  return { open, close, isActive };
}
