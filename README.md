# Homeplot

**Design your own home at its real measurements, in your browser, with AI doing the heavy lifting.**

Homeplot is an open-source, local-first tool for redesigning the flat you actually live in. Your walls, doors and
windows at their real sizes; a 2D plan, a 3D dollhouse and a first-person walk; furniture you can drag, measure and
render photoreal. The hard parts (building your flat from a floor plan, fixing what your notes point at, drawing your
own furniture as exact-size 3D models) are done by an AI: **Claude Code on your Claude subscription** (workflows
included), or, as the roadmap goes on, **any model through its API**.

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
only opens the browser.

From a terminal: `python3 serve.py --open`. [Node.js](https://nodejs.org/) 22.15 or newer is only needed to export
furniture models (GLB) and to run the tests; the app runs without it.

**Windows and Linux:** the code that ran there is kept on the branch
[`platform/windows-linux`](https://github.com/nezirer/homeplot/tree/platform/windows-linux), not maintained for now.
It will be ported back after the macOS release.

The browser is connected with a private link (`http://localhost:8780/?t=…`, printed in the terminal; the access token is
in `~/.homeplot/token`). A tab opened without it, e.g. from a bookmark in another browser, can look at your plan but not
change anything, and says so: open Homeplot from the launcher or the link in the terminal once in that browser.

## What it does

- **Your flat at real measurements**: walls with their real thickness, doors with their swing, windows, balcony
  parapets, rooms. Draw, move and delete walls, doors and windows with the **Yapı** (structure) tool; drawing a wall
  through a room splits it.
- **Three views**: 2D plan (`1`), 3D dollhouse with lowered walls (`2`), first-person walk (`3`).
- **Several homes**: a start screen with projects (open, rename, copy, delete).
- **Import a CAD plan (DXF)**: pick a `.dxf` from AutoCAD, LibreCAD, ArchiCAD…; walls (double lines), doors, windows and
  rooms are extracted from the layers you mark, shown over the drawing, and become a new project. DWG: convert to DXF
  first (free ODA File Converter or LibreDWG `dwg2dxf`). Poor drawings can go to the AI with their exact scale.
- **Furniture catalog**: search, filter by room, drag in; resize with handles or exact centimetres; rotate, duplicate,
  lock built-ins. Add any `.glb` model of your own.
- **Walls and floors**: paint each wall face, pick a floor per room (CC0 textures from Poly Haven).
- **Notes with photos**: numbered pins on the plan or in 3D. An AI agent reads them and fixes the design; the page
  reloads by itself.
- **Your own furniture**: a catalog request (name, size, photos) becomes an exact-size 3D model through the `glb`
  workflow.
- **Render studio**: path-traced, photoreal images; saved viewpoints; real sun position from north, date and time;
  window views (sky, city, sea, garden or your own photo); evening lights.
- **Measuring**: distances to the walls, warnings when furniture blocks a door swing or narrows a passage.
- **Shopping list**: link, price and brand per item; totals by room, CSV, print.
- **Design variants**: several designs of the same home, compared side by side.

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

**With an API key (any model).** Planned: a provider layer in the local server so the same jobs run on the Anthropic
API or OpenAI-compatible APIs (OpenAI, OpenRouter, Gemini, a local Ollama), with your key kept on your own disk.
Design and status in [ARCHITECTURE.md](ARCHITECTURE.md#ai-runners).

**From your own scripts.** The local server's HTTP API (projects, plans, renders, notes) is documented in
[docs/API.md](docs/API.md).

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
| `index.html`, `start.js`, `app.js` | The app (no build step; three.js from jsDelivr via an import map) |
| `projects/<id>/plan.json` | One home: walls, openings, rooms, starting furniture |
| `plan.js`, `structure*.js` | Plan loading, the Yapı tool and its pure geometry |
| `catalog.js`, `models/` | Built-in catalog and the GLB model pipeline |
| `state.js`, `variants*.js`, `projects.js` | Save format and migrations, design variants, projects |
| `render.js`, `sun.js`, `skies.js`, `lamps.js` | Render studio, daylight, window views, evening lights |
| `measure*.js`, `products.js`, `shoplist.js` | Measuring, product info and the shopping list |
| `serve.py` | Local server (Python standard library only): static files, live reload, HTTP API |
| `.claude/workflows/` | Claude Code workflows (`glb`) |
| `Homeplot.command` | Double-click launcher (macOS) |
| `tests/` | `npm test` |

## Privacy

- No account and no Homeplot server: the server runs on your own computer and listens on `127.0.0.1` only.
- The design is stored in your browser (localStorage; photos in IndexedDB). Back it up with *Dışa aktar* (export).
- Notes, requests and their photos are mirrored to `notlar/` on your disk so an agent can read them. It is gitignored,
  as are your renders.
- When an AI reads a note, plan or photo, that content goes to its provider (Anthropic for Claude Code).
- The page loads three.js and the path tracer from jsDelivr (a public CDN).

## License

[MIT](LICENSE). Textures and sky HDRIs are CC0 from [Poly Haven](https://polyhaven.com). Built on
[three.js](https://threejs.org) and [three-gpu-pathtracer](https://github.com/gkjohnson/three-gpu-pathtracer).

Homeplot is an independent project. Claude and Claude Code are made by Anthropic.
