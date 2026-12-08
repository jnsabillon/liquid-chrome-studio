# Image Layers Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upload a PNG or JPEG and get a liquid-chrome 3D layer from it, with optional image colors (Candy ↔ Chrome) and embossed relief, as specified in `docs/superpowers/specs/2026-12-07-image-layers-design.md`.

**Architecture:** A pure pixel module (`js/imagecore.js`) does the masks, color bleeding and relief maps, and is unit-tested in Node. A browser module (`js/images.js`) decodes, stores (IndexedDB through `js/db.js`) and caches the derived products. `inflate.js` gains an `image` source with UVs that follow the wobble warp, plus relief height. `look.js` mixes the texture into the chrome material. `main.js`, `panels.js` and `index.html` wire the new layer type into state, UI, persistence and export.

**Tech Stack:** Vanilla ES modules, three.js r170 (importmap), Canvas 2D, IndexedDB, `node --test` (Node 24) for unit tests. There is no build step. The preview runs with `python3 scripts/serve.py` (port 5192).

---

## File map

| File | Status | Responsibility |
| --- | --- | --- |
| `js/imagecore.js` | create | Pure typed-array processing: `hasTransparency`, `alphaMask`, `borderColor`, `keyBackground`, `tileMask`, `flattenOnWhite`, `shapeMask`, `usesKeying`, `bleedColors`, `reliefMap`, `averageColor`, `gaussBlur` (moved from inflate.js) |
| `scripts/imagecore.test.mjs` | create | Unit tests for the module above |
| `js/db.js` | create | Shared IndexedDB `liquid-chrome-studio` v2 (`fonts`, `images`): `dbPut`, `dbGet`, `dbDelete`, `dbKeys`, `dbEntries` |
| `js/fonts.js` | modify | Use `db.js` instead of its own `openDB` |
| `js/images.js` | create | `isImageFile`, `addImageFile`, `ensureImage`, `peekImage`, `imageSource`, `textureFor`, `accentFor`, `sceneImages`, `importSceneImages`, `pruneImages` |
| `js/inflate.js` | modify | `image` source kind, `warp()` displacement output, `buildMesh()` UVs and relief; import `gaussBlur` from imagecore |
| `js/look.js` | modify | `uImageMix` uniform and `map_fragment` mix; `applyImageLook()` |
| `js/main.js` | modify | `image` type in state, runtime (drop material, status), build path, add/replace/drop, scene file embed/import, prune at boot |
| `js/panels.js` | modify | Image section, thumbnail glyphs, + Image buttons, status note |
| `index.html` | modify | + Image button and file input, 4-button add row, thumbnail/drop-hint/warn-note styles |
| `js/export.js` | modify | GLB layer names for images; white base color on exported image materials |
| `README.md` | modify | Image layers section and test command |

## Task 1: Pure image processing (TDD)

**Files:** create `js/imagecore.js` and `scripts/imagecore.test.mjs`; modify `js/inflate.js` (the blur moves out).

- [ ] **Step 1: Write the failing tests** in `scripts/imagecore.test.mjs`. A helper `img(w, h, fn)` builds RGBA from `fn(i, j) → [r, g, b, a=255]`. Cases:
  - `hasTransparency`: an opaque image gives false. A 2-column transparent strip on 10×10 gives true. 1 transparent pixel in 20×20 (0.25%) gives false.
  - `keyBackground`, on a white image with a black ring and a white center:
    - the flood fill keeps the center (mask 1), the ring is 1, and the corners are 0;
    - with `innerCut` the center is 0;
    - a (240,240,240) pixel beside the border, with the border at 250, is background at tolerance 0.25 but not at tolerance 0.
  - `tileMask(40, 20, 0.1)`: the center is 1, the edge midpoints are 1, and the corner pixel is 0.
  - `flattenOnWhite`: a transparent pixel becomes white, an opaque red pixel stays red, and alpha is 255.
  - `bleedColors`, on 8×1 with red at x 0–1 (mask 1), blue at x 6–7 (mask 1) and the middle at mask 0: x 0–1 stay exactly red, x 6–7 stay blue, x 2 is closer to red than blue, x 5 is closer to blue than red, and every alpha is 255.
  - `reliefMap` (sigma 0):
    - with `raise: 'light'`, white inside the mask gives 1 and black inside gives 0;
    - `raise: 'dark'` inverts that;
    - outside the mask gives 0;
    - an inside region of one flat color gives all zeros.
  - `averageColor`: a mix of 50% grey and 50% pure red has g and b below 100, because it leans toward the vivid color. An empty mask gives [255, 255, 255].
  - `gaussBlur`: the total stays within 1% of the original on a field away from the edges.
  - `shapeMask` / `usesKeying`: `full` gives a tile; `cutout` on a transparent image gives the alpha mask and `usesKeying` false; `cutout` on an opaque image gives keying and `usesKeying` true.
- [ ] **Step 2: Run** `node --test scripts/` and expect FAIL (module not found).
- [ ] **Step 3: Implement** `js/imagecore.js`:
  - border median for the background color;
  - the RGB-distance threshold `0.02 + 0.48·tolerance` (× 441.67);
  - a BFS flood from the border, or a global cut with `innerCut`;
  - an antialiased rounded rect;
  - the push-pull bleed (premultiplied pyramid, bilinear pull, hard weight `mask ≥ 0.5`);
  - the relief map from luma, histogram percentiles 0.5–99.5% inside the mask, `× mask`, then `gaussBlur`;
  - a saturation-weighted average color (`w = 0.05 + sat²`).

  Move `boxSizes`, `blurLine` and `gaussBlur({m, W, H}, sigma)` from `inflate.js` and export `gaussBlur`.
- [ ] **Step 4: Run** `node --test scripts/` and expect PASS.
- [ ] **Step 5:** In `inflate.js`, replace the moved functions with `import { gaussBlur } from './imagecore.js';`.

## Task 2: Shared IndexedDB

**Files:** create `js/db.js`; modify `js/fonts.js:68-111`.

- [ ] `openDB()` caches one connection promise. It opens version 2 and creates the missing `fonts` and `images` stores on upgrade. A 4 s timeout rejects it, and `db.onversionchange` closes the connection.
- [ ] Helpers: `dbPut(store, key, value)` resolves on `tx.oncomplete`; `dbGet`; `dbDelete`; `dbKeys` (`getAllKeys`); `dbEntries` (a cursor returning `[key, value]` pairs).
- [ ] `fonts.js`: `storeFont` becomes `dbPut('fonts', name, buf)` and `restoreFonts` iterates `dbEntries('fonts')`, both still wrapped in try/catch.

## Task 3: Image storage and derived products

**Files:** create `js/images.js`.

- [ ] `isImageFile(f)` accepts `image/png` or `image/jpeg`, or a `.png`/`.jpg`/`.jpeg` name.
- [ ] `addImageFile(file)`:
  - decode through an `<img>` and object URL, then `img.decode()`;
  - downscale in halving steps to a longest side of at most 1024 (`imageSmoothingQuality = 'high'`);
  - encode to a PNG blob and `dbPut('images', id, { blob, name, w, h })`, with id `'im' + time36 + rand36`;
  - build the asset and cache it;
  - return `{ id, name, stored }`.
- [ ] Asset: `{ id, name, w, h, rgba, transparent, thumb, blob, derived: Map }`. `thumb` is a 64 px PNG data URL.
- [ ] `ensureImage(id)` returns a cached promise. It loads from IndexedDB on a miss and resolves to `null` if the image is missing.
- [ ] `peekImage(id)` returns the asset synchronously, or null.
- [ ] Derived products, keyed by mask settings, keep at most 6 per asset (the oldest is dropped and its texture disposed):
  - `mask` comes from `shapeMask`;
  - `maskCanvas` is white with alpha = mask;
  - `texture` is an sRGB `CanvasTexture` of `bleedColors(source, mask)` (the source is `flattenOnWhite(rgba)` for full + transparent), clamped, with anisotropy 8;
  - `accent` is `averageColor` as hex.
- [ ] `imageSource(asset, I, L)` returns `{ kind: 'image', maskCanvas, wEm, hEm, relief, reliefH }`:
  - the longest side is 2.4 em;
  - the relief map is cached per mask key, raise and σ, with σ = `max(1, longest × (0.003 + 0.01·L.melt))`;
  - `reliefH = I.relief × 0.14`.
- [ ] `textureFor(asset, I)` and `accentFor(asset, I)`.
- [ ] `sceneImages(ids)` returns `{ id: { name, dataUrl } }`, and `importSceneImages(map)` stores the images and caches them.
- [ ] `pruneImages(keepIds)` lists the stored keys once and deletes those not kept and not in the memory cache.

## Task 4: Mesh UVs and relief

**Files:** modify `js/inflate.js` (`warp`, `buildMesh`, `buildLiquid`, new `rasterizeImage`).

- [ ] `rasterizeImage(src, D, pads)` draws `maskCanvas` at `(pad·fpx, pad·fpx, wEm·fpx, hEm·fpx)` into the supersampled canvas, then calls `downsample`. It attaches `place = { ox: pad·D, oy: pad·D, wc: wEm·D, hc: hEm·D }`.
- [ ] `warp(f, D, liq, nA, nB, keep)` also returns `dx` and `dy` (`Float32Array`) when `keep` is set.
- [ ] `buildMesh(…, extra)` takes `extra = { place, dx, dy, relief, reliefH }`:
  - `uvAt(x, y, ddx, ddy) = [(x + ddx + 0.5 − ox)/wc, 1 − (y + ddy + 0.5 − oy)/hc]`. Node vertices use `dx[k]` and `dy[k]`; rim vertices interpolate by `t`. UVs are written for front and back.
  - Precompute `E[k] = reliefH · sample(relief, uv) · smooth(0, 0.35·capEm, tanhCap(inflate·√(2u)/D))`.
  - In `nodeVertex`, set `h += E[k]` and adjust the normals: `nx -= q·(E[k+1] − E[k−1])·0.5·D` and `ny -= q·(−(E[k+W] − E[k−W])·0.5·D)`.
  - Set a `uv` attribute when `extra` is present.
- [ ] `buildLiquid` handles `kind: 'image'` with `ext = { w: wEm, h: hEm }`, keeps `place`, `dx` and `dy` across the blur, and passes `extra`.

## Task 5: Image colors on the chrome

**Files:** modify `js/look.js:92-131`.

- [ ] Add `uImageMix` to the uniforms and prepend `uniform float uImageMix;` to the fragment shader. Replace `#include <map_fragment>` with `#ifdef USE_MAP vec4 sampledDiffuseColor = texture2D(map, vMapUv); diffuseColor.rgb = mix(diffuseColor.rgb, sampledDiffuseColor.rgb, uImageMix); #endif`. The cache key becomes `'liquid-flow-2'`.
- [ ] `applyImageLook(mat, look, I, tex, accentHex, isDrop)`:
  - `k = tex ? I.colors : 0`;
  - for the main mesh, `map = k > 0 ? tex : null` (setting `needsUpdate` when that changes) and `uImageMix = k`;
  - for droplets, `color = lerp(tint, accent, k)`;
  - `metalness = (1 − glass)·(1 − k·(1 − chrome))`;
  - `clearcoat = max(look.clearcoat, k·(1 − chrome))`.

## Task 6: The image layer in the app

**Files:** modify `js/main.js`.

- [ ] `makeObject('image')`: `image = { id: '', name: 'Image', shape: 'cutout', tolerance: 0.25, innerCut: false, colors: 1, chrome: 0.75, relief: 0.4, raise: 'light' }`, with liquid master 0.2 (melt 0.17, wobble 0.13, swell 0.12, flow 0.12) and 3 droplets. `normalize` accepts `image` layers that have an id.
- [ ] Runtime gets `dropMat` (image layers), `asset` and `status` ('' | 'missing' | 'empty'). `disposeRuntime` disposes `dropMat`.
- [ ] `geomKey` for images uses `{ id, shape, tolerance, innerCut, relief, raise }`.
- [ ] `runBuild` awaits `ensureImage` for image layers:
  - a missing image gives empty geometry and status `missing`;
  - otherwise it builds from `imageSource`, and a null result gives status `empty`;
  - then it calls `applyMaterial(obj)`, plus `panels.onImageReady(id)` the first time the asset arrives, and `panels.refreshImageStatus()`.
- [ ] `applyMaterial(obj)` wraps `applyLook` and `applyImageLook`. It is used in `syncObject`, `changed('look')` and `applyLookToAll`.
- [ ] `syncDroplets` uses `rt.dropMat || rt.mat`, and the loop also ticks the `dropMat` time.
- [ ] `addObject(type, over)` merges `over`; image layers start at scale 0.75.
- [ ] `addImage(file, replaceId)`:
  - shows the type and decode error toasts;
  - toasts once if the image wasn't stored;
  - adds a new layer or swaps the id and name on the replaced layer.
- [ ] Window `dragover`/`drop` handlers add the first image file, with a `body.dropping` class while dragging.
- [ ] Scene file: `saveSceneFile` embeds `images: await sceneImages(ids)`, and `openSceneFile` calls `importSceneImages(raw.images)` before `normalize`.
- [ ] Boot: after `loadState`, `pruneImages(idsInUse)`.
- [ ] The app API adds `addImage`, `replaceImage`, `imageInfo(obj) → { thumb, keying, status }`.

## Task 7: Inspector and markup

**Files:** modify `js/panels.js` and `index.html`.

- [ ] Add `TYPE_LABEL.image = 'Image'`, `TYPE_GLYPH.image = '▣'`. For a layer with a thumbnail, the glyph gets class `thumb` and a background image. `displayName` uses the image name, truncated.
- [ ] The empty inspector gets "+ Image", and the static `#add-image` button opens `#add-image-input`.
- [ ] Image section:
  - thumbnail and name, with **Replace image** (a hidden input);
  - `#img-status` note (warn);
  - Shape segmented (re-renders on change);
  - Background tolerance and Cut inner background, shown when `keying`;
  - Image colors, which re-renders when it crosses 0 on commit;
  - Candy ↔ Chrome when colors > 0;
  - Relief, which re-renders when it crosses 0;
  - Raise segmented when relief > 0.
- [ ] `onImageReady(id)` re-renders the layers, and the inspector if that layer is selected. `refreshImageStatus()` updates the note text in place.
- [ ] `index.html`:
  - the add row becomes 2×2;
  - add `#add-image` and `#add-image-input` (accept `image/png,image/jpeg,.png,.jpg,.jpeg`);
  - add CSS for `.layer-glyph.thumb`, `.img-row`, `.img-thumb` (checkerboard), `.note.warn`, and the `body.dropping` overlay.

## Task 8: Export and docs

**Files:** modify `js/export.js` (`exportGLB`) and `README.md`.

- [ ] Image groups are named after the image. For an image layer with colors > 0, the exported mesh gets a cloned material with a white base color, so the texture exports as true color.
- [ ] README: add an Image layers section and `node --test scripts/`.

## Task 9: Verify in the preview

- [ ] Run `node --test scripts/` and expect all tests to pass.
- [ ] Reload the preview and check the console is clean.
- [ ] In `preview_eval`, generate test images on a canvas (a transparent PNG sticker with an outline, eyes and lettering; an opaque white JPEG logo with an enclosed white area; a photo-like gradient) and add them through `__lcs.addImage(file)` and a synthetic drop event.
- [ ] Screenshot and check:
  - silhouettes;
  - colors on and off;
  - the Candy ↔ Chrome extremes;
  - relief Light and Dark;
  - keying tolerance and inner cut;
  - wobble and drips keeping colors registered;
  - droplet tint.
- [ ] Tune the defaults by eye (chrome 0.75, relief 0.4, liquid master 0.2, scale 0.75) and update the spec if they change.
- [ ] Reload and check the layers restore from IndexedDB.
- [ ] Scene file: capture the JSON through the download fallback, check `images` is embedded, then re-open it.
- [ ] GLB: capture the zip, read the GLB JSON chunk, and check it has `images`/`textures`.
- [ ] Check the missing-image state (delete it from IndexedDB, then reload), PNG export, and the phone layout.
- [ ] Commit only when the user asks.
