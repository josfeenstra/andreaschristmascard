/**
 * The wind, on the CPU. This is the twin of the vertex shader in renderer.ts
 * (keep the two in step): the lab page uses it to bend SVG shapes point by
 * point, the same way the shader bends a piece as a whole. (The leaves' own
 * swing is only in the shader.)
 */
import type { Piece } from '../scene/scene';

export function piecePhase(id: string): number {
  let hash = 0;
  for (const ch of id) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return ((hash % 1000) / 1000) * 6.283;
}

/** How hard it blows at a place and time, 0..1: slow swells that travel from left to right. */
export const gust = (x: number, y: number, t: number) => 0.5 + 0.5 * Math.sin(0.55 * t - x * 0.0016 + 0.6 * Math.sin(0.21 * t + y * 0.001));

/** A piece's lean, -1..1: back and forth, further when it gusts. */
export const lean = (rootX: number, rootY: number, t: number, phase: number) => {
  const g = gust(rootX, rootY, t);
  return (0.3 + 0.7 * g) * (0.82 * Math.sin(0.9 * t + phase) + 0.18 * Math.sin(2.3 * t + 1.7 * phase)) + 0.22 * g;
};

/** Moves artwork point (x, y) of a piece to where the wind puts it; writes into out[offset..offset+1]. */
export function blow(piece: Piece, x: number, y: number, time: number, wind: number, phase: number, out: Float32Array | number[], offset: number) {
  const rx = piece.root[0];
  const ry = piece.root[1];
  const dx = x - rx;
  const dy = y - ry;
  const len = Math.hypot(dx, dy);
  const r = Math.min(1, len / piece.reach);
  const lever = r * r * (1.6 - 0.6 * r);
  const side = len > 0.5 ? -dy / len : 0;
  const angle = piece.flex * wind * lean(rx, ry, time, phase) * side * lever;
  const s = Math.sin(angle);
  const c = Math.cos(angle);
  out[offset] = rx + c * dx - s * dy;
  out[offset + 1] = ry + s * dx + c * dy;
}
