import '../styles/card.css';
import { buildScene, type Piece } from '../scene/scene';
import { Renderer } from '../engine/renderer';
import { clamp01, computeView, smoothstep, type View } from '../engine/view';
import { codeFromUrl, decodeCard, emptyCard, type Card } from './codec';
import { browserLang, fill, strings } from './i18n';
import { renderTitle } from './title';

const DURATION = 13; // seconds from tap to message
const REWIND = 1.3;
const WIND = [0.4, 1, 1.75];

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const app = $('app');
const canvas = $<HTMLCanvasElement>('stage');
const poster = $('poster');
const intro = $('intro');
const message = $('message');
const bar = $('bar');
const tag = $('tag');

const params = new URLSearchParams(location.search);
const embedded = params.has('embed');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const scene = buildScene();
const hasStage = scene.pieces.some((p) => p.show && p.stage);
const titlePiece = scene.pieces.find((p) => p.kind === 'title' && p.show);

let renderer: Renderer | null = null;
try {
  renderer = new Renderer(canvas, scene);
} catch (err) {
  console.warn('Showing the flat card:', err);
  app.classList.add('is-flat');
}
if (embedded) app.classList.add('is-embedded');

let card: Card = emptyCard(browserLang());
let personal = false;
let tier: 1 | 2 = 1;
let t = 0;
let mode: 'closed' | 'playing' | 'held' | 'rewinding' = 'closed';
let time = Number(params.get('time') ?? 0);
const frozen = params.has('time');
let last = performance.now();
let view: View = computeView(scene, innerWidth, innerHeight, 0);
const pointer = { x: 0, y: 0, tx: 0, ty: 0, active: false };
let tilt: { g0: number; b0: number } | null = null;
let tagTimer = 0;
let shown = false;

/* ---------- words ---------- */

function setText() {
  const s = strings[card.lang];
  document.documentElement.lang = card.lang;
  document.title = card.to ? fill(s.pageTitleFor, { to: card.to }) : s.pageTitle;
  $('intro-for').textContent = card.to ? fill(s.forName, { to: card.to }) : s.forYou;
  $('open-label').textContent = matchMedia('(hover: hover) and (pointer: fine)').matches ? s.openDesktop : s.open;
  $('replay-label').textContent = s.replay;
  $('make-label').textContent = s.make;
  $('credit-label').textContent = s.credit;
  poster.querySelector('img')!.alt = s.posterAlt;
  $('make').hidden = personal;

  const body = $('msg-body');
  body.textContent = '';
  const text = card.message || (personal ? '' : s.defaultMessage);
  let i = 0;
  const to = $('msg-to');
  to.textContent = card.to ? fill(s.dear, { to: card.to }) : '';
  to.className = 'msg-to line';
  to.style.setProperty('--i', String(i++));
  for (const para of text.split(/\n{2,}/)) {
    if (!para.trim()) continue;
    const p = document.createElement('p');
    p.className = 'line';
    p.style.setProperty('--i', String(i++));
    p.textContent = para; // always as text: a link can carry anything
    body.append(p);
  }
  const from = $('msg-from');
  from.textContent = card.from;
  from.className = 'msg-from line';
  from.style.setProperty('--i', String(i++));
  layoutMessage();
  void updateTitle();
}

async function updateTitle() {
  if (!renderer || !titlePiece) return;
  const wanted = card.title.trim();
  const painted = strings[card.lang].defaultTitle;
  if (!wanted || wanted.replace(/\s+/g, ' ').toLowerCase() === painted.toLowerCase()) renderer.setTitleImage(null);
  else renderer.setTitleImage(await renderTitle(wanted, titlePiece, tier));
}

async function readCard() {
  const code = codeFromUrl(location.href);
  const decoded = code ? await decodeCard(code, browserLang()) : null;
  personal = !!decoded;
  card = decoded ?? emptyCard(browserLang());
  if (code && !decoded) card.message = strings[card.lang].broken;
  setText();
}

/* ---------- layout ---------- */

function layoutMessage() {
  const vw = innerWidth;
  const vh = innerHeight;
  const landscape = vw / vh >= 1.1;
  const s = message.style;
  if (hasStage && landscape) {
    s.left = `${Math.round(vw * 0.07)}px`;
    s.width = `${Math.round(Math.min(vw * 0.47, 700))}px`;
    s.top = `${Math.round(vh * 0.1)}px`;
    s.height = `${Math.round(vh * 0.76)}px`;
    s.justifyItems = 'start';
    s.textAlign = 'left';
  } else if (hasStage) {
    s.left = `${Math.round(vw * 0.08)}px`;
    s.width = `${Math.round(vw * 0.84)}px`;
    s.top = `${Math.round(vh * 0.06)}px`;
    s.height = `${Math.round(vh * 0.41)}px`;
    s.justifyItems = 'start';
    s.textAlign = 'left';
  } else {
    const w = Math.min(vw * 0.84, 720);
    s.left = `${Math.round((vw - w) / 2)}px`;
    s.width = `${Math.round(w)}px`;
    s.top = `${Math.round(vh * 0.12)}px`;
    s.height = `${Math.round(vh * 0.72)}px`;
    s.justifyItems = 'center';
    s.textAlign = 'center';
  }
  // largest type that fits the box
  const inner = message.querySelector<HTMLElement>('.message-inner')!;
  const boxH = parseFloat(s.height);
  let lo = 13;
  let hi = Math.max(lo, Math.min(34, vw * 0.058, vh * 0.062));
  for (let i = 0; i < 7; i++) {
    const mid = (lo + hi) / 2;
    message.style.setProperty('--fit', `${mid}px`);
    if (inner.scrollHeight <= boxH + 1) lo = mid;
    else hi = mid;
  }
  message.style.setProperty('--fit', `${lo}px`);
}

function layoutClosed() {
  const closed = computeView(scene, innerWidth, innerHeight, 0);
  const f = closed.frame;
  const ps = poster.style;
  ps.left = `${f.x - f.hw}px`;
  ps.top = `${f.y - f.hh}px`;
  ps.width = `${f.hw * 2}px`;
  ps.height = `${f.hh * 2}px`;
  ps.borderRadius = `${f.r}px`;
  const img = poster.querySelector('img')!;
  const k = closed.S; // CSS px per artwork px
  img.style.width = `${scene.width * k}px`;
  img.style.height = `${scene.height * k}px`;
  img.style.left = `${-scene.camera.inset * k}px`;
  img.style.top = `${-scene.camera.inset * k}px`;
  intro.style.top = `${f.y + f.hh + Math.max(14, innerHeight * 0.028)}px`;
}

function resize() {
  renderer?.resize(innerWidth, innerHeight);
  layoutClosed();
  layoutMessage();
}

/* ---------- the journey ---------- */

function open() {
  if (mode !== 'closed') return;
  app.dataset.state = 'open';
  if (!renderer) {
    t = 1;
    mode = 'held';
    return;
  }
  if (reducedMotion) {
    t = 1;
    mode = 'held';
    return;
  }
  mode = 'playing';
  askForTilt();
}

function replay() {
  if (!renderer || reducedMotion) {
    t = 0;
    mode = 'closed';
    app.dataset.state = 'closed';
    return;
  }
  mode = 'rewinding';
}

function scrub(delta: number) {
  if (mode === 'closed' || mode === 'rewinding' || !renderer || reducedMotion) return;
  mode = 'held';
  t = clamp01(t + delta);
  if (t <= 0) {
    mode = 'closed';
    app.dataset.state = 'closed';
  }
}

function askForTilt() {
  const D = window.DeviceOrientationEvent as (typeof DeviceOrientationEvent & { requestPermission?: () => Promise<string> }) | undefined;
  if (!D || !matchMedia('(pointer: coarse)').matches) return;
  const listen = () =>
    addEventListener('deviceorientation', (e) => {
      if (e.gamma == null || e.beta == null) return;
      tilt ??= { g0: e.gamma, b0: e.beta };
      pointer.tx = Math.max(-1, Math.min(1, (e.gamma - tilt.g0) / 16));
      pointer.ty = Math.max(-1, Math.min(1, (e.beta - tilt.b0) / 16));
      pointer.active = true;
    });
  if (typeof D.requestPermission === 'function') D.requestPermission().then((r) => r === 'granted' && listen(), () => {});
  else listen();
}

function showTag(piece: Piece, x: number, y: number) {
  const name = piece.name?.[card.lang] ?? piece.name?.en;
  if (!name) return;
  tag.textContent = name;
  const w = tag.offsetWidth;
  tag.style.transform = `translate(${Math.max(8, Math.min(innerWidth - w - 8, x - w / 2))}px, ${Math.max(8, y - 52)}px)`;
  tag.classList.add('is-shown');
  clearTimeout(tagTimer);
  tagTimer = window.setTimeout(() => tag.classList.remove('is-shown'), 1700);
}

function touchPlant(x: number, y: number) {
  if (!renderer) return;
  const piece = renderer.pick(x, y, view);
  if (!piece || piece.kind === 'title') return;
  renderer.kick(piece.id, time, 1);
  showTag(piece, x, y);
}

function frame(now: number) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (!frozen) time += dt;
  if (mode === 'playing') {
    t = Math.min(1, t + dt / DURATION);
    if (t >= 1) mode = 'held';
  } else if (mode === 'rewinding') {
    t = Math.max(0, t - dt / REWIND);
    if (t <= 0) {
      mode = 'closed';
      app.dataset.state = 'closed';
    }
  }

  // look around: the pointer or the phone's tilt, plus a slow drift so it is never dead still
  const still = reducedMotion ? 0 : 1;
  const driftX = Math.sin(time * 0.23) * 0.22;
  const driftY = Math.cos(time * 0.19) * 0.18;
  pointer.x += ((pointer.active ? pointer.tx : 0) + driftX - pointer.x) * Math.min(1, dt * 3.2);
  pointer.y += ((pointer.active ? pointer.ty : 0) + driftY - pointer.y) * Math.min(1, dt * 3.2);

  view = computeView(scene, innerWidth, innerHeight, t, pointer.x * still, pointer.y * still);
  if (renderer) {
    renderer.draw(view, {
      time,
      wind: reducedMotion ? 0 : WIND[card.wind],
      backdrop: [0.941, 0.937, 0.882],
      snow: card.snow,
    });
  }

  intro.style.opacity = String(1 - smoothstep(0, 0.07, t));
  intro.style.pointerEvents = t > 0.02 ? 'none' : '';
  const reveal = smoothstep(0.8, 0.93, t);
  message.style.opacity = String(reveal);
  message.style.transform = `scale(${0.94 + 0.06 * reveal})`;
  const nowShown = t > 0.87;
  if (nowShown !== shown) {
    shown = nowShown;
    message.classList.toggle('is-shown', shown);
    message.classList.toggle('is-live', shown);
  }
  bar.classList.toggle('is-shown', t > 0.965);
  document.body.style.backgroundColor = view.opened > 0.98 ? scene.background : '';
  requestAnimationFrame(frame);
}

/* ---------- input ---------- */

let drag: { y: number; moved: number } | null = null;

app.addEventListener('pointermove', (e) => {
  if (e.pointerType === 'mouse') {
    pointer.tx = (e.clientX / innerWidth) * 2 - 1;
    pointer.ty = (e.clientY / innerHeight) * 2 - 1;
    pointer.active = true;
  }
  if (drag && e.pointerType !== 'mouse') {
    const dy = e.clientY - drag.y;
    drag.y = e.clientY;
    drag.moved += Math.abs(dy);
    if (drag.moved > 8) scrub(-dy / (innerHeight * 1.6));
  }
});
app.addEventListener('pointerdown', (e) => {
  if ((e.target as HTMLElement).closest('.bar, .message.is-live')) return;
  drag = { y: e.clientY, moved: 0 };
});
app.addEventListener('pointerup', (e) => {
  const d = drag;
  drag = null;
  if (!d || d.moved > 8) return;
  if (mode === 'closed') open();
  else touchPlant(e.clientX, e.clientY);
});
document.addEventListener('mouseleave', () => (pointer.active = false));
app.addEventListener(
  'wheel',
  (e) => {
    if ((e.target as HTMLElement).closest('.message.is-live')) return;
    e.preventDefault();
    if (mode === 'closed' && e.deltaY > 0) open();
    else scrub(e.deltaY / 2600);
  },
  { passive: false },
);
addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    if (mode === 'closed' && !(e.target as HTMLElement).closest('a, .bar')) {
      e.preventDefault();
      open();
    }
  } else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') scrub(0.04);
  else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') scrub(-0.04);
  else if (e.key === 'Escape' && mode !== 'closed') replay();
  else if (e.key === 'End' && mode !== 'closed') scrub(1);
});
$('replay').addEventListener('click', replay);
addEventListener('resize', resize);
addEventListener('hashchange', () => void readCard());
// the card writer drives its preview through these
addEventListener('message', (e) => {
  if (e.origin !== location.origin || !e.data || typeof e.data !== 'object') return;
  if (e.data.type === 'card:seek' && typeof e.data.t === 'number') {
    t = clamp01(e.data.t);
    mode = t <= 0 ? 'closed' : 'held';
    app.dataset.state = t <= 0 ? 'closed' : 'open';
  } else if (e.data.type === 'card:play') {
    t = 0;
    mode = 'closed';
    open();
  }
});

/* ---------- start ---------- */

async function start() {
  resize();
  await readCard();
  // the message is measured again once its typefaces have arrived
  void document.fonts.ready.then(layoutMessage);
  if (params.has('t')) {
    t = clamp01(Number(params.get('t')));
    mode = t > 0 ? 'held' : 'closed';
    app.dataset.state = t > 0 ? 'open' : 'closed';
  }
  requestAnimationFrame(frame);
  if (!renderer) return;
  renderer.onContextRestored = () => void updateTitle();
  await renderer.load(1);
  app.classList.add('is-ready');
  const best = Renderer.pickTier();
  if (best === 2) {
    await renderer.load(2);
    tier = 2;
    await updateTitle();
  }
  (window as unknown as { __cardReady: boolean }).__cardReady = true;
}

void start();
