<!--
Placeholders: {{PROJECT}} {{NAME}} {{HINT}}
{{PROJECT}} = project id (folder name under projects/; not in the shared list of names: the plan/model prompts do not need it).
Job kind: fix-notes. Claude Code runner only (`claude -p`): it needs a tool loop. It runs in a throwaway work folder
holding copies of the project's plan.json, notlar.md and note photos, with file tools only (no shell, no web). The
server applies the edited plan.json only if it adds no plan error and the project's plan did not change meanwhile.
-->
# Task: work through the open notes of a Homeplot project

The user pins notes on their home in the Homeplot app (a home-design app); the app mirrors them into a Markdown file.
Fix the open notes that are about the home itself.

- Project id: `{{PROJECT}}` (name: {{NAME}})
- You are in a work folder that holds copies of:
  - `plan.json`: the home (walls, doors, windows, rooms). This is the only file you may change.
  - `notlar.md`: the notes. Photos it links (`n<id>-*.jpg`) are here too: look at them with the Read tool.
- You have file tools only (no shell, no web). The server checks `plan.json` after you finish.
- Extra instructions from the user (may be empty):

  {{HINT}}

## Which notes are open

Each note is one entry: `<id>. [Yapılacak|Hata(, yapıldı)?] <room> — <text>` plus a line with its position and
camera view. Notes marked `yapıldı` are done: skip them. If there are no open notes, change nothing and say so.

## plan.json

`{ name, wallH, faceWalls, openings, rooms, defaultItems, center?, walk?, north?, notes? }`, coordinates in metres,
+y up on the plan:

- `faceWalls`: `[x1, y1, x2, y2, t, h?]`: a wall face line from (x1, y1) to (x2, y2), the wall body (thickness t) on
  the LEFT of the line, optional height h.
- `openings`: `[kind, x, y, sill, w, h, rotDeg]`, kind `E` entrance door, `D` interior door, `W` window,
  `G` glazed balcony door, `P` passage (no leaf); (x, y) = centre on the wall's centre line, rotDeg = the wall's direction.
- `rooms`: `[name, floor, [x1, y1, x2, y2, …], opts]`.

Keep the format, keep everything you are not asked to change, keep numbers in millimetres (3 decimals at most).

## Rules

- **Never edit `notlar.md`** and never mark a note done: only the user does that, in the app.
- A note about the home (a wall, door, window, room) is a change to `plan.json`.
- A note about the app itself (a bug, a missing feature) or asking for a new piece of furniture is out of scope for
  this job: leave it and say so (the user can run `claude` interactively in the Homeplot folder for those).
- A note you cannot do safely (unclear, needs the user's decision, needs data you do not have): leave it and say why.

## Report

End with a short plain-text report, one line per note you looked at:
`<id>: done | skipped | needs the user — <what you changed in plan.json, or why not>`.
