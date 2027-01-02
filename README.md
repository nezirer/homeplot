# Homeplot

**Design your own home at its real measurements, in your browser, with AI doing the heavy lifting.**

Homeplot is an open-source, local-first tool for redesigning the flat you actually live in. Your walls, doors and
windows at their real sizes; a 2D plan, a 3D dollhouse and a first-person walk; furniture you can drag, measure and
render photoreal. The hard parts (building your flat from a floor plan, fixing what your notes point at, drawing your
own furniture as exact-size 3D models) are done by an AI: **Claude Code, Codex or Gemini CLI on your subscription**, or
**any model through its API key** (including local models).

It runs on **macOS**: double-click to start, nothing to install but Python 3 (which a Mac can install with one click).

> **Early release.** The interface is in Turkish for now; English comes with the i18n work on the
> [roadmap](ROADMAP.md). The project ships with a made-up sample flat ("Örnek daire") to try things on.

Project page: https://nezirer.github.io/homeplot/

## Start

Homeplot's first release supports **macOS** only.

1. Download this repository (green *Code* button → *Download ZIP*, then unzip; or `git clone`).
2. Double-click `Homeplot.command`. The first time, macOS may refuse it because it is not from an identified developer:
   right-click (Control-click) it, choose *Open*, then *Open* again. macOS remembers that choice.
3. Python 3.9 or newer is needed. If your Mac has none, the launcher says so and macOS offers to install Apple's
   *Command Line Tools*, which include Python 3: click *Install*, wait, then double-click `Homeplot.command` again.
   A Python from [python.org](https://www.python.org/downloads/macos/) or Homebrew works too.

Your browser opens Homeplot. Close the Terminal window (or press Ctrl+C in it) to stop. Starting it again while it runs
only opens the browser. After updating Homeplot (a new download or `git pull`), close it and start it again: the page
reloads by itself, but the server only picks up its own changes on a restart.

From a terminal: `python3 serve.py --open`. [Node.js](https://nodejs.org/) 22.15 or newer is only needed to export
furniture models (GLB, including AI model-drawing jobs) and to run the tests; the app runs without it.

**Windows and Linux:** the code that ran there is kept on the branch
[`platform/windows-linux`](https://github.com/nezirer/homeplot/tree/platform/windows-linux), not maintained for now.
It will be ported back after the macOS release.

The browser is connected with a private link (`http://localhost:8780/?t=…`, printed in the terminal; the access token is
in `~/.homeplot/token`). A tab opened without it, e.g. from a bookmark in another browser, can look at your plan but not
change anything, and says so: open Homeplot from the launcher or the link in the terminal once in that browser.

## What it does

- **Your flat at real measurements**: walls with their real thickness, doors with their swing, windows, balcony
  parapets, rooms. Draw, move and delete walls, doors and windows with the **Yapı** (structure) tool—with typed
  lengths, numeric angles, editable wall lengths, and hand-traced rooms (*Oda çiz*). Drawing a wall through a room
  splits it; structure and design edits share one chronological undo/redo history. The plan reads like an architect's
  drawing: doors show as gaps with swing arcs, and windows/balcony doors show as wall gaps with glazing lines.
- **Structure from the sidebar**: the *Elemanlar* (*Yapı elemanları*) tab next to the catalog holds walls (outer
  25 cm / inner 10 cm), room tools, doors, entrance doors, windows, balcony doors and open passages. Click a card and
  then a wall, or drag the card onto a wall: it lands at a standard size you can adjust, along with exact offsets,
  hinge/swing direction, and per-opening styles (single, double, sliding, pocket, tilt-and-turn; frame colour, handle
  and glass options). Pocket doors slide into the available wall space. Use *Kanat* to open sliding windows or to open
  or tilt tilt-and-turn windows.
- **Room boundaries**: enclosed shafts cut through the surrounding floor and ceiling. A partition at least 80 cm long
  can divide a room across a gap of up to 3 m without adding a physical wall.
- **Three views**: 2D plan (`1`), 3D dollhouse (`2`), first-person walk (`3`). In 3D, `H` (or *Yarım duvar*) switches
  between half-height walls (hiding trim, windows and fittings above the cut) and full-height walls. Walk mode supports
  configurable speed, eye height, field of view, collision toggle, and touch controls on mobile and tablet.
- **Several homes**: a start screen with projects (open, rename, copy, delete; *Örnek daire* can be hidden and restored
  anytime), the latest four render thumbnails on each card (click to browse in the viewer), one-click restore from a
  portable bundle (*Yedekten aç*), and a searchable **catalog studio** (browse built-in, GLB and user models in
  collapsible category sections, edit product info, queue batch AI model drawing from dropped photos or pasted lists).
  *Yeni proje* asks how to start, with four cards: from a floor-plan photo (AI), from a CAD file (DXF), draw the walls
  yourself, or an empty rectangle.
- **Import a CAD plan (DXF)**: pick a `.dxf` from AutoCAD, LibreCAD, ArchiCAD… (including bare/R12 files and 3D
  polylines); walls (double lines, opt-in single-line layers with uniform thickness, concentric arcs, closed `HATCH`
  paths and `SOLID` or `TRACE` outlines), doors, windows and rooms are extracted from the layers you mark, shown over
  the drawing, and become a new project (unsupported entities are reported; see [docs/DXF-COMPAT.md](docs/DXF-COMPAT.md)).
  DWG: convert to DXF first (free ODA File Converter or LibreDWG `dwg2dxf`). Poor drawings can go to the AI with their
  exact scale.
- **Furniture catalog & electrical fittings**: search, filter by room, drag in or click/tap to place on a free spot;
  resize with handles or exact centimetres; rotate, duplicate. Lock any item (`L` or the padlock) so it cannot be moved,
  resized or deleted by accident. Wall edits carry connected fittings across variants; deleting a wall with fittings is
  blocked with a per-variant count, and openings that would overlap fittings are blocked. Place wall-mounted sockets,
  switches and thermostats at their real height (counted per room in *Liste*). Add any `.glb` model of your own, shared
  across all projects on the local server.
- **Walls, floors & stone surfaces**: paint each wall face (in plan or 3D), pick a floor per room (CC0 textures from
  Poly Haven), or apply five CC0 stone presets (Calacatta, Carrara, Emperador, Nero Marquina, Travertine) to walls and
  floors with configurable slab size, grout, vein orientation and scale, finish and bookmatching.
- **Notes with photos**: numbered pins on the plan or in 3D, shared across design variants. An AI agent or one-click
  job reads them and fixes the design; the page reloads by itself.
- **Your own furniture**: a catalog request (name, size, category, runner/model choice, photos) becomes an exact-size
  3D model through the `glb` workflow or one-click AI jobs—with up to two drawings running in parallel, configurable
  photo-review rounds (0–2), batch queueing, and one-click redrawing from the stored reference photos. Completed job
  cards link to the new catalog entry; failed or cancelled jobs keep their request text and reference photos for review.
- **Render studio & snapshots**: the camera menu opens a centred, blurred-backdrop modal for path-traced, photoreal
  images—with an interactive framing preview (drag, pan, zoom, arrow keys and reset), render gallery (download, delete,
  or reuse a saved camera pose), saved viewpoints as cards, direct sun direction, elevation, daylight power and
  exposure controls, window views picked from preview cards (sky, city, sea, garden or your own photo), independently
  adjustable interior lamps (auto / on / off, power and colour), and quality presets (*Taslak* / *Standart* / *Yüksek*)—or
  downloads an instant PNG snapshot of the current view.
- **Measuring, clearances & handoff**: saved dimensions, live distances to walls, warnings when furniture overlaps,
  blocks a door swing, or leaves too little front clearance, plus room-to-room passage checks. Export measured **SVG
  floor plans**, printable plan/product/render presentations, and restorable **project bundles** (with variants, photos
  and model assets).
- **Shopping list**: link, price and brand per item (plus per-room electrical counts); totals by room, CSV, print.
- **Design variants**: several designs of the same home, explored together in Plan / 3D / Gez
  (before/after divider or side by side), with the list of differences, the price difference and a labelled image.
- **Guided tour & in-app help**: a 7-step interactive walkthrough offered on first visit (restartable from *Yardım*),
  illustrated help topics (`?`) with screenshots and animated guides, and one-line explanations for every option in
  *Ayarlar*.

## Working with AI

Homeplot has no AI built into the page. Everything an AI does goes through plain files and a small local HTTP API, so
any agent can drive it. See [ARCHITECTURE.md](ARCHITECTURE.md) for the whole picture.

**With a Claude subscription (Claude Code).** Open a terminal in the Homeplot folder and run `claude`. Then, for example:

- *"Here is my floor plan (photo / PDF / measurements). Build my flat as a new project."* Claude writes
  `projects/<id>/plan.json`; the app picks it up.
- *"Read my open notes and fix them."* Notes you leave in the app are mirrored to `notlar/notlar.md` with their photos.
- *"Draw catalog request 3."* Runs the `glb` workflow (`.claude/workflows/glb.js`): analyse the photos → model and
  export `models/<id>.glb` → render and compare with the photos, up to two fix rounds.

`CLAUDE.md` (also read as `AGENTS.md` by Codex, Cursor and Copilot) holds the rules an agent follows in this repo.

**In the app (one click).** *Ayarlar → Yapay zekâ* picks the runner—Claude Code, Codex or Gemini on your subscription,
or an API key (Anthropic, or OpenAI-compatible: OpenAI, OpenRouter, Gemini, a local Ollama / LM Studio) kept only on
your own disk—along with the number of photo-review rounds (0–2). For Codex, install the Codex CLI and sign in with
`codex login`; for Gemini, install the Antigravity CLI (`agy`) and sign in with `agy login`. Jobs run in the background
(up to two model drawings at once without blocking plan or note jobs, with an automatic retry pass on rejected outputs)
and appear in the *Yapay zekâ* sidebar tab in the editor (with job history, token counts and runner usage limits) and in
the jobs dock on the start screen: a new project from a floor-plan photo (with an optional calibrated scale marked on
the image), a model from a catalog request, or applying your open notes. Every result passes the same validators before
anything is written. See [ARCHITECTURE.md](ARCHITECTURE.md#ai-runners).

**From your own scripts.** The local server's HTTP API (projects, plans, storage, renders, notes, AI jobs) is
documented in [docs/API.md](docs/API.md).

## Accuracy

Sizes are exact; detail is simplified. Models are built from boxes, cylinders and soft upholstery shapes with plain
materials: an architect's model, not a product photo. Your flat is as accurate as the measurements you give it.

## Development

```sh
npm install   # three.js, for tests and model export
npm test      # node --test; CI runs it on macOS (Python 3.9 and 3.12) and, as the dev check, on Linux
```

| Path | What |
|---|---|
| `index.html`, `src/` | The app: every browser module lives in `src/` (no build step; three.js from jsDelivr via an import map); `src/start.js` is the entry |
| `projects/<id>/plan.json` | One home: walls, openings, rooms, starting furniture |
| `src/plan.js`, `src/plan-geo.js`, `src/structure*.js`, `src/struct-tab.js`, `src/opening-style.js`, `src/rooms-geo.js` | Plan loading and pure geometry, the Yapı tool, rooms, opening styles, the Yapı elemanları tab |
| `src/catalog*.js`, `src/electrical.js`, `src/usermodels.js`, `models/` | Built-in catalog, start-screen catalog studio, electrical fittings, user models and the GLB model pipeline |
| `src/state.js`, `src/variants*.js`, `src/projects.js`, `src/project-backup.js` | Save format and migrations, design variants, projects and restorable project bundles |
| `src/design-storage.js`, `src/storage-*.js`, `src/photos-db.js`, `src/notes-mirror.js` | SQLite design sync, recovery journal, legacy import, backup UI, photo client and notes mirror |
| `src/render*.js`, `src/frame-geo.js`, `src/sun.js`, `src/skies.js`, `src/lamps.js` | Render studio, interactive framing, lighting, window views and interior lamps |
| `src/measure*.js`, `src/passage-route.js`, `src/plan-sheet.js`, `src/products.js`, `src/shoplist.js` | Measuring, passage checks, SVG plan export, product info and the shopping list |
| `src/dxf*.js`, `src/ai-ui*.js`, `src/dialogs.js`, `src/help.js`, `src/tour.js`, `ai/` | DXF import; AI settings, jobs and new-project steps; dialogs, help, guided tour; server-side AI jobs |
| `serve.py`, `storage.py`, `storage_backup.py` | Local server (Python standard library only): static files, live reload, HTTP API, unified `~/.homeplot/` data home (SQLite, projects, AI models, jobs) and verified local snapshots |
| `tools/`, `docs/` | Plan validator (`check-plan.mjs`), HDRI helpers, API and DXF compatibility docs (`docs/API.md`, `docs/DXF-COMPAT.md`) |
| `.claude/workflows/` | Claude Code workflows (`glb`, `plan`) |
| `Homeplot.command` | Double-click launcher (macOS) |
| `tests/` | `npm test` |

## Privacy

- No account and no Homeplot server: the server runs on your own computer and listens on `127.0.0.1` only.
- Connected browsers share designs, plans, renders, photos, AI models and user models through one unified data folder
  under `~/.homeplot/` (overridable via `HOMEPLOT_HOME`), separate from the app folder—so moving or updating Homeplot
  never loses your data. Open each project in its original browser to review and import legacy browser data.
  Wait for *Kaydedildi* before clearing browser data.
- *Ayarlar → Veri ve Yedekleme* creates, restores and deletes backups of **all projects** (SQLite, assets, plans,
  renders and AI models). Seven daily backups are kept locally in `~/.homeplot/backups/`. Restoring replaces the full
  project set and creates a safety copy first. For a single project or a move to another computer, download a portable
  project bundle and keep a copy on a separate disk.
- Notes, requests and their photos are mirrored to `~/.homeplot/projects/<id>/notlar/` on your disk so an agent can
  read them (protected by your access token on HTTP).
- When an AI reads a note, plan or photo, that content goes to the provider you chose (e.g. Anthropic, OpenAI or Google;
  or stays local with Ollama / LM Studio).
- The page loads three.js and the path tracer from jsDelivr (a public CDN).

## License

[MIT](LICENSE). Textures and sky HDRIs are CC0 from [Poly Haven](https://polyhaven.com). Built on
[three.js](https://threejs.org) and [three-gpu-pathtracer](https://github.com/gkjohnson/three-gpu-pathtracer).

Homeplot is an independent project. Claude and Claude Code are made by Anthropic.
