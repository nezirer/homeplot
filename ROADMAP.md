# Homeplot roadmap

[Available on main](#available-on-main) · [In progress](#in-progress) · [Next](#next-v02) · [Technical risks](#technical-risks) · [Later](#later-v03)

Checked against `main` at `8c21ea6` on 2 January 2027. A check mark means the work is in
`main`. Release packaging, live provider checks and website deployment are tracked separately.
Move completed tasks here in the same commit as their implementation.

## Available on main

### Documentation and demo

- [x] **Multilingual introduction** — [English](README.md), [Türkçe](README.tr.md),
  [简体中文](README.zh-CN.md) and [Français](README.fr.md), plus the [technical guide](docs/GUIDE.md).
- [x] **Product tour** — A [40-second video](docs/img/homeplot-tour.mp4) and animated preview show
  the design workflow and five matching pairs of 3D views and AI renders. The English labels are for the demo.
  Source ZIPs leave the video file out.
- [x] **Narrated intro**: 35-second Turkish and English videos of the real UI embedded in the READMEs as GitHub attachments.
- [x] **README feature clips**: bed fit check, wall drawing and walk clips plus 3D and shopping list images in all four
  READMEs (`docs/img/readme-*.webp`).
- [x] **README showcase** — Logo, badges, a 3D and AI render opening image, separate links for the two videos, current
  macOS install steps, credits and a [contributing guide](CONTRIBUTING.md), in the same order in all four READMEs.
- [x] **README video playback** — Verified playback in signed-out Chrome on all four published GitHub READMEs.
- [x] **Website draft** — The [landing page source](docs/index.html) and illustrations are in the repository.

### AI workflows and local safeguards

- [x] **Background jobs** — Claude Code, Codex, Gemini via Antigravity and model APIs, with local settings,
  job progress and history. Available actions depend on the selected provider.
- [x] **Floor plan from an image** — Mark known distances to calibrate the image, check for inconsistent
  measurements and validate the generated plan before creating the project.
- [x] **Furniture from a request** — Turn dimensions, photos and a description into a catalog model.
- [x] **Apply notes** — CLI runners edit a copy of the plan. The server validates changes, keeps the
  previous plan and supports undo while the saved result is still current.
- [x] **Local server access** — Host and Origin checks, plus token protection for API access and writes.
- [x] **Generated model builds** — Node permissions, restricted imports, minimal subprocess environments,
  timeouts and output limits. See [the architecture](ARCHITECTURE.md) for the scope of these controls.

### Editor and projects

- [x] **Contextual shortcuts** — The hint bar follows the active tool and selection. Help lists the full shortcuts.
- [x] **Walk height** — Adjust eye level while walking, reset it and duck automatically under low ceilings.
- [x] **Save feedback** — Show pending and failed saves. Retry transient failures automatically and
  stop on revision conflicts so users can review their changes.
- [x] **Guided tour**: 7-step ring-and-popover walkthrough of the main UI (`src/tour.js`), offered once on the first visit and
  restartable from Yardım ("Turu başlat").
- [x] **Help reference**: every help topic has a short rewritten text and a screenshot; three are animated WebP
  (views, dragging a wall, placing furniture). Images live in `assets/help/` (≤ 30 KB each, 640 px).
- [x] **Home model**: walls at real thickness, doors with swing that open and close (plan symbol with arc,
  open angle per door), windows, glazed balcony doors, parapets, rooms with floor
  materials, ceilings (coffers, drops, beams), a made-up sample flat as the default project.
- [x] **Render colours**: GLB / PUFF vertex colours (RGB) are converted to RGBA before path tracing (`rgbaColors`), so light
  upholstery no longer renders black panels (three-gpu-pathtracer 0.0.23 mixed colour item sizes in one buffer).
- [x] **Render framing**: drag, pan, wheel/pinch, keys, on-screen walk / turn / height buttons and reset on the render studio's
  preview; a lens control (18-35 mm presets); daytime Gez renders are metered, and the preview matches their brightness; renders are
  denoised (`denoise.js`).
- [x] **Views**: 2D plan, 3D dollhouse with lowered walls, first-person walk with collisions.
- [x] **Yapı (structure) tool**: move walls (doors, windows, rooms and furniture follow), change thickness, draw walls
  (splits rooms, with their ceiling options and floor choice), add/remove doors and windows (never overlapping, also
  when dragged), rename rooms, shared undo history, safe save to disk with a list of rejected close-time saves.
- [x] **Projects**: several homes, start screen (open, rename, copy, delete), per-project storage.
- [x] **Draw your own walls**: new project "Duvarları kendin çiz" opens in Yapı → Duvar çiz; outer 25 cm / inner 10 cm walls,
  close a chain by clicking its start, typed segment lengths, rooms from the closed regions ("Odaları duvarlardan oluştur"
  adds missing ones in any project).
- [x] **Wall drawing controls**: compact wall-type buttons, live or typed segment length and an optional numeric angle,
  beside the editing tools on desktop and in the Yapı sheet on phones.
- [x] **Rooms by hand**: trace and name multiple room polygons in Yapı without requiring closed walls.
- [x] **Plan glazing**: windows and balcony doors show as wall gaps with glazing lines when unselected.
- [x] **Desktop design flow**: new rectangles open in Yapı; labelled tools, editable wall lengths, room floor and paint controls,
  safe starting position in Gez, and a render framing preview.
- [x] **Openings and editing history**: walls cannot cut through an opening; exact opening offsets, hinge and swing controls;
  structure and design changes undo and redo in chronological order.
- [x] **Measurements and handoff**: saved dimensions, furniture overlap and front clearance, approximate room-to-room passage checks, measured SVG plans,
  printable plan/product/render presentations, and restorable project bundles with variants, photos and model assets.
- [x] **Furniture**: catalog with search and room filters, drag, resize, rotate, duplicate, lock built-ins; GLB pipeline
  (`models/`), user-added `.glb` models, model export/import.
- [x] **Surfaces**: per-face wall paint (plan and 3D), floor per room, CC0 photo textures.
- [x] **Stone surfaces**: five CC0 stone presets for walls and floors, with slab size, grout, vein orientation and
  scale, finish and bookmatching.
- [x] **Opening appearance**: per-opening door and window styles, colour and frame options, plus handle and glass choices.
- [x] **Electrical fittings**: wall-face snapping, height, and per-room counts in Liste for sockets, switches and thermostats.
- [x] **Fitting-aware wall delete**: deleting a wall that hosts fittings is refused with a count per variant; a selected fitting lists the other variants with one at the same spot.
- [x] **Notes and requests**: pins with photos on plan/3D, catalog requests with sizes and photos, mirrored to `notlar/`
  for agents.
- [x] **Render studio**: camera preview, gallery with download/delete and camera reuse, direct lighting and exposure
  controls, independently adjustable interior lamps, window views and path-traced output with quality presets.
- [x] **AI renders from 3D views**: "AI ile fotoğraf" in the render studio (Codex, Gemini or an OpenAI / Gemini image
  API), saved to the gallery with an AI badge and a comparison with its reference. Each angle uses its own scene reference. Live end-to-end verification covers Gemini (agy) only.
- [x] **Measuring**: measure tool, distances to walls, door swing and passage clearance warnings.
- [x] **Shopping list**: link, price, brand per item; totals by room; CSV; print.
- [x] **Half-height walls**: the lowered-wall cut (one renderer clipping plane) hides trim, windows and fittings above it; the render studio
  now shows full-height walls (its path tracer has no clipping plane) and the cut returns when it closes.
- [x] **Design variants**: several designs per home; compare explores two of them together (Plan / 3D / Gez, divider or side
  by side), lists what differs with the price difference, exports a labelled image.
- [x] **View controls**: editing tools dock beside the map controls. The compact Yapı panel opens beside them on desktop
  and as a bottom sheet on phones. The camera menu opens the Render window or downloads a PNG of the current view.
  The Render window uses a blurred backdrop and closes with ✕, Esc or a click outside.
- [x] **Project and design actions**: in-app naming and confirmation dialogs, with keyboard isolation for nested prompts.
  The start-screen catalog includes filters, product details, and bulk AI drawing. Project requests can also be queued together, and AI models can be redrawn using their stored reference photos.
- [x] **Browser review**: exercised projects, the new project dialog, Plan / 3D / Gez, Yapı, catalog, Render, Ayarlar,
  Liste and AI jobs at desktop and phone widths. Repaired camera menu keyboard isolation and panel overlap.
- [x] **AI with Claude Code**: `CLAUDE.md`/`AGENTS.md` rules, `glb` workflow (photos → exact-size 3D model).
- [x] **Platform**: macOS double-click launcher (`Homeplot.command`, finds or installs Python), local HTTP API, live reload,
  manually triggered CI on macOS (Python 3.9 / 3.12) plus a Linux dev check.

### CAD import

- [x] **DXF import**: new project "CAD dosyasından (DXF)": ASCII DXF reader (`dxf.js`), deterministic wall / door / window /
  room extraction (`dxf-plan.js`), preview with layer roles, AI fallback with the raster's exact scale. Extrusion
  (OCS) handled, extra lines near walls (glass, sills, niches) do not break walls, plans pass `checkPlan` in the
  browser before they are written (`plan-geo.js` keeps the validator free of the user's project).
- [x] **DXF compatibility**: bare / R12-style files and 3D polylines read; 3DFACE / 3D solids counted and explained (`importNotes`); supported vs unsupported table in `docs/DXF-COMPAT.md`.
- [x] **Single-line DXF walls**: opt in to interpreting a wall layer as centre lines with a chosen uniform thickness.
- [x] **Straight DXF hatch boundaries**: closed straight polyline and line-edge HATCH boundaries on wall layers feed paired-wall extraction.

### Geometry and interaction

- [x] **Room geometry** — Shaft outlines cut floors and ceilings. Short gaps at the end of partitions can divide
  open plans. Regression tests cover wall intersections, room boundaries and hosted openings.
- [x] **Openings and fittings** — Plan glazing lines, recessed pocket doors, sliding and tilt-and-turn sash positions,
  cross-variant electrical moves and checks for collisions with openings.
- [x] **Editor review** — In-app help, shorter labels, compact wall controls, phone length and angle entry,
  shopping list cards, menu positioning and modal keyboard handling. Checked in desktop and phone Chrome layouts.
- [x] **DXF layers** — Mixed centre-line and paired layers, concentric arcs, curved HATCH boundaries and SOLID/TRACE outlines.

### Catalog, performance and storage

- [x] **AI drawing requests** — Choose the catalog category, runner and model for a request. Saved requests retain
  these choices. Job history distinguishes empty results from filter misses, and settings group the four runners.
- [x] **Project gallery and catalog** — Preview and browse saved renders from each project card. Catalog sections
  fold individually. The batch dialog supports photo drops, named cards, pasted lists and a queue count.
- [x] **Keyboard access to file pickers**: every label around a hidden file input (notes/request photos, Model ekle / içe aktar,
  sky photo) is a focusable button (Enter / Space opens the picker, focus ring); chosen files are announced ("2 fotoğraf seçildi").
- [x] **3D performance** — Large synthetic home profiled (draw calls, triangles, GPU objects, heap), no leaks in rebuild-heavy
  actions. Built-in items merge meshes per material (-20% draw calls in 3D); the sun shadow box fits big plans.
- [x] **Model generation time** — A model drawing job has a two-minute limit (`MODEL_DEADLINE`, env
  `HOMEPLOT_MODEL_DEADLINE`): reviews start only with a quarter of it left and a timeout there keeps the last good build.
  Two drawings run at once, plan and note jobs do not wait for them, CLI runners read no kit source, and a rejected
  plan or model is corrected once before the job fails.
- [x] **AI token use** — Furniture photos are sent at 1200 px, review renders are 1200 × 900, review prompts leave out the
  source and examples the model already has, and the job log shows the tokens of each Claude Code / Codex run.
- [x] **Failed model jobs** — A failed or cancelled model job card shows the request text and reference photos
  (`GET /api/jobs/<id>/input`).
- [x] **Completed model jobs** — A finished model job card shows the catalog thumbnail of its model; a click opens that
  entry's catalog detail.
- [x] **Usage limits** — The AI panel's usage section lists Codex (when its stream reports `rate_limits`), model-API
  (response rate-limit headers) and Gemini (says it reports nothing) next to Claude. Nothing is probed for them.
- [x] **Ready-made catalog research** — Sources and licences compared in `docs/catalog-sources.md`: CC0 (Poly Haven, Kenney,
  Quaternius) gives about 500-900 models, about 2,000 needs CC-BY (Poly Pizza); ABO is NC, 3D-FRONT/ShapeNet are research-only.
- [x] **SQLite storage and recovery**. Connected browsers share designs, variants, photos and user models.
  Includes confirmed legacy import, conditional saves, local recovery and validated daily, manual and safety backups.
- [x] **Unified user data home (`~/.homeplot/`)**. All user data (`homeplot.db`, `assets/`, `projects/` with `renders/` and
  `notlar/`, AI-generated `models/` overlaid over built-in models, `jobs/` and `backups/`) lives in one folder decoupled
  from the app checkout, so updates keep project data separate. Includes single-volume snapshots covering AI
  models and automatic non-destructive migration from legacy per-checkout stores.
- [x] **Settings** — Every option in Ayarlar has a one-line explanation linked with `aria-describedby`. Gez gained walking
  speed and eye height.
- [x] **Project cards and sample project** — Each card shows the latest four render thumbnails; a click opens the viewer at
  that render. "Örnek daire" can be removed from the list (hidden only, nothing deleted) and restored from the start screen.
- [x] **Structure sidebar**: Yapı elemanları ordered walls, rooms, doors, windows, passages with counts; cards show the
  plan symbol, size and a click / drag hint; the card of the running placing / drawing mode stays highlighted until it ends.
- [x] **Dropdowns and overflow** — Every native select shares one style (chevron, focus ring, disabled) and uses
  Chrome's customizable picker where `appearance: base-select` exists; the variants and file menus match its panel.
  Panels and dialogs were checked from 1280 to 360 px wide and the clipped ones fixed.
- [x] Audit cleanup: one Claude limit view, one photo store, shared Codex / Gemini runner with real error reasons, one catalog search rule, Yapı
  drawing only from the cards, data-loss fixes in import, backup, project ids and variants.

## In progress

- [ ] **Editor chat** — Review and merge the work on `nezir-ozellik-sohbet`. Verify project and variant
  isolation, action confirmations and image handling against the current editor.

## Next (v0.2)

- [ ] **English interface** — Connect the saved language preference to translated controls, dialogs,
  hints and error messages. The current editor is in Turkish.
- [ ] **Screenshot gallery** — Capture the furnished sample flat at 2× with the translated UI.
  Include Plan, 3D, Walk, wall drawing, a render and AI settings.
- [ ] **Website** — Update the draft for the current AI providers, add the tour and publish at
  [homeplot.nezirer.com](https://homeplot.nezirer.com). Verify video playback and download links.
  Replace the draft's outdated right-click first-open step, then link the site from the READMEs and the guide.
- [ ] **Shopping list image** — Retake `docs/img/readme-list.webp` with real brands, prices and links for 5-6 products.
- [ ] **First release** — Test a clean macOS install from the v0.1 ZIP and publish the release.
- [ ] **AI render verification** — Run live image jobs with Codex and the OpenAI and Gemini APIs.
  Check the saved reference, gallery comparison and framing across camera angles.
- [ ] DXF import gaps (see `docs/DXF-COMPAT.md`) include 3DFACE / 3D solids (SketchUp), unmatched arc spans, HATCH spline edges, open or malformed boundaries, fill strokes,
  paper space and multi-storey drawings. Convert DWG externally. Centre-line layers share one thickness.
  Keep door swings on a separate layer. Single-line chords under 10 cm are dropped. A line
  running the whole length of a wall within 40 cm of it (shelf, slab edge on the wall layer) is read as part of a
  thicker wall (the same rule keeps insulated sandwich walls whole); a window gap whose only extra line runs past it
  along a face is joined silently (no W). Mirrored (OCS) texts preview rotated, not mirrored.
- [ ] Split `src/app.js` (about 2,800 lines: scene, walls, items, catalog UI, notes, settings) into modules by topic, e.g.
  `walls.js`, `items.js`, `catalog-ui.js`, `notes.js`, with `app.js` keeping only setup and wiring; parallel changes
  then stop colliding in one file. Shared state goes through a small context object, as `render.js` and `measure.js`
  already do; needs a browser pass of every mode after each step.
- [ ] **Catalog import pipeline** — Per `docs/catalog-sources.md`: licence and author fields in `meta`, `tools/catalog-import/`
  scripts (Poly Haven, Kenney, Quaternius CC0 first, then Poly Pizza CC-BY), a downloadable pack outside the main repo,
  an attribution screen, sub-categories.

### UI review and follow-up

- [ ] **App-wide redesign** — Unify the editor, project gallery and dialogs across desktop and phone layouts.

## Technical risks

- [ ] **3D performance** — Check GPU frame time on a real GPU (headless swiftshader only gives draw-call, triangle and memory
  counts; see `docs/performance.md`), then decide on merging static wall meshes per material and on the heavy upholstery models.
- [ ] **AI plan generation** — Compare generated plans with their source images to catch visually incorrect layouts that pass structural validation.
- [ ] **DXF compatibility** — Import real exports from AutoCAD, LibreCAD, QCAD, FreeCAD, ArchiCAD/Revit and SketchUp
  and check them against `docs/DXF-COMPAT.md` (its cases are hand-written fixtures, not real exports).
- [ ] **Distribution** — Revalidate Windows and Linux startup and packaging on `platform/windows-linux` before advertising support.
- [ ] **CI** — Re-enable `push` and `pull_request` triggers in `.github/workflows/test.yml` before the first stable release (currently `workflow_dispatch` only to avoid burning macOS runner minutes).

## Later (v0.3+)

- [ ] **AI room layout** — Give AI room-level tools to rearrange the existing furniture in a selected room.
- [ ] **AI room concepts** — Furnish an empty room from a style brief using a coordinated set of items and a layout.
- [ ] Inspiration map (ilham haritası): an overview of the home where every photo and idea is a pin at its place on the
  plan: what was photographed where (own photos of the flat), which reference image or product inspired a corner
  ("bu köşe şu fotoğraftan"), with source link and note. One screen to browse them all: plan with pins, click = the
  photos and notes of that spot, filter by room / kind (own photo, inspiration, product). Builds on note pins and
  catalog requests, which already carry photos and a place; needs a pin kind, a source field and a gallery view.
- [ ] Texture library: own floor/wall textures (name, real size, maps) and textures from photos.
- [ ] Expand the GLB lamp catalog, expose individual lamp switches in the editor and show window views in normal 3D. Render lighting already recognises lamps.
- [ ] Windows and Linux builds: the branch `platform/windows-linux` (the state before the macOS MVP: `Homeplot.bat`,
  Windows process/port/file handling, CI on all three), to be ported back after the macOS MVP.
- [ ] Packaged builds that need no Python (a macOS `.app`; later the other platforms).
- [ ] **Duplex / multi-floor homes**: support multiple storeys in one project (floor switcher, stairs and stairwell openings between floors, 3D cutaway per floor, and walking between levels).

## Ideas (not planned yet)

- **MCP server**: Homeplot's API as MCP tools, so Claude Desktop, Cursor or any MCP client can read and edit a home.
- **Furniture from a product link**: paste a shop URL, get name, size, price and a model.
- **AI furnishing**: "furnish the living room for 4 people, budget X" → placed items + shopping list.
- **Renovation estimate**: paint litres per wall, flooring m² with waste, skirting length, cost per room.
- **Scan import**: iPhone LiDAR / RoomPlan (USDZ) and other room scans as a plan.
- **Other formats**: Sweet Home 3D import, IFC / glTF export of the whole home.
- **WebXR**: walk the design in a VR headset or AR on a phone.
- **Share**: an interactive read-only viewer link or standalone 3D export. Printable presentations are already available.
- **Checks**: wheelchair turning circles, kitchen work triangle, daylight per room.
- **Model library**: community GLB catalog with sizes and licences.
