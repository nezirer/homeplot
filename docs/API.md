# Homeplot local HTTP API

`serve.py` listens on `http://127.0.0.1:8780` (port = first argument). All paths are relative to that. Project ids
match `^[a-z0-9-]{2,40}$`; project `ev` is the default project and is never deleted or overwritten by a copy.
JSON bodies are UTF-8 (a BOM is accepted). Errors are HTTP status codes with a short reason (`/api/*`: JSON `{ error }`).

## Access token

Every `/api/*` request, every PUT/POST/DELETE and every GET/HEAD under `notlar/` needs the install's access token,
else **401**. Reading the app, plans, renders, `/__projects` and `/__version` stays open (read-only viewing).

- The token is in `~/.homeplot/token` (made on first start, folder 0700, file 0600; env `HOMEPLOT_HOME` = another folder,
  else the folder of `HOMEPLOT_CONFIG`). Env `HOMEPLOT_TOKEN` sets it explicitly (tests).
- **Scripts and agents:** send it as the header `X-Homeplot-Token: $(cat ~/.homeplot/token)`.
- **Browsers:** the launcher opens `http://localhost:8780/?t=<token>` (also printed in the terminal). `GET` of any page with
  `?t=<token>` answers 303 to the same URL without `t` and sets the cookie `hp_token_<port>` (HttpOnly, SameSite=Strict,
  Path=/, 400 days); same-origin requests then carry it. A wrong `t` redirects without a cookie. A tab without the cookie
  shows a banner ("Bu sekme Homeplot'a bağlı değil…").
- `GET /__auth`: 204 with a valid token (header or cookie), else 401. `GET /__homeplot`: `{ "app": "homeplot" }` (open; a
  second start checks it before opening the browser on a busy port).

## Static files

Only an allow-list is served: files in the repo root with `.html .js .mjs .css .md .json .svg .png .ico .txt`,
everything under `assets/`, `models/` (with AI-generated models from `<home>/models/` overlaid onto built-in `models/`,
and `/models/models.json` merged), `docs/`, the scripts in `tools/` (the page imports `tools/check-plan.mjs`),
`projects/<id>/plan.json`, `projects/<id>/renders/<render>` (+ its `.json`) (from `<home>/projects/`) and `notlar/`
(token, backed by `<home>/projects/<id>/notlar/`). Any path segment starting with `.` (`.git`, `.claude`, temp files),
`jobs/`, `tests/`, `ai/`, `node_modules/`, `__pycache__/`, `serve.py`, private data-home files (`homeplot.db`, `token`,
`config.json`, `assets/`, `backups/`) and folder listings are 404. Every response carries `X-Frame-Options: DENY`,
`X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` and a `Content-Security-Policy` (`script-src 'self'
https://cdn.jsdelivr.net` + the sha256 of each inline `<script>` of the page, computed when the page is served;
`object-src 'none'`, `base-uri 'none'`, `frame-ancestors 'none'`). So: no inline event handlers (`onclick="…"`) and no
`javascript:` URLs in pages; an inline script is fine (its hash follows edits).

## Projects and plans

| Method | Path | Does |
|---|---|---|
| GET | `/__projects` | `[{ id, name }]`, every `projects/<id>/plan.json` |
| GET | `/projects/<id>/plan.json` | the plan with a strong `ETag` for its current contents |
| PUT | `/projects/<id>/plan.json` | create or replace a plan. Body = plan JSON (≤ 2 MB) with `name`, `wallH` (1-10), `faceWalls`, `openings`, `rooms`, `defaultItems`; the plan name and every room name (`rooms[i][0]`) 1-80 characters without `<`, `>` or control characters; written atomically (unique temp file, one writer per project), one row per line. Header `If-None-Match: *` = create only: 412 when the plan exists or the id still has stored data. Header `If-Match: <ETag>` = update only if the plan still matches that revision, otherwise 412. A successful write returns the saved revision in `ETag`. Unconditional writes remain available for existing API clients. 400 bad JSON/plan or Content-Length, 413 size |
| GET | `/projects/<id>/design-backup.json` | legacy design copy written by older versions (token needed; gitignored; 404 = none). The app only reads it for the import into server storage |
| DELETE | `/projects/<id>` | removes SQLite project data, photo links and the `<home>/projects/<id>/` folder including its renders and `notlar/` (403 for `ev`, 404 unknown) |
| POST | `/projects/<new>/copy-from/<src>` | copies design variants, shared data, photo links and renders into new (both plans must exist; 403 target `ev`, 409 target has data or renders, 507 disk) |

Plan format: see `CLAUDE.md` → Projects. Coordinates in metres, +y up on the plan.

## Design and asset storage

All routes below require the access token. A project must have a plan. The design revision is independent of the
plan revision. Keep the quoted `ETag` from GET or the last successful write and send it unchanged as `If-Match`.
Missing or stale preconditions on design writes and migrations return 412. Re-read before resolving a conflict.

| Method | Path | Contract |
|---|---|---|
| GET | `/api/projects/<id>/design` | `{index, designs, migrated, scope}` and `ETag`. A fresh project has a null index and empty designs. |
| PUT | `/api/projects/<id>/design` | Complete `{index, designs}` up to 32 MiB. Returns `{saved:true}` and new `ETag`. |
| GET | `/api/projects/<id>/photos` | Array of photo keys, including `sky-photo` if present. |
| GET / PUT / DELETE | `/api/projects/<id>/photos/<key>` | JPEG, PNG or WebP bytes up to 15 MiB. Keys match `[a-zA-Z0-9_-]{1,128}`. |
| GET | `/api/models` | Array of user model metadata shared by all projects. |
| GET / PUT / DELETE | `/api/models/<id>` | GLB bytes up to 30 MiB. GET also returns URL-encoded JSON metadata in `X-Model-Meta`. PUT requires `X-Model-Meta` with URL-encoded JSON containing `id,name,cat,w,d,h` in metres. IDs match `u-[a-z0-9]{6}`. Conflicting IDs or deletion of a model used in a design or plan return 409. |
| PUT | `/api/storage/photos`, `/api/storage/models` | Stage binary content for import. Returns `{digest}`. |
| POST | `/api/projects/<id>/migrate` | Conditional import up to 32 MiB. Returns verified `{counts}` and new `ETag`. |
| GET | `/api/storage/projects` | Ids of all projects with stored data, also those whose folder was deleted by hand. A new project must not use them. |
| GET / POST | `/api/storage/backup` | GET returns `{names, problem, missing}`: local snapshots, newest first; why today's automatic snapshot failed (or `null`); how many photos and models have lost their file. POST creates a complete manual snapshot and returns `{name}`. |
| DELETE | `/api/storage/backup/<name>` | Deletes one local snapshot. 204, or 404 for an unknown name. |
| POST | `/api/storage/restore` | Send `{name}` from the list. Validates the snapshot, attempts a safety snapshot of current data, replaces all managed projects and returns `{safety}` with the safety copy's name (or `null` if current data was too damaged to snapshot). |

`index` contains `active`, optional `prev` and an ordered `list` of `{id,name}`. The keys of `designs` match the
list and include `main`. The main save carries the project's notes and requests. A single main save can omit the index.

A migration adds `source` (browser, backup, server or import), `photos` as an array of `{key,digest}`, `models`
as an array of `{key,digest,meta}` and `counts` with integer fields `designs,variants,photos,models`. The server
source preserves the current design. Asset conflicts abort the transaction. Reusing identical assets is safe.
Storage failures return 500 or 507 for insufficient space.

## Renders

| Method | Path | Does |
|---|---|---|
| GET | `/projects/<id>/renders/` | `[{ file, ts, variant, w, h, cam? }]`, newest first. Append `?cards` to omit camera data and include optional JPEG data URLs (`preview`) for the first four images |
| PUT | `/projects/<id>/renders/<ms>-<variant>-<w>x<h>.jpg\|png` | stores an image (≤ 15 MB, JPEG/PNG signature checked); optional header `X-Cam: <JSON ≤ 2 KB>` stored beside it. With a camera, `X-Preview` accepts a JPEG data URL up to 12000 characters |
| DELETE | same path | removes the image and its camera file |

The camera file of a picture made by `photo-from-render` also carries `ai: { runner, model, ref }` (`ref` = the gallery
file it was made from); a reference stored only for that purpose carries `ref: true` and the app's gallery does not list
it. `?cards` drops such references and adds `ai: true` to AI pictures. Copy-from and project backups carry both.

## Notes mirror

Stored inside `<home>/projects/<id>/notlar/` (including `ev` in `<home>/projects/ev/notlar/`) and served only with the
access token:

| Method | Path | Does |
|---|---|---|
| PUT | `/notlar/<file>` | project `ev`: `notlar.md`, `istekler.md`, `n<id>-*.jpg`, `k<id>-*.jpg` (≤ 15 MB) |
| PUT | `/notlar/<id>/<file>` | same for another project (its plan must exist) |

## Live reload

`GET /__version?p=<id>` returns a number that changes when code, built-in or user `<home>/models/`, or that project's
plan change. The page polls it while live reload is enabled. Without `?p`, every project's plan counts.

## Request checks (every endpoint)

- `Host` must be `localhost:<port>` or `127.0.0.1:<port>`, else 403 (DNS rebinding).
- A PUT/POST/DELETE that carries an `Origin` header must come from `http://localhost:<port>` or
  `http://127.0.0.1:<port>`, else 403 (another web page cannot write plans or start paid jobs). No `Origin` (curl,
  scripts) is fine.
- Then the access token (above): 401 without it.

## Design chat

All chat endpoints require the access token. Both POST endpoints accept JSON up to 12 MiB and run synchronously.
An optional `image` must be a base64 JPEG, PNG or WebP data URL (7 MiB decoded maximum).
Homeplot sends the supplied content to the selected runner. Include only the necessary project data.
Homeplot does not save a transcript or modify projects. CLI tools and providers may retain their own history.

- `GET /api/chat/scope` returns `{scope:string}`, an opaque identifier for the current runner and
  API settings, valid for the lifetime of this server process. Separate conversation history by scope.
  Pass the optional `scope` field on both POST endpoints to reject changed destinations before dispatch
  (409). Per-request model overrides require an unscoped request with independent history.
- `POST /api/chat` accepts `{messages:[{role,content}],context:{...},tools:string,image?}`
  and returns `{reply:string,actions:object[]}`. Send 1–100 nonempty text messages with roles
  `user` or `assistant`, ending with the user. The attachment belongs to that last message.
  Vision support depends on the selected model. The frontend supplies action instructions and schema
  as plain text in `tools`. The server checks the JSON envelope and never executes actions or code.
  Treat results as untrusted. Render replies as text and validate each action against a local allowlist,
  including argument types, bounds and permissions, before applying it.
- `POST /api/chat/image` accepts `{prompt:string,image?}` and returns `{image:dataURL}`.
  Requires the API runner with an OpenAI-compatible Images API. Without an image it calls
  `/images/generations` with JSON. With an image it calls `/images/edits` with multipart form data.
  The provider must return `data[0].b64_json` as PNG up to 7 MiB. Remote URLs are never fetched.
  CLI runners, Anthropic and chat-only endpoints cannot generate or edit images here.

Optional `runner` and `model` fields override settings for one request. Chat uses the configured runner
or, when unset, the configured API then the first available CLI (`claude-code`, `codex`, `gemini`).
API chat uses the saved model. CLI chat uses the CLI default unless overridden and runs in a temporary
directory with command tools disabled. Client disconnects cancel the local CLI process.
Remote API requests already dispatched may still finish and incur charges. Image requests use a saved `gpt-image-*` model or default to
`gpt-image-1`. Supply `model` for other compatible image models. No retry on another runner.
Errors return `{error:string}` with 400 for invalid input, 401/403 for access checks, 409 for unavailable
configuration, 413 for oversized requests or 502 for runner failures and malformed responses.

## AI jobs

Design: `ARCHITECTURE.md` → AI runners. Code: `ai/` (`config.py` keys and settings, `providers.py` model APIs,
`claude_code.py` the `claude` CLI, `jobs.py` queue and validators, prompts in `ai/prompts/<kind>.md`).

| Method | Path | Does |
|---|---|---|
| GET | `/api/ai` | `{ runners: { "claude-code": { available, version, limit? }, codex: { available, version, usage? }, gemini: { available, version }, api: { configured, usage? } }, config: { runner, provider, baseUrl, model, reviewRounds, keySet }, photo: { "claude-code": { available: false }, codex, gemini, api: { available, model } } }` (`photo` = who can generate a picture, see `photo-from-render`). The key is never returned. `limit` = the last usage limit of the Claude subscription the CLI reported (any job or the probe below; `~/.homeplot/claude-limit.json`): `{ at: ms, status, windows: { five_hour?, seven_day?: { used: 0..1 \| null, resetsAt: unix s \| null, status } } }`, numbers and known words only. `codex.usage` = `{ at, windows: { primary?, secondary?: { used: 0..1, resetsAt, minutes } } }` from a `rate_limits` object in the Codex `--json` stream (field names unconfirmed for `codex exec`: absent until it sends one); `api.usage` = `{ at, host, requests?, tokens?: { limit, remaining, resetsAt } }` from the last model-API response's `anthropic-ratelimit-*` / `x-ratelimit-*` headers (`~/.homeplot/usage.json`; never a request of its own). Gemini (agy) reports nothing |
| POST | `/api/ai/claude-limit` | one tiny `claude -p` run (same locked-down flags, empty temp folder) only to read the usage limit → 200 `{ limit }`. 409 no Claude Code, 502 the run failed |
| PUT | `/api/ai/config` | body `{ runner?, provider?, baseUrl?, model?, reviewRounds?, apiKey? }` (absent = unchanged, `""`/`null` = back to the default, `apiKey: ""`/`null` removes the key) → 200 with the GET body. **A change of the effective provider or base URL removes the stored key** unless the same body brings a new `apiKey`; the answer then has `keyCleared: true` (the UI says "Adres değişti, anahtarı yeniden gir"). 400 for an unknown field, `runner` not `api`/`claude-code`/`codex`/`gemini`/null, `provider` not `anthropic`/`openai`, `baseUrl` not https (`http://` only for a loopback host), `model` > 200 chars. 500 when the config file exists but cannot be parsed (it is never overwritten then) |
| POST | `/api/jobs` | body `{ kind, project?, runner?, model?, input }` → 202 `{ id }`. 400 bad input, 409 the runner is not available / not configured |
| GET | `/api/jobs` | every job (last 50), newest first |
| GET | `/api/jobs/<id>` | `{ id, kind, project, runner, model?, state, created, started?, finished?, title?, log: [str], result?, error?, undone?, progress? }` (`progress`, only while running: `{ stage?, step?, of?, round?, rounds?, since, activity?: { tool, target } }`; model jobs: stages `draw`, `build`, `render`, `review`, `install`; `activity` = Claude's latest tool call, e.g. `Read` + a file name) (`title`: the new project's name, the request's first line or the project's name); `state` = `queued` \| `running` \| `done` \| `failed` \| `cancelled`; times in epoch ms. 404 unknown |
| POST | `/api/jobs/<id>/undo` | fix-notes only: puts `jobs/<id>/plan-before.json` back as the project's `plan.json`, only while that plan is still exactly what the job wrote (`result.afterHash`). 204; 404 not a done fix-notes job that changed the plan; 409 already undone (`undone`: epoch ms) or the plan changed since |
| POST | `/api/jobs/<id>/cancel` | 204 (also for a finished job: no-op). Stops a running CLI job; an API call in flight is abandoned and its result discarded. 404 unknown |

- **Config:** `~/.homeplot/config.json` (env `HOMEPLOT_CONFIG` = another path), written atomically, mode 600 where the OS
  has it (folder 0700). Without a key in the file: `HOMEPLOT_API_KEY`, then `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` (by provider),
  and only while `baseUrl` is the provider's default (a custom address needs its key in the config).
  `baseUrl: ""` = the provider default (`https://api.anthropic.com`, `https://api.openai.com/v1`); `model` reports the
  effective model (defaults `claude-sonnet-5-5`, `gpt-4o`). `api.configured` = a key is set, or the provider is
  `openai` with a `localhost`/`127.0.0.1` base URL (Ollama, LM Studio need no key).
- **Photo review** — `reviewRounds` accepts 0 (off), 1 (default) or 2. Model jobs use the setting at submission time. Jobs without reference photos skip review. All builds still undergo validation.
- **Drawing model** — For `model-from-request`, supply an explicit `runner` and optional `model` (1–200 characters, matching `[A-Za-z0-9][A-Za-z0-9._:/+@-]*`). The override applies only to this job, including its review rounds. Omitting it uses the runner default.
- **Runner choice:** the body's `runner`, else the config's, else `api` when configured, else an available CLI (Claude Code, then Codex, then Gemini).
  `fix-notes` uses the selected CLI or the same CLI order when the config is automatic or API.
  `codex` checks `codex --version` and the required `codex exec` flags (env `HOMEPLOT_CODEX` overrides the executable).
  `gemini` checks `agy --version` and the required `agy --help` flags (env `HOMEPLOT_GEMINI` overrides the executable).
  `claude-code` = `shutil.which('claude')` answers `claude --version` (env `HOMEPLOT_CLAUDE` = another executable).
- **Queue:** background threads: up to 2 `model-from-request` jobs at the same time (`MODEL_WORKERS`), other kinds one at a time
  and without waiting for drawings. Each job is written to `<home>/jobs/<id>/` (mode 0700 where the OS has modes; env
  `HOMEPLOT_JOBS_DIR` = another folder): `job.json`, `input.json`, its images, the model answers (`answer-<n>.txt`) or
  what Claude wrote (`answer.json`, `model.mjs`, `plan-after.json`). Older than the last 50 are removed. While a job installs its output, `job.json` carries `pending: { project | model }`; a cancel that comes
  after the install, or a restart that finds the job still queued/running, removes that project / model again (the job
  is `failed` after a restart). Ids: `<yyyymmdd>-<hhmmss>-<6 random>` (`^[a-z0-9-]{6,40}$`, random from `secrets`).
- **api runner:** redirects are never followed (the job fails with "provider redirected to …; refusing to send the
  key"), so the key only reaches the configured host. One model call (`anthropic`: `POST <base>/v1/messages`, `x-api-key`, `anthropic-version: 2023-06-01`,
  images as base64 blocks; `openai`: `POST <base>/chat/completions`, `Authorization: Bearer`, images as `image_url` data
  URLs), `max_tokens` 16000, timeout 300 s (env `HOMEPLOT_AI_TIMEOUT`). The answer's first ```` ```json ```` (plan) or
  ```` ```js ```` (model) block is validated; on errors the model gets them back once, then the job fails.
- **claude-code runner:** `claude -p --output-format json --restricted --tools Read,Write,Edit --allowedTools
  <same> --disallowedTools Bash,WebFetch,WebSearch --permission-mode dontAsk --strict-mcp-config --mcp-config
  '{"mcpServers":{}}'` (+ `--safe-mode`, `--permission-prompts none`, `--no-session-persistence` when `claude --help`
  lists them; a `claude` without the others fails the job: "update it"), prompt on stdin, cwd = a fresh temp folder
  outside the repository with copies of the inputs only: plan-from-image the images (output `plan.json`);
  model-from-request the photos (output `<id>.mjs`; the prompt describes the primitive kit); fix-notes `plan.json`,
  `notlar.md` and the note photos `n<id>-*.jpg` (output the edited `plan.json`). No shell: the server reads the output
  back (a plain file, no link, ≤ 4 MB) and validates it with its own validators; the folder is deleted afterwards. A plan or
  model that fails validation goes back once with the errors, in a fresh folder with the rejected file (all CLI runners).
- **codex runner:** `codex exec` reads the prompt on stdin and attaches job photos with `--image`. It uses the
  CLI's existing login and a permission profile for the temporary work folder with tool network access disabled.
  It ignores user config, disables hooks and MCP servers, and uses ephemeral sessions. Output files and validators
  are the same as for Claude Code. Install a current Codex CLI and run `codex login` to set it up.
- **gemini runner:** `agy` runs headless (`--input-format stream-json --output-format stream-json`) in the temporary
  work folder with `--mode accept-edits`, `--sandbox`, `--disable-slash-commands`, and per-session `--settings`
  blocking outside-workspace access and denying shell, web and MCP tools. It uses the CLI's existing login (no
  `GEMINI_API_KEY` is passed). Output files and validators are the same as for Claude Code. Install Antigravity CLI
  (`agy`) and run `agy login` to set it up.
- **Subprocess environment:** `node` (validators, model builds) gets only `PATH`, `TMPDIR`, `LANG`/`LC_*`. `claude` also gets
  `HOME`/`USER`/`LOGNAME`, `XDG_*`, `CLAUDE_CONFIG_DIR`, proxy variables, `NODE_EXTRA_CA_CERTS` and `CLAUDE_CODE_OAUTH_TOKEN`
  (its subscription login). No other `*_API_KEY` / `*_TOKEN`: in particular `ANTHROPIC_API_KEY` is never passed to
  `claude`, which would otherwise bill that API key instead of the user's Claude subscription.

### Model job input

- `GET /api/jobs/<id>/input` (token) returns a `model-from-request` job's own input `{ text?, requestText?, w?, d?, h?, category?, photos: number }`;
  `GET /api/jobs/<id>/input/<1-8>` returns that reference image (JPEG/PNG/WebP). Any other job kind, an unknown job or slot is 404.
  The failed/cancelled job card in the AI panel shows them beside the error.

### Catalog references

- `GET /api/catalog/<model>/references` returns `{ photos: number }` for an available drawing record.
  `GET /api/catalog/<model>/references/<number>` returns the original image for the 1-based slot. Both require the access token.
- A successful model job stores its drawing input and photos in `jobs/catalog-references/<model>/` (or under
  `HOMEPLOT_JOBS_DIR`). These folders outlive the job history's 50-entry limit. Earlier models can use their original job
  folder while it is retained.
- Submit a `model-from-request` job with `input: { referenceModel: "<model>" }` to draw a new catalog entry with the original
  text, measurements and photos. A running or queued redraw of the same entry returns 409, as does a duplicate active
  job for a project request. Previously completed jobs can be redrawn.

### Job kinds

| Kind | `input` | `result` | Checks before anything is written |
|---|---|---|---|
| `plan-from-image` | `{ name: 1-80 chars (UTF-16 units, as check-plan counts), images: [1-4 data URLs, JPEG/PNG/WebP, ≤ 7 MB each (4 as base64 fit the 40 MB body limit)], hint?: ≤ 2000 chars, scale?: [measurements, see below] }` | `{ project }` | `valid_plan` + `node tools/check-plan.mjs` (skipped with a log line without Node). Creates a NEW project: id from the name (as `slug()`), `-2`, `-3`… when taken, never `ev`, never an existing folder; `name` = the given name |
| `model-from-request` | `{ category?, requestKey?, request?: id in notlar/[<project>/]istekler.md, text?: ≤ 4000 chars, photos?: [≤ 4 data URLs], w?, d?, h?: metres 0.01-6 }` (request or text needed; size from the request line when not given; a request id not in the notes mirror is fine when `text` is given: the mirror only exists for projects opened in a localhost tab) | `{ model }` | A first filter (imports only `three`, `three/addons/…`, `../../catalog.js`; no `process`/`require`/`eval`/`fetch`/dynamic import…: easy to get around, not a security check). Then the build in Node's permission sandbox (`node --permission models/export.mjs --sandbox <src> <out>` with `--allow-fs-read` = three.js, `catalog.js`, `usermodels.js`, `package.json`, `models/export.mjs`, `models/meta.mjs`, the source; `--allow-fs-write` = the output folder only; no child process, worker, addon or WASI permission; empty environment; inside it, before the source runs, network/os/process/loader builtins, `process.kill` and the like and `fetch`/`WebSocket` are blocked (ARCHITECTURE.md → Keys and safety); stopped after 180 s or past 64 MB of output; a node without the permission model or `module.registerHooks` (Node < 22.15) fails the job). The server checks `meta` (whitelist of `models/meta.mjs`: `name` 1-60 chars without `<>`/control chars, `cat` Salon/Hol/Yatak odası/Mutfak/Banyo, `w/d/h` 0.01-6, `color` `#rrggbb`, `wall` bool, `req` int/null, `light` true/false/`{ kind: hang\|stand, y? }`, `link`/`price`/`brand`), the GLB header (≤ 30 MB), the size (within 2 cm of the asked size) and `meta.req` = the request id, and then runs the configured photo review rounds (`ai/render.py`: headless Chrome renders the build in four views, the model compares the render with the photos and may return a corrected source; a round with no change, a failed render (no Chrome, `HOMEPLOT_CHROME=off`) or a fix that fails these checks ends them and the last good build stays), and only then writes `models/src/<id>.mjs`, `models/<id>.glb` and the `models.json` entry (atomic). The id is the slug of the built `meta.name` (else of the request's first line). New id: not in `models/models.json`, `CATALOG`, `models/src/` or `models/*.glb` (compared lowercased). The whole job has a 2-minute limit (env `HOMEPLOT_MODEL_DEADLINE` seconds, for tests): a review round starts only while a quarter of it is left, a timeout during review installs the last good build, a timeout before any good build fails the job with `error` `model time limit exceeded` |
| `fix-notes` | `{ hint?: ≤ 2000 chars, notes?: ≤ 50 000 chars, photos?: [≤ 12 { name: "n<id>-….jpg", data: JPEG data URL }] }`, `project` required (`notes`/`photos`: the browser's open notes; when given they win over `notlar/[<project>/]notlar.md`, which is read (with only the photos named by its open notes, ≤ 12) when they are absent) | `{ summary, plan?: true, backup?: "jobs/<id>/plan-before.json", afterHash? }` | Claude Code, Codex or Gemini (400 for `runner: "api"`). The CLI edits a copy of the project's `plan.json` beside copies of `notlar.md` and its photos (plan changes only). The edited plan is applied (atomically) only if it adds no error that the old plan did not have (`valid_plan` + `tools/check-plan.mjs`) and the project's `plan.json` is unchanged since the job started (else the job fails and the edit is kept as `jobs/<id>/plan-after.json`); the old plan stays in `jobs/<id>/plan-before.json` (`POST /api/jobs/<id>/undo` puts it back). A cancel after the apply puts the old plan back |
| `photo-from-render` | `{ image: JPEG/PNG data URL (the studio framing), pose?: { mode: 2\|3, pos, target, fov, zoom }, wishes?: ≤ 300 chars, variant?, facts?: { view?, room?, floor?, light?, window?, items?: [≤ 40 { name, color?, w, d, h (cm) }] } }`, or `{ source: "<render file>", wishes?, variant?, facts? }`, or `{ retryOf: <photo job id> }`; `project` required; `model` not accepted | `{ project, render: "<file>" }` | Runners: `codex` (its built-in image tool, feature `image_generation`), `gemini` (agy's image tool), `api` (provider `openai` at `api.openai.com`: `POST /images/edits`, `gpt-image-2.6-sunburst`; or at `generativelanguage.googleapis.com`: `POST /v1beta/interactions`, `gemini-nano-banana-3`). Never `claude-code` (409). Without `runner`: the configured one if it can, else the first of codex, gemini, api. The picture is read from the CLI's own output folder for that run (`$CODEX_HOME/generated_images/<thread>/`, `~/.gemini/antigravity-cli/brain/<conversation>/`; a plain file, no link): JPEG or PNG signature, 256-8192 px a side, ≤ 15 MB; then written into the project's `renders/` under the project lock |

For model requests, optional `category` accepts `Salon`, `Hol`, `Yatak odası`, `Mutfak` or `Banyo`. It takes precedence over the generated category in the catalog and survives redraws. Omit it for automatic classification.

Browser catalog requests send `requestKey` (a v4 UUID) with their project, numbered request and current text. The job records the project and UUID on the catalog entry and uses the submitted text and photos. Existing number-only entries stay in the catalog without a verified association to a project request.

**`plan-from-image` `scale`** (optional; the start screen's Ölç step and the DXF import send it): `[{ image, a: [x, y], b: [x, y], m }]`,
1-10 entries. `image` = index into `images`; `a`, `b` = pixel coordinates in that image **as uploaded** (x right, y down from
the top-left corner; a client that downscales before upload converts to the downscaled pixels); `m` = the real length of
a-b in metres. 400 when: not 1-10 entries, an unknown key, `image` not an integer index, the image size cannot be read
from its header (JPEG SOF, PNG IHDR, WebP VP8/VP8L/VP8X), a point outside `0..width` × `0..height`, |ab| < 10 px,
`m` outside 0.05-100, or two measurements on the SAME image whose metres per pixel differ by more than 3 % (max / min - 1;
the message names the image and both values: "scale: the measurements on images[0] disagree by 7.1 % (…); remove the
wrong one"). Images are independent: each has its own scale. The job puts per image m/px and the segments into the prompt
(`{{SCALE}}`: use them over every other scale cue) and logs `scale: image 1 0.003125 m/px from 2 measurements`. After the
model answers, a best-effort check writes `scale check: …` lines (prefixed `warning:` when off) into the job log: the
plan's wall bounding box against the image extent × m/px (warns above 115 % or under 25 %), and each segment against the
nearest plan length in the same direction (wall, wall thickness, opening width, room edge; warns beyond 5 %). Never a
failure. The prompt sent is kept as `jobs/<id>/prompt.txt`.

Prompt placeholders (`{{NAME}}`, `{{HINT}}`, `{{SCALE}}`, `{{SAMPLE_PLAN}}`, `{{FLOORS}}`, `{{OUTPUT_PATH}}`, `{{REQUEST}}`, `{{SIZE}}`,
`{{MODEL_ID}}`, `{{PROJECT}}`) are filled by `ai/jobs.py`; a leading `<!-- … -->` comment in a prompt file is dropped.
`OUTPUT_PATH` is empty for the api runner (answer = one fenced block) and the file to write (in the work folder) for the CLI runners.
`{{SAMPLE_PLAN}}` is the fixed `ai/prompts/sample-plan.json`, never a project of the user.

Tests spawn the server with `tests/server.mjs` `startServer()` (temp `HOMEPLOT_HOME`, `HOMEPLOT_TOKEN`; its `fetch` / `authed()`
add the token header). Tests (`tests/ai.test.mjs`): `HOMEPLOT_AI_FAKE=<dir>` replaces the network with `<dir>/<kind>.txt` (a hint/text
starting `fake:<name>` picks `<name>.txt`; a first line `#delay <ms>` waits).

## Example

```sh
T="X-Homeplot-Token: $(cat ~/.homeplot/token)"
curl -s http://127.0.0.1:8780/__projects
curl -s -H "$T" -X PUT --data-binary @my-plan.json http://127.0.0.1:8780/projects/my-flat/plan.json
curl -s -H "$T" -X PUT --data '{"provider":"anthropic","apiKey":"sk-ant-..."}' http://127.0.0.1:8780/api/ai/config
curl -s -H "$T" -X POST --data "{\"kind\":\"plan-from-image\",\"input\":{\"name\":\"My flat\",\"images\":[\"data:image/jpeg;base64,$(base64 -w0 plan.jpg)\"]}}" http://127.0.0.1:8780/api/jobs
```
