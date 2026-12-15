# 3D performance

Hardware-independent costs of a large project. Headless Chrome with SwiftShader says nothing about real GPU frame
time, so this measures counts and leaks, not milliseconds.

## Method

- Project: `node tools/perf-project.mjs` (10 rooms of 5 x 4 m, 54 walls, 21 openings) plus a design of 300 built-in items
  (20 types), fed to `window.ev.load()` on a 127.0.0.1 server. Not committed.
- Headless Chrome driven over CDP (a throwaway script). A temporary debug hook (not shipped) exposed `renderer` and the
  groups. Draw calls / triangles = `renderer.info.render` for one `renderer.render(scene, camera)` call (includes the
  sun shadow pass in 3D and Gez), `renderer.info.memory` for GPU geometries and textures.
- Leaks: each action repeated 6 times (after one warm-up), GC forced, then `renderer.info.memory`, DOM node count and
  `Runtime.getHeapUsage` compared with the baseline.

## Numbers (300 items, 54 walls)

| Mode / quality | Draw calls before | after | Triangles | GPU geometries before | after |
|---|---|---|---|---|---|
| Plan, Gerçekçi | 2600 | 2154 | 321 k | 2091 | 1645 |
| 3D, Gerçekçi | 4443 | 3565 | 627 k | 1838 | 1392 |
| Gez, Gerçekçi | 2466 | 2026 | 320 k | 1855 | 1423 |
| Plan / 3D / Gez, Basit | 1463 / 1123 / 79 | unchanged | 14 k / 13 k / 1.6 k | 1067 / 759 / 118 | unchanged |

Gerçekçi: items are 1437 meshes (310 k triangles, about 1000 each), walls 422 meshes (10 k), ceilings 58, floors 10.
Basit: 300 boxes. Gez culls to the view (79 calls in Basit). Textures stay at 16, shader programs at 24-41.

## Leaks

None found. After repeated low-walls toggles (H), mode switches, `rebuildStructure` (the Yapı path), Basit/Gerçekçi
switches, adding/removing items, floor/paint changes and the render studio, GPU geometries and textures returned to
the baseline and the DOM did not grow. Heap drift: 0.1 MB per cycle for design loads (the undo stack), otherwise
within +-0.3 MB noise. The studio check only toggled the studio; a full path-traced render was not run.

## Fixed

- Built-in items (`buildItem` in Gerçekçi) merge the meshes that share a material, shadow flags and vertex layout into
  one (`mergeItemMeshes`): 1437 to 991 item meshes, draw calls -17 to -20 %. GLB items are left alone. A pixel diff of a
  3D view before and after differs in 0.1 % of the pixels (edge noise).
- The sun's shadow box was a fixed +-11 m, so plans wider than about 22 m lost their far shadows. It now follows the walls'
  box (`fitSunShadow`, also after Yapı edits); the map stays 4096 px.

## Not done / suggestions

- GPU frame time: needs a real GPU. An optional FPS / frame-time readout in Ayarlar -> Genel would let a user report it.
- Walls: 422 meshes for 54 walls (about 8 per wall, 64 materials). Merging per material would save about 350 calls but touches
  picking, Duvar boya faces and colliders, so it was left.
- Items: ~1000 triangles each is high for the upholstery (`PUFF`); a lower segment count or LOD would be the next lever.
- Shadow pass redraws all casters every frame; a static shadow (update only on change) would halve 3D calls.
- GLB-heavy projects were not measured: `models/` has no GLBs in this checkout.
