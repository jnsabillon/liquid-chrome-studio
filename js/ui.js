// ui.js — small control kit: sections, sliders, colors, segmented, toggles, chips.
// Every control reads through get() and writes through set(value, commit),
// where commit=false while dragging and true on release.

export function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

let uid = 0;
const nextId = (p) => `${p}-${++uid}`;

export class Panel {
  constructor(root) { this.root = root; this.refreshers = []; }
  clear() { this.root.textContent = ''; this.refreshers = []; }
  refresh() { for (const f of this.refreshers) f(); }
}

const OPEN_KEY = 'lcs:sections';
let openState = {};
try { openState = JSON.parse(localStorage.getItem(OPEN_KEY) || '{}'); } catch { openState = {}; }

export function section(parent, title, { key, open = true, hint } = {}) {
  const d = el('details', 'sec');
  const k = key || title;
  d.open = openState[k] ?? open;
  const s = el('summary', 'sec-h');
  s.append(el('span', 'sec-t', title));
  if (hint) s.append(el('span', 'sec-hint', hint));
  const body = el('div', 'sec-b');
  d.append(s, body);
  d.addEventListener('toggle', () => {
    openState[k] = d.open;
    try { localStorage.setItem(OPEN_KEY, JSON.stringify(openState)); } catch { /* storage unavailable */ }
  });
  parent.append(d);
  return body;
}

export function slider(panel, parent, o) {
  const id = o.id || nextId('s');
  const row = el('div', 'ctl slider');
  const top = el('div', 'ctl-top');
  const lab = el('label', null, o.label);
  lab.htmlFor = id;
  if (o.def !== undefined) lab.title = 'Double-click to reset';
  const val = el('output', 'val');
  top.append(lab, val);
  const input = el('input');
  input.type = 'range'; input.id = id;
  input.min = o.min; input.max = o.max; input.step = o.step ?? 0.01;
  row.append(top, input);
  parent.append(row);
  const fmt = (v) => (o.fmt ? o.fmt(v) : (+v).toFixed(2));
  const fill = () => input.style.setProperty('--t', String((input.value - o.min) / (o.max - o.min)));
  const show = () => { const v = o.get(); input.value = v; val.textContent = fmt(v); fill(); };
  input.addEventListener('input', () => { o.set(+input.value, false); val.textContent = fmt(+input.value); fill(); });
  input.addEventListener('change', () => o.set(+input.value, true));
  lab.addEventListener('dblclick', () => { if (o.def !== undefined) { o.set(o.def, true); show(); } });
  panel.refreshers.push(show);
  show();
  return row;
}

export function color(panel, parent, o) {
  const id = o.id || nextId('c');
  const row = el('div', 'ctl color');
  const lab = el('label', null, o.label);
  lab.htmlFor = id;
  const wrap = el('div', 'color-wrap');
  const sw = el('input');
  sw.type = 'color'; sw.id = id;
  const hex = el('span', 'hex');
  wrap.append(hex, sw);
  row.append(lab, wrap);
  parent.append(row);
  const show = () => { const v = o.get(); sw.value = v; hex.textContent = v.toUpperCase(); };
  sw.addEventListener('input', () => { o.set(sw.value, false); hex.textContent = sw.value.toUpperCase(); });
  sw.addEventListener('change', () => o.set(sw.value, true));
  panel.refreshers.push(show);
  show();
  return row;
}

export function segmented(panel, parent, o) {
  const row = el('div', 'ctl seg-row');
  if (o.label) row.append(el('span', 'seg-label', o.label));
  const seg = el('div', 'seg');
  seg.setAttribute('role', 'radiogroup');
  if (o.label) seg.setAttribute('aria-label', o.label);
  const btns = o.options.map((opt) => {
    const b = el('button', 'seg-b', opt.label);
    b.type = 'button';
    if (opt.title) b.title = opt.title;
    b.setAttribute('role', 'radio');
    b.addEventListener('click', () => { o.set(opt.value, true); show(); });
    seg.append(b);
    return b;
  });
  row.append(seg);
  parent.append(row);
  const show = () => {
    const v = o.get();
    btns.forEach((b, i) => { const on = o.options[i].value === v; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); });
  };
  panel.refreshers.push(show);
  show();
  return row;
}

export function toggle(panel, parent, o) {
  const id = o.id || nextId('t');
  const row = el('label', 'ctl toggle');
  row.htmlFor = id;
  const txt = el('span', null, o.label);
  const input = el('input');
  input.type = 'checkbox'; input.id = id;
  const knob = el('span', 'switch');
  row.append(txt, input, knob);
  parent.append(row);
  const show = () => { input.checked = !!o.get(); };
  input.addEventListener('change', () => o.set(input.checked, true));
  panel.refreshers.push(show);
  show();
  return row;
}

export function chips(panel, parent, o) {
  const wrap = el('div', 'chips');
  wrap.setAttribute('role', 'radiogroup');
  if (o.label) wrap.setAttribute('aria-label', o.label);
  const btns = o.options.map((opt) => {
    const b = el('button', 'chip');
    b.type = 'button';
    b.setAttribute('role', 'radio');
    if (opt.swatch) { const s = el('span', 'chip-sw'); s.style.background = opt.swatch; b.append(s); }
    b.append(el('span', 'chip-t', opt.label));
    b.addEventListener('click', () => { o.set(opt.value); show(); });
    wrap.append(b);
    return b;
  });
  parent.append(wrap);
  const show = () => {
    const v = o.get();
    btns.forEach((b, i) => { const on = o.options[i].value === v; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); });
  };
  panel.refreshers.push(show);
  show();
  return wrap;
}

export function button(parent, label, onClick, cls = 'btn') {
  const b = el('button', cls, label);
  b.type = 'button';
  b.addEventListener('click', onClick);
  parent.append(b);
  return b;
}

// Three small numeric fields (x / y / z) for precise transforms
export function vec3Field(panel, parent, o) {
  const row = el('div', 'ctl vec3');
  row.append(el('span', 'vec-label', o.label));
  const box = el('div', 'vec-box');
  const inputs = ['x', 'y', 'z'].map((axis, i) => {
    const w = el('label', 'vec-in');
    w.append(el('span', 'axis', axis.toUpperCase()));
    const inp = el('input');
    inp.type = 'number'; inp.step = o.step ?? 0.05;
    inp.id = nextId('v');
    inp.setAttribute('aria-label', `${o.label} ${axis}`);
    inp.addEventListener('change', () => {
      const v = o.get().slice();
      const n = parseFloat(inp.value);
      if (Number.isFinite(n)) { v[i] = n; o.set(v, true); }
      show();
    });
    w.append(inp);
    box.append(w);
    return inp;
  });
  row.append(box);
  parent.append(row);
  const show = () => {
    const v = o.get();
    inputs.forEach((inp, i) => { if (document.activeElement !== inp) inp.value = (+v[i]).toFixed(o.digits ?? 2); });
  };
  panel.refreshers.push(show);
  show();
  return row;
}

export function toast(msg, ms = 2600) {
  const t = document.getElementById('toast');
  if (!t) return;
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._h);
  toast._h = setTimeout(() => t.classList.remove('show'), ms);
}
