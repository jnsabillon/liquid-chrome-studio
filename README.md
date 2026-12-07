# Liquid Chrome Studio

A browser tool that turns phrases into inflated, liquid-chrome 3D type. Tune how melted it looks, change the material, lights and refraction, arrange phrases, stars and blobs in 3D, and export PNG, video, or a GLB model.

Live page (private to you until you share it): https://claude.ai/artifact/WhjLzNunkjumN9XJeSuTNw

## Run it locally

```bash
python3 scripts/serve.py
```

Then open http://localhost:5192. It needs an internet connection, because three.js and the fonts load from CDNs. Downloads use a plain browser download locally; on claude.ai they go through the viewer's save prompt.

## Files

| Path | What it does |
| --- | --- |
| `index.html` | Page markup and styles. Published as-is; claude.ai adds the document head (charset, viewport). |
| `js/main.js` | Scene, layer state, selection and gizmos, autosave, render loop |
| `js/inflate.js` | Text, star or blob outline → drips, wobble, melt → Poisson inflation → mesh |
| `js/look.js` | Chrome/glass material with surface flow, light rig presets, glow, glints, grain, sparkles |
| `js/panels.js` | Layers list, Layer and Scene inspector, toolbar, export menu |
| `js/ui.js` | Small control kit (sliders, colors, chips, toggles) |
| `js/fonts.js` | Curated Google Fonts and uploaded fonts |
| `js/export.js` | PNG, video recording, GLB (zipped), scene files |
| `scripts/serve.py` | Local preview server with caching off |

## Updating the live page

The live page is a claude.ai artifact. After changing files here, ask Claude to republish `index.html` and the `js/` files to the URL above, which keeps the same link.

## Gotcha

On Apple GPUs, GLSL `pow(x, y)` returns NaN when `x` is 0 or negative, and a single NaN pixel blacks out the whole post-processing chain. Guard every `pow` base with `max(x, 1e-5)`, or multiply instead.
