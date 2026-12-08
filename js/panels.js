// panels.js — layers list, object/scene inspector, toolbar and export menu wiring.
import { el, Panel, section, slider, color, segmented, toggle, chips, button, vec3Field, toast } from './ui.js';
import { LOOKS, LOOK_SWATCH, ENV_PRESETS } from './look.js';
import { FONTS, preloadFontCss, addFontFile } from './fonts.js';

const DEG = 180 / Math.PI;
const pct = (v) => Math.round(v * 100) + '%';
const TYPE_LABEL = { text: 'Text', star: 'Star', blob: 'Blob', image: 'Image' };
const TYPE_GLYPH = { text: 'Aa', star: '✦', blob: '◍', image: '▣' };
const IMAGE_ACCEPT = 'image/png,image/jpeg,.png,.jpg,.jpeg';
const STATUS_TEXT = {
  missing: 'This image isn’t stored in this browser. Upload it again with Replace image.',
  empty: 'Nothing is left after removing the background. Lower the tolerance or switch Shape to Full image.',
};
const clip = (s) => (s.length > 22 ? s.slice(0, 21) + '…' : s);

export function displayName(obj) {
  if (obj.type === 'text') return clip((obj.text.content || '').split('\n').find((l) => l.trim()) || 'Empty text');
  if (obj.type === 'image') return clip(obj.image.name || 'Image');
  return obj.type === 'star' ? `${obj.star.points}-point star` : 'Liquid blob';
}

function showStatus(note, status) {
  note.textContent = STATUS_TEXT[status] || '';
  note.hidden = !STATUS_TEXT[status];
}

export function buildPanels(app) {
  const $ = (id) => document.getElementById(id);
  const ui = $('ui');
  const inspector = new Panel($('inspector-body'));
  let tab = 'object';

  // ---------- layers ----------
  function renderLayers() {
    const list = $('layer-list');
    list.textContent = '';
    const objs = app.state.objects;
    $('layer-count').textContent = String(objs.length);
    if (!objs.length) {
      const li = el('li', 'layer-empty', 'No layers yet. Add a phrase, a star or a blob below.');
      list.append(li);
    }
    for (const obj of objs.slice().reverse()) {
      const li = el('li', 'layer');
      li.classList.toggle('on', obj.id === app.selectedId);
      li.classList.toggle('hidden-layer', !obj.visible);
      const pick = el('button', 'layer-pick');
      pick.type = 'button';
      const glyph = el('span', 'layer-glyph', TYPE_GLYPH[obj.type]);
      const thumb = obj.type === 'image' && app.imageInfo(obj).thumb;
      if (thumb) { glyph.textContent = ''; glyph.classList.add('thumb'); glyph.style.setProperty('--thumb', `url("${thumb}")`); }
      pick.append(glyph, el('span', 'layer-name', displayName(obj)));
      pick.addEventListener('click', () => { app.select(obj.id); if (isMobile()) openSheet('object'); });
      const eye = el('button', 'layer-eye');
      eye.type = 'button';
      eye.title = obj.visible ? 'Hide layer' : 'Show layer';
      eye.setAttribute('aria-label', eye.title);
      eye.innerHTML = obj.visible
        ? '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2 10s3-5.5 8-5.5S18 10 18 10s-3 5.5-8 5.5S2 10 2 10Z" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="10" cy="10" r="2.4" fill="currentColor"/></svg>'
        : '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 3l14 14M8.3 5c.6-.2 1.1-.3 1.7-.3 5 0 8 5.3 8 5.3s-.9 1.6-2.6 3.1M5.2 6.6C3.2 8 2 10 2 10s3 5.5 8 5.5c1.3 0 2.4-.3 3.4-.8" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>';
      eye.addEventListener('click', () => app.setVisible(obj.id, !obj.visible));
      li.append(pick, eye);
      list.append(li);
    }
  }

  // ---------- inspector ----------
  function setTab(t) {
    tab = t;
    document.querySelectorAll('.tab').forEach((b) => {
      const on = b.dataset.tab === t;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', String(on));
    });
    renderInspector();
  }

  function renderInspector() {
    inspector.clear();
    const root = inspector.root;
    if (tab === 'scene') { sceneInspector(root); return; }
    const obj = app.selected();
    if (!obj) {
      const empty = el('div', 'insp-empty');
      empty.append(el('p', 'empty-t', 'Nothing selected'));
      empty.append(el('p', 'empty-d', 'Click a shape in the viewport, or pick a layer, to edit its text, liquid and material.'));
      const row = el('div', 'empty-acts');
      button(row, '+ Text', () => app.addObject('text'), 'btn');
      button(row, '+ Star', () => app.addObject('star'), 'btn');
      button(row, '+ Blob', () => app.addObject('blob'), 'btn');
      button(row, '+ Image', pickImage, 'btn');
      empty.append(row);
      root.append(empty);
      return;
    }
    objectInspector(root, obj);
  }

  function objectInspector(root, obj) {
    const P = inspector;
    const ch = (kind, commit) => app.changed(obj, kind, commit);

    const head = el('div', 'insp-head');
    const title = el('div', 'insp-title');
    title.append(el('span', 'type-badge', TYPE_LABEL[obj.type]), el('span', 'insp-name', displayName(obj)));
    const acts = el('div', 'insp-acts');
    button(acts, 'Duplicate', () => app.duplicate(obj.id), 'btn ghost sm');
    button(acts, 'Delete', () => app.removeObject(obj.id), 'btn ghost sm danger');
    head.append(title, acts);
    root.append(head);

    if (obj.type === 'text') {
      const s = section(root, 'Text', { key: 'text' });
      const ta = el('textarea', 'txt');
      ta.id = 'txt-content'; ta.rows = 2; ta.value = obj.text.content; ta.spellcheck = false;
      ta.placeholder = 'Type a phrase';
      ta.setAttribute('aria-label', 'Phrase text');
      ta.addEventListener('input', () => {
        obj.text.content = ta.value;
        ch('geometry', false);
        title.querySelector('.insp-name').textContent = displayName(obj);
        renderLayers();
      });
      ta.addEventListener('change', () => ch('geometry', true));
      s.append(ta);
      fontPicker(s, obj);
      slider(P, s, { label: 'Letter spacing', min: -0.15, max: 0.3, step: 0.005, def: 0, get: () => obj.text.letterSpacing, set: (v, c) => { obj.text.letterSpacing = v; ch('geometry', c); }, fmt: (v) => v.toFixed(3) + ' em' });
      slider(P, s, { label: 'Line height', min: 0.55, max: 1.6, step: 0.01, def: 0.95, get: () => obj.text.lineHeight, set: (v, c) => { obj.text.lineHeight = v; ch('geometry', c); }, fmt: (v) => v.toFixed(2) + '×' });
      segmented(P, s, { label: 'Align', options: [{ value: 0, label: 'Left' }, { value: 0.5, label: 'Center' }, { value: 1, label: 'Right' }], get: () => obj.text.align, set: (v) => { obj.text.align = v; ch('geometry', true); } });
      slider(P, s, { label: 'Thicken strokes', min: 0, max: 0.1, step: 0.002, def: 0, get: () => obj.text.thicken, set: (v, c) => { obj.text.thicken = v; ch('geometry', c); }, fmt: (v) => v.toFixed(3) + ' em' });
    } else if (obj.type === 'star') {
      const s = section(root, 'Star shape', { key: 'star' });
      slider(P, s, { label: 'Points', min: 3, max: 8, step: 1, def: 4, get: () => obj.star.points, set: (v, c) => { obj.star.points = v; ch('geometry', c); }, fmt: (v) => String(v) });
      slider(P, s, { label: 'Arm width', min: 0.25, max: 0.9, step: 0.01, def: 0.42, get: () => obj.star.sharpness, set: (v, c) => { obj.star.sharpness = v; ch('geometry', c); } });
      slider(P, s, { label: 'Long arms', min: 0, max: 1, step: 0.01, def: 0.25, get: () => obj.star.stretch, set: (v, c) => { obj.star.stretch = v; ch('geometry', c); }, fmt: pct });
    } else if (obj.type === 'blob') {
      const s = section(root, 'Blob shape', { key: 'blob' });
      slider(P, s, { label: 'Tendrils', min: 0, max: 1, step: 0.01, def: 0.55, get: () => obj.blob.complexity, set: (v, c) => { obj.blob.complexity = v; ch('geometry', c); }, fmt: pct });
      button(s, 'New random shape', () => { obj.blob.shapeSeed = Math.floor(Math.random() * 99999); ch('geometry', true); }, 'btn wide');
    } else if (obj.type === 'image') {
      imageSection(root, obj, ch);
    }

    // liquid
    const L = obj.liquid;
    const ls = section(root, 'Liquid', { key: 'liquid' });
    slider(P, ls, {
      label: 'Liquid', min: 0, max: 1, step: 0.01, def: 0.5, get: () => L.master, fmt: pct,
      set: (v, c) => { L.master = v; L.melt = v * 0.85; L.wobble = v * 0.65; L.swell = v * 0.6; L.flow = v * 0.6; ch('geometry', c); ch('flow', c); P.refresh(); },
    }).classList.add('master');
    const fine = el('div', 'fine');
    ls.append(fine);
    slider(P, fine, { label: 'Melt', min: 0, max: 1, step: 0.01, def: 0.42, get: () => L.melt, set: (v, c) => { L.melt = v; ch('geometry', c); }, fmt: pct });
    slider(P, fine, { label: 'Wobble', min: 0, max: 1, step: 0.01, def: 0.32, get: () => L.wobble, set: (v, c) => { L.wobble = v; ch('geometry', c); }, fmt: pct });
    slider(P, fine, { label: 'Wobble size', min: 0.4, max: 4, step: 0.05, def: 1.6, get: () => L.wobbleScale, set: (v, c) => { L.wobbleScale = v; ch('geometry', c); ch('flow', c); }, fmt: (v) => (1 / v).toFixed(2) + ' em' });
    slider(P, fine, { label: 'Swell', min: 0, max: 1, step: 0.01, def: 0.3, get: () => L.swell, set: (v, c) => { L.swell = v; ch('geometry', c); }, fmt: pct });
    slider(P, fine, { label: 'Puff', min: 0.3, max: 1.8, step: 0.01, def: 1, get: () => L.inflate, set: (v, c) => { L.inflate = v; ch('geometry', c); }, fmt: (v) => v.toFixed(2) + '×' });
    slider(P, fine, { label: 'Drips', min: 0, max: 6, step: 1, def: 0, get: () => L.drips, set: (v, c) => { L.drips = v; ch('geometry', c); }, fmt: (v) => (v ? String(v) : 'Off') });
    slider(P, fine, { label: 'Drip length', min: 0.15, max: 1.4, step: 0.01, def: 0.55, get: () => L.dripLength, set: (v, c) => { L.dripLength = v; ch('geometry', c); }, fmt: (v) => v.toFixed(2) + ' em' });
    slider(P, fine, { label: 'Flow', min: 0, max: 1, step: 0.01, def: 0.3, get: () => L.flow, set: (v, c) => { L.flow = v; ch('flow', c); }, fmt: pct });
    slider(P, fine, { label: 'Flow speed', min: 0, max: 1.5, step: 0.01, def: 0.35, get: () => L.flowSpeed, set: (v, c) => { L.flowSpeed = v; ch('flow', c); }, fmt: (v) => v.toFixed(2) });
    slider(P, fine, { label: 'Droplets', min: 0, max: 16, step: 1, def: 4, get: () => L.droplets, set: (v, c) => { L.droplets = v; ch('droplets', c); }, fmt: (v) => String(v) });
    button(ls, 'Shuffle the melt', () => { L.seed = 1 + Math.floor(Math.random() * 9999); ch('geometry', true); }, 'btn wide');

    // material
    const K = obj.look;
    const ms = section(root, 'Material', { key: 'material' });
    chips(P, ms, {
      label: 'Material presets',
      options: Object.entries(LOOKS).map(([k, v]) => ({ value: k, label: v.name, swatch: LOOK_SWATCH[k] })),
      get: () => K.preset,
      set: (k) => { Object.assign(K, LOOKS[k], { preset: k }); ch('look', true); P.refresh(); },
    });
    const mod = (fn) => (v, c) => { fn(v); K.preset = 'custom'; ch('look', c); if (c) P.refresh(); };
    slider(P, ms, { label: 'Chrome ↔ Glass', min: 0, max: 1, step: 0.01, def: 0, get: () => K.glass, set: mod((v) => { K.glass = v; }), fmt: (v) => (v < 0.02 ? 'Chrome' : v > 0.98 ? 'Glass' : pct(v) + ' glass') });
    color(P, ms, { label: 'Tint', get: () => K.tint, set: mod((v) => { K.tint = v; }) });
    slider(P, ms, { label: 'Roughness', min: 0, max: 0.6, step: 0.005, def: 0.06, get: () => K.roughness, set: mod((v) => { K.roughness = v; }) });
    slider(P, ms, { label: 'Holo film', min: 0, max: 1, step: 0.01, def: 0, get: () => K.holo, set: mod((v) => { K.holo = v; }), fmt: pct });
    slider(P, ms, { label: 'Film thickness', min: 100, max: 1200, step: 5, def: 420, get: () => K.film, set: mod((v) => { K.film = v; }), fmt: (v) => Math.round(v) + ' nm' });
    slider(P, ms, { label: 'Film IOR', min: 1.0, max: 2.33, step: 0.01, def: 1.35, get: () => K.filmIor, set: mod((v) => { K.filmIor = v; }) });
    slider(P, ms, { label: 'Refraction (IOR)', min: 1.0, max: 2.4, step: 0.01, def: 1.5, get: () => K.ior, set: mod((v) => { K.ior = v; }) });
    slider(P, ms, { label: 'Dispersion', min: 0, max: 6, step: 0.05, def: 0, get: () => K.dispersion, set: mod((v) => { K.dispersion = v; }) });
    slider(P, ms, { label: 'Glass depth', min: 0, max: 2.5, step: 0.01, def: 0.6, get: () => K.thickness, set: mod((v) => { K.thickness = v; }), fmt: (v) => v.toFixed(2) + ' em' });
    slider(P, ms, { label: 'Reflection', min: 0, max: 2.5, step: 0.01, def: 1, get: () => K.env, set: mod((v) => { K.env = v; }), fmt: (v) => v.toFixed(2) + '×' });
    slider(P, ms, { label: 'Clearcoat', min: 0, max: 1, step: 0.01, def: 0.3, get: () => K.clearcoat, set: mod((v) => { K.clearcoat = v; }), fmt: pct });
    ms.append(el('p', 'note', 'Refraction, dispersion and glass depth show once the material leans toward glass.'));
    button(ms, 'Use this material on every layer', () => app.applyLookToAll(obj), 'btn wide');

    // transform
    const T = obj.transform;
    const ts = section(root, 'Placement', { key: 'transform', open: false });
    vec3Field(P, ts, { label: 'Position', step: 0.05, get: () => T.position, set: (v) => { T.position = v; ch('transform', true); } });
    vec3Field(P, ts, { label: 'Rotation°', step: 1, digits: 0, get: () => T.rotation.map((r) => r * DEG), set: (v) => { T.rotation = v.map((d) => d / DEG); ch('transform', true); } });
    vec3Field(P, ts, { label: 'Scale', step: 0.05, get: () => T.scale, set: (v) => { T.scale = v.map((x) => Math.max(0.02, x)); ch('transform', true); } });
    button(ts, 'Reset placement', () => { T.position = [0, 0, 0]; T.rotation = [0, 0, 0]; T.scale = [1, 1, 1]; ch('transform', true); P.refresh(); }, 'btn wide');
  }

  function imageSection(root, obj, ch) {
    const P = inspector;
    const I = obj.image;
    const info = app.imageInfo(obj);
    const s = section(root, 'Image', { key: 'image' });

    const row = el('div', 'img-row');
    const th = el('div', 'img-thumb');
    if (info.thumb) th.style.setProperty('--thumb', `url("${info.thumb}")`);
    const meta = el('div', 'img-meta');
    meta.append(el('span', 'img-name', I.name || 'Image'));
    const rep = el('label', 'btn ghost sm upload');
    rep.append(el('span', null, 'Replace image'));
    const inp = el('input');
    inp.type = 'file'; inp.accept = IMAGE_ACCEPT; inp.hidden = true;
    inp.addEventListener('change', () => {
      const f = inp.files && inp.files[0];
      if (f) app.replaceImage(obj.id, f);
      inp.value = '';
    });
    rep.append(inp);
    meta.append(rep);
    row.append(th, meta);
    s.append(row);

    const note = el('p', 'note warn');
    note.id = 'img-status';
    showStatus(note, info.status);
    s.append(note);

    segmented(P, s, {
      label: 'Shape',
      options: [{ value: 'cutout', label: 'Cutout' }, { value: 'full', label: 'Full image' }],
      get: () => I.shape,
      set: (v) => { I.shape = v; ch('geometry', true); renderInspector(); },
    });
    if (info.keying) {
      slider(P, s, { label: 'Background tolerance', min: 0, max: 1, step: 0.01, def: 0.25, get: () => I.tolerance, set: (v, c) => { I.tolerance = v; ch('geometry', c); }, fmt: pct });
      toggle(P, s, { label: 'Cut inner background', get: () => I.innerCut, set: (v) => { I.innerCut = v; ch('geometry', true); } });
    }
    // controls below appear only while their parent setting is on, so re-render when that flips
    const chromeShown = I.colors > 0, raiseShown = I.relief > 0;
    slider(P, s, {
      label: 'Image colors', min: 0, max: 1, step: 0.01, def: 1, get: () => I.colors, fmt: (v) => (v > 0 ? pct(v) : 'Off'),
      set: (v, c) => { I.colors = v; ch('look', c); if (c && v > 0 !== chromeShown) renderInspector(); },
    });
    if (chromeShown) {
      slider(P, s, {
        label: 'Candy ↔ Chrome', min: 0, max: 1, step: 0.01, def: 0.75, get: () => I.chrome,
        set: (v, c) => { I.chrome = v; ch('look', c); },
        fmt: (v) => (v < 0.02 ? 'Candy' : v > 0.98 ? 'Chrome' : pct(v) + ' chrome'),
      });
    }
    slider(P, s, {
      label: 'Relief', min: 0, max: 1, step: 0.01, def: 0.4, get: () => I.relief, fmt: (v) => (v > 0 ? pct(v) : 'Off'),
      set: (v, c) => { I.relief = v; ch('geometry', c); if (c && v > 0 !== raiseShown) renderInspector(); },
    });
    if (raiseShown) {
      segmented(P, s, {
        label: 'Raise',
        options: [{ value: 'light', label: 'Light parts' }, { value: 'dark', label: 'Dark parts' }],
        get: () => I.raise,
        set: (v) => { I.raise = v; ch('geometry', true); },
      });
    }
  }

  function fontPicker(parent, obj) {
    preloadFontCss();
    const wrap = el('div', 'font-pick');
    const list = el('div', 'font-list');
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', 'Typeface');
    const render = () => {
      list.textContent = '';
      let lastTag = null;
      for (const f of FONTS) {
        if (f.tag !== lastTag) { list.append(el('div', 'font-tag', f.tag)); lastTag = f.tag; }
        const b = el('button', 'font-opt');
        b.type = 'button';
        b.setAttribute('role', 'option');
        const sample = el('span', 'font-sample', f.family.replace(/^My /, ''));
        sample.style.fontFamily = `"${f.family}", var(--font-ui)`;
        sample.style.fontWeight = String(f.weight);
        b.append(sample);
        const on = f.family === obj.text.family;
        b.classList.toggle('on', on);
        b.setAttribute('aria-selected', String(on));
        b.addEventListener('click', () => { obj.text.family = f.family; app.changed(obj, 'geometry', true); render(); });
        list.append(b);
      }
    };
    render();
    const up = el('label', 'btn ghost sm upload');
    up.append(el('span', null, 'Upload your own font'));
    const inp = el('input');
    inp.type = 'file'; inp.accept = '.ttf,.otf,.woff,.woff2'; inp.hidden = true;
    inp.addEventListener('change', async () => {
      const file = inp.files && inp.files[0];
      if (!file) return;
      try {
        const f = await addFontFile(file);
        obj.text.family = f.family;
        app.changed(obj, 'geometry', true);
        render();
        toast('Added ' + f.family.replace(/^My /, ''));
      } catch {
        toast('This browser could not read that font. Try a .ttf, .otf or .woff file.');
      }
      inp.value = '';
    });
    up.append(inp);
    wrap.append(list, up);
    parent.append(wrap);
    requestAnimationFrame(() => {
      const on = list.querySelector('.on');
      if (on) list.scrollTop = on.offsetTop - list.clientHeight / 2 + on.clientHeight / 2;
    });
  }

  function sceneInspector(root) {
    const P = inspector;
    const S = app.state.scene;
    const E = S.env;
    const envCh = (c) => app.sceneChanged('env', c);
    const envMod = (fn) => (v, c) => { fn(v); S.envPreset = 'custom'; envCh(c); if (c) P.refresh(); };

    const ls = section(root, 'Lighting', { key: 'lighting', hint: 'what the chrome reflects' });
    chips(P, ls, {
      label: 'Lighting presets',
      options: Object.entries(ENV_PRESETS).map(([k, v]) => ({ value: k, label: v.name, swatch: `linear-gradient(180deg, ${v.sky}, ${v.horizon} 50%, ${v.ground}), radial-gradient(circle at 20% 50%, ${v.rimA}, transparent 60%)` })),
      get: () => S.envPreset,
      set: (k) => { Object.assign(E, ENV_PRESETS[k]); S.envPreset = k; envCh(true); P.refresh(); },
    });
    slider(P, ls, { label: 'Rotate lights', min: -180, max: 180, step: 1, def: 0, get: () => S.envRotation * DEG, set: (v, c) => { S.envRotation = v / DEG; app.sceneChanged('rotation', c); }, fmt: (v) => Math.round(v) + '°' });
    slider(P, ls, { label: 'Spin', min: 0, max: 0.6, step: 0.01, def: 0.06, get: () => S.envSpin, set: (v, c) => { S.envSpin = v; app.sceneChanged('rotation', c); }, fmt: (v) => (v ? (v * 57.3).toFixed(0) + '°/s' : 'Off') });
    slider(P, ls, { label: 'Reflection strength', min: 0, max: 2.5, step: 0.01, def: 1, get: () => S.envStrength, set: (v, c) => { S.envStrength = v; envCh(c); }, fmt: (v) => v.toFixed(2) + '×' });
    color(P, ls, { label: 'Key light', get: () => E.key, set: envMod((v) => { E.key = v; }) });
    slider(P, ls, { label: 'Key brightness', min: 0, max: 12, step: 0.1, def: 5, get: () => E.keyI, set: envMod((v) => { E.keyI = v; }) });
    slider(P, ls, { label: 'Strip lights', min: 0, max: 8, step: 0.1, def: 2.4, get: () => E.stripI, set: envMod((v) => { E.stripI = v; }) });
    color(P, ls, { label: 'Rim light A', get: () => E.rimA, set: envMod((v) => { E.rimA = v; }) });
    slider(P, ls, { label: 'Rim A brightness', min: 0, max: 10, step: 0.1, def: 4.5, get: () => E.rimAI, set: envMod((v) => { E.rimAI = v; }) });
    color(P, ls, { label: 'Rim light B', get: () => E.rimB, set: envMod((v) => { E.rimB = v; }) });
    slider(P, ls, { label: 'Rim B brightness', min: 0, max: 10, step: 0.1, def: 4, get: () => E.rimBI, set: envMod((v) => { E.rimBI = v; }) });
    color(P, ls, { label: 'Floor bounce', get: () => E.floor, set: envMod((v) => { E.floor = v; }) });
    slider(P, ls, { label: 'Floor brightness', min: 0, max: 6, step: 0.05, def: 0.15, get: () => E.floorI, set: envMod((v) => { E.floorI = v; }) });
    slider(P, ls, { label: 'Rainbow strips', min: 0, max: 8, step: 0.1, def: 0, get: () => E.prismI, set: envMod((v) => { E.prismI = v; }) });
    slider(P, ls, { label: 'Horizon line', min: 0, max: 4, step: 0.05, def: 0.5, get: () => E.lineI, set: envMod((v) => { E.lineI = v; }) });
    color(P, ls, { label: 'Sky', get: () => E.sky, set: envMod((v) => { E.sky = v; }) });
    color(P, ls, { label: 'Horizon', get: () => E.horizon, set: envMod((v) => { E.horizon = v; }) });
    color(P, ls, { label: 'Ground', get: () => E.ground, set: envMod((v) => { E.ground = v; }) });

    const B = S.background;
    const bs = section(root, 'Background', { key: 'background' });
    segmented(P, bs, { label: 'Style', options: [{ value: 'solid', label: 'Solid' }, { value: 'glow', label: 'Glow' }, { value: 'env', label: 'Lighting' }], get: () => B.mode, set: (v) => { B.mode = v; app.sceneChanged('background', true); } });
    color(P, bs, { label: 'Base color', get: () => B.color, set: (v, c) => { B.color = v; app.sceneChanged('background', c); } });
    color(P, bs, { label: 'Glow color', get: () => B.glow, set: (v, c) => { B.glow = v; app.sceneChanged('background', c); } });

    const F = S.fx;
    const fx = (fn) => (v, c) => { fn(v); app.sceneChanged('fx', c); };
    const es = section(root, 'Effects', { key: 'effects' });
    slider(P, es, { label: 'Glow', min: 0, max: 2, step: 0.01, def: 0.3, get: () => F.bloom, set: fx((v) => { F.bloom = v; }) });
    slider(P, es, { label: 'Glow spread', min: 0, max: 1, step: 0.01, def: 0.35, get: () => F.bloomRadius, set: fx((v) => { F.bloomRadius = v; }) });
    slider(P, es, { label: 'Glints', min: 0, max: 2, step: 0.01, def: 0.6, get: () => F.glints, set: fx((v) => { F.glints = v; }) });
    slider(P, es, { label: 'Glint length', min: 0.3, max: 3, step: 0.01, def: 1, get: () => F.glintLength, set: fx((v) => { F.glintLength = v; }) });
    segmented(P, es, { label: 'Glint rays', options: [{ value: 4, label: '4' }, { value: 6, label: '6' }, { value: 8, label: '8' }], get: () => F.glintRays, set: (v) => { F.glintRays = v; app.sceneChanged('fx', true); } });
    slider(P, es, { label: 'Grain', min: 0, max: 1, step: 0.01, def: 0.22, get: () => F.grain, set: fx((v) => { F.grain = v; }), fmt: pct });
    slider(P, es, { label: 'Color fringe', min: 0, max: 2, step: 0.01, def: 0.35, get: () => F.ca, set: fx((v) => { F.ca = v; }) });
    slider(P, es, { label: 'Vignette', min: 0, max: 1, step: 0.01, def: 0.45, get: () => F.vignette, set: fx((v) => { F.vignette = v; }), fmt: pct });
    slider(P, es, { label: 'Exposure', min: 0.3, max: 2.5, step: 0.01, def: 1, get: () => F.exposure, set: fx((v) => { F.exposure = v; }), fmt: (v) => (Math.log2(v) >= 0 ? '+' : '') + Math.log2(v).toFixed(2) + ' EV' });

    const K = S.sparkles;
    const ss = section(root, 'Sparkles', { key: 'sparkles' });
    slider(P, ss, { label: 'Amount', min: 0, max: 400, step: 1, def: 120, get: () => K.count, set: (v, c) => { K.count = v; app.sceneChanged('sparkles', c); }, fmt: (v) => String(v) });
    slider(P, ss, { label: 'Size', min: 0.2, max: 3, step: 0.01, def: 1, get: () => K.size, set: (v, c) => { K.size = v; app.sceneChanged('sparkles', c); }, fmt: (v) => v.toFixed(2) + '×' });
    slider(P, ss, { label: 'Brightness', min: 0, max: 5, step: 0.05, def: 1.6, get: () => K.brightness, set: (v, c) => { K.brightness = v; app.sceneChanged('sparkles', c); } });
    slider(P, ss, { label: 'Twinkle', min: 0, max: 3, step: 0.01, def: 1, get: () => K.twinkle, set: (v, c) => { K.twinkle = v; app.sceneChanged('sparkles', c); } });
    color(P, ss, { label: 'Color', get: () => K.color, set: (v, c) => { K.color = v; app.sceneChanged('sparkles', c); } });

    const C = S.camera;
    const cs = section(root, 'Camera', { key: 'camera' });
    slider(P, cs, { label: 'Lens', min: 12, max: 80, step: 1, def: 32, get: () => C.fov, set: (v, c) => { C.fov = v; app.sceneChanged('camera', c); }, fmt: (v) => Math.round(12 / Math.tan((v * Math.PI) / 360)) + ' mm' });
    slider(P, cs, { label: 'Auto orbit', min: 0, max: 1, step: 0.01, def: 0, get: () => C.orbit, set: (v, c) => { C.orbit = v; app.sceneChanged('camera', c); }, fmt: (v) => (v ? pct(v) : 'Off') });
    button(cs, 'Frame everything', () => app.frameAll(), 'btn wide');
  }

  // ---------- mobile sheets ----------
  const isMobile = () => window.matchMedia('(max-width: 760px)').matches;
  function showSheet(name) {
    ui.dataset.sheet = name;
    if (name === 'object' || name === 'scene') setTab(name);
    document.querySelectorAll('.dock-b').forEach((b) => b.classList.toggle('on', b.dataset.sheet === name));
  }
  const openSheet = (name) => showSheet(name);
  document.querySelectorAll('.dock-b').forEach((b) => b.addEventListener('click', () => {
    showSheet(ui.dataset.sheet === b.dataset.sheet ? 'none' : b.dataset.sheet);
  }));

  // ---------- static wiring ----------
  document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));
  $('add-text').addEventListener('click', () => app.addObject('text'));
  $('add-star').addEventListener('click', () => app.addObject('star'));
  $('add-blob').addEventListener('click', () => app.addObject('blob'));
  const imageInput = $('add-image-input');
  function pickImage() { imageInput.click(); }
  $('add-image').addEventListener('click', pickImage);
  imageInput.addEventListener('change', () => {
    const f = imageInput.files && imageInput.files[0];
    if (f) app.addImage(f);
    imageInput.value = '';
  });

  const modeBtns = document.querySelectorAll('[data-mode]');
  modeBtns.forEach((b) => b.addEventListener('click', () => app.setMode(b.dataset.mode)));
  $('tool-space').addEventListener('click', () => app.toggleSpace());
  $('tool-frame').addEventListener('click', () => app.frameAll());
  $('tool-motion').addEventListener('click', () => app.toggleMotion());
  $('tool-hide').addEventListener('click', () => app.toggleUI());
  $('show-ui').addEventListener('click', () => app.toggleUI());

  function syncToolbar() {
    modeBtns.forEach((b) => { const on = b.dataset.mode === app.tc.mode; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
    $('tool-space').textContent = app.tc.space === 'local' ? 'Local' : 'World';
    const motion = app.state.scene.motion;
    $('tool-motion').setAttribute('aria-pressed', String(motion));
    $('tool-motion').querySelector('span').textContent = motion ? 'Pause' : 'Play';
  }

  // export menu
  const menu = $('export-menu');
  const exportBtn = $('btn-export');
  const closeMenu = () => { menu.hidden = true; exportBtn.setAttribute('aria-expanded', 'false'); };
  exportBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    menu.hidden = !menu.hidden;
    exportBtn.setAttribute('aria-expanded', String(!menu.hidden));
  });
  document.addEventListener('pointerdown', (e) => { if (!menu.hidden && !menu.contains(e.target) && e.target !== exportBtn) closeMenu(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });

  const opt = { scale: 2, transparent: false, seconds: 6, turntable: true };
  const segWire = (sel, key, cast = Number) => {
    const btns = menu.querySelectorAll(sel);
    const show = () => btns.forEach((b) => b.classList.toggle('on', cast(b.dataset.v) === opt[key]));
    btns.forEach((b) => b.addEventListener('click', () => { opt[key] = cast(b.dataset.v); show(); }));
    show();
  };
  segWire('[data-scale]', 'scale');
  segWire('[data-secs]', 'seconds');
  $('opt-transparent').addEventListener('change', (e) => { opt.transparent = e.target.checked; });
  $('opt-turntable').addEventListener('change', (e) => { opt.turntable = e.target.checked; });
  $('do-png').addEventListener('click', () => app.exportPNG({ scale: opt.scale, transparent: opt.transparent }));
  $('do-video').addEventListener('click', () => { closeMenu(); app.recordVideo({ seconds: opt.seconds, turntable: opt.turntable }); });
  $('do-glb').addEventListener('click', () => app.exportGLB());
  $('do-save-scene').addEventListener('click', () => app.saveSceneFile());
  $('do-open-scene').addEventListener('change', async (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) { await app.openSceneFile(f); closeMenu(); }
    e.target.value = '';
  });
  $('do-new').addEventListener('click', () => { app.newScene(); closeMenu(); });
  $('do-example').addEventListener('click', () => { app.loadExample(); closeMenu(); });

  let pendingRefresh = false;
  return {
    renderLayers,
    renderInspector,
    syncToolbar,
    setTab,
    onSelection() { renderLayers(); if (tab === 'object') renderInspector(); },
    // an image layer's picture finished loading: show its thumbnail and image-specific controls
    onImageReady(id) { renderLayers(); if (tab === 'object' && app.selectedId === id) renderInspector(); },
    refreshImageStatus() {
      const note = $('img-status');
      const obj = app.selected();
      if (note && obj && obj.type === 'image') showStatus(note, app.imageInfo(obj).status);
    },
    refreshInspector() {
      if (pendingRefresh) return;
      pendingRefresh = true;
      requestAnimationFrame(() => { pendingRefresh = false; inspector.refresh(); });
    },
  };
}
