// images.js — uploaded images: decode, keep in this browser (IndexedDB), and build what an
// image layer needs for its current settings: outline mask, color texture, relief map.
import * as THREE from 'three';
import { dbPut, dbGet, dbDelete, dbKeys } from './db.js';
import { hasTransparency, shapeMask, usesKeying, bleedColors, reliefMap, averageColor, flattenOnWhite } from './imagecore.js';

export const MAX_SIDE = 1024; // uploads are downscaled to this longest side
const SIZE_EM = 2.4;          // longest side of an image layer, in em
const THUMB = 64;
const KEEP_DERIVED = 6;       // cached setting combinations per image

const assets = new Map(); // id -> Promise<Asset | null>
const ready = new Map();  // id -> Asset

export function isImageFile(f) {
  if (!f) return false;
  if (/^image\/(png|jpe?g)$/i.test(f.type || '')) return true;
  return !f.type && /\.(png|jpe?g)$/i.test(f.name || '');
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('This image could not be decoded'));
    img.src = src;
  });
}

const canvasBlob = (c) => new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('encode failed'))), 'image/png'));
const blobToDataURL = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result);
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});

// Draws the image into a canvas no larger than maxSide, halving big photos in steps for a clean result.
function toCanvas(img, maxSide) {
  const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
  if (!w || !h) throw new Error('empty image');
  const s = Math.min(1, maxSide / Math.max(w, h));
  const tw = Math.max(1, Math.round(w * s)), th = Math.max(1, Math.round(h * s));
  let src = img, sw = w, sh = h;
  while (sw > tw * 2 && sh > th * 2) {
    const c = document.createElement('canvas');
    c.width = Math.round(sw / 2); c.height = Math.round(sh / 2);
    const g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(src, 0, 0, c.width, c.height);
    src = c; sw = c.width; sh = c.height;
  }
  const out = document.createElement('canvas');
  out.width = tw; out.height = th;
  const g = out.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, 0, 0, tw, th);
  return out;
}

function makeAsset(id, name, canvas, blob) {
  const w = canvas.width, h = canvas.height;
  const rgba = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  const t = document.createElement('canvas');
  const s = THUMB / Math.max(w, h);
  t.width = Math.max(1, Math.round(w * s)); t.height = Math.max(1, Math.round(h * s));
  const tg = t.getContext('2d');
  tg.imageSmoothingQuality = 'high';
  tg.drawImage(canvas, 0, 0, t.width, t.height);
  return { id, name, w, h, rgba, transparent: hasTransparency(rgba, w, h), blob, thumb: t.toDataURL('image/png'), derived: new Map() };
}

function remember(asset) {
  ready.set(asset.id, asset);
  assets.set(asset.id, Promise.resolve(asset));
  return asset;
}

// Decodes, downscales and stores an uploaded file. Returns { id, name, stored }.
export async function addImageFile(file) {
  const url = URL.createObjectURL(file);
  let canvas;
  try { canvas = toCanvas(await loadImage(url), MAX_SIDE); } finally { URL.revokeObjectURL(url); }
  const blob = await canvasBlob(canvas);
  const id = 'im' + Date.now().toString(36) + Math.floor(Math.random() * 1e8).toString(36);
  const name = (file.name || '').replace(/\.[^.]+$/, '').trim().slice(0, 40) || 'Image';
  const asset = remember(makeAsset(id, name, canvas, blob));
  let stored = true;
  try { await dbPut('images', id, { blob, name, w: asset.w, h: asset.h }); } catch { stored = false; }
  return { id, name, stored };
}

// Resolves to the image, or null when it isn't stored in this browser.
export function ensureImage(id) {
  if (!id) return Promise.resolve(null);
  if (!assets.has(id)) {
    const p = (async () => {
      try {
        const rec = await dbGet('images', id);
        if (!rec || !rec.blob) return null;
        const url = URL.createObjectURL(rec.blob);
        try {
          const canvas = toCanvas(await loadImage(url), MAX_SIDE);
          return remember(makeAsset(id, rec.name || 'Image', canvas, rec.blob));
        } finally { URL.revokeObjectURL(url); }
      } catch { return null; }
    })();
    assets.set(id, p);
    p.then((a) => { if (!a && assets.get(id) === p) assets.delete(id); }); // let a later import retry
  }
  return assets.get(id);
}

export const peekImage = (id) => ready.get(id) || null;

// What the inspector needs: thumbnail and whether the background color is being keyed out.
export function imageInfo(id, I) {
  const a = peekImage(id);
  return a ? { thumb: a.thumb, keying: usesKeying(I, a.transparent), w: a.w, h: a.h } : null;
}

// ---------- products per setting combination (cached, least recently used dropped) ----------
function maskKey(asset, I) {
  if (I.shape === 'full') return 'full';
  if (asset.transparent) return 'alpha';
  return `key:${(+I.tolerance).toFixed(3)}:${I.innerCut ? 1 : 0}`;
}

function derived(asset, I) {
  const key = maskKey(asset, I);
  let d = asset.derived.get(key);
  if (d) { asset.derived.delete(key); asset.derived.set(key, d); return d; }
  const { w, h, rgba } = asset;
  const mask = shapeMask(rgba, w, h, I, asset.transparent);
  const mc = document.createElement('canvas');
  mc.width = w; mc.height = h;
  const md = new ImageData(w, h);
  let area = 0;
  for (let k = 0; k < w * h; k++) {
    const o = k * 4;
    md.data[o] = md.data[o + 1] = md.data[o + 2] = 255;
    md.data[o + 3] = mask[k] * 255;
    area += mask[k];
  }
  mc.getContext('2d').putImageData(md, 0, 0);
  // full tiles of see-through images are printed on white, like a sticker on a card
  const colors = I.shape === 'full' && asset.transparent ? flattenOnWhite(rgba) : rgba;
  d = { mask, maskCanvas: mc, colors, empty: area < 4, texture: null, accent: null, relief: new Map() };
  asset.derived.set(key, d);
  while (asset.derived.size > KEEP_DERIVED) {
    const [oldKey, old] = asset.derived.entries().next().value;
    asset.derived.delete(oldKey);
    if (old.texture) old.texture.dispose();
  }
  return d;
}

export function textureFor(asset, I) {
  const d = derived(asset, I);
  if (!d.texture) {
    const c = document.createElement('canvas');
    c.width = asset.w; c.height = asset.h;
    c.getContext('2d').putImageData(new ImageData(bleedColors(d.colors, d.mask, asset.w, asset.h), asset.w, asset.h), 0, 0);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    t.name = asset.name;
    d.texture = t;
  }
  return d.texture;
}

// A representative color (hex) for droplets around the layer.
export function accentFor(asset, I) {
  const d = derived(asset, I);
  if (!d.accent) {
    const [r, g, b] = averageColor(d.colors, d.mask, asset.w, asset.h);
    d.accent = '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
  }
  return d.accent;
}

function reliefFor(asset, I, d, melt) {
  const sigma = Math.max(1, Math.max(asset.w, asset.h) * (0.003 + 0.01 * melt));
  const key = `${I.raise}:${sigma.toFixed(1)}`;
  let r = d.relief.get(key);
  if (!r) {
    r = reliefMap(d.colors, d.mask, asset.w, asset.h, { raise: I.raise, sigma });
    d.relief.set(key, r);
    if (d.relief.size > 4) d.relief.delete(d.relief.keys().next().value);
  }
  return r;
}

// Source for buildLiquid(), or null when nothing is left after the cutout.
export function imageSource(asset, I, L) {
  const d = derived(asset, I);
  if (d.empty) return null;
  const s = SIZE_EM / Math.max(asset.w, asset.h);
  return {
    kind: 'image',
    maskCanvas: d.maskCanvas,
    wEm: asset.w * s,
    hEm: asset.h * s,
    relief: I.relief > 0.001 ? { map: reliefFor(asset, I, d, L.melt), w: asset.w, h: asset.h } : null,
    reliefH: I.relief * 0.14,
  };
}

// ---------- scene files ----------
export async function sceneImages(ids) {
  const out = {};
  for (const id of ids) {
    const a = await ensureImage(id);
    if (a) out[id] = { name: a.name, dataUrl: await blobToDataURL(a.blob) };
  }
  return out;
}

export async function importSceneImages(map) {
  if (!map || typeof map !== 'object') return;
  for (const [id, rec] of Object.entries(map)) {
    if (!rec || typeof rec.dataUrl !== 'string' || !/^data:image\/(png|jpeg);base64,/.test(rec.dataUrl)) continue;
    if (peekImage(id)) continue;
    try {
      const canvas = toCanvas(await loadImage(rec.dataUrl), MAX_SIDE);
      const blob = await canvasBlob(canvas);
      const name = String(rec.name || 'Image').slice(0, 40);
      const asset = remember(makeAsset(id, name, canvas, blob));
      try { await dbPut('images', id, { blob, name, w: asset.w, h: asset.h }); } catch { /* kept for this session */ }
    } catch { /* skip an unreadable image */ }
  }
}

// Deletes stored images that no layer uses any more.
export async function pruneImages(keepIds) {
  try {
    const keep = new Set(keepIds);
    for (const k of await dbKeys('images')) if (!keep.has(k) && !ready.has(k)) await dbDelete('images', k);
  } catch { /* no storage */ }
}
