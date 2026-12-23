/**
 * Draws the scene with WebGL.
 *
 * Every piece is a textured rectangle laid over its bounding box and divided
 * into a lattice. The vertex shader moves the lattice points: a bend that grows
 * with the distance from the piece's root (the sway), plus small travelling
 * ripples (the flutter). With a 2 x 2 lattice only the four corners move, which
 * is a plain box deform; a finer lattice lets the piece curve.
 */
import type { Piece, Scene } from '../scene/scene';
import { pieceUrl } from '../scene/scene';
import { place, type Placement, type View } from './view';
import { piecePhase } from './wind';

const VERT = `
attribute vec2 aGrid;
uniform vec4 uRect;      // piece box in artwork px: x, y, w, h
uniform vec2 uRoot;      // where the piece is attached
uniform float uReach;    // distance from the root to the farthest corner
uniform vec3 uPlace;     // scale, tx, ty: artwork px -> CSS px
uniform vec2 uViewport;  // CSS px
uniform float uTime;
uniform vec4 uWind;      // bend (rad), flutter (px), kick (rad), flutter boost
uniform float uPhase;
varying vec2 vUV;
varying vec2 vScreen;

float gust(vec2 p, float t) {
  return 0.32
    + 0.46 * sin(0.37 * t - p.x * 0.0009 + p.y * 0.0004)
    + 0.30 * sin(0.83 * t - p.x * 0.0021 + 1.3)
    + 0.16 * sin(1.90 * t - p.x * 0.0040 + p.y * 0.0015 + 0.6);
}

void main() {
  vec2 p = uRect.xy + aGrid * uRect.zw;
  vec2 d = p - uRoot;
  float len = length(d);
  float r = clamp(len / uReach, 0.0, 1.0);
  float lever = r * r * (1.6 - 0.6 * r);          // stiff at the root, loose at the tip
  float g = gust(mix(uRoot, p, 0.4), uTime + uPhase);
  // wind blows to the right: whatever points up leans right, whatever hangs swings right
  float side = len > 0.5 ? -d.y / len : 0.0;
  float angle = (uWind.x * g * side + uWind.z) * lever;
  float s = sin(angle), c = cos(angle);
  d = vec2(c * d.x - s * d.y, s * d.x + c * d.y);
  float ph = p.x * 0.011 + p.y * 0.0063 - uTime * 3.1 + uPhase;
  float loose = smoothstep(0.04, 0.4, r);
  float amp = uWind.y * loose * (0.35 + 0.65 * clamp(g, 0.0, 1.3)) * (1.0 + uWind.w);
  d += amp * vec2(sin(ph), 0.7 * sin(ph * 1.37 + 2.1));
  vec2 screen = (uRoot + d) * uPlace.x + uPlace.yz;
  vScreen = screen;
  vUV = aGrid;
  gl_Position = vec4(screen.x / uViewport.x * 2.0 - 1.0, 1.0 - screen.y / uViewport.y * 2.0, 0.0, 1.0);
}`;

const FRAME_SDF = `
uniform vec4 uFrame;     // centre and half size, CSS px
uniform float uRadius;
uniform float uDpr;
float frameDistance(vec2 p) {
  vec2 q = abs(p - uFrame.xy) - uFrame.zw + uRadius;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - uRadius;
}`;

const FRAG = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform sampler2D uTex;
uniform float uAlpha;
uniform vec4 uSolid;     // rgb + strength: lattice lines and selection tint
uniform float uFadeTop;  // share of the height over which the top edge fades out
varying vec2 vUV;
varying vec2 vScreen;
${FRAME_SDF}
void main() {
  float mask = clamp(0.5 - frameDistance(vScreen) * uDpr, 0.0, 1.0);
  vec4 tex = texture2D(uTex, vUV);
  vec4 col = mix(tex, vec4(uSolid.rgb, 1.0) * max(tex.a, step(1.5, uSolid.a)), min(uSolid.a, 1.0));
  float top = uFadeTop > 0.0 ? smoothstep(0.0, uFadeTop, vUV.y) : 1.0;
  gl_FragColor = col * (uAlpha * mask * top);
}`;

const CARD_VERT = `
attribute vec2 aGrid;
uniform vec2 uViewport;
varying vec2 vScreen;
void main() {
  vScreen = aGrid * uViewport;
  gl_Position = vec4(aGrid.x * 2.0 - 1.0, 1.0 - aGrid.y * 2.0, 0.0, 1.0);
}`;

/** The card itself: its background colour inside the window and a soft shadow around it. */
const CARD_FRAG = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform vec3 uColour;
uniform float uShadow;
varying vec2 vScreen;
${FRAME_SDF}
void main() {
  float sd = frameDistance(vScreen);
  float inside = clamp(0.5 - sd * uDpr, 0.0, 1.0);
  float blur = 10.0 + uFrame.w * 0.16;
  float lift = uFrame.w * 0.035;
  float shade = 1.0 - smoothstep(-blur * 0.35, blur, frameDistance(vScreen - vec2(0.0, lift)));
  float a = uShadow * 0.42 * shade * shade * (1.0 - inside);
  gl_FragColor = vec4(uColour * inside + vec3(0.05, 0.09, 0.06) * a, inside + a);
}`;

const SNOW_VERT = `
attribute vec4 aSeed;    // x, y in 0..1, size, phase
uniform vec4 uField;     // artwork px: x, y, w, h of the area the flakes wrap in
uniform vec3 uPlace;
uniform vec2 uViewport;
uniform float uTime;
uniform float uPointScale;
varying float vSoft;
void main() {
  float fall = uTime * (0.016 + 0.02 * aSeed.z) + aSeed.y;
  float drift = uTime * 0.012 + 0.02 * sin(uTime * 0.6 + aSeed.w * 6.283);
  vec2 q = fract(vec2(aSeed.x + drift, fall));
  vec2 p = uField.xy + q * uField.zw;
  vec2 screen = p * uPlace.x + uPlace.yz;
  float size = (5.0 + 13.0 * aSeed.z) * uPlace.x * uPointScale;
  gl_PointSize = clamp(size, 1.5, 64.0);
  vSoft = 0.55 + 0.45 * aSeed.z;
  gl_Position = vec4(screen.x / uViewport.x * 2.0 - 1.0, 1.0 - screen.y / uViewport.y * 2.0, 0.0, 1.0);
}`;

const SNOW_FRAG = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform float uAlpha;
uniform vec2 uViewport;
varying float vSoft;
${FRAME_SDF}
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  vec2 screen = vec2(gl_FragCoord.x / uDpr, uViewport.y - gl_FragCoord.y / uDpr);
  float mask = clamp(0.5 - frameDistance(screen) * uDpr, 0.0, 1.0);
  float a = (1.0 - smoothstep(0.55, 1.0, d)) * uAlpha * vSoft * mask;
  gl_FragColor = vec4(vec3(0.96, 0.97, 0.9) * a, a);
}`;

interface Mesh {
  buffer: WebGLBuffer;
  tris: WebGLBuffer;
  lines: WebGLBuffer;
  triCount: number;
  lineCount: number;
}

interface PieceState {
  piece: Piece;
  texture: WebGLTexture | null;
  tier: number;
  mesh: Mesh | null;
  phase: number;
  /** tap rustle: when it started (seconds), how hard */
  kickAt: number;
  kickPower: number;
  /** low resolution alpha for hit testing */
  mask: { data: Uint8ClampedArray; w: number; h: number } | null;
  placement: Placement;
}

export interface DrawOptions {
  time: number;
  /** overall wind strength, 1 = as tuned */
  wind: number;
  backdrop: [number, number, number];
  /** 'box' moves only the four corners of each piece, 'fine' lets it curve */
  lattice?: 'fine' | 'box';
  showLattice?: boolean;
  selected?: string | null;
  snow?: boolean;
}

type Program = { program: WebGLProgram; u: Record<string, WebGLUniformLocation | null>; a: Record<string, number> };

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export class Renderer {
  readonly canvas: HTMLCanvasElement;
  scene: Scene;
  private gl: WebGLRenderingContext;
  private webgl2: boolean;
  private piecesProgram!: Program;
  private cardProgram!: Program;
  private snowProgram!: Program;
  private quad!: WebGLBuffer;
  private snowBuffer!: WebGLBuffer;
  private snowCount = 420;
  private states = new Map<string, PieceState>();
  private images = new Map<string, HTMLImageElement>();
  private meshMode: 'fine' | 'box' = 'fine';
  private dpr = 1;
  private titleSource: HTMLCanvasElement | null = null;
  onContextRestored: (() => void) | null = null;

  constructor(canvas: HTMLCanvasElement, scene: Scene) {
    this.canvas = canvas;
    this.scene = scene;
    const attrs: WebGLContextAttributes = { alpha: false, antialias: false, premultipliedAlpha: true, powerPreference: 'high-performance' };
    const gl2 = canvas.getContext('webgl2', attrs) as WebGLRenderingContext | null;
    const gl = gl2 ?? (canvas.getContext('webgl', attrs) as WebGLRenderingContext | null);
    if (!gl) throw new Error('WebGL is not available');
    this.gl = gl;
    this.webgl2 = !!gl2;
    this.setup();
    canvas.addEventListener('webglcontextlost', (e) => e.preventDefault());
    canvas.addEventListener('webglcontextrestored', () => {
      this.setup();
      for (const [key, img] of this.images) {
        const [id, tier] = key.split('@');
        const st = this.states.get(id);
        if (st && st.tier === Number(tier)) st.texture = this.upload(img);
      }
      if (this.titleSource) this.setTitleImage(this.titleSource);
      this.onContextRestored?.();
    });
  }

  /** Largest texture tier worth loading for this screen. */
  static pickTier(): 1 | 2 {
    const forced = new URLSearchParams(location.search).get('q');
    if (forced === '1' || forced === '2') return Number(forced) as 1 | 2;
    // full size images take about 180 MB on the graphics card: only for computers with a large window
    const computer = matchMedia('(hover: hover) and (pointer: fine)').matches;
    const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8;
    const devicePixels = Math.max(innerWidth, innerHeight) * Math.min(devicePixelRatio, 2);
    return computer && memory >= 8 && devicePixels > 1500 ? 2 : 1;
  }

  private compile(vert: string, frag: string, uniforms: string[], attribs: string[]): Program {
    const gl = this.gl;
    const make = (type: number, src: string) => {
      const sh = gl.createShader(type)!;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) ?? 'shader error');
      return sh;
    };
    const program = gl.createProgram()!;
    gl.attachShader(program, make(gl.VERTEX_SHADER, vert));
    gl.attachShader(program, make(gl.FRAGMENT_SHADER, frag));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? 'link error');
    const u: Program['u'] = {};
    for (const name of uniforms) u[name] = gl.getUniformLocation(program, name);
    const a: Program['a'] = {};
    for (const name of attribs) a[name] = gl.getAttribLocation(program, name);
    return { program, u, a };
  }

  private setup() {
    const gl = this.gl;
    const frame = ['uFrame', 'uRadius', 'uDpr'];
    this.piecesProgram = this.compile(VERT, FRAG, ['uRect', 'uRoot', 'uReach', 'uPlace', 'uViewport', 'uTime', 'uWind', 'uPhase', 'uTex', 'uAlpha', 'uSolid', 'uFadeTop', ...frame], ['aGrid']);
    this.cardProgram = this.compile(CARD_VERT, CARD_FRAG, ['uViewport', 'uColour', 'uShadow', ...frame], ['aGrid']);
    this.snowProgram = this.compile(SNOW_VERT, SNOW_FRAG, ['uField', 'uPlace', 'uViewport', 'uTime', 'uAlpha', 'uPointScale', ...frame], ['aSeed']);
    this.quad = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    // flakes: a fixed pseudo-random set, so the snow looks the same for everyone
    const seeds = new Float32Array(this.snowCount * 4);
    let s = 20261225;
    const rand = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    for (let i = 0; i < seeds.length; i++) seeds[i] = rand();
    this.snowBuffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.snowBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, seeds, gl.STATIC_DRAW);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    for (const st of this.states.values()) {
      st.mesh = null;
      st.texture = null;
    }
  }

  setScene(scene: Scene) {
    this.scene = scene;
    for (const piece of scene.pieces) {
      const st = this.states.get(piece.id);
      if (st) st.piece = piece;
    }
  }

  private state(piece: Piece): PieceState {
    let st = this.states.get(piece.id);
    if (!st) {
      st = {
        piece,
        texture: null,
        tier: 0,
        mesh: null,
        phase: piecePhase(piece.id),
        kickAt: -100,
        kickPower: 0,
        mask: null,
        placement: { visible: false, scale: 0, tx: 0, ty: 0, alpha: 0, m: 1, fadeTop: 0 },
      };
      this.states.set(piece.id, st);
    }
    return st;
  }

  private buildMesh(piece: Piece, mode: 'fine' | 'box'): Mesh {
    const gl = this.gl;
    const nx = mode === 'box' ? 1 : Math.min(36, Math.max(2, Math.ceil(piece.w / 100)));
    const ny = mode === 'box' ? 1 : Math.min(36, Math.max(2, Math.ceil(piece.h / 100)));
    const verts = new Float32Array((nx + 1) * (ny + 1) * 2);
    let k = 0;
    for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
      verts[k++] = i / nx;
      verts[k++] = j / ny;
    }
    const tris: number[] = [];
    const lines: number[] = [];
    const at = (i: number, j: number) => j * (nx + 1) + i;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      tris.push(at(i, j), at(i + 1, j), at(i, j + 1), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1));
    }
    for (let j = 0; j <= ny; j++) for (let i = 0; i < nx; i++) lines.push(at(i, j), at(i + 1, j));
    for (let i = 0; i <= nx; i++) for (let j = 0; j < ny; j++) lines.push(at(i, j), at(i, j + 1));
    const buffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
    const triBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, triBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(tris), gl.STATIC_DRAW);
    const lineBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, lineBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(lines), gl.STATIC_DRAW);
    return { buffer, tris: triBuf, lines: lineBuf, triCount: tris.length, lineCount: lines.length };
  }

  private upload(source: TexImageSource): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    if (this.webgl2) {
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    } else {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    }
    return tex;
  }

  /** Load one tier of piece images. Resolves when all shown pieces are on the GPU. */
  async load(tier: 1 | 2, onProgress?: (done: number, total: number) => void): Promise<void> {
    const wanted = this.scene.pieces.filter((p) => p.show);
    let done = 0;
    await Promise.all(
      wanted.map(async (piece) => {
        const st = this.state(piece);
        if (st.tier >= tier) return;
        const img = new Image();
        img.decoding = 'async';
        img.src = pieceUrl(piece.id, tier);
        await img.decode();
        this.images.set(`${piece.id}@${tier}`, img);
        if (!st.mask) st.mask = this.makeMask(img);
        const isCustomTitle = piece.kind === 'title' && this.titleSource;
        if (!isCustomTitle) {
          const old = st.texture;
          st.texture = this.upload(img);
          if (old) this.gl.deleteTexture(old);
        }
        st.tier = tier;
        onProgress?.(++done, wanted.length);
      }),
    );
  }

  private makeMask(img: HTMLImageElement) {
    const w = Math.max(1, Math.round(img.naturalWidth / 4));
    const h = Math.max(1, Math.round(img.naturalHeight / 4));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0, w, h);
    const rgba = ctx.getImageData(0, 0, w, h).data;
    const data = new Uint8ClampedArray(w * h);
    for (let i = 0; i < data.length; i++) data[i] = rgba[i * 4 + 3];
    return { data, w, h };
  }

  /** Replace the painted lettering with other words (or pass null to restore it). */
  setTitleImage(source: HTMLCanvasElement | null) {
    this.titleSource = source;
    const title = this.scene.pieces.find((p) => p.kind === 'title');
    if (!title) return;
    const st = this.state(title);
    const old = st.texture;
    if (source) st.texture = this.upload(source);
    else {
      const img = this.images.get(`${title.id}@${st.tier}`);
      st.texture = img ? this.upload(img) : null;
    }
    if (old) this.gl.deleteTexture(old);
  }

  resize(vw: number, vh: number) {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(vw * this.dpr));
    const h = Math.max(1, Math.round(vh * this.dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  /** Give a piece a push, as if something brushed past it. */
  kick(id: string, time: number, power = 1) {
    const st = this.states.get(id);
    if (!st) return;
    st.kickAt = time;
    st.kickPower = power;
  }

  /** Topmost piece under a point on screen (CSS px), ignoring the wind. */
  pick(x: number, y: number, view: View): Piece | null {
    for (let i = this.scene.pieces.length - 1; i >= 0; i--) {
      const piece = this.scene.pieces[i];
      if (!piece.show) continue;
      const st = this.states.get(piece.id);
      if (!st?.mask) continue;
      const pl = place(this.scene, piece, view);
      if (!pl.visible || pl.alpha < 0.4) continue;
      const ax = (x - pl.tx) / pl.scale - piece.x;
      const ay = (y - pl.ty) / pl.scale - piece.y;
      if (ax < 0 || ay < 0 || ax >= piece.w || ay >= piece.h) continue;
      const mx = Math.min(st.mask.w - 1, Math.floor((ax / piece.w) * st.mask.w));
      const my = Math.min(st.mask.h - 1, Math.floor((ay / piece.h) * st.mask.h));
      if (st.mask.data[my * st.mask.w + mx] > 40) return piece;
    }
    return null;
  }

  draw(view: View, opts: DrawOptions) {
    const gl = this.gl;
    if (gl.isContextLost()) return;
    const scene = this.scene;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(opts.backdrop[0], opts.backdrop[1], opts.backdrop[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const f = view.frame;

    // the card: background and shadow
    const card = this.cardProgram;
    gl.useProgram(card.program);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.enableVertexAttribArray(card.a.aGrid);
    gl.vertexAttribPointer(card.a.aGrid, 2, gl.FLOAT, false, 0, 0);
    gl.uniform2f(card.u.uViewport, view.vw, view.vh);
    gl.uniform4f(card.u.uFrame, f.x, f.y, f.hw, f.hh);
    gl.uniform1f(card.u.uRadius, f.r);
    gl.uniform1f(card.u.uDpr, this.dpr);
    gl.uniform3fv(card.u.uColour, hexToRgb(scene.background));
    gl.uniform1f(card.u.uShadow, 1 - view.opened);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    const mode = opts.lattice ?? 'fine';
    if (mode !== this.meshMode) {
      this.meshMode = mode;
      for (const st of this.states.values()) st.mesh = null;
    }

    const prog = this.piecesProgram;
    const usePieces = () => {
      gl.useProgram(prog.program);
      gl.uniform2f(prog.u.uViewport, view.vw, view.vh);
      gl.uniform4f(prog.u.uFrame, f.x, f.y, f.hw, f.hh);
      gl.uniform1f(prog.u.uRadius, f.r);
      gl.uniform1f(prog.u.uDpr, this.dpr);
      gl.uniform1f(prog.u.uTime, opts.time);
      gl.uniform1i(prog.u.uTex, 0);
      gl.activeTexture(gl.TEXTURE0);
    };
    usePieces();

    // snow falls in three sheets between the layers
    const snowDepths = opts.snow ? [7.4, 3.4, 1.42] : [];
    let nextSnow = 0;
    const drawSnowUntil = (depth: number) => {
      while (nextSnow < snowDepths.length && snowDepths[nextSnow] >= depth) {
        this.drawSnow(view, opts.time, snowDepths[nextSnow], nextSnow);
        nextSnow++;
        usePieces();
      }
    };

    for (const piece of scene.pieces) {
      if (!piece.show) continue;
      drawSnowUntil(piece.depth);
      const st = this.state(piece);
      const pl = place(scene, piece, view);
      st.placement = pl;
      if (!pl.visible || !st.texture) continue;
      // skip pieces that are entirely off screen
      const pad = 80 * pl.scale;
      const x0 = piece.x * pl.scale + pl.tx - pad;
      const y0 = piece.y * pl.scale + pl.ty - pad;
      const x1 = (piece.x + piece.w) * pl.scale + pl.tx + pad;
      const y1 = (piece.y + piece.h) * pl.scale + pl.ty + pad;
      if (x1 < 0 || y1 < 0 || x0 > view.vw || y0 > view.vh) continue;
      if (!st.mesh) st.mesh = this.buildMesh(piece, mode);

      const since = opts.time - st.kickAt;
      const kick = since < 6 ? st.kickPower * 0.07 * Math.exp(-1.5 * since) * Math.sin(7.5 * since) : 0;
      const boost = since < 6 ? st.kickPower * 2.2 * Math.exp(-1.1 * since) : 0;

      gl.bindBuffer(gl.ARRAY_BUFFER, st.mesh.buffer);
      gl.enableVertexAttribArray(prog.a.aGrid);
      gl.vertexAttribPointer(prog.a.aGrid, 2, gl.FLOAT, false, 0, 0);
      gl.bindTexture(gl.TEXTURE_2D, st.texture);
      gl.uniform4f(prog.u.uRect, piece.x, piece.y, piece.w, piece.h);
      gl.uniform2f(prog.u.uRoot, piece.root[0], piece.root[1]);
      gl.uniform1f(prog.u.uReach, piece.reach);
      gl.uniform3f(prog.u.uPlace, pl.scale, pl.tx, pl.ty);
      gl.uniform4f(prog.u.uWind, piece.flex * opts.wind, piece.flutter * opts.wind, kick, boost);
      gl.uniform1f(prog.u.uPhase, st.phase);
      gl.uniform1f(prog.u.uAlpha, pl.alpha);
      gl.uniform1f(prog.u.uFadeTop, pl.fadeTop);
      const selected = opts.selected === piece.id;
      gl.uniform4f(prog.u.uSolid, 1, 0.82, 0.25, selected ? 0.38 : 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, st.mesh.tris);
      gl.drawElements(gl.TRIANGLES, st.mesh.triCount, gl.UNSIGNED_SHORT, 0);
      if (opts.showLattice) {
        gl.uniform4f(prog.u.uSolid, 1, 1, 1, 2);
        gl.uniform1f(prog.u.uAlpha, pl.alpha * (selected ? 0.75 : 0.28));
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, st.mesh.lines);
        gl.drawElements(gl.LINES, st.mesh.lineCount, gl.UNSIGNED_SHORT, 0);
      }
    }
    drawSnowUntil(-Infinity);
  }

  private drawSnow(view: View, time: number, depth: number, sheet: number) {
    const rel = depth - view.c;
    if (rel <= 0.08) return;
    const m = depth / rel;
    const alpha = Math.min(1, Math.max(0, (3.6 - m) / 1.4)) * Math.min(1, view.t * 6 + 0.75);
    if (alpha <= 0) return;
    const gl = this.gl;
    const sp = this.snowProgram;
    const scene = this.scene;
    const scale = m * view.S;
    gl.useProgram(sp.program);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.snowBuffer);
    gl.enableVertexAttribArray(sp.a.aSeed);
    const per = Math.floor(this.snowCount / 3);
    gl.vertexAttribPointer(sp.a.aSeed, 4, gl.FLOAT, false, 16, sheet * per * 16);
    gl.uniform4f(sp.u.uField, scene.camera.inset, scene.camera.inset, scene.width - 2 * scene.camera.inset, scene.height - 2 * scene.camera.inset);
    gl.uniform3f(sp.u.uPlace, scale, view.cx - scene.camera.focus[0] * scale, view.cy - scene.camera.focus[1] * scale);
    gl.uniform2f(sp.u.uViewport, view.vw, view.vh);
    gl.uniform1f(sp.u.uTime, time + sheet * 40);
    gl.uniform1f(sp.u.uDpr, this.dpr);
    gl.uniform1f(sp.u.uPointScale, this.dpr);
    gl.uniform4f(sp.u.uFrame, view.frame.x, view.frame.y, view.frame.hw, view.frame.hh);
    gl.uniform1f(sp.u.uRadius, view.frame.r);
    gl.uniform1f(sp.u.uAlpha, alpha * 0.9);
    gl.drawArrays(gl.POINTS, 0, per);
  }

  /** Where each piece currently is on screen (after the last draw). */
  placementOf(id: string): Placement | undefined {
    return this.states.get(id)?.placement;
  }
}
