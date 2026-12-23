/**
 * A card is its words. They travel inside the link, after the #, so the site
 * needs no server and the words never reach one.
 *
 *   https://…/#c=1<base64url>     1 = JSON, raw-deflate compressed
 *   https://…/#c=0<base64url>     0 = JSON, not compressed (when that is shorter)
 *
 * This is packing, not secrecy: anyone who has the link can read the card.
 */
import type { Lang } from '../scene/scene';

export interface Card {
  /** who it is for */
  to: string;
  /** the message, line breaks allowed */
  message: string;
  /** who it is from */
  from: string;
  /** lettering on the card; empty = the painted "Merry Christmas" */
  title: string;
  lang: Lang;
  snow: boolean;
  /** wind strength: 0 calm, 1 breeze, 2 windy */
  wind: 0 | 1 | 2;
}

export const LIMITS = { to: 60, from: 60, title: 40, message: 1200 } as const;

export const emptyCard = (lang: Lang = 'en'): Card => ({ to: '', message: '', from: '', title: '', lang, snow: false, wind: 1 });

interface Packed {
  t?: string;
  m?: string;
  f?: string;
  h?: string;
  l?: string;
  s?: 1;
  w?: number;
}

const clip = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\r\n?/g, '\n').slice(0, max) : '');

/** Anything can arrive in a link: keep only what a card may hold. */
export function sanitise(raw: Partial<Card> | null | undefined, fallbackLang: Lang = 'en'): Card {
  const r = raw ?? {};
  return {
    to: clip(r.to, LIMITS.to).replace(/\n/g, ' ').trim(),
    message: clip(r.message, LIMITS.message).replace(/\n{3,}/g, '\n\n').trim(),
    from: clip(r.from, LIMITS.from).replace(/\n/g, ' ').trim(),
    title: clip(r.title, LIMITS.title + 1).split('\n').slice(0, 2).join('\n').trim(),
    lang: r.lang === 'nl' || r.lang === 'en' ? r.lang : fallbackLang,
    snow: r.snow === true,
    wind: r.wind === 0 || r.wind === 2 ? r.wind : 1,
  };
}

const toBase64Url = (bytes: Uint8Array) => {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

const fromBase64Url = (text: string) => {
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
};

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream as unknown as ReadableWritablePair<Uint8Array, Uint8Array>));
  return new Uint8Array(await out.arrayBuffer());
}

export async function encodeCard(card: Card): Promise<string> {
  const c = sanitise(card, card.lang);
  const packed: Packed = {};
  if (c.to) packed.t = c.to;
  if (c.message) packed.m = c.message;
  if (c.from) packed.f = c.from;
  if (c.title) packed.h = c.title;
  if (c.lang !== 'en') packed.l = c.lang;
  if (c.snow) packed.s = 1;
  if (c.wind !== 1) packed.w = c.wind;
  const plain = new TextEncoder().encode(JSON.stringify(packed));
  let best = '0' + toBase64Url(plain);
  if (typeof CompressionStream !== 'undefined') {
    try {
      const small = '1' + toBase64Url(await pipe(plain, new CompressionStream('deflate-raw')));
      if (small.length < best.length) best = small;
    } catch {
      /* older browsers: the uncompressed form works everywhere */
    }
  }
  return best;
}

export async function decodeCard(code: string, fallbackLang: Lang = 'en'): Promise<Card | null> {
  try {
    const kind = code[0];
    let bytes: Uint8Array = fromBase64Url(code.slice(1));
    if (kind === '1') bytes = await pipe(bytes, new DecompressionStream('deflate-raw'));
    else if (kind !== '0') return null;
    if (bytes.length > 16000) return null;
    const p = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as Packed;
    if (!p || typeof p !== 'object' || Array.isArray(p)) return null;
    return sanitise(
      { to: p.t, message: p.m, from: p.f, title: p.h, lang: p.l as Lang, snow: p.s === 1, wind: p.w as Card['wind'] },
      fallbackLang,
    );
  } catch {
    return null;
  }
}

/** The card code in an address, from the part after # (preferred) or a ?c= parameter. */
export function codeFromUrl(url: string | URL): string | null {
  const u = new URL(url, 'https://x.invalid/');
  const fromHash = new URLSearchParams(u.hash.replace(/^#/, '')).get('c');
  return fromHash || u.searchParams.get('c') || null;
}

export function cardUrl(base: string | URL, code: string): string {
  const u = new URL(base);
  u.search = '';
  u.hash = 'c=' + code;
  return u.toString();
}
