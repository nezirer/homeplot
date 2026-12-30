<!--
Placeholders: {{REQUEST}} {{SIZE}} {{ROUND}} {{ROUNDS}} {{IMAGES}} {{RENDER}} {{SOURCE}} {{OUTPUT}}
Job kind: model-from-request, review round. The server built the model, rendered it (ai/render.py: 3/4 left, 3/4 right,
front, side) and asks for a corrected source. Same rules as model-from-request.md (that prompt's rules and kit, without its examples, are
appended below this one by the server).
-->
# Task: compare a catalog model with its reference photos and fix it (round {{ROUND}} of {{ROUNDS}})

You wrote the three.js source of a furniture model for the Homeplot catalog. The server built it and rendered it.

## The request

{{REQUEST}}

- Size (width × depth × height, metres): {{SIZE}}
- Reference photos: {{IMAGES}}
- Render of the current model: {{RENDER}} (four views in one image: top left 3/4 from the front left, top right 3/4
  from the front right, bottom left straight front, bottom right the right side)

## Compare, strictly

Look at every photo and at the render. Judge as if the two had to pass for the same product in an architectural model:

1. Silhouette and proportions: overall shape, arm / back / seat heights, thicknesses, depth of the seat, how parts
   overhang or step back, legs (visible or hidden, shape, colour).
2. Part layout: how many cushions, where they split, which parts are separate, gaps and seams.
3. Shape of each part: flat and boxy, or plump and rounded (`PUFF` with more `puff` / `round`), tapered, tilted.
4. Colour, pattern and finish: hex values, stripes or other patterns (direction, width, how they wrap), matte or gloss.

If the model already matches well (it would pass as the same product), change nothing.
Otherwise fix the most visible differences first, with real numbers, keeping `meta` (size, name, cat, req) the same.

## Current source

{{SOURCE}}

## Output

{{OUTPUT}}
