# Homeplot

`AGENTS.md` is a symlink to this file, so other agents (Codex, Cursor, Copilot) read the same rules. Edit this file only.

Open-source, browser-based three.js app to design a home at its real measurements: plan (1), 3D dollhouse (2),
walk (3). One **project** = one home (`projects/<id>/plan.json`); project `ev` is the default project, shipped as a
made-up sample flat ("Örnek daire") that users replace with their own (Yapı tool, or ask an agent to build it).
No build step: `index.html` + ES modules, three 0.165.0 from jsDelivr via the importmap. The first release supports
**macOS only** (Python 3 standard library server + a browser); agents develop on Linux, so the code stays POSIX and
`npm test` must pass on Linux too, but Linux is not advertised. Windows and Linux support lives on the branch
`platform/windows-linux` (not maintained for now): add no Windows code paths on main. The UI is Turkish for now (i18n is on the roadmap);
code, comments and commits are English.

Architecture and the AI side (Claude Code subscription via workflows, or any model API): `ARCHITECTURE.md`.
HTTP API of the local server: `docs/API.md`. Open work: `ROADMAP.md`: when you finish an item there, update it in
the same commit (remove done items, add new ones).

## Run

- Users double-click `Homeplot.command` (macOS): it finds a Python ≥ 3.9 (PATH, Homebrew, python.org, else Apple's
  `/usr/bin/python3` only when `xcode-select -p` says the Command Line Tools are installed, because the stub would pop
  up their installer; none = it starts `xcode-select --install` and explains) and runs `serve.py 8780 --open`
  (opens the browser on the token link; if Homeplot already runs on the port it only opens the browser, another program
  there = an error); errors keep the window open. Python 3.9+ (checked at start; 3.9 is the Command Line Tools version,
  so no 3.10+ syntax: no `X | Y` types, `match`, parenthesised `with`). Terminal: `python3 serve.py`
  → http://localhost:8780 (no-store cache, live reload, PUT into `notlar/`, project API below; fixed MIME types).
  macOS pitfalls (CI found them): the temp dir is a symlink (`/var` → `/private/var`), so every path given to Node's
  permission model (allow-list AND command line) is a real path; `Server.server_bind` skips HTTPServer's
  `getfqdn()` reverse lookup (30 s on macOS). Agents: start it detached so it outlives the session:
  `(nohup python3 serve.py 8780 >/dev/null 2>&1 &)`.
- **Access token** (docs/API.md → Access token): `/api/*`, every PUT/POST/DELETE and `notlar/` need it (401 otherwise).
  Agents and scripts: header `X-Homeplot-Token: $(cat ~/.homeplot/token)` (`HOMEPLOT_HOME` / `HOMEPLOT_TOKEN` move or set it).
  A browser tab gets it once from `http://127.0.0.1:8780/?t=<token>` (cookie; the server prints the link); a tab without it
  is read-only and shows a banner. Tests: `tests/server.mjs` `startServer()` (temp home + fixed token). Only an allow-list of
  paths is served (no `.git`, `jobs/`, `.claude/`, `tests/`, `ai/`); pages get a CSP: no inline `on*=` handlers, no
  `javascript:` URLs, scripts only from the repo or cdn.jsdelivr.net (inline `<script>` blocks are hashed automatically).
- **Untrusted text never goes into `innerHTML`**: plan/room names, catalog names/categories, DXF texts, job logs, notes.
  Build DOM nodes with `textContent` (or `Object.assign(document.createElement(…), { textContent })`); `innerHTML` only
  for constant markup. Plan and room names are 1-80 characters without `<` `>` or control characters (`valid_plan`,
  `checkPlan`, `cleanName()` in projects.js for UI input and DXF names).
- Live reload: the page polls `GET /__version?p=<id>` (newest mtime of .js/.html/.css/.json/.glb files in the repo root (so `package*.json` too) and in `models/`, plus only that project's `plan.json`, so another project's plan write does not reload it; the start screen and a bare `/__version` take every `projects/*/plan.json`)
  and reloads, except while an input has focus or `window.evHold` is set (a poll answer asked for before the last `evSyncVersion()` is ignored). A change to `serve.py` itself needs a server restart.
- Tests: `npm test` (`tests/run.mjs`: node --test with `EV_PLAN` set; CI runs it on macOS with Apple's
  `/usr/bin/python3`, Python 3.9 and 3.12, plus one Linux dev-environment job, `.github/workflows/test.yml`). `npm i` once for the dev dependency `three` (used by tests' imports
  and `models/export.mjs`).

## Files

Browser modules (every `*.js` named below without a folder) live in `src/`; the repo root keeps only entry files
(`index.html`, `serve.py`, `Homeplot.command`, docs, config). `index.html` loads `src/start.js`; serve.py serves `src/` and
watches it for live reload. Model sources keep importing `'../../catalog.js'`: that specifier is a contract that
`models/export.mjs` maps to `src/catalog.js`.

| File | What |
|---|---|
| `projects/<id>/plan.json` | The home as data: `{ name, wallH, faceWalls, openings, rooms, defaultItems, center?, walk?, north?, notes? }` |
| `plan.js` | Loads the active project's plan (top-level await; Node: always `ev`, a UTF-8 BOM is skipped) and builds `WALLS` (face lines → centre lines), `OPENINGS`, `ROOMS`, `DEFAULT_ITEMS`, `WALL_H`; exports `PROJECT`, `PLAN`, `applyPlan`, and re-exports `plan-geo.js` |
| `plan-geo.js` | Pure plan geometry, no IO (`toCentreLines`, `trimOrphanEnds`, `buildWalls`, `roundPlan`): import it, not `plan.js`, from anything that must not load a project (`tools/check-plan.mjs`, the browser's DXF check) |
| `tools/check-plan.mjs` | Plan validator `checkPlan(plan, { types? })` + CLI. Browser-safe: no static `node:` imports (Node's `fs` is loaded only under Node for the CLI and the catalog item types; `types: null` skips that check) |
| `projects.js` | Pure project helpers (tested in Node): storage keys per project, copy/delete browser data, last opened, `slug`, `blankPlan` |
| `start.js` | Entry module: opens `?p=<id>` (imports `app.js`) or shows the start screen (project cards, new project) |
| `dxf.js` / `dxf-plan.js` / `dxf-ui.js` | DXF import: ASCII DXF reader / wall, opening and room extraction into a plan (both pure, tested in Node) / the start screen's "CAD dosyasından (DXF)" fields (see DXF import) |
| `usermodels.js` | User-added GLB models: validation/fit math (tested in Node) + server API (`/api/models`, lazy `modelMetadata`/`readModel`) and legacy IndexedDB reader (`legacyModels`) |
| `photos-db.js` | Project photo server client (`/api/projects/<id>/photos`, `getPhoto`, `putPhoto`, `allPhotos`) and legacy IndexedDB reader (`legacyPhotos`) |
| `design-storage.js` / `storage-migration.js` / `storage-settings.js` | SQLite design sync (`openDesign`, `saveQueue`, `memoryStore`, recovery journal & import unpacking; `save-status.js` = the texts of the `#designStatus` strip under the header and the retry delays: a failed design or Yapı plan save is retried by itself, never after a 412 conflict) / legacy browser/file import (`offerMigration`, `transfer`) / Ayarlar → Veri ve Yedekleme UI |
| `storage.py` / `storage_backup.py` | Unified user data home (`~/.homeplot/` or `HOMEPLOT_HOME`: `homeplot.db`, content-addressed `assets/`, `projects/`, AI `models/`, `jobs/`, `backups/`), sample `ev` seeding, one-time non-destructive legacy migration, and verified single-volume daily/manual/safety snapshots |
| `reqparse.js` | Pure parser for the catalog-request box (name, `180 × 40 × 50` size, details); tested in Node |
| `catalog.js` | `CATALOG` (built-in models: primitive builders), primitive kit, GLB loading (`loadModels`) |
| `state.js` | Save format `VERSION` and `migrate()` steps (pure, tested in Node) |
| `app.js` | Scene, walls/rooms/items, UI, notes, catalog panel, requests |
| `products.js`, `shoplist.js` | Item product info (`link`, `price`, `brand`; unset → the CATALOG entry's own `link/price/brand`) and the 📋 Liste shopping list (pure logic in `shoplist.js`): brand, unit price (`parsePrice`: `12.500`, `12.500,50`) and link are edited inline in the list for every item of a row; print = its own `@media print` layout (A4, tick boxes, empty columns dropped; `document.title` = PDF name) |
| `variants.js` / `variants-ui.js` | Design variants: storage (pure, tested in Node) / header switcher and the Karşılaştır button |
| `compare.js` / `compare-view.js` / `compare-diff.js` | Karşılaştır overlay (before/after divider or side by side, differences list, image export, Bunu kullan) / its 3D side: a detached scene copy per design (`app.js` `compareHost.scenes`), one shared camera per view mode, drawn with the app's renderer into a 2D canvas per side (AO once the camera rests); the main loop rests meanwhile / what differs between two designs (pure, tested in Node). It never saves; a new group or overlay added to the scene must be in `copyScene`'s `groups` to show in it |
| `app.js` UI chrome | Header (one row from 761 px): 🏠 Projeler, `#brand` = `PLAN.name` (+ the project id chip for any project but `ev`), mode tabs, variants ▾, Geri al / İleri al, Liste, Ayarlar, ⋯ `#fileMenu` (Dışa aktar, İçe aktar, Sıfırla; keyboard menu). Icon+label buttons (`.ib`) drop the label below 1180 px. Overlays in `#view` share one layout: `#edgeTabs` = three tabs on the view's left edge at mid height, `#sideToggle` (sofa icon, "Katalog"), `#structToggle` ("Elemanlar") and `#aiToggle` ("Yapay zekâ"): each opens its own panel (`#tabCat` / `#tabStruct` / `#tabAi`) in the sidebar slot, the open one is dark and a click on it closes the sidebar (`setSide(hide, panel)`, `ev-noside` + `ev-sidetab`); they sit (= the sidebar's right edge when open; same spot when closed, also on the phone), and docked left panels start at 44 px to clear it; `#clearBadge` sits on the left; `#tools` is vertical beside `#mapCtl` on the right (Taşı, Duvar boya, Zemin, Not, Ölç, Yapı; hidden in Gez; Duvar boya in Plan paints the face on the clicked side of the nearest wall, `pickFace` in structure-geo.js, face 4 = right of the centre line, and draws painted faces as strips); `#mapCtl` provides reset view = fit the walls' box into the free area, zoom and labels; panels (`#selPanel`, `#structPanel`, tool popover `#toolOpts` for Duvar boya / Zemin / Ölç) open beside the controls; `#selPanel` moves left (`.left`) when the item is under it; the render studio (`#rpStudio`) is a centred modal with a blurred backdrop; phone (≤ 760 px): panels are a bottom sheet. Hint bar `#hint`: one line of about four key-cap items for mode + tool + selection (`hints.js`, tested; items that do not fit are dropped from the end) and a `?` button to the full list in Yardım; a `flash()` message wraps in full, is the only thing announced to screen readers, then the items return. On a phone only messages and a 4 s peek after a tool switch show. A new shortcut gets a line in `shortcuts()` (and in `hintItems()` if it belongs on the bar). Gez on a touch screen (`pointer: coarse`, or any non-mouse pointer): one finger drags the view to look (no pointer lock), `#walkPad` (▲ ◀ ▼ ▶, held = WASD keys, so speed and ⚙ collisions apply). Gez height `#eyeCtl` (bottom right, beside `#walkPad` on touch): ▲ ▼ held = keys R / F, the live height, "Normal" (G) = back to `ev-eye`; walking keeps the chosen height, clamped between 0.4 m and 10 cm under the ceiling / lintel / drop above (`eye-height.js`, tested; dips under a low spot and comes back); a height set by a saved view stays exact until the user walks or changes it. The Yapı elemanları panel is built by `struct-tab.js` (see Yapı tool). A catalog card clicked/tapped (not dragged) lands on `freeSpot()` near the view centre. Zemin's floor list opens beside the tools. Phone: Katalog closed = the view takes the full height; Ürün listesi is a card list; Ayarlar tabs wrap. A skip link (`#skipTools`, first Tab) jumps to the view tools. Room labels drop their m² line when they would overlap (`declutterLabels`), light in the evening (`body.eve`). |
| `doors.js` / `door-geo.js` | Door leaves: open / close (Gez crosshair + click or `O`, tap, 3D click), animation, floor arc / pure geometry (leaf pose, collision, max angle, plan symbol; tested in Node). See Doors |
| `measure.js` | Ölç tool, wall distances of the selected item, door/passage clearance check (`measure.update()` each frame) |
| `structure.js` / `structure-geo.js` | Yapı tool (plan mode): drag walls / doors / windows, wall thickness, draw / delete a wall, delete an opening; writes `plan.json` via the project API / pure geometry (moveWall, setThickness, moveOpening, addWall, deleteWall, itemsOnWall, snapToWall, pick; tested in Node) |
| `rooms-geo.js` / `structure-draw.js` | Rooms from walls (`roomsFromWalls`, `addMissingRooms`, `roomsAfterDraw`) / Duvar çiz state (closing, outer/inner thickness, typed length); both pure, tested in `tests/rooms-geo.test.mjs` |
| `measure-geo.js` | Pure plan geometry for it (footprints, overlap, zones, snapping, `freeSpot` for a clicked/tapped catalog card: inside one room, clear of walls, items and door zones; tested in Node) |
| `dialogs.js` | File pickers (`filePickers()`: a `<label>` around a hidden `input[type=file]` gets tabindex 0, role button, Enter/Space = `input.click()`, focus ring `label[data-fp]`; every chosen file is announced in a polite `.sr-only` live region; a new picker = label + hidden input, or a drop zone with its own `tabindex` + Enter/Space handler), modal windows (`modals()`: focus in on open, Tab trapped, focus back to the opener on close, driven by `hidden`), shortcut labels (`MOD`, `kbd()`, `data-kbd` / `data-kbd-title`: ⌘ on Apple, Ctrl elsewhere), Turkish form validation messages (`invalid` events, `data-msg-missing`) |
| `hints.js` | Hint bar items per context and the full shortcut list (pure, tested in Node) |
| `help.js` | "Yardım" window: `SECTIONS` = `[title, paragraphs, image?]`, image = `IMG(file, w, h, alt)` from `assets/help/*.webp` (640 px wide, lazy, width/height set, shrinks with the window; three are animated WebP built from CDP screenshots of project `ev`). Static text via `textContent` |
| `tour.js` | Guided tour (`STEPS`, pure `visibleSteps`; tested in Node): ring + popover (role=dialog, Geri / İleri / Bitir, Esc closes, bottom sheet ≤ 760 px) over real UI, steps whose target is hidden are skipped; never writes the design. `offerTour()` (called by start.js after the editor loads) shows a centred welcome `<dialog>` `#tourPrompt` once (`ev-tour-done`); help.js's "Turu başlat" (editor only) starts it any time |
| `render.js` | Render gallery panel (📸): path tracer in its own modal, saved viewpoints (`state.views`), lighting (`state.renderLight`) |
| `sun.js` | Solar azimuth/elevation (NOAA formulas, pure, tested in Node) and the plan-space sun vector |
| `skies.js` / `lamps.js` | Render window views (`SKIES` HDRIs, user photo layout, `state.sky`) / evening lamp detection and bulb points (both pure, tested in Node) |
| `tools/hdri.mjs` | Node-only: Radiance `.hdr` reader and brightest-texel sun angles for `SKIES` entries |
| `models/` | Built-in GLB catalog models in the repo; AI-generated models install into `~/.homeplot/models/` and overlay `models/models.json` and `/models/<id>.glb` |
| `notlar/` | Token-protected HTTP mirror (`/notlar/<file>` for `ev`, `/notlar/<id>/<file>` for other projects) stored on disk inside `~/.homeplot/projects/<id>/notlar/` |

## Projects (one home each)

- URL `?p=<id>` opens a project; `/` opens the last opened one (`ev` if only the old save exists), else the start
  screen; `?projeler` (🏠 Projeler, far left of the header) always shows the start screen. Ids: `^[a-z0-9-]{2,40}$`.
- `plan.json` formats are the old `plan.js` arrays: `faceWalls` `[x1,y1,x2,y2,t,h?]` (wall body on the left of the
  face line), `openings` `[kind,x,y,sill,w,h,rotDeg]`, `rooms` `[name,floor,[x,y,…],opts]`, `defaultItems` (three
  coords). Optional: `center`/`walk` (plan coords; default = walls' bbox centre), `north` (checked by the validators, not read by the app), `notes`.
  `npm test` sets `EV_PLAN=tests/fixtures/ev-plan.json` (read by plan.js in Node), so every test sees a frozen copy of the sample flat and editing `projects/ev` with Yapı never breaks CI. Geometry tests (`plan.test.mjs`, `shoplist.test.mjs`) use that sample's rooms.
- Storage keys (`projects.js` `keys()`; names inside the tab's memory store and of the legacy browser saves, the data itself is in SQLite): `ev` keeps `ev-tasarim-v1`, `ev-variants`, IndexedDB `ev-photos`. Other projects: `ev-p:<id>:tasarim-v1` (+ `:<variant>`), `ev-p:<id>:variants`, IndexedDB `ev-photos:<id>`.
  `ev-projects` = `{ last, opened: { id: ms } }`. Notes/requests/photos mirror into `notlar/` for `ev`, into `notlar/<id>/` for any other project (same file names).
- serve.py: `GET /__projects` → `[{ id, name }]`; `PUT /projects/<id>/plan.json` (required keys checked, 2 MB max,
  atomic write, one row per line); `DELETE /projects/<id>` (refuses `ev`; also removes `notlar/<id>/`); `POST /projects/<new>/copy-from/<src>` copies src's
  renders (images + camera `.json` sidecars) into new on the server (both plans must exist; 403 for target `ev`, 409 if the target
  already has renders, 507 if the disk would drop under 512 MB free; all or nothing via a temp folder). Tested by `tests/serve.test.mjs`
  (spawns serve.py on a free port).
- Start screen: catalog (`catalog-studio.js`, pure search/grouping in `catalog-filter.js`) with built-in, GLB and user models (shared thumbnail renderer `catalog-thumbs.js`): sticky search (`/` focuses it, matches highlighted), source pills, category chips with counts, collapsible sections per category; "Toplu model üret" = one card per model (≤ 4 photos, name, optional category / w × d × h cm / details; dropped photos start one card each; "Listeden yapıştır" turns lines into cards), each queued as a `model-from-request` job; Aç, Yeniden adlandır (rewrites plan.json `name`), Kopyala (asks the copy's name, prefilled "<name> (kopya)", id = `slug` of it; plan, then the server copies design, photos and renders via `copy-from`; the copy's notes mirror is written when a localhost tab opens it), Sil
  (server data + what this browser still holds: `removeData` and the legacy photo IndexedDB). `ev` has no Sil: "Listeden kaldır" only hides it (`homeHidden` in `ev-projects`, `setHomeHidden`; nothing deleted, `/` skips it, "Örnek daireyi geri getir" or opening `?p=ev` restores it). Each card shows the latest 4 render thumbnails; a click opens the viewer at that render. Yeni proje: "Boş dikdörtgen", "Kat planı fotoğrafından" (kind `photo`: an AI
  `plan-from-image` job, see AI jobs), "CAD dosyasından (DXF)" (kind `dxf`, see DXF import) and "Duvarları kendin çiz" (kind `draw`: `drawPlan()` = no walls, openings, rooms or
  items; opens `?p=<id>&ciz`, start.js drops `&ciz` and turns on Yapı → Duvar çiz for the outer walls, `structure.drawOutline()`; clicks on the
  view before that is ready are kept and replayed).
  A plan with no walls works everywhere (app.js `wallBox()` falls back to a 12 × 10 m area; `rebuildStructure` refits it). Header: Ayarlar (`#startSet`), Yeni proje.

## User data: never overwrite it

- **Yapı writes to the server:** the Yapı tool PUTs `projects/<id>/plan.json` from any tab, including http://127.0.0.1.
  Never try it on `ev`; test Yapı only on a copy project (and delete it afterwards).

- **Unified server-side data home (`storage.py`, `storage_backup.py`, `design-storage.js`):** All user data lives under `~/.homeplot/` (overridable via `HOMEPLOT_HOME` or the folder of `HOMEPLOT_CONFIG`), completely decoupled from the app checkout folder: `homeplot.db` (designs, variants, shared notes/requests, photo and user-model metadata), content-addressed `assets/`, `projects/<id>/(plan.json, renders/, notlar/)`, AI-generated `models/` (overlaid on top of the repo's built-in `models/`), `jobs/` and `backups/`. Moving, renaming or upgrading the app folder preserves all data. The repo's `projects/ev/plan.json` is only a read-only sample template seeded into `<home>/projects/ev/` on first start; legacy split checkouts (`<home>/stores/<sha256>/` + checkout `projects/`, `notlar/`, `jobs/` and `ai: true` models) migrate automatically without deleting the originals. An id with stored data but no folder (deleted by hand) counts as taken for new projects (`GET /api/storage/projects`). Every write uses `ETag`/`If-Match` (412 on conflict); unsent edits are journalled locally in `ev-recovery:<scope>:<id>:<uuid>` (`scope` = SHA-256 of `<home>`) and cleared once saved or matched against the server. Automatic daily snapshots (7 kept) and manual/safety snapshots live in `<home>/backups/` (Ayarlar → Veri ve Yedekleme), covering SQLite, referenced assets, projects/renders and AI models on one volume; the user can delete a snapshot there; a failed daily snapshot (retried after 10 minutes) and lost asset files are shown there; a lost or damaged asset is left out of a snapshot with a log line, and a restore never runs without its safety snapshot. `storage-migration.js` imports legacy browser `localStorage`/IndexedDB and `design-backup.json` data on first open without deleting the originals.
- Save format: Homeplot starts at `VERSION` 9 (older saves only existed in the private prototype). Changing defaults or a model's position: bump `VERSION` and add an idempotent migration step that only touches
  what the user has not changed; add a test in `tests/state.test.mjs`. Items whose colour/size the user did not set
  fall back to `CATALOG` values, so catalog edits apply without a migration.
- Never drive the user's own tab or overwrite `ev`'s design on a real server; use a test server (`tests/server.mjs` `startServer()`, temp `HOMEPLOT_HOME`) or a copy project. Only a `localhost` tab writes into `notlar/` (and makes no `notlar/` HEAD requests otherwise), so `127.0.0.1` test tabs can't overwrite the user's mirror.
- `Sıfırla` rebuilds from `DEFAULT_ITEMS` but keeps notes and requests. İçe aktar asks first and keeps them when the file has none (`importDesign`).
- The `notlar.md`/`istekler.md` mirror is written after every save and undo/redo when its text changed; an empty list only
  once that tab knew a non-empty one (a browser without the house's notes never wipes the file).
- Design variants (`variants.js` store, `variants-ui.js` header ▾ menu, `compare.js` Karşılaştır overlay): index `ev-variants` =
  `{ active, prev?, list: [{ id, name }] }`. Variant `main` is the original `ev-tasarim-v1` key; the others live under
  `ev-tasarim-v1:<id>`. No index = only `main`, exactly as before. **Notes and requests belong to the house:** only the
  `ev-tasarim-v1` save holds them; other variants are stored without them and read/write them there. Deleting `main`
  promotes the next variant into `ev-tasarim-v1`. Any other field (views, site, …) is per variant and kept as is.
  Read/write the design through `variants.read()/write()`, never `localStorage` `ev-tasarim-v1` directly.
- Preferences (⚙ Ayarlar, per browser; `#setModal` sits at body level (the start screen opens it too) and is a two-pane window: `role=tablist` categories Görünüm/Düzenleme/Gez/Render/Genel/Yapay zekâ (the AI pane is server-side config, see below, and handles its own "Varsayılanlara dön", which never removes the key), last one in `ev-settab`; each control has `data-def` = default and a `<small id=…Help>` line wired with `aria-describedby` and the pane's "Varsayılanlara dön" sets it and dispatches `change`, so new settings need `data-def`): `ev-settab`, `ev-quality`, `ev-lowwalls` (also `#lowBtn` "Yarım duvar" above Notlar in 3D, key H), `ev-snap` (grid step, m), `ev-livereload`, `ev-clearance` (Geçiş kontrolü),
  `ev-labels` (also the map overlay button), `ev-area`, `ev-pins`, `ev-shadows` (Gerçekçi only), `ev-hint`, `ev-tour-done` (set once the guided tour was answered or finished; no UI), `ev-collide` (Gez), `ev-mouse` (low/normal/high), `ev-speed` (Gez walking factor 0.6/1/1.6), `ev-eye` (Gez normal eye height 1.2-1.8 m; both read at module start into `WALK` in app.js; the live height is changed in Gez by `#eyeCtl`, see UI chrome, and is not stored),
  `ev-lang` (UI language, stored only: no translation yet), `ev-fov` (Gez → Görüş açısı), `ev-pt` (Render: max samples, scale, bounces), plus `ev-noside`
  and `ev-sidetab` from the left-edge tabs (`#sideToggle`, `#structToggle`). New app settings go in the ⚙ modal (`#setModal` in index.html).

## Yapı tool (`structure.js`)

- Sidebar panel **Yapı elemanları** (left-edge tab Yapı) (`struct-tab.js`: `STRUCT_GROUPS` = Duvarlar, Odalar, Kapılar, Pencereler, Balkon ve geçişler (build order), each a collapsible `details` with a count; the card of a running placing / drawing mode is `.on` / `aria-pressed` until `structure.onBusy` reports the mode ended; opening cards carry kind + `dims` (+ optional `style`, opening-style.js, copied into `o[7]` by `addOpening`), wall cards a thickness, room cards call `structure.drawRoom()` / `structure.roomsFromWalls()`): a click turns Yapı on (plan mode) and calls `structure.place(kind, dims)` / `structure.drawWalls(t)`; dropping a card on a wall in the plan calls `structure.dropAt(kind, dims, event)` (`addOpening` rules, flash "Bir duvarın üstüne bırak" off a wall, same undo/save as the buttons); a drop in 3D / Gez or of a wall card only starts the placing / drawing mode on the plan.
- Header tool `data-tool="struct"`, plan mode only (picking it switches to plan; leaving plan switches back to Taşı). Hover highlights, drag a wall
  perpendicular to itself (relative steps of `ev-snap`, Alt = free): endpoints of non-parallel walls touching its body, `rooms` vertices inside its
  body, openings hosted by it, `coffer`/`drop` ceiling edges in its body and items standing within 5 cm of either face (`itemsOnWall`) move along.
  Collinear walls touching it end to end (same line, a face flush: `collinearChain`) move with it as one wall (`moveWalls`, drawn lighter blue);
  Shift held at pointer down = only this wall.
  Drag a door/window along its wall (`moveOpening`: as near the cursor as it fits, 5 cm clear of the wall's other openings via `freeAlong`, so it
  stops at a neighbour or hops past it, never overlaps). A wall drag that shortens a wall (its end rides on the moved wall) slides that wall's
  openings back inside it the same way; Del / Sil (not Backspace) removes the selected wall (with its openings; refused while electrical fittings sit on it in any variant or the default layout: the flash names the count per variant, `fittingsByVariant` in electrical.js; a selected fitting's panel adds "Ayrıca: <variants>" for the same spot elsewhere) or opening and flashes "… silindi · Geri al"; panel edits thickness (far face moves).
  Drawing and adding start only from the Yapı elemanları cards: picking the Yapı tool opens that panel (not saved in `ev-noside`/`ev-sidetab`);
  `#structPanel` shows the running step or the selection and is hidden otherwise.
  "Oda çiz" traces a room by clicking polygon corners and then its first corner; Esc cancels, Alt bypasses grid snap.
  It appends a named room without modifying existing rooms, and the selected room can be renamed. "Duvar çiz": click start, click end (grid step, axis-locked, ends snap onto a crossing wall's centre line; Alt = free), chains until Esc;
  the drawn line is the centre line. Panel: Dış duvar 25 cm / İç duvar 10 cm (outer by default on a plan with no walls, else the
  last pick or inner). After two walls, a click within 30 cm of the chain's start closes it (a new chain starts; after the outer
  outline, with inner walls). Typing digits (cm, `,`/`.` allowed) + Enter draws a segment of that length towards the cursor
  (keydown in capture, so 1/2/3 do not switch modes; Esc clears the number first). Optional numeric angle uses degrees from plan +x toward +y. Rooms (`rooms-geo.js`, `roomsAfterDraw`) after
  every drawn wall: regions the walls close (centre-line graph, dangling walls/bridges pruned, faces inset by half each
  wall's thickness, ≥ 1 m²) that are new and no room holds get "Oda", "Oda 2"… (Laminat meşe); one old room holding several new
  regions (an L-shaped partition) is split (largest keeps it); a room ≈ one new region (≥ 90 %) is moved onto its faces (coffer/drop
  refitted to the face polygon). Same
  undo step as the wall. "Odaları duvarlardan oluştur" (any project) only adds rooms for closed regions without one
  (`addMissingRooms`, < 50 % covered); it never renames, moves or deletes a room. The editor enables `open` for both room operations. A divider at least 0.8 m long can
  span a gap up to 3 m with a virtual edge. `roomHoles` derives isolated wall outlines for floor and ceiling meshes,
  label placement and area calculations. A drawn wall whose ends lie within 20 cm of a room's boundary and that runs inside it splits the
  room (`splitRooms`, non-convex safe): the larger part keeps name/floor/opts, the smaller is appended as "<name> 2" (same floor).
  Options per part, in both split paths (splitRooms and roomsAfterDraw): `partOptions(room, polys, line?)` (polys[0] keeps the room):
  `tile`, `trim`, `tray` copied; `coffer`/`drop` rectangles cut to each part (`clipRect`: exact for an axis-aligned line across the
  rectangle, else the overlap's bounding box; dropped under 0.1 m² or 0.2 m wide); `beam` kept only by a part that still has that side.
  Both return `rooms: [[index, newIndex]]`; `drawTo` copies the design's floor choice (`state.floors`) to each new part in every
  variant (`copyIndexed`, deps `designCopy`, before the commit); undo cuts those keys like any removed room key, redo restores them.
  Deleting the wall does not merge them back (undo does). Click inside a room (no wall/opening there) to select it: the panel renames it.
  Door / window cards: click a wall (preview follows the cursor, Esc = cancel); the opening lands on its centre line as near the
  click as it fits inside the wall, 5 cm clear of the wall's other openings (`addOpening`/`freeAlong`; door sill 0, 90 × 210 cm; window
  sill 90, 120 × 140 cm; rot = wall direction folded into [0, 180)). The selected opening's panel edits kind, width (shifts to fit or is
  refused, `setOpening`), height and sill (sill + height ≤ wall height).
- Edits mutate `PLAN` / `WALLS` / `OPENINGS` / `ROOMS` in place (`plan.js` `applyPlan`), `rebuildStructure()` in app.js rebuilds walls, rooms, ceilings,
  `measure.refresh()`. Saved by `PUT /projects/<id>/plan.json` 400 ms after a change with `If-Match` from the last plan revision. The server compares it under the project lock. Conflicting edits can be downloaded from Yapı. `window.evHold` + `evSyncVersion()` keep live reload from firing.
  Close-time save: hidden/closed with an unconfirmed edit, the tab writes the plan to localStorage `ev-plan-pending:<id>` (`{ tabs: { <tab>: { base,
  hash, t, plan } }, rejected }`, `projects.js`) plus a keepalive PUT if ≤ 60 KB. The next load replays a record only if the server still holds its
  `base` plan (`resolvePending`); otherwise it goes to `rejected` (last 3, never applied). Geri al reverts a replay. The Yapı panel shows a quiet
  "Kaydedilemeyen N değişiklik" link while `rejected` is not empty: the list gives each record's time and "İndir (JSON)" (its plan text as a file);
  "Temizle" (asks first) empties `rejected`. Nothing there ever applies a record.
- Item lock (`isLocked` in app.js): `item.lock ?? !!item.fitted`. Every item has the panel's padlock button and the `L` key (not in Gez); locked = no move, nudge, rotate, resize, w/d/h/y fields or delete (colour is free). User lock = `lock: true` (red selection box + 🔒 marker in plan and 3D); a fitted built-in is locked by default without a marker, unlock = `lock: false`. Items stay attached to a Yapı wall move even when locked (`itemsOnWall`/`shiftItems`).
- Wall paint (`state.paint` "<wall>:<face>") and floors (`state.floors` "<room>") are keyed by index in every variant: Sil renumbers paint
  (`renumberPaint`); an undo that removes walls/rooms (drawn wall, split) cuts their keys from all variants (`cutIndexed`, deps `designCut`) and redo
  puts them back (`designAdd`).
- Undo: structure snapshots retain their item deltas. Geri al / Cmd+Z follows the chronological order of structure and design changes across tools. Items carried by a wall move are
  saved into the design without a design-undo step (`shiftItems`) and undone by their delta, so later Taşı moves of them survive.
  The same delta goes into every design undo/redo snapshot (`shiftSnapshot`, state.js), so a later design undo keeps them at the wall.
  `applyPlan` rounds every plan number to mm (`roundPlan`); item positions/sizes are rounded to mm too (`mm`, state.js).
- `tests/fixtures/ev-plan.json` is a frozen copy of the sample `projects/ev/plan.json`; tests get it through `EV_PLAN`.

## Doors (`doors.js`, `door-geo.js`)

- `buildWalls` registers one rig per door (hinged, double, entrance, sliding, barn, pocket, balcony door) in `doorRigs`;
  leaves are groups that `doors.js` poses, so opening a door never rebuilds walls. Leaf collision is `blocks()` (not in
  `colliders`) and never traps: a walker a leaf moved onto may always step away; closing onto the walker is refused.
- **Two states:** how far a door stands open by itself is plan data, `o[7].open` (degrees, or percent for sliding
  leaves; Yapı panel). Opening / closing it while looking around is per browser tab (`sessionStorage`
  `ev-doors:<project>`): no save, no undo, forgotten when `open` changes. Without either, a door looks as it always did
  (hinged 90°, entrance and sliding closed, pocket open, plain balcony door open with no leaf drawn).
- Plan and printed SVG draw `symbol()` polylines. Passage clearance (`doorSwings`) keeps the full swing (≥ 90°) of
  interior hinged doors, whatever their current angle.

## Render (📸, `render.js`)

- The camera button (bottom right, `#viewBR`) offers Anlık görüntü and Render. Render switches Plan to 3D and opens
  the centred studio (`#rpStudio`). It shows a raster camera preview, a gallery, light controls, window views and
  saved camera angles. The studio footer selects output quality and displays the dimensions and sample count.
  The studio suppresses the main view's frame loop and shortcuts until it closes.
- Framing in the preview (`#rpStage`, pure maths in `frame-geo.js`, tested): drag = look (Gez, the scene follows the
  pointer) / orbit (3D), Shift or right-drag = pan, wheel / pinch = walk (Gez) or dolly (3D). `#rpPad` = hold-to-repeat
  buttons (Gez: walk, turn, height, "Dik çizgileri düzelt" = level the camera; 3D: orbit, closer); focused stage: arrows,
  `+` `-`, W A S D, Q E, R F / PageUp PageDown, `0` or `#rpReset` = the pose the studio opened with. Gez moves stop at
  walls and items (`collide` with app.js `blocked`, follows the ⚙ collision setting). It moves the real active camera,
  so Render al and saved views use it; position and direction stay when the studio closes.
  The Gez height does not: ✕ / Esc / backdrop put the walk camera back at the height it had when the studio opened;
  "Kamerayı ayarla" and opening a saved Gez view keep the exact height.
- Lens (`#rpLens`, presets Geniş 18 / Doğal 24 / Yakın 35 mm): 35 mm equivalent of the longer picture side. The studio
  applies its own lens (per browser `ev-lens`, default 24) on open and gives the camera's former field of view back on
  close (⚙ Gez → Görüş açısı is untouched). In 3D a lens change dollies to keep the subject size; Gez keeps the spot.
  Saved views and "Bu kadrajı kullan" load their stored `fov`.
- "Render al" opens a progress modal with its own WebGLRenderer and WebGLPathTracer, using a detached camera.
  The output preserves the main view's aspect ratio and uses the selected resolution. It saves automatically at
  the target sample count. "Bitir ve kaydet" saves as soon as at least one full sample is available. Vazgeç / Esc
  asks before discarding after 10 seconds or 32 samples. On close, the modal disposes the second renderer.
  The studio's Taslak / Standart / Yüksek presets update the existing `ev-pt` preferences (samples, scale, bounces).
  The same settings can be adjusted individually in Ayarlar.
- Renders are stored by serve.py in `projects/<id>/renders/<ms>-<variant>-<w>x<h>.jpg` (gitignored, metadata in the
  file name; `GET .../renders/` lists, `PUT`/`DELETE` one file, 15 MB max, JPEG/PNG signature checked; not part of
  `/__version`). If the PUT fails the image is downloaded instead. The PUT's optional `X-Cam` header (JSON ≤ 2 KB, the
  camera pose `{ mode, pos, target, fov, zoom }` at render start) is stored as the sidecar `<same name>.json`, listed as
  `cam` and deleted with the render; the viewer's "Bu kadrajı kullan" loads it into the studio. The viewer also offers download, deletion and arrow
  navigation between renders.
- Saved viewpoints: `state.views` (optional, max 24) `{ id, name, mode, pos, target, fov, zoom, thumb }`, thumb = 160 px JPEG
  data URL. Walk views store a point ahead as `target`.
- Exposure (`exposure.js`, pure, tested): in Gez a daytime render is metered (a room lit through windows is several
  stops darker than the sky). Preview: its own raster output; path tracer: the linear float buffer at 1, 2, 4 … samples
  (the tone-mapped canvas would read noise as darkness); both aim at the same level. The stored `exposure` only counts at
  night (blended by `dayWeight`), `trim` (the Pozlama slider, 0 by default) applies on top of both. Saved designs keep
  their settings; their old daytime `exposure` is ignored. 3D renders are not metered (fixed `exposure + trim`).
- Denoising (`denoise.js`): after `setScene` the raster renderer draws albedo, view normal and view position of the same
  camera (glass hidden); an à-trous filter smooths picture / albedo and multiplies the albedo back, so textures and
  mouldings stay sharp; a raster sun-shadow mask keeps sun-patch edges (only where the picture has a step too, the shadow
  map leaks). It runs in `renderToCanvasCallback`, so the live view and the saved file are the denoised
  picture; `pathTracer.target` (metering, accumulation) stays raw.
- Lighting (`render-light.js`): `state.renderLight` is optional per variant and stores direct sun direction
  (degrees clockwise from plan up), elevation, daylight power, exposure, trim, lamp mode, lamp power and colour.
  Older `state.site` and `state.sky.evening` values drive the scene until the first lighting edit seeds the direct
  controls. In the path tracer the HDRI is rotated to the selected sun direction.
- Path-tracer colours: `rgbaColors(scene)` (catalog.js) turns RGB vertex-colour attributes (GLB `COLOR_0`, PUFF stripes) into RGBA
  right before `setScene`; three-gpu-pathtracer 0.0.23 otherwise mixes item sizes in one merged buffer (black panels, or a throw).
- Window view (`skies.js`, pure, tested): `state.sky` stores the optional `bg` and `turn` per variant. `bg` is a
  built-in HDRI id or `photo`. The path tracer shows it, and the raster view uses a flat background.
  New HDRI: drop the 1k `.hdr` into `assets/polyhaven/`, `node tools/hdri.mjs <file>` prints the brightest texel's
  angles (sunPhi = atan2(z, x), three.js equirect), add a `SKIES` line, then `node tools/hdri-thumbs.mjs` (macOS: uses `sips`) writes the
  card previews `<hdr name>-thumb.jpg` (320 × 160, commit them; `skyThumb()`); `tests/skies.test.mjs` re-checks every entry.
  The user's photo is one JPEG per project in the project's server photo store (key
  `sky-photo`), so start-screen Kopyala/Sil carry it. A ≈2:1 photo is used as an equirect panorama; any other photo is
  laid out by `photoLayout()` on a 2048×1024 canvas: 90° of horizon per copy, 4 copies mirrored, edge colours above/below;
  `turn` rotates it (a photo has no sun to align).
- Interior lights (`lamps.js`): Otomatik switches the lamps on below the horizon, Açık runs them independently
  of daylight, and Kapalı turns them off. A catalog/GLB entry is a lamp if it has `light: true | { kind: 'hang'|'stand', y }`
  (`light: false` opts out) or its name/category matches `LAMP_RE` (lamba, avize, aplik, abajur, sarkıt, spot, …);
  item `lightOff: true` switches one off (no UI yet). Each lamp gets a `PointLight` (3 cd at 100%, decay 2) + a small
  emissive bulb; each room without a lamp gets a ceiling light (point light 25 cm under the ceiling at its label point +
  a 30 cm emissive disc in `ceilGroup`). Works in the raster view and the path tracer (`R.lamps()` after each save keeps
  them on the items); in the evening the ceilings' fake emissive glow drops to 25 % (raster) / 0 (render).

## Notes and requests (the user's to-do lists)

- Paths below are for `ev`; another project uses `notlar/<project id>/` with the same file names (`PUT /notlar/<id>/<file>` needs
  that project's plan.json; `notlar/ev/` is refused). The .md files link photos by that folder.
- Note pins: `notlar/notlar.md` (+ `notlar/n<id>-*.jpg`). Read from disk, not from the browser. Only the user marks
  a note "yapıldı", so check `git log` before treating a note as open.
- Catalog requests ("Katalog istekleri"): `notlar/istekler.md` (+ `notlar/k<id>-*.jpg`): name (first line of the one-box dialog), room (selected item's room, else "Belirtilmedi"), en × derinlik ×
  yükseklik cm (parsed from the text by `reqparse.js`, else `?`), details, photos. A request shows "çizildi" when a catalog entry has the same request UUID (`requestKey`; a copied project keeps it, so its drawn requests stay drawn). A model with only a numbered `req` stays in the catalog without an inferred request match.
  The list (`requestRow`, `syncRequests` in app.js; state → text and single action: `requestStatus` in ai-ui-logic.js): one action per row (Çiz / İptal / Tekrar / Yerleştir), details open on click, rows update in place on `ai-jobs`; "Çizen" changes the server's runner.

## DXF import (`dxf.js`, `dxf-plan.js`, `dxf-ui.js`)

- `parseDXF(bytes, { units? })` (pure): ASCII DXF only. HEADER `$INSUNITS` (unitless: guessed from the drawing's size,
  `units.source = 'guess'`; with `$MEASUREMENT` 0 inches from 150 units across, else feet; the UI's Birim select overrides), `$DWGCODEPAGE` (UTF-8 first, else that codepage), LAYER
  table, LINE, LWPOLYLINE / POLYLINE (bulges → 7.5° chords), ARC, CIRCLE, ELLIPSE, SPLINE (fit / control points), INSERT
  (nested, rotated, scaled, mirrored, MINSERT; block layer `0` takes the insert's layer), TEXT / MTEXT (formatting
  stripped, `\U+XXXX`), DIMENSION (group 42 measured value). OCS: LWPOLYLINE, 2D POLYLINE, ARC, CIRCLE, INSERT and TEXT go
  through their extrusion (210/220/230, arbitrary axis algorithm, `ocsMatrix`; (0, 0, -1) = mirrored x), ELLIPSE's minor axis too. Closed HATCH paths (lines, bulges, circular and elliptic arcs) and SOLID/TRACE outlines participate in paired-wall extraction.
  Open, malformed or spline HATCH boundaries are skipped with a warning. Fill strokes are ignored. Non-finite
  coordinates are dropped. More than `MAX_SEGS` (200 000) attempted segments + texts (including collapsed segments), or 2 M entity visits (nested MINSERT arrays), throws `DxfError` `toobig`. Paper space is skipped. Out: segments in metres with layer and
  top-level insert index. DWG (magic `AC10xx`) and binary DXF throw `DxfError` codes `dwg` / `binary`; the UI explains
  converting (ODA File Converter, LibreDWG `dwg2dxf`). No conversion code.
- `extractPlan(dxf, { walls, doors, windows, name, centers?, centerWidth? })` (pure, deterministic): steps in the file's header comment.
  `centers` layers hold single-line walls: their lines and arc chords are centre lines of `centerWidth` (0.05–0.60 m, default 0.1), alongside paired layers. Concentric arcs with matching spans are paired before line clustering. Chords under 10 cm are dropped. Door-swing arcs must be on a separately selected door layer: an arc on a selected wall layer becomes wall chords. Hatch-only layers with uninformative names may require manual selection as walls.
  Wall layers → parallel lines 5-60 cm apart → walls (directions cluster across 0°/180°; per stretch between line ends a DP
  pairs the lines present: most pairs, fewest lines left alone (a pair ≤ 40 cm may enclose lines: insulation, glass), then
  nearest; a pair whose lines carry on from next door wins over a shorter local pairing, so a niche back, sill or glass
  line never splits or thins a wall; a piece inside a thicker wall (or ≤ 10 cm proud of it in one of its openings) is
  dropped); collinear gaps get D / W / P openings (wall-layer lines inside the body along the gap = W), door / window blocks over
  continuous walls too; ends snap to the centre line they run into; rooms by raster flood fill (named from texts
  inside, floor by name); widest door on an outside wall = `E`; origin centred; `faceWalls` emitted from centre line +
  thickness. `guessRoles` picks layers by name (duvar/wall/A-WALL, kapı/door, pencere/window/glaz) or, for walls,
  by paired length; window/door layers also from block names. Every fixture plan passes `checkPlan` with no warnings
  (`tests/dxf-plan.test.mjs`); fixtures `tests/fixtures/dxf/` are written by `make.mjs` there.
- Skipped or guessed input (3DFACE / 3D solids, paper space, guessed unit, everything on one layer) is listed in plain Turkish by `importNotes()` (dxf-plan.js); supported vs unsupported table: `docs/DXF-COMPAT.md`. A file with no SECTION is read as bare entities.
- UI: radio `kind=dxf` + `#dxfFields` in `#newBox` (markup and styles built by `dxf-ui.js`), canvas preview (wheel zoom,
  drag pan, Sığdır), layer rows (show, role), "Duvarları çıkar" overlays walls / openings / rooms and lists
  `checkPlan` errors / warnings in `#dxfCheck` (Turkish heading, the validator's English messages). Oluştur runs `checkPlan` on the exact plan
  it would write: errors block; warnings not shown yet (no "Duvarları çıkar" first) stop it once; then `slug()`
  against `/__projects` (a new id, never overwrites) → PUT → open. "Yapay zekâya gönder" rasterises the visible layers
  (1800 px, black on white) and calls `startJob('plan-from-image', { name, images, hint, scale })`: `scale` = the longest
  horizontal and vertical wall lines, both measured from the one pixel→metre mapping (the server rejects two entries
  on one image that disagree by > 3 %).

## AI jobs (`ai/`, `ai-ui.js`)

Design: `ARCHITECTURE.md` → AI runners; HTTP: `docs/API.md` → AI jobs.
- `serve.py` checks every request: `Host` must be `localhost:<port>`/`127.0.0.1:<port>`, a PUT/POST/DELETE with an
  `Origin` must come from the server itself (403 otherwise), then the access token (401). Keep this for any new endpoint;
  a new static folder must be added to the allow-list (`static_ok`).
- `ai/config.py`: `~/.homeplot/config.json` (env `HOMEPLOT_CONFIG`), keys never returned; a new provider/base URL drops the
  stored key (`keyCleared`), `http://` only for loopback, env keys only for the default address, an unparseable file is never
  overwritten. `ai/providers.py`: Anthropic and OpenAI-compatible over urllib, redirects refused (the key never follows one)
  (env `HOMEPLOT_AI_FAKE` = fixtures dir for tests). `ai/claude_code.py`: `claude -p`
  headless in a throwaway work folder outside the repo (system temp, removed after the job) holding only copies of the
  job's inputs; `--restricted`, `--tools Read,Write,Edit` (no Bash, no web), `--permission-mode dontAsk`,
  `--strict-mcp-config` with no servers, `--safe-mode` when the CLI has it; a `claude` without these flags is refused.
  `ai/cli.py`: shared by the Codex and Gemini runners (find, cached probe, run in its own process group, kill on cancel, time limit or
  server exit; the job error ends with the CLI's own reason). `ai/codex_cli.py`: signed-in `codex exec` with a dedicated sandbox profile for the job folder and tool network
  access disabled. `ai/gemini_cli.py`: signed-in Antigravity CLI (`agy`) headless (`--input-format stream-json`,
  `--output-format stream-json`, `--mode accept-edits`, `--sandbox`, `--disable-slash-commands`, and per-session
  `--settings` blocking outside-workspace access, shell, web and MCP). All CLI runners use the same output files.
  The server reads back ONE output file from that folder and runs its own validators on it (never a copy the job could edit).
  `ai/usage.py`: free usage info in `~/.homeplot/usage.json` (API rate-limit response headers, a Codex `rate_limits` event; shown by `otherUsage`, never probed; agy reports none). `ai/sandbox.py`: minimal subprocess env (`env()`, `claude_env()`: no `*_API_KEY`/`*_TOKEN`; never `ANTHROPIC_API_KEY` to
  claude, or it bills that key instead of the subscription; `CLAUDE_CODE_OAUTH_TOKEN` passes), the node sandbox for model
  sources, the meta whitelist (= `models/meta.mjs`), `slug()` (= `projects.js` slug, `tests/models-sandbox.test.mjs` runs both).
  `ai/jobs.py`: two workers for `model-from-request` (`MODEL_WORKERS`; id choice + install under `install_lock`), one for the other kinds; `ask_cli` / `ask_api` send a plan or model that fails validation back once; jobs in memory (last 50) and in `jobs/<id>/` (gitignored, 0700, ids from `secrets`);
  kinds `plan-from-image` (new project only, never `ev`/existing), `model-from-request` (regex first filter, then the
  sandboxed build, metadata whitelist, and geometry fitted to its catalog dimensions; then up to `REVIEW_ROUNDS` (2) review rounds within the job's 2-minute limit (`MODEL_DEADLINE`, env `HOMEPLOT_MODEL_DEADLINE`; the runners' `cancelled()` is `Manager.stop`; rounds need a quarter of it left; a timeout in review keeps the last good build, before that the job fails `model time limit exceeded`): `ai/render.py` renders the
  GLB in headless Chrome (`ai/render.html`, four views, file:// page, three.js from the CDN; `HOMEPLOT_CHROME` = path or `off`,
  tests use `tests/fixtures/ai/fake-chrome.mjs`), prompt `model-review.md` shows it beside the photos, a changed source is
  rebuilt and checked the same way, anything failing keeps the last good build; id = slug of the built `meta.name`; a GLB
  naming outside files (`glb_external`) is refused; the manifest entry gets `ai: true` (catalog card badge "AI"; the `glb`
  workflow exports with `--ai`);
  the server installs source + GLB + manifest entry only after that),
  `fix-notes` (Claude Code, Codex or Gemini; edits a copy of plan.json, applied only if it adds no plan error and the project's plan
  did not change meanwhile; old plan in `jobs/<id>/plan-before.json`; code changes are out of scope for the one-click job).
  Its check-and-write and its undo hold the per-project lock that serve.py's plan PUT takes (`ai/files.py` `lock_for` /
  `write_atomic`, shared; `tests/plan-lock.test.mjs`). Any new writer of `projects/<id>/` takes it too.
  What a job is installing is recorded as `pending` in `job.json`: a cancel or a restart removes it again.
- **Model sources are code.** They only ever run in Node's permission sandbox (`models/export.mjs --sandbox`, flags in
  `sandboxArgs()` / `sandbox.sandbox_args()`, keep both lists equal): read three.js, catalog.js, usermodels.js and the
  source, write one temp folder, no child processes/workers/addons/WASI. Node without `--permission` = no export at all.
  The permission model does not cover signals, host info or the network, so `lockdown()` in export.mjs (trusted, before the
  source is imported) blocks every builtin but `BUILTINS_OK` (resolve hook via `module.registerHooks`, Node 22.15+, else no
  build; wrapped `process.getBuiltinModule`), replaces `process.kill` and the other process-wide calls with throwing ones,
  removes `fetch`/`WebSocket`, and refuses pipe stdio (parents pass files). The parent kills a build whose folder passes
  64 MB (+ `RLIMIT_FSIZE`) or 180 s. Not covered: CPU/memory within those limits. A new escape route gets a line in
  `tests/fixtures/models/escape-probe.mjs`. The `MODEL_DENY` regex is only a first filter (see ARCHITECTURE.md).
- Every AI plan passes `valid_plan()` and `node tools/check-plan.mjs` (`checkPlan()`; floors list must match app.js `FLOORS`,
  a test checks). Prompts: `ai/prompts/<kind>.md`, placeholders listed in each file's first comment; `{{SAMPLE_PLAN}}` = the fixed `ai/prompts/sample-plan.json` (never the user's own `projects/ev`).
- UI: `ai-ui.js` (settings pane, "Yapay zekâ işleri" dock, start screen "Kat planı fotoğrafından", request "Yapay zekâ ile çiz",
  `#noteFix` "Notları yapay zekâyla uygula"), pure logic in `ai-ui-logic.js`; hidden finished jobs per browser in `ev-ai-hidden`.
  Start screen only: the bottom-left dock shows recent notifications (ev-ai-dock, ev-ai-seen, ev-ai-hidden).
  In the editor the AI sidebar shows the server's last 50 jobs including seen and dismissed jobs, filtered by project
  and state. It shows Claude usage windows, settings, job timing and logs. Only an explicit probe uses the subscription
  to check limits. Cards: kind · `title`, a done model job's catalog thumbnail (`modelPreview`, opens `openCatalogDetail`), Turkish error
  (`errorText`, raw text under "Ayrıntı"), "Projeyi aç", fix-notes "Önceki plana dön" (`POST /api/jobs/<id>/undo`), failed/cancelled
  model jobs show their request text and photos (`GET /api/jobs/<id>/input[/<n>]`, `showInput`), failed/cancelled
  plan jobs "Yeniden dene" (the dialog again with the same images, hint and scale; inputs kept in memory by the page that sent them).
  Running cards show `job.progress` (`jobProgress`: step n/of, stage, Claude's current tool call from the CLI's
  stream-json, elapsed time, a bar), never the raw log line. The Claude usage windows are shown only in the AI
  sidebar (`quotaWindows`; `claude_code.save_limit` keeps the CLI's `rate_limit_event`, `#aiProbe` = `POST /api/ai/claude-limit`).
  The request button and `#noteFix` send their text/photos in the job input, so they work without the `notlar/` mirror (127.0.0.1).
- Scale step (optional) of "Kat planı fotoğrafından": each thumbnail's Ölç (or "Görselde ölç") opens `#calib` (built by `ai-ui.js` inside
  `#newModal`, own injected CSS): the uploaded image large (wheel / pinch zoom, drag pans, + − ⤢ and keys), two clicks (points draggable),
  the real length in cm (`parseLength`). Points are stored in pixels of the UPLOADED image (the window shows that data URL, so
  `naturalWidth` = uploaded size) and sent as input `scale` (docs/API.md). Per image m/px; measurements on one image that differ by more than
  3 % (`scaleReport`, `SCALE_TOL`) show "Ölçüler tutarsız: %7 fark. Hangisi doğru?" (two: "Ölçü 1 ile Ölçü 2 tutmuyor…"), the most deviating
  one outlined, and disable Oluştur. Row % = `rel` (against the image's smallest m/px), so the largest row % is the warning's %.
  Server: `check_scale` (same rules, 400), `{{SCALE}}` in the prompt, `plan_scale_warnings` after the plan (log only). Footer of `#calib` has a
  fixed height so a tap never resizes the stage under the finger.
- `photo-from-render` ("AI ile fotoğraf" in the render studio; `ai/photo.py`, `src/ai-photo.js`, pure parts in
  `ai-ui-logic.js`; test `tests/ai-photo.test.mjs` with `tests/fixtures/ai/fake-image-cli.mjs`): only runners that can
  generate images (`capability()`, served as `GET /api/ai` `photo`; never Claude Code). The picture lands in
  `renders/` with `ai: { runner, model, ref }` in its camera sidecar; a reference taken for it has `ref: true` and is
  hidden from the gallery. Keep those keys when touching sidecars. Never run a real job in tests.
- Claude Code workflows: `glb` (below) and `plan` (`.claude/workflows/plan.js`: floor-plan images → new project).
- Never run a real paid job in tests; never save a key into the real config.

## Catalog models: GLB pipeline

New furniture is drawn as a GLB, not as a new builder in `catalog.js`.

1. Source `models/src/<id>.mjs` exports `meta` (`name, cat, w, d, h` in metres, `color, wall, req`, `light` for lamps: see Render) and
   `build(g, { w, d, h, color })` using the primitive kit from `catalog.js` (`B`, `SOFT`, `PUFF`, `Cy`, …) or any THREE mesh.
   Origin = floor centre, front faces +z, y up; the model fills exactly w × d × h. Materials and vertex colours only, no
   textures: `PUFF` = plump upholstery (bulging faces, pinched corners) with `stripes` / `pattern` as crisp vertex colours
   (per-triangle colours on a grid aligned to the band edges, re-merged), tested in `tests/puff.test.mjs`.
2. `node models/export.mjs <id>` builds the source in the node permission sandbox (Node 22.15+), checks `meta` against the
   whitelist in `models/meta.mjs` (keys `name` ≤ 60 chars without `<>`, `cat` one of Salon/Hol/Yatak odası/Mutfak/Banyo,
   `w/d/h` 0.01-6 m, `color` `#rrggbb`, `wall`, `req`, `light`, `link`, `price`, `brand`) and writes `models/<id>.glb` and its entry in `models/models.json`.
   A build of another size is scaled to `meta`'s w × d × h.
3. The app fetches `models/models.json` at start (`loadModels`) and adds each entry to `CATALOG`: catalog card with
   a rendered thumbnail, placeable like any item. Resizing stretches the GLB; the item colour picker does not recolour
   it (bake variants as separate models). A GLB entry with the same id as a built-in replaces it.
4. Check: `http://127.0.0.1:8780/models/preview.html?id=<id>` shows front, 3/4 and side views with target vs model size.
5. A third-party `.glb` (manufacturer, 3D site) works too: put it in `models/`, add its `models.json` entry by hand
   with real `w/d/h` and make sure its origin/orientation follow the convention above.

6. User-added models: the catalog panel's "+ Model ekle (.glb)" takes any GLB, normalises it (floor centre, stretched to the entered
   w/d/h) and stores it on the local server for all projects (`/api/models`, ids `u-…`, max 30 MB; `usermodels.js`). They are not in the
   Dışa aktar JSON ("Modelleri dışa aktar / içe aktar" moves them: `ev-modeller.json` = `{ format: 'ev-models-1', models: [{ meta, glb: base64 }] }`, ids kept, existing ids skipped, `readPack` validates); deleting one is refused while any design or plan uses it. Items whose model is unavailable stay in the saved JSON untouched and are skipped everywhere (scene, colliders, measure, Liste, selection).

**Workflow `glb`** (`.claude/workflows/glb.js`; the user has opted in, run it without asking) whenever the user asks
for a new model (a request in the app, or photos/description in chat): `Workflow({ name: 'glb', args: 'istek 3' })`
or `args: '<request text with photo paths>'`. Phases: Analiz (photos → part-by-part spec) → Model (source + export
+ tests) → Kontrol (preview vs photos, up to 2 fix rounds until likeness ≥ 8/10). Afterwards review the files it
wrote, then commit and push `models/`.

## Conventions

- Plan coords: metres, +y up on the plan; three.js uses (x, height, −y). `WALL_H` = plan `wallH` (2.7 m for the sample).
- Selects: every native `<select>` (also JS-built) gets the shared rule at the end of `index.html`'s style block (chevron, focus ring, `appearance: base-select` picker under `@supports`). Do not add per-select `background:` shorthands (they wipe the chevron; use `background-color`); the header's `#varMenu` / `#fileMenu` match the picker panel (radius 10, 4 px padding, 7 × 10 px items).
- Shortcuts carry a `shortcut: <limit>, <when to upgrade>` comment.
- The main view draws on demand (app.js loop): input events, camera moves, canvas size changes, `measure.update()` returning
  true and `buildItem`/`buildWalls`/`rebuildStructure`/`resize` trigger a frame, plus a heartbeat (3 s, 1 s in Gez). Code that changes the
  scene later on its own (a timer, a fetch) calls `invalidate()`. Rebuilds free what they drop:
  `dropItemObj` (items), `freeGroup` (walls, rooms, ceilings; per-build materials carry `userData.own`).
  Gerçekçi items merge meshes sharing a material into one (`mergeItemMeshes`, not GLB clones); the sun shadow box follows the walls' box (`fitSunShadow`). Numbers: `docs/performance.md`.
- Public repo (nezirer/homeplot): work on a branch, open a pull request; CI must be green.
- Never commit personal data: `notlar/`, renders and users' own plans stay out of git (`.gitignore`: every `projects/*/` but `ev`).
