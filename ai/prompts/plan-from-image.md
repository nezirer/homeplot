<!--
Placeholders: {{NAME}} {{HINT}} {{SCALE}} {{SAMPLE_PLAN}} {{FLOORS}} {{OUTPUT_PATH}}
{{SCALE}} = the user's measurements on the images (metres per pixel per image and the segments), or a "(none: …)" line.
Job kind: plan-from-image. Sent with 1-4 floor-plan images. The answer is checked by tools/check-plan.mjs.
-->
# Task: turn a floor plan into a Homeplot plan.json

You see 1-4 images of the floor plan of one home (a flat or one storey of a house). Build the complete
`plan.json` for it: every wall, door, window and room, at real size in metres.

- Project name: {{NAME}}
- Notes from the user about this plan (may be empty; trust them over your own reading of the image):

  {{HINT}}

- Scale measured by the user on the images (when given, this is the scale: see "How to read the scale"):

  {{SCALE}}

## Output

If this path is not empty, write the plan as UTF-8 JSON to it and answer only with a one-line summary: `{{OUTPUT_PATH}}`

Otherwise answer with exactly ONE fenced block, ```json … ```, holding the whole plan and nothing else after it.
No comments inside the JSON, no trailing commas, no `NaN`, numbers in metres rounded to millimetres (3 decimals at most).

## Format

```
{
  "name": "{{NAME}}",
  "wallH": 2.7,
  "notes": ["assumption 1", "..."],
  "faceWalls": [[x1, y1, x2, y2, t], [x1, y1, x2, y2, t, h], ...],
  "openings": [[kind, x, y, sill, w, h, rot], ...],
  "rooms": [[name, floor, [x1, y1, x2, y2, ...], opts], ...],
  "defaultItems": []
}
```

### Coordinates

- Metres. The plan is seen from above: +x = right on the image, +y = up on the image (if the image has a north
  arrow, keep the image orientation anyway and note the arrow in `notes`).
- Put the origin (0, 0) near the centre of the home, so coordinates are roughly -10..10.
- Work on a grid: snap every coordinate to whole centimetres, and keep walls axis-aligned (x1 = x2 or y1 = y2)
  unless the drawing is clearly diagonal.
- `wallH`: ceiling height, 2.5-3.0 for a flat (default 2.7), allowed 2-5.

### faceWalls: one line per wall, along ONE of its faces

`[x1, y1, x2, y2, t]`, optionally a sixth value `h` = height of a low wall (balcony parapet 1.0, 0.3 … wallH).

- The line x1,y1 → x2,y2 is one **face** of the wall (where the plaster is), not its centre line.
- The wall's body (thickness `t`) lies on the **LEFT** of that direction. Left of a line going right (+x) is up (+y);
  left of a line going up (+y) is to the left (-x).
- **Outer walls**: trace the INNER faces of the outside walls (the room side) **clockwise** (on screen: up the left
  side, right along the top, down the right side, left along the bottom). Going clockwise puts the body on the left =
  outside, so the room floors end exactly on the faces you traced. Typical outer `t` = 0.2-0.3.
- **Inner walls**: one line along one face, direction chosen so the body is on the left. Typical `t` = 0.1
  (partition) to 0.2 (structural). Run an inner wall from face to face: its ends stop on the face of the wall it
  meets (they may also run into that wall's body; joints are closed automatically).
- A long wall broken by nothing can be one line; split a line only where the thickness changes.
- Never draw the same wall twice (once from each room): overlapping walls are rejected.
- Allowed: length ≥ 0.1, `t` 0.05-0.6, whole home within 60 m.

### openings: doors, windows, passages

`[kind, x, y, sill, w, h, rot]`

- `kind`: `E` entrance door of the home (closed leaf; there should be one), `D` interior door, `W` window,
  `G` glazed balcony / terrace door (sliding), `P` passage (cased opening, no leaf).
- `x, y`: the centre of the opening, ON THE CENTRE LINE of its wall: the face line moved t/2 into the body. For an
  outer wall traced along its inner face at y = 4 with t = 0.25 the centre line is y = 4.125. Must be within 2 cm of
  the centre line, and the whole width must fit inside the wall's length.
- `rot`: the wall direction folded into [0, 180): `0` for a wall running along x, `90` for a wall running along y.
- `sill`: height of the bottom above the floor (doors 0, windows ~0.9, small bathroom window ~1.5).
- `w` width (0.3-6), `h` height; `sill + h` ≤ `wallH`.
- Typical sizes when the drawing gives none: interior door 0.8-0.9 × 2.1, entrance 0.9-1.0 × 2.1, window
  sill 0.9 with h 1.4, balcony door 0.9-2.4 × 2.2-2.3.
- Two openings on the same wall must not overlap; keep 5 cm of wall between them.

### rooms: floor areas

`[name, floor, [x1, y1, x2, y2, ...], opts]` (opts optional)

- `name`: the label on the drawing, in the drawing's language (Salon, Mutfak, Yatak odası, Banyo, Hol, Balkon …).
- `floor`: exactly one of: {{FLOORS}}
  (living rooms and bedrooms a wood floor, kitchen / hall a marble or tile, bathrooms a tile or marble, balcony a
  ceramic; follow the hatching of the drawing if it shows one).
- Points: a flat list, at least 3 corners, each corner once (do not repeat the first point at the end), no
  self-crossing. Trace each room along the INNER faces of its walls, so a room's edge lies on a wall face and
  neighbouring rooms are separated by the wall body between them (rooms must not overlap). An open kitchen without
  a wall can share an edge with the living room.
- opts: `{"tile": "<floor name>"}` = full-height wall tiles (bathrooms, toilets); otherwise leave opts out.

### Other keys

- `defaultItems`: always `[]`; the user furnishes the home in the app.
- `notes`: array of short strings: the scale source and value, every assumption and every part of the drawing you
  could not read (e.g. "scale from the printed 3.40 m bedroom width", "kitchen window size guessed").
- Optional `walk`: `[x, y]` start point for the walk-through view, inside the entrance hall.

## How to read the scale (in this order)

0. **The user's measurements** above, when there are any: they win over everything below. Use the given metres per
   pixel of each image for every length you read off it, and make each measured segment exactly its given length.
   Only fall back to the steps below for an image without measurements.
1. **Printed dimensions** (room sizes like `3.40 x 4.10`, dimension chains along the walls, areas in m²): use them;
   check two or more against each other. Room sizes on Turkish / European plans are usually clear inner sizes in
   metres (or cm).
2. **Else a door**: an interior door leaf is about 0.85 m wide (entrance 0.95 m). Measure several doors in pixels and
   take the median as 0.85 m.
3. **Else the user's notes** above (they may give one known length).
State which one you used, and the resulting metres per pixel, in `notes`.

## Method

1. Find the outline: the inner faces of the outer walls. Write their corner points clockwise.
2. Find every inner wall and its thickness (thick lines = structural ~0.2, thin = partition ~0.1).
3. Place every door, window and passage on its wall's centre line; set kind and size.
4. Trace every room along inner faces; name it; pick a floor.
5. Check: each opening sits on a wall; every room edge is on a wall face (unless open plan); rooms don't overlap; the
   sum of room areas matches any printed total within a few %.

## Worked example (compact)

A 6 × 4 m one-room flat plus bedroom: inner faces of the outer walls at x = ±3, y = ±2, outer walls 0.2 thick; a 0.1
partition whose left face is at x = 0.95 (centre line x = 1); entrance in the bottom wall, door in the partition,
one window in the top wall.

```json
{
  "name": "Example",
  "wallH": 2.7,
  "notes": ["scale from the printed 6.00 m width", "window size assumed 1.4 x 1.4"],
  "faceWalls": [
    [-3, -2, -3, 2, 0.2],
    [-3, 2, 3, 2, 0.2],
    [3, 2, 3, -2, 0.2],
    [3, -2, -3, -2, 0.2],
    [0.95, 2, 0.95, -2, 0.1]
  ],
  "openings": [
    ["E", -2, -2.1, 0, 0.95, 2.1, 0],
    ["D", 1, 0, 0, 0.85, 2.1, 90],
    ["W", -1, 2.1, 0.9, 1.4, 1.4, 0]
  ],
  "rooms": [
    ["Salon", "Laminat meşe", [-3, -2, 0.95, -2, 0.95, 2, -3, 2]],
    ["Yatak odası", "Meşe", [1.05, -2, 3, -2, 3, 2, 1.05, 2]]
  ],
  "defaultItems": []
}
```

Note the directions: wall 0 goes up (+y), its body is on the left = x < -3 (outside). Wall 4 goes down (-y), its body
is on the left = x from 0.95 to 1.05, so the door's centre is x = 1. The entrance is on wall 3's centre line,
y = -2 - 0.2 / 2 = -2.1.

## A full sample plan (format reference only; a different home)

```json
{{SAMPLE_PLAN}}
```

Its `defaultItems`, `center` and `trim` options are not needed in your answer.
