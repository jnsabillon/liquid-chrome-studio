// fonts.js — curated Google Fonts that inflate well, plus your own uploaded fonts.

export const FONTS = [
  { family: 'Modak', css: 'Modak', weight: 400, tag: 'Blobby' },
  { family: 'Bagel Fat One', css: 'Bagel+Fat+One', weight: 400, tag: 'Blobby' },
  { family: 'Darumadrop One', css: 'Darumadrop+One', weight: 400, tag: 'Blobby' },
  { family: 'Titan One', css: 'Titan+One', weight: 400, tag: 'Blobby' },
  { family: 'Chango', css: 'Chango', weight: 400, tag: 'Blobby' },
  { family: 'Sniglet', css: 'Sniglet:wght@800', weight: 800, tag: 'Rounded' },
  { family: 'Fredoka', css: 'Fredoka:wght@700', weight: 700, tag: 'Rounded' },
  { family: 'Coiny', css: 'Coiny', weight: 400, tag: 'Rounded' },
  { family: 'Pacifico', css: 'Pacifico', weight: 400, tag: 'Script' },
  { family: 'Sedgwick Ave Display', css: 'Sedgwick+Ave+Display', weight: 400, tag: 'Script' },
  { family: 'Shrikhand', css: 'Shrikhand', weight: 400, tag: 'Script' },
  { family: 'Lobster', css: 'Lobster', weight: 400, tag: 'Script' },
  { family: 'Gloria Hallelujah', css: 'Gloria+Hallelujah', weight: 400, tag: 'Script' },
  { family: 'Permanent Marker', css: 'Permanent+Marker', weight: 400, tag: 'Script' },
  { family: 'Kablammo', css: 'Kablammo', weight: 400, tag: 'Warped' },
  { family: 'Rubik Wet Paint', css: 'Rubik+Wet+Paint', weight: 400, tag: 'Warped' },
  { family: 'Rubik Beastly', css: 'Rubik+Beastly', weight: 400, tag: 'Warped' },
  { family: 'Nosifer', css: 'Nosifer', weight: 400, tag: 'Warped' },
  { family: 'Unbounded', css: 'Unbounded:wght@900', weight: 900, tag: 'Display' },
  { family: 'Monoton', css: 'Monoton', weight: 400, tag: 'Display' },
  { family: 'Climate Crisis', css: 'Climate+Crisis', weight: 400, tag: 'Display' },
  { family: 'Bungee', css: 'Bungee', weight: 400, tag: 'Display' },
  { family: 'Caprasimo', css: 'Caprasimo', weight: 400, tag: 'Display' },
  { family: 'Righteous', css: 'Righteous', weight: 400, tag: 'Display' },
];

export const DEFAULT_FONT = 'Modak';

const cssPromises = new Map();

export function findFont(family) {
  return FONTS.find((f) => f.family === family) || FONTS.find((f) => f.family === DEFAULT_FONT);
}

function loadCss(f) {
  if (f.custom) return Promise.resolve();
  if (cssPromises.has(f.family)) return cssPromises.get(f.family);
  const p = new Promise((resolve) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = `https://fonts.googleapis.com/css2?family=${f.css}&display=block`;
    link.onload = () => resolve();
    link.onerror = () => resolve();
    document.head.appendChild(link);
  });
  cssPromises.set(f.family, p);
  return p;
}

export function preloadFontCss() { FONTS.forEach((f) => loadCss(f)); }

const timeout = (ms) => new Promise((r) => setTimeout(r, ms));

// Resolves once the face is ready for canvas drawing (or after a timeout, with a fallback face).
export async function ensureFont(family) {
  const f = findFont(family);
  await Promise.race([loadCss(f), timeout(6000)]);
  try {
    await Promise.race([document.fonts.load(`${f.weight} 80px "${f.family}"`), timeout(6000)]);
  } catch { /* fall back silently */ }
  return f;
}

// ---------- uploaded fonts (kept in this browser via IndexedDB) ----------
function openDB() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('liquid-chrome-studio', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('fonts');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function storeFont(name, buf) {
  try {
    const db = await openDB();
    db.transaction('fonts', 'readwrite').objectStore('fonts').put(buf, name);
  } catch { /* storage unavailable: font lasts for this session */ }
}

async function registerFace(family, buf) {
  const face = new FontFace(family, buf);
  await face.load();
  document.fonts.add(face);
  if (!FONTS.some((f) => f.family === family)) FONTS.unshift({ family, css: null, weight: 400, tag: 'Yours', custom: true });
  return findFont(family);
}

export async function addFontFile(file) {
  const buf = await file.arrayBuffer();
  const family = 'My ' + file.name.replace(/\.[^.]+$/, '').replace(/["\\]/g, '').slice(0, 36);
  const f = await registerFace(family, buf.slice(0));
  storeFont(family, buf);
  return f;
}

export async function restoreFonts() {
  try {
    const db = await openDB();
    const rows = await new Promise((resolve) => {
      const out = [];
      const req = db.transaction('fonts').objectStore('fonts').openCursor();
      req.onsuccess = () => { const c = req.result; if (c) { out.push([c.key, c.value]); c.continue(); } else resolve(out); };
      req.onerror = () => resolve(out);
    });
    for (const [name, buf] of rows) { try { await registerFace(name, buf); } catch { /* skip broken */ } }
  } catch { /* no storage */ }
}
