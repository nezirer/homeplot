# Homeplot architecture

Homeplot is three layers that talk through **files on disk** and a **local HTTP API**. Nothing runs in the cloud
except the AI provider the user picks.

```
 browser (index.html + ES modules, three.js)          AI runners
   plan / 3D / walk, catalog, notes, render              Claude Code (subscription): workflows, `claude -p`
        │  HTTP (127.0.0.1 only)                         Any model API: Anthropic, OpenAI-compatible
        ▼                                                        │
 serve.py  (Python standard library)  ◀──── jobs ────────────────┘
   static files, live reload, project/plan/render/notes API, AI jobs
   storage.py (SQLite and assets) · storage_backup.py (local snapshots)
        │
        ▼
 app folder (read-only code): serve.py · src/ · assets/ · models/ (built-in catalog) · projects/ev/plan.json (sample)
 data home (~/.homeplot/ or HOMEPLOT_HOME):
   homeplot.db (SQLite) · assets/ · projects/<id>/(plan.json, renders/, notlar/) · models/ (AI overlay) · jobs/ · backups/
```

## Principles

- **Local-first.** The server binds `127.0.0.1`. Connected browsers share designs and assets through the local server.
  Browser preferences and unsent recovery copies stay on the device.
- **Files are the contract.** An AI never talks to the page. It reads and writes the same files the app does
  (`plan.json`, `notlar/*.md`, `models/src/<id>.mjs` → `models/<id>.glb`), and the page reloads itself (`/__version`).
  So any agent (Claude Code, Codex, a script) can work on a Homeplot folder, and every AI output is checked by the same
  validators before it lands.
- **Double-click, no install.** Python 3 standard library only on the server; no build step for the page. Node.js is a
  developer dependency (tests, GLB export).
- **macOS first.** The first release supports macOS: `Homeplot.command`, Python 3.9+ (Apple's Command Line Tools
  version or newer), Node 22.15+ for the model sandbox; CI runs the tests there with Python 3.9 and 3.12. The code is
  POSIX (no Windows paths), and the suite also runs on Linux, where agents develop (a CI job checks it), but Linux is
  not a supported platform. Windows and Linux support lives on the branch `platform/windows-linux`, to be ported back
  after the macOS MVP. macOS specifics: the temp dir is a symlink (`/var` → `/private/var`), so every path handed to
  Node's permission model is a real path; the default file system is case-insensitive (new ids are compared
  lowercased); `serve.py` does no reverse DNS lookup at start (`Server.server_bind`).

## Data

| What | Where | Format |
|---|---|---|
| A home (walls, openings, rooms, starting items) | `~/.homeplot/projects/<id>/plan.json` (sample seeded from repo `projects/ev/plan.json`) | see `CLAUDE.md` → Projects |
| The design (items, paint, floors, notes, variants) | `~/.homeplot/homeplot.db` (SQLite per project and variant) | `state.js` `VERSION` + `migrate()` |
| Notes and catalog requests (readable copies) | `~/.homeplot/projects/<id>/notlar/` (`notlar.md`, `istekler.md` + photos; served via `/notlar/`) | written by the app |
| Renders | `~/.homeplot/projects/<id>/renders/` | JPEG/PNG + camera `.json` |
| Catalog models | Built-in `models/` + AI-generated overlay in `~/.homeplot/models/` (`models.json`, `<id>.glb`, `src/<id>.mjs`) | `models/README.md` |

## Local storage and recovery

The application uses Python's `sqlite3` inside one unified user data folder (`<home>`, defaulting to `~/.homeplot` and
following `HOMEPLOT_HOME` or the directory of `HOMEPLOT_CONFIG`). The app/checkout folder itself stays stateless and
read-only at runtime: moving, renaming or upgrading the app folder keeps all projects, designs, renders, assets, AI
models, jobs and backups intact. On first start, the built-in sample (`projects/ev/plan.json`) is seeded into
`<home>/projects/ev/plan.json`; if an older split-layout store (`<home>/stores/<sha256>/` plus checkout `projects/`,
`notlar/`, `jobs/` or AI models) is present, it is migrated non-destructively into `<home>/` while leaving the originals
untouched. To move to another computer, use the portable project export. Private files (`homeplot.db`, `assets/`,
`backups/`, `config.json`, `token`, `jobs/`) are outside the static HTTP API.

- `homeplot.db` uses WAL, foreign keys, a five-second busy timeout and schema version 1 in `PRAGMA user_version`.
  Each storage request opens a connection. A write transaction checks the project revision and replaces all variants,
  their order, the active and previous selection, and shared notes and requests together.
- `projects`, `variants` and `shared_data` reconstruct the existing save shape. `photos` and `user_models` link to
  SHA-256 filenames in `assets/photos/` and `assets/models/`. Projects share immutable content. Deletion removes
  links. Unreferenced blobs, including unfinished uploads, can remain on disk and are excluded from snapshots.
- `src/design-storage.js` provides synchronous memory storage for `variantStore`. A tab journals unsent changes
  under `ev-recovery:<scope>:<project>:<uuid>` (where `<scope>` is the SHA-256 of the resolved `<home>` path) and
  queues a conditional PUT after 400 ms. Only the latest acknowledged snapshot clears its journal. Stale revisions offer
  download and reload. Recovery with a matching revision needs confirmation. A blocked or full local store limits
  close-time recovery.
- `src/storage-migration.js` offers the old browser saves, IndexedDB assets and `design-backup.json` on first use.
  The user selects the source. Staged files become visible when the transaction verifies counts and records
  the import in `migrations`. The original sources remain available. Retry from the project's storage settings.
- `backups/` holds daily, manual and pre-restore snapshots. The first managed change of the day triggers a
  SQLite backup and copies referenced assets, plans, render files (including camera metadata) and AI-generated models
  from `<home>/models/`. Seven daily snapshots are kept. A missing or damaged asset is left out with a log line. A
  failed daily snapshot never blocks an edit: it is retried after 10 minutes and shown in Ayarlar. Manual and safety
  snapshots have no automatic expiry; the user can delete them. Snapshots exclude browser preferences, unsent changes,
  legacy data, AI configuration, the built-in catalog and the readable notes mirror.
- Project writes, AI plan changes and backups share a process lock. Restore verifies the manifest, file digests,
  database integrity and references before making a safety snapshot, and stops if that snapshot fails. Everything lives
  in one data folder on one volume, so restore stages in `<home>`, rolls back file swaps on errors and restores SQLite
  with fresh design revisions. Close other tabs before restoring. A power loss during filesystem swaps can require the
  safety snapshot. Avoid external edits during backup or restore.

## AI runners

Every AI task is a **job** with a kind, inputs from disk or the request, and outputs that are validated before they are
written. A job can run on one of four **runners**:

1. **Claude Code (subscription).** The user's own `claude` CLI, on their Claude plan. Interactive: the user runs
   `claude` in the folder and asks (workflows in `.claude/workflows/`, rules in `CLAUDE.md`). From the app: the server
   starts `claude -p "<task>"` headless in a throwaway work folder that holds only copies of the job's inputs (not in
   the repo), so the same job buttons work without a terminal.
2. **Codex (subscription).** The signed-in `codex` CLI runs the same jobs in a temporary folder with a dedicated
   filesystem permission profile and tool network access disabled. Photos are attached with `--image`.
3. **Gemini (subscription).** The signed-in Antigravity CLI (`agy`) runs the same jobs headless in a temporary folder
   with `--mode accept-edits`, `--sandbox`, `--disable-slash-commands`, and per-session `--settings` restricting access
   to the workspace and denying shell, web, and MCP tools.
4. **Model API (any provider).** The server calls the provider's HTTP API with the user's key: Anthropic Messages API
   or any OpenAI-compatible Chat Completions endpoint (OpenAI, OpenRouter, Google Gemini's OpenAI endpoint, a local
   Ollama / LM Studio). The model returns structured output (JSON or one source file); the server validates it and
   writes it. No tool loop, no shell access for the model.

### Job kinds

| Kind | Input | Output (validated) | Runners |
|---|---|---|---|
| `plan-from-image` | floor-plan image(s), project name, optional known measure (e.g. "entrance door 90 cm") | new `projects/<id>/plan.json` (`valid_plan` + geometry check `tools/check-plan.mjs`) | API, Claude Code, Codex, Gemini |
| `model-from-request` | catalog request id (`notlar/istekler.md`) or text + photos, w × d × h | one source file → built in the node permission sandbox → meta whitelist, scaled to its catalog size → photo review when references exist (0–2 rounds, default 1, headless Chrome render beside the photos, corrected source rebuilt the same way) → the server installs `models/src/<id>.mjs`, `models/<id>.glb`, the `models.json` entry | API, Claude Code, Codex, Gemini (all need Node 22+) |
| `fix-notes` | the project's open notes (+ photos) | an edited copy of the project's `plan.json` (no code changes: those need an interactive `claude`) | Claude Code, Codex, Gemini |
| `photo-from-render` | one picture of a camera angle + design facts and wishes (untrusted data in the prompt) | one JPEG/PNG (signature, dimensions, size) added to the render gallery, marked `ai` in its camera file | only runners that can generate images: Codex, Gemini (agy), OpenAI / Gemini image API (`ai/photo.py` `capability`) |

`photo-from-render` uses the same work folder and flags as the other jobs (no extra permissions). The picture is made by
the CLI's own image tool, which stores it in the CLI's data folder; the server reads that one file by the run's id.

### Keys and safety

- Keys live in `~/.homeplot/config.json` (user-only file permissions where the OS allows) or environment variables
  (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `HOMEPLOT_API_KEY`). Never in the repo, never sent back to the browser
  (the API reports only whether a key is set).
- Every state-changing request (PUT/POST/DELETE) must come from the app itself: the server checks `Host` (localhost /
  127.0.0.1 only, against DNS rebinding) and `Origin` (absent or the server's own), so a web page you visit cannot write
  your plan or start paid jobs.
- **Access token.** Every `/api/*` request, every write and `notlar/` need the per-install token from `~/.homeplot/token`
  (user-only file): scripts send `X-Homeplot-Token`, browsers get an HttpOnly SameSite=Strict cookie from the launcher's
  `?t=` link. Another local user or a stray local process cannot change the AI config, read jobs or start paid jobs; a tab
  without the token can still look at the plan (read-only, with a banner).
- **What is served.** An allow-list of static paths (app code, assets, models, docs, plans, renders): never `.git`, `jobs/`,
  `.claude/` or the server's own code. Pages carry a Content-Security-Policy (scripts from the repo and jsDelivr, inline
  scripts by hash, no framing) and the UI never puts untrusted text (plan, room, model names, DXF texts) into `innerHTML`;
  plan and room names are validated (no `<` `>`, no control characters).
- **Keys stay with their host.** Changing the provider or base URL drops the stored key; plain `http://` only for a
  loopback model server; provider redirects are refused, so a key is only ever sent to the address it was entered for.
- AI output never overwrites an existing project: `plan-from-image` creates a new project id; models get a new id.
  `fix-notes` replaces the project's plan only if the edit adds no plan error and the plan did not change while the
  job ran; the old plan stays in `jobs/<id>/plan-before.json`. The check and the write (and those of its undo) hold the same per-project
  lock as a plan PUT (`ai/files.py` `lock_for`, shared with serve.py), so an edit saved from the app in between is
  never overwritten; every write goes through a unique temp file (`write_atomic`).

What is a boundary and what is not:

| Layer | Boundary? | What it does |
|---|---|---|
| Node permission model (`node --permission`, Node 22+; `--experimental-permission` on 20) for model sources | **yes** (file system, processes) | `models/export.mjs --sandbox`: read only three.js, `src/catalog.js`, `src/usermodels.js`, `models/export.mjs`/`meta.mjs` and the one source; write only one temp folder; no child processes, workers, addons or WASI; empty environment. A node without it builds no model at all. It does **not** cover signals (`process.kill` reaches any process of the user, the server included), process priorities, host information (`os`, `process.report`) or the network (Node 20/22 have no network permission): the next row closes those. |
| Lockdown in the sandboxed child (`models/export.mjs` `lockdown()`, trusted code that runs before the source is imported) | **yes** for the routes it lists, in-process (a Node bug in the loader hooks would be one) | Every Node builtin except a short harmless list (`BUILTINS_OK`: fs, path, url, util, buffer, events, stream, crypto, zlib, …) is refused by a `module.registerHooks` resolve hook (static and dynamic `import`, `data:` modules, `import.meta.resolve`, `require`) and by a wrapped `process.getBuiltinModule`: no net, http(s), http2, tls, dgram, dns, os, child_process, worker_threads, cluster, inspector, vm, v8, module, repl. `process.kill`, `_kill`, `_debugProcess`, `setuid`/`setgid`/…, `dlopen`, `binding`, `_linkedBinding`, `abort`, `chdir`, `execve`, `report` and `mainModule` are replaced (non-writable, non-configurable); `fetch`, `WebSocket`, `EventSource`, `XMLHttpRequest`, `navigator` are removed. The child refuses pipe/socket stdio (a pipe handle could open another connection), so both parents give it files. Without `module.registerHooks` (Node < 22.15) no model is built. `tests/models-sandbox.test.mjs` probes each route (`tests/fixtures/models/escape-probe.mjs`). **Not covered:** CPU and memory inside the limits (180 s timeout, 1 GB heap), `process.exit`, reading the allowed files. |
| Build limits in the parent (`ai/sandbox.py build_model`, `models/export.mjs exportId`) | **yes** for disk use | The build folder is measured while it runs and the build is killed past 64 MB (POSIX: also `RLIMIT_FSIZE` = 64 MB per file); 180 s timeout; the output folder is removed after the parent has read the GLB and entry. |
| Claude Code work folder + flags (`--restricted`, `--tools Read,Write,Edit`, `--permission-mode dontAsk`, `--strict-mcp-config`, `--safe-mode`) | **mostly** (enforced by the Claude Code CLI, not by the OS) | Claude runs outside the repo in a temp folder with copies of the inputs, without shell, web or MCP tools; project/user settings, hooks and `CLAUDE.md` are not loaded, so a file planted in the folder changes nothing. It runs as the user: the confinement of its file tools is the CLI's, so a CLI bug would be one. A `claude` without these flags is refused. |
| Server-side validation of every output | **yes** for what lands in the repo | The server reads one output file back and checks it with the repo's own validators (`valid_plan`, `tools/check-plan.mjs` run by the server, the meta whitelist, a GLB header check); only then it moves it into `projects/` or `models/`. |
| Minimal subprocess environment (`ai/sandbox.py env()`) | **yes** for secrets in env vars | node gets PATH/TEMP/LANG only; `claude` also gets its home, proxy settings and `CLAUDE_CODE_OAUTH_TOKEN`. No `*_API_KEY` / `*_TOKEN` otherwise; `ANTHROPIC_API_KEY` is never passed to `claude` (it would bill that key instead of the subscription). |
| `MODEL_DENY` / `MODEL_IMPORTS` regex in `ai/jobs.py` | **no** | A cheap first filter that sends obvious mistakes back to the model; unicode escapes, string concatenation, `(()=>{}).constructor`, `export … from` pass it. |
| Prompt rules ("change no other file") | **no** | Guidance for the model only. |

Interactive use (`claude` in the folder, `node models/export.mjs <id>` by hand) is the user's own session: the export
still builds in the sandbox, but Claude there has whatever tools the user allows.

### Status

| Piece | State |
|---|---|
| File contracts, HTTP API, live reload | done |
| Claude Code interactive + `glb` workflow | done |
| Jobs API, runners, providers, settings UI | done |
