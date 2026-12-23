/**
 * The camera. One number, the progress t (0 = closed card, 1 = at the message),
 * decides everything: how far the viewport has opened and how far the camera has
 * travelled into the scene.
 *
 * Every piece lives on its own plane at a distance `depth` from the camera's
 * starting point. A plane at distance d seen from a camera that has moved c
 * forward appears magnified by d / (d - c), so near planes rush past while the
 * back wall barely grows. At c = 0 every plane is at magnification 1, which is
 * the artwork exactly as it was painted.
 */
import type { Piece, Scene } from '../scene/scene';

export interface View {
  /** viewport in CSS pixels */
  vw: number;
  vh: number;
  /** progress 0..1 */
  t: number;
  /** CSS pixels per artwork pixel, before perspective */
  S: number;
  /** camera travel */
  c: number;
  /** where the focus point sits on screen */
  cx: number;
  cy: number;
  /** sideways camera offset, -1..1 each */
  ox: number;
  oy: number;
  /** values at t = 1, used to place staged pieces */
  endS: number;
  endC: number;
  landscape: boolean;
  /** 0 while the card is closed, 1 once the viewport is filled */
  opened: number;
  /** the card's window on screen: centre and half size in CSS pixels, corner radius, width of the paper around it */
  frame: { x: number; y: number; hw: number; hh: number; r: number; mat: number };
}

export interface Placement {
  visible: boolean;
  /** screen = artwork * scale + (tx, ty), in CSS pixels */
  scale: number;
  tx: number;
  ty: number;
  alpha: number;
  /** perspective magnification of the piece's plane */
  m: number;
  /** share of the height over which the top edge fades out */
  fadeTop: number;
}

const PARALLAX = 84; // artwork pixels the nearest plane shifts at full offset
const PASS_FADE: [number, number] = [2.3, 3.9]; // planes fade out between these magnifications
const TITLE_FADE: [number, number] = [0.012, 0.1]; // share of the journey over which the lettering fades
const OPEN_UNTIL = 0.3; // share of the journey spent opening the card to full screen

export const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
export const smoothstep = (a: number, b: number, v: number) => {
  const x = clamp01((v - a) / (b - a));
  return x * x * (3 - 2 * x);
};
const easeInOutCubic = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
/** the camera lingers at the card, then walks, then settles */
const dollyEase = (x: number) => 0.5 - 0.5 * Math.cos(Math.PI * Math.pow(x, 1.35));

export function computeView(scene: Scene, vw: number, vh: number, t: number, ox = 0, oy = 0): View {
  const cam = scene.camera;
  const iw = scene.width - 2 * cam.inset;
  const ih = scene.height - 2 * cam.inset;
  const landscape = vw / vh >= 1.1;
  // closed: the whole card with room below it for a line of text and the studio's mark
  const closedS = Math.min((vw * (landscape ? 0.74 : 0.86)) / iw, (vh * (landscape ? 0.6 : 0.56)) / ih);
  // open: the artwork fills the viewport
  const openS = Math.max(vw / iw, vh / ih) * 1.03;
  const opened = easeInOutCubic(clamp01(t / OPEN_UNTIL));
  const S = closedS * Math.pow(openS / closedS, opened);
  const c = cam.travel * dollyEase(clamp01(t));
  const cy = vh * (0.43 + 0.07 * opened);
  const mWall = cam.wall / (cam.wall - c);
  const hw = (iw / 2) * mWall * S;
  const hh = (ih / 2) * mWall * S;
  return {
    vw,
    vh,
    t,
    S,
    c,
    cx: vw / 2,
    cy,
    ox,
    oy,
    endS: openS,
    endC: cam.travel,
    landscape,
    opened,
    frame: { x: vw / 2, y: cy, hw, hh, r: 5, mat: Math.max(7, 0.03 * (iw + ih) * 0.5 * closedS) * (S / closedS) },
  };
}

export function place(scene: Scene, piece: Piece, v: View): Placement {
  const cam = scene.camera;
  // the lettering is printed on the card: it stays where it is and fades as the journey starts
  const fixed = piece.kind === 'title';
  const depth = fixed ? cam.wall : piece.depth;
  const rel = depth - v.c;
  if (rel <= 0.04) return { visible: false, scale: 0, tx: 0, ty: 0, alpha: 0, m: Infinity, fadeTop: 0 };
  const m = depth / rel;
  let alpha = fixed ? 1 - smoothstep(TITLE_FADE[0], TITLE_FADE[1], v.t) : 1 - smoothstep(PASS_FADE[0], PASS_FADE[1], m);
  if (piece.appear) alpha *= smoothstep(piece.appear[0], piece.appear[1], v.c);
  if (alpha <= 0.003) return { visible: false, scale: 0, tx: 0, ty: 0, alpha: 0, m, fadeTop: 0 };

  // sideways camera offset: near planes slide more than the wall, which stays put
  const slide = fixed ? 0 : PARALLAX * (Math.min(1 / rel, 5) - 1 / (cam.wall - v.c));
  const sx = -v.ox * slide;
  const sy = -v.oy * slide * 0.6;

  let f = 1; // the piece's own scale about (ax, ay)
  let ax = 0;
  let ay = 0;
  let px = 0; // extra offset in artwork pixels
  let py = 0;
  let fadeTop = 0;
  if (piece.stage) {
    const pose = v.landscape ? piece.stage.landscape : piece.stage.portrait;
    const mEnd = depth / (depth - v.endC);
    f = (pose.height * v.vh) / (piece.h * v.endS * mEnd);
    ax = piece.root[0];
    ay = piece.root[1];
    fadeTop = pose.fadeTop ?? 0;
    // at the end of the journey the root stands on the bottom edge of the viewport
    px = (pose.x * v.vw - v.vw / 2) / (v.endS * mEnd) + cam.focus[0] - ax;
    py = (v.vh * 1.01 - v.vh / 2) / (v.endS * mEnd) + cam.focus[1] - ay;
    // and it rises into place as it appears
    if (piece.appear) py += (1 - smoothstep(piece.appear[0], piece.appear[1] + 0.5, v.c)) * piece.h * f * 0.12;
  }
  const scale = f * m * v.S;
  return {
    visible: true,
    scale,
    tx: v.cx + ((ax * (1 - f) + px - cam.focus[0]) * m + sx) * v.S,
    ty: v.cy + ((ay * (1 - f) + py - cam.focus[1]) * m + sy) * v.S,
    alpha,
    m,
    fadeTop,
  };
}
