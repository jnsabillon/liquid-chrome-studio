// Unit tests for js/imagecore.js. Run with: node --test scripts/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  hasTransparency, alphaMask, borderColor, keyBackground, tileMask, flattenOnWhite,
  shapeMask, usesKeying, bleedColors, reliefMap, averageColor, gaussBlur,
} from '../js/imagecore.js';

// RGBA test image from fn(i, j) -> [r, g, b, a = 255]
function img(w, h, fn) {
  const a = new Uint8ClampedArray(w * h * 4);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const [r, g, b, al = 255] = fn(i, j);
      a.set([r, g, b, al], (j * w + i) * 4);
    }
  }
  return a;
}
const at = (m, w, i, j) => m[j * w + i];
const px = (rgba, w, i, j) => Array.from(rgba.slice((j * w + i) * 4, (j * w + i) * 4 + 4));

// 21x21 white image with a black ring (radius 5..7) around a white center
const RING = img(21, 21, (i, j) => {
  const d = Math.hypot(i - 10, j - 10);
  return d >= 5 && d <= 7 ? [0, 0, 0] : [255, 255, 255];
});

test('hasTransparency: opaque images have none', () => {
  assert.equal(hasTransparency(img(10, 10, () => [0, 0, 0]), 10, 10), false);
});

test('hasTransparency: a cut-out area counts', () => {
  assert.equal(hasTransparency(img(10, 10, (i) => [0, 0, 0, i < 2 ? 0 : 255]), 10, 10), true);
});

test('hasTransparency: a few stray pixels (under 0.5%) do not', () => {
  const src = img(20, 20, (i, j) => [0, 0, 0, i === 3 && j === 3 ? 0 : 255]);
  assert.equal(hasTransparency(src, 20, 20), false);
});

test('alphaMask maps alpha to 0..1', () => {
  const m = alphaMask(img(2, 1, (i) => [0, 0, 0, i ? 255 : 0]), 2, 1);
  assert.deepEqual(Array.from(m), [0, 1]);
});

test('borderColor is the median of the border pixels', () => {
  assert.deepEqual(borderColor(RING, 21, 21), [255, 255, 255]);
});

test('keyBackground keeps enclosed background-colored areas by default', () => {
  const m = keyBackground(RING, 21, 21, { tolerance: 0.25 });
  assert.equal(at(m, 21, 0, 0), 0, 'corner is background');
  assert.equal(at(m, 21, 10, 4), 1, 'ring stays');
  assert.equal(at(m, 21, 10, 10), 1, 'enclosed center stays');
});

test('keyBackground with innerCut also removes enclosed areas', () => {
  const m = keyBackground(RING, 21, 21, { tolerance: 0.25, innerCut: true });
  assert.equal(at(m, 21, 10, 10), 0);
  assert.equal(at(m, 21, 10, 4), 1);
});

test('keyBackground tolerance sets how close to the background color still counts', () => {
  // light grey border (250) with a slightly darker (240) pixel next to it and a black square inside
  const src = img(9, 9, (i, j) => {
    if (i === 1 && j === 4) return [240, 240, 240];
    if (i >= 3 && i <= 5 && j >= 3 && j <= 5) return [0, 0, 0];
    return [250, 250, 250];
  });
  assert.equal(at(keyBackground(src, 9, 9, { tolerance: 0.25 }), 9, 1, 4), 0);
  assert.equal(at(keyBackground(src, 9, 9, { tolerance: 0 }), 9, 1, 4), 1);
  assert.equal(at(keyBackground(src, 9, 9, { tolerance: 0.25 }), 9, 4, 4), 1);
});

test('tileMask is solid inside, along the edges, and rounds the corners', () => {
  const m = tileMask(100, 50, 0.1); // corner radius 5 px
  assert.equal(at(m, 100, 50, 25), 1);
  assert.equal(at(m, 100, 50, 0), 1, 'top edge midpoint');
  assert.equal(at(m, 100, 0, 25), 1, 'left edge midpoint');
  assert.equal(at(m, 100, 0, 0), 0, 'corner pixel');
});

test('flattenOnWhite puts transparent pixels on white', () => {
  const out = flattenOnWhite(img(2, 1, (i) => (i ? [255, 0, 0, 255] : [0, 0, 0, 0])));
  assert.deepEqual(px(out, 2, 0, 0), [255, 255, 255, 255]);
  assert.deepEqual(px(out, 2, 1, 0), [255, 0, 0, 255]);
});

test('shapeMask picks the tile, the alpha channel or background keying', () => {
  const clear = img(10, 10, (i) => [255, 0, 0, i < 5 ? 0 : 255]);
  assert.equal(usesKeying({ shape: 'cutout' }, true), false);
  assert.equal(usesKeying({ shape: 'cutout' }, false), true);
  assert.equal(usesKeying({ shape: 'full' }, false), false);
  assert.equal(at(shapeMask(clear, 10, 10, { shape: 'cutout' }, true), 10, 2, 5), 0);
  assert.equal(at(shapeMask(clear, 10, 10, { shape: 'cutout' }, true), 10, 7, 5), 1);
  assert.equal(at(shapeMask(clear, 10, 10, { shape: 'full' }, true), 10, 2, 5), 1);
  assert.equal(at(shapeMask(RING, 21, 21, { shape: 'cutout', tolerance: 0.25, innerCut: false }, false), 21, 0, 0), 0);
});

test('bleedColors keeps inside colors and fills outside from the nearest inside color', () => {
  const w = 8;
  const src = img(w, 1, (i) => (i < 2 ? [255, 0, 0] : i > 5 ? [0, 0, 255] : [0, 0, 0, 0]));
  const mask = Float32Array.from({ length: w }, (_, i) => (i < 2 || i > 5 ? 1 : 0));
  const out = bleedColors(src, mask, w, 1);
  assert.deepEqual(px(out, w, 0, 0), [255, 0, 0, 255]);
  assert.deepEqual(px(out, w, 7, 0), [0, 0, 255, 255]);
  const [r2, , b2] = px(out, w, 2, 0);
  const [r5, , b5] = px(out, w, 5, 0);
  assert.ok(r2 > b2, `x=2 should lean red, got r${r2} b${b2}`);
  assert.ok(b5 > r5, `x=5 should lean blue, got r${r5} b${b5}`);
  for (let i = 0; i < w; i++) assert.equal(out[i * 4 + 3], 255);
});

test('reliefMap: Raise light lifts light parts, Raise dark inverts, outside stays 0', () => {
  const w = 4;
  const src = img(w, 1, (i) => [[255, 255, 255], [0, 0, 0], [128, 128, 128], [255, 255, 255]][i]);
  const mask = Float32Array.from([1, 1, 1, 0]);
  const light = reliefMap(src, mask, w, 1, { raise: 'light', sigma: 0 });
  const dark = reliefMap(src, mask, w, 1, { raise: 'dark', sigma: 0 });
  assert.ok(Math.abs(light[0] - 1) < 1e-6 && Math.abs(light[1]) < 1e-6, `light ${Array.from(light)}`);
  assert.ok(Math.abs(dark[0]) < 1e-6 && Math.abs(dark[1] - 1) < 1e-6, `dark ${Array.from(dark)}`);
  assert.ok(light[2] > 0.3 && light[2] < 0.7);
  assert.equal(light[3], 0);
  assert.equal(dark[3], 0);
});

test('reliefMap is all zeros for a single-color shape', () => {
  const src = img(4, 4, () => [200, 40, 40]);
  const r = reliefMap(src, new Float32Array(16).fill(1), 4, 4, { raise: 'light', sigma: 0 });
  assert.ok(r.every((v) => v === 0));
});

test('averageColor leans toward vivid colors and falls back to white', () => {
  const src = img(2, 1, (i) => (i ? [255, 0, 0] : [128, 128, 128]));
  const [r, g, b] = averageColor(src, Float32Array.from([1, 1]), 2, 1);
  assert.ok(r > 200 && g < 100 && b < 100, `got ${r},${g},${b}`);
  assert.deepEqual(averageColor(src, new Float32Array(2), 2, 1), [255, 255, 255]);
});

test('gaussBlur spreads a spike but keeps its total away from the edges', () => {
  const W = 40, H = 40, m = new Float32Array(W * H);
  m[20 * W + 20] = 100;
  const out = gaussBlur({ m, W, H }, 2).m;
  const sum = out.reduce((a, v) => a + v, 0);
  assert.ok(Math.abs(sum - 100) < 1, `sum ${sum}`);
  assert.ok(out[20 * W + 20] < 50);
});
