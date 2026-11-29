# Homeplot local HTTP API

`serve.py` listens on `http://127.0.0.1:8780` (port = first argument). All paths are relative to that. Project ids
match `^[a-z0-9-]{2,40}$`; project `ev` is the default project and is never deleted or overwritten by a copy.
JSON bodies are UTF-8. Errors are plain HTTP status codes with a short reason.

## Projects and plans

| Method | Path | Does |
|---|---|---|
| GET | `/__projects` | `[{ id, name }]`, every `projects/<id>/plan.json` |
| GET | `/projects/<id>/plan.json` | the plan (static file) |
| PUT | `/projects/<id>/plan.json` | create or replace a plan. Body = plan JSON (≤ 2 MB) with `name`, `wallH` (1-10), `faceWalls`, `openings`, `rooms`, `defaultItems`; written atomically, one row per line. 400 bad JSON/plan, 413 size |
| DELETE | `/projects/<id>` | removes the project folder and its `notlar/<id>/` (403 for `ev`, 404 unknown) |
| POST | `/projects/<new>/copy-from/<src>` | copies src's renders into new (both plans must exist; 403 target `ev`, 409 target has renders, 507 disk) |

Plan format: see `CLAUDE.md` → Projects. Coordinates in metres, +y up on the plan.

## Renders

| Method | Path | Does |
|---|---|---|
| GET | `/projects/<id>/renders/` | `[{ file, ts, variant, w, h, cam? }]`, newest first |
| PUT | `/projects/<id>/renders/<ms>-<variant>-<w>x<h>.jpg\|png` | stores an image (≤ 15 MB, JPEG/PNG signature checked); optional header `X-Cam: <JSON ≤ 2 KB>` stored beside it |
| DELETE | same path | removes the image and its camera file |

## Notes mirror

| Method | Path | Does |
|---|---|---|
| PUT | `/notlar/<file>` | project `ev`: `notlar.md`, `istekler.md`, `n<id>-*.jpg`, `k<id>-*.jpg` (≤ 15 MB) |
| PUT | `/notlar/<id>/<file>` | same for another project (its plan must exist) |

## Live reload

`GET /__version?p=<id>` returns a number that changes when code, models or that project's plan change. The page polls
it. Without `?p`, every project's plan counts.

## AI jobs

Planned; design in `ARCHITECTURE.md` → AI runners.

## Example

```sh
curl -s http://127.0.0.1:8780/__projects
curl -s -X PUT --data-binary @my-plan.json http://127.0.0.1:8780/projects/my-flat/plan.json
```
