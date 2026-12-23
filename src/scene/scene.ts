/**
 * The scene: every cut-out piece of the artwork with where it sits in depth,
 * where it is rooted and how much it gives in the wind.
 *
 * scene.auto.json comes from tools/extract.py (geometry, never edited by hand).
 * scene.tune.json holds the hand tuning (edited in the scene studio).
 */
import auto from './scene.auto.json';
import tuneFile from './scene.tune.json';

export type Lang = 'en' | 'nl';

export interface StagePose {
  /** where the root lands across the viewport, 0 = left edge, 1 = right edge */
  x: number;
  /** height of the piece as a fraction of the viewport height */
  height: number;
  /** share of the piece's height over which its top edge fades out (hides where the artwork was cut off) */
  fadeTop?: number;
}

export interface PieceTune {
  show?: boolean;
  depth?: number;
  /** bend at the tip in radians for a wind of strength 1 */
  flex?: number;
  /** leaf flutter in artwork pixels */
  flutter?: number;
  root?: [number, number];
  /** camera travel over which the piece fades in: [start, end] */
  appear?: [number, number];
  /** stands on the viewport's bottom edge at the end of the journey instead of following the artwork */
  stage?: { landscape: StagePose; portrait: StagePose };
  name?: Partial<Record<Lang, string>>;
}

export interface Tune {
  camera: { focus: [number, number]; inset: number; travel: number; wall: number };
  layers: Record<string, PieceTune>;
  pieces: Record<string, PieceTune>;
}

export interface Piece extends Required<Pick<PieceTune, 'show' | 'depth' | 'flex' | 'flutter' | 'root'>> {
  id: string;
  layer: number;
  kind: 'plant' | 'title';
  x: number;
  y: number;
  w: number;
  h: number;
  /** distance from the root to the farthest corner */
  reach: number;
  area: number;
  colour: string;
  appear?: [number, number];
  stage?: { landscape: StagePose; portrait: StagePose };
  name?: Partial<Record<Lang, string>>;
}

export interface Scene {
  width: number;
  height: number;
  background: string;
  camera: Tune['camera'];
  /** far to near: the order they are painted in */
  pieces: Piece[];
}

interface AutoPiece {
  id: string;
  layer: number;
  kind: string;
  shownInArt: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
  root: number[];
  area: number;
  colour: string;
}

export const defaultTune = tuneFile as unknown as Tune;

export function buildScene(tune: Tune = defaultTune): Scene {
  const pieces: Piece[] = (auto.pieces as AutoPiece[]).map((p, index) => {
    const t: PieceTune = { ...tune.layers[String(p.layer)], ...tune.pieces[p.id] };
    const root = (t.root ?? [p.root[0], p.root[1]]) as [number, number];
    const corners = [
      [p.x, p.y],
      [p.x + p.w, p.y],
      [p.x, p.y + p.h],
      [p.x + p.w, p.y + p.h],
    ];
    const reach = Math.max(...corners.map(([cx, cy]) => Math.hypot(cx - root[0], cy - root[1])), 1);
    return {
      id: p.id,
      layer: p.layer,
      kind: p.kind === 'title' ? 'title' : 'plant',
      x: p.x,
      y: p.y,
      w: p.w,
      h: p.h,
      area: p.area,
      colour: p.colour,
      show: t.show ?? p.shownInArt,
      // without tuning, layers stack evenly between the front and the back wall
      depth: t.depth ?? tune.camera.wall - 0.4 - (index / auto.pieces.length) * (tune.camera.wall - 1.4),
      flex: t.flex ?? 0.02,
      flutter: t.flutter ?? 6,
      root,
      reach,
      appear: t.appear,
      stage: t.stage,
      name: t.name,
    };
  });
  // paint order: deepest first; pieces at one depth keep the artwork's layer order
  const order = pieces.map((p, i) => ({ p, i })).sort((a, b) => b.p.depth - a.p.depth || a.i - b.i);
  return {
    width: auto.width,
    height: auto.height,
    background: auto.background,
    camera: tune.camera,
    pieces: order.map((o) => o.p),
  };
}

/** Address of a file in public/, wherever the site is mounted. */
export function asset(path: string): string {
  return import.meta.env.BASE_URL + path;
}

export function pieceUrl(id: string, tier: 1 | 2): string {
  return asset(`scene/${tier}x/${id}.webp`);
}
