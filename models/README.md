# Models (GLB catalog)

Each catalog model drawn from a user request is a small three.js source file that is exported to a GLB.
The app loads `models/models.json` at start and adds every entry to the catalog (thumbnail included).

- Source: `models/src/<id>.mjs`, `<id>` = lowercase ascii and `-` (e.g. `tv-unitesi`).
- Export: `node models/export.mjs <id>` writes `models/<id>.glb` and its `models.json` entry, and warns
  when the built size differs from `meta` by more than 2 cm. The source runs in Node's permission sandbox (Node 22+:
  it can import only three.js and `../../catalog.js` (a fixed specifier that export.mjs maps to `src/catalog.js`), read no other file, write nothing, start no process), and `meta`
  must pass the whitelist in `models/meta.mjs` (cat Salon | Hol | Yatak odası | Mutfak | Banyo, w/d/h 0.01-6 m, …).
- Product defaults: an entry may carry `link` (http/https), `price` (₺) and `brand`; items without their own value use these.
- Check: open `http://localhost:8780/models/preview.html?id=<id>` (front, 3/4 and side views, target vs model size).

## Source file contract

```js
import * as THREE from 'three';
import { B, Cy, SOFT, PUFF, shade, legs, seamsV, DARK, METAL, WHITE, GLASS } from '../../catalog.js';

export const meta = {
  name: 'TV ünitesi', cat: 'Salon',           // cat: Salon | Hol | Yatak odası | Mutfak | Banyo
  w: 1.8, d: 0.4, h: 0.5,                     // metres, from the request (en × derinlik × yükseklik)
  color: '#e8e2d8', wall: true,               // wall: true = backs onto a wall when placed
  req: 3,                                     // request id from notlar/istekler.md (marks it "çizildi"), or omit
};
export function build(g, { w, d, h, color }) { /* add meshes to g */ }
```

- Origin = floor centre, front faces +z, y up, metres. The model must fill exactly w × d × h.
- Primitives: `B(g, w, h, d, x, y, z, color, { r: roughness, m: metalness, op: opacity })` rounded box,
  `SOFT(...)` soft upholstery box, `PUFF(g, w, h, d, x, y, z, color, { puff, round, thin, stripes, pattern })` plump
  cushion / pillow / padded arm (bulging faces, pinched corners; stripes and patterns as crisp vertex colours),
  `Cy(g, rTop, rBottom, h, x, y, z, color, o)` cylinder; any THREE geometry
  via `new THREE.Mesh` also works (lathe for turned legs, extrude for profiles). Only materials and vertex colours, no textures.
- Build from the parametric `w, d, h` so a resized item still looks right.
