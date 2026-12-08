// export.js — saving files through the viewer's download capability, PNG / video / GLB.
import * as THREE from 'three';
import { toast } from './ui.js';

let downloadsP = null;
export function getDownloads() {
  if (!downloadsP) {
    downloadsP = window.claude && typeof window.claude.use === 'function'
      ? window.claude.use('downloads').catch(() => null)
      : Promise.resolve(null);
  }
  return downloadsP;
}

export async function saveFile(filename, data) {
  const dl = await getDownloads();
  if (dl) {
    try {
      await dl.save({ filename, data });
      toast('Saved ' + filename);
      return true;
    } catch (e) {
      const code = e && e.code;
      if (code === 'declined') toast('Save cancelled');
      else if (code === 'rate_limited') toast('A save is already waiting for you. Finish that one first.');
      else if (code === 'host_unavailable') toast('This app cannot save files. Open the page in a browser to save.');
      else if (code === 'too_large') toast('That file is too large. Try a smaller size.');
      else toast('Could not save the file' + (e && e.message ? ': ' + e.message : '.'));
      return false;
    }
  }
  if (window.claude && typeof window.claude.use === 'function') {
    // Inside the viewer without the download capability: a plain link would do nothing.
    toast('Saving files is not available in this view. Open the page in a browser to save.');
    return false;
  }
  // Outside claude.ai (local preview): plain download link.
  const blob = data instanceof Blob ? data : new Blob([data]);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  toast('Saved ' + filename);
  return true;
}

const canvasBlob = (canvas, type = 'image/png') =>
  new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Image encoding failed'))), type));

// PNG at a multiple of the viewport. Transparent renders skip post effects.
export async function exportPNG(app, { scale = 2, transparent = false }) {
  const { renderer, post, scene, camera } = app;
  const size = renderer.getSize(new THREE.Vector2());
  const maxDim = Math.min(8192, renderer.capabilities.maxTextureSize || 8192);
  const pr = Math.min(scale, maxDim / Math.max(size.x, size.y));
  const prevPR = renderer.getPixelRatio();
  const helper = app.tc.getHelper();
  const helperVis = helper.visible;
  helper.visible = false;
  app.setFullFrame(true);
  app.setRenderScale(pr);
  let blob;
  try {
    if (transparent) {
      const bg = scene.background;
      const sparkVis = app.sparkles.points.visible;
      scene.background = null;
      app.sparkles.points.visible = false;
      renderer.setClearColor(0x000000, 0);
      renderer.setRenderTarget(null);
      renderer.clear();
      renderer.render(scene, camera);
      blob = await canvasBlob(renderer.domElement);
      scene.background = bg;
      app.sparkles.points.visible = sparkVis;
      renderer.setClearColor(0x000000, 1);
    } else {
      post.composer.render();
      blob = await canvasBlob(renderer.domElement);
    }
  } finally {
    helper.visible = helperVis;
    app.setRenderScale(prevPR);
    app.setFullFrame(false);
  }
  const w = Math.round(size.x * pr), h = Math.round(size.y * pr);
  await saveFile(`liquid-type-${w}x${h}${transparent ? '-transparent' : ''}.png`, blob);
}

// Records the live canvas. With turntable on, the camera makes one full orbit.
export async function recordVideo(app, { seconds = 6, turntable = true }) {
  if (app.recording) return;
  if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream) {
    toast('This browser cannot record video from the canvas.');
    return;
  }
  const types = ['video/mp4;codecs=avc1.640028', 'video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  const mime = types.find((t) => MediaRecorder.isTypeSupported(t));
  if (!mime) { toast('This browser cannot record video.'); return; }
  const canvas = app.renderer.domElement;
  const stream = canvas.captureStream(60);
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 18_000_000 });
  const chunks = [];
  rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
  const helper = app.tc.getHelper();
  const helperVis = helper.visible;
  helper.visible = false;
  const start = {
    pos: app.camera.position.clone(),
    target: app.orbit.target.clone(),
  };
  const offset = start.pos.clone().sub(start.target);
  const sph = new THREE.Spherical().setFromVector3(offset);
  app.recording = { t: 0, seconds, turntable, sph, target: start.target };
  app.setFullFrame(true);
  document.body.classList.add('is-recording');
  const stopped = new Promise((r) => { rec.onstop = r; });
  rec.start(200);
  const badge = document.getElementById('rec-badge');
  const tick = setInterval(() => {
    if (badge && app.recording) badge.textContent = `Recording ${Math.max(0, seconds - app.recording.t).toFixed(1)} s`;
  }, 100);
  await new Promise((r) => setTimeout(r, seconds * 1000 + 120));
  rec.stop();
  await stopped;
  clearInterval(tick);
  stream.getTracks().forEach((t) => t.stop());
  app.recording = null;
  app.setFullFrame(false);
  document.body.classList.remove('is-recording');
  helper.visible = helperVis;
  app.camera.position.copy(start.pos);
  app.orbit.target.copy(start.target);
  app.orbit.update();
  const ext = mime.startsWith('video/mp4') ? 'mp4' : 'webm';
  const blob = new Blob(chunks, { type: mime.split(';')[0] });
  await saveFile(`liquid-type-${seconds}s.${ext}`, blob);
}

// ---------- tiny store-only zip (GLB files are not on the download allowlist) ----------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
export function zipStore(files) {
  const enc = new TextEncoder();
  const parts = [];
  const central = [];
  let offset = 0;
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  for (const f of files) {
    const name = enc.encode(f.name);
    const data = f.data;
    const crc = crc32(data);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0, true); lh.setUint16(8, 0, true);
    lh.setUint16(10, dosTime, true); lh.setUint16(12, dosDate, true); lh.setUint32(14, crc, true);
    lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
    parts.push(lh.buffer, name, data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0, true); ch.setUint16(10, 0, true);
    ch.setUint16(12, dosTime, true); ch.setUint16(14, dosDate, true); ch.setUint32(16, crc, true);
    ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true); ch.setUint16(28, name.length, true);
    ch.setUint16(30, 0, true); ch.setUint16(32, 0, true); ch.setUint16(34, 0, true); ch.setUint16(36, 0, true); ch.setUint32(38, 0, true);
    ch.setUint32(42, offset, true);
    central.push(ch.buffer, name);
    offset += 30 + name.length + data.length;
  }
  const cdSize = central.reduce((s, p) => s + (p.byteLength ?? p.length), 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
}

export async function exportGLB(app) {
  toast('Packing the 3D model…');
  const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js');
  const root = new THREE.Scene();
  const temp = [];
  for (const obj of app.state.objects) {
    if (!obj.visible) continue;
    const rt = app.runtime.get(obj.id);
    if (!rt || !rt.mesh.geometry.attributes.position) continue;
    const g = rt.group.clone(true);
    g.name = obj.type === 'text' ? (obj.text.content || 'text').slice(0, 40)
      : obj.type === 'image' ? (obj.image.name || 'image') : obj.type;
    // the app mixes the tint toward the picture in its shader; a white base color keeps the
    // exported texture's true colors
    if (obj.type === 'image' && rt.mat.map) {
      const m = rt.mat.clone();
      m.color.set('#ffffff');
      temp.push(m);
      g.traverse((c) => { if (c.isMesh && c.material === rt.mat) c.material = m; });
    }
    root.add(g);
  }
  if (!root.children.length) { toast('Nothing visible to export yet.'); return; }
  const buf = await new GLTFExporter().parseAsync(root, { binary: true });
  temp.forEach((m) => m.dispose());
  const zip = zipStore([{ name: 'liquid-type.glb', data: new Uint8Array(buf) }]);
  await saveFile('liquid-type-glb.zip', zip);
}
