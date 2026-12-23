"""PSD -> web scene.

Reads the layered artwork, corrects its colours against the file's own flattened
image, cuts every paint layer into separate pieces (connected shapes), and writes

  public/scene/1x/<id>.webp, public/scene/2x/<id>.webp   piece images (half / full size)
  public/scene/poster.jpg                                 flattened artwork (fallback, link preview)
  src/scene/scene.auto.json                               geometry of every piece

Hand tuning (depth, root point, wind) lives in src/scene/scene.tune.json and is
never touched by this script, so the artwork can be re-extracted at any time.
Layers hidden in the artwork are left out unless that file says "show": true.

Usage: .venv/bin/python -I tools/extract.py [art/source/Andrea_art.psd]
"""
from __future__ import annotations

import itertools
import json
import os
import re
import sys

import numpy as np
from PIL import Image
from scipy import ndimage

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from psd import read_psd  # noqa: E402
from parts import cut_parts, pack  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'art/source/Andrea_art.psd')
OUT_IMG = os.path.join(ROOT, 'public/scene')
OUT_JSON = os.path.join(ROOT, 'src/scene/scene.auto.json')
CACHE = os.path.join(ROOT, 'art/cache')

LABEL_SCALE = 4        # components are found on a 1/4 size mask
MERGE_RADIUS = 3       # ...dilated by this many cells, so shapes closer than ~24px stay together
MIN_PIECE_AREA = 9000  # px at full size; smaller shapes join their nearest neighbour
PAD = 3                # transparent margin around each piece image


def poly_features(x: np.ndarray, degree: int = 2) -> np.ndarray:
    cols = [np.ones(len(x))]
    for d in range(1, degree + 1):
        for combo in itertools.combinations_with_replacement(range(x.shape[1]), d):
            cols.append(np.prod(x[:, combo], axis=1))
    return np.stack(cols, axis=1)


class ColourMap:
    """Maps the layers' stored CMYK to the RGB of the flattened image.

    Procreate wrote real CMYK into the layers but the flattened image holds the
    on-screen RGB (in the C, M, Y channels, with K empty). Every flat colour that
    is visible in the flattened image gives one exact CMYK -> RGB pair. Those
    pairs are reproduced exactly; colours in between (soft edges, hidden layers)
    follow a smooth fit through them.
    """

    def __init__(self, psd, paint_layers):
        h, w = psd.height, psd.width
        top = np.full((h, w), -1)
        clean = np.zeros((h, w), bool)
        src = np.zeros((h, w, 4), np.uint8)
        for layer in paint_layers:
            if not layer.visible:
                continue
            a = layer.planes[-1]
            full = a == 255
            top[full] = layer.index
            src[full] = np.stack([layer.planes[k] for k in range(4)], -1)[full]
            clean[full] = True
            clean[(a > 0) & ~full] = False
        s = src[clean].astype(np.uint32)
        c = psd.composite[clean][:, :3].astype(np.float64)
        key = (s[:, 0] << 24) | (s[:, 1] << 16) | (s[:, 2] << 8) | s[:, 3]
        uniq, inv, count = np.unique(key, return_inverse=True, return_counts=True)
        mean = np.zeros((len(uniq), 3))
        np.add.at(mean, inv, c)
        mean /= count[:, None]
        keep = count >= 40
        self.known_cmyk = self._unkey(uniq[keep]).astype(np.float64)
        self.known_rgb = mean[keep]
        weight = np.sqrt(count[keep])[:, None]
        f = poly_features(self.known_cmyk / 255)
        self.coef, *_ = np.linalg.lstsq(f * weight, self.known_rgb * weight, rcond=None)
        self.residual = self.known_rgb - f @ self.coef
        self.pairs = int(keep.sum())

    @staticmethod
    def _unkey(k: np.ndarray) -> np.ndarray:
        return np.stack([(k >> 24) & 255, (k >> 16) & 255, (k >> 8) & 255, k & 255], -1)

    def __call__(self, cmyk: np.ndarray) -> np.ndarray:
        """cmyk: N x 4 uint8 stored values -> N x 3 uint8 RGB."""
        c = cmyk.astype(np.uint32)
        key = (c[:, 0] << 24) | (c[:, 1] << 16) | (c[:, 2] << 8) | c[:, 3]
        uniq, inv = np.unique(key, return_inverse=True)
        u = self._unkey(uniq).astype(np.float64)
        rgb = poly_features(u / 255) @ self.coef
        # pull towards the exact pairs: inverse-distance blend of nearby residuals
        for start in range(0, len(u), 4096):
            chunk = u[start:start + 4096]
            d2 = ((chunk[:, None, :] - self.known_cmyk[None, :, :]) ** 2).sum(-1)
            wgt = 1.0 / (d2 + 1e-3) ** 2 * (d2 < 40.0 ** 2)
            total = wgt.sum(1, keepdims=True)
            corr = (wgt @ self.residual) / np.maximum(total, 1e-12)
            nearest = np.sqrt(d2.min(1, keepdims=True))
            fade = np.clip(1.0 - nearest / 40.0, 0, 1)
            rgb[start:start + 4096] += corr * fade * (total > 0)
        return np.clip(np.rint(rgb), 0, 255).astype(np.uint8)[inv]


def split_pieces(alpha: np.ndarray):
    """Label the separate shapes in one layer. Returns (labels at full size, count)."""
    h, w = alpha.shape
    s = LABEL_SCALE
    hh, ww = -(-h // s), -(-w // s)
    padded = np.zeros((hh * s, ww * s), bool)
    padded[:h, :w] = alpha > 8
    small = padded.reshape(hh, s, ww, s).any(axis=(1, 3))
    grown = ndimage.binary_dilation(small, iterations=MERGE_RADIUS)
    lab, n = ndimage.label(grown, structure=np.ones((3, 3)))
    if n == 0:
        return np.zeros((h, w), np.int32), 0
    lab = lab * small  # undo the dilation, keep the merged labels
    area = ndimage.sum(small, lab, index=np.arange(1, n + 1)) * s * s
    big = area >= MIN_PIECE_AREA
    if not big.any():
        big[np.argmax(area)] = True
    if not big.all():
        # small shapes join the nearest big one
        is_big = np.concatenate([[False], big])[lab]
        _, (iy, ix) = ndimage.distance_transform_edt(~is_big, return_indices=True)
        lab = np.where(small & ~is_big, lab[iy, ix], lab)
    ids = np.unique(lab[lab > 0])
    order = sorted(ids, key=lambda i: -int((lab == i).sum()))
    remap = np.zeros(lab.max() + 1, np.int32)
    for rank, i in enumerate(order):
        remap[i] = rank + 1
    lab = remap[lab]
    full = np.repeat(np.repeat(lab, s, axis=0), s, axis=1)[:h, :w]
    return full * (alpha > 0), len(order)


def auto_root(mask: np.ndarray, box, size):
    """Guess where a piece is attached: the canvas edge it touches most, else its foot."""
    x0, y0, x1, y1 = box
    w, h = size
    m = 6
    touching = {}
    if x0 <= m:
        ys = np.nonzero(mask[:, :m].any(1))[0]
        touching['left'] = (len(ys), (0.0, float(y0 + np.median(ys))) if len(ys) else None)
    if x1 >= w - m:
        ys = np.nonzero(mask[:, -m:].any(1))[0]
        touching['right'] = (len(ys), (float(w), float(y0 + np.median(ys))) if len(ys) else None)
    if y0 <= m:
        xs = np.nonzero(mask[:m, :].any(0))[0]
        touching['top'] = (len(xs), (float(x0 + np.median(xs)), 0.0) if len(xs) else None)
    if y1 >= h - m:
        xs = np.nonzero(mask[-m:, :].any(0))[0]
        touching['bottom'] = (len(xs), (float(x0 + np.median(xs)), float(h)) if len(xs) else None)
    touching = {k: v for k, v in touching.items() if v[0] > 0}
    if touching:
        edge = max(touching, key=lambda k: touching[k][0])
        return list(touching[edge][1]), sorted(touching)
    rows = np.nonzero(mask.any(1))[0]
    foot = mask[max(rows[-1] - max(4, len(rows) // 20), 0):rows[-1] + 1]
    xs = np.nonzero(foot.any(0))[0]
    return [float(x0 + np.median(xs)), float(y0 + rows[-1])], []


def debug_parts(pid, rgb, alpha, omap, cut):
    """A picture of how a piece was cut: every part in its own colour, hinges as dots."""
    rng = np.random.default_rng(7)
    cols = rng.integers(70, 255, (len(cut) + 1, 3))
    cols[0] = (70, 70, 80)
    vis = np.where((alpha > 0)[..., None], cols[omap], 0).astype(np.uint8)
    for i, p in enumerate(cut):
        cx, cy = int(p.pivot[0]), int(p.pivot[1])
        vis[max(cy - 7, 0):cy + 8, max(cx - 7, 0):cx + 8] = (255, 255, 255) if p.parent < 0 else (255, 60, 60)
        vis[max(cy - 3, 0):cy + 4, max(cx - 3, 0):cx + 4] = 0
    os.makedirs(os.path.join(CACHE, 'parts'), exist_ok=True)
    im = Image.fromarray(vis)
    im.thumbnail((1500, 1500))
    im.save(os.path.join(CACHE, 'parts', pid + '.png'))


def main():
    print('reading', os.path.relpath(SRC, ROOT))
    psd = read_psd(SRC)
    w, h = psd.width, psd.height
    paint = [l for l in psd.layers if l.planes and -1 in l.planes and l.planes[-1].any()]
    if psd.mode != 4 or not (psd.composite[..., 3] == 255).all():
        raise SystemExit('expected a CMYK file whose flattened image carries RGB (Procreate export)')
    cmap = ColourMap(psd, paint)
    print(f'colour map: {cmap.pairs} flat colours matched between layers and flattened image')

    for tier in ('1x', '2x'):
        os.makedirs(os.path.join(OUT_IMG, tier), exist_ok=True)
        for name in os.listdir(os.path.join(OUT_IMG, tier)):
            os.remove(os.path.join(OUT_IMG, tier, name))
    os.makedirs(CACHE, exist_ok=True)
    os.makedirs(os.path.dirname(OUT_JSON), exist_ok=True)

    # layers the artist left hidden stay out of the published site unless the tuning turns them on
    with open(os.path.join(ROOT, 'src/scene/scene.tune.json')) as f:
        tune = json.load(f)

    def wanted(layer, pid):
        t = {**tune['layers'].get(str(layer.index), {}), **tune['pieces'].get(pid, {})}
        return t.get('show', bool(layer.visible))

    pieces = []
    skipped = []
    background = None
    recomposite = np.zeros((h, w, 3), np.float64)
    for layer in paint:
        alpha = layer.planes[-1]
        cmyk = np.stack([layer.planes[k] for k in range(4)], -1)
        covered = alpha > 0
        # soft edges are stored with their ink scaled by the alpha: undo that first
        ink = (255.0 - cmyk[covered]) * (255.0 / alpha[covered])[:, None]
        rgb = np.zeros((h, w, 3), np.uint8)
        rgb[covered] = cmap(np.clip(np.rint(255.0 - ink), 0, 255).astype(np.uint8))
        # faint pixels carry too little ink to hold a colour: borrow it from the nearest solid pixel
        solid_px = alpha >= 64
        if solid_px.any() and not solid_px.all():
            _, (iy, ix) = ndimage.distance_transform_edt(~solid_px, return_indices=True)
            rgb = rgb[iy, ix]
        if layer.visible:
            a = (alpha / 255.0)[..., None]
            recomposite = rgb * a + recomposite * (1 - a)
        if (alpha == 255).all():
            flat = rgb.reshape(-1, 3)
            spread = int(np.abs(flat.astype(int) - np.median(flat, 0)).max())
            colour = '#%02x%02x%02x' % tuple(int(v) for v in np.median(flat, 0))
            print(f'  layer {layer.index:2d} {layer.name!r}: full cover, colour {colour}, spread {spread}'
                  + ('' if layer.visible else ' (hidden)'))
            if layer.visible:
                background = colour
            continue
        labels, n = split_pieces(alpha)
        is_title = 'christmas' in layer.name.lower()
        if is_title:
            labels, n = (alpha > 0).astype(np.int32), 1
        for k in range(1, n + 1):
            mask = labels == k
            ys, xs = np.nonzero(mask)
            if len(xs) == 0:
                continue
            x0, x1 = max(xs.min() - PAD, 0), min(xs.max() + 1 + PAD, w)
            y0, y1 = max(ys.min() - PAD, 0), min(ys.max() + 1 + PAD, h)
            m = mask[y0:y1, x0:x1]
            a = np.where(m, alpha[y0:y1, x0:x1], 0).astype(np.uint8)
            c = rgb[y0:y1, x0:x1]
            pid = f'L{layer.index:02d}-{k}'
            if not wanted(layer, pid):
                skipped.append(pid)
                continue
            root, edges = auto_root(m, (x0, y0, x1, y1), (w, h))
            tuned = {**tune['layers'].get(str(layer.index), {}), **tune['pieces'].get(pid, {})}
            rx, ry = tuned.get('root', root)
            # leaves and fruit that swing on their own
            parts, atlas = [], None
            img = Image.fromarray(np.dstack([c, a]), 'RGBA')
            if not is_title:
                near = np.zeros(a.shape, bool)
                e = 6
                if x0 < e: near[:, :e - x0] = True
                if y0 < e: near[:e - y0, :] = True
                if x1 > w - e: near[:, (w - e) - x0:] = True
                if y1 > h - e: near[(h - e) - y0:, :] = True
                if os.environ.get('CARD_DUMP'):
                    np.savez(os.path.join(os.environ['CARD_DUMP'], pid + '.npz'), c=c, a=a, near=near, root=np.array([rx - x0, ry - y0]))
                body_img, cut, omap = cut_parts(c, a, near, (rx - x0, ry - y0))
                if cut:
                    aw, ah, pos = pack(body_img.shape[1], body_img.shape[0], [(p.image.shape[1], p.image.shape[0]) for p in cut])
                    sheet = np.zeros((ah, aw, 4), np.uint8)
                    sheet[:body_img.shape[0], :body_img.shape[1]] = body_img
                    for p, (u, v) in zip(cut, pos):
                        th, tw = p.image.shape[:2]
                        sheet[v:v + th, u:u + tw] = p.image
                        parts.append([int(x0 + p.x), int(y0 + p.y), tw, th, u, v,
                                      round(float(x0 + p.pivot[0]), 1), round(float(y0 + p.pivot[1]), 1),
                                      round(p.length, 1), p.area, p.parent])
                    img = Image.fromarray(sheet, 'RGBA')
                    atlas = [aw, ah]
                    debug_parts(pid, c, a, omap, cut)
            if img.width % 2 or img.height % 2:
                even = Image.new('RGBA', (img.width + img.width % 2, img.height + img.height % 2))
                even.paste(img)
                img = even
            atlas = atlas or [img.width, img.height]
            img.save(os.path.join(OUT_IMG, '2x', pid + '.webp'), lossless=True, quality=90, method=6, exact=True)
            half = img.resize((img.width // 2, img.height // 2), Image.LANCZOS)
            half.save(os.path.join(OUT_IMG, '1x', pid + '.webp'), lossless=True, quality=90, method=6, exact=True)
            solid = c[a == 255]
            dom = np.median(solid, 0) if len(solid) else np.median(c.reshape(-1, 3), 0)
            pieces.append({
                'id': pid,
                'layer': layer.index,
                'layerName': layer.name,
                'kind': 'title' if is_title else 'plant',
                'shownInArt': bool(layer.visible),
                'x': int(x0), 'y': int(y0), 'w': int(x1 - x0), 'h': int(y1 - y0),
                'root': [round(root[0]), round(root[1])],
                'edges': edges,
                'area': int(m.sum()),
                'colour': '#%02x%02x%02x' % tuple(int(v) for v in dom),
                'atlas': atlas,
                'parts': parts,
            })
        print(f'  layer {layer.index:2d} {layer.name!r}: {n} piece(s)' + ('' if layer.visible else ' (hidden)'))

    ref = psd.composite[..., :3]
    diff = np.abs(recomposite - ref)
    print(f'colour check vs flattened image: mean difference {diff.mean():.2f} / 255, '
          f'{(diff.max(-1) > 8).mean() * 100:.2f}% of pixels differ by more than 8')
    Image.fromarray(ref).save(os.path.join(CACHE, 'flattened.png'))
    Image.fromarray(np.rint(recomposite).astype(np.uint8)).save(os.path.join(CACHE, 'rebuilt-from-layers.png'))
    poster = Image.fromarray(ref).resize((1600, round(h * 1600 / w)), Image.LANCZOS)
    poster.save(os.path.join(OUT_IMG, 'poster.jpg'), quality=86, optimize=True, progressive=True)

    if skipped:
        print('left out (hidden in the artwork, not turned on in scene.tune.json):', ', '.join(skipped))
    scene = {'width': w, 'height': h, 'background': background or '#1f3d30', 'pieces': pieces}
    with open(OUT_JSON, 'w') as f:
        text = json.dumps(scene, indent=1)
        # one part per line keeps the file readable and small
        text = re.sub(r'\[\s*(-?[\d.]+(?:,\s*-?[\d.]+)+)\s*\]', lambda mo: '[' + re.sub(r'\s+', '', mo.group(1)) + ']', text)
        f.write(text + '\n')
    size = lambda tier: sum(os.path.getsize(os.path.join(OUT_IMG, tier, n)) for n in os.listdir(os.path.join(OUT_IMG, tier)))
    print(f'{len(pieces)} pieces -> 1x {size("1x") / 1e6:.2f} MB, 2x {size("2x") / 1e6:.2f} MB')


if __name__ == '__main__':
    main()
