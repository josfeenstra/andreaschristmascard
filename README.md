# Andrea's Christmas card

A Christmas card you can step into. It opens as a card, the camera walks into
the garden while the plants sway and pass by, and the message waits at the back.

The illustration is by [Andrea van den Berg](https://bergdesigns.nl/) (Studio
Berg). Nothing in the picture is generated: every plant is a layer of her
drawing, cut out and moved. The illustration is hers; please ask her before
using it elsewhere.

Live: https://josfeenstra.github.io/andreaschristmascard/

## The pages

| Page | What it is for |
| --- | --- |
| `/` | The card. Reads its words from the link. |
| `/make/` | Card writer: type the words, watch the preview, copy the link, share it or show a QR code. |
| `/studio/` | Scene studio: set each piece's depth, root point and wind. |
| `/lab/` | Shape lab: one piece as a box deform, on a fine lattice, and as traced SVG. |

## How a card is stored

It is not stored. The words are packed into the link, after the `#`:

    https://…/#c=1<compressed JSON, base64url>

The part after `#` is never sent to a server, so the site stays static and the
words stay out of server logs. This is packing, not encryption: anyone who has
the link can read the card. The format lives in `src/card/codec.ts`, with tests
in `tests/`.

Because the words are only in the link, chat apps show the same preview picture
for every card.

## Run it

    npm install
    npm run dev        # http://localhost:5173
    npm test           # link format tests
    npm run build      # production build in dist/

Pushing to `main` builds and publishes to GitHub Pages
(`.github/workflows/deploy.yml`).

## From artwork to scene

The layered Procreate export (`art/source/Andrea_art.psd`) is not in the
repository. With it in place:

    python3 -m venv .venv && .venv/bin/pip install -r tools/requirements.txt
    npm run extract                       # PSD -> public/scene/ + src/scene/scene.auto.json
    .venv/bin/python -I tools/trace.py    # SVG tracings for the lab

`tools/extract.py` does three things:

1. **Colour.** The layers are stored in CMYK, but the file's flattened image
   holds the on-screen RGB. Every flat colour visible in the flattened image
   gives an exact CMYK to RGB pair; those are reproduced exactly and everything
   in between follows a smooth fit. The script prints how far the layers,
   stacked back up, are from the flattened image (0.10 / 255 on average).
2. **Pieces.** Each layer is split into its separate shapes. Every piece gets a
   guessed root point: where it meets the edge of the canvas, or its foot.
3. **Images.** Each piece is written as lossless WebP at half and full size.

Layers that are hidden in the artwork (palette swatches, duplicates) are left
out. To bring one in, give its layer or piece `"show": true` in
`src/scene/scene.tune.json` and extract again.

Tuning by hand lives in `src/scene/scene.tune.json` and survives re-extraction.
Edit it in the scene studio (`npm run dev`, then `/studio/`, then Save).

## How it moves

- **Depth** (`src/engine/view.ts`). Every piece sits on its own plane. A plane
  at distance `d`, seen from a camera that has walked `c` forward, is magnified
  by `d / (d - c)`. At `c = 0` everything is at magnification 1: the artwork as
  drawn.
- **Wind** (`src/engine/renderer.ts`). Each piece is a textured rectangle
  divided into a lattice. A vertex shader bends the lattice around the piece's
  root (sway) and adds small travelling ripples (flutter). A 2 × 2 lattice is a
  plain box deform; the card uses a finer one so pieces can curve.
- **The banana plant** is a layer the artist had hidden. It is staged at the
  end of the journey, beside the message.

`npm run shots` takes screenshots at fixed moments and screen sizes (needs
Chrome and a running dev server).
