/**
 * The night behind the card: snow falling slowly. Small dots only, drawn on a
 * plain canvas; nothing here is artwork.
 */
interface Flake {
  x: number;
  y: number;
  r: number;
  fall: number;
  sway: number;
  phase: number;
  alpha: number;
}

export class Sky {
  private ctx: CanvasRenderingContext2D | null;
  private flakes: Flake[] = [];
  private w = 0;
  private h = 0;
  private time = 0;
  private drawn = false;

  constructor(
    private canvas: HTMLCanvasElement,
    private still: boolean,
  ) {
    this.ctx = canvas.getContext('2d');
  }

  resize(w: number, h: number) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = w;
    this.h = h;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
    // the same flakes for everyone
    let s = 20261224;
    const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    const count = Math.round(Math.min(170, Math.max(45, (w * h) / 8500)));
    this.flakes = Array.from({ length: count }, () => {
      const near = rand(); // near flakes are larger, quicker and softer
      return {
        x: rand() * w,
        y: rand() * h,
        r: 0.7 + 2.6 * near * near,
        fall: 10 + 26 * near,
        sway: 0.4 + rand() * 0.8,
        phase: rand() * 6.283,
        alpha: 0.28 + 0.55 * (1 - near * 0.6) * rand(),
      };
    });
    this.drawn = false;
  }

  draw(dt: number) {
    const ctx = this.ctx;
    if (!ctx || (this.still && this.drawn)) return;
    this.drawn = true;
    if (!this.still) this.time += dt;
    const { w, h, time } = this;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#eef4f1';
    for (const f of this.flakes) {
      const y = ((f.y + f.fall * time) % (h + 12)) - 6;
      const x = (((f.x + 9 * Math.sin(time * f.sway + f.phase) + 4 * time) % (w + 12)) + w + 12) % (w + 12) - 6;
      ctx.globalAlpha = f.alpha;
      ctx.beginPath();
      ctx.arc(x, y, f.r, 0, 6.283);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
}
