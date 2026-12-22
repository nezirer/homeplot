# Roadmap

Where Homeplot is and where it is going. When you finish an item, move it to "Done" in the same commit.

## Done (v0.1)

- **Guided tour**: 7-step ring-and-popover walkthrough of the main UI (`src/tour.js`), offered once on the first visit and
  restartable from Yardım ("Turu başlat").
- **Help reference**: every help topic has a short rewritten text and a screenshot; three are animated WebP
  (views, dragging a wall, placing furniture). Images live in `assets/help/` (≤ 30 KB each, 640 px).
- **Home model**: walls at real thickness, doors with swing, windows, glazed balcony doors, parapets, rooms with floor
  materials, ceilings (coffers, drops, beams), a made-up sample flat as the default project.
- **Render colours**: GLB / PUFF vertex colours (RGB) are converted to RGBA before path tracing (`rgbaColors`), so light
  upholstery no longer renders black panels (three-gpu-pathtracer 0.0.23 mixed colour item sizes in one buffer).
- **Render framing**: drag, pan, wheel/pinch zoom, arrow keys and a reset button directly on the render studio's preview.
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
- **Fitting-aware wall delete**: deleting a wall that hosts fittings is refused with a count per variant; a selected fitting lists the other variants with one at the same spot.
- **Notes and requests**: pins with photos on plan/3D, catalog requests with sizes and photos, mirrored to `notlar/`
  for agents.
- **Render studio**: camera preview, gallery with download/delete and camera reuse, direct lighting and exposure
  controls, independently adjustable interior lamps, window views and path-traced output with quality presets.
- **Measuring**: measure tool, distances to walls, door swing and passage clearance warnings.
- **Shopping list**: link, price, brand per item; totals by room; CSV; print.
- **Half-height walls**: the lowered-wall cut (one renderer clipping plane) hides trim, windows and fittings above it; the render studio
  now shows full-height walls (its path tracer has no clipping plane) and the cut returns when it closes.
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
- **DXF compatibility**: bare / R12-style files and 3D polylines read; 3DFACE / 3D solids counted and explained (`importNotes`); supported vs unsupported table in `docs/DXF-COMPAT.md`. Still open: real exported samples from each CAD tool.
- **Single-line DXF walls**: opt in to interpreting a wall layer as centre lines with a chosen uniform thickness.
- **Straight DXF hatch boundaries**: closed straight polyline and line-edge HATCH boundaries on wall layers feed paired-wall extraction.

- **Room geometry** — Shaft outlines cut floors and ceilings. Short gaps at the end of partitions can divide
  open plans. Regression tests cover wall intersections, room boundaries and hosted openings.
- **Openings and fittings** — Plan glazing lines, recessed pocket doors, sliding and tilt-and-turn sash positions,
  cross-variant electrical moves and checks for collisions with openings.
- **Editor review** — In-app help, shorter labels, compact wall controls, phone length and angle entry,
  shopping list cards, menu positioning and modal keyboard handling. Checked in desktop and phone Chrome layouts.
- **DXF layers** — Mixed centre-line and paired layers, concentric arcs, curved HATCH boundaries and SOLID/TRACE outlines.

- **AI drawing requests** — Choose the catalog category, runner and model for a request. Saved requests retain
  these choices. Job history distinguishes empty results from filter misses, and settings group the four runners.

- **Project gallery and catalog** — Preview and browse saved renders from each project card. Catalog sections
  fold individually. The batch dialog supports photo drops, named cards, pasted lists and a queue count.
- **Keyboard access to file pickers**: every label around a hidden file input (notes/request photos, Model ekle / içe aktar,
  sky photo) is a focusable button (Enter / Space opens the picker, focus ring); chosen files are announced ("2 fotoğraf seçildi").

- **3D performance** — Large synthetic home profiled (draw calls, triangles, GPU objects, heap), no leaks in rebuild-heavy
  actions. Built-in items merge meshes per material (-20% draw calls in 3D); the sun shadow box fits big plans.
- **Model generation time** — A model drawing job has a two-minute limit (`MODEL_DEADLINE`, env
  `HOMEPLOT_MODEL_DEADLINE`): reviews start only with a quarter of it left and a timeout there keeps the last good build.

- **Failed model jobs** — A failed or cancelled model job card shows the request text and reference photos
  (`GET /api/jobs/<id>/input`).

- **Completed model jobs** — A finished model job card shows the catalog thumbnail of its model; a click opens that
  entry's catalog detail.

- **Usage limits** — The AI panel's usage section lists Codex (when its stream reports `rate_limits`), model-API
  (response rate-limit headers) and Gemini (says it reports nothing) next to Claude. Nothing is probed for them.
- **Ready-made catalog research** — Sources and licences compared in `docs/catalog-sources.md`: CC0 (Poly Haven, Kenney,
  Quaternius) gives about 500-900 models, about 2,000 needs CC-BY (Poly Pizza); ABO is NC, 3D-FRONT/ShapeNet are research-only.
- **Design backup on the server**: a `localhost` tab copies all variants to `projects/<id>/design-backup.json` (3 s after a save, one `.prev` kept); an empty browser never overwrites it and offers "Sunucudaki yedekten geri yükle" (explicit click).

- **Settings** — Every option in Ayarlar has a one-line explanation linked with `aria-describedby`. Gez gained walking
  speed and eye height.

- **Project cards and sample project** — Each card shows the latest four render thumbnails; a click opens the viewer at
  that render. "Örnek daire" can be removed from the list (hidden only, nothing deleted) and restored from the start screen.
- **Structure sidebar**: Yapı elemanları ordered walls, rooms, doors, windows, passages with counts; cards show the
  plan symbol, size and a click / drag hint; the card of the running placing / drawing mode stays highlighted until it ends.

- **Dropdowns and overflow** — Every native select shares one style (chevron, focus ring, disabled) and uses
  Chrome's customizable picker where `appearance: base-select` exists; the variants and file menus match its panel.
  Panels and dialogs were checked from 1280 to 360 px wide and the clipped ones fixed.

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
- DXF import gaps (see `docs/DXF-COMPAT.md`) include 3DFACE / 3D solids (SketchUp), unmatched arc spans, HATCH spline edges, open or malformed boundaries, fill strokes,
  paper space and multi-storey drawings. Convert DWG externally. Centre-line layers share one thickness.
  Keep door swings on a separate layer. Single-line chords under 10 cm are dropped. A line
  running the whole length of a wall within 40 cm of it (shelf, slab edge on the wall layer) is read as part of a
  thicker wall (the same rule keeps insulated sandwich walls whole); a window gap whose only extra line runs past it
  along a face is joined silently (no W). Mirrored (OCS) texts preview rotated, not mirrored.
- Split `src/app.js` (about 2000 lines: scene, walls, items, catalog UI, notes, settings) into modules by topic, e.g.
  `walls.js`, `items.js`, `catalog-ui.js`, `notes.js`, with `app.js` keeping only setup and wiring; parallel changes
  then stop colliding in one file. Shared state goes through a small context object, as `render.js` and `measure.js`
  already do; needs a browser pass of every mode after each step.
- UI polish: keyboard access to file pickers.
- **Catalog import pipeline** — Per `docs/catalog-sources.md`: licence and author fields in `meta`, `tools/catalog-import/`
  scripts (Poly Haven, Kenney, Quaternius CC0 first, then Poly Pizza CC-BY), a downloadable pack outside the main repo,
  an attribution screen, sub-categories.
- Electrical fittings must be moved before their wall can be deleted. Show which variant contains each fitting.

### UI review and follow-up

- [ ] **Dropdowns** — Replace dropdowns across the app with a consistent, keyboard-accessible design. (Image 3)
- [ ] **Layout overflow** — Check for clipped or overflowing panels and controls across viewport sizes, starting with
  the settings dialog. (Image 6)
- [ ] **Completed model jobs** — Show previews of the products each job generated and link to their catalog entries. (Image 1)
- [ ] **Failed model jobs** — Show the reference photos and original drawing request alongside the error and log. (Image 2)
- [ ] **Model generation time** — Bring drawing and review together within 1–2 minutes. Enforce a two-minute maximum
  and report timeouts clearly. The example job was still reviewing its output after six minutes. (Image 4)
- [ ] **Usage limits** — Show Codex, Gemini and API usage or quota alongside Claude where the provider exposes it.
  Explain any gaps in coverage in the panel. (Image 5)
- [ ] **Structure sidebar** — Redesign how users find and place doors, windows, passages, walls and rooms. Rework the
  category hierarchy and cards for click and drag interactions. (Image 7)
- [ ] **Render framing** — Let users make small camera and framing adjustments directly in the render preview. (Image 8)
- [ ] **App-wide redesign** — Use the Impeccable skill to redesign the full UI in a distinct, consistent style. (Image 9)
- [ ] **Project card renders** — Show multiple saved render previews on each project card and keep the gallery accessible
  from there. (Image 10)
- [ ] **Sample project** — Allow users to delete “Örnek daire” from the Projects screen. (Image 11)
- [ ] **Settings** — Expand the available settings and explain what each option controls. (Image 14)
- [ ] **Guided tutorial** — Add a step-by-step walkthrough of the main workflows inside the app. (Image 12)
- [ ] **Help reference** — Keep the existing help topics as a reference. Add screenshots and GIFs, and shorten the copy
  with the Humanizer skill so it reads naturally. (Image 13)
- [ ] **Ready-made catalog** — Research suitable 3D model libraries and redistribution licenses to grow the bundled catalog
  to around 2,000 models. (Image 15)

## Technical risk TODOs

- [ ] **Render lighting and materials** — Diagnose and fix cases where light-colored furniture appears black in the
  render while its studio preview is correct. Reproduce with the white sofa in the supplied framing. In a follow-up
  render, individual upholstery panels on the same sofa still appeared black after all 400 samples completed
  (1600 × 1207 px, 4 min 18 s). (Images 16–17 and follow-up screenshot)
- [ ] **3D performance** — Check GPU frame time on a real GPU (headless swiftshader only gives draw-call, triangle and memory
  counts; see `docs/performance.md`), then decide on merging static wall meshes per material and on the heavy upholstery models.
- [ ] **3D performance** — Profile GPU frame time and memory use on large projects in dollhouse and walk modes.
- [ ] **AI plan generation** — Compare generated plans with their source images to catch visually incorrect layouts that pass structural validation.
- [ ] **DXF compatibility** — Test drawings from different CAD tools and layer conventions, then document unsupported cases and improve import feedback.
- [ ] **Data durability (rest)** — The server backup of the design (done, see Done) does not cover note photos, the sky photo (IndexedDB) or user-added GLB models, and a backup is only written from a `localhost` tab; cover them under the server-side storage work below.
- [ ] **3D performance** — Profile GPU frame time and memory use on large projects in dollhouse and walk modes.
- [ ] **DXF compatibility** — Import real exports from AutoCAD, LibreCAD, QCAD, FreeCAD, ArchiCAD/Revit and SketchUp
  and check them against `docs/DXF-COMPAT.md` (its cases are hand-written fixtures, not real exports).
- [ ] **AI plan generation** — Compare generated plans with their source images to catch visually incorrect layouts that pass structural validation.
- [ ] **Data durability** — Test design recovery after browser storage is cleared and track backup and restore under the server-side storage work below.
- [ ] **Distribution** — Revalidate Windows and Linux startup and packaging on `platform/windows-linux` before advertising support.

## Later (v0.3+)

- [ ] **AI room layout** — Give AI room-level tools to rearrange the existing furniture in a selected room.
- [ ] **AI room concepts** — Furnish an empty room from a style brief using a coordinated set of items and a layout.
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
