"""Minimal reader for layered 8-bit PSD files (RGB or CMYK), enough for Procreate exports.

Returns raw channel planes per layer plus the flattened composite, as numpy arrays.
Only what the card pipeline needs: no masks, effects, or adjustment layers.
"""
from __future__ import annotations

import struct
from dataclasses import dataclass, field

import numpy as np


@dataclass
class Layer:
    index: int
    name: str
    rect: tuple[int, int, int, int]  # left, top, right, bottom
    visible: bool
    opacity: int
    blend: str
    section: int  # 0 layer, 1/2 group start, 3 group end marker
    planes: dict[int, np.ndarray] = field(default_factory=dict)  # channel id -> HxW uint8


@dataclass
class Psd:
    width: int
    height: int
    mode: int  # 3 RGB, 4 CMYK
    channels: int
    layers: list[Layer]
    composite: np.ndarray  # H x W x channels, raw stored values
    icc: bytes | None


def _unpack_rows(buf: bytes, counts, width: int) -> np.ndarray:
    out = np.zeros((len(counts), width), np.uint8)
    pos = 0
    for y, count in enumerate(counts):
        end = pos + count
        row = bytearray()
        while pos < end:
            n = buf[pos]
            pos += 1
            if n < 128:
                row += buf[pos:pos + n + 1]
                pos += n + 1
            elif n > 128:
                row += buf[pos:pos + 1] * (257 - n)
                pos += 1
        out[y, :min(width, len(row))] = np.frombuffer(bytes(row[:width]), np.uint8)
    return out


def read_psd(path: str, with_pixels: bool = True) -> Psd:
    with open(path, 'rb') as f:
        def rd(fmt):
            return struct.unpack(fmt, f.read(struct.calcsize(fmt)))

        sig, version = rd('>4sH')
        if sig != b'8BPS' or version != 1:
            raise ValueError('not a PSD (v1) file')
        f.read(6)
        channels, height, width, depth, mode = rd('>HIIHH')
        if depth != 8 or mode not in (3, 4):
            raise ValueError(f'unsupported PSD: depth {depth}, mode {mode}')
        (n,) = rd('>I'); f.seek(n, 1)
        (n,) = rd('>I'); res_end = f.tell() + n
        icc = None
        while f.tell() < res_end:
            _, rid = rd('>4sH')
            (nl,) = rd('>B'); f.seek(nl + (0 if (nl + 1) % 2 == 0 else 1), 1)
            (ln,) = rd('>I'); pos = f.tell()
            if rid == 1039:
                icc = f.read(ln)
            f.seek(pos + ln + (ln % 2))
        f.seek(res_end)
        (lm,) = rd('>I'); lm_end = f.tell() + lm
        rd('>I'); (count,) = rd('>h')
        layers: list[Layer] = []
        chan_info = []
        for i in range(abs(count)):
            top, left, bottom, right, nch = rd('>iiiiH')
            chans = [rd('>hI') for _ in range(nch)]
            _, blend, opacity, _clip, flags, _, extra = rd('>4s4sBBBBI')
            end = f.tell() + extra
            (m,) = rd('>I'); f.seek(m, 1)
            (b,) = rd('>I'); f.seek(b, 1)
            (nl,) = rd('>B'); name = f.read(nl).decode('latin1'); f.seek((4 - (nl + 1) % 4) % 4, 1)
            section = 0
            while f.tell() < end - 8:
                s2, key = rd('>4s4s')
                if s2 not in (b'8BIM', b'8B64'):
                    break
                (ln,) = rd('>I'); pos = f.tell()
                if key == b'luni':
                    (c,) = rd('>I'); name = f.read(c * 2).decode('utf-16-be').rstrip('\0')
                elif key == b'lsct':
                    (section,) = rd('>I')
                f.seek(pos + ln + (ln % 2))
            f.seek(end)
            layers.append(Layer(i, name, (left, top, right, bottom), not flags & 2, opacity,
                                blend.decode('latin1'), section))
            chan_info.append(chans)
        for layer, chans in zip(layers, chan_info):
            left, top, right, bottom = layer.rect
            w, h = right - left, bottom - top
            for cid, length in chans:
                start = f.tell()
                if with_pixels and w and h and cid >= -1:
                    (comp,) = rd('>H')
                    if comp == 0:
                        plane = np.frombuffer(f.read(w * h), np.uint8).reshape(h, w)
                    elif comp == 1:
                        counts = struct.unpack(f'>{h}H', f.read(2 * h))
                        plane = _unpack_rows(f.read(sum(counts)), counts, w)
                    else:
                        raise ValueError(f'unsupported channel compression {comp}')
                    layer.planes[cid] = plane
                f.seek(start + length)
        f.seek(lm_end)
        composite = np.zeros((height, width, channels), np.uint8)
        if with_pixels:
            (comp,) = rd('>H')
            if comp == 1:
                counts = struct.unpack(f'>{height * channels}H', f.read(2 * height * channels))
                for k in range(channels):
                    cc = counts[k * height:(k + 1) * height]
                    composite[:, :, k] = _unpack_rows(f.read(sum(cc)), cc, width)
            else:
                for k in range(channels):
                    composite[:, :, k] = np.frombuffer(f.read(width * height), np.uint8).reshape(height, width)
        return Psd(width, height, mode, channels, layers, composite, icc)
