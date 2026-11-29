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
        │
        ▼
 disk: projects/<id>/plan.json · projects/<id>/renders/ · notlar/ (notes, requests, photos) · models/ (GLB catalog)
```

## Principles

- **Local-first.** The server binds `127.0.0.1`. The design lives in the browser (localStorage / IndexedDB); the plan,
  renders, notes mirror and models live on disk. No account, no Homeplot server.
- **Files are the contract.** An AI never talks to the page. It reads and writes the same files the app does
  (`plan.json`, `notlar/*.md`, `models/src/<id>.mjs` → `models/<id>.glb`), and the page reloads itself (`/__version`).
  So any agent (Claude Code, Codex, a script) can work on a Homeplot folder, and every AI output is checked by the same
  validators before it lands.
- **Double-click, no install.** Python 3 standard library only on the server; no build step for the page. Node.js is a
  developer dependency (tests, GLB export).
- **Cross-platform.** Windows, macOS, Linux; CI runs the tests on all three.

## Data

| What | Where | Format |
|---|---|---|
| A home (walls, openings, rooms, starting items) | `projects/<id>/plan.json` | see `CLAUDE.md` → Projects |
| The design (items, paint, floors, notes, variants) | browser localStorage, per project | `state.js` `VERSION` + `migrate()` |
| Notes and catalog requests (readable copies) | `notlar/[<id>/]notlar.md`, `istekler.md` + photos | written by the app |
| Renders | `projects/<id>/renders/` | JPEG/PNG + camera `.json` |
| Catalog models | `models/models.json`, `models/<id>.glb`, sources `models/src/<id>.mjs` | `models/README.md` |

## AI runners

Every AI task is a **job** with a kind, inputs from disk or the request, and outputs that are validated before they are
written. A job can run on one of two **runners**:

1. **Claude Code (subscription).** The user's own `claude` CLI, on their Claude plan. Interactive: the user runs
   `claude` in the folder and asks (workflows in `.claude/workflows/`, rules in `CLAUDE.md`). From the app: the server
   starts `claude -p "<task>"` in the repo folder (headless), so the same job buttons work without a terminal.
2. **Model API (any provider).** The server calls the provider's HTTP API with the user's key: Anthropic Messages API
   or any OpenAI-compatible Chat Completions endpoint (OpenAI, OpenRouter, Google Gemini's OpenAI endpoint, a local
   Ollama / LM Studio). The model returns structured output (JSON or one source file); the server validates it and
   writes it. No tool loop, no shell access for the model.

### Job kinds

| Kind | Input | Output (validated) | Runners |
|---|---|---|---|
| `plan-from-image` | floor-plan image(s), project name, optional known measure (e.g. "entrance door 90 cm") | new `projects/<id>/plan.json` (`valid_plan` + geometry check `tools/check-plan.mjs`) | API, Claude Code |
| `model-from-request` | catalog request id (`notlar/istekler.md`) or text + photos, w × d × h | `models/src/<id>.mjs` → `node models/export.mjs <id>` (size within 2 cm) | API (needs Node), Claude Code (`glb` workflow) |
| `fix-notes` | the project's open notes | plan/code edits | Claude Code only (needs a tool loop) |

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

### Status

| Piece | State |
|---|---|
| File contracts, HTTP API, live reload | done |
| Claude Code interactive + `glb` workflow | done |
| Jobs API, runners, providers, settings UI | in progress (see `ROADMAP.md`) |
