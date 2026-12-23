/**
 * Draws the scene with WebGL.
 *
 * Every piece is one image: its body in the top left corner and, around it, the
 * leaves and fruit that were cut loose from it (tools/parts.py). Each of those
 * is a small lattice of its own, and the vertex shader moves the lattice points
 * in two steps:
 *
 *   1. a part swings back and forth on its hinge, the place where it is attached
 *      (and is carried along by the branch it hangs on, if that swings too);
 *   2. the whole piece leans from its root, more the further from the root.
 *
 * With a 2 x 2 lattice only the corners move, which is a plain box deform; a
 * finer lattice lets the piece curve.
 */
import type { Piece, Scene } from '../scene/scene';
import { pieceUrl } from '../scene/scene';
import { place, type Placement, type View } from './view';
import { piecePhase } from './wind';

const VERT = `
attribute vec2 aPos;       // artwork px
attribute vec2 aUV;
attribute vec4 aHingeA;    // the carrier's hinge: x, y, length of the attachment, swing in radians
attribute vec2 aSwayA;     // its phase and speed
attribute vec4 aHingeB;    // the part's own hinge
attribute vec2 aSwayB;
uniform vec4 uRect;        // piece box in artwork px: x, y, w, h
uniform vec2 uRoot;        // where the piece is attached
uniform float uReach;      // distance from the root to the farthest corner
uniform vec3 uPlace;       // scale, tx, ty: artwork px -> CSS px
uniform vec2 uViewport;    // CSS px
uniform float uTime;
uniform vec4 uWind;        // lean (rad), leaf swing, kick (rad), rustle
uniform float uPhase;
varying vec2 vUV;
varying vec2 vScreen;
varying float vDown;

// how hard it blows, 0..1: slow swells travelling from left to right (twin: wind.ts)
float gust(vec2 p, float t) {
  return 0.5 + 0.5 * sin(0.55 * t - p.x * 0.0016 + 0.6 * sin(0.21 * t + p.y * 0.001));
}

vec2 swing(vec2 p, vec4 hinge, vec2 sway) {
  vec2 d = p - hinge.xy;
  // nothing moves where the part is attached; beyond that it turns as one
  float hold = smoothstep(0.4 * hinge.z, 1.6 * hinge.z + 24.0, length(d));
  float t = uTime * sway.y + sway.x;
  float back = 0.8 * sin(t) + 0.2 * sin(1.83 * t + 2.0 * sway.x);
  float angle = hinge.w * hold * (uWind.y * (0.3 + 0.7 * gust(hinge.xy, uTime)) * back + uWind.w * sin(9.0 * uTime + 5.0 * sway.x));
  float s = sin(angle), c = cos(angle);
  return hinge.xy + vec2(c * d.x - s * d.y, s * d.x + c * d.y);
}

void main() {
  vec2 p = swing(aPos, aHingeB, aSwayB);
  p = swing(p, aHingeA, aSwayA);
  vec2 d = p - uRoot;
  float len = length(d);
  float r = clamp(len / uReach, 0.0, 1.0);
  float lever = r * r * (1.6 - 0.6 * r);          // stiff at the root, loose at the tip
  float g = gust(uRoot, uTime);
  float lean = (0.3 + 0.7 * g) * (0.82 * sin(0.9 * uTime + uPhase) + 0.18 * sin(2.3 * uTime + 1.7 * uPhase)) + 0.22 * g;
  // what stands up leans with the wind, what hangs swings with it, what lies flat bobs a little
  float side = 0.3 + 0.7 * (len > 0.5 ? -d.y / len : 0.0);
  float angle = (uWind.x * lean * side + uWind.z) * lever;
  float s = sin(angle), c = cos(angle);
  d = vec2(c * d.x - s * d.y, s * d.x + c * d.y);
  vec2 screen = (uRoot + d) * uPlace.x + uPlace.yz;
  vScreen = screen;
  vUV = aUV;
  vDown = (aPos.y - uRect.y) / uRect.w;
  gl_Position = vec4(screen.x / uViewport.x * 2.0 - 1.0, 1.0 - screen.y / uViewport.y * 2.0, 0.0, 1.0);
}`;

const FRAME_SDF = `
uniform vec4 uFrame;     // the card's window: centre and half size, CSS px
uniform float uRadius;
uniform float uDpr;
float boxDistance(vec2 p, vec2 halfSize, float radius) {
  vec2 q = abs(p - uFrame.xy) - halfSize + radius;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - radius;
}
float frameDistance(vec2 p) {
  return boxDistance(p, uFrame.zw, uRadius);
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
uniform float uInner;    // shade along the inside of the window, where the picture sits under the paper
varying vec2 vUV;
varying vec2 vScreen;
varying float vDown;
${FRAME_SDF}
void main() {
  float sd = frameDistance(vScreen);
  float mask = clamp(0.5 - sd * uDpr, 0.0, 1.0);
  vec4 tex = texture2D(uTex, vUV);
  vec4 col = mix(tex, vec4(uSolid.rgb, 1.0) * max(tex.a, step(1.5, uSolid.a)), min(uSolid.a, 1.0));
  float top = uFadeTop > 0.0 ? smoothstep(0.0, uFadeTop, vDown) : 1.0;
  col.rgb *= 1.0 - uInner * 0.3 * smoothstep(-9.0, 0.0, sd);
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

/** The card itself: cream paper with the picture set into it, and the shadow it throws. */
const CARD_FRAG = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform vec3 uColour;
uniform float uShadow;
uniform float uMat;      // width of the paper around the picture, CSS px
uniform float uInner;
varying vec2 vScreen;
${FRAME_SDF}
void main() {
  float sd = frameDistance(vScreen);
  float inside = clamp(0.5 - sd * uDpr, 0.0, 1.0);
  float corner = min(uMat * 0.55, 12.0);
  float so = boxDistance(vScreen, uFrame.zw + uMat, corner);
  float card = clamp(0.5 - so * uDpr, 0.0, 1.0);
  // paper: warm cream, a little darker towards its edge, with a fine shade where the picture is set in
  vec3 paper = vec3(0.965, 0.949, 0.898) * (1.0 - 0.07 * smoothstep(-uMat * 0.8, 0.0, so));
  paper *= 1.0 - 0.22 * (1.0 - smoothstep(0.0, 1.6, sd));
  vec3 art = uColour * (1.0 - uInner * 0.3 * smoothstep(-9.0, 0.0, sd));
  vec3 col = mix(paper, art, inside);
  float blur = 16.0 + uFrame.w * 0.22;
  float lift = uFrame.w * 0.05;
  vec2 below = vScreen - vec2(0.0, lift);
  float shade = 1.0 - smoothstep(-blur * 0.3, blur, boxDistance(below, uFrame.zw + uMat, corner));
  float tight = 1.0 - smoothstep(0.0, 5.0, boxDistance(vScreen - vec2(0.0, 1.5), uFrame.zw + uMat, corner));
  float a = uShadow * min(0.62 * shade * shade + 0.3 * tight, 0.85) * (1.0 - card);
  gl_FragColor = vec4(col * card, card + a);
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
  /** 'box' moves only the four corners of each part, 'fine' lets it curve */
  lattice?: 'fine' | 'box';
  showLattice?: boolean;
  selected?: string | null;
  snow?: boolean;
  /** 0 hides the card's shadow (while it sits in its envelope) */
  shadow?: number;
}

type Program = { program: WebGLProgram; u: Record<string, WebGLUniformLocation | null>; a: Record<string, number> };

const STRIDE = 16; // floats a vertex: position, uv, carrier hinge + sway, own hinge + sway
const ATTRIBS: [string, number][] = [['aPos', 2], ['aUV', 2], ['aHingeA', 4], ['aSwayA', 2], ['aHingeB', 4], ['aSwayB', 2]];

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** How a part swings: [hinge x, hinge y, attachment length, radians, phase, speed]. */
function swayOf(piece: Piece, index: number): number[] {
  const part = piece.parts[index];
  const size = Math.sqrt(part.area);
  const a = piecePhase(`${piece.id}:${index}`);
  const b = piecePhase(`${index}/${piece.id}`) / 6.283;
  const carries = piece.parts.some((q) => q.carrier === index);
  // small leaves swing further and quicker than big ones; a branch with leaves on it is stiffer,
  // and what hangs on a leaf or branch mostly goes along with it
  const angle = 0.085 * Math.min(1, Math.max(0.3, 220 / (size + 80))) * (carries ? 0.6 : 1) * (part.carrier >= 0 ? 0.5 : 1);
  const period = 2.4 + 2.2 * Math.min(1, size / 500) + 0.8 * b;
  return [part.hinge[0], part.hinge[1], part.length, angle, a, 6.283 / period];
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
    // see-through around the card, so the page behind it shows
    const attrs: WebGLContextAttributes = { alpha: true, antialias: false, premultipliedAlpha: true, powerPreference: 'high-performance' };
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
    // full size images take about 230 MB on the graphics card: only for computers with a large window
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
    this.piecesProgram = this.compile(
      VERT,
      FRAG,
      ['uRect', 'uRoot', 'uReach', 'uPlace', 'uViewport', 'uTime', 'uWind', 'uPhase', 'uTex', 'uAlpha', 'uSolid', 'uFadeTop', 'uInner', ...frame],
      ATTRIBS.map(([name]) => name),
    );
    this.cardProgram = this.compile(CARD_VERT, CARD_FRAG, ['uViewport', 'uColour', 'uShadow', 'uMat', 'uInner', ...frame], ['aGrid']);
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

  /** The body's lattice, then one small lattice for every part, in the order they are painted. */
  private buildMesh(piece: Piece, mode: 'fine' | 'box'): Mesh {
    const gl = this.gl;
    const verts: number[] = [];
    const tris: number[] = [];
    const lines: number[] = [];
    const none = [0, 0, 1, 0, 0, 0];
    const [aw, ah] = piece.atlas;
    const grid = (x: number, y: number, w: number, h: number, u: number, v: number, cell: number, carrier: number[], own: number[]) => {
      const nx = mode === 'box' ? 1 : Math.min(36, Math.max(1, Math.ceil(w / cell)));
      const ny = mode === 'box' ? 1 : Math.min(36, Math.max(1, Math.ceil(h / cell)));
      const base = verts.length / STRIDE;
      for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
        const dx = (i / nx) * w;
        const dy = (j / ny) * h;
        verts.push(x + dx, y + dy, (u + dx) / aw, (v + dy) / ah, ...carrier, ...own);
      }
      const at = (i: number, j: number) => base + j * (nx + 1) + i;
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        tris.push(at(i, j), at(i + 1, j), at(i, j + 1), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1));
      }
      for (let j = 0; j <= ny; j++) for (let i = 0; i < nx; i++) lines.push(at(i, j), at(i + 1, j));
      for (let i = 0; i <= nx; i++) for (let j = 0; j < ny; j++) lines.push(at(i, j), at(i, j + 1));
    };
    grid(piece.x, piece.y, piece.w, piece.h, 0, 0, 100, none, none);
    const sways = piece.parts.map((_, i) => swayOf(piece, i));
    piece.parts.forEach((part, i) => {
      grid(part.x, part.y, part.w, part.h, part.u, part.v, 90, part.carrier >= 0 ? sways[part.carrier] : none, sways[i]);
    });
    const buffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);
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
        if (!st.mask) st.mask = this.makeMask(img, piece, tier);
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

  /** The piece put back together at an eighth of its size, to tell what a tap lands on. */
  private makeMask(img: HTMLImageElement, piece: Piece, tier: number) {
    const k = tier / 2; // image pixels per artwork pixel
    const w = Math.max(1, Math.round(piece.w / 8));
    const h = Math.max(1, Math.round(piece.h / 8));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0, piece.w * k, piece.h * k, 0, 0, w, h);
    for (const part of piece.parts) {
      ctx.drawImage(img, part.u * k, part.v * k, part.w * k, part.h * k, (part.x - piece.x) / 8, (part.y - piece.y) / 8, part.w / 8, part.h / 8);
    }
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
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const f = view.frame;
    const inner = 1 - view.opened;

    // the card: paper, the picture's background and the shadow
    const card = this.cardProgram;
    gl.useProgram(card.program);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quad);
    gl.enableVertexAttribArray(card.a.aGrid);
    gl.vertexAttribPointer(card.a.aGrid, 2, gl.FLOAT, false, 0, 0);
    gl.uniform2f(card.u.uViewport, view.vw, view.vh);
    gl.uniform4f(card.u.uFrame, f.x, f.y, f.hw, f.hh);
    gl.uniform1f(card.u.uRadius, f.r);
    gl.uniform1f(card.u.uDpr, this.dpr);
    gl.uniform1f(card.u.uMat, f.mat);
    gl.uniform1f(card.u.uInner, inner);
    gl.uniform3fv(card.u.uColour, hexToRgb(scene.background));
    gl.uniform1f(card.u.uShadow, inner * (opts.shadow ?? 1));
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.disableVertexAttribArray(card.a.aGrid);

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
      gl.uniform1f(prog.u.uInner, inner);
      gl.uniform1i(prog.u.uTex, 0);
      gl.activeTexture(gl.TEXTURE0);
      for (const [name] of ATTRIBS) gl.enableVertexAttribArray(prog.a[name]);
    };
    const leavePieces = () => {
      for (const [name] of ATTRIBS) gl.disableVertexAttribArray(prog.a[name]);
    };
    usePieces();

    // snow falls in three sheets between the layers
    const snowDepths = opts.snow ? [7.4, 3.4, 1.42] : [];
    let nextSnow = 0;
    const drawSnowUntil = (depth: number) => {
      while (nextSnow < snowDepths.length && snowDepths[nextSnow] >= depth) {
        leavePieces();
        this.drawSnow(view, opts.time, snowDepths[nextSnow], nextSnow);
        nextSnow++;
        usePieces();
      }
    };

    for (const piece of scene.pieces) {
      if (!piece.show) continue;
      drawSnowUntil(piece.paint);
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

      // a tap: the piece nods and its leaves shake, both dying away
      const since = opts.time - st.kickAt;
      const kick = since < 6 ? st.kickPower * 0.05 * Math.exp(-1.5 * since) * Math.sin(7.5 * since) : 0;
      const rustle = since < 6 ? st.kickPower * 1.1 * Math.exp(-1.3 * since) : 0;

      gl.bindBuffer(gl.ARRAY_BUFFER, st.mesh.buffer);
      let offset = 0;
      for (const [name, size] of ATTRIBS) {
        gl.vertexAttribPointer(prog.a[name], size, gl.FLOAT, false, STRIDE * 4, offset * 4);
        offset += size;
      }
      gl.bindTexture(gl.TEXTURE_2D, st.texture);
      gl.uniform4f(prog.u.uRect, piece.x, piece.y, piece.w, piece.h);
      gl.uniform2f(prog.u.uRoot, piece.root[0], piece.root[1]);
      gl.uniform1f(prog.u.uReach, piece.reach);
      gl.uniform3f(prog.u.uPlace, pl.scale, pl.tx, pl.ty);
      gl.uniform4f(prog.u.uWind, piece.flex * opts.wind, piece.swing * opts.wind, kick, rustle);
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
    leavePieces();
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
    gl.disableVertexAttribArray(sp.a.aSeed);
  }

  /** Where each piece currently is on screen (after the last draw). */
  placementOf(id: string): Placement | undefined {
    return this.states.get(id)?.placement;
  }
}
