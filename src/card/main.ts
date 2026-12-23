import '../styles/card.css';
import { buildScene } from '../scene/scene';
import { Renderer } from '../engine/renderer';
import { clamp01, computeView, smoothstep, type View } from '../engine/view';
import { codeFromUrl, decodeCard, emptyCard, type Card } from './codec';
import { browserLang, fill, strings } from './i18n';
import { Sky } from './sky';
import { sound, type Effect } from './sound';
import { renderTitle } from './title';

const DURATION = 13; // seconds from tap to message
const REWIND = 1.3;
const WIND = [0.45, 1, 1.7];
const IN_ENVELOPE = 0.94; // the card's size while it sits in its envelope

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const app = $('app');
const canvas = $<HTMLCanvasElement>('stage');
const lift = $('lift');
const poster = $('poster');
const intro = $('intro');
const message = $('message');
const bar = $('bar');
const logo = $('logo');
const mute = $('mute');
const envBack = $('env-back');
const envFront = $('env-front');
const flap = $('env-flap');
const flapOpen = $('env-flap-open');

const params = new URLSearchParams(location.search);
const embedded = params.has('embed');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const fine = matchMedia('(hover: hover) and (pointer: fine)').matches;
const scene = buildScene();
const hasStage = scene.pieces.some((p) => p.show && p.stage);
const titlePiece = scene.pieces.find((p) => p.kind === 'title' && p.show);
// the envelope: for real visits; the card writer's preview and the debug addresses start at the card
const withEnvelope = params.has('env') ? params.get('env') !== '0' : !embedded && !reducedMotion && !params.has('t');
// a preview inside the card writer stays quiet until its play buttons are used
let withSound = !embedded || params.get('sound') === '1';

let renderer: Renderer | null = null;
try {
  renderer = new Renderer(canvas, scene);
} catch (err) {
  console.warn('Showing the flat card:', err);
  app.classList.add('is-flat');
}
if (embedded) app.classList.add('is-embedded');
const sky = new Sky($<HTMLCanvasElement>('sky'), reducedMotion);

let card: Card = emptyCard(browserLang());
let personal = false;
let tier: 1 | 2 = 1;
let t = 0;
/** in its envelope, coming out of it, or out: the journey below only runs once the card is out */
let stage: 'waiting' | 'sealed' | 'unsealing' | 'card' = 'card';
let mode: 'closed' | 'playing' | 'held' | 'rewinding' = 'closed';
let time = Number(params.get('time') ?? 0);
const frozen = params.has('time');
let last = performance.now();
let view: View = computeView(scene, innerWidth, innerHeight, 0);
const pointer = { x: 0, y: 0, tx: 0, ty: 0, active: false };
let tilt: { g0: number; b0: number } | null = null;
let shown = false;
let shadow = 1;
let themeLevel = 0;

const play = (name: Effect) => withSound && sound.play(name);

/* ---------- words ---------- */

function setHint() {
  const s = strings[card.lang];
  $('open-label').textContent = stage === 'card' ? (fine ? s.openDesktop : s.open) : fine ? s.unsealDesktop : s.unseal;
}

function setText() {
  const s = strings[card.lang];
  document.documentElement.lang = card.lang;
  document.title = card.to ? fill(s.pageTitleFor, { to: card.to }) : s.pageTitle;
  $('env-for').textContent = card.to ? fill(s.forName, { to: card.to }) : s.forYou;
  setHint();
  $('replay-label').textContent = s.replay;
  $('make-label').textContent = s.make;
  $('credit-label').textContent = s.credit;
  mute.setAttribute('aria-label', s.sound);
  poster.querySelector('img')!.alt = s.posterAlt;
  $('make').hidden = personal;

  // a card with nothing written on it yet shows where the words go
  const placeholder = !card.message.trim() && !card.to && !card.from;
  message.classList.toggle('is-placeholder', placeholder);
  const body = $('msg-body');
  body.textContent = '';
  const text = placeholder ? s.placeholderMessage : card.message;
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
  const name = placeholder ? s.placeholderFrom : card.from;
  from.textContent = name ? fill(s.sign, { from: name }) : '';
  from.className = 'msg-from line';
  from.style.setProperty('--i', String(i++));
  layoutMessage();
  void updateTitle();
}

async function updateTitle() {
  if (!renderer || !titlePiece) return;
  const s = strings[card.lang];
  const wanted = (card.title.trim() || s.defaultTitle).replace(/\s+/g, ' ');
  // the artist's own lettering when the words are hers, the same typeface for anything else
  if (wanted.toLowerCase() === s.paintedTitle.toLowerCase()) renderer.setTitleImage(null);
  else renderer.setTitleImage(await renderTitle(wanted, titlePiece, tier));
}

async function readCard() {
  const code = codeFromUrl(location.href);
  const decoded = code ? await decodeCard(code, browserLang()) : null;
  personal = !!decoded;
  card = decoded ?? emptyCard(browserLang());
  if (code && !decoded) {
    personal = true;
    card.message = strings[card.lang].broken;
  }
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

/** Size of the envelope around the closed card, in CSS pixels. */
function envelopeBox() {
  const f = computeView(scene, innerWidth, innerHeight, 0).frame;
  const w = (f.hw + f.mat) * 2 * IN_ENVELOPE * 1.1;
  const h = (f.hh + f.mat) * 2 * IN_ENVELOPE * 1.13;
  return { x: f.x - w / 2, y: f.y - h / 2, w, h, f };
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
  ps.setProperty('--mat', `${f.mat}px`);
  const img = poster.querySelector('img')!;
  const k = closed.S; // CSS px per artwork px
  img.style.width = `${scene.width * k}px`;
  img.style.height = `${scene.height * k}px`;
  img.style.left = `${-scene.camera.inset * k}px`;
  img.style.top = `${-scene.camera.inset * k}px`;

  const e = envelopeBox();
  for (const el of [envBack, envFront]) {
    el.style.left = `${e.x}px`;
    el.style.top = `${e.y}px`;
    el.style.width = `${e.w}px`;
    el.style.height = `${e.h}px`;
    el.style.setProperty('--env-h', `${e.h}px`);
    el.style.setProperty('--env-r', `${Math.max(5, e.h * 0.022)}px`);
  }
  lift.style.transformOrigin = `${f.x}px ${f.y}px`;
  // the line of help sits under the card, or under the envelope while the card is in it
  const below = stage === 'card' ? f.y + f.hh + f.mat : e.y + e.h;
  intro.style.top = `${below + Math.max(12, innerHeight * 0.024)}px`;
}

function resize() {
  renderer?.resize(innerWidth, innerHeight);
  sky.resize(innerWidth, innerHeight);
  layoutClosed();
  layoutMessage();
}

/* ---------- the envelope ---------- */

function setStage(next: typeof stage) {
  stage = next;
  app.dataset.stage = next;
  setHint();
  layoutClosed();
}

const settle = (a: Animation) => a.finished.catch(() => undefined);

/** The envelope drops in from above, with the card inside. */
function arrive() {
  setStage('sealed');
  shadow = 0;
  flap.style.visibility = '';
  flapOpen.style.visibility = '';
  lift.style.zIndex = '';
  lift.style.transform = `scale(${IN_ENVELOPE})`;
  const timing: KeyframeAnimationOptions = { duration: 1000, delay: 200, easing: 'cubic-bezier(0.2, 1.25, 0.4, 1)', fill: 'backwards' };
  const from = 'translate3d(0, -120vh, 0) rotate(-10deg)';
  const to = 'translate3d(0, 0, 0) rotate(0deg)';
  for (const el of [envBack, envFront]) el.animate([{ transform: from }, { transform: to }], timing);
  lift.animate([{ transform: `${from} scale(${IN_ENVELOPE})` }, { transform: `${to} scale(${IN_ENVELOPE})` }], timing);
  window.setTimeout(() => play('whoosh'), 260);
}

/** The flap opens, the card comes out, the envelope falls away. */
async function unseal() {
  if (stage !== 'sealed') return;
  setStage('unsealing');
  if (withSound) sound.unlock();
  play('paper');
  const e = envelopeBox();
  const turn = 'perspective(900px) rotateX';
  await settle(flap.animate([{ transform: `${turn}(0deg)` }, { transform: `${turn}(-90deg)` }], { duration: 200, easing: 'ease-in', fill: 'forwards' }));
  flap.style.visibility = 'hidden';
  flapOpen.style.visibility = 'visible';
  await settle(flapOpen.animate([{ transform: `${turn}(-90deg)` }, { transform: `${turn}(-180deg)` }], { duration: 230, easing: 'ease-out', fill: 'forwards' }));

  // the card slides up and out while the envelope sinks
  // (no higher than the top of the window)
  const top = e.f.y - (e.f.hh + e.f.mat) * IN_ENVELOPE;
  const up = -Math.max(0, Math.min(0.34 * e.h, top - 14));
  const down = 1.06 * e.h + up;
  const pull: KeyframeAnimationOptions = { duration: 640, easing: 'cubic-bezier(0.35, 0, 0.2, 1)', fill: 'forwards' };
  const sinking = [envBack, envFront].map((el) => el.animate([{ transform: 'translateY(0)' }, { transform: `translateY(${down}px)` }], pull));
  const rising = lift.animate([{ transform: `translateY(0) scale(${IN_ENVELOPE})` }, { transform: `translateY(${up}px) scale(${IN_ENVELOPE})` }], pull);
  await settle(rising);

  // out: the card comes forward to its place, the envelope drops out of sight
  lift.style.zIndex = '6';
  shadow = 0.001; // eases to 1 in the frame loop
  play('whoosh');
  const away: KeyframeAnimationOptions = { duration: 620, easing: 'cubic-bezier(0.5, 0, 0.9, 0.5)', fill: 'forwards' };
  const falling = [envBack, envFront].map((el) =>
    el.animate([{ transform: `translateY(${down}px)`, opacity: 1 }, { transform: `translateY(${down + innerHeight * 0.8}px) rotate(8deg)`, opacity: 0 }], away),
  );
  const landing = lift.animate([{ transform: `translateY(${up}px) scale(${IN_ENVELOPE})` }, { transform: 'translateY(0) scale(1)' }], {
    duration: 700,
    easing: 'cubic-bezier(0.25, 1.3, 0.4, 1)',
    fill: 'forwards',
  });
  window.setTimeout(() => play('tada'), 330);
  await Promise.all([settle(landing), ...falling.map(settle)]);

  lift.style.transform = '';
  lift.style.zIndex = '';
  for (const a of [rising, landing, ...sinking, ...falling, ...flap.getAnimations(), ...flapOpen.getAnimations()]) a.cancel();
  setStage('card');
}

/* ---------- the journey ---------- */

function open() {
  if (stage !== 'card' || mode !== 'closed') return;
  app.dataset.state = 'open';
  if (withSound) sound.unlock();
  if (!renderer || reducedMotion) {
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

/** A tap on a plant makes it nod and its leaves shake. */
function touchPlant(x: number, y: number) {
  if (!renderer) return;
  const piece = renderer.pick(x, y, view);
  if (!piece || piece.kind === 'title') return;
  renderer.kick(piece.id, time, 1);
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
  if (shadow > 0 && shadow < 1) shadow = Math.min(1, shadow + dt * 2.2);
  if (renderer) {
    renderer.draw(view, {
      time,
      wind: reducedMotion ? 0 : WIND[card.wind],
      snow: card.snow,
      shadow,
    });
  }
  // the night sky is hidden once the picture fills the window
  if (view.opened < 0.995) sky.draw(dt);

  const closedness = 1 - smoothstep(0, 0.07, t);
  intro.style.opacity = String(closedness);
  intro.style.pointerEvents = t > 0.02 ? 'none' : '';
  logo.style.opacity = String(1 - smoothstep(0.02, 0.14, t));
  logo.style.pointerEvents = t > 0.05 ? 'none' : '';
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

  // the theme plays while the camera walks, softer once it has arrived
  const level = mode === 'closed' || mode === 'rewinding' ? 0 : t > 0.96 ? 0.5 : 0.9;
  if (level !== themeLevel) {
    themeLevel = level;
    if (withSound) sound.theme(level);
  }
  requestAnimationFrame(frame);
}

/* ---------- input ---------- */

let drag: { y: number; moved: number } | null = null;
const onControl = (e: Event) => !!(e.target as HTMLElement).closest('.bar, .logo, .mute, .message.is-live');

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
  if (onControl(e)) return;
  drag = { y: e.clientY, moved: 0 };
});
app.addEventListener('pointerup', (e) => {
  const d = drag;
  drag = null;
  if (!d || d.moved > 8) return;
  if (stage === 'sealed') void unseal();
  else if (stage !== 'card') return;
  else if (mode === 'closed') open();
  else touchPlant(e.clientX, e.clientY);
});
document.addEventListener('mouseleave', () => (pointer.active = false));
app.addEventListener(
  'wheel',
  (e) => {
    if ((e.target as HTMLElement).closest('.message.is-live')) return;
    e.preventDefault();
    if (stage !== 'card') return;
    if (mode === 'closed' && e.deltaY > 0) open();
    else scrub(e.deltaY / 2600);
  },
  { passive: false },
);
addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    if ((e.target as HTMLElement).closest('a, .bar, .mute')) return;
    if (stage === 'sealed') {
      e.preventDefault();
      void unseal();
    } else if (stage === 'card' && mode === 'closed') {
      e.preventDefault();
      open();
    }
  } else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') scrub(0.04);
  else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') scrub(-0.04);
  else if (e.key === 'Escape' && mode !== 'closed') replay();
  else if (e.key === 'End' && mode !== 'closed') scrub(1);
});
$('replay').addEventListener('click', replay);
mute.setAttribute('aria-pressed', String(sound.muted));
mute.addEventListener('click', () => {
  sound.unlock();
  sound.setMuted(!sound.muted);
  mute.setAttribute('aria-pressed', String(sound.muted));
});
addEventListener('resize', resize);
addEventListener('hashchange', () => void readCard());
// the card writer drives its preview through these
addEventListener('message', (e) => {
  if (e.origin !== location.origin || !e.data || typeof e.data !== 'object' || stage === 'unsealing') return;
  const type = e.data.type;
  if (type === 'card:envelope') {
    if (reducedMotion) return;
    withSound = true;
    sound.unlock();
    void sound.prepare().catch(() => undefined);
    for (const el of [envBack, envFront, lift, flap, flapOpen]) for (const a of el.getAnimations()) a.cancel();
    t = 0;
    mode = 'closed';
    app.dataset.state = 'closed';
    arrive();
    return;
  }
  if (stage !== 'card') return;
  if (type === 'card:seek' && typeof e.data.t === 'number') {
    t = clamp01(e.data.t);
    mode = t <= 0 ? 'closed' : 'held';
    app.dataset.state = t <= 0 ? 'closed' : 'open';
  } else if (type === 'card:play') {
    withSound = true;
    void sound.prepare().catch(() => undefined);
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
  const sounds = withSound ? sound.prepare().catch(() => undefined) : Promise.resolve();
  if (withEnvelope) {
    // the envelope waits a moment for its whoosh, but not long
    if (params.get('stage') === 'sealed') {
      setStage('sealed');
      lift.style.transform = `scale(${IN_ENVELOPE})`;
      shadow = 0;
    } else {
      setStage('waiting');
      void Promise.race([sounds, new Promise((r) => setTimeout(r, 500))]).then(arrive);
    }
  }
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
