export const meta = {
  name: 'plan',
  description: 'Turn floor-plan images into a new Homeplot project: read the drawing, write plan.json, check it in the app',
  whenToUse: 'The user wants their home built from a floor plan (photo, scan, PDF page or screenshot of a plan). args = image paths + project name + hints, as text ("plan.jpg plan2.png, name: Bizim ev, the entrance door is 90 cm") or { images: [...], name, hint }.',
  phases: [
    { title: 'Analiz', detail: 'read the images, find the scale, write a structured spec' },
    { title: 'Plan', detail: 'write projects/<new id>/plan.json, run tools/check-plan.mjs until ok' },
    { title: 'Kontrol', detail: 'open the plan at 127.0.0.1:8780, compare to the images, fix up to 2 rounds' },
  ],
}

// Agents run in the session's working directory: the Homeplot repository root.
const REPO = '.'
const request = typeof args === 'string' ? args : JSON.stringify(args ?? '')
if (!request.trim()) throw new Error('args missing: pass the floor-plan image paths, the project name and any hints')

const RULES = `Hard rules: never create, edit or delete anything under ${REPO}/projects/ev/ or under any project folder that existed before this run; only the new project's folder is yours. Never open http://localhost:8780 (the user's own tab and data): use http://127.0.0.1:8780 only. Do not edit any other file and do not commit.`
const FORMAT = `The plan format, coordinate conventions (face lines with the wall body on the LEFT, outer walls traced clockwise along inner faces, openings on wall centre lines with rot folded into [0, 180), rooms along inner faces, metres, +y = up on the image) and how to read the scale are in ${REPO}/ai/prompts/plan-from-image.md: read it first and follow it exactly (ignore its "Output" section and its {{...}} placeholders). ${REPO}/projects/ev/plan.json is a full sample. The allowed floor names are the keys of FLOORS in ${REPO}/tools/check-plan.mjs.`

const SPEC = {
  type: 'object',
  properties: {
    id: { type: 'string', description: 'new project id, ^[a-z0-9-]{2,40}$, from the name (Turkish letters to ascii); a folder ' + REPO + '/projects/<id> must NOT exist yet (check with ls; add -2, -3 … if it does)' },
    name: { type: 'string', description: 'project name (the user\'s, else the drawing\'s title, else "Yeni ev")' },
    images: { type: 'array', items: { type: 'string' }, description: 'absolute paths of the floor-plan images' },
    hint: { type: 'string', description: 'the user\'s notes about the plan, verbatim ("" if none)' },
    scale: { type: 'string', description: 'scale source (printed dimensions / door width / user hint) and the numbers it rests on, with the resulting metres per pixel' },
    wallH: { type: 'number', description: 'ceiling height in metres (2.7 if the drawing does not say)' },
    outline: { type: 'string', description: 'inner faces of the outer walls as a clockwise list of corner points in plan metres (origin near the centre, +y up), with the outer wall thickness of each side' },
    innerWalls: { type: 'string', description: 'every inner wall: the face line it is drawn along (x1,y1 -> x2,y2 with the body on the left), thickness, which rooms it separates' },
    rooms: { type: 'string', description: 'every room: name as on the drawing, corner points along inner faces, printed size/area if any, floor preset' },
    openings: { type: 'string', description: 'every door / window / passage / balcony door / entrance: kind (E D W G P), host wall, centre on the wall centre line, width, height, sill' },
    assumptions: { type: 'array', items: { type: 'string' }, description: 'everything guessed or unreadable' },
  },
  required: ['id', 'name', 'images', 'hint', 'scale', 'wallH', 'outline', 'innerWalls', 'rooms', 'openings', 'assumptions'],
}
const WROTE = {
  type: 'object',
  properties: {
    ok: { type: 'boolean', description: 'true only if the last check-plan run printed "ok":true' },
    check: { type: 'string', description: 'the last line printed by node tools/check-plan.mjs' },
    notes: { type: 'string' },
  },
  required: ['ok', 'check', 'notes'],
}
const VERDICT = {
  type: 'object',
  properties: {
    checked: { type: 'boolean', description: 'false if the plan could not be rendered or seen' },
    score: { type: 'integer', minimum: 1, maximum: 10, description: 'match with the drawing: 8+ = every room, wall, door and window is where the drawing has it, at the right size (within ~5 cm on printed dimensions)' },
    fixes: { type: 'array', items: { type: 'string' }, description: 'concrete changes, most visible first, naming the wall/opening/room index in plan.json and the numbers (m)' },
  },
  required: ['checked', 'score', 'fixes'],
}

phase('Analiz')
const spec = await agent(`You read a floor plan of a home for the Homeplot app in ${REPO}.
Request: ${request}

1. From the request, take the floor-plan image paths (relative ones are relative to ${REPO}), the project name and the user's hints (known measures etc.).
2. ${FORMAT}
3. Look at EVERY image with the Read tool (zoom by reading again if needed). Find the scale first (printed dimensions, else door widths ≈ 0.85 m, else the hint), then the outline, inner walls, rooms and openings.
4. Pick a new project id and check that ${REPO}/projects/<id> does not exist.
Write the spec so precisely that someone who never sees the images can write plan.json from it: all numbers in plan metres, already on the conventions above.
${RULES}`, { label: 'analiz', schema: SPEC })
if (!spec) throw new Error('analysis failed')
if (!/^[a-z0-9-]{2,40}$/.test(spec.id) || spec.id === 'ev') throw new Error(`bad project id from the analysis: ${spec.id}`)
log(`${spec.name} (${spec.id}): ${spec.scale}`)

const specText = JSON.stringify(spec, null, 2)
const file = `${REPO}/projects/${spec.id}/plan.json`
const check = `cd ${REPO} && node tools/check-plan.mjs projects/${spec.id}/plan.json`

phase('Plan')
const wrote = await agent(`Write a new Homeplot project from this floor-plan spec:
${specText}

1. ${FORMAT}
2. Create the folder with \`mkdir ${REPO}/projects/${spec.id}\` (no -p: if it fails because the folder exists, stop and return ok=false: it belongs to someone else).
3. Write ${file}: { "name": ${JSON.stringify(spec.name)}, "wallH", "notes" (scale source + every assumption, strings), "walk" ([x, y] inside the entrance hall), "faceWalls", "openings", "rooms", "defaultItems": [] }. One wall / opening / room per line.
4. Run: ${check}
   It prints { ok, errors, warnings }. Fix every error and re-run until ok is true. Then look at each warning: fix the ones that are real mistakes (a room edge not on a wall where the drawing has a wall, overlapping rooms, a wall end in the air, no entrance E); leave the ones the drawing really has (open-plan kitchen) and mention them in notes.
5. Compare the room areas with any printed areas in the spec (within a few %).
${RULES}`, { label: 'plan', schema: WROTE })
if (!wrote?.ok) throw new Error('plan failed: ' + (wrote?.notes ?? 'agent died') + ' ' + (wrote?.check ?? ''))

phase('Kontrol')
const URL_ = `http://127.0.0.1:8780/?p=${spec.id}`
const verifyPrompt = (round) => `Check a Homeplot plan against the floor-plan drawing it was made from (round ${round}).
Drawing (view each with Read): ${spec.images.join(', ')}
Spec: ${specText}
Plan file: ${file}

Render the plan:
- If the dev server is down (connection refused on 127.0.0.1:8780) start it: cd ${REPO} && (nohup python3 serve.py 8780 >/dev/null 2>&1 &), wait 2 s.
- If browser tools exist (ToolSearch "select:mcp__claude-in-chrome__tabs_context_mcp,mcp__claude-in-chrome__tabs_create_mcp,mcp__claude-in-chrome__navigate,mcp__claude-in-chrome__computer,mcp__claude-in-chrome__tabs_close_mcp"): call tabs_context_mcp, open a NEW tab with tabs_create_mcp, navigate it to ${URL_}, wait 4 s, take a screenshot (the app opens in plan view; key 2 = 3D view), then close the tab you created.
- Otherwise use Playwright from Node: write a small CommonJS script in your scratchpad directory (not in the repo) that does
  const { chromium } = require('playwright'); const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader'] }); const p = await b.newPage({ viewport: { width: 1400, height: 900 } }); collect page errors; await p.goto('${URL_}'); wait 4000 ms; screenshot the plan; press '2', wait 2500 ms, screenshot the 3D view; print the errors; close.
  Run it with NODE_PATH="$(npm root -g)" node <script> if a plain require fails. Look at both screenshots with Read.
Compare with the drawing: outline and proportions first, then every inner wall, then every door / window / passage (position, width, which wall), then room names and sizes (the plan view shows each room's m²). Page errors count as a failure. Give a strict score and concrete fixes with plan.json indices and numbers. checked=false only if you could not see the render.
Do not edit any file in this step. ${RULES}`
const fixPrompt = (fixes) => `Improve ${file} so it matches its floor-plan drawing (${spec.images.join(', ')}).
Apply these fixes from a visual check, most important first:
- ${fixes.join('\n- ')}
${FORMAT}
Then run: ${check}
and fix until it prints "ok":true (warnings as in the first pass: fix real mistakes, keep what the drawing has). Update the plan's notes if an assumption changed.
${RULES}`

let verdict = await agent(verifyPrompt(1), { label: 'kontrol 1', schema: VERDICT })
let last = wrote
for (let round = 2; round <= 3 && verdict?.checked && verdict.score < 8 && verdict.fixes.length; round++) {
  log(`benzerlik ${verdict.score}/10, düzeltiliyor`)
  const fixed = await agent(fixPrompt(verdict.fixes), { label: `düzelt ${round - 1}`, schema: WROTE })
  if (fixed) last = fixed
  if (!fixed?.ok) { log('düzeltme check-plan’dan geçmedi: ' + (fixed?.check ?? 'agent died')); break }
  verdict = await agent(verifyPrompt(round), { label: `kontrol ${round}`, schema: VERDICT })
}
if (!verdict?.checked) log('görsel kontrol yapılamadı (plan görülemedi)')

return {
  id: spec.id, name: spec.name, url: URL_,
  files: [`projects/${spec.id}/plan.json`],
  check: last?.check ?? null,
  checkOk: !!last?.ok,
  score: verdict?.checked ? verdict.score : null,
  remainingFixes: verdict?.fixes ?? [],
  scale: spec.scale,
  assumptions: spec.assumptions,
}
