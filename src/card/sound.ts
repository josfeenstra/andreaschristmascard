/**
 * The card's sounds: three short effects and the theme that loops while the
 * camera walks through the garden. The files in public/audio/ are rendered by
 * tools/sounds.ts.
 *
 * Browsers only let a page make sound after the visitor has tapped or pressed
 * something, so everything here is allowed to do nothing: a sound asked for too
 * early, a missing file or a browser without Web Audio is silence, never an error.
 */
import { asset } from '../scene/scene';

export type Effect = 'whoosh' | 'paper' | 'tada';
type Name = Effect | 'theme';

/** The theme as rendered: eight bars at 100 beats a minute (tools/sounds.ts THEME_BARS, THEME_BPM). */
const THEME_BARS = 8;
const THEME_BPM = 100;
const L = (THEME_BARS * 4 * 60) / THEME_BPM; // 19.2 s
/**
 * The file holds a pass and a half. It starts at 0, then goes round between
 * these two moments, one pass apart, in the rest that ends a phrase. From 0.21 s
 * before each of them the file is the same to the sample, so the turn can't be
 * heard, wherever a decoder's padding puts it (up to 90 ms late).
 */
const LOOP_START = 0.5 * L - 0.12;
const LOOP_END = 1.5 * L - 0.12;

const FILES: Record<Name, string> = { whoosh: 'audio/whoosh.mp3', paper: 'audio/paper.mp3', tada: 'audio/tada.mp3', theme: 'audio/theme.mp3' };
const EFFECT_LEVEL: Record<Effect, number> = { whoosh: 0.8, paper: 0.9, tada: 0.9 };
const MUTE_KEY = 'card-muted';

type Ctor = typeof AudioContext;

class Sound {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private themeGain: GainNode | null = null;
  private themeSource: AudioBufferSourceNode | null = null;
  private themeLevel = 0;
  private stopTimer = 0;
  private files = new Map<Name, ArrayBuffer>();
  private buffers = new Map<Name, AudioBuffer>();
  private preparing: Promise<void> | null = null;
  private isMuted = false;

  constructor() {
    try {
      this.isMuted = localStorage.getItem(MUTE_KEY) === '1';
    } catch {
      /* private browsing: not remembered */
    }
    if (typeof document !== 'undefined') {
      // nothing plays on in a tab that isn't being looked at
      document.addEventListener('visibilitychange', () => {
        const ctx = this.ctx;
        if (!ctx) return;
        try {
          if (document.hidden) void ctx.suspend().catch(() => {});
          else if (this.unlocked) void ctx.resume().catch(() => {});
        } catch {
          /* closed */
        }
      });
    }
  }

  private unlocked = false;

  get muted(): boolean {
    return this.isMuted;
  }

  /** True once sound can actually be heard (the visitor has tapped, or the browser allows it anyway). */
  available(): boolean {
    return this.ctx?.state === 'running';
  }

  private context(): AudioContext | null {
    if (this.ctx) return this.ctx;
    try {
      const C: Ctor | undefined = window.AudioContext ?? (window as unknown as { webkitAudioContext?: Ctor }).webkitAudioContext;
      if (!C) return null;
      const ctx = new C();
      this.master = ctx.createGain();
      this.master.gain.value = this.isMuted ? 0 : 1;
      this.master.connect(ctx.destination);
      this.themeGain = ctx.createGain();
      this.themeGain.gain.value = 0;
      this.themeGain.connect(this.master);
      ctx.addEventListener('statechange', () => this.catchUp());
      this.ctx = ctx;
      return ctx;
    } catch {
      return null;
    }
  }

  /** Fetch and decode the files. Safe to call more than once. */
  prepare(): Promise<void> {
    this.preparing ??= (async () => {
      await Promise.all(
        (Object.keys(FILES) as Name[]).map(async (name) => {
          try {
            const res = await fetch(asset(FILES[name]));
            if (res.ok) this.files.set(name, await res.arrayBuffer());
          } catch {
            /* this one stays silent */
          }
        }),
      );
      await this.decode();
    })().catch(() => {});
    return this.preparing;
  }

  private async decode() {
    const ctx = this.context();
    if (!ctx) return;
    await Promise.all(
      [...this.files].map(async ([name, bytes]) => {
        if (this.buffers.has(name)) return;
        try {
          // a copy, since decoding takes the bytes away
          const buffer = await new Promise<AudioBuffer>((resolve, reject) => {
            const p = ctx.decodeAudioData(bytes.slice(0), resolve, reject);
            if (p && typeof p.then === 'function') p.then(resolve, reject);
          });
          this.buffers.set(name, buffer);
        } catch {
          /* silent */
        }
      }),
    );
    this.catchUp();
  }

  /** Call inside a tap or a key press: from then on the page may make sound. */
  unlock(): void {
    try {
      const ctx = this.context();
      if (!ctx) return;
      this.unlocked = true;
      if (ctx.state !== 'running') void ctx.resume().then(() => this.catchUp(), () => {});
      else this.catchUp();
    } catch {
      /* silent */
    }
  }

  /** Whatever was asked for before sound was possible and still applies: the theme. */
  private catchUp() {
    if (this.themeLevel > 0) this.theme(this.themeLevel);
  }

  play(name: Effect): void {
    try {
      const ctx = this.ctx;
      const buffer = this.buffers.get(name);
      if (!ctx || !this.master || !buffer || ctx.state !== 'running' || this.isMuted) return;
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      const gain = ctx.createGain();
      gain.gain.value = EFFECT_LEVEL[name];
      source.connect(gain);
      gain.connect(this.master);
      source.onended = () => {
        source.disconnect();
        gain.disconnect();
      };
      source.start();
    } catch {
      /* silent */
    }
  }

  /** The theme's loudness, 0..1. Above 0 it starts if it isn't playing; 0 fades it out and stops it. */
  theme(level: number): void {
    try {
      this.themeLevel = Math.min(1, Math.max(0, Number.isFinite(level) ? level : 0));
      const ctx = this.ctx;
      const gain = this.themeGain;
      if (!ctx || !gain) return;
      const now = ctx.currentTime;
      clearTimeout(this.stopTimer);
      if (this.themeLevel <= 0) {
        this.ramp(gain.gain, 0, 0.8);
        const source = this.themeSource;
        if (source) {
          this.stopTimer = window.setTimeout(() => {
            if (this.themeLevel > 0 || this.themeSource !== source) return;
            this.themeSource = null;
            try {
              source.stop();
              source.disconnect();
            } catch {
              /* already stopped */
            }
          }, 900);
        }
        return;
      }
      const buffer = this.buffers.get('theme');
      if (!buffer || ctx.state !== 'running') return; // catchUp() comes back here
      if (!this.themeSource) {
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        if (buffer.duration > LOOP_END) {
          source.loop = true;
          source.loopStart = LOOP_START;
          source.loopEnd = LOOP_END;
        }
        source.connect(gain);
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(0, now);
        source.start();
        this.themeSource = source;
      }
      this.ramp(gain.gain, this.themeLevel, 0.6);
    } catch {
      /* silent */
    }
  }

  setMuted(muted: boolean): void {
    this.isMuted = !!muted;
    try {
      localStorage.setItem(MUTE_KEY, this.isMuted ? '1' : '0');
    } catch {
      /* not remembered */
    }
    try {
      if (this.master) this.ramp(this.master.gain, this.isMuted ? 0 : 1, 0.25);
    } catch {
      /* silent */
    }
  }

  private ramp(param: AudioParam, to: number, seconds: number) {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    param.cancelScheduledValues(now);
    param.setValueAtTime(param.value, now);
    param.linearRampToValueAtTime(to, now + seconds);
  }
}

export const sound = new Sound();
