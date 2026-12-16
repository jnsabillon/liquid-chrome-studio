// main.js — scene, state, editing, render loop.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { buildLiquid, placeDroplets } from './inflate.js';
import { createLiquidMaterial, applyLook, applyFlow, applyImageLook, LOOKS, ENV_PRESETS, EnvRig, createPost, Sparkles } from './look.js';
import { ensureFont, restoreFonts, DEFAULT_FONT } from './fonts.js';
import { isImageFile, addImageFile, ensureImage, imageInfo, imageSource, textureFor, accentFor, sceneImages, importSceneImages, pruneImages } from './images.js';
import { buildPanels } from './panels.js';
import { toast } from './ui.js';
import { getDownloads, saveFile, exportPNG, recordVideo, exportGLB } from './export.js';

const STORE_KEY = 'lcs:scene:v1';
const clone = (o) => JSON.parse(JSON.stringify(o));
const r4 = (v) => Math.round(v * 10000) / 10000;
let counter = 0;
const newId = () => 'o' + Date.now().toString(36) + (counter++).toString(36);

const BASE_LIQUID = { master: 0.5, melt: 0.42, wobble: 0.32, wobbleScale: 1.6, swell: 0.3, drips: 0, dripLength: 0.55, flow: 0.3, flowSpeed: 0.35, droplets: 4, inflate: 1, seed: 1 };

function merge(a, b) {
  for (const k in b) {
    const v = b[k];
    if (v && typeof v === 'object' && !Array.isArray(v) && a[k] && typeof a[k] === 'object' && !Array.isArray(a[k])) merge(a[k], v);
    else a[k] = v;
  }
  return a;
}

function makeObject(type, over = {}) {
  const o = {
    id: newId(), type, visible: true,
    liquid: clone(BASE_LIQUID),
    look: { preset: 'mercury', ...clone(LOOKS.mercury) },
    transform: { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
  };
  if (type === 'text') o.text = { content: 'liquid', family: DEFAULT_FONT, letterSpacing: 0, lineHeight: 0.95, align: 0.5, thicken: 0 };
  if (type === 'star') {
    o.star = { points: 4, sharpness: 0.42, stretch: 0.25 };
    Object.assign(o.liquid, { master: 0.12, melt: 0.08, wobble: 0.06, swell: 0, flow: 0.12, droplets: 0 });
    o.look = { preset: 'holo', ...clone(LOOKS.holo) };
  }
  if (type === 'blob') {
    o.blob = { shapeSeed: Math.floor(Math.random() * 99999), complexity: 0.55 };
    Object.assign(o.liquid, { master: 0.75, melt: 0.7, wobble: 0.5, swell: 0.45, flow: 0.45, droplets: 2 });
    o.look = { preset: 'holo', ...clone(LOOKS.holo) };
  }
  if (type === 'image') {
    // id points at the picture in IndexedDB (see images.js)
    o.image = { id: '', name: 'Image', shape: 'cutout', tolerance: 0.25, innerCut: false, colors: 1, chrome: 0.75, relief: 0.4, raise: 'light' };
    Object.assign(o.liquid, { master: 0.2, melt: 0.17, wobble: 0.13, swell: 0.12, flow: 0.12, droplets: 3 });
  }
  return merge(o, over);
}

function defaultScene() {
  return {
    envPreset: 'neon', env: clone(ENV_PRESETS.neon), envRotation: 0, envSpin: 0.06, envStrength: 1,
    background: { mode: 'glow', color: '#040406', glow: '#17121f' },
    fx: { bloom: 0.3, bloomRadius: 0.35, bloomThreshold: 2.2, glints: 0.6, glintLength: 1, glintRays: 4, grain: 0.22, ca: 0.35, vignette: 0.45, exposure: 1 },
    sparkles: { count: 120, size: 1, brightness: 1.6, twinkle: 1, color: '#ffffff' },
    camera: { fov: 32, orbit: 0, position: [0, 0.15, 8.2], target: [0, 0, 0] },
    motion: true,
  };
}

function exampleState() {
  return {
    version: 1,
    objects: [
      makeObject('text', {
        text: { content: 'liquid', family: 'Modak', lineHeight: 0.9, letterSpacing: 0.05 },
        liquid: { master: 0.55, melt: 0.47, wobble: 0.36, swell: 0.33, flow: 0.33, droplets: 6, inflate: 1.05, seed: 3 },
        transform: { position: [-0.15, 0.42, 0], rotation: [0, 0.08, 0], scale: [1.55, 1.55, 1.55] },
      }),
      makeObject('text', {
        text: { content: 'chrome', family: 'Pacifico', thicken: 0.02 },
        liquid: { master: 0.45, melt: 0.38, wobble: 0.29, swell: 0.27, flow: 0.27, droplets: 3, seed: 8 },
        look: { preset: 'holo', ...clone(LOOKS.holo) },
        transform: { position: [0.55, -0.92, 0.45], rotation: [0.05, -0.2, 0.06], scale: [1, 1, 1] },
      }),
      makeObject('star', {
        transform: { position: [-2.3, 1.3, -0.35], rotation: [0.1, 0.35, 0.4], scale: [0.55, 0.55, 0.55] },
      }),
    ],
    scene: defaultScene(),
  };
}

function normalize(data) {
  if (!data || !Array.isArray(data.objects)) return null;
  const objects = data.objects
    .filter((o) => o && ['text', 'star', 'blob', 'image'].includes(o.type) && (o.type !== 'image' || (o.image && o.image.id)))
    .map((o) => {
      const base = makeObject(o.type);
      const m = merge(base, clone(o));
      if (!Array.isArray(m.transform.scale)) m.transform.scale = [m.transform.scale, m.transform.scale, m.transform.scale].map(Number);
      return m;
    });
  return { version: 1, objects, scene: merge(defaultScene(), clone(data.scene || {})), selectedId: data.selectedId || null };
}

// ---------- renderer & scene ----------
const canvas = document.getElementById('gl');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
} catch (e) {
  document.getElementById('boot').classList.add('failed');
  document.getElementById('boot-msg').textContent = 'This browser could not start WebGL, which the 3D type needs. Try a recent Chrome, Safari or Firefox.';
  throw e;
}
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.setClearColor(0x000000, 1);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(32, 1, 0.05, 200);
const orbit = new OrbitControls(camera, canvas);
orbit.enableDamping = true;
orbit.dampingFactor = 0.08;
orbit.minDistance = 1.2;
orbit.maxDistance = 40;
orbit.addEventListener('end', () => scheduleSave());

const tc = new TransformControls(camera, canvas);
tc.setSize(0.8);
scene.add(tc.getHelper());

const objectsRoot = new THREE.Group();
scene.add(objectsRoot);
const sparkles = new Sparkles();
scene.add(sparkles.points);
const envRig = new EnvRig(renderer);
const post = createPost(renderer, scene, camera);

let state = null;
let selectedId = null;
let envTexture = null;
let envDirty = true;
let envAngle = 0;
let time = 0;
let glowTex = null;
const runtime = new Map();
const dropGeo = new THREE.IcosahedronGeometry(1, 5);

const findObj = (id) => (state ? state.objects.find((o) => o.id === id) : null);
const selectedObj = () => findObj(selectedId);

// ---------- sizing ----------
const maxPR = Math.min(window.devicePixelRatio || 1, 1.5);
let livePR = maxPR;
// Keep horizontal framing on narrow screens: widen the vertical FOV when the view is taller than 16:11.
function effectiveFov(fov, aspect) {
  const k = Math.max(1, 1.45 / aspect);
  return (2 * Math.atan(Math.tan((fov * Math.PI) / 360) * k) * 180) / Math.PI;
}
// The open space between the side panels; the stage is centered there on desktop.
function stageRect() {
  const W = window.innerWidth;
  if (fullFrame || W <= 760 || document.body.classList.contains('ui-hidden')) return { x0: 0, x1: W };
  const L = document.querySelector('.layers').getBoundingClientRect();
  const R = document.querySelector('.inspector').getBoundingClientRect();
  return R.left > L.right ? { x0: L.right, x1: R.left } : { x0: 0, x1: W };
}
let fullFrame = false;
function updateViewOffset() {
  const W = window.innerWidth, H = window.innerHeight;
  const s = stageRect();
  const dx = (s.x0 + s.x1) / 2 - W / 2;
  if (Math.abs(dx) < 1) camera.clearViewOffset();
  else camera.setViewOffset(W, H, -dx, 0, W, H);
}
function setFullFrame(on) { fullFrame = on; updateViewOffset(); }
function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.fov = effectiveFov(state ? state.scene.camera.fov : 32, camera.aspect);
  camera.updateProjectionMatrix();
  updateViewOffset();
  post.composer.setSize(w, h);
  const pr = renderer.getPixelRatio();
  post.final.uniforms.res.value.set(w * pr, h * pr);
  sparkles.mat.uniforms.uPR.value = pr;
}
function setRenderScale(pr) {
  renderer.setPixelRatio(pr);
  post.composer.setPixelRatio(pr);
  resize();
}
window.addEventListener('resize', resize);

// ---------- per-object runtime ----------
function ensureRuntime(obj) {
  let rt = runtime.get(obj.id);
  if (rt) return rt;
  const mat = createLiquidMaterial();
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat);
  mesh.userData.objId = obj.id;
  const group = new THREE.Group();
  group.userData.objId = obj.id;
  group.add(mesh);
  objectsRoot.add(group);
  // image layers: droplets get their own material (accent color, no texture); status is '' | 'missing' | 'empty'
  const dropMat = obj.type === 'image' ? createLiquidMaterial() : null;
  rt = { group, mesh, mat, dropMat, asset: null, status: '', drops: [], info: null, builtKey: '', dropKey: '', building: false, queued: null, timer: 0, fullTimer: 0 };
  runtime.set(obj.id, rt);
  return rt;
}

function disposeRuntime(id) {
  const rt = runtime.get(id);
  if (!rt) return;
  if (tc.object === rt.group) tc.detach();
  objectsRoot.remove(rt.group);
  rt.mesh.geometry.dispose();
  rt.mat.dispose();
  if (rt.dropMat) rt.dropMat.dispose();
  clearTimeout(rt.timer); clearTimeout(rt.fullTimer);
  runtime.delete(id);
}

function applyTransform(obj) {
  const rt = ensureRuntime(obj);
  const t = obj.transform;
  rt.group.position.fromArray(t.position);
  rt.group.rotation.set(t.rotation[0], t.rotation[1], t.rotation[2]);
  rt.group.scale.fromArray(t.scale);
  rt.group.visible = obj.visible;
}

function syncObject(obj) {
  applyTransform(obj);
  applyMaterial(obj);
  applyFlowAll(obj);
}

// Material preset plus, for image layers, the picture's colors (main mesh) and accent (droplets).
function applyMaterial(obj) {
  const rt = ensureRuntime(obj);
  applyLook(rt.mat, obj.look);
  if (obj.type !== 'image') return;
  const a = rt.asset;
  const tex = a ? textureFor(a, obj.image) : null;
  const accent = a ? accentFor(a, obj.image) : null;
  applyImageLook(rt.mat, obj.look, obj.image, tex, accent);
  applyLook(rt.dropMat, obj.look);
  applyImageLook(rt.dropMat, obj.look, obj.image, null, accent, true);
}

function applyFlowAll(obj) {
  const rt = ensureRuntime(obj);
  applyFlow(rt.mat, obj.liquid);
  if (rt.dropMat) applyFlow(rt.dropMat, obj.liquid);
}

function geomKey(obj) {
  const L = obj.liquid;
  let shape = obj.type === 'text' ? obj.text : obj.type === 'star' ? obj.star : obj.blob;
  if (obj.type === 'image') { const I = obj.image; shape = [I.id, I.shape, I.tolerance, I.innerCut, I.relief, I.raise]; }
  return JSON.stringify([obj.type, shape, L.melt, L.wobble, L.wobbleScale, L.swell, L.drips, L.dripLength, L.inflate, L.seed]);
}

function sourceOf(obj, font) {
  if (obj.type === 'text') return { kind: 'text', ...obj.text, weight: font ? font.weight : 400, family: font ? font.family : obj.text.family };
  if (obj.type === 'star') return { kind: 'star', ...obj.star };
  return { kind: 'blob', ...obj.blob };
}

let pendingBuilds = 0;
let frameOnReady = false;
function requestBuild(obj, draft) {
  const rt = ensureRuntime(obj);
  clearTimeout(rt.timer);
  rt.timer = setTimeout(() => runBuild(obj.id, draft), draft ? 16 : 0);
  clearTimeout(rt.fullTimer);
  rt.fullTimer = 0;
  if (draft) rt.fullTimer = setTimeout(() => { rt.fullTimer = 0; runBuild(obj.id, false); }, 450);
}

async function runBuild(id, draft) {
  const rt = runtime.get(id);
  const obj = findObj(id);
  if (!rt || !obj) return;
  const key = geomKey(obj) + (draft ? '|d' : '|f');
  if (rt.builtKey === key) return;
  if (rt.building) { rt.queued = draft; return; }
  rt.building = true;
  pendingBuilds++;
  try {
    // wait for the font or image the layer needs; go again if it was switched while loading
    let font = null, asset = null, cur = obj;
    for (;;) {
      const fam = cur.type === 'text' ? cur.text.family : null;
      const imgId = cur.type === 'image' ? cur.image.id : null;
      if (fam) font = await ensureFont(fam);
      if (imgId) asset = await ensureImage(imgId);
      cur = findObj(id);
      if (!cur || !runtime.has(id)) return;
      if ((!fam || cur.text.family === fam) && (!imgId || cur.image.id === imgId)) break;
    }
    const curKey = geomKey(cur) + (draft ? '|d' : '|f');
    const budget = draft ? 55000 : 240000;
    const res = cur.type === 'image' ? buildImage(cur, rt, asset, budget) : buildLiquid(sourceOf(cur, font), cur.liquid, budget);
    const old = rt.mesh.geometry;
    rt.mesh.geometry = res ? res.geometry : new THREE.BufferGeometry();
    rt.info = res ? res.info : null;
    old.dispose();
    rt.builtKey = curKey;
    syncDroplets(cur, rt);
  } catch (e) {
    console.error('Build failed', e);
  } finally {
    rt.building = false;
    pendingBuilds--;
    if (rt.queued !== null) { const q = rt.queued; rt.queued = null; runBuild(id, q); }
    else if (pendingBuilds === 0) document.body.classList.add('ready');
  }
}

function buildImage(obj, rt, asset, budget) {
  const first = rt.asset !== asset;
  rt.asset = asset;
  const src = asset ? imageSource(asset, obj.image, obj.liquid) : null;
  const res = src ? buildLiquid(src, obj.liquid, budget) : null;
  const status = !asset ? 'missing' : res ? '' : 'empty';
  const statusChanged = status !== rt.status;
  rt.status = status;
  applyMaterial(obj);
  if (first) panels.onImageReady(obj.id);
  else if (statusChanged) panels.refreshImageStatus();
  return res;
}

function syncDroplets(obj, rt) {
  const key = rt.builtKey + '|' + obj.liquid.droplets + '|' + obj.liquid.seed;
  if (rt.dropKey === key) return;
  rt.dropKey = key;
  rt.drops.forEach((d) => rt.group.remove(d));
  rt.drops = [];
  for (const d of placeDroplets(rt.info, Math.round(obj.liquid.droplets), obj.liquid.seed)) {
    const m = new THREE.Mesh(dropGeo, rt.dropMat || rt.mat);
    m.position.set(d.x, d.y, d.z);
    m.scale.setScalar(d.r);
    m.userData.objId = obj.id;
    m.userData.base = d;
    rt.group.add(m);
    rt.drops.push(m);
  }
}

// ---------- scene settings ----------
function makeGlow(base, glow) {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(256, 236, 8, 256, 256, 380);
  grd.addColorStop(0, glow);
  grd.addColorStop(1, base);
  g.fillStyle = grd;
  g.fillRect(0, 0, 512, 512);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function applyBackground() {
  const B = state.scene.background;
  if (glowTex) { glowTex.dispose(); glowTex = null; }
  scene.backgroundBlurriness = 0;
  scene.backgroundIntensity = 1;
  if (B.mode === 'solid') scene.background = new THREE.Color(B.color);
  else if (B.mode === 'glow') { glowTex = makeGlow(B.color, B.glow); scene.background = glowTex; }
  else { scene.background = envTexture; scene.backgroundBlurriness = 0.4; scene.backgroundIntensity = 0.5; }
}

function applyEnvNow() {
  envTexture = envRig.update(state.scene.env);
  scene.environment = envTexture;
  scene.environmentIntensity = state.scene.envStrength;
  if (state.scene.background.mode === 'env') scene.background = envTexture;
  envDirty = false;
}

function applyFx() {
  const F = state.scene.fx;
  post.bloom.strength = F.bloom;
  post.bloom.radius = F.bloomRadius;
  post.bloom.threshold = F.bloomThreshold;
  post.bloom.enabled = F.bloom > 0.001;
  Object.assign(post.glint.params, { amount: F.glints, length: F.glintLength, rays: F.glintRays });
  post.glint.enabled = F.glints > 0.001;
  const u = post.final.uniforms;
  u.grain.value = F.grain; u.ca.value = F.ca; u.vignette.value = F.vignette;
  renderer.toneMappingExposure = F.exposure;
}

function applySparkles() {
  const K = state.scene.sparkles;
  sparkles.setCount(Math.round(K.count));
  sparkles.points.visible = K.count > 0;
  const u = sparkles.mat.uniforms;
  u.uSize.value = K.size;
  u.uTwinkle.value = K.twinkle;
  u.uColor.value.set(K.color).multiplyScalar(K.brightness);
}

function applyCamera() {
  const C = state.scene.camera;
  camera.fov = effectiveFov(C.fov, camera.aspect);
  camera.updateProjectionMatrix();
  orbit.autoRotate = C.orbit > 0;
  orbit.autoRotateSpeed = C.orbit * 4;
}

function applyScene(withCamera) {
  const C = state.scene.camera;
  if (withCamera) {
    camera.position.fromArray(C.position);
    orbit.target.fromArray(C.target);
    orbit.update();
  }
  applyCamera();
  applyEnvNow();
  applyBackground();
  applyFx();
  applySparkles();
}

// ---------- persistence ----------
let saveTimer = 0;
function serial() {
  state.scene.camera.position = camera.position.toArray().map(r4);
  state.scene.camera.target = orbit.target.toArray().map(r4);
  return { version: 1, objects: state.objects, scene: state.scene, selectedId };
}
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(serial())); } catch { /* storage unavailable */ }
  }, 700);
  recordHistory();
}

// ---------- undo / redo ----------
// Every change already ends in scheduleSave(), so history snapshots the layers and scene settings
// shortly after things settle; a slider drag or gizmo drag becomes one step. Camera position and
// play/pause are views, not edits, so they are left out (lens and auto orbit are kept).
const HISTORY_MAX = 100;
let undoStack = [], redoStack = [], lastSnap = null, histTimer = 0;
function snapshot() {
  const C = state.scene.camera;
  return JSON.stringify({ objects: state.objects, scene: { ...state.scene, motion: undefined, camera: { fov: C.fov, orbit: C.orbit } } });
}
function recordHistory() {
  clearTimeout(histTimer);
  histTimer = setTimeout(commitHistory, 400);
}
function commitHistory() {
  clearTimeout(histTimer);
  histTimer = 0;
  if (!state) return;
  const s = snapshot();
  if (s === lastSnap) return;
  if (lastSnap !== null) {
    undoStack.push(lastSnap);
    if (undoStack.length > HISTORY_MAX) undoStack.shift();
    redoStack = [];
  }
  lastSnap = s;
}
function undo() {
  if (histTimer) commitHistory();
  if (!undoStack.length) { toast('Nothing to undo'); return; }
  redoStack.push(lastSnap);
  restoreSnapshot(undoStack.pop());
}
function redo() {
  if (histTimer) commitHistory();
  if (!redoStack.length) { toast('Nothing to redo'); return; }
  undoStack.push(lastSnap);
  restoreSnapshot(redoStack.pop());
}
// Applies a snapshot in place: layers that still exist keep their mesh (rebuilt only if their
// shape changed), removed ones are disposed, returning ones are rebuilt.
function restoreSnapshot(s) {
  const snap = JSON.parse(s);
  const ids = new Set(snap.objects.map((o) => o.id));
  [...runtime.keys()].forEach((id) => { if (!ids.has(id)) disposeRuntime(id); });
  const C = state.scene.camera;
  state.objects = snap.objects;
  state.scene = { ...snap.scene, motion: state.scene.motion, camera: { ...C, fov: snap.scene.camera.fov, orbit: snap.scene.camera.orbit } };
  for (const o of state.objects) {
    const had = runtime.has(o.id);
    syncObject(o);
    requestBuild(o, false);
    if (had) syncDroplets(o, runtime.get(o.id));
  }
  applyScene(false);
  select(selectedId && ids.has(selectedId) ? selectedId : null);
  panels.renderLayers();
  panels.renderInspector();
  panels.syncToolbar();
  lastSnap = snapshot();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(serial())); } catch { /* storage unavailable */ }
  }, 700);
}
function loadSaved() {
  try { return normalize(JSON.parse(localStorage.getItem(STORE_KEY) || 'null')); } catch { return null; }
}

function loadState(data, { keepCamera = false } = {}) {
  [...runtime.keys()].forEach(disposeRuntime);
  state = data;
  selectedId = null;
  tc.detach();
  applyScene(!keepCamera);
  document.body.classList.remove('ready');
  state.objects.forEach((o) => { syncObject(o); requestBuild(o, true); });
  if (!state.objects.length) document.body.classList.add('ready');
  select(data.selectedId && findObj(data.selectedId) ? data.selectedId : null);
  panels.renderLayers();
  panels.renderInspector();
  scheduleSave();
}

// ---------- selection & editing ----------
function select(id) {
  selectedId = id;
  const obj = findObj(id);
  const rt = obj && runtime.get(id);
  if (rt && obj.visible) tc.attach(rt.group); else tc.detach();
  panels.onSelection();
}

function facingRotation() {
  const d = camera.position.clone().sub(orbit.target);
  return [0, r4(Math.atan2(d.x, d.z)), 0];
}

function addObject(type, over = {}) {
  const sel = selectedObj();
  const o = makeObject(type, over);
  if (type === 'text') {
    o.text.content = 'type here';
    if (sel && sel.type === 'text') { o.look = clone(sel.look); o.text.family = sel.text.family; }
  }
  const n = state.objects.length;
  const t = orbit.target;
  o.transform.position = [r4(t.x + ((n % 3) - 1) * 0.35), r4(t.y - 0.25 + (n % 2) * 0.5), r4(t.z + 0.3)];
  o.transform.rotation = facingRotation();
  if (type !== 'text') o.transform.scale = type === 'image' ? [0.75, 0.75, 0.75] : [0.5, 0.5, 0.5];
  state.objects.push(o);
  syncObject(o);
  requestBuild(o, true);
  panels.setTab('object');
  select(o.id);
  scheduleSave();
  if (type === 'text') {
    requestAnimationFrame(() => {
      const ta = document.getElementById('txt-content');
      if (ta && !window.matchMedia('(max-width: 760px)').matches) { ta.focus(); ta.select(); }
    });
  }
}

// Adds an uploaded PNG/JPEG as a new layer, or swaps the picture of layer `replaceId`.
let warnedStorage = false;
async function addImage(file, replaceId = null) {
  if (!isImageFile(file)) { toast('Choose a PNG or JPEG image.'); return; }
  let res;
  try { res = await addImageFile(file); } catch { toast('This browser could not read that image.'); return; }
  if (!res.stored && !warnedStorage) {
    warnedStorage = true;
    toast('This browser can’t store the image, so it won’t be kept after you close the page.', 4200);
  }
  const target = replaceId ? findObj(replaceId) : null;
  if (target && target.type === 'image') {
    target.image.id = res.id;
    target.image.name = res.name;
    changed(target, 'geometry', true);
    panels.renderLayers();
    panels.renderInspector();
    return;
  }
  addObject('image', { image: { id: res.id, name: res.name } });
}

// drop a PNG or JPEG anywhere on the page
let dragDepth = 0;
const draggingFiles = (e) => !!e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
window.addEventListener('dragenter', (e) => {
  if (!draggingFiles(e)) return;
  e.preventDefault();
  dragDepth++;
  document.body.classList.add('dropping');
});
window.addEventListener('dragover', (e) => {
  if (!draggingFiles(e)) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';
});
window.addEventListener('dragleave', (e) => {
  if (!draggingFiles(e)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) document.body.classList.remove('dropping');
});
window.addEventListener('drop', (e) => {
  if (!draggingFiles(e)) return;
  e.preventDefault();
  dragDepth = 0;
  document.body.classList.remove('dropping');
  const files = Array.from(e.dataTransfer.files || []);
  const f = files.find(isImageFile) || files[0];
  if (f) addImage(f);
});

function duplicate(id) {
  const src = findObj(id);
  if (!src) return;
  const o = clone(src);
  o.id = newId();
  o.transform.position = [r4(o.transform.position[0] + 0.35), r4(o.transform.position[1] - 0.3), r4(o.transform.position[2] + 0.15)];
  state.objects.push(o);
  syncObject(o);
  requestBuild(o, true);
  select(o.id);
  scheduleSave();
  toast('Duplicated');
}

function removeObject(id) {
  const i = state.objects.findIndex((o) => o.id === id);
  if (i < 0) return;
  state.objects.splice(i, 1);
  disposeRuntime(id);
  select(null);
  scheduleSave();
}

function setVisible(id, v) {
  const obj = findObj(id);
  if (!obj) return;
  obj.visible = v;
  applyTransform(obj);
  if (id === selectedId) { if (v) tc.attach(runtime.get(id).group); else tc.detach(); }
  panels.renderLayers();
  scheduleSave();
}

function changed(obj, kind, commit) {
  const rt = ensureRuntime(obj);
  if (kind === 'geometry') requestBuild(obj, !commit);
  else if (kind === 'look') applyMaterial(obj);
  else if (kind === 'flow') applyFlowAll(obj);
  else if (kind === 'droplets') syncDroplets(obj, rt);
  else if (kind === 'transform') applyTransform(obj);
  scheduleSave();
}

function sceneChanged(kind) {
  if (kind === 'env') envDirty = true;
  else if (kind === 'background') applyBackground();
  else if (kind === 'fx') applyFx();
  else if (kind === 'sparkles') applySparkles();
  else if (kind === 'camera') applyCamera();
  scheduleSave();
}

function applyLookToAll(src) {
  for (const o of state.objects) {
    if (o === src) continue;
    o.look = clone(src.look);
    applyMaterial(o);
  }
  scheduleSave();
  toast('Material applied to every layer');
}

// ---------- camera helpers ----------
let camTween = null;
function frameAll() {
  const box = new THREE.Box3();
  runtime.forEach((rt, id) => {
    const o = findObj(id);
    if (o && o.visible && rt.mesh.geometry.attributes.position) box.expandByObject(rt.group);
  });
  if (box.isEmpty()) return;
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const fov = (camera.fov * Math.PI) / 180;
  const s = stageRect();
  const phone = window.innerWidth <= 760;
  const fillW = (0.9 * (s.x1 - s.x0)) / window.innerWidth;
  const fillH = phone ? 0.6 : 0.72;
  const dh = size.y / 2 / Math.tan(fov / 2) / fillH;
  const dw = size.x / 2 / (Math.tan(fov / 2) * camera.aspect) / fillW;
  const dist = Math.max(dh, dw, 1.5) + size.z / 2;
  const dir = camera.position.clone().sub(orbit.target).normalize();
  camTween = { t: 0, fromP: camera.position.clone(), fromT: orbit.target.clone(), toP: center.clone().add(dir.multiplyScalar(dist)), toT: center };
}

// ---------- picking ----------
const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
let down = null;
canvas.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY, gizmo: tc.axis !== null }; });
canvas.addEventListener('pointerup', (e) => {
  if (!down) return;
  const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
  const onGizmo = down.gizmo;
  down = null;
  if (moved > 5 || onGizmo || tc.dragging) return;
  const r = canvas.getBoundingClientRect();
  ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  const targets = [];
  runtime.forEach((rt) => { if (rt.group.visible) targets.push(rt.mesh, ...rt.drops); });
  const hit = raycaster.intersectObjects(targets, false)[0];
  select(hit ? hit.object.userData.objId : null);
});
canvas.addEventListener('dblclick', () => {
  if (selectedObj() && selectedObj().type === 'text') {
    panels.setTab('object');
    const ta = document.getElementById('txt-content');
    if (ta) { ta.focus(); ta.select(); }
  }
});

tc.addEventListener('dragging-changed', (e) => { orbit.enabled = !e.value; if (!e.value) scheduleSave(); });
tc.addEventListener('objectChange', () => {
  const obj = selectedObj();
  if (!obj) return;
  const g = runtime.get(obj.id).group;
  obj.transform.position = g.position.toArray().map(r4);
  obj.transform.rotation = [g.rotation.x, g.rotation.y, g.rotation.z].map(r4);
  obj.transform.scale = g.scale.toArray().map(r4);
  panels.refreshInspector();
});

function setMode(m) { tc.setMode(m); panels.syncToolbar(); }
function toggleSpace() { tc.setSpace(tc.space === 'local' ? 'world' : 'local'); panels.syncToolbar(); }
function toggleMotion() { state.scene.motion = !state.scene.motion; panels.syncToolbar(); scheduleSave(); }
function toggleUI() {
  const hidden = document.body.classList.toggle('ui-hidden');
  tc.getHelper().visible = !hidden;
  updateViewOffset();
  if (hidden) toast('Interface hidden. Press H to bring it back.');
}

// text fields keep the browser's own undo; sliders, toggles and buttons hand ⌘Z to the scene
const TEXT_FIELD = 'textarea, select, [contenteditable="true"], input:not([type=range]):not([type=checkbox]):not([type=radio]):not([type=color]):not([type=button]):not([type=file])';
window.addEventListener('keydown', (e) => {
  const mod = e.metaKey || e.ctrlKey;
  const kz = e.key.toLowerCase();
  if (mod && (kz === 'z' || kz === 'y') && !(e.target.closest && e.target.closest(TEXT_FIELD))) {
    e.preventDefault();
    if (kz === 'y' || e.shiftKey) redo(); else undo();
    return;
  }
  if (e.target.closest && e.target.closest('input, textarea, select, [contenteditable="true"]')) return;
  const k = e.key.toLowerCase();
  if (k === 'w') setMode('translate');
  else if (k === 'e') setMode('rotate');
  else if (k === 'r' && !e.metaKey && !e.ctrlKey) setMode('scale');
  else if (k === 'q') toggleSpace();
  else if (k === 'f') frameAll();
  else if (k === 'h') toggleUI();
  else if (k === ' ' && !(e.target.closest && e.target.closest('button, summary, label'))) { toggleMotion(); e.preventDefault(); }
  else if ((k === 'delete' || k === 'backspace') && selectedId) { removeObject(selectedId); e.preventDefault(); }
  else if (k === 'd' && (e.metaKey || e.ctrlKey) && selectedId) { duplicate(selectedId); e.preventDefault(); }
  else if (k === 'escape') select(null);
});

// ---------- app API for panels & exports ----------
const app = {
  renderer, scene, camera, orbit, tc, post, runtime, sparkles,
  get state() { return state; },
  get selectedId() { return selectedId; },
  selected: selectedObj,
  recording: null,
  select, addObject, duplicate, removeObject, setVisible, changed, sceneChanged, applyLookToAll, undo, redo,
  setMode, toggleSpace, toggleMotion, toggleUI, frameAll, setRenderScale, setFullFrame,
  exportPNG: (o) => exportPNG(app, o),
  recordVideo: (o) => recordVideo(app, o),
  exportGLB: () => exportGLB(app),
  addImage: (file) => addImage(file),
  replaceImage: (id, file) => addImage(file, id),
  // { thumb, keying, status } for an image layer's inspector and layer row
  imageInfo(obj) {
    const info = imageInfo(obj.image.id, obj.image);
    const rt = runtime.get(obj.id);
    return { thumb: info ? info.thumb : null, keying: info ? info.keying : false, status: rt ? rt.status : '' };
  },
  // scene files carry their pictures, so they open in any browser
  async saveSceneFile() {
    const data = serial();
    const ids = [...new Set(state.objects.filter((o) => o.type === 'image').map((o) => o.image.id))];
    const images = ids.length ? await sceneImages(ids) : null;
    return saveFile('liquid-type-scene.json', JSON.stringify(images ? { ...data, images } : data, null, 1));
  },
  async openSceneFile(file) {
    try {
      const raw = JSON.parse(await file.text());
      if (raw && raw.images) await importSceneImages(raw.images);
      const data = normalize(raw);
      if (!data) throw new Error('bad');
      loadState(data);
      toast('Scene opened');
    } catch {
      toast('That file is not a Liquid Chrome scene. Choose a .json file saved from this tool.');
    }
  },
  newScene() {
    loadState({ version: 1, objects: [], scene: defaultScene() });
    addObject('text');
  },
  loadExample() { frameOnReady = true; loadState(exampleState()); },
};

const panels = buildPanels(app);
window.__lcs = app; // handy for debugging from the console

// ---------- render loop ----------
const clock = new THREE.Clock();
let frames = 0, slowFrames = 0;
function loop() {
  requestAnimationFrame(loop);
  const dt = Math.min(0.05, clock.getDelta());
  const S = state.scene;
  if (S.motion) { time += dt; envAngle += dt * S.envSpin; }
  if (envDirty) applyEnvNow();
  scene.environmentRotation.set(0, S.envRotation + envAngle, 0);
  scene.backgroundRotation.set(0, S.envRotation + envAngle, 0);

  runtime.forEach((rt) => {
    rt.mat.userData.uniforms.uTime.value = time;
    if (rt.dropMat) rt.dropMat.userData.uniforms.uTime.value = time;
    for (const d of rt.drops) {
      const b = d.userData.base;
      d.position.y = b.y + Math.sin(time * 0.9 + b.phase) * 0.022;
      d.position.x = b.x + Math.cos(time * 0.6 + b.phase) * 0.008;
    }
  });
  sparkles.mat.uniforms.uTime.value = time;
  post.final.uniforms.time.value = time;

  const rec = app.recording;
  if (rec) {
    rec.t += dt;
    if (rec.turntable) {
      const s = rec.sph.clone();
      s.theta += (Math.min(rec.t, rec.seconds) / rec.seconds) * Math.PI * 2;
      camera.position.setFromSpherical(s).add(rec.target);
      camera.lookAt(rec.target);
    } else orbit.update();
  } else {
    if (camTween) {
      camTween.t = Math.min(1, camTween.t + dt * 2.2);
      const k = 1 - Math.pow(1 - camTween.t, 3);
      camera.position.lerpVectors(camTween.fromP, camTween.toP, k);
      orbit.target.lerpVectors(camTween.fromT, camTween.toT, k);
      if (camTween.t >= 1) { camTween = null; scheduleSave(); }
    }
    orbit.update();
  }

  // frame a freshly loaded example once every layer has its full-quality mesh
  if (frameOnReady && state.objects.every((o) => { const r = runtime.get(o.id); return r && r.builtKey.endsWith('|f'); })) {
    frameOnReady = false;
    frameAll();
  }

  post.composer.render();

  // adaptive resolution: step down if frames stay slow
  frames++;
  if (dt > 0.026) slowFrames++;
  if (frames >= 90) {
    if (slowFrames > 60 && livePR > 1 && !rec) { livePR = Math.max(1, livePR - 0.25); setRenderScale(livePR); }
    frames = 0; slowFrames = 0;
  }
}

// ---------- boot ----------
async function boot() {
  getDownloads();
  setRenderScale(livePR);
  await restoreFonts();
  const saved = loadSaved();
  const initial = saved || exampleState();
  if (!saved && window.matchMedia('(prefers-reduced-motion: reduce)').matches) initial.scene.motion = false;
  if (!saved) frameOnReady = true;
  loadState(initial);
  pruneImages(state.objects.filter((o) => o.type === 'image').map((o) => o.image.id));
  if (!saved) setTimeout(() => toast('Example scene loaded. Select a shape to edit it, or add your own phrase.', 4200), 900);
  panels.syncToolbar();
  document.getElementById('boot').classList.add('done');
  loop();
}
boot();
