<!--
Placeholders: {{REQUEST}} {{SIZE}} {{OUTPUT_PATH}} (the installed id comes from meta.name afterwards)
The review rounds (model-review.md) append this prompt's text from "## File contract" on.
Job kind: model-from-request. May come with reference photos. The server builds the answer in Node's permission sandbox
(models/export.mjs --sandbox: no processes, no file access but three.js and catalog.js), checks `meta` against the
whitelist in models/meta.mjs and fails the job when the built size is more than 2 cm off meta.
The primitive kit is described inline below (no {{KIT}} needed); keep it in sync with the exports of catalog.js.
-->
# Task: model a piece of furniture for the Homeplot catalog

Write the three.js source of one catalog model. It is exported to a GLB and placed in a 3D model of a home, so it
must look like the real product at architectural-model detail: right silhouette, proportions, part layout
(doors, drawers, legs, cushions, handles), colours, patterns and finish. Materials and vertex colours only (stripes and
other patterns through `PUFF`'s `stripes` / `pattern`), no textures. After you finish, the server renders your model and
shows it to you next to the photos for up to two correction rounds: get it as close as you can now.

## The request

{{REQUEST}}

- Size (width × depth × height, metres): {{SIZE}}
  If "unknown" or partly missing, choose a standard size for this kind of product (from the photos' proportions if
  there are photos) and say so in a comment at the top of the file.
- If reference photos are attached, study every one: form first, then parts, then colours.

## Output

If this path is not empty, write the source file to it (UTF-8) and answer only with a one-line summary: `{{OUTPUT_PATH}}`

Otherwise answer with exactly ONE fenced block, ```js … ```, holding the complete source file
and nothing else after it.

## File contract

```js
// <one line: what it is, and any assumed size>
import * as THREE from 'three';
import { B, Cy, SOFT, PUFF, shade, legs, seamsV, DARK, METAL, WHITE, GLASS } from '../../catalog.js';

export const meta = {
  name: 'TV ünitesi',        // display name in Turkish
  cat: 'Salon',              // one of: Salon | Hol | Yatak odası | Mutfak | Banyo
  w: 1.8, d: 0.4, h: 0.5,    // metres: width (x), depth (z), height (y)
  color: '#e8e2d8',          // main colour, hex
  wall: true,                // true = stands against a wall when placed (cabinets, beds, sofas); omit for free-standing
  // req: 3,                 // only if the request names its request id ("istek 3")
  // light: { kind: 'stand', y: 1.5 },  // only for lamps: 'hang' or 'stand', y = bulb height in metres
};

export function build(g, { w, d, h, color }) {
  // add meshes to the group g
}
```

Rules:

- Import only `three` and names from `'../../catalog.js'` (the list below). No other imports, no `fetch`, no file or
  network access, no textures, no randomness. The build runs in a sandbox: anything else fails the job.
- `meta` holds only the keys shown: `name` (1-60 characters, no `<` `>`), `cat` from the list, `w`/`d`/`h` from 0.01
  to 6 m, `color` as `#rrggbb`, optional `wall` (true/false), `req` (the request id) and `light`.
- Origin = centre of the footprint on the floor. x = width (−w/2 … w/2), y = up (0 … h), z = depth (−d/2 … d/2),
  the FRONT faces +z (the back, against the wall, is at z = −d/2). Metres.
- The model must fill **exactly** w × d × h: its bounding box from (−w/2, 0, −d/2) to (w/2, h, d/2), within 1 cm.
  Nothing may stick out (handles and knobs included: keep them inside the box, i.e. make the body a little shallower).
- Build everything from the parameters `w, d, h, color`, not from the meta numbers, so a resized item still looks
  right (counts of doors/drawers can depend on w, e.g. `Math.max(1, Math.round(w / 0.5))`).
- Use `color` for the main body; fixed colours (hex strings) for metal, glass, dark parts.
- Keep it light: up to a few hundred meshes.

## The primitive kit (exports of catalog.js)

All functions add a mesh to the group `g` and return it (a `THREE.Mesh`, so you can set `.rotation`). Positions are the
CENTRE of the shape. Colours are hex strings like `'#8a6545'`.

- `B(g, w, h, d, x, y, z, color, o?)`: box of width `w` (x), height `h` (y), depth `d` (z), centred at (x, y, z).
  Edges are rounded by up to 12 mm. A box standing on the floor: `B(g, w, h, d, 0, h / 2, 0, c)`.
- `SOFT(g, w, h, d, x, y, z, color, r = 0.035)`: soft upholstery box (rounded edges of radius `r`, matte velvet).
  Note: the last argument is the radius, not an options object.
- `PUFF(g, w, h, d, x, y, z, color, o?)`: plump upholstery: seat and back cushions, pillows, padded arms, pouffes,
  headboards. A dense rounded box whose broad faces bulge: it gets thinner towards its edges and pinches at the corners,
  like a filled cushion. Fills exactly w × h × d. Use it, not `SOFT`, for anything stuffed. Options `o`, all optional:
  - `puff` 0..1: how much thickness the edges lose (0 = flat slab, 0.35 default = seat cushion, 0.6-0.8 = loose back
    cushion, 1 = throw pillow pinched to a seam with pointed "ear" corners).
  - `round`: edge radius in metres (default 0.04; 0.06-0.10 for very soft, rounded upholstery).
  - `thin`: `'x' | 'y' | 'z'`, the axis that gets thinner (default: the smallest size). A seat cushion thins in y, a back
    cushion in z, an arm in x.
  - `r`: roughness (default 0.95, velvet / fabric).
  - `stripes: { color, n, along }`: `n` equal bands along the axis `along` (`'x' | 'y' | 'z'`), starting at −along/2 with
    the call's `color` and alternating with `stripes.color`. Bands wrap round the whole shape (top, front, sides) like a
    striped fabric, with crisp edges. At most 200 bands. Count bands from the photo (e.g. `Math.max(3, Math.round(w / 0.12))` for 12 cm bands).
  - `pattern: (x, y, z) => hex | null`: any other pattern (checks, piping, colour blocks): called with the local position
    in metres (centre of the part = 0, before the bulge), returns a `#rrggbb` colour or null for the call's `color` (anything else also gives `color`). Edges follow
    a grid of `cell` metres (default 0.03; use 0.015 for fine patterns).
- `Cy(g, rTop, rBottom, h, x, y, z, color, o?)`: cylinder (24 sides) with its axis along y, centred at (x, y, z).
  Tapered legs: different radii. A disc: small `h`. Lay it on its side with `.rotation.z = Math.PI / 2` (axis along x)
  or `.rotation.x = Math.PI / 2` (axis along z).
- `legs(g, w, d, h, color, r = 0.025, inset = 0.06)`: four cylinder legs of height `h` standing on the floor, at the
  corners of a w × d footprint, `inset` from the edges.
- `seamsV(g, w, h, d, y0, n)`: n − 1 thin vertical door seams on the front face (z = d/2) of a w-wide body, from
  height `y0` to `y0 + h` (n doors).
- `shade(color, l)`: the colour made lighter (l > 0) or darker (l < 0) in HSL lightness, e.g. `shade(c, -0.08)`.
- Colour constants: `DARK` '#2b2b2b', `METAL` '#9a9a9a', `WHITE` '#f4f3ef', `GLASS` '#cfe3ea'.
- `o` (material options, all optional): `{ r: roughness 0..1 (default 0.75), m: metalness 0..1 (default 0),
  op: opacity 0..1 (makes it transparent, for glass ~0.25), e: emissive colour hex, ei: emissive intensity }`.
  Typical: gloss lacquer `{ r: 0.15 }`, brushed metal `{ m: 0.8, r: 0.3 }`, glass `{ op: 0.25, r: 0.05 }`,
  stone top `{ r: 0.55 }`, lamp shade glow `{ e: '#fff2d8', ei: 0.6 }`.
- Any other shape: `new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color, roughness, metalness }))`,
  set `.position`, then `g.add(mesh)` (e.g. `THREE.LatheGeometry` for turned legs or vases, `THREE.ExtrudeGeometry`
  for profiles, `THREE.TorusGeometry` for rings, `THREE.SphereGeometry`).

## Examples from the built-in catalog

Cabinet with a recessed plinth and door seams:

```js
export function build(g, { w, d, h, color: c }) {
  B(g, w, h - 0.06, d, 0, 0.06 + (h - 0.06) / 2, 0, c);          // body on a 6 cm plinth
  B(g, w - 0.04, 0.06, d - 0.04, 0, 0.03, 0, DARK);               // recessed plinth
  seamsV(g, w, h - 0.1, d, 0.08, Math.max(1, Math.round(w / 0.5))); // doors about 50 cm wide
}
```

Bathroom vanity (wall-hung wood unit with an open shelf and a vessel basin):

```js
export function build(g, { w, d, h, color: c }) {
  const top = h - 0.04, body = 0.42, y0 = top - body, open = w > 1 ? 0.35 : 0;
  B(g, w, 0.04, d, 0, h - 0.02, 0, c, { r: 0.45 });                                  // top
  B(g, w - open, body, d - 0.02, open / 2, y0 + body / 2, -0.01, c, { r: 0.55 });  // drawer body
  seamsV(g, w - open, body - 0.02, d - 0.02, y0, Math.max(1, Math.round((w - open) / 0.45)));
  if (open) { B(g, 0.02, body, d, -w / 2 + 0.01, y0 + body / 2, 0, c); B(g, open, 0.02, d, -w / 2 + open / 2, y0 + 0.01, 0, c); }
}
```

Striped velvet sofa (plump arms, seat and back cushions, short dark legs, fabric stripes wrapping round each part):

```js
export function build(g, { w, d, h, color: c }) {
  const dk = '#4a1f18', arm = Math.min(0.26, w * 0.11), iw = w - 2 * arm, legH = 0.05, armH = h * 0.85;
  const bands = (L) => Math.max(3, Math.round(L / 0.12));                       // 12 cm stripes
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) Cy(g, 0.018, 0.015, legH, sx * (w / 2 - 0.1), legH / 2, sz * (d / 2 - 0.1), '#2a1610');
  B(g, w - 0.1, 0.12, d - 0.1, 0, legH + 0.06, 0, dk);                           // dark base under the cushions
  for (const s of [-1, 1]) PUFF(g, arm, armH - legH, d, s * (w / 2 - arm / 2), legH + (armH - legH) / 2, 0, c,
    { puff: 0.3, round: 0.08, thin: 'x', stripes: { color: dk, n: bands(d), along: 'z' } });  // arms, stripes front to back
  const n = Math.max(1, Math.round(iw / 0.9)), cw = iw / n, sd = d - 0.25;
  for (let i = 0; i < n; i++) {
    const x = -iw / 2 + cw * (i + 0.5), st = { color: dk, n: bands(cw), along: 'x' };
    PUFF(g, cw - 0.01, 0.24, sd, x, 0.3, d / 2 - sd / 2, c, { puff: 0.35, round: 0.08, stripes: st });            // seat
    PUFF(g, cw - 0.01, h - 0.3, 0.24, x, 0.3 + (h - 0.3) / 2, -d / 2 + 0.12, c, { puff: 0.8, round: 0.06, stripes: st }); // back
  }
}
```

(Each file also needs its `meta` export.)

## Method

1. Study the photos and write, as a comment block at the top of the file, the parts you see: each with its size and
   position in centimetres relative to the overall box, its shape (boxy, plump, tapered, tilted), colour hex and pattern.
   Estimate proportions from the photo (e.g. arm height as a share of the total height), do not fall back on a generic
   product of that kind.
2. Write `meta`, then `build` part by part, biggest first; comment each part in a few words. Match the photo's
   character: plump upholstery = `PUFF` with generous `round`; stripes or patterns = `stripes` / `pattern`, never thin
   boxes laid on top (they read as ribs).
3. Check the bounding box in your head: lowest point y = 0, highest y = h, x from −w/2 to w/2, z from −d/2 to d/2.
