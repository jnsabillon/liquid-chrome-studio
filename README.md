# Liquid Chrome Studio

A browser tool that turns phrases into inflated, liquid-chrome 3D type. Tune how melted it looks, change the material, lights and refraction, arrange phrases, stars and blobs in 3D, and export PNG, video, or a GLB model.

**Use it:** https://jnsabillon.github.io/liquid-chrome-studio/

It runs entirely in your browser. Scenes, uploaded fonts and images stay in that browser's storage until you save a scene file.

## Run it locally

```bash
python3 scripts/serve.py
```

Then open http://localhost:5192. It needs an internet connection, because three.js and the fonts load from CDNs. Any static file server works too, since `index.html` is a complete page; this one just turns caching off.

## Image layers

**+ Image** (or dropping a PNG or JPEG onto the page) inflates the picture's outline into liquid chrome. The Image section of the inspector controls:

- **Shape:** Cutout uses the image's transparency, or removes the background color when it has none. Full image gives a rounded tile.
- **Image colors:** paints the picture onto the chrome.
- **Candy ↔ Chrome:** chrome tints the reflections with the image colors; candy puts the colors under a clear coat.
- **Relief:** raises the light or dark parts of the picture.

Uploads are downscaled to 1024 px and kept in this browser's IndexedDB. Scene files embed them, so a scene opens anywhere.

## Tests

```bash
node --test
```

This runs the unit tests for the pixel processing in `js/imagecore.js` (Node 18 or later, no dependencies).

## Files

| Path | What it does |
| --- | --- |
| `index.html` | The page: markup and styles |
| `js/main.js` | Scene, layer state, selection and gizmos, autosave, render loop |
| `js/inflate.js` | Text, star, blob or image outline → drips, wobble, melt → Poisson inflation → mesh (with UVs and relief for images) |
| `js/images.js` | Uploaded images: decode, store, and the cached mask, color texture and relief map per layer setting |
| `js/imagecore.js` | Pure pixel processing: transparency check, background removal, color bleeding, relief map, blur |
| `js/db.js` | The tool's IndexedDB (uploaded fonts and images) |
| `js/look.js` | Chrome/glass material with surface flow, light rig presets, glow, glints, grain, sparkles |
| `js/panels.js` | Layers list, Layer and Scene inspector, toolbar, export menu |
| `js/ui.js` | Small control kit (sliders, colors, chips, toggles) |
| `js/fonts.js` | Curated Google Fonts and uploaded fonts |
| `js/export.js` | PNG, video recording, GLB (zipped), scene files |
| `scripts/serve.py` | Local preview server with caching off |
| `scripts/imagecore.test.mjs` | Unit tests for `js/imagecore.js` |

## Updating the live page

GitHub Pages serves the `main` branch as it is (`.nojekyll` turns off Jekyll). Push to `main` and the site updates within a minute or two.

## Gotcha

On Apple GPUs, GLSL `pow(x, y)` returns NaN when `x` is 0 or negative, and a single NaN pixel blacks out the whole post-processing chain. Guard every `pow` base with `max(x, 1e-5)`, or multiply instead.
