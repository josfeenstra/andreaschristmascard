/**
 * Scene studio: place the pieces in depth, set where each is rooted and how
 * much it gives in the wind. Saves to src/scene/scene.tune.json when run with
 * `npm run dev`; anywhere else it offers the file as a download.
 */
import '../styles/tools.css';
import { buildScene, defaultTune, type Piece, type PieceTune, type Scene, type Tune } from '../scene/scene';
import { Renderer } from '../engine/renderer';
import { computeView, type View } from '../engine/view';

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

let tune: Tune = clone(defaultTune);
let scene: Scene = buildScene(tune);
const box = $('stage-box');
const canvas = $<HTMLCanvasElement>('stage');
const handle = $('root-handle');
const renderer = new Renderer(canvas, scene);
const tier = 1;

let selected: string | null = null;
let t = 0;
let playing = false;
let time = 0;
let last = performance.now();
let view: View = computeView(scene, 100, 100, 0);
const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
let dirty = false;

const piece = (id: string | null): Piece | undefined => scene.pieces.find((p) => p.id === id);
const pieceTune = (id: string): PieceTune => (tune.pieces[id] ??= {});

function rebuild() {
  scene = buildScene(tune);
  renderer.setScene(scene);
  void renderer.load(tier);
  dirty = true;
  $('save-info').textContent = 'Unsaved changes.';
  renderList();
}

/* ---------- list ---------- */

function renderList() {
  const ul = $('pieces');
  ul.textContent = '';
  for (const p of [...scene.pieces].reverse()) {
    const li = document.createElement('li');
    li.className = (p.id === selected ? 'is-selected ' : '') + (p.show ? '' : 'is-off');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = p.show;
    cb.title = 'Shown';
    cb.addEventListener('click', (e) => e.stopPropagation());
    cb.addEventListener('change', () => {
      pieceTune(p.id).show = cb.checked;
      rebuild();
      syncPanel();
    });
    const sw = document.createElement('span');
    sw.className = 'swatch';
    sw.style.background = p.colour;
    const label = document.createElement('span');
    label.textContent = (p.name?.en ? `${p.name.en} · ` : p.kind === 'title' ? 'lettering · ' : '') + p.id;
    const depth = document.createElement('span');
    depth.className = 'depth';
    depth.textContent = p.depth.toFixed(2);
    li.append(cb, sw, label, depth);
    li.addEventListener('click', () => select(p.id));
    ul.append(li);
  }
}

/* ---------- selected piece ---------- */

function select(id: string | null) {
  selected = id;
  renderList();
  syncPanel();
}

function bind(rangeId: string, numId: string, key: 'depth' | 'flex' | 'flutter') {
  const range = $<HTMLInputElement>(rangeId);
  const num = $<HTMLInputElement>(numId);
  const apply = (value: number) => {
    if (!selected || !Number.isFinite(value)) return;
    pieceTune(selected)[key] = value;
    range.value = String(value);
    num.value = String(value);
    rebuild();
  };
  range.addEventListener('input', () => apply(Number(range.value)));
  num.addEventListener('change', () => apply(Number(num.value)));
}
bind('p-depth', 'p-depth-n', 'depth');
bind('p-flex', 'p-flex-n', 'flex');
bind('p-flutter', 'p-flutter-n', 'flutter');

function syncPanel() {
  const p = piece(selected);
  $('piece-panel').hidden = !p;
  if (!p) return;
  $('piece-title').textContent = `${p.name?.en ?? (p.kind === 'title' ? 'Lettering' : 'Piece')} · ${p.id}`;
  for (const [key, value] of [['depth', p.depth], ['flex', p.flex], ['flutter', p.flutter]] as const) {
    $<HTMLInputElement>(`p-${key}`).value = String(value);
    $<HTMLInputElement>(`p-${key}-n`).value = String(Number(value.toFixed(3)));
  }
  $<HTMLInputElement>('p-name-en').value = p.name?.en ?? '';
  $<HTMLInputElement>('p-name-nl').value = p.name?.nl ?? '';
  $<HTMLInputElement>('p-show').checked = p.show;
  $('p-root').textContent = `Root at ${Math.round(p.root[0])}, ${Math.round(p.root[1])} · box ${p.w} × ${p.h} px` + (p.stage ? ' · staged at the end (edit poses in the JSON file)' : '');
}

for (const lang of ['en', 'nl'] as const) {
  $<HTMLInputElement>(`p-name-${lang}`).addEventListener('change', (e) => {
    if (!selected) return;
    const value = (e.target as HTMLInputElement).value.trim();
    const pt = pieceTune(selected);
    pt.name = { ...pt.name };
    if (value) pt.name[lang] = value;
    else delete pt.name[lang];
    if (!Object.keys(pt.name).length) delete pt.name;
    rebuild();
  });
}
$<HTMLInputElement>('p-show').addEventListener('change', (e) => {
  if (!selected) return;
  pieceTune(selected).show = (e.target as HTMLInputElement).checked;
  rebuild();
});
$('p-layer').addEventListener('click', () => {
  const p = piece(selected);
  if (!p) return;
  const layer = (tune.layers[String(p.layer)] ??= {});
  Object.assign(layer, { depth: p.depth, flex: p.flex, flutter: p.flutter });
  for (const other of scene.pieces) {
    if (other.layer !== p.layer) continue;
    const pt = tune.pieces[other.id];
    if (pt) {
      delete pt.depth;
      delete pt.flex;
      delete pt.flutter;
    }
  }
  rebuild();
});
$('p-reset').addEventListener('click', () => {
  if (!selected) return;
  if (defaultTune.pieces[selected]) tune.pieces[selected] = clone(defaultTune.pieces[selected]);
  else delete tune.pieces[selected];
  rebuild();
  syncPanel();
});
$('p-kick').addEventListener('click', () => selected && renderer.kick(selected, time, 1));

/* ---------- camera ---------- */

for (const key of ['travel', 'wall', 'inset'] as const) {
  const input = $<HTMLInputElement>(`c-${key}`);
  const out = $(`c-${key}-out`);
  input.value = String(tune.camera[key]);
  out.textContent = String(tune.camera[key]);
  input.addEventListener('input', () => {
    tune.camera[key] = Number(input.value);
    out.textContent = input.value;
    rebuild();
  });
}

/* ---------- stage ---------- */

function toLocal(e: PointerEvent) {
  const r = box.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}

let draggingRoot = false;
handle.addEventListener('pointerdown', (e) => {
  draggingRoot = true;
  handle.setPointerCapture(e.pointerId);
  e.stopPropagation();
});
handle.addEventListener('pointermove', (e) => {
  if (!draggingRoot || !selected) return;
  const pl = renderer.placementOf(selected);
  if (!pl || !pl.visible) return;
  const { x, y } = toLocal(e);
  pieceTune(selected).root = [Math.round((x - pl.tx) / pl.scale), Math.round((y - pl.ty) / pl.scale)];
  scene = buildScene(tune);
  renderer.setScene(scene);
  dirty = true;
  syncPanel();
});
handle.addEventListener('pointerup', () => {
  draggingRoot = false;
  rebuild();
});

box.addEventListener('pointermove', (e) => {
  const { x, y } = toLocal(e);
  pointer.tx = (x / box.clientWidth) * 2 - 1;
  pointer.ty = (y / box.clientHeight) * 2 - 1;
});
canvas.addEventListener('click', (e) => {
  const r = box.getBoundingClientRect();
  const hit = renderer.pick(e.clientX - r.left, e.clientY - r.top, view);
  select(hit?.id ?? null);
});

$('play').addEventListener('click', () => {
  playing = !playing;
  if (playing && t >= 1) t = 0;
  $('play').textContent = playing ? 'Pause' : 'Play';
});
$<HTMLInputElement>('t').addEventListener('input', (e) => {
  t = Number((e.target as HTMLInputElement).value);
  playing = false;
  $('play').textContent = 'Play';
});
$<HTMLInputElement>('wind').addEventListener('input', (e) => ($('wind-out').textContent = Number((e.target as HTMLInputElement).value).toFixed(1)));
for (const input of document.querySelectorAll<HTMLInputElement>('input[name="screen"]')) {
  input.addEventListener('change', () => {
    box.classList.toggle('is-phone', input.value === 'phone');
    box.classList.toggle('is-tablet', input.value === 'tablet');
  });
}

/* ---------- save ---------- */

function tidy(): Tune {
  const out = clone(tune);
  for (const [id, pt] of Object.entries(out.pieces)) if (!Object.keys(pt).length) delete out.pieces[id];
  return out;
}

$('save').addEventListener('click', async () => {
  const info = $('save-info');
  try {
    const res = await fetch('/__save-tune', { method: 'POST', body: JSON.stringify(tidy()) });
    if (!res.ok) throw new Error(String(res.status));
    dirty = false;
    info.textContent = 'Saved to src/scene/scene.tune.json.';
  } catch {
    info.textContent = 'Saving only works while running "npm run dev". Use Download JSON and replace src/scene/scene.tune.json.';
  }
});
$('download').addEventListener('click', () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(tidy(), null, 1) + '\n'], { type: 'application/json' }));
  a.download = 'scene.tune.json';
  a.click();
  URL.revokeObjectURL(a.href);
});
$('revert').addEventListener('click', () => {
  tune = clone(defaultTune);
  rebuild();
  dirty = false;
  $('save-info').textContent = 'Back to the saved tuning.';
  syncPanel();
});
addEventListener('beforeunload', (e) => {
  if (dirty) e.preventDefault();
});

/* ---------- loop ---------- */

function frame(now: number) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  time += dt;
  if (playing) {
    t = Math.min(1, t + dt / 13);
    if (t >= 1) {
      playing = false;
      $('play').textContent = 'Play';
    }
    $<HTMLInputElement>('t').value = String(t);
  }
  $('t-out').textContent = t.toFixed(2);
  const look = $<HTMLInputElement>('look').checked ? 1 : 0;
  pointer.x += (pointer.tx * look - pointer.x) * Math.min(1, dt * 4);
  pointer.y += (pointer.ty * look - pointer.y) * Math.min(1, dt * 4);
  const vw = box.clientWidth;
  const vh = box.clientHeight;
  renderer.resize(vw, vh);
  view = computeView(scene, vw, vh, t, pointer.x, pointer.y);
  renderer.draw(view, {
    time,
    wind: Number($<HTMLInputElement>('wind').value),
    backdrop: [0.941, 0.937, 0.882],
    lattice: $<HTMLInputElement>('box').checked ? 'box' : 'fine',
    showLattice: $<HTMLInputElement>('lattice').checked,
    selected,
    snow: $<HTMLInputElement>('snow').checked,
  });
  const pl = selected ? renderer.placementOf(selected) : undefined;
  const p = piece(selected);
  if (p && pl?.visible) {
    handle.hidden = false;
    handle.style.transform = `translate(${p.root[0] * pl.scale + pl.tx}px, ${p.root[1] * pl.scale + pl.ty}px)`;
  } else {
    handle.hidden = true;
  }
  requestAnimationFrame(frame);
}

renderList();
const q = new URLSearchParams(location.search);
if (q.has('t')) {
  t = Number(q.get('t'));
  $<HTMLInputElement>('t').value = String(t);
}
if (q.has('lattice')) $<HTMLInputElement>('lattice').checked = true;
if (q.has('box')) $<HTMLInputElement>('box').checked = true;
if (q.has('select')) select(q.get('select'));
requestAnimationFrame(frame);
void renderer.load(tier).then(() => ((window as unknown as { __ready: boolean }).__ready = true));
