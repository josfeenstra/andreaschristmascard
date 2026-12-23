/** Sets other words in the place of the painted lettering, in the same face and colour. */
import type { Piece } from '../scene/scene';

export async function renderTitle(text: string, piece: Piece, tier: 1 | 2): Promise<HTMLCanvasElement> {
  const k = tier / 2;
  const canvas = document.createElement('canvas');
  // the size of the lettering's own image, so the new words land in the same place
  canvas.width = Math.round(piece.atlas[0] * k);
  canvas.height = Math.round(piece.atlas[1] * k);
  const ctx = canvas.getContext('2d')!;
  const family = '"Archivo Black", "Arial Black", Impact, sans-serif';
  try {
    await document.fonts.load(`400 100px ${family}`, text);
  } catch {
    /* falls back to the next face in the stack */
  }

  let lines = text.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 2);
  if (lines.length === 1 && lines[0].length > 9 && lines[0].includes(' ')) {
    // break one long line at the space nearest its middle, as the painted lettering does
    const s = lines[0];
    let best = -1;
    for (let i = 0; i < s.length; i++) {
      if (s[i] === ' ' && (best < 0 || Math.abs(i - s.length / 2) < Math.abs(best - s.length / 2))) best = i;
    }
    lines = [s.slice(0, best), s.slice(best + 1)];
  }
  if (!lines.length) return canvas;

  const probe = 200;
  ctx.font = `400 ${probe}px ${family}`;
  const cap = ctx.measureText('H').actualBoundingBoxAscent / probe;
  const descent = Math.max(...lines.map((l) => ctx.measureText(l).actualBoundingBoxDescent)) / probe;
  const widest = Math.max(...lines.map((l) => ctx.measureText(l).width)) / probe;
  const gap = 0.36; // between a baseline and the next line's cap top, in em
  const blockEm = lines.length * cap + (lines.length - 1) * gap + descent * 0.6;
  const size = Math.min((canvas.width * 0.985) / widest, canvas.height / blockEm);

  ctx.font = `400 ${size}px ${family}`;
  ctx.fillStyle = piece.colour;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  let y = (canvas.height - blockEm * size) / 2 + cap * size;
  for (const line of lines) {
    ctx.fillText(line, canvas.width / 2, y);
    y += (cap + gap) * size;
  }
  return canvas;
}
