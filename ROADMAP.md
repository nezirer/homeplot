# Roadmap

Where Homeplot is and where it is going. When you finish an item, move it to "Done" in the same commit.

## Done (v0.1)

- **Home model**: walls at real thickness, doors with swing, windows, glazed balcony doors, parapets, rooms with floor
  materials, ceilings (coffers, drops, beams), a made-up sample flat as the default project.
- **Views**: 2D plan, 3D dollhouse with lowered walls, first-person walk with collisions.
- **Yapı (structure) tool**: move walls (doors, windows, rooms and furniture follow), change thickness, draw walls
  (splits rooms, with their ceiling options and floor choice), add/remove doors and windows (never overlapping, also
  when dragged), rename rooms, own undo stack, safe save to disk with a list of rejected close-time saves.
- **Projects**: several homes, start screen (open, rename, copy, delete), per-project storage.
- **Draw your own walls**: new project "Duvarları kendin çiz" opens in Yapı → Duvar çiz; outer 25 cm / inner 10 cm walls,
  close a chain by clicking its start, typed segment lengths, rooms from the closed regions ("Odaları duvarlardan oluştur"
  adds missing ones in any project).
- **Wall drawing controls**: compact wall-type buttons, live or typed segment length and an optional numeric angle,
  beside the editing tools on desktop and in the Yapı sheet on phones.
- **Rooms by hand**: trace and name multiple room polygons in Yapı without requiring closed walls.
- **Plan glazing**: windows and balcony doors show as wall gaps with glazing lines when unselected.
- **Desktop design flow**: new rectangles open in Yapı; labelled tools, editable wall lengths, room floor and paint controls,
  safe starting position in Gez, and a render framing preview.
- **Openings and editing history**: walls cannot cut through an opening; exact opening offsets, hinge and swing controls;
  structure and design changes undo and redo in chronological order.
- **Measurements and handoff**: saved dimensions, furniture overlap and front clearance, approximate room-to-room passage checks, measured SVG plans,
  printable plan/product/render presentations, and restorable project bundles with variants, photos and model assets.
- **Drawing angles**: enter a numeric angle for a wall segment and see its live length.
- **Furniture**: catalog with search and room filters, drag, resize, rotate, duplicate, lock built-ins; GLB pipeline
  (`models/`), user-added `.glb` models, model export/import.
- **Surfaces**: per-face wall paint (plan and 3D), floor per room, CC0 photo textures.
- **Stone surfaces**: five CC0 stone presets for walls and floors, with slab size, grout, vein orientation and
  scale, finish and bookmatching.
- **Opening appearance**: per-opening door and window styles, colour and frame options, plus handle and glass choices.
- **Electrical fittings**: wall-face snapping, height, and per-room counts in Liste for sockets, switches and thermostats.
- **Notes and requests**: pins with photos on plan/3D, catalog requests with sizes and photos, mirrored to `notlar/`
  for agents.
- **Render studio**: path tracing in its own window, gallery, saved viewpoints, real sun from north/date/time, window
  views (4 skies or own photo), evening lights.
- **Measuring**: measure tool, distances to walls, door swing and passage clearance warnings.
- **Shopping list**: link, price, brand per item; totals by room; CSV; print.
- **Design variants**: several designs per home, side-by-side compare.
- **View controls**: editing tools dock beside the map controls. The compact Yapı panel opens beside them on desktop
  and as a bottom sheet on phones. The camera menu opens the Render window or downloads a PNG of the current view.
  The Render window uses a blurred backdrop and closes with ✕, Esc or a click outside.
- **Project and design actions**: in-app naming and confirmation dialogs, with keyboard isolation for nested prompts.
  The start-screen catalog includes filters, product details, and bulk AI drawing. Project requests can also be queued together, and AI models can be redrawn using their stored reference photos.
- **Browser review**: exercised projects, the new project dialog, Plan / 3D / Gez, Yapı, catalog, Render, Ayarlar,
  Liste and AI jobs at desktop and phone widths. Repaired camera menu keyboard isolation and panel overlap.
- **AI with Claude Code**: `CLAUDE.md`/`AGENTS.md` rules, `glb` workflow (photos → exact-size 3D model).
- **Platform**: macOS double-click launcher (`Homeplot.command`, finds or installs Python), local HTTP API, live reload,
  CI on macOS (Python 3.9 / 3.12) plus a Linux dev check.

- **DXF import**: new project "CAD dosyasından (DXF)": ASCII DXF reader (`dxf.js`), deterministic wall / door / window /
  room extraction (`dxf-plan.js`), preview with layer roles, AI fallback with the raster's exact scale. Extrusion
  (OCS) handled, extra lines near walls (glass, sills, niches) do not break walls, plans pass `checkPlan` in the
  browser before they are written (`plan-geo.js` keeps the validator free of the user's project).
- **Single-line DXF walls**: opt in to interpreting a wall layer as centre lines with a chosen uniform thickness.
- **Straight DXF hatch boundaries**: closed straight polyline and line-edge HATCH boundaries on wall layers feed paired-wall extraction.

## In progress

- **AI runners**: jobs API, Claude Code, Codex and Gemini headless runners (subscriptions), model API runner (Anthropic,
  OpenAI-compatible: OpenAI, OpenRouter, Gemini, Ollama), keys on local disk, "Yapay zekâ" settings tab, jobs panel.
- **Plan from a photo**: floor-plan image → validated new project (`tools/check-plan.mjs`, `plan` workflow), with an
  optional scale step: mark known lengths on the image (zoom/pan, touch), consistency check, m/px in the prompt, the
  plan checked against it.
- **Model from a request** and **fix my notes** as one-click jobs.
- **Security**: Host/Origin checks so other web pages cannot write to the local server.
  AI jobs: model sources build only in Node's permission sandbox, Claude Code runs headless in a throwaway folder
  (no shell/web/MCP) and the server validates and installs its one output, minimal subprocess environment.
  The sandboxed child also blocks network, os, process and loader builtins and `process.kill` before the source runs.

## Next (v0.2)

- English interface (i18n), switched by Ayarlar → Arayüz dili; then README screenshots (furnished sample flat, 2x:
  plan, 3D, walk, Yapı drawing, a render, AI settings) and a short demo video.
- GitHub Pages landing page (`docs/`) and a v0.1 release zip.
- DXF import gaps: double-line curved walls (arcs on the wall layer) are not paired; opt-in single-line arcs are approximated by straight chords (chords under 10 cm are dropped; door-swing arcs must use a separate door layer). HATCH paths with bulges, arcs, ellipses or splines, open/malformed boundaries, hatch fill strokes and SOLID entities are not extracted; no multi-storey /
  layout (paper space) handling; DWG only through an external converter. Single centre-line walls require the explicit
  single-line option and one thickness for all selected wall layers; mixed single- and double-line walls are not supported together. A line
  running the whole length of a wall within 40 cm of it (shelf, slab edge on the wall layer) is read as part of a
  thicker wall (the same rule keeps insulated sandwich walls whole); a window gap whose only extra line runs past it
  along a face is joined silently (no W). Mirrored (OCS) texts preview rotated, not mirrored.
- Duvar çiz gaps: rooms with an island wall inside (a shaft) get no hole; no automatic "Oda" for an open-plan region a wall only half closes (trace a room by hand instead).
- Split `src/app.js` (about 2000 lines: scene, walls, items, catalog UI, notes, settings) into modules by topic, e.g.
  `walls.js`, `items.js`, `catalog-ui.js`, `notes.js`, with `app.js` keeping only setup and wiring; parallel changes
  then stop colliding in one file. Shared state goes through a small context object, as `render.js` and `measure.js`
  already do; needs a browser pass of every mode after each step.
- Windows in the plan view: a window or balcony door is invisible in plan mode once it is not selected (parapet and
  lintel cover the gap seen from above), so after placing one it looks as if it was never added. Draw them like doors:
  a gap in the wall with the usual glazing lines.
- Yapı panel position: with the Yapı tool on, its panel (Duvar çiz, Kapı ekle, Pencere ekle, Odaları duvarlardan
  oluştur) opens off to the right of the toolbar instead of centred under it; it should line up with `#tools`.
- Render studio as a modal: today it covers the whole screen; open it as a large centred window over the app with
  the page behind blurred (backdrop blur), close on ✕ / Esc / a click outside.
- Camera button: the bottom-right Render button becomes a camera icon that opens a small menu with two choices:
  Render (the render studio) and Anlık görüntü (the current view as an image, today's Görüntü al in the ⋯ menu).
- Duvar çiz panel UX: the popover under the toolbar (hint line + Dış duvar 25 cm / İç duvar 10 cm / Bitir) is weak:
  off-centre, wide, text-heavy, and covers the top of the plan. Redesign it as a compact bar centred under `#tools`
  (wall type as a segmented control, typed length and the live segment length visible, Bitir / Esc), hints in the
  hint bar only.
- Full UI/UX scan: a detailed pass over every screen and mode (start screen, new project dialog, plan / 3D / Gez,
  Yapı, catalog, render studio, Ayarlar, Liste, AI dock; desktop and phone widths) in a real browser through real UI
  paths, findings ranked by severity, then fixed in small PRs.
- Anti-slop pass: remove generic, templated "AI-made" look and copy across the UI: filler text, redundant labels,
  inconsistent spacing / radii / shadows, decorative noise; one consistent visual language.
- No browser prompt/confirm boxes: the variant menu (Yeni varyant, Yeniden adlandır, Sil) and the start screen
  (Yeniden adlandır, Kopyala, Sil) still use the browser's own "localhost:8780 web sitesinin mesajı" boxes. Replace
  every `prompt`/`confirm` with the app's own modal (`dialogs.js`), same look as the rest.
- Rooms by hand: select a room in the plan and name it, and add the next room yourself; today a room only comes from
  closed walls (Duvar çiz / "Odaları duvarlardan oluştur"), so after one manual room there is no way to add another.
- UI polish: dialogs instead of `prompt`/`confirm`, keyboard access to file pickers, phone layout of Liste.
- Anti-slop pass: remove generic, templated "AI-made" look and copy across the UI: filler text, redundant labels,
  inconsistent spacing / radii / shadows, decorative noise; one consistent visual language.
- Finish opening geometry: model the recessed cavity for pocket doors and refine the moving sashes on sliding
  and tilt-and-turn windows.
- Electrical attachments: support cross-variant wall moves and protect fittings when changing nearby openings.
  Wall deletion currently requires moving its fittings first.
- UI polish: keyboard access to file pickers, phone layout of Liste.
- **How to use (Nasıl kullanılır)**: an in-app info/help section explaining how to get started, switch views, draw/edit walls, place furniture, take renders, and use shortcuts.

## Technical risk TODOs

- [ ] **Geometry** — Add regression cases for complex wall intersections and check wall joins, room boundaries and hosted openings.
- [ ] **3D performance** — Profile GPU frame time and memory use on large projects in dollhouse and walk modes.
- [ ] **AI plan generation** — Compare generated plans with their source images to catch visually incorrect layouts that pass structural validation.
- [ ] **DXF compatibility** — Test drawings from different CAD tools and layer conventions, then document unsupported cases and improve import feedback.
- [ ] **Data durability** — Test design recovery after browser storage is cleared and track backup and restore under the server-side storage work below.
- [ ] **Distribution** — Revalidate Windows and Linux startup and packaging on `platform/windows-linux` before advertising support.

## Later (v0.3+)

- Inspiration map (ilham haritası): an overview of the home where every photo and idea is a pin at its place on the
  plan: what was photographed where (own photos of the flat), which reference image or product inspired a corner
  ("bu köşe şu fotoğraftan"), with source link and note. One screen to browse them all: plan with pins, click = the
  photos and notes of that spot, filter by room / kind (own photo, inspiration, product). Builds on note pins and
  catalog requests, which already carry photos and a place; needs a pin kind, a source field and a gallery view.
- Texture library: own floor/wall textures (name, real size, maps) and textures from photos.
- Server-side storage (SQLite) for designs, photos and user models: one design across browsers, real backups.
- Lamps as GLB models, a per-item light switch, window views in the normal 3D view.
- Live side-by-side variant compare.
- Windows and Linux builds: the branch `platform/windows-linux` (the state before the macOS MVP: `Homeplot.bat`,
  Windows process/port/file handling, CI on all three), to be ported back after the macOS MVP.
- Packaged builds that need no Python (a macOS `.app`; later the other platforms).
- **Duplex / multi-floor homes**: support multiple storeys in one project (floor switcher, stairs and stairwell openings between floors, 3D cutaway per floor, and walking between levels).

## Ideas (not planned yet)

- **MCP server**: Homeplot's API as MCP tools, so Claude Desktop, Cursor or any MCP client can read and edit a home.
- **Furniture from a product link**: paste a shop URL, get name, size, price and a model.
- **AI furnishing**: "furnish the living room for 4 people, budget X" → placed items + shopping list.
- **Renovation estimate**: paint litres per wall, flooring m² with waste, skirting length, cost per room.
- **Scan import**: iPhone LiDAR / RoomPlan (USDZ) and other room scans as a plan.
- **Other formats**: Sweet Home 3D import, IFC / glTF export of the whole home.
- **WebXR**: walk the design in a VR headset or AR on a phone.
- **Share**: a read-only viewer link or a static export of a design.
- **Checks**: wheelchair turning circles, kitchen work triangle, daylight per room.
- **Model library**: community GLB catalog with sizes and licences.
