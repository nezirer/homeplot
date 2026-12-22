# DXF import: what is read

Reader: `src/dxf.js`; plain-Turkish feedback: `importNotes()` in `src/dxf-plan.js` (shown under the layer list).
Fixtures are synthetic (`tests/fixtures/dxf/make.mjs`), written from the DXF format, not exported by the real tools.

| Source / case | Result |
|---|---|
| AutoCAD R12 (AC1009) to 2018 ASCII, handles or none, LF / CRLF / CR, UTF-8 BOM, codes padded with spaces | Read |
| No HEADER / TABLES, or no SECTION at all (bare entities) | Read; layers come from the entities |
| Turkish `ANSI_1254` codepage, R2007+ UTF-8 | Read |
| LibreCAD, QCAD, FreeCAD, DraftSight, BricsCAD, ArchiCAD / Revit 2D plan exports | Read (LINE, LWPOLYLINE, POLYLINE, ARC, CIRCLE, ELLIPSE, SPLINE, HATCH, SOLID, INSERT, TEXT, MTEXT, DIMENSION) |
| Inkscape / Illustrator (no `$INSUNITS`) | Read; unit guessed from size, change it with Birim |
| Everything on layer 0 / one layer | Read; the list says "Tüm çizim tek katmanda": pick the wall layer by hand (doors and windows cannot be told apart) |
| Walls drawn as blocks | Read (blocks are exploded); layer `0` inside a block takes the insert's layer |
| 3D POLYLINE | Read by x / y |
| SketchUp 3D export (3DFACE) | Not read: counted and reported. Export a 2D plan view instead |
| 3DSOLID, BODY, REGION, SURFACE, MESH, polyface / polygon mesh | Not read: counted and reported |
| DWG, binary DXF | Refused with an explanation (convert with ODA File Converter or LibreDWG `dwg2dxf`) |
| Paper space, xrefs, missing blocks, open / spline HATCH boundaries | Skipped and reported |
| More than 200 000 segments + texts | Stops with a "çok büyük" error |
