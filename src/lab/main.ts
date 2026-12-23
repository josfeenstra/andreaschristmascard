/**
 * Shape lab: the same piece and the same wind, drawn as pixels on a 2 x 2
 * lattice (a box deform), as pixels on a fine lattice, and as traced SVG shapes
 * whose every point is moved.
 */
import '../styles/tools.css';
import { asset, buildScene, type Piece, type Scene } from '../scene/scene';
import { Renderer } from '../engine/renderer';
import type { View } from '../engine/view';
import { blow, piecePhase } from '../engine/wind';

const $ = <T extends Element>(id: string) => document.getElementById(id) as unknown as T;
const full = buildScene();
const choices = full.pieces.filter((p) => p.show && p.kind === 'plant').reverse();
const select = $<HTMLSelectElement>('piece');
for (const p of choices) {
  const o = document.createElement('option');
  o.value = p.id;
  o.textContent = (p.name?.en ? `${p.name.en} · ` : '') + p.id;
  select.append(o);
}

const boxCanvas = $<HTMLCanvasElement>('pane-box');
const fineCanvas = $<HTMLCanvasElement>('pane-fine');
const svg = $<SVGSVGElement>('pane-svg');
let piece: Piece = choices.find((p) => p.id === 'L23-1') ?? choices[0];
select.value = piece.id;

const sceneFor = (p: Piece): Scene => ({
  ...full,
  camera: { ...full.camera, focus: [p.x + p.w / 2, p.y + p.h / 2], inset: 0 },
  pieces: [{ ...p, stage: undefined, appear: undefined, depth: 5 }],
});
const boxRenderer = new Renderer(boxCanvas, sceneFor(piece));
const fineRenderer = new Renderer(fineCanvas, sceneFor(piece));

interface Shape {
  el: SVGPathElement;
  /** per subpath: absolute points, x0 y0 then triples of control, control, end */
  subpaths: Float32Array[];
}
let shapes: Shape[] = [];
let pointCount = 0;
let sizes: Record<string, { svg: number; webp1x: number; webp2x: number; shapes: number }> = {};
let centre = { x: 0, y: 0 };
let time = 0;
let last = performance.now();
let svgMs = 0;

/** Parse the tracer's paths (M, m, C, c, Z) into absolute cubic segments. */
function parsePath(d: string): Float32Array[] {
  const tokens = d.match(/[MmCcZz]|-?(?:\d*\.\d+|\d+\.?)(?:e-?\d+)?/g) ?? [];
  const out: Float32Array[] = [];
  let pts: number[] = [];
  let cmd = '';
  let x = 0;
  let y = 0;
  let i = 0;
  const num = () => Number(tokens[i++]);
  while (i < tokens.length) {
    if (/[MmCcZz]/.test(tokens[i])) cmd = tokens[i++];
    if (cmd === 'Z' || cmd === 'z') {
      if (pts.length) out.push(new Float32Array(pts));
      pts = [];
      cmd = '';
    } else if (cmd === 'M' || cmd === 'm') {
      if (pts.length) out.push(new Float32Array(pts));
      const rel = cmd === 'm';
      x = (rel ? x : 0) + num();
      y = (rel ? y : 0) + num();
      pts = [x, y];
      cmd = rel ? 'c' : 'C';
    } else if (cmd === 'C' || cmd === 'c') {
      const rel = cmd === 'c';
      const bx = rel ? x : 0;
      const by = rel ? y : 0;
      const a = [num() + bx, num() + by, num() + bx, num() + by, num() + bx, num() + by];
      pts.push(...a);
      x = a[4];
      y = a[5];
    } else i++;
  }
  if (pts.length) out.push(new Float32Array(pts));
  return out;
}

async function loadSvg(p: Piece) {
  const text = await (await fetch(asset(`scene/svg/${p.id}.svg`))).text();
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  svg.textContent = '';
  shapes = [];
  pointCount = 0;
  for (const src of doc.querySelectorAll('path')) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    el.setAttribute('fill', src.getAttribute('fill') ?? '#000');
    const subpaths = parsePath(src.getAttribute('d') ?? '');
    // the tracer works in the piece's own pixels; move the points into artwork space
    for (const sp of subpaths) {
      for (let k = 0; k < sp.length; k += 2) {
        sp[k] += p.x;
        sp[k + 1] += p.y;
      }
      pointCount += sp.length / 2;
    }
    svg.append(el);
    shapes.push({ el, subpaths });
  }
}

async function choose(id: string) {
  piece = choices.find((p) => p.id === id) ?? choices[0];
  centre = { x: piece.x + piece.w / 2, y: piece.y + piece.h / 2 };
  shapes = [];
  svg.textContent = '';
  for (const r of [boxRenderer, fineRenderer]) {
    r.setScene(sceneFor(piece));
    void r.load(2);
  }
  await loadSvg(piece);
}

const zoomValue = () => Math.pow(16, Number($<HTMLInputElement>('zoom').value));

function frame(now: number) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  time += dt;
  const wind = Number($<HTMLInputElement>('wind').value);
  const zoom = zoomValue();
  const size = boxCanvas.parentElement!.clientWidth;
  const S = (size / Math.max(piece.w, piece.h)) * 0.86 * zoom;
  $('zoom-out').textContent = `${zoom < 10 ? zoom.toFixed(1) : Math.round(zoom)}×`;
  $('wind-out').textContent = wind.toFixed(1);
  const focusX = piece.x + piece.w / 2;
  const focusY = piece.y + piece.h / 2;
  const view: View = {
    vw: size, vh: size, t: 1, S, c: 0,
    cx: size / 2 - (centre.x - focusX) * S, cy: size / 2 - (centre.y - focusY) * S,
    ox: 0, oy: 0, endS: S, endC: 0, landscape: true, opened: 1,
    frame: { x: size / 2, y: size / 2, hw: 1e6, hh: 1e6, r: 0 },
  };
  const showLattice = $<HTMLInputElement>('lattice').checked;
  const common = { time, wind, backdrop: [0.12, 0.24, 0.19] as [number, number, number], showLattice };
  boxRenderer.resize(size, size);
  boxRenderer.draw(view, { ...common, lattice: 'box' });
  fineRenderer.resize(size, size);
  fineRenderer.draw(view, { ...common, lattice: 'fine' });

  // SVG: move every point of every shape
  const t0 = performance.now();
  const half = size / (2 * S);
  svg.setAttribute('viewBox', `${centre.x - half} ${centre.y - half} ${half * 2} ${half * 2}`);
  const phase = piecePhase(piece.id);
  const q = [0, 0];
  const fmt = (v: number) => (Math.round(v * 10) / 10).toString();
  for (const shape of shapes) {
    let d = '';
    for (const sp of shape.subpaths) {
      blow(piece, sp[0], sp[1], time, wind, phase, q, 0);
      d += `M${fmt(q[0])} ${fmt(q[1])}C`;
      for (let k = 2; k < sp.length; k += 2) {
        blow(piece, sp[k], sp[k + 1], time, wind, phase, q, 0);
        d += `${fmt(q[0])} ${fmt(q[1])} `;
      }
      d += 'Z';
    }
    shape.el.setAttribute('d', d);
  }
  svgMs += (performance.now() - t0 - svgMs) * 0.08;

  const sz = sizes[piece.id];
  const kb = (n: number) => `${Math.round(n / 1024)} kB`;
  if (sz) {
    $('stats-box').textContent = `4 points move. Image: ${kb(sz.webp1x)} (half size), ${kb(sz.webp2x)} (full size).`;
    const nx = Math.min(36, Math.max(2, Math.ceil(piece.w / 100)));
    const ny = Math.min(36, Math.max(2, Math.ceil(piece.h / 100)));
    $('stats-fine').textContent = `${(nx + 1) * (ny + 1)} points move, on the graphics card. Same image files.`;
    $('stats-svg').textContent = `${sz.shapes} shapes, ${pointCount.toLocaleString('en')} points move, in script: ${svgMs.toFixed(1)} ms per frame. File: ${kb(sz.svg)}.`;
  }
  requestAnimationFrame(frame);
}

// drag to pan, in all three panes together
for (const pane of document.querySelectorAll<HTMLElement>('.lab-pane')) {
  pane.style.touchAction = 'none';
  pane.style.cursor = 'grab';
  let from: { x: number; y: number } | null = null;
  pane.addEventListener('pointerdown', (e) => {
    from = { x: e.clientX, y: e.clientY };
    pane.setPointerCapture(e.pointerId);
  });
  pane.addEventListener('pointermove', (e) => {
    if (!from) return;
    const S = (pane.clientWidth / Math.max(piece.w, piece.h)) * 0.86 * zoomValue();
    centre.x -= (e.clientX - from.x) / S;
    centre.y -= (e.clientY - from.y) / S;
    from = { x: e.clientX, y: e.clientY };
  });
  pane.addEventListener('pointerup', () => (from = null));
  pane.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const input = $<HTMLInputElement>('zoom');
      input.value = String(Math.min(1, Math.max(0, Number(input.value) - e.deltaY / 1500)));
    },
    { passive: false },
  );
}
select.addEventListener('change', () => void choose(select.value));

async function start() {
  const q = new URLSearchParams(location.search);
  if (q.has('zoom')) $<HTMLInputElement>('zoom').value = q.get('zoom')!;
  if (q.has('piece')) select.value = q.get('piece')!;
  try {
    sizes = await (await fetch(asset('scene/svg/index.json'))).json();
  } catch {
    sizes = {};
  }
  await choose(select.value);
  if (q.has('x')) centre.x = Number(q.get('x'));
  if (q.has('y')) centre.y = Number(q.get('y'));
  requestAnimationFrame(frame);
  setTimeout(() => ((window as unknown as { __ready: boolean }).__ready = true), 2500);
}
void start();
