/**
 * The card's sounds, rendered offline with SYNTH's engine (the modular rack in
 * the nest repo). Nothing of the synth is copied here: this script only imports
 * it from where it lives and keeps the audio it renders.
 *
 *   whoosh  the card arriving from the top     noise through the synth's filters
 *   paper   the envelope being opened          the same, in short crackles
 *   tada    the card revealed                  the theme's mallet voice
 *   theme   the walk through the garden        mallets and three small drums, eight bars
 *
 * Run (from the project root; needs bun and ffmpeg with libmp3lame):
 *
 *   SYNTH_DIR=../../nest/apps/synth/web ~/.bun/bin/bun tools/sounds.ts
 *
 * SYNTH_DIR defaults to ../../nest/apps/synth/web next to this project. The WAVs
 * go to $SOUNDS_TMP (default: the system temp folder), the MP3s to public/audio/.
 * If THEME_BARS or THEME_BPM change, change them in src/card/sound.ts too.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SYNTH = resolve(ROOT, process.env.SYNTH_DIR ?? '../../nest/apps/synth/web');
const TMP = resolve(process.env.SOUNDS_TMP ?? join(tmpdir(), 'card-sounds'));
const OUT = join(ROOT, 'public/audio');

const SR = 44100;
export const THEME_BPM = 100;
export const THEME_BARS = 8;
const L = (THEME_BARS * 4 * 60) / THEME_BPM; // seconds in one pass of the loop

const { newCore } = await import(join(SYNTH, 'rts.ts'));
const { BLOCK, syncOf } = await import(join(SYNTH, 'core.ts'));
const { kitPatch } = await import(join(SYNTH, 'patches.ts'));
const { connect, DEFAULTS, emptyPattern, DRUM_TRACKS } = await import(join(SYNTH, 'rack-lib.ts'));
const { wavFile } = await import(join(SYNTH, 'wav-lib.ts'));
const { Rng, Svf, svfG, Reverb } = await import(join(SYNTH, 'dsp-lib.ts'));

type Stereo = { l: Float32Array; r: Float32Array };

/* ---------- the rack ---------- */

/**
 * The mallet: a sine with a second one two octaves up (a wooden bar's first
 * overtone), struck and left to ring out. The filter opens for an instant on
 * each note, which gives the stick's knock.
 */
const mallet = (volume: number, decay: number, wet: number) => ({
  osc: [
    { wave: 'sine', octave: 0, detune: 0, level: 1 },
    { wave: 'sine', octave: 2, detune: 0, level: 0.22 },
    { wave: 'triangle', octave: 1, detune: 0, level: 0.1 },
  ],
  noise: 0,
  cutoff: 1500,
  emphasis: 0,
  contour: 0.45,
  keytrack: 1,
  filterEnv: { a: 0.001, d: 0.07, s: 0, r: 0.07 },
  ampEnv: { a: 0.002, d: decay, s: 0, r: decay },
  glide: 0,
  mod: { wave: 'triangle', rate: 5, rateTo: 5, sweep: 1, amount: 0, pitch: false, filter: false, amp: false },
  drive: 1,
  phaser: 0,
  wet,
  volume,
});

const node = (type: string, n: number, params: Record<string, unknown> = {}) => ({ id: `${type}-${n}`, type, x: 0, y: 0, params: { ...DEFAULTS[type](), ...params } });

function board(nodes: unknown[], cables: [string, string][], bpm: number) {
  let rack: any = { nodes, cables: [], bpm, metronome: false, volume: 0.8, view: null };
  for (const [a, b] of cables) {
    const before = rack.cables.length;
    rack = connect(rack, { node: a, port: 'out' }, { node: b, port: 'in' });
    if (rack.cables.length === before) throw new Error(`no cable ${a} > ${b}`);
  }
  return rack;
}

/** Runs a rack for `seconds`; `at` are things to do on the way (seconds, then what). */
function render(rack: unknown, seconds: number, at: [number, (send: (m: unknown) => void) => void][] = []): Stereo {
  const core = newCore(SR, () => {});
  const send = (m: unknown) => core.handle(m);
  send(syncOf(rack, new Map()));
  const total = Math.ceil((seconds * SR) / BLOCK) * BLOCK;
  const out = { l: new Float32Array(total), r: new Float32Array(total) };
  const l = new Float32Array(BLOCK);
  const r = new Float32Array(BLOCK);
  const todo = [...at].sort((a, b) => a[0] - b[0]);
  for (let done = 0; done < total; done += BLOCK) {
    while (todo.length && todo[0]![0] * SR <= done) todo.shift()![1](send);
    core.process(l, r, BLOCK);
    out.l.set(l, done);
    out.r.set(r, done);
  }
  return out;
}

const drums = (n: number, steps: Record<string, (number | [number, 2])[]>, params: Record<string, unknown>) => {
  const pattern = emptyPattern();
  for (const [track, list] of Object.entries(steps)) {
    const row = pattern[DRUM_TRACKS.indexOf(track)];
    for (const s of list) {
      if (Array.isArray(s)) row[s[0]] = 2;
      else row[s] = 1;
    }
  }
  return node('drums', n, { pattern, length: 16, kit: 'analog', swing: 0, drive: 1, ...params });
};

/* ---------- theme ---------- */

/** One bar a line: eighths, C major pentatonic. Bars four and eight end on a rest, where the loop turns. */
export const MELODY = [
  'e5 g5 a5 g5 e5 ~ c5 ~',
  'd5 e5 g5 e5 d5 ~ a4 ~',
  'e5 g5 a5 c6 a5 ~ g5 ~',
  'e5 d5 c5 ~ c5 ~ ~ ~',
  'e5 g5 a5 g5 e5 ~ c5 ~',
  'd5 e5 g5 e5 d5 ~ a4 ~',
  'c6 a5 g5 e5 g5 ~ a5 ~',
  'g5 e5 d5 ~ c5 ~ ~ ~',
];
/** Under it, the same mallets two octaves down. */
export const BASS = ['c3 ~ ~ g3 ~ ~ g3 ~', 'a2 ~ ~ e3 ~ ~ e3 ~', 'c3 ~ ~ g3 ~ ~ g3 ~', 'g2 ~ ~ d3 ~ ~ ~ ~'];
/** Sixteenths of the bar each drum is struck on ([n, 2]: harder). Nothing after step 12 but the shaker. */
export const LOW_BONGO = { tom: [[0, 2], 3, 6, 10] as (number | [number, 2])[] };
export const HIGH_BONGO = { tom: [7, [12, 2]] as (number | [number, 2])[], rim: [4] };
export const SHAKER = { hat: [0, [2, 2], 4, [6, 2], 8, [10, 2], 12, [14, 2]] as (number | [number, 2])[] };

function theme(): Stereo {
  const alt = (bars: string[]) => `<${bars.map((b) => `[${b}]`).join(' ')}>`;
  const rack = board(
    [
      node('notes', 1, { text: alt(MELODY), gate: 0.5, oct: 0 }),
      { ...node('patch', 1), params: kitPatch(mallet(0.62, 0.32, 0.16), 'mallet', 8) },
      node('notes', 2, { text: alt(BASS), gate: 0.5, oct: 0 }),
      { ...node('patch', 2), params: kitPatch(mallet(0.3, 0.5, 0.1), 'low mallet', 4) },
      drums(1, LOW_BONGO, { tune: 1.55, decay: 0.55, level: 0.32 }),
      drums(2, HIGH_BONGO, { tune: 2.3, decay: 0.4, level: 0.27 }),
      drums(3, SHAKER, { tune: 1.2, decay: 0.7, level: 0.3 }),
      node('output', 1, { volume: 0.8 }),
    ],
    [
      ['notes-1', 'patch-1'],
      ['patch-1', 'output-1'],
      ['notes-2', 'patch-2'],
      ['patch-2', 'output-1'],
      ['drums-1', 'output-1'],
      ['drums-2', 'output-1'],
      ['drums-3', 'output-1'],
    ],
    THEME_BPM,
  );
  const raw = render(rack, 2 * L + 1, [[0, (send) => send({ t: 'play' })]]);

  // how alike two passes are as played (the oscillators run free, so not to the sample)
  let natural = 0;
  for (let i = Math.round(0.5 * L * SR); i < Math.round(0.95 * L * SR); i++) natural = Math.max(natural, Math.abs(raw.l[i]! - raw.l[i + Math.round(L * SR)]!));

  // Made periodic to the sample where the loop turns: in the rest that ends bar
  // twelve the second pass is faded into the first one's, a bar on. From there the
  // file is what was heard L seconds before, so jumping back L is no jump at all.
  const len = Math.round((1.5 * L + 0.4) * SR);
  const fadeFrom = Math.round((1.5 * L - 0.26) * SR);
  const fadeLen = Math.round(0.05 * SR);
  const shift = Math.round(L * SR);
  const made: Stereo = { l: new Float32Array(len), r: new Float32Array(len) };
  for (const side of ['l', 'r'] as const) {
    for (let i = 0; i < len; i++) {
      const k = Math.min(1, Math.max(0, (i - fadeFrom) / fadeLen));
      made[side][i] = raw[side][i]! * (1 - k) + (k > 0 ? raw[side][i - shift]! * k : 0);
    }
  }
  // the last 50 ms fade out, for players that run past the loop's end
  fade(made, 0, 0.05);
  let loop = 0;
  for (let i = Math.round((0.5 * L - 0.2) * SR); i < Math.round((0.5 * L + 0.34) * SR); i++) loop = Math.max(loop, Math.abs(made.l[i]! - made.l[i + shift]!), Math.abs(made.r[i]! - made.r[i + shift]!));
  console.log(`theme: ${THEME_BARS} bars at ${THEME_BPM} bpm, L = ${L} s; two passes differ by up to ${natural.toFixed(4)} as played, by ${loop.toExponential(1)} around the loop points after the join`);
  return made;
}

/* ---------- tada ---------- */

function tada(): Stereo {
  const rack = board(
    [node('keys', 1), { ...node('patch', 1), params: kitPatch(mallet(0.5, 0.55, 0.24), 'mallet', 8) }, node('output', 1, { volume: 0.8 })],
    [
      ['keys-1', 'patch-1'],
      ['patch-1', 'output-1'],
    ],
    120,
  );
  // "ta": three quick steps up; "da": the chord they were heading for
  const hits: [number, number[]][] = [
    [0.02, [79]], // g5
    [0.11, [84]], // c6
    [0.2, [88]], // e6
    [0.36, [72, 84, 88, 91, 96]], // c5 c6 e6 g6 c7
  ];
  const at: [number, (send: (m: unknown) => void) => void][] = [];
  for (const [when, notes] of hits) {
    for (const note of notes) {
      const id = `k${when}-${note}`;
      at.push([when, (send) => send({ t: 'cmd', id: 'keys-1', cmd: 'on', a: { id, note } })]);
      at.push([when + 0.12, (send) => send({ t: 'cmd', id: 'keys-1', cmd: 'off', a: { id, note } })]);
    }
  }
  const out = render(rack, 1.7, at);
  fade(out, 0, 0.35);
  return out;
}

/* ---------- whoosh and paper: the synth's noise and filters, driven from here ---------- */

function fade(s: Stereo, fadeIn: number, fadeOut: number) {
  const n = s.l.length;
  const a = Math.round(fadeIn * SR);
  const b = Math.round(fadeOut * SR);
  for (let i = 0; i < n; i++) {
    let g = 1;
    if (i < a) g = i / a;
    if (i > n - b) g = Math.min(g, (n - i) / b);
    s.l[i] = s.l[i]! * g;
    s.r[i] = s.r[i]! * g;
  }
}

/** Something light coming down through the air: a band of noise that rises, swells and drops away. */
function whoosh(): Stereo {
  const seconds = 0.75;
  const n = Math.round(seconds * SR);
  const out: Stereo = { l: new Float32Array(n), r: new Float32Array(n) };
  const rng = new Rng(0x51ce);
  const band = new Svf();
  const air = new Svf();
  for (let i = 0; i < n; i++) {
    const x = i / n;
    // the band sweeps up to its peak at 0.55 and falls back: something passing
    const bell = Math.exp(-(((x - 0.55) / 0.2) ** 2));
    const hz = 350 * 9 ** bell * (1 - 0.25 * x);
    band.set(svfG(hz, SR), 1 / 1.6);
    air.set(svfG(hz * 2.6, SR), 1 / 0.9);
    const white = rng.next();
    band.tick(white);
    air.tick(white);
    const loud = Math.sin(Math.PI * Math.min(1, x / 0.62) * 0.5) ** 2 * (x < 0.62 ? 1 : Math.exp(-(x - 0.62) * 13));
    const s = (band.band * 0.9 + air.band * 0.35) * loud;
    // it comes from one side of the head a little before the other
    const pan = 0.5 + 0.3 * Math.sin((x - 0.5) * Math.PI);
    out.l[i] = s * Math.cos((pan * Math.PI) / 2);
    out.r[i] = s * Math.sin((pan * Math.PI) / 2);
  }
  fade(out, 0.01, 0.06);
  return out;
}

/** An envelope opened: the flap lifted (a run of small crackles), then the card drawn out (a longer rub). */
function paper(): Stereo {
  const seconds = 0.85;
  const n = Math.round(seconds * SR);
  const out: Stereo = { l: new Float32Array(n), r: new Float32Array(n) };
  const rng = new Rng(0x9a9e5);
  // crackles: short bursts of noise, each through its own narrow-ish band
  const grains: { at: number; len: number; hz: number; gain: number; pan: number }[] = [];
  const scatter = (from: number, to: number, count: number, gain: number) => {
    for (let k = 0; k < count; k++) {
      const u = rng.uni();
      grains.push({ at: from + (to - from) * u, len: 0.003 + 0.014 * rng.uni() ** 2, hz: 1800 * 4 ** rng.uni(), gain: gain * (0.35 + 0.65 * rng.uni()), pan: 0.3 + 0.4 * rng.uni() });
    }
  };
  scatter(0.02, 0.3, 46, 1);
  scatter(0.36, 0.74, 30, 0.55);
  for (const g of grains) {
    const f = new Svf();
    f.set(svfG(g.hz, SR), 1 / 1.4);
    const start = Math.round(g.at * SR);
    const len = Math.round(g.len * 7 * SR);
    for (let i = 0; i < len && start + i < n; i++) {
      f.tick(rng.next());
      const s = (f.band * 1.2 + f.high * 0.5) * g.gain * Math.exp(-i / (g.len * SR));
      out.l[start + i] = out.l[start + i]! + s * Math.cos((g.pan * Math.PI) / 2);
      out.r[start + i] = out.r[start + i]! + s * Math.sin((g.pan * Math.PI) / 2);
    }
  }
  // the rub: hissy noise that swells twice, rough at the edges
  const rub = new Svf();
  const body = new Svf();
  rub.set(svfG(3200, SR), 1 / 0.7);
  body.set(svfG(700, SR), 1 / 1.1);
  let rough = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const white = rng.next();
    rub.tick(white);
    body.tick(white);
    if (i % 90 === 0) rough = 0.55 + 0.45 * rng.uni();
    const swell = 0.5 * Math.exp(-(((t - 0.16) / 0.1) ** 2)) + 0.85 * Math.exp(-(((t - 0.55) / 0.13) ** 2));
    const s = (rub.high * 0.3 + body.band * 0.22) * swell * rough;
    out.l[i] = out.l[i]! + s;
    out.r[i] = out.r[i]! + s;
  }
  // a small room around it, so it isn't in the listener's ear
  const room = new Reverb(SR);
  const wet: Stereo = { l: new Float32Array(n), r: new Float32Array(n) };
  room.process(out.l, out.r, wet.l, wet.r, 0, n, 0.05, 0.7);
  for (let i = 0; i < n; i++) {
    out.l[i] = out.l[i]! + wet.l[i]! * 0.12;
    out.r[i] = out.r[i]! + wet.r[i]! * 0.12;
  }
  fade(out, 0.004, 0.08);
  return out;
}

/* ---------- out ---------- */

function level(s: Stereo, peakDb: number) {
  let top = 0;
  for (let i = 0; i < s.l.length; i++) top = Math.max(top, Math.abs(s.l[i]!), Math.abs(s.r[i]!));
  const g = top > 0 ? 10 ** (peakDb / 20) / top : 0;
  for (let i = 0; i < s.l.length; i++) {
    s.l[i] = s.l[i]! * g;
    s.r[i] = s.r[i]! * g;
  }
}

function measure(name: string, s: Stereo) {
  let top = 0;
  let sum = 0;
  let bad = 0;
  for (let i = 0; i < s.l.length; i++) {
    const a = s.l[i]!;
    const b = s.r[i]!;
    if (!Number.isFinite(a) || !Number.isFinite(b)) bad++;
    top = Math.max(top, Math.abs(a), Math.abs(b));
    sum += a * a + b * b;
  }
  const db = (v: number) => (20 * Math.log10(Math.max(v, 1e-9))).toFixed(1);
  console.log(`${name}: ${(s.l.length / SR).toFixed(2)} s, peak ${db(top)} dBFS, rms ${db(Math.sqrt(sum / (2 * s.l.length)))} dBFS, bad samples ${bad}`);
  if (bad) throw new Error(`${name} has samples that are not numbers`);
}

mkdirSync(TMP, { recursive: true });
mkdirSync(OUT, { recursive: true });
const sounds: [string, Stereo, number, string][] = [
  ['whoosh', whoosh(), -6, '96k'],
  ['paper', paper(), -6, '96k'],
  ['tada', tada(), -6, '96k'],
  ['theme', theme(), -10, '96k'],
];
for (const [name, s, peakDb, rate] of sounds) {
  level(s, peakDb);
  measure(name, s);
  const wav = join(TMP, `${name}.wav`);
  writeFileSync(wav, wavFile(s.l, s.r, SR));
  const mp3 = join(OUT, `${name}.mp3`);
  const run = spawnSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-i', wav, '-codec:a', 'libmp3lame', '-b:a', rate, '-map_metadata', '-1', '-fflags', '+bitexact', mp3], { stdio: 'inherit' });
  if (run.status !== 0) throw new Error(`ffmpeg failed on ${name}`);
  console.log(`  -> ${mp3} (${(statSync(mp3).size / 1024).toFixed(0)} KB)`);
}
