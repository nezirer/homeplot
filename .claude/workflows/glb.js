export const meta = {
  name: 'glb',
  description: 'Draw a catalog model from a request (photos + size) into a GLB: analyse, model, compare and fix',
  whenToUse: 'The user asks for a new furniture/fixture model for the Homeplot catalog (a Katalog istekleri entry, or photos/description sent in chat). args = "istek <id>" or a free-text request with photo paths.',
  phases: [
    { title: 'Analiz', detail: 'read the request and photos, write a part-by-part spec' },
    { title: 'Model', detail: 'write models/src/<id>.mjs and export the GLB' },
    { title: 'Kontrol', detail: 'render preview vs photos, fix up to 2 rounds' },
  ],
}

// Agents run in the session's working directory: the Homeplot repository root.
const REPO = '.'
const request = typeof args === 'string' ? args : JSON.stringify(args ?? '')
if (!request.trim()) throw new Error('args missing: pass "istek <id>" or a request text with photo paths')

const SPEC = {
  type: 'object',
  properties: {
    id: { type: 'string', description: 'lowercase ascii and -, e.g. tv-unitesi; must not clash with models/models.json or CATALOG keys in catalog.js' },
    name: { type: 'string', description: 'Turkish display name' },
    cat: { type: 'string', enum: ['Salon', 'Hol', 'Yatak odası', 'Mutfak', 'Banyo'] },
    w: { type: 'number', description: 'width in metres' },
    d: { type: 'number', description: 'depth in metres' },
    h: { type: 'number', description: 'height in metres' },
    wall: { type: 'boolean' },
    color: { type: 'string', description: 'main colour hex' },
    req: { type: ['integer', 'null'], description: 'request id from notlar/istekler.md, null for chat requests' },
    photos: { type: 'array', items: { type: 'string' }, description: 'absolute paths of the reference photos' },
    parts: { type: 'string', description: 'part-by-part build spec: every visible part with its size and position in cm relative to the overall box (origin floor centre, front +z), colour hex, roughness/metalness, edge rounding, gaps/seams, handles, legs; written so a modeller can build it without seeing the photos' },
    assumptions: { type: 'array', items: { type: 'string' } },
  },
  required: ['id', 'name', 'cat', 'w', 'd', 'h', 'wall', 'color', 'req', 'photos', 'parts', 'assumptions'],
}
const BUILT = {
  type: 'object',
  properties: { ok: { type: 'boolean' }, exportLine: { type: 'string', description: 'the last line printed by export.mjs' }, notes: { type: 'string' } },
  required: ['ok', 'exportLine', 'notes'],
}
const VERDICT = {
  type: 'object',
  properties: {
    checked: { type: 'boolean', description: 'false if the preview could not be rendered or seen' },
    score: { type: 'integer', minimum: 1, maximum: 10, description: 'likeness to the photos; 8+ = would pass as the same product in an architectural model' },
    fixes: { type: 'array', items: { type: 'string' }, description: 'concrete changes, most visible first, with numbers (cm, hex)' },
  },
  required: ['checked', 'score', 'fixes'],
}

phase('Analiz')
const spec = await agent(`You prepare a 3D model spec for the catalog of the home-design app in ${REPO}.
Request: ${request}

1. If the request names a catalog request ("istek N"), read ${REPO}/notlar/istekler.md and take entry N (name, room, cm sizes, text, photo paths relative to ${REPO}). Otherwise use the text and any photo paths/URLs in it.
2. Look at EVERY reference photo with the Read tool. Study form, proportions, every part, materials and colours.
3. Read ${REPO}/models/README.md for the coordinate and size conventions.
4. Sizes: use the user's cm values exactly (convert to metres). If one is missing, estimate it from the photo proportions against the given ones or standard sizes, and list it in assumptions.
5. Write "parts" so precisely that someone who never sees the photos builds the same object: each part with w/h/d and x/y/z in cm, colour hex, matte/gloss, rounding, seams and gaps, handle shape and position.
Pick an id that is not already a key in ${REPO}/models/models.json or in CATALOG in ${REPO}/src/catalog.js.`, { label: 'analiz', schema: SPEC })
if (!spec) throw new Error('analysis failed')
log(`${spec.name}: ${Math.round(spec.w * 100)} × ${Math.round(spec.d * 100)} × ${Math.round(spec.h * 100)} cm, id ${spec.id}`)

const specText = JSON.stringify(spec, null, 2)
phase('Model')
const built = await agent(`Build a GLB catalog model in ${REPO} from this spec:
${specText}

1. Read ${REPO}/models/README.md (source contract) and skim ${REPO}/src/catalog.js for how existing builders use B/SOFT/Cy.
2. Write ${REPO}/models/src/${spec.id}.mjs: meta = { name, cat, w, d, h, color, wall${spec.req != null ? `, req: ${spec.req}` : ''} } and build(g, { w, d, h, color }) built from the parametric w/d/h so it fills exactly w × d × h.
3. Run: cd ${REPO} && node models/export.mjs ${spec.id} --ai. If it warns that the size differs from meta, fix the model and re-run until there is no warning.
4. Run: cd ${REPO} && npm test (must pass).
Do not edit any other file and do not commit. Return ok=false with the reason if it cannot be done.`, { label: 'model', schema: BUILT })
if (!built?.ok) throw new Error('model build failed: ' + (built?.notes ?? 'agent died'))

phase('Kontrol')
const verifyPrompt = (round) => `Check a 3D catalog model against its reference photos (round ${round}).
Reference photos (view each with Read): ${spec.photos.join(', ') || '(none: judge against the spec only)'}
Spec: ${specText}

Render: load the Chrome tools with ToolSearch "select:mcp__claude-in-chrome__tabs_context_mcp,mcp__claude-in-chrome__tabs_create_mcp,mcp__claude-in-chrome__navigate,mcp__claude-in-chrome__computer,mcp__claude-in-chrome__tabs_close_mcp",
call tabs_context_mcp, open a NEW tab with tabs_create_mcp, navigate it to http://127.0.0.1:8780/models/preview.html?id=${spec.id} (127.0.0.1, not localhost, so the user's app data is never touched), wait 3 s, take a screenshot (zoom into each view if needed), then close the tab you created.
If the dev server is down (connection refused) start it: cd ${REPO} && (nohup python3 serve.py 8780 >/dev/null 2>&1 &).
Compare front, 3/4 and side views to the photos: silhouette and proportions first, then part layout (doors, drawers, legs, cushions), then colour and finish. Give a strict likeness score and concrete fixes with numbers. checked=false only if you could not see the render.`
const fixPrompt = (fixes) => `Improve the 3D model ${REPO}/models/src/${spec.id}.mjs so it looks more like its reference photos (${spec.photos.join(', ')}).
Apply these fixes from a visual check, most important first:
- ${fixes.join('\n- ')}
Keep meta sizes unchanged. Then run: cd ${REPO} && node models/export.mjs ${spec.id} --ai (no size warning allowed) and npm test. Do not edit other files or commit.`

let verdict = await agent(verifyPrompt(1), { label: 'kontrol 1', schema: VERDICT })
for (let round = 2; round <= 3 && verdict?.checked && verdict.score < 8 && verdict.fixes.length; round++) {
  log(`benzerlik ${verdict.score}/10, düzeltiliyor`)
  await agent(fixPrompt(verdict.fixes), { label: `düzelt ${round - 1}`, schema: BUILT })
  verdict = await agent(verifyPrompt(round), { label: `kontrol ${round}`, schema: VERDICT })
}
if (!verdict?.checked) log('görsel kontrol yapılamadı (önizleme görülemedi)')

return {
  id: spec.id, name: spec.name, req: spec.req,
  size_cm: [spec.w, spec.d, spec.h].map((v) => Math.round(v * 100)),
  files: [`models/src/${spec.id}.mjs`, `models/${spec.id}.glb`, 'models/models.json'],
  score: verdict?.checked ? verdict.score : null,
  remainingFixes: verdict?.fixes ?? [],
  assumptions: spec.assumptions,
}
