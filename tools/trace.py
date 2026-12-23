"""Trace every shown piece into SVG shapes, for the lab page (lab/).

The artwork is flat colour, so each piece becomes a short stack of filled
shapes. Output: public/scene/svg/<id>.svg in the piece's own full-size pixels,
plus public/scene/svg/index.json with sizes for the comparison.

Usage: .venv/bin/python -I tools/trace.py
"""
import io
import json
import os
import re

import vtracer
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'public/scene/svg')
os.makedirs(OUT, exist_ok=True)

scene = json.load(open(os.path.join(ROOT, 'src/scene/scene.auto.json')))
tune = json.load(open(os.path.join(ROOT, 'src/scene/scene.tune.json')))
config = vtracer.Config(
    hierarchical='stacked', mode='spline', filter_speckle=8, color_precision=6,
    layer_difference=12, corner_threshold=60, length_threshold=4.0, splice_threshold=45, path_precision=1,
)

index = {}
for piece in scene['pieces']:
    t = {**tune['layers'].get(str(piece['layer']), {}), **tune['pieces'].get(piece['id'], {})}
    if not t.get('show', piece['shownInArt']):
        continue
    src = os.path.join(ROOT, 'public/scene/2x', piece['id'] + '.webp')
    buf = io.BytesIO()
    img = Image.open(src).convert('RGBA')
    # the tracer wants hard edges: soft, half-transparent rims turn into stair steps
    img.putalpha(img.getchannel('A').point(lambda v: 255 if v >= 128 else 0))
    img.save(buf, 'PNG')
    svg = vtracer.convert_bytes(buf.getvalue(), config, 'png')
    svg = re.sub(r'<\?xml[^>]*\?>\s*', '', svg)
    svg = re.sub(r'<!--.*?-->\s*', '', svg, flags=re.S)
    with open(os.path.join(OUT, piece['id'] + '.svg'), 'w') as f:
        f.write(svg)
    index[piece['id']] = {
        'svg': len(svg.encode()),
        'webp1x': os.path.getsize(os.path.join(ROOT, 'public/scene/1x', piece['id'] + '.webp')),
        'webp2x': os.path.getsize(src),
        'shapes': svg.count('<path'),
    }
    print(f"{piece['id']}: {index[piece['id']]}")

with open(os.path.join(OUT, 'index.json'), 'w') as f:
    json.dump(index, f, indent=1)
tot = lambda k: sum(v[k] for v in index.values())
print(f"total: svg {tot('svg') / 1e6:.2f} MB, webp 1x {tot('webp1x') / 1e6:.2f} MB, webp 2x {tot('webp2x') / 1e6:.2f} MB, shapes {tot('shapes')}")
