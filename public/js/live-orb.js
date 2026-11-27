// APEX live voice: the particle sphere.
// A latitude/longitude lattice of soft round dots on a sphere (seen from the front, so the middle is a
// calm grid and the edge is a dense, bright, ragged band). The surface folds and ripples, loose dots
// drift off the edge, and a few bright "stars" twinkle inside. Louder sound = bigger ripples and a
// wilder edge. The globe turns slowly; while APEX thinks it swirls faster.
const BUCKETS = 8;

function makeSprite() {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const x = c.getContext('2d');
  const grad = x.createRadialGradient(16, 16, 0, 16, 16, 16);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.42, 'rgba(255,255,255,0.92)');
  grad.addColorStop(0.75, 'rgba(255,255,255,0.28)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = grad;
  x.fillRect(0, 0, 32, 32);
  return c;
}

export function createOrb(canvas, { getLevel }) {
  const g = canvas.getContext('2d', { alpha: false, desynchronized: true });
  const sprite = makeSprite();
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  let size = 0; let dpr = 1; let count = 0; let spacingPx = 5;
  let bx; let by; let bz; let rnd; let phase; let star;
  let bucketPos = []; const bucketN = new Int32Array(BUCKETS);
  let raf = 0; let last = 0; let lastPaint = 0; let rot = 0; let level = 0; let state = 'idle'; let swirl = 0; let dim = 1; let dimTarget = 1;

  function build(R) {
    const rCss = R / dpr;
    const step = Math.min(0.055, Math.max(0.026, 7.6 / rCss)); // angle between neighbouring dots
    spacingPx = step * R;
    const rings = Math.max(8, Math.round(Math.PI / step));
    const xs = []; const ys = []; const zs = [];
    for (let i = 0; i < rings; i += 1) {
      const lat = -Math.PI / 2 + ((i + 0.5) * Math.PI) / rings;
      const cl = Math.cos(lat); const sl = Math.sin(lat);
      const n = Math.max(6, Math.round((2 * Math.PI * cl) / step));
      for (let j = 0; j < n; j += 1) {
        const lon = (j / n) * 2 * Math.PI;
        xs.push(cl * Math.sin(lon)); ys.push(sl); zs.push(cl * Math.cos(lon));
      }
    }
    count = xs.length;
    bx = Float32Array.from(xs); by = Float32Array.from(ys); bz = Float32Array.from(zs);
    rnd = new Float32Array(count); phase = new Float32Array(count); star = new Uint8Array(count);
    for (let i = 0; i < count; i += 1) { rnd[i] = Math.random(); phase[i] = Math.random() * 6.283; star[i] = Math.random() < 0.004 ? 1 : 0; }
    bucketPos = Array.from({ length: BUCKETS }, () => new Float32Array(count * 3));
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    const css = Math.max(120, Math.round(Math.min(rect.width, rect.height) || 300));
    dpr = Math.min(1.5, window.devicePixelRatio || 1);
    const next = css * dpr;
    if (next !== size || !count) { size = next; canvas.width = size; canvas.height = size; build(size * 0.335); }
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    if (now - lastPaint < 16.5) return;
    const dt = Math.min(0.04, (now - last) / 1000 || 0.016);
    last = now;
    lastPaint = now;
    const t = now / 1000;
    const target = Math.max(0, Math.min(1, Number(getLevel()) || 0));
    level += (target - level) * (1 - Math.exp(-dt * (target > level ? 28 : 6)));
    dim += (dimTarget - dim) * (1 - Math.exp(-dt * 6));

    const thinking = state === 'thinking';
    swirl += ((thinking ? 1 : 0) - swirl) * (1 - Math.exp(-dt * 3));
    const pulse = thinking ? 0.5 + 0.5 * Math.sin(t * 3.2) : 0;
    rot += (0.05 + swirl * 0.3 + level * 0.28) * (reduced ? 0.3 : 1) * dt;
    const amp = 0.05 + 0.13 * level + swirl * (0.045 + 0.035 * pulse);
    const fuzz = 0.05 + 0.09 * level + swirl * 0.02;
    const R = size * 0.335 * (1 + 0.06 * level + swirl * 0.015 * pulse);
    const cx = size / 2; const cy = size / 2;
    const cosA = Math.cos(rot); const sinA = Math.sin(rot);
    const tilt = 0.14 + 0.04 * Math.sin(t * 0.3);
    const cosT = Math.cos(tilt); const sinT = Math.sin(tilt);
    const w1 = t * 1.1; const w2 = t * 0.8; const w3 = t * 0.6; const w4 = t * 0.9;
    const baseDot = spacingPx * 0.5;
    bucketN.fill(0);

    for (let i = 0; i < count; i += 1) {
      const x0 = bx[i]; const y0 = by[i]; const z0 = bz[i];
      const wave = 0.55 * Math.sin(2.3 * x0 + 1.7 * y0 + w1) + 0.35 * Math.sin(3.1 * y0 - 2.2 * z0 + w2) + 0.3 * Math.sin(4.2 * z0 + 1.1 * x0 - w3);
      const fold = 1 - 2 * Math.abs(Math.sin(2.6 * x0 + 2.0 * y0 - 1.5 * z0 + w4));
      const ripple = Math.sin(7 * x0 - 5 * z0 + 3 * y0 + w2 * 1.6) * Math.sin(5 * y0 + 6 * z0 - w1);
      const r = 1 + amp * (wave * 0.55 + fold * 0.4 + ripple * 0.45);
      const px = x0 * r; const py = y0 * r; const pz = z0 * r;
      const x1 = px * cosA + pz * sinA; const z1 = -px * sinA + pz * cosA;
      const y2 = py * cosT - z1 * sinT; const z2 = py * sinT + z1 * cosT;
      if (z2 < -0.3) continue;
      const edge = 1 - Math.min(1, Math.abs(z2) / Math.max(0.0001, r));
      const rim = edge * edge;
      let sx = x1 * R; let sy = y2 * R;
      // loose dots drifting off the edge
      const q = rnd[i];
      if (q > 0.35 && edge > 0.5) {
        const push = q * q * q * fuzz * Math.pow(edge, 3) * R * (0.75 + 0.25 * Math.sin(t * 2.4 + phase[i] * 3));
        const len = Math.hypot(x1, y2) || 1;
        sx += (x1 / len) * push; sy += (y2 / len) * push;
      }
      let alpha = 0.2 + 0.8 * Math.pow(edge, 2.4) + 0.16 * level * (1 - edge);
      if (z2 < 0) alpha *= 0.72;
      let dot = baseDot * (1 + 0.55 * rim);
      if (star[i] && edge < 0.6) { alpha = 0.55 + 0.45 * Math.sin(t * 1.8 + phase[i] * 9); dot *= 1.9; }
      alpha = Math.min(1, alpha) * dim;
      let b = Math.floor(alpha * BUCKETS);
      if (b >= BUCKETS) b = BUCKETS - 1;
      if (b < 0) b = 0;
      const n = bucketN[b]; const arr = bucketPos[b];
      arr[n * 3] = cx + sx; arr[n * 3 + 1] = cy + sy; arr[n * 3 + 2] = dot * 1.75;
      bucketN[b] = n + 1;
    }

    g.clearRect(0, 0, size, size);
    for (let b = 0; b < BUCKETS; b += 1) {
      const n = bucketN[b]; if (!n) continue;
      const arr = bucketPos[b];
      g.globalAlpha = Math.min(1, (b + 0.6) / BUCKETS);
      for (let k = 0; k < n; k += 1) {
        const s = arr[k * 3 + 2];
        g.drawImage(sprite, arr[k * 3] - s / 2, arr[k * 3 + 1] - s / 2, s, s);
      }
    }
    g.globalAlpha = 1;
  }

  function start() { if (raf) return; resize(); last = performance.now(); raf = requestAnimationFrame(frame); }
  function stop() { if (raf) cancelAnimationFrame(raf); raf = 0; }
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { if (raf) resize(); }) : null;
  if (observer) observer.observe(canvas);
  return {
    start,
    stop,
    destroy() { stop(); if (observer) observer.disconnect(); },
    setState(next) { state = next; },
    setDim(on) { dimTarget = on ? 0.35 : 1; },
  };
}
