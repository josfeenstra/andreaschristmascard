# Andrea's Christmas card

A Christmas card you can step into. It arrives in an envelope, opens as a card,
the camera walks into the garden while the leaves sway and the plants pass by,
and the message waits at the back.

The illustration is by [Andrea van den Berg](https://bergdesigns.nl/) (Studio
Berg). Nothing in the picture is generated: every plant is a layer of her
drawing, cut out and moved. The illustration and the studio's logo are hers;
please ask her before using them elsewhere. Around her picture there is only a
plain paper envelope, a night sky with snow (dots) and the sounds below.

Live: https://josfeenstra.github.io/andreaschristmascard/

## The pages

| Page | What it is for |
| --- | --- |
| `/` | The card. Reads its words from the link. |
| `/make/` | Card writer: type the words, watch the preview, copy the link, share it or show a QR code. |
| `/studio/` | Scene studio: set each piece's depth, root point, sway and leaf swing. |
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

`tools/extract.py` does four things:

1. **Colour.** The layers are stored in CMYK, but the file's flattened image
   holds the on-screen RGB. Every flat colour visible in the flattened image
   gives an exact CMYK to RGB pair; those are reproduced exactly and everything
   in between follows a smooth fit. The script prints how far the layers,
   stacked back up, are from the flattened image (0.10 / 255 on average).
2. **Pieces.** Each layer is split into its separate shapes. Every piece gets a
   guessed root point: where it meets the edge of the canvas, or its foot.
3. **Parts.** `tools/parts.py` cuts every piece into a body and the leaves,
   fruit and branches that hang on it. The artwork is in flat colours, so a
   leaf is a patch of one colour; stems are told from the blobs on them by
   their width. Each part gets a hinge where it is attached, and a little of
   each part is painted underneath its neighbours so nothing shows through
   when it swings. `art/cache/parts/` gets a picture of every cut.
4. **Images.** Each piece is written as one lossless WebP at half and full
   size: the body in the top left corner, its parts around it.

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
- **Sway** (`src/engine/renderer.ts`). Every part is a small lattice. A vertex
  shader swings each leaf back and forth on its hinge (small leaves quicker and
  further than big ones, each in its own time), carries it along with the
  branch it hangs on, and then leans the whole piece from its root. The wind
  only changes how far things swing. A tap on a plant makes it rustle.
- **The lettering** does not travel: it fades as the journey starts.
- **The banana plant** is a layer the artist had hidden. It is staged at the
  end of the journey, beside the message.

## Sound

Four sounds in `public/audio/`: a whoosh as the envelope arrives, paper as it
opens, one low ping when the card is out, and a loop of low mallets and small drums
(eight bars, 100 bpm) while the camera walks. They are synthesised, with no samples, by
`tools/sounds.ts`, which renders them with a separate synth engine that is not
part of this repository (`SYNTH_DIR` points at it). Browsers only allow sound
after a tap, so the arriving whoosh is heard only where the browser already
permits it. The speaker button mutes everything and remembers that.

`npm run shots` takes screenshots at fixed moments and screen sizes (needs
Chrome and a running dev server).
