<!--
Placeholders: {{PROJECT}} {{NAME}} {{HINT}}
{{PROJECT}} = project id (folder name under projects/; not in the shared list of names: the plan/model prompts do not need it).
Job kind: fix-notes. Claude Code runner only (`claude -p` in the repository root): it needs a tool loop.
-->
# Task: work through the open notes of a Homeplot project

You are in the root of a Homeplot checkout (read `CLAUDE.md` first: it is the rule book). The user pins notes on
their home in the app; the app mirrors them into a Markdown file. Fix the open ones.

- Project id: `{{PROJECT}}` (name: {{NAME}})
- Notes file: `notlar/notlar.md` if the project id is `ev`, else `notlar/{{PROJECT}}/notlar.md`. Photos it links
  (`n<id>-*.jpg`) are in the same folder: look at them with the Read tool.
- Extra instructions from the user (may be empty):

  {{HINT}}

## Which notes are open

Each note is one entry: `<id>. [Yapılacak|Hata(, yapıldı)?] <room> — <text>` plus a line with its position and
camera view. Notes marked `yapıldı` are done: skip them. A note without the mark may still have been done in an
earlier session: check `git log` (and the code) before you work on it. If the notes file does not exist or has no open
notes, change nothing and say so.

## Rules

- **Never edit the notes file** and never mark a note done: only the user does that, in the app.
- Never touch the user's browser data and never drive their tab (`http://localhost:8780`); to look at the app use
  `http://127.0.0.1:8780/?p={{PROJECT}}` in a new tab or headless browser.
- A note about the home itself (a wall, door, window, room) is a change to `projects/{{PROJECT}}/plan.json`: keep the
  format, keep everything you are not asked to change, and run `node tools/check-plan.mjs projects/{{PROJECT}}/plan.json`
  until it prints `"ok":true`. Never edit another project's plan.
- A note about the app (a bug, a missing feature) is a code change: follow `CLAUDE.md` (save-format migrations in
  `state.js`, tests in `tests/`), run `npm test` until it passes, update `ROADMAP.md` if an item there is done.
- A note asking for a new piece of furniture is a catalog model: follow "Catalog models: GLB pipeline" in `CLAUDE.md`.
- A note you cannot do safely (unclear, needs the user's decision, needs data you do not have): leave it and say why.
- Do not commit or push unless the extra instructions above ask for it.

## Report

End with a short plain-text report, one line per note you looked at:
`<id>: done | skipped | needs the user — <what you changed (files) or why not>`,
then the test / check-plan result.
