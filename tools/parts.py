"""Cuts one piece of the artwork into a body and the parts that swing on it.

The artwork is painted in flat colours, so a leaf, a fruit or a stem is a patch
of one colour. This module

  1. finds those patches (connected areas of one palette colour),
  2. splits stems from the blobs that hang on them when both share a colour
     (the stem's width is measured; anything much wider is a blob),
  3. glues patches that are stuck together along a long edge (the segments of a
     pumpkin, a stripe on a leaf) into one part,
  4. takes the largest stem network as the body and hangs every other part on
     the body, or on another part (which then carries it along),
  5. gives every part a hinge: the middle of the edge it shares with what it
     hangs on, and
  6. paints a little of each part underneath the parts on top of it, so nothing
     shows through when a leaf swings away from its neighbour.

Put back together without moving, the body and parts are the piece again (only
the one or two pixel wide blends where two parts meet are redrawn).
"""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from scipy import ndimage

TOL = 16            # palette colours closer than this (per channel) are one colour
MIN_REGION = 900    # px; smaller patches join their nearest neighbour
MIN_FRUIT = 150     # ...unless they are warm coloured: a berry is small
R_OPEN = (18, 60)   # px; limits of the half width below which a shape counts as stem (measured per shape)
STUCK = 0.45        # two patches sharing this share of the smaller one's outline move as one
FRUIT = 0.08        # ...and for two warm-coloured patches (the segments of a fruit) this is enough
ENCLOSED = 0.5      # a patch with this share of its outline on the body is part of the body
UNDER = 16          # px painted underneath the neighbours on top
MIN_CONTACT = 8     # px of shared edge needed to hang on something


@dataclass
class Part:
    image: np.ndarray        # RGBA tile
    x: int                   # tile position inside the piece
    y: int
    pivot: tuple             # hinge, inside the piece
    length: float            # how far the shared edge reaches from the hinge
    area: int
    parent: int              # index of the part on the body that carries it, -1 if it hangs on the body itself


def _palette_regions(rgb, alpha):
    ink = alpha > 0
    solid = alpha == 255
    px = rgb[solid if solid.any() else ink].astype(np.int32)
    key = (px[:, 0] << 16) | (px[:, 1] << 8) | px[:, 2]
    uniq, count = np.unique(key, return_counts=True)
    pal = []
    for i in np.argsort(-count):
        if count[i] < 300 and pal:
            break
        c = np.array([(uniq[i] >> 16) & 255, (uniq[i] >> 8) & 255, uniq[i] & 255])
        if all(np.abs(c - p).max() > TOL for p in pal):
            pal.append(c)
    flat = rgb[ink].astype(np.int32)
    best = np.zeros(len(flat), np.int32)
    best_d = np.full(len(flat), 1 << 30, np.int64)
    for k, c in enumerate(pal):
        d = ((flat - c) ** 2).sum(1)
        closer = d < best_d
        best[closer] = k
        best_d[closer] = d[closer]
    idx = np.full(alpha.shape, -1, np.int32)
    idx[ink] = best
    lab = np.zeros(alpha.shape, np.int32)
    n = 0
    for k in range(len(pal)):
        l, m = ndimage.label(idx == k)
        lab[l > 0] = l[l > 0] + n
        n += m
    return lab


def _compact(lab):
    ids = np.unique(lab[lab > 0])
    remap = np.zeros(int(lab.max()) + 1, np.int32)
    remap[ids] = np.arange(1, len(ids) + 1)
    return remap[lab], len(ids)


def _absorb_small(lab, rgb, min_area, min_warm):
    """Patches too small to stand alone join their nearest neighbour. Warm ones (berries) may be smaller."""
    area = np.bincount(lab.ravel())
    n = len(area)
    flat = lab.ravel()
    red = np.bincount(flat, rgb[..., 0].ravel(), minlength=n) / np.maximum(area, 1)
    green = np.bincount(flat, rgb[..., 1].ravel(), minlength=n) / np.maximum(area, 1)
    big = area >= np.where(red > green * 1.04, min_warm, min_area)
    big[0] = False
    if not big.any():
        big[np.argmax(area[1:]) + 1] = True
    is_big = big[lab]
    small = (lab > 0) & ~is_big
    if small.any():
        _, (iy, ix) = ndimage.distance_transform_edt(~is_big, return_indices=True)
        lab = np.where(small, lab[iy, ix], lab)
    return _compact(lab)


def _borders(lab):
    """Shared edges between labels: {(lo, hi): (count, cx, cy, reach)}. Label 0 is empty space."""
    los, his, pxs, pys = [], [], [], []
    for a, b, dx, dy in ((lab[:, :-1], lab[:, 1:], 0.5, 0.0), (lab[:-1, :], lab[1:, :], 0.0, 0.5)):
        ys, xs = np.nonzero(a != b)
        la, lb = a[ys, xs], b[ys, xs]
        los.append(np.minimum(la, lb))
        his.append(np.maximum(la, lb))
        pxs.append(xs + dx + 0.5)
        pys.append(ys + dy + 0.5)
    lo, hi = np.concatenate(los).astype(np.int64), np.concatenate(his).astype(np.int64)
    px, py = np.concatenate(pxs), np.concatenate(pys)
    n = int(lab.max()) + 1
    uniq, inv = np.unique(lo * n + hi, return_inverse=True)
    count = np.bincount(inv)
    cx = np.bincount(inv, px) / count
    cy = np.bincount(inv, py) / count
    reach = np.zeros(len(uniq))
    np.maximum.at(reach, inv, np.hypot(px - cx[inv], py - cy[inv]))
    return {(int(u // n), int(u % n)): (int(count[i]), float(cx[i]), float(cy[i]), float(reach[i])) for i, u in enumerate(uniq)}


def _perimeters(borders, n):
    per = np.zeros(n + 1)
    for (lo, hi), (count, *_rest) in borders.items():
        per[lo] += count
        per[hi] += count
    return per


def _split_lobes(lab, n, body, near_edge, root):
    """Separate thick blobs from the thin stems they share a colour with."""
    out = lab.copy()
    nxt = n + 1
    pad = 4
    for r, sl in enumerate(ndimage.find_objects(lab), start=1):
        if sl is None:
            continue
        y0, y1 = max(sl[0].start - pad, 0), min(sl[0].stop + pad, lab.shape[0])
        x0, x1 = max(sl[1].start - pad, 0), min(sl[1].stop + pad, lab.shape[1])
        mask = lab[y0:y1, x0:x1] == r
        dist = ndimage.distance_transform_edt(np.pad(mask, 1))[1:-1, 1:-1]
        # the stem's half width: the commonest value along the shape's centre lines
        ridge = dist[(dist > 3) & (ndimage.maximum_filter(dist, 3) == dist)]
        if len(ridge) < 30:
            continue
        hist = np.bincount((ridge / 2).astype(int))
        radius = float(np.clip(1.3 * (2 * np.argmax(hist) + 1) + 4, *R_OPEN))
        core = dist > radius
        if not core.any():
            continue
        grown = (ndimage.distance_transform_edt(~core) <= radius) & mask
        thin = mask & ~grown
        lobes, m = ndimage.label(grown)
        if thin.sum() < 0.1 * mask.sum() or (r != body and m < 2):
            continue  # one blob (a leaf with its stalk): leave it whole
        # a thin bit touching a single blob is that blob's tip, not a stem
        tl, tn = ndimage.label(thin)
        if tn:
            touching = [set() for _ in range(tn + 1)]
            for a, b in ((tl[:, :-1], lobes[:, 1:]), (tl[:, 1:], lobes[:, :-1]), (tl[:-1, :], lobes[1:, :]), (tl[1:, :], lobes[:-1, :])):
                pair = (a > 0) & (b > 0)
                for t, l in set(zip(a[pair].tolist(), b[pair].tolist())):
                    touching[t].add(l)
            tarea = np.bincount(tl.ravel(), minlength=tn + 1)
            stems = [t for t in range(1, tn + 1) if len(touching[t]) != 1]
            if not stems:
                stems = [int(np.argmax(tarea[1:])) + 1]
            for t in range(1, tn + 1):
                if t not in stems:
                    lobes[tl == t] = next(iter(touching[t]))
        larea = np.bincount(lobes.ravel(), minlength=m + 1)
        view = out[y0:y1, x0:x1]
        for k in range(1, m + 1):
            lobe = lobes == k
            if larea[k] < MIN_REGION:
                continue
            if r == body:
                rooted = near_edge[y0:y1, x0:x1][lobe].any()
                ry, rx = int(round(root[1])) - y0, int(round(root[0])) - x0
                if 0 <= ry < lobe.shape[0] and 0 <= rx < lobe.shape[1] and lobe[ry, rx]:
                    rooted = True
                if rooted:
                    continue  # the trunk
            view[lobe] = nxt
            nxt += 1
    return out, nxt - 1


class _Sets:
    def __init__(self, n):
        self.p = list(range(n + 1))

    def find(self, a):
        while self.p[a] != a:
            self.p[a] = self.p[self.p[a]]
            a = self.p[a]
        return a

    def join(self, a, b, keep=None):
        a, b = self.find(a), self.find(b)
        if a == b:
            return
        if keep is not None and b == self.find(keep):
            a, b = b, a
        self.p[b] = a


def cut_parts(rgb: np.ndarray, alpha: np.ndarray, near_edge: np.ndarray, root):
    """Returns (body RGBA, [Part...], label map of parts with 0 = body/empty) for one piece.

    near_edge marks the pixels of the piece that lie on the border of the whole
    artwork (a shape running off the canvas is rooted there); root is the piece's
    root point in piece coordinates.
    """
    h, w = alpha.shape
    whole = np.dstack([rgb, alpha])
    lab = _palette_regions(rgb, alpha)
    lab, n = _absorb_small(lab, rgb, MIN_REGION, MIN_FRUIT)
    if n == 0:
        return whole, [], np.zeros((h, w), np.int32)

    # the body: the patch that spans the most of the piece
    spans = [0.0] + [float(np.hypot(s[0].stop - s[0].start, s[1].stop - s[1].start)) for s in ndimage.find_objects(lab)]
    body = int(np.argmax(spans))
    lab, n = _split_lobes(lab, n, body, near_edge, root)

    # glue what is stuck together
    b = _borders(lab)
    per = _perimeters(b, n)
    flat = lab.ravel()
    mean = np.stack([np.bincount(flat, rgb[..., k].ravel(), minlength=n + 1) for k in range(3)], 1) / np.maximum(np.bincount(flat, minlength=n + 1), 1)[:, None]
    warm = mean[:, 0] > mean[:, 1] * 1.04
    sets = _Sets(n)
    for (lo, hi), (count, *_r) in b.items():
        if lo == 0:
            continue
        if body in (lo, hi):
            other = hi if lo == body else lo
            if count >= ENCLOSED * per[other]:
                sets.join(body, other, keep=body)
        elif count >= (FRUIT if warm[lo] and warm[hi] else STUCK) * min(per[lo], per[hi]):
            sets.join(lo, hi)
    # warm patches a few pixels apart are one fruit or one bunch, even with an outline between them
    close, _ = ndimage.label(ndimage.binary_dilation(warm[lab] & (lab > 0), iterations=7))
    first = {}
    for c, r in set(zip(close[lab > 0].tolist(), lab[lab > 0].tolist())):
        if c and warm[r]:
            sets.join(first.setdefault(c, r), r)
    # whatever runs off the artwork is rooted there, and so is whatever stands on the root point
    rooted = set(np.unique(lab[near_edge & (lab > 0)]).tolist())
    ys, xs = np.nonzero(lab)
    nearest = int(np.argmin((xs - root[0]) ** 2 + (ys - root[1]) ** 2))
    if np.hypot(xs[nearest] - root[0], ys[nearest] - root[1]) < 60:
        rooted.add(int(lab[ys[nearest], xs[nearest]]))
    for r in rooted:
        sets.join(body, r, keep=body)

    for _ in range(12):
        group = np.array([sets.find(i) for i in range(n + 1)], np.int32)
        gmap = group[lab]
        gb = _borders(gmap)
        gbody = sets.find(body)
        near = {}
        for (lo, hi), (count, *_r) in gb.items():
            if lo == 0 or count < MIN_CONTACT:
                continue
            near.setdefault(lo, {})[hi] = count
            near.setdefault(hi, {})[lo] = count
        level = {gbody: 0}
        parent = {}
        frontier = [gbody]
        while frontier:
            nxt = []
            for g in frontier:
                for o in near.get(g, {}):
                    if o not in level:
                        level[o] = level[g] + 1
                        nxt.append(o)
            frontier = nxt
        changed = False
        for g in set(group[1:].tolist()):
            if g == gbody:
                continue
            if g not in level:
                sets.join(gbody, g, keep=gbody)  # floats free of the body: stays still
                changed = True
                continue
            ups = {o: c for o, c in near[g].items() if level[o] == level[g] - 1}
            parent[g] = max(ups, key=ups.get)
        if not changed:
            break

    groups = sorted((g for g in set(group[1:].tolist()) if g != gbody), key=lambda g: (level[g], -int((gmap == g).sum())))
    if not groups:
        return whole, [], np.zeros((h, w), np.int32)
    order = np.zeros(int(group.max()) + 1, np.int32)
    for i, g in enumerate(groups):
        order[g] = i + 1
    omap = order[gmap]  # 0 = body or empty, k = k-th part in paint order
    solid = alpha == 255
    index = {g: i for i, g in enumerate(groups)}

    # every patch is one flat colour: the average of the pixels well inside it
    inside = (ndimage.minimum_filter(lab, 7) == ndimage.maximum_filter(lab, 7)) & (lab > 0)
    flat_lab = lab.ravel()
    count_in = np.bincount(flat_lab[inside.ravel()], minlength=n + 1)
    count_all = np.maximum(np.bincount(flat_lab, minlength=n + 1), 1)
    colour = np.zeros((n + 1, 3))
    for k in range(3):
        ch = rgb[..., k].ravel()
        inner_sum = np.bincount(flat_lab[inside.ravel()], ch[inside.ravel()], minlength=n + 1)
        colour[:, k] = np.where(count_in > 0, inner_sum / np.maximum(count_in, 1), np.bincount(flat_lab, ch, minlength=n + 1) / count_all)
    colour = np.rint(colour).astype(np.uint8)

    def tile(mask, o, y0, y1, x0, x1):
        """A part's own pixels plus a rim of its colour under whatever is painted after it."""
        m = mask[y0:y1, x0:x1]
        own = colour[lab[y0:y1, x0:x1]]
        src = rgb[y0:y1, x0:x1]
        sol = solid[y0:y1, x0:x1]
        out = np.zeros((y1 - y0, x1 - x0, 4), np.uint8)
        out[m] = whole[y0:y1, x0:x1][m]
        # where it meets another part its edge is a blend of both colours: give the edge its own colour,
        # or a thin line of the neighbour's colour would travel with it
        other = (omap[y0:y1, x0:x1] != o) & (alpha[y0:y1, x0:x1] > 0)
        off = np.abs(src.astype(np.int16) - own.astype(np.int16)).max(-1) > 14
        edge = m & sol & off & ndimage.binary_dilation(other, iterations=6)
        out[edge, :3] = own[edge]
        dist, (iy, ix) = ndimage.distance_transform_edt(~m, return_indices=True)
        rim = ~m & (dist <= UNDER) & (omap[y0:y1, x0:x1] > o) & sol
        out[rim, :3] = own[iy[rim], ix[rim]]
        out[rim, 3] = 255
        return out

    body_mask = (omap == 0) & (alpha > 0)
    body_img = tile(body_mask, 0, 0, h, 0, w)
    parts = []
    slices = ndimage.find_objects(omap)
    for i, g in enumerate(groups):
        sl = slices[i]
        y0, y1 = max(sl[0].start - UNDER - 2, 0), min(sl[0].stop + UNDER + 2, h)
        x0, x1 = max(sl[1].start - UNDER - 2, 0), min(sl[1].stop + UNDER + 2, w)
        mask = omap == i + 1
        img = tile(mask, i + 1, y0, y1, x0, x1)
        # trim the tile to what it actually holds
        ys, xs = np.nonzero(img[..., 3])
        ty0, ty1, tx0, tx1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
        img = img[ty0:ty1, tx0:tx1]
        up = parent[g]
        count, cx, cy, reach = gb[(min(g, up), max(g, up))]
        top = g
        while level[top] > 1:
            top = parent[top]
        parts.append(Part(
            image=img, x=int(x0 + tx0), y=int(y0 + ty0),
            pivot=(cx, cy), length=max(reach, 6.0),
            area=int(mask[sl].sum()),
            parent=-1 if top == g else index[top],
        ))
    return body_img, parts, omap


def pack(body_w: int, body_h: int, sizes, gutter: int = 8):
    """Places tiles beside and below the body. Returns (width, height, [(x, y)...]); everything on even pixels."""
    even = lambda v: int(v + (v & 1))
    bw, bh = even(body_w), even(body_h)
    total = bw * bh + sum((even(w) + gutter) * (even(h) + gutter) for w, h in sizes)
    widest = max([even(w) for w, _ in sizes], default=0)
    width = even(max(bw, int(np.sqrt(total * 1.12)), widest))
    pos = [None] * len(sizes)
    todo = sorted(range(len(sizes)), key=lambda i: -sizes[i][1])
    # beside the body first, then underneath it
    areas = [(bw + gutter, 0, width, bh), (0, bh + gutter, width, 1 << 30)]
    height = bh
    for ax0, ay0, ax1, ay1 in areas:
        x, y, row = ax0, ay0, 0
        rest = []
        for i in todo:
            tw, th = even(sizes[i][0]), even(sizes[i][1])
            if tw > ax1 - ax0:
                rest.append(i)
                continue
            if x + tw > ax1:
                x, y, row = ax0, y + row + gutter, 0
            if y + th > ay1:
                rest.append(i)
                continue
            pos[i] = (x, y)
            x += tw + gutter
            row = max(row, th)
            height = max(height, y + th)
        todo = rest
    assert not todo, 'tiles left unplaced'
    return width, even(height), pos
