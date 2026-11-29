<!--
Placeholders: {{REQUEST}} {{SIZE}} {{MODEL_ID}} {{OUTPUT_PATH}}
Job kind: model-from-request. May come with reference photos. The server builds the answer in Node's permission sandbox
(models/export.mjs --sandbox: no processes, no file access but three.js and catalog.js), checks `meta` against the
whitelist in models/meta.mjs and fails the job when the built size is more than 2 cm off meta.
The primitive kit is described inline below (no {{KIT}} needed); keep it in sync with the exports of catalog.js.
-->
# Task: model a piece of furniture for the Homeplot catalog

Write the three.js source of one catalog model. It is exported to a GLB and placed in a 3D model of a home, so it
must look like the real product at architectural-model detail: right silhouette, proportions, part layout
(doors, drawers, legs, cushions, handles), colours and finish. Materials only, no textures.

## The request

{{REQUEST}}

- Size (width × depth × height, metres): {{SIZE}}
  If "unknown" or partly missing, choose a standard size for this kind of product (from the photos' proportions if
  there are photos) and say so in a comment at the top of the file.
- Model id: `{{MODEL_ID}}`
- If reference photos are attached, study every one: form first, then parts, then colours.

## Output

If this path is not empty, write the source file to it (UTF-8) and answer only with a one-line summary: `{{OUTPUT_PATH}}`

Otherwise answer with exactly ONE fenced block, ```js … ```, holding the complete file `models/src/{{MODEL_ID}}.mjs`
and nothing else after it.

## File contract

```js
// <one line: what it is, and any assumed size>
import * as THREE from 'three';
import { B, Cy, SOFT, shade, legs, seamsV, DARK, METAL, WHITE, GLASS } from '../../catalog.js';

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

Sofa (plinth, arms, seat and back cushions per module):

```js
export function build(g, { w, d, h, color: c }) {
  const arm = Math.min(0.26, w * 0.14), iw = w - 2 * arm, soft = shade(c, 0.015);
  B(g, w - 0.08, 0.04, d - 0.08, 0, 0.02, 0, DARK);
  for (const s of [-1, 1]) SOFT(g, arm, h - 0.08, d, s * (w / 2 - arm / 2), 0.04 + (h - 0.08) / 2, 0, c);
  SOFT(g, iw, 0.3, 0.2, 0, 0.19, -d / 2 + 0.1, c);
  const n = Math.max(1, Math.round(iw / 1.1)), cw = iw / n, sd = d - 0.2;
  for (let i = 0; i < n; i++) {
    const x = -iw / 2 + cw * (i + 0.5);
    SOFT(g, cw - 0.012, 0.24, sd, x, 0.16, d / 2 - sd / 2, c);
    SOFT(g, cw - 0.012, 0.17, sd - 0.01, x, 0.365, d / 2 - sd / 2, soft, 0.05);
    SOFT(g, cw - 0.012, h - 0.38, 0.24, x, 0.34 + (h - 0.38) / 2, -d / 2 + 0.12, soft);
  }
}
```

(Each file also needs its `meta` export. This sofa's arms and back stop 4 cm below h: in your file the tallest part must reach exactly h.)

## Method

1. List the parts you see, each with its size and position in centimetres relative to the overall box.
2. Write `meta`, then `build` part by part, biggest first; comment each part in a few words.
3. Check the bounding box in your head: lowest point y = 0, highest y = h, x from −w/2 to w/2, z from −d/2 to d/2.
