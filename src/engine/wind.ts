/**
 * The wind, on the CPU. This is the twin of the vertex shader in renderer.ts
 * (keep the two in step): the lab page uses it to bend SVG shapes point by
 * point, the same way the shader bends the lattice.
 */
import type { Piece } from '../scene/scene';

export function piecePhase(id: string): number {
  let hash = 0;
  for (const ch of id) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return ((hash % 1000) / 1000) * 6.283;
}

const gust = (x: number, y: number, t: number) =>
  0.32 +
  0.46 * Math.sin(0.37 * t - x * 0.0009 + y * 0.0004) +
  0.3 * Math.sin(0.83 * t - x * 0.0021 + 1.3) +
  0.16 * Math.sin(1.9 * t - x * 0.004 + y * 0.0015 + 0.6);

const smooth = (a: number, b: number, v: number) => {
  const x = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return x * x * (3 - 2 * x);
};

/** Moves artwork point (x, y) of a piece to where the wind puts it; writes into out[offset..offset+1]. */
export function blow(piece: Piece, x: number, y: number, time: number, wind: number, phase: number, out: Float32Array | number[], offset: number) {
  const rx = piece.root[0];
  const ry = piece.root[1];
  let dx = x - rx;
  let dy = y - ry;
  const len = Math.hypot(dx, dy);
  const r = Math.min(1, len / piece.reach);
  const lever = r * r * (1.6 - 0.6 * r);
  const g = gust(rx + (x - rx) * 0.4, ry + (y - ry) * 0.4, time + phase);
  const side = len > 0.5 ? -dy / len : 0;
  const angle = piece.flex * wind * g * side * lever;
  const s = Math.sin(angle);
  const c = Math.cos(angle);
  const bx = c * dx - s * dy;
  const by = s * dx + c * dy;
  dx = bx;
  dy = by;
  const ph = x * 0.011 + y * 0.0063 - time * 3.1 + phase;
  const amp = piece.flutter * wind * smooth(0.04, 0.4, r) * (0.35 + 0.65 * Math.min(1.3, Math.max(0, g)));
  out[offset] = rx + dx + amp * Math.sin(ph);
  out[offset + 1] = ry + dy + amp * 0.7 * Math.sin(ph * 1.37 + 2.1);
}
