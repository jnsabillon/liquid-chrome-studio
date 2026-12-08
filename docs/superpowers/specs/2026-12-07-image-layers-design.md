# Image layers: PNG/JPEG to liquid chrome

Status: draft for review, 2026-12-07

## Goal

Let people upload a PNG or JPEG and get a 3D liquid-chrome asset from it, the same way a phrase becomes inflated type. The image's colors can be kept on the asset while it still reads as chrome, and the details inside the image (lines, faces, lettering) can be raised in 3D.

## What people see

- **Adding an image:** a **+ Image** button sits beside + Text, + Star and + Blob (in the layers panel and in the empty inspector). It opens a file picker for PNG and JPEG. Dropping an image file onto the viewport does the same. The new layer appears facing the camera, like other new layers.
- **Layers list:** image layers show a small thumbnail as their glyph and the file name (without extension) as their name.
- **Inspector, new Image section** (above Liquid):
  - Thumbnail, file name and **Replace image**.
  - **Shape**: `Cutout | Full image`. Cutout uses the image's transparency when it has some; otherwise it removes the background color. Full image inflates the whole picture as a rounded tile.
  - **Background tolerance** (0–100%, default 25%) and **Cut inner background** (toggle, default off). These appear only when Cutout is removing a background color, which happens for images without transparency. Cut inner background also removes enclosed areas that match the background, such as the inside of an "O". By default those enclosed areas stay solid.
  - **Image colors** (Off–100%, default 100%). Off gives plain chrome in the layer's material. 100% paints the image's own colors onto it.
  - **Candy ↔ Chrome** (default 75% chrome; shown when Image colors is on). Full chrome tints the reflections with the image colors: white parts stay mirror chrome and black parts become black chrome. Candy paints the colors under a clear mirror coat, which reads closest to the original image.
  - **Relief** (Off–100%, default 40%) and **Raise** `Light parts | Dark parts` (default Light). Raise appears when Relief is on.
- **Other controls** (Liquid, Material, Placement) work on image layers as they do on text. Wobble, melt and drips bend the picture along with the shape, so colors stay registered to the outline.
- **Starting values for a new image layer:** a lighter liquid (master 20%) so the outline reads accurately, 3 droplets, the Mercury material, and the longest side at 2.4 em with scale 0.75. These are starting points, tuned by eye in the preview.

## Approaches considered

**Getting the colors onto the mesh.**
- *UV texture that follows the liquid warp (chosen).* Keeps full image detail and exports with the GLB.
- *Per-vertex colors.* Needs no texture, but detail is capped by mesh density (about 360 samples across), so it looks blurry.
- *Projecting the texture in the shader.* Needs no UVs, but the colors slide off the outline when the shape wobbles, and the GLB loses them.

**Keeping it chrome-like.** The options were tinted chrome only, candy coat only, or the Candy ↔ Chrome slider between them. The slider was chosen, because the right balance depends on the image and the lighting.

**Relief.**
- *Real geometry from image brightness (chosen).* Reflections bend over the detail, and it holds up in turntables and GLB exports.
- *Normal-map bumps.* Cheaper, but the silhouette stays flat and the GLB would need a normal map.
- *Ridges along color edges.* Gives a piped-outline look regardless of light or dark, but gets busy on photos.

## Architecture

New modules, each with one job:

| Module | Job | Depends on |
| --- | --- | --- |
| `js/imagecore.js` | Pure pixel processing on typed arrays: alpha detection, background keying, tile mask, color bleeding, relief map, average color. No DOM, no three.js. | nothing |
| `js/images.js` | Browser side: decode and downscale uploads, store them in IndexedDB, keep a cache of derived products (mask canvas, color texture, relief map) per image and settings, embed or import images for scene files, prune unused images. | `imagecore.js`, `db.js`, three.js |
| `js/db.js` | Opens the shared IndexedDB (`liquid-chrome-studio`, version 2, stores `fonts` and `images`). `fonts.js` moves to it. | nothing |

Changes to existing modules:

- `inflate.js`: adds an `image` source kind. Its mask is drawn into the raster like the blob, then runs through the same drips, wobble, melt and inflation steps. `warp()` can also return its displacement field. `buildMesh()` optionally writes a `uv` attribute and adds relief height and its gradient to the normals.
- `look.js`: the material gets an image-color mix uniform and replaces three.js's `map_fragment` with a mix between the layer tint and the texture. A new helper applies the image settings: map, mix, metalness and clearcoat.
- `main.js`: adds the `image` layer type to state, defaults, normalize and geometry keys. The build path awaits the image the way it awaits fonts. Image layers get their own droplet material. Also adds add, replace and drop handling, scene-file embedding and importing, and a prune at boot.
- `panels.js`: adds the Image section, thumbnail glyphs and + Image buttons.
- `index.html`: adds the + Image button, a hidden file input, thumbnail and drop-hint styles, and lets the add row fit four buttons.
- `README.md`: a short section on image layers.

Data flow for a build: the layer's settings go to `images.js`, which returns the mask canvas and relief map for those settings (cached). `buildLiquid` turns those into a mesh with UVs and relief. `main.js` then puts the mesh on the layer and gives the material the color texture for that mask.

## Data model

```js
{
  type: 'image',
  image: {
    id: 'im_…',          // IndexedDB key; shared by duplicates
    name: 'party-parrot', // shown in the layers list
    shape: 'cutout',      // 'cutout' | 'full'
    tolerance: 0.25,      // background keying, images without transparency
    innerCut: false,      // also cut enclosed background-colored areas
    colors: 1,            // 0 = off … 1 = full image colors
    chrome: 0.75,         // 0 = candy paint … 1 = tinted chrome
    relief: 0.4,          // 0 = off … 1
    raise: 'light',       // 'light' | 'dark'
  },
  // plus the usual liquid, look, transform, visible
}
```

The geometry key covers id, shape, tolerance, innerCut, relief, raise and the liquid values. Colors and chrome only change the material.

## Processing details

- **Upload:** decode with an `<img>` element, which applies JPEG orientation. Downscale so the longest side is at most 1024 px, using stepped high-quality canvas scaling. Store the result as a PNG blob plus `{name, w, h}`.
- **Transparency check:** the image counts as having transparency if at least 0.5% of its pixels have alpha below 250.
- **Background keying:** take the background color as the per-channel median of the 1-px border. Compute each pixel's RGB distance to it, normalized to 0–1. Tolerance maps 0–1 onto a distance threshold of 0.02–0.5. A flood fill from the border through pixels under the threshold marks the background. Cut inner background also marks every other pixel under the threshold. The mask is 1 minus the background.
- **Full image:** a rounded-rectangle mask with corner radius 10% of the shorter side, antialiased. Any transparent pixels are composited over white, so a transparent PNG reads like a sticker on a card.
- **Color texture:** a push-pull fill gives every pixel outside the mask (mask < 0.5) the color of the nearest inside pixels. Sampling just past the outline, where melt and drips grow the shape, then shows edge colors instead of the background or black. The result is an opaque sRGB `CanvasTexture` with mipmaps and clamp-to-edge.
- **UVs:** each vertex maps to its pre-warp source position: `uv = ((x + dx + 0.5 − ox) / wc, 1 − (y + dy + 0.5 − oy) / hc)` in grid units. Here `(dx, dy)` is the wobble displacement, interpolated along the edge for outline vertices, and `ox, oy, wc, hc` place the image inside the raster.
- **Relief map:** luminance, inverted for Raise Dark parts. It is normalized from the 2nd to the 98th percentile inside the mask, set to 0 outside, and blurred with σ = longest side × (0.003 + 0.01 × melt) px, so more melt also softens relief.
- **Relief height:** `E = relief × 0.14 em × r × smoothstep(0, 0.35 × cap, h₀)`. Here `r` is the relief map sampled at the vertex UV and `h₀` is the inflation height. E is only ever added, so the surface never sinks through the back. It fades out near the outline so the rim stays smooth. Both faces get it, mirrored. Normals add the finite-difference gradient of E.
- **Material:** `diffuse = mix(tint, image, colors)`. `metalness = (1 − glass) × (1 − colors × (1 − chrome))`. `clearcoat = max(look.clearcoat, colors × (1 − chrome))`. The droplet material uses `mix(tint, averageImageColor, colors)` with the same metalness and clearcoat rules, so droplets don't show squashed copies of the image.

## Persistence and export

- **Autosave** (localStorage) stores only each layer's image settings and id. Images live in IndexedDB, so they don't hit the localStorage size limit.
- **Scene files** add `images: { [id]: { name, dataUrl } }` for every referenced image, so a file opens anywhere. Opening a file stores those images in IndexedDB before loading the scene.
- **Prune:** at boot, after the saved scene loads, stored images that no layer references are deleted.
- **GLB:** GLTFExporter embeds the color texture as the base color texture, and the relief is real geometry. Limitation: an Image colors value between Off and 100% exports as full colors, because the tint mix happens in the shader.
- **The live artifact on claude.ai:** file inputs and IndexedDB already work there for fonts. Republishing happens only when asked.

## Errors and edge cases

- **Wrong file type:** the toast says "Choose a PNG or JPEG image."
- **Decode failure:** the toast says "This browser could not read that image."
- **Nothing left after cutout:** the layer stays empty, and the inspector notes "Nothing is left after removing the background. Lower the tolerance or switch Shape to Full image."
- **Image missing from this browser** (storage cleared, or the scene came from elsewhere without its images): the layer renders empty, and the inspector says "This image isn't stored in this browser. Upload it again." with Replace image.
- **IndexedDB unavailable:** the image works for this session, and one toast says it won't be kept after the page closes.
- **Very large photos:** they are downscaled on upload, so build time and memory match a 1024 px image.

## Testing

- **Unit tests** cover the pure `js/imagecore.js` with `node --test` (Node 24, no dependencies), in `scripts/imagecore.test.mjs`:
  - alpha detection;
  - keying with tolerance, flood fill vs. inner cut;
  - the tile mask;
  - bleed, which keeps inside colors and fills outside colors from the nearest inside color;
  - relief normalization and Raise inversion;
  - average color.
- **In the local preview,** using generated test images: a transparent PNG with an outline and inner details, an opaque JPEG logo on white with enclosed white areas, and a photo-like image. Checks:
  - each control;
  - wobble, melt and drips keeping colors registered;
  - droplet colors;
  - duplicate and delete;
  - reload persistence;
  - a scene file round trip;
  - the missing-image state;
  - the GLB containing a texture (by reading its JSON chunk);
  - PNG export;
  - the phone layout;
  - a clean console.

## Out of scope

WebP, GIF and SVG uploads; editing or cropping the image in the tool; AI background removal; a different image on the back face; baking partial Image colors values into the GLB.
