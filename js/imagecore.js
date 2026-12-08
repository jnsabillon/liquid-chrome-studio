// imagecore.js — pure pixel processing for image layers (masks, color bleeding, relief).
// No DOM and no three.js, so it runs and is unit-tested in Node as well as the browser.
// Images are RGBA byte arrays (w*h*4, top row first). Masks and fields are Float32Array (w*h), 0..1.

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const RGB_MAX = Math.sqrt(3) * 255; // largest possible RGB distance

// ---------- blur: three box passes approximate a Gaussian ----------
function boxSizes(sigma) {
  const n = 3;
  const wIdeal = Math.sqrt((12 * sigma * sigma) / n + 1);
  let wl = Math.floor(wIdeal); if (wl % 2 === 0) wl--;
  const wu = wl + 2;
  const mIdeal = (12 * sigma * sigma - n * wl * wl - 4 * n * wl - 3 * n) / (-4 * wl - 4);
  const mm = Math.round(mIdeal);
  return [0, 1, 2].map((i) => (i < mm ? wl : wu));
}

function blurLine(src, dst, n, stride, off, r) {
  const inv = 1 / (2 * r + 1);
  let acc = 0;
  for (let k = 0; k <= r && k < n; k++) acc += src[off + k * stride];
  for (let x = 0; x < n; x++) {
    dst[off + x * stride] = acc * inv;
    const add = x + r + 1, rem = x - r;
    if (add < n) acc += src[off + add * stride];
    if (rem >= 0) acc -= src[off + rem * stride];
  }
}

// Blurs f.m (W*H) in place and returns { m, W, H }.
export function gaussBlur(f, sigma) {
  const { W, H } = f;
  let a = f.m, b = new Float32Array(W * H);
  for (const w of boxSizes(sigma)) {
    const r = (w - 1) >> 1;
    if (r < 1) continue;
    for (let j = 0; j < H; j++) blurLine(a, b, W, 1, j * W, r);
    for (let i = 0; i < W; i++) blurLine(b, a, H, W, i, r);
  }
  return { m: a, W, H };
}

// ---------- masks ----------
// True when at least 0.5% of the pixels are noticeably see-through.
export function hasTransparency(rgba, w, h) {
  const n = w * h;
  const need = Math.max(1, Math.ceil(n * 0.005));
  let count = 0;
  for (let k = 0; k < n; k++) if (rgba[k * 4 + 3] < 250 && ++count >= need) return true;
  return false;
}

export function alphaMask(rgba, w, h) {
  const n = w * h, m = new Float32Array(n);
  for (let k = 0; k < n; k++) m[k] = rgba[k * 4 + 3] / 255;
  return m;
}

// Per-channel median of the 1-pixel border: the likely background color.
export function borderColor(rgba, w, h) {
  const ch = [[], [], []];
  const push = (i, j) => { const o = (j * w + i) * 4; ch[0].push(rgba[o]); ch[1].push(rgba[o + 1]); ch[2].push(rgba[o + 2]); };
  for (let i = 0; i < w; i++) { push(i, 0); if (h > 1) push(i, h - 1); }
  for (let j = 1; j < h - 1; j++) { push(0, j); if (w > 1) push(w - 1, j); }
  return ch.map((a) => { a.sort((x, y) => x - y); return a[a.length >> 1]; });
}

// Removes the background color. By default only background connected to the border goes
// (a flood fill), so enclosed areas of the same color stay solid; innerCut removes those too.
export function keyBackground(rgba, w, h, { tolerance = 0.25, innerCut = false } = {}) {
  const n = w * h;
  const bg = borderColor(rgba, w, h);
  const thr = (0.02 + 0.48 * clamp01(tolerance)) * RGB_MAX;
  const thr2 = thr * thr;
  const near = new Uint8Array(n);
  for (let k = 0; k < n; k++) {
    const o = k * 4;
    const dr = rgba[o] - bg[0], dg = rgba[o + 1] - bg[1], db = rgba[o + 2] - bg[2];
    near[k] = dr * dr + dg * dg + db * db <= thr2 ? 1 : 0;
  }
  let gone = near;
  if (!innerCut) {
    gone = new Uint8Array(n);
    const queue = new Int32Array(n);
    let head = 0, tail = 0;
    const seed = (k) => { if (near[k] && !gone[k]) { gone[k] = 1; queue[tail++] = k; } };
    for (let i = 0; i < w; i++) { seed(i); seed((h - 1) * w + i); }
    for (let j = 0; j < h; j++) { seed(j * w); seed(j * w + w - 1); }
    while (head < tail) {
      const k = queue[head++], i = k % w;
      if (i > 0) seed(k - 1);
      if (i < w - 1) seed(k + 1);
      if (k >= w) seed(k - w);
      if (k < n - w) seed(k + w);
    }
  }
  const m = new Float32Array(n);
  for (let k = 0; k < n; k++) m[k] = gone[k] ? 0 : 1;
  return m;
}

// The whole image as a rounded rectangle (antialiased), corner radius = radiusFrac of the shorter side.
export function tileMask(w, h, radiusFrac = 0.1) {
  const r = Math.max(1, radiusFrac * Math.min(w, h));
  const m = new Float32Array(w * h);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const x = i + 0.5, y = j + 0.5;
      const dx = Math.max(r - x, 0, x - (w - r)), dy = Math.max(r - y, 0, y - (h - r));
      m[j * w + i] = clamp01(r - Math.hypot(dx, dy) + 0.5);
    }
  }
  return m;
}

// I = layer image settings { shape, tolerance, innerCut }; transparent = the image has see-through pixels.
export function usesKeying(I, transparent) {
  return I.shape !== 'full' && !transparent;
}

export function shapeMask(rgba, w, h, I, transparent) {
  if (I.shape === 'full') return tileMask(w, h, 0.1);
  if (transparent) return alphaMask(rgba, w, h);
  return keyBackground(rgba, w, h, I);
}

// ---------- colors ----------
export function flattenOnWhite(rgba) {
  const out = new Uint8ClampedArray(rgba.length);
  for (let o = 0; o < rgba.length; o += 4) {
    const a = rgba[o + 3] / 255, wht = 255 * (1 - a);
    out[o] = rgba[o] * a + wht;
    out[o + 1] = rgba[o + 1] * a + wht;
    out[o + 2] = rgba[o + 2] * a + wht;
    out[o + 3] = 255;
  }
  return out;
}

// Push-pull fill: pixels inside the mask (>= 0.5) keep their color; every other pixel takes the
// color of the nearby inside pixels, so sampling just past the outline shows edge colors.
// Returns an opaque RGBA array.
export function bleedColors(rgba, mask, w, h) {
  let W = w, H = h;
  let C = new Float32Array(W * H * 3), A = new Float32Array(W * H);
  for (let k = 0; k < W * H; k++) {
    const a = mask[k] >= 0.5 ? 1 : 0;
    A[k] = a;
    C[k * 3] = rgba[k * 4] * a;
    C[k * 3 + 1] = rgba[k * 4 + 1] * a;
    C[k * 3 + 2] = rgba[k * 4 + 2] * a;
  }
  const levels = [{ C, A, W, H }];
  // push: premultiplied averages down to 1x1
  while (W > 1 || H > 1) {
    const nW = Math.max(1, (W + 1) >> 1), nH = Math.max(1, (H + 1) >> 1);
    const nC = new Float32Array(nW * nH * 3), nA = new Float32Array(nW * nH);
    for (let j = 0; j < nH; j++) {
      for (let i = 0; i < nW; i++) {
        let r = 0, g = 0, b = 0, a = 0, c = 0;
        for (let dj = 0; dj < 2; dj++) {
          const jj = 2 * j + dj; if (jj >= H) continue;
          for (let di = 0; di < 2; di++) {
            const ii = 2 * i + di; if (ii >= W) continue;
            const k = jj * W + ii;
            r += C[k * 3]; g += C[k * 3 + 1]; b += C[k * 3 + 2]; a += A[k]; c++;
          }
        }
        const o = j * nW + i;
        nC[o * 3] = r / c; nC[o * 3 + 1] = g / c; nC[o * 3 + 2] = b / c; nA[o] = a / c;
      }
    }
    C = nC; A = nA; W = nW; H = nH;
    levels.push({ C, A, W, H });
  }
  const top = levels[levels.length - 1];
  for (let k = 0; k < top.W * top.H; k++) {
    const a = top.A[k];
    if (a > 0) { top.C[k * 3] /= a; top.C[k * 3 + 1] /= a; top.C[k * 3 + 2] /= a; }
    top.A[k] = 1;
  }
  // pull: fill each finer level from the (already filled) coarser one
  for (let l = levels.length - 2; l >= 0; l--) {
    const F = levels[l], P = levels[l + 1];
    for (let j = 0; j < F.H; j++) {
      const y = Math.min(P.H - 1, Math.max(0, (j + 0.5) / 2 - 0.5));
      const y0 = Math.floor(y), y1 = Math.min(P.H - 1, y0 + 1), fy = y - y0;
      for (let i = 0; i < F.W; i++) {
        const k = j * F.W + i, a = F.A[k];
        if (a >= 1) continue;
        const x = Math.min(P.W - 1, Math.max(0, (i + 0.5) / 2 - 0.5));
        const x0 = Math.floor(x), x1 = Math.min(P.W - 1, x0 + 1), fx = x - x0;
        const k00 = (y0 * P.W + x0) * 3, k10 = (y0 * P.W + x1) * 3, k01 = (y1 * P.W + x0) * 3, k11 = (y1 * P.W + x1) * 3;
        for (let c = 0; c < 3; c++) {
          const top0 = P.C[k00 + c] + (P.C[k10 + c] - P.C[k00 + c]) * fx;
          const bot0 = P.C[k01 + c] + (P.C[k11 + c] - P.C[k01 + c]) * fx;
          F.C[k * 3 + c] += (1 - a) * (top0 + (bot0 - top0) * fy);
        }
        F.A[k] = 1;
      }
    }
  }
  const L0 = levels[0].C;
  const out = new Uint8ClampedArray(w * h * 4);
  for (let k = 0; k < w * h; k++) {
    out[k * 4] = L0[k * 3]; out[k * 4 + 1] = L0[k * 3 + 1]; out[k * 4 + 2] = L0[k * 3 + 2]; out[k * 4 + 3] = 255;
  }
  return out;
}

// Average color inside the mask, weighted toward saturated pixels so a colorful image gives a
// colorful accent instead of a muddy mean. Returns [r, g, b] (0..255); white when the mask is empty.
export function averageColor(rgba, mask, w, h) {
  let r = 0, g = 0, b = 0, s = 0;
  for (let k = 0; k < w * h; k++) {
    if (mask[k] < 0.5) continue;
    const o = k * 4, R = rgba[o], G = rgba[o + 1], B = rgba[o + 2];
    const mx = Math.max(R, G, B), mn = Math.min(R, G, B);
    const sat = mx > 0 ? (mx - mn) / mx : 0;
    const wt = 0.05 + sat * sat;
    r += R * wt; g += G * wt; b += B * wt; s += wt;
  }
  if (!s) return [255, 255, 255];
  return [Math.round(r / s), Math.round(g / s), Math.round(b / s)];
}

// ---------- relief ----------
// Height field (0..1) from brightness: Raise 'light' lifts light parts, 'dark' lifts dark parts.
// Stretched so the 0.5%–99.5% brightness range inside the mask spans 0..1, zero outside the mask,
// then softened by a Gaussian of `sigma` pixels. A single-color shape gives no relief.
export function reliefMap(rgba, mask, w, h, { raise = 'light', sigma = 0 } = {}) {
  const n = w * h;
  const L = new Float32Array(n);
  const hist = new Uint32Array(256);
  let count = 0;
  for (let k = 0; k < n; k++) {
    const o = k * 4;
    let y = (0.2126 * rgba[o] + 0.7152 * rgba[o + 1] + 0.0722 * rgba[o + 2]) / 255;
    if (raise === 'dark') y = 1 - y;
    L[k] = y;
    if (mask[k] >= 0.5) { hist[Math.min(255, Math.max(0, Math.round(y * 255)))]++; count++; }
  }
  const out = new Float32Array(n);
  if (!count) return out;
  const pct = (p) => {
    const target = p * count;
    let acc = 0;
    for (let b = 0; b < 256; b++) { acc += hist[b]; if (acc >= target) return b / 255; }
    return 1;
  };
  const lo = pct(0.005), hi = pct(0.995);
  const span = hi - lo;
  if (span < 0.02) return out;
  for (let k = 0; k < n; k++) out[k] = mask[k] > 0 ? clamp01((L[k] - lo) / span) * mask[k] : 0;
  if (sigma >= 0.5) gaussBlur({ m: out, W: w, H: h }, sigma);
  return out;
}
