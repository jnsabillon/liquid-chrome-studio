// inflate.js
// Turns a 2D silhouette (text, star, blob, image) into a liquid, balloon-inflated 3D mesh.
// Pipeline: rasterize → drips → wobble warp → melt blur → swell threshold
//           → Poisson inflation (∇²u = -1, h = √(2u)) → marching-squares mesh.
// Units: 1 world unit = 1 em of the font.

import * as THREE from 'three';
import { gaussBlur } from './imagecore.js';

const SS = 2; // supersampling of the raster relative to the solve grid

// ---------- seeded random + noise ----------
export function rng(seed) {
  let a = (seed >>> 0) || 1;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function noise2D(seed) {
  const r = rng(seed);
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  for (let i = 255; i > 0; i--) { const j = Math.floor(r() * (i + 1)); const t = p[i]; p[i] = p[j]; p[j] = t; }
  const perm = new Uint8Array(512);
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  const gx = new Float32Array(256), gy = new Float32Array(256);
  for (let i = 0; i < 256; i++) { const a = r() * Math.PI * 2; gx[i] = Math.cos(a); gy[i] = Math.sin(a); }
  return (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = x - xi, yf = y - yi;
    const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10);
    const v = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
    const X = xi & 255, Y = yi & 255;
    const aa = perm[X + perm[Y]], ab = perm[X + perm[Y + 1]];
    const ba = perm[X + 1 + perm[Y]], bb = perm[X + 1 + perm[Y + 1]];
    const n00 = gx[aa] * xf + gy[aa] * yf;
    const n10 = gx[ba] * (xf - 1) + gy[ba] * yf;
    const n01 = gx[ab] * xf + gy[ab] * (yf - 1);
    const n11 = gx[bb] * (xf - 1) + gy[bb] * (yf - 1);
    const x1 = n00 + u * (n10 - n00), x2 = n01 + u * (n11 - n01);
    return (x1 + v * (x2 - x1)) * 1.42;
  };
}

const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// ---------- liquid parameter derivation ----------
function liquidPads(liq) {
  const sigmaEm = liq.melt * 0.042 + liq.swell * 0.012;
  const wobbleEm = liq.wobble * 0.075;
  const pad = 0.14 + 3 * sigmaEm + wobbleEm;
  const padBottom = liq.drips > 0.001 ? liq.dripLength * 1.0 + 0.2 : 0;
  return { sigmaEm, wobbleEm, pad, padBottom };
}

// ---------- text layout ----------
let scratchCtx = null;
function getScratch() {
  if (!scratchCtx) scratchCtx = document.createElement('canvas').getContext('2d');
  return scratchCtx;
}

function fontString(src, px) {
  return `${src.weight || 400} ${px}px "${src.family}", "Arial Black", sans-serif`;
}

function layoutText(ctx, src, fpx) {
  ctx.font = fontString(src, fpx);
  const hasLS = 'letterSpacing' in ctx;
  const ls = (src.letterSpacing || 0) * fpx;
  if (hasLS) ctx.letterSpacing = ls + 'px';
  const lines = String(src.content || '').replace(/\r/g, '').split('\n');
  const lh = (src.lineHeight || 1) * fpx;
  const out = [];
  let maxAdv = 0;
  for (const line of lines) {
    if (!line.trim()) { out.push(null); continue; }
    let adv, left, right, asc, desc;
    if (hasLS || !ls) {
      const m = ctx.measureText(line);
      adv = m.width; left = m.actualBoundingBoxLeft; right = m.actualBoundingBoxRight;
      asc = m.actualBoundingBoxAscent; desc = m.actualBoundingBoxDescent;
    } else {
      let x = 0, l = Infinity, rr = -Infinity; asc = 0; desc = 0;
      for (const ch of Array.from(line)) {
        const m = ctx.measureText(ch);
        l = Math.min(l, x - m.actualBoundingBoxLeft); rr = Math.max(rr, x + m.actualBoundingBoxRight);
        asc = Math.max(asc, m.actualBoundingBoxAscent); desc = Math.max(desc, m.actualBoundingBoxDescent);
        x += m.width + ls;
      }
      adv = x - ls; left = -l; right = rr;
    }
    out.push({ line, adv, left, right, asc, desc });
    maxAdv = Math.max(maxAdv, adv);
  }
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  out.forEach((L, k) => {
    if (!L) return;
    L.x = (src.align ?? 0.5) * (maxAdv - L.adv);
    L.y = k * lh;
    minX = Math.min(minX, L.x - L.left); maxX = Math.max(maxX, L.x + L.right);
    minY = Math.min(minY, L.y - L.asc); maxY = Math.max(maxY, L.y + L.desc);
  });
  return { lines: out, hasLS, ls, minX, maxX, minY, maxY, font: ctx.font };
}

function downsample(data, Wc, Hc) {
  const W = Wc / SS, H = Hc / SS;
  const m = new Float32Array(W * H);
  const inv = 1 / (255 * SS * SS);
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      let s = 0;
      for (let dy = 0; dy < SS; dy++) {
        let o = ((j * SS + dy) * Wc + i * SS) * 4 + 3;
        for (let dx = 0; dx < SS; dx++, o += 4) s += data[o];
      }
      m[j * W + i] = s * inv;
    }
  }
  return { m, W, H };
}

function rasterizeText(src, D, pads) {
  const fpx = D * SS;
  const lay = layoutText(getScratch(), src, fpx);
  if (!isFinite(lay.minX)) return null;
  const th = (src.thicken || 0) * fpx;
  const pad = pads.pad * fpx + th;
  const padB = pads.padBottom * fpx;
  const Wc = Math.ceil(((lay.maxX - lay.minX) + 2 * pad) / SS) * SS;
  const Hc = Math.ceil(((lay.maxY - lay.minY) + 2 * pad + padB) / SS) * SS;
  const cv = document.createElement('canvas');
  cv.width = Wc; cv.height = Hc;
  const g = cv.getContext('2d', { willReadFrequently: true });
  g.font = lay.font;
  if (lay.hasLS) g.letterSpacing = lay.ls + 'px';
  g.fillStyle = g.strokeStyle = '#fff';
  g.lineJoin = 'round'; g.lineCap = 'round'; g.lineWidth = th * 2;
  g.textBaseline = 'alphabetic';
  const ox = pad - lay.minX, oy = pad - lay.minY;
  const draw = (s, x, y) => { g.fillText(s, x, y); if (th > 0.5) g.strokeText(s, x, y); };
  for (const L of lay.lines) {
    if (!L) continue;
    if (lay.hasLS || !lay.ls) draw(L.line, ox + L.x, oy + L.y);
    else {
      let x = ox + L.x;
      for (const ch of Array.from(L.line)) { draw(ch, x, oy + L.y); x += g.measureText(ch).width + lay.ls; }
    }
  }
  return downsample(g.getImageData(0, 0, Wc, Hc).data, Wc, Hc);
}

function textExtentEm(src) {
  const lay = layoutText(getScratch(), src, 100);
  if (!isFinite(lay.minX)) return null;
  const t = (src.thicken || 0) * 2;
  return { w: (lay.maxX - lay.minX) / 100 + t, h: (lay.maxY - lay.minY) / 100 + t };
}

// ---------- star (concave superellipse, like a chrome sparkle) ----------
function starRadius(src, theta) {
  const a = (src.points * theta) / 4;
  const p = src.sharpness;
  return Math.pow(Math.pow(Math.abs(Math.cos(a)), p) + Math.pow(Math.abs(Math.sin(a)), p), -1 / p);
}

function rasterizeStar(src, D, pads) {
  const R = 1.0, st = 1 + (src.stretch || 0);
  const halfW = R + pads.pad, halfH = R * st + pads.pad;
  const W = Math.ceil(2 * halfW * D), H = Math.ceil(2 * halfH * D);
  const m = new Float32Array(W * H);
  const n = 3;
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      let c = 0;
      for (let sy = 0; sy < n; sy++) for (let sx = 0; sx < n; sx++) {
        const x = (i + (sx + 0.5) / n) / D - halfW;
        const y = (halfH - (j + (sy + 0.5) / n) / D) / st;
        const r = Math.hypot(x, y);
        if (r < R * starRadius(src, Math.atan2(y, x))) c++;
      }
      m[j * W + i] = c / (n * n);
    }
  }
  return { m, W, H };
}

// ---------- blob (organic splat with tendrils) ----------
function rasterizeBlob(src, D, pads) {
  const size = 2.6;
  const fpx = D * SS;
  const Wc = Math.ceil(((size + 2 * pads.pad) * fpx) / SS) * SS;
  const Hc = Math.ceil(((size + 2 * pads.pad + pads.padBottom) * fpx) / SS) * SS;
  const cv = document.createElement('canvas');
  cv.width = Wc; cv.height = Hc;
  const g = cv.getContext('2d', { willReadFrequently: true });
  g.fillStyle = g.strokeStyle = '#fff'; g.lineCap = 'round'; g.lineJoin = 'round';
  const r = rng((src.shapeSeed || 1) * 7919 + 13);
  const cx = Wc / 2, cy = (size / 2 + pads.pad) * fpx;
  const em = fpx;
  g.beginPath();
  g.ellipse(cx, cy, (0.34 + r() * 0.12) * em, (0.28 + r() * 0.12) * em, r() * Math.PI, 0, Math.PI * 2);
  g.fill();
  const tendrils = Math.round(2 + (src.complexity ?? 0.5) * 5);
  for (let k = 0; k < tendrils; k++) {
    let a = (k / tendrils) * Math.PI * 2 + (r() - 0.5) * 0.9;
    let x = cx, y = cy, w = (0.2 + r() * 0.12) * em;
    const steps = 6 + Math.floor(r() * 7);
    for (let s = 0; s < steps; s++) {
      const len = (0.07 + r() * 0.06) * em;
      const nx = x + Math.cos(a) * len, ny = y + Math.sin(a) * len;
      g.lineWidth = w;
      g.beginPath(); g.moveTo(x, y); g.lineTo(nx, ny); g.stroke();
      x = nx; y = ny; a += (r() - 0.5) * 0.9; w *= 0.88;
      if (Math.hypot(x - cx, y - cy) > size * 0.45 * em) break;
    }
    if (r() < 0.65) { g.beginPath(); g.arc(x, y, w * (0.7 + r() * 0.5), 0, Math.PI * 2); g.fill(); }
  }
  const dots = Math.floor(r() * 3);
  for (let k = 0; k < dots; k++) {
    const a = r() * Math.PI * 2, d = (0.75 + r() * 0.35) * em;
    g.beginPath(); g.arc(cx + Math.cos(a) * d, cy + Math.sin(a) * d, (0.05 + r() * 0.06) * em, 0, Math.PI * 2); g.fill();
  }
  return downsample(g.getImageData(0, 0, Wc, Hc).data, Wc, Hc);
}

// ---------- image (outline mask of an uploaded picture) ----------
// `place` maps grid cells back onto the image: it starts at (ox, oy) and spans wc × hc cells.
function rasterizeImage(src, D, pads) {
  const fpx = D * SS;
  const Wc = Math.ceil(((src.wEm + 2 * pads.pad) * fpx) / SS) * SS;
  const Hc = Math.ceil(((src.hEm + 2 * pads.pad + pads.padBottom) * fpx) / SS) * SS;
  const cv = document.createElement('canvas');
  cv.width = Wc; cv.height = Hc;
  const g = cv.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.drawImage(src.maskCanvas, pads.pad * fpx, pads.pad * fpx, src.wEm * fpx, src.hEm * fpx);
  const f = downsample(g.getImageData(0, 0, Wc, Hc).data, Wc, Hc);
  f.place = { ox: pads.pad * D, oy: pads.pad * D, wc: src.wEm * D, hc: src.hEm * D };
  return f;
}

// ---------- 2D liquid operations ----------
function stamp(m, W, H, cx, cy, r) {
  const x0 = Math.max(0, Math.floor(cx - r - 1)), x1 = Math.min(W - 1, Math.ceil(cx + r + 1));
  const y0 = Math.max(0, Math.floor(cy - r - 1)), y1 = Math.min(H - 1, Math.ceil(cy + r + 1));
  for (let j = y0; j <= y1; j++) {
    for (let i = x0; i <= x1; i++) {
      const v = Math.min(1, Math.max(0, r - Math.hypot(i - cx, j - cy) + 0.5));
      const k = j * W + i;
      if (v > m[k]) m[k] = v;
    }
  }
}

function addDrips(f, D, liq, rand) {
  if (liq.drips <= 0.001) return;
  const { m, W, H } = f;
  const bottom = new Int32Array(W).fill(-1);
  for (let i = 0; i < W; i++) for (let j = H - 1; j >= 0; j--) if (m[j * W + i] > 0.5) { bottom[i] = j; break; }
  const cols = [];
  for (let i = 0; i < W; i++) if (bottom[i] >= 0) cols.push(i);
  if (!cols.length) return;
  const count = Math.max(1, Math.round(liq.drips * (1 + (cols.length / D) * 1.2)));
  const gap = 0.14 * D, win = Math.round(0.1 * D);
  const placed = [];
  for (let a = 0; a < count * 8 && placed.length < count; a++) {
    let i = cols[Math.floor(rand() * cols.length)];
    for (let s = 0; s < 3; s++) {
      let best = i;
      for (let d = -win; d <= win; d++) { const ii = i + d; if (ii >= 0 && ii < W && bottom[ii] > bottom[best]) best = ii; }
      i = best;
    }
    if (placed.some((p) => Math.abs(p - i) < gap)) continue;
    placed.push(i);
    const len = liq.dripLength * (0.3 + 0.7 * rand()) * D;
    const r0 = (0.045 + 0.03 * rand()) * D;
    const r1 = (0.02 + 0.014 * rand()) * D;
    const rb = (0.05 + 0.035 * rand()) * D;
    const y0 = bottom[i] - r0 * 0.8;
    const steps = Math.max(2, Math.ceil(len));
    const sway = (rand() - 0.5) * 0.6;
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const r = t < 0.15 ? lerp(r0 * 1.35, r0, t / 0.15) : lerp(r0, r1, smooth(0.15, 0.85, t));
      stamp(m, W, H, i + Math.sin(t * 3.1) * sway * D * 0.05, y0 + t * len, r);
    }
    stamp(m, W, H, i + Math.sin(3.1) * sway * D * 0.05, y0 + len + rb * 0.55, rb);
  }
}

function sampleBilinear(m, W, H, x, y) {
  if (x < 0 || y < 0 || x > W - 1 || y > H - 1) return 0;
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const x1 = Math.min(W - 1, x0 + 1), y1 = Math.min(H - 1, y0 + 1);
  const fx = x - x0, fy = y - y0;
  const a = m[y0 * W + x0], b = m[y0 * W + x1], c = m[y1 * W + x0], d = m[y1 * W + x1];
  return (a + (b - a) * fx) + ((c + (d - c) * fx) - (a + (b - a) * fx)) * fy;
}

// keep = also return the displacement (dx, dy per cell) so image colors can follow the warp
function warp(f, D, liq, nA, nB, keep = false) {
  const amp = liq.wobble * 0.075 * D;
  if (amp < 0.05) return f;
  const { m, W, H } = f;
  const fr = (liq.wobbleScale || 1.6) / D;
  const out = new Float32Array(W * H);
  const dxA = keep ? new Float32Array(W * H) : null, dyA = keep ? new Float32Array(W * H) : null;
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const x = i * fr, y = j * fr;
      const dx = (nA(x, y) + 0.5 * nA(2.03 * x + 5.2, 2.03 * y + 1.3)) * amp;
      const dy = (nB(x, y) + 0.5 * nB(2.03 * x + 3.7, 2.03 * y + 9.1)) * amp;
      const k = j * W + i;
      out[k] = sampleBilinear(m, W, H, i + dx, j + dy);
      if (keep) { dxA[k] = dx; dyA[k] = dy; }
    }
  }
  return { m: out, W, H, dx: dxA, dy: dyA };
}

// ---------- Poisson inflation (nested-iteration multigrid, ghost-fluid boundary) ----------
const theta = (p, q) => { const t = p / (p - q); return t > 0.04 ? t : 0.04; };

function buildSystem(L) {
  const { phi, W, H } = L;
  const N = W * H;
  const inside = new Uint8Array(N);
  let count = 0;
  for (let k = 0; k < N; k++) if (phi[k] > 0) { inside[k] = 1; count++; }
  const idx = new Int32Array(count);
  const diag = new Float32Array(N);
  const mask = new Uint8Array(N);
  let n = 0;
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      const k = j * W + i;
      if (!inside[k]) continue;
      idx[n++] = k;
      const p = phi[k];
      let d = 0, mk = 0;
      if (i > 0 && inside[k - 1]) { d += 1; mk |= 1; } else d += 1 / theta(p, i > 0 ? phi[k - 1] : -p);
      if (i < W - 1 && inside[k + 1]) { d += 1; mk |= 2; } else d += 1 / theta(p, i < W - 1 ? phi[k + 1] : -p);
      if (j > 0 && inside[k - W]) { d += 1; mk |= 4; } else d += 1 / theta(p, j > 0 ? phi[k - W] : -p);
      if (j < H - 1 && inside[k + W]) { d += 1; mk |= 8; } else d += 1 / theta(p, j < H - 1 ? phi[k + W] : -p);
      diag[k] = d; mask[k] = mk;
    }
  }
  return { phi, W, H, inside, idx, diag, mask };
}

function sor(sys, u, iters, omega = 1.82) {
  const { idx, diag, mask, W } = sys;
  for (let it = 0; it < iters; it++) {
    for (let n = 0; n < idx.length; n++) {
      const k = idx[n], mk = mask[k];
      let s = 1;
      if (mk & 1) s += u[k - 1];
      if (mk & 2) s += u[k + 1];
      if (mk & 4) s += u[k - W];
      if (mk & 8) s += u[k + W];
      const uk = u[k];
      u[k] = uk + omega * (s / diag[k] - uk);
    }
  }
}

function solveInflation(phi, W, H) {
  const levels = [{ phi, W, H }];
  while (levels.length < 7) {
    const L = levels[levels.length - 1];
    if (Math.min(L.W, L.H) <= 40) break;
    const nW = (L.W + 1) >> 1, nH = (L.H + 1) >> 1;
    const np = new Float32Array(nW * nH);
    for (let j = 0; j < nH; j++) {
      for (let i = 0; i < nW; i++) {
        let s = 0, c = 0;
        for (let dj = 0; dj < 2; dj++) {
          const jj = 2 * j + dj; if (jj >= L.H) continue;
          for (let di = 0; di < 2; di++) { const ii = 2 * i + di; if (ii >= L.W) continue; s += L.phi[jj * L.W + ii]; c++; }
        }
        np[j * nW + i] = s / c;
      }
    }
    levels.push({ phi: np, W: nW, H: nH });
  }
  let u = null, sys0 = null;
  for (let l = levels.length - 1; l >= 0; l--) {
    const L = levels[l];
    const sys = buildSystem(L);
    const init = new Float32Array(L.W * L.H);
    if (u) {
      const C = levels[l + 1];
      for (let n = 0; n < sys.idx.length; n++) {
        const k = sys.idx[n];
        const i = k % L.W, j = (k - i) / L.W;
        const ci = Math.min(C.W - 1, Math.max(0, (i - 0.5) / 2)), cj = Math.min(C.H - 1, Math.max(0, (j - 0.5) / 2));
        init[k] = 4 * sampleBilinear(u, C.W, C.H, ci, cj);
      }
    }
    sor(sys, init, l === levels.length - 1 ? 300 : l === 0 ? 70 : 40);
    u = init;
    if (l === 0) sys0 = sys;
  }
  return { u, sys: sys0 };
}

// ---------- mesh ----------
// extra (image layers): { place, dx, dy, relief: { map, w, h } | null, reliefH } adds UVs and relief
function buildMesh(sys, u, D, inflate, capEm, swellAmp, nK, fk, extra = null) {
  const { W, H, phi, inside } = sys;
  let minI = Infinity, maxI = -Infinity, minJ = Infinity, maxJ = -Infinity;
  for (let n = 0; n < sys.idx.length; n++) {
    const k = sys.idx[n], i = k % W, j = (k - i) / W;
    if (i < minI) minI = i; if (i > maxI) maxI = i; if (j < minJ) minJ = j; if (j > maxJ) maxJ = j;
  }
  if (!isFinite(minI)) return null;
  const offX = ((minI + maxI) / 2 + 0.5) / D;
  const offY = ((minJ + maxJ) / 2 + 0.5) / D;
  const toX = (i) => (i + 0.5) / D - offX;
  const toY = (j) => offY - (j + 0.5) / D;

  // count rim crossings and active cells for allocation
  let rimCount = 0, cells = 0;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const k = j * W + i, a = inside[k];
    if (i < W - 1 && a !== inside[k + 1]) rimCount++;
    if (j < H - 1 && a !== inside[k + W]) rimCount++;
    if (i < W - 1 && j < H - 1 && (a | inside[k + 1] | inside[k + W] | inside[k + W + 1])) cells++;
  }
  const nVerts = sys.idx.length * 2 + rimCount;
  const pos = new Float32Array(nVerts * 3);
  const nor = new Float32Array(nVerts * 3);
  const index = new Uint32Array(cells * 4 * 6);
  let vc = 0, ic = 0;

  const vNode = new Int32Array(W * H).fill(-1);
  const vH = new Int32Array(W * H).fill(-1);
  const vV = new Int32Array(W * H).fill(-1);
  const tanhCap = (x) => capEm * Math.tanh(x / capEm);

  // image layers: UVs that follow the wobble back to where each color came from, and relief height E
  const uvs = extra ? new Float32Array(nVerts * 2) : null;
  const wdx = extra && extra.dx, wdy = extra && extra.dy;
  let uvAt = null, E = null;
  if (extra) {
    const P = extra.place;
    uvAt = (x, y, ddx, ddy) => [(x + ddx + 0.5 - P.ox) / P.wc, 1 - (y + ddy + 0.5 - P.oy) / P.hc];
    if (extra.relief && extra.reliefH > 0.0005) {
      const R = extra.relief;
      E = new Float32Array(W * H);
      for (let n = 0; n < sys.idx.length; n++) {
        const k = sys.idx[n], i = k % W, j = (k - i) / W;
        const [uu, vv] = uvAt(i, j, wdx ? wdx[k] : 0, wdy ? wdy[k] : 0);
        const r = sampleBilinear(R.map, R.w, R.h, uu * R.w - 0.5, (1 - vv) * R.h - 0.5);
        const h0 = tanhCap((inflate * Math.sqrt(2 * Math.max(u[k], 0))) / D);
        // fade out toward the outline so the rim stays smooth; only ever added, never sunk
        E[k] = extra.reliefH * r * smooth(0, 0.35 * capEm, h0);
      }
    }
  }

  const uAt = (k, p, q) => u[k] * (1 - 1 / theta(p, q)); // ghost value
  function nodeVertex(k) {
    if (vNode[k] >= 0) return vNode[k];
    const i = k % W, j = (k - i) / W, p = phi[k], uk = Math.max(u[k], 0);
    const uL = i > 0 && inside[k - 1] ? u[k - 1] : uAt(k, p, i > 0 ? phi[k - 1] : -p);
    const uR = i < W - 1 && inside[k + 1] ? u[k + 1] : uAt(k, p, i < W - 1 ? phi[k + 1] : -p);
    const uU = j > 0 && inside[k - W] ? u[k - W] : uAt(k, p, j > 0 ? phi[k - W] : -p);
    const uD = j < H - 1 && inside[k + W] ? u[k + W] : uAt(k, p, j < H - 1 ? phi[k + W] : -p);
    const gx = (uR - uL) / 2, gy = (uD - uU) / 2;
    const q = Math.sqrt(2 * uk);
    // swell: puffiness varies smoothly along the strokes
    let ks = inflate, kx = 0, ky = 0;
    if (swellAmp > 0.001) {
      const x = i * fk, y = j * fk, e = 0.5 * fk;
      ks = inflate * (1 + swellAmp * nK(x + 17.3, y - 4.1));
      kx = inflate * swellAmp * (nK(x + e + 17.3, y - 4.1) - nK(x - e + 17.3, y - 4.1));
      ky = inflate * swellAmp * (nK(x + 17.3, y + e - 4.1) - nK(x + 17.3, y - e - 4.1));
    }
    const hRaw = (ks * q) / D;
    const h = tanhCap(hRaw);
    const th = Math.tanh(hRaw / capEm);
    const c = 1 - th * th;
    const q2 = 2 * uk;
    let nx = -c * (kx * q2 + ks * gx), ny = c * (ky * q2 + ks * gy), nz = q;
    let e = 0;
    if (E) {
      // n ∝ q·(−∂H/∂X, −∂H/∂Y, 1); X grows with i, Y shrinks with j, one cell = 1/D
      e = E[k];
      const eL = i > 0 ? E[k - 1] : 0, eR = i < W - 1 ? E[k + 1] : 0;
      const eU = j > 0 ? E[k - W] : 0, eD = j < H - 1 ? E[k + W] : 0;
      nx -= q * (eR - eL) * 0.5 * D;
      ny += q * (eD - eU) * 0.5 * D;
    }
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l; ny /= l; nz /= l;
    const X = toX(i), Y = toY(j);
    const v = vc;
    pos.set([X, Y, h + e, X, Y, -(h + e)], v * 3);
    nor.set([nx, ny, nz, nx, ny, -nz], v * 3);
    if (uvs) {
      const [uu, vv] = uvAt(i, j, wdx ? wdx[k] : 0, wdy ? wdy[k] : 0);
      uvs.set([uu, vv, uu, vv], v * 2);
    }
    vc += 2;
    vNode[k] = v;
    return v;
  }
  function phiGrad(i, j) {
    const k = j * W + i;
    const l = i > 0 ? phi[k - 1] : phi[k], r = i < W - 1 ? phi[k + 1] : phi[k];
    const up = j > 0 ? phi[k - W] : phi[k], dn = j < H - 1 ? phi[k + W] : phi[k];
    return [(r - l) / 2, (dn - up) / 2];
  }
  function rimVertex(ia, ja, ib, jb, store, key) {
    if (store[key] >= 0) return store[key];
    const ka = ja * W + ia, kb = jb * W + ib;
    const pa = phi[ka], pb = phi[kb];
    const t = pa / (pa - pb);
    const x = ia + (ib - ia) * t, y = ja + (jb - ja) * t;
    const ga = phiGrad(ia, ja), gb = phiGrad(ib, jb);
    let nx = -(ga[0] + (gb[0] - ga[0]) * t), ny = ga[1] + (gb[1] - ga[1]) * t;
    const l = Math.hypot(nx, ny) || 1;
    const v = vc;
    pos.set([toX(x), toY(y), 0], v * 3);
    nor.set([nx / l, ny / l, 0], v * 3);
    if (uvs) {
      const ddx = wdx ? wdx[ka] + (wdx[kb] - wdx[ka]) * t : 0;
      const ddy = wdy ? wdy[ka] + (wdy[kb] - wdy[ka]) * t : 0;
      uvs.set(uvAt(x, y, ddx, ddy), v * 2);
    }
    vc += 1;
    store[key] = v;
    return v;
  }

  const SEQ = [[], [], [], [0, 1, 2], [0, 1, 2, 3], [0, 1, 2, 3, 4], [0, 1, 2, 3, 4, 5], [0, 1, 2, 3, 4, 5, 6], [0, 1, 2, 3, 4, 5, 6, 7]];
  // polygon buffers: front index, back index, isNode
  const pf = new Int32Array(8), pb = new Int32Array(8), pn = new Uint8Array(8);
  let pc = 0;
  const pushNode = (k) => { const v = nodeVertex(k); pf[pc] = v; pb[pc] = v + 1; pn[pc] = 1; pc++; };
  const pushRim = (v) => { pf[pc] = v; pb[pc] = v; pn[pc] = 0; pc++; };
  const emit = (ids) => {
    // fan from the first node vertex so no triangle is all-rim
    let s = 0;
    for (let q = 0; q < ids.length; q++) if (pn[ids[q]]) { s = q; break; }
    const n = ids.length;
    for (let q = 1; q < n - 1; q++) {
      const a = ids[s], b = ids[(s + q) % n], c = ids[(s + q + 1) % n];
      index[ic++] = pf[a]; index[ic++] = pf[c]; index[ic++] = pf[b];
      index[ic++] = pb[a]; index[ic++] = pb[b]; index[ic++] = pb[c];
    }
  };

  for (let j = 0; j < H - 1; j++) {
    for (let i = 0; i < W - 1; i++) {
      const k0 = j * W + i, k1 = k0 + 1, k2 = k0 + W + 1, k3 = k0 + W;
      const a0 = inside[k0], a1 = inside[k1], a2 = inside[k2], a3 = inside[k3];
      const cs = a0 | (a1 << 1) | (a2 << 2) | (a3 << 3);
      if (!cs) continue;
      pc = 0;
      if (a0) pushNode(k0);
      if (a0 !== a1) pushRim(a0 ? rimVertex(i, j, i + 1, j, vH, k0) : rimVertex(i + 1, j, i, j, vH, k0));
      if (a1) pushNode(k1);
      if (a1 !== a2) pushRim(a1 ? rimVertex(i + 1, j, i + 1, j + 1, vV, k1) : rimVertex(i + 1, j + 1, i + 1, j, vV, k1));
      if (a2) pushNode(k2);
      if (a2 !== a3) pushRim(a3 ? rimVertex(i, j + 1, i + 1, j + 1, vH, k3) : rimVertex(i + 1, j + 1, i, j + 1, vH, k3));
      if (a3) pushNode(k3);
      if (a3 !== a0) pushRim(a0 ? rimVertex(i, j, i, j + 1, vV, k0) : rimVertex(i, j + 1, i, j, vV, k0));
      const saddle = (cs === 5 || cs === 10) && phi[k0] + phi[k1] + phi[k2] + phi[k3] <= 0;
      if (saddle) {
        if (cs === 5) { emit([0, 1, 5]); emit([2, 3, 4]); }
        else { emit([0, 1, 2]); emit([3, 4, 5]); }
      } else {
        emit(SEQ[pc]);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos.subarray(0, vc * 3), 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor.subarray(0, vc * 3), 3));
  if (uvs) geo.setAttribute('uv', new THREE.BufferAttribute(uvs.subarray(0, vc * 2), 2));
  geo.setIndex(new THREE.BufferAttribute(index.subarray(0, ic), 1));
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return {
    geometry: geo,
    info: { phi, W, H, D, offX, offY, wEm: (maxI - minI + 1) / D, hEm: (maxJ - minJ + 1) / D },
  };
}

// ---------- public API ----------
// src: { kind:'text', content, family, weight, letterSpacing, lineHeight, align, thicken }
//    | { kind:'star', points, sharpness, stretch } | { kind:'blob', shapeSeed, complexity }
//    | { kind:'image', maskCanvas, wEm, hEm, relief: { map, w, h } | null, reliefH }
// liq: { melt, wobble, wobbleScale, swell, drips, dripLength, inflate, seed }
export function buildLiquid(src, liq, budgetCells = 260000) {
  const pads = liquidPads(liq);
  let ext;
  if (src.kind === 'text') { ext = textExtentEm(src); if (!ext) return null; }
  else if (src.kind === 'star') ext = { w: 2, h: 2 * (1 + (src.stretch || 0)) };
  else if (src.kind === 'image') ext = { w: src.wEm, h: src.hEm };
  else ext = { w: 2.6, h: 2.6 };
  const area = (ext.w + 2 * pads.pad) * (ext.h + 2 * pads.pad + pads.padBottom);
  const D = Math.max(20, Math.min(150, Math.sqrt(budgetCells / area)));

  let f = src.kind === 'text' ? rasterizeText(src, D, pads)
    : src.kind === 'star' ? rasterizeStar(src, D, pads)
    : src.kind === 'image' ? rasterizeImage(src, D, pads)
    : rasterizeBlob(src, D, pads);
  if (!f) return null;
  const place = f.place || null;

  const seed = (liq.seed || 1) * 1013;
  addDrips(f, D, liq, rng(seed + 1));
  f = warp(f, D, liq, noise2D(seed + 2), noise2D(seed + 3), !!place);
  const extra = place ? { place, dx: f.dx || null, dy: f.dy || null, relief: src.relief || null, reliefH: src.reliefH || 0 } : null;
  const sigma = Math.max(0.65, pads.sigmaEm * D);
  f = gaussBlur(f, sigma);

  const { m, W, H } = f;
  const phi = new Float32Array(W * H);
  const t0 = 0.5 - 0.1 * liq.melt;
  const sAmp = liq.swell * 0.12;
  const nS = sAmp > 0.001 ? noise2D(seed + 4) : null;
  const fs = 1.3 / D;
  for (let j = 0; j < H; j++) {
    for (let i = 0; i < W; i++) {
      let t = t0;
      if (nS) t += sAmp * nS(i * fs, j * fs);
      t = Math.min(0.85, Math.max(0.12, t));
      const k = j * W + i;
      phi[k] = m[k] - t;
    }
  }
  // keep the border outside
  for (let i = 0; i < W; i++) { phi[i] = Math.min(phi[i], -0.1); phi[(H - 1) * W + i] = Math.min(phi[(H - 1) * W + i], -0.1); }
  for (let j = 0; j < H; j++) { phi[j * W] = Math.min(phi[j * W], -0.1); phi[j * W + W - 1] = Math.min(phi[j * W + W - 1], -0.1); }

  const { u, sys } = solveInflation(phi, W, H);
  if (!sys.idx.length) return null;
  return buildMesh(sys, u, D, liq.inflate ?? 1, 0.42 * (liq.inflate ?? 1) + 0.08, liq.swell * 0.5, nS || noise2D(seed + 4), 1.1 / D, extra);
}

// Droplet placement around a built shape: returns [{x, y, z, r}]
export function placeDroplets(info, count, seed) {
  if (!info || count <= 0) return [];
  const rand = rng(seed * 31 + 7);
  const { phi, W, H, D, offX, offY, wEm, hEm } = info;
  const at = (x, y) => {
    const i = (x + offX) * D - 0.5, j = (offY - y) * D - 0.5;
    if (i < 0 || j < 0 || i > W - 1 || j > H - 1) return -1;
    return sampleBilinear(phi, W, H, i, j);
  };
  const out = [];
  const mx = wEm / 2 + 0.45, my = hEm / 2 + 0.4;
  for (let a = 0; a < count * 60 && out.length < count; a++) {
    const big = rand() < 0.25;
    const r = big ? 0.06 + rand() * 0.05 : 0.022 + rand() * 0.035;
    const x = (rand() * 2 - 1) * mx, y = (rand() * 2 - 1) * my;
    const clear = r + 0.06;
    let ok = at(x, y) < 0;
    for (let s = 0; ok && s < 8; s++) {
      const an = (s / 8) * Math.PI * 2;
      if (at(x + Math.cos(an) * clear, y + Math.sin(an) * clear) > -0.02) ok = false;
    }
    if (!ok) continue;
    // prefer drops that sit near the ink
    let near = false;
    for (let s = 0; s < 8 && !near; s++) {
      const an = (s / 8) * Math.PI * 2, d = r + 0.22;
      if (at(x + Math.cos(an) * d, y + Math.sin(an) * d) > 0) near = true;
    }
    if (!near && rand() < 0.7) continue;
    if (out.some((o) => Math.hypot(o.x - x, o.y - y) < o.r + r + 0.05)) continue;
    out.push({ x, y, z: (rand() - 0.5) * 0.3, r, phase: rand() * Math.PI * 2 });
  }
  return out;
}
