// APEX live voice: the particle sphere.
// A latitude/longitude lattice of soft round dots on a sphere (seen from the front, so the middle is a
// calm grid and the edge is a dense, bright, ragged band). The surface folds and ripples, loose dots
// drift off the edge, and a few bright "stars" twinkle inside. Louder sound = bigger ripples and a
// wilder edge. The globe turns slowly; while APEX thinks it swirls faster.
//
// The dots are drawn on the graphics card (WebGL points, every dot is moved by a small shader), so it stays
// smooth at 60 frames per second even on a school laptop. If WebGL is not available, the same picture is
// drawn with the plain 2D canvas instead.
const BUCKETS = 8;

// ---- the dots: one ring of dots per latitude, equally spaced, so the middle looks like a neat grid ----
function makeLattice(R, dpr) {
  const rCss = R / dpr;
  const step = Math.min(0.05, Math.max(0.021, 6.3 / rCss)); // angle between neighbouring dots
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
  const count = xs.length;
  const rnd = new Float32Array(count); const phase = new Float32Array(count); const star = new Uint8Array(count);
  for (let i = 0; i < count; i += 1) { rnd[i] = Math.random(); phase[i] = Math.random() * 6.283; star[i] = Math.random() < 0.004 ? 1 : 0; }
  return { count, bx: Float32Array.from(xs), by: Float32Array.from(ys), bz: Float32Array.from(zs), rnd, phase, star, spacingPx: step * R };
}

// ---- WebGL renderer ----
const VERT = `
attribute vec4 aBase;
attribute vec2 aMisc;
uniform float uTime, uRot, uTilt, uAmp, uFuzz, uR, uLevel, uDim, uSize, uBaseDot;
varying float vAlpha;
void main() {
  vec3 b = aBase.xyz;
  float q = aBase.w;
  float w1 = uTime * 1.1, w2 = uTime * 0.8, w3 = uTime * 0.6, w4 = uTime * 0.9;
  float wave = 0.55 * sin(2.3 * b.x + 1.7 * b.y + w1) + 0.35 * sin(3.1 * b.y - 2.2 * b.z + w2) + 0.3 * sin(4.2 * b.z + 1.1 * b.x - w3);
  float fold = 1.0 - 2.0 * abs(sin(2.6 * b.x + 2.0 * b.y - 1.5 * b.z + w4));
  float ripple = sin(7.0 * b.x - 5.0 * b.z + 3.0 * b.y + w2 * 1.6) * sin(5.0 * b.y + 6.0 * b.z - w1);
  float r = 1.0 + uAmp * (wave * 0.55 + fold * 0.4 + ripple * 0.45);
  vec3 p = b * r;
  float cA = cos(uRot), sA = sin(uRot), cT = cos(uTilt), sT = sin(uTilt);
  float x1 = p.x * cA + p.z * sA;
  float z1 = -p.x * sA + p.z * cA;
  float y2 = p.y * cT - z1 * sT;
  float z2 = p.y * sT + z1 * cT;
  if (z2 < -0.3) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; vAlpha = 0.0; return; }
  float edge = 1.0 - min(1.0, abs(z2) / max(0.0001, r));
  float rim = edge * edge;
  vec2 s = vec2(x1, y2) * uR;
  if (q > 0.35 && edge > 0.5) {
    float push = q * q * q * uFuzz * pow(edge, 3.0) * uR * (0.75 + 0.25 * sin(uTime * 2.4 + aMisc.x * 3.0));
    vec2 dir = vec2(x1, y2);
    float len = length(dir);
    if (len < 0.0001) len = 1.0;
    s += dir / len * push;
  }
  float alpha = 0.2 + 0.8 * pow(edge, 2.4) + 0.16 * uLevel * (1.0 - edge);
  if (z2 < 0.0) alpha *= 0.72;
  float dsz = uBaseDot * (1.0 + 0.55 * rim);
  if (aMisc.y > 0.5 && edge < 0.6) { alpha = 0.55 + 0.45 * sin(uTime * 1.8 + aMisc.x * 9.0); dsz *= 1.9; }
  vAlpha = clamp(alpha, 0.0, 1.0) * uDim;
  gl_Position = vec4(s.x / (uSize * 0.5), -s.y / (uSize * 0.5), 0.0, 1.0);
  gl_PointSize = dsz * 1.75;
}`;
const FRAG = `
precision mediump float;
varying float vAlpha;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  if (d > 1.0) discard;
  float a = d < 0.42 ? mix(1.0, 0.92, d / 0.42) : (d < 0.75 ? mix(0.92, 0.28, (d - 0.42) / 0.33) : mix(0.28, 0.0, (d - 0.75) / 0.25));
  float v = a * vAlpha;
  gl_FragColor = vec4(v, v, v, v);
}`;

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) || 'shader error');
  return shader;
}

function makeGL(canvas) {
  let gl = null;
  try { gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' }); } catch { gl = null; }
  if (!gl) return { gl: null, broken: false };
  try {
    const program = gl.createProgram();
    gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERT));
    gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('link failed');
    gl.useProgram(program);
    const names = ['uTime', 'uRot', 'uTilt', 'uAmp', 'uFuzz', 'uR', 'uLevel', 'uDim', 'uSize', 'uBaseDot'];
    const u = {}; for (const name of names) u[name] = gl.getUniformLocation(program, name);
    const aBase = gl.getAttribLocation(program, 'aBase'); const aMisc = gl.getAttribLocation(program, 'aMisc');
    const buffer = gl.createBuffer();
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 0);
    let count = 0;
    return {
      gl, broken: false,
      upload(lattice) {
        const data = new Float32Array(lattice.count * 6);
        for (let i = 0; i < lattice.count; i += 1) {
          data[i * 6] = lattice.bx[i]; data[i * 6 + 1] = lattice.by[i]; data[i * 6 + 2] = lattice.bz[i]; data[i * 6 + 3] = lattice.rnd[i];
          data[i * 6 + 4] = lattice.phase[i]; data[i * 6 + 5] = lattice.star[i];
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
        gl.enableVertexAttribArray(aBase); gl.vertexAttribPointer(aBase, 4, gl.FLOAT, false, 24, 0);
        gl.enableVertexAttribArray(aMisc); gl.vertexAttribPointer(aMisc, 2, gl.FLOAT, false, 24, 16);
        count = lattice.count;
      },
      draw(p, size, baseDot) {
        gl.viewport(0, 0, size, size);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.uniform1f(u.uTime, p.t); gl.uniform1f(u.uRot, p.rot); gl.uniform1f(u.uTilt, p.tilt);
        gl.uniform1f(u.uAmp, p.amp); gl.uniform1f(u.uFuzz, p.fuzz); gl.uniform1f(u.uR, p.R);
        gl.uniform1f(u.uLevel, p.level); gl.uniform1f(u.uDim, p.dim); gl.uniform1f(u.uSize, size); gl.uniform1f(u.uBaseDot, baseDot);
        gl.drawArrays(gl.POINTS, 0, count);
      },
    };
  } catch {
    return { gl, broken: true };
  }
}

// ---- 2D fallback renderer (same maths, done on the processor) ----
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

function make2D(canvas) {
  const g = canvas.getContext('2d');
  const sprite = makeSprite();
  let lattice = null; let bucketPos = []; const bucketN = new Int32Array(BUCKETS);
  return {
    upload(next) { lattice = next; bucketPos = Array.from({ length: BUCKETS }, () => new Float32Array(next.count * 3)); },
    draw(p, size, baseDot) {
      const { count, bx, by, bz, rnd, phase, star } = lattice;
      const cx = size / 2; const cy = size / 2; const t = p.t; const R = p.R;
      const cosA = Math.cos(p.rot); const sinA = Math.sin(p.rot); const cosT = Math.cos(p.tilt); const sinT = Math.sin(p.tilt);
      const w1 = t * 1.1; const w2 = t * 0.8; const w3 = t * 0.6; const w4 = t * 0.9;
      bucketN.fill(0);
      for (let i = 0; i < count; i += 1) {
        const x0 = bx[i]; const y0 = by[i]; const z0 = bz[i];
        const wave = 0.55 * Math.sin(2.3 * x0 + 1.7 * y0 + w1) + 0.35 * Math.sin(3.1 * y0 - 2.2 * z0 + w2) + 0.3 * Math.sin(4.2 * z0 + 1.1 * x0 - w3);
        const fold = 1 - 2 * Math.abs(Math.sin(2.6 * x0 + 2.0 * y0 - 1.5 * z0 + w4));
        const ripple = Math.sin(7 * x0 - 5 * z0 + 3 * y0 + w2 * 1.6) * Math.sin(5 * y0 + 6 * z0 - w1);
        const r = 1 + p.amp * (wave * 0.55 + fold * 0.4 + ripple * 0.45);
        const px = x0 * r; const py = y0 * r; const pz = z0 * r;
        const x1 = px * cosA + pz * sinA; const z1 = -px * sinA + pz * cosA;
        const y2 = py * cosT - z1 * sinT; const z2 = py * sinT + z1 * cosT;
        if (z2 < -0.3) continue;
        const edge = 1 - Math.min(1, Math.abs(z2) / Math.max(0.0001, r));
        let sx = x1 * R; let sy = y2 * R;
        const q = rnd[i];
        if (q > 0.35 && edge > 0.5) {
          const push = q * q * q * p.fuzz * Math.pow(edge, 3) * R * (0.75 + 0.25 * Math.sin(t * 2.4 + phase[i] * 3));
          const len = Math.hypot(x1, y2) || 1;
          sx += (x1 / len) * push; sy += (y2 / len) * push;
        }
        let alpha = 0.2 + 0.8 * Math.pow(edge, 2.4) + 0.16 * p.level * (1 - edge);
        if (z2 < 0) alpha *= 0.72;
        let dot = baseDot * (1 + 0.55 * edge * edge);
        if (star[i] && edge < 0.6) { alpha = 0.55 + 0.45 * Math.sin(t * 1.8 + phase[i] * 9); dot *= 1.9; }
        alpha = Math.min(1, Math.max(0, alpha)) * p.dim;
        let b = Math.floor(alpha * BUCKETS);
        if (b >= BUCKETS) b = BUCKETS - 1;
        const n = bucketN[b]; const arr = bucketPos[b];
        arr[n * 3] = cx + sx; arr[n * 3 + 1] = cy + sy; arr[n * 3 + 2] = dot * 1.75;
        bucketN[b] = n + 1;
      }
      g.clearRect(0, 0, size, size);
      for (let b = 0; b < BUCKETS; b += 1) {
        const n = bucketN[b]; if (!n) continue;
        const arr = bucketPos[b];
        g.globalAlpha = Math.min(1, (b + 0.6) / BUCKETS);
        for (let k = 0; k < n; k += 1) { const s = arr[k * 3 + 2]; g.drawImage(sprite, arr[k * 3] - s / 2, arr[k * 3 + 1] - s / 2, s, s); }
      }
      g.globalAlpha = 1;
    },
  };
}

export function createOrb(canvas, { getLevel }) {
  const reduced = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  let host = canvas; let renderer = null; let kind = '';
  let size = 0; let dpr = 1; let lattice = null;
  let raf = 0; let last = 0; let t0 = 0; let rot = 0; let level = 0; let state = 'idle'; let swirl = 0; let dim = 1; let dimTarget = 1;

  function init() {
    const made = makeGL(host);
    if (made.gl && !made.broken) { renderer = made; kind = 'webgl'; return; }
    if (made.broken) { // the canvas already holds a WebGL context, so swap in a fresh one for the 2D fallback
      const fresh = host.cloneNode(false);
      host.replaceWith(fresh);
      if (observer) { observer.disconnect(); observer.observe(fresh); }
      host = fresh;
    }
    renderer = make2D(host); kind = '2d';
  }

  function resize() {
    const rect = host.getBoundingClientRect();
    const css = Math.max(120, Math.round(Math.min(rect.width, rect.height) || 300));
    dpr = Math.min(2, window.devicePixelRatio || 1);
    const next = css * dpr;
    if (next !== size || !lattice) {
      size = next; host.width = size; host.height = size;
      lattice = makeLattice(size * 0.335, dpr);
      renderer.upload(lattice);
    }
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    if (!renderer || !lattice) return;
    const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
    last = now;
    const t = (now - t0) / 1000;
    const target = Math.max(0, Math.min(1, Number(getLevel()) || 0));
    level += (target - level) * (1 - Math.exp(-dt * (target > level ? 28 : 6)));
    dim += (dimTarget - dim) * (1 - Math.exp(-dt * 6));
    const thinking = state === 'thinking';
    swirl += ((thinking ? 1 : 0) - swirl) * (1 - Math.exp(-dt * 3));
    const pulse = thinking ? 0.5 + 0.5 * Math.sin(t * 3.2) : 0;
    rot += (0.05 + swirl * 0.3 + level * 0.28) * (reduced ? 0.3 : 1) * dt;
    renderer.draw({
      t, rot, level, dim,
      tilt: 0.14 + 0.04 * Math.sin(t * 0.3),
      amp: 0.05 + 0.13 * level + swirl * (0.045 + 0.035 * pulse),
      fuzz: 0.05 + 0.09 * level + swirl * 0.02,
      R: size * 0.335 * (1 + 0.06 * level + swirl * 0.015 * pulse),
    }, size, lattice.spacingPx * 0.5);
  }

  function onLost(event) { event.preventDefault(); if (raf) { cancelAnimationFrame(raf); raf = 0; } }
  function onRestored() { renderer = null; lattice = null; init(); resize(); if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); } }
  function start() {
    if (raf) return;
    if (!renderer) init();
    resize();
    last = performance.now(); t0 = last;
    raf = requestAnimationFrame(frame);
  }
  function stop() { if (raf) cancelAnimationFrame(raf); raf = 0; }
  const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { if (raf && renderer) resize(); }) : null;
  if (observer) observer.observe(host);
  host.addEventListener('webglcontextlost', onLost);
  host.addEventListener('webglcontextrestored', onRestored);
  return {
    start,
    stop,
    destroy() { stop(); if (observer) observer.disconnect(); host.removeEventListener('webglcontextlost', onLost); host.removeEventListener('webglcontextrestored', onRestored); },
    setState(next) { state = next; },
    setDim(on) { dimTarget = on ? 0.35 : 1; },
    get kind() { return kind; },
  };
}
