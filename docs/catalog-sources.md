# Ready-made catalog: model sources and licences

Research for ROADMAP "Ready-made catalog" (goal: about 2,000 bundled models). Homeplot is MIT-licensed and public, so
a bundled model must be **redistributable by us** (CC0, or CC BY with attribution kept). Researched 2026-12; numbers
come from the cited pages, "unverified" = could not be confirmed. Licences change: re-read the licence page when importing.

## Sources

| Source | Licence (redistribute in a public repo?) | Relevant count | Format / scale | Bulk access | Verdict |
|---|---|---|---|---|---|
| [Poly Haven models](https://polyhaven.com/license) | CC0, redistribution allowed, no credit needed. Site ToS forbids scraping "without express permission"; the [public API](https://github.com/Poly-Haven/Public-API) is free for any use, "Powered by Poly Haven" credit only when building on the live API (separate API ToS, not read) | API (`api.polyhaven.com/assets?t=models`): 522 models, 85 tagged furniture, 34 seating, 30 lighting, 27 table, 22 appliances, 16 shelves, 3 bed | glTF (multi-file: .gltf + .bin + textures; also blend/fbx/usd), 1k/2k/4k; real-world `dimensions` in mm per asset; median 5.6k tris, max 61k | JSON API, per-asset `files` endpoint | Best quality, small: roughly 150-250 usable |
| [Kenney](https://kenney.nl/assets/furniture-kit) (Furniture Kit etc.) | CC0 | Furniture Kit page says "140 assets" (model count unverified); other kits (city, interior-like) not counted | GLB/FBX/OBJ (formats not stated on page, unverified); stylised, unit scale unverified | zip per kit | Cheap CC0, stylised look; one style only |
| [Quaternius](https://quaternius.com/) | CC0 per pack pages (e.g. [Fantasy Props MegaKit](https://quaternius.com/packs/fantasypropsmegakit.html): 211 models, glTF/FBX/OBJ); Ultimate House Interior, Ultimate Furniture, Furniture packs exist; "~1,100 models over ~80 packs" is a third-party claim, unverified | a few hundred interior items (unverified) | glTF/FBX/OBJ, low poly, scale not metric (needs fitting) | zip per pack | Good CC0 interior filler |
| [Poly Pizza](https://poly.pizza/docs/press) | Mixed CC0 and CC-BY 4.0 per model (credit the creator); about 10,000 low-poly models in total (third-party figure, unverified); hosts Kenney and Quaternius work too | furniture subset unknown; likely 1,000+ | GLB, low poly, scale not metric | API needs a key (`X-Auth-Token`, per a third-party description, unverified) | Main route to 2,000 if CC-BY is accepted |
| [Smithsonian Open Access 3D](https://www.si.edu/openaccess) | CC0 where marked (CC0 covers copyright only) | ~2,200 at launch, but museum objects, not furniture | glTF/glb/obj, scans, heavy | [Source Coop mirror](https://source.coop/harvard-lil/smithsonian-open-access), S3 | Not relevant (decor at most) |
| [Sketchfab](https://sketchfab.com/developers/download-api/guidelines) | Per model: CC0, CC BY (credit must travel with the file), CC BY-NC etc. Download API needs the end user's OAuth login; apps must show the licence and "provided by Sketchfab"; bulk mirroring terms not found in the pages read ([API agreement](https://sketchfab.com/developers/terms), [ToS](https://sketchfab.com/terms) not fully read) | 700,000+ CC-downloadable (their figure) | glTF/GLB/USDZ only, scale arbitrary, quality varies | per-user API | Do not mirror. Possible later: an in-app "search Sketchfab" import done by the user with their own login |
| [Objaverse / Objaverse-XL](https://huggingface.co/datasets/allenai/objaverse) | Dataset ODC-By, but each object keeps its own licence: the README lists CC-BY-NC (25K), CC-BY-NC-SA (52K), CC-BY-SA (16K), CC0 (3.5K); an older README says CC-BY for 721K (conflict). Sketchfab complained about the mass download | CC0 slice 3.5K, furniture share unknown | GLB, arbitrary scale | HF, per-object licence metadata | Only the CC0 slice, by filtering metadata; low value, high noise |
| [Amazon Berkeley Objects](https://registry.opendata.aws/amazon-berkeley-objects/) | AWS registry, paper and Amazon blog say **CC BY-NC 4.0**; some mirrors say CC BY 4.0 (conflict, ask `amazon-berkeley-objects@amazon.com`, check the S3 LICENSE) | 7,953 products with GLB, mostly furniture and home goods | glTF 2.0 GLB with PBR, real-world scale | S3 | Excluded until Amazon confirms a commercial-OK licence in writing; NC cannot go into an MIT repo |
| [Google Scanned Objects](https://research.google/blog/scanned-objects-by-google-research-a-dataset-of-3d-scanned-common-household-items/) | CC BY 4.0 (credit Google Research) | 1,030 household items (toys, shoes, kitchenware; little furniture), 13 GB | scans with textures, heavy | Gazebo Fuel (listing unverified) | Only small items (mugs, appliances); weak fit |
| [3D-FUTURE](https://tianchi.aliyun.com/specials/promotion/alibaba-3d-future) / [3D-FRONT](https://tianchi.aliyun.com/specials/promotion/alibaba-3d-scene-dataset) | Application required; 3D-FRONT terms say "scientific research purposes only" and forbid sharing derivatives (garbled copy). 3D-FUTURE terms not read: unverified | 16,563 furniture models (+6,571) | OBJ + textures | gated | Excluded: no redistribution |
| ShapeNetCore ([HF terms](https://huggingface.co/datasets/ShapeNet/ShapeNetCore)) | Non-commercial research and education only, redistribution only to colleagues who accept the terms | ~51,300 | OBJ/glTF | gated | Excluded |
| [BlenderKit](https://www.blenderkit.com/docs/licenses/licensing-faq/) | Per product: Royalty-free (no resale of the models, even modified) or CC0. Terms page says per-product choice; a 2022 post says CC0 assets may be excluded from redistribution | thousands, mixed | blend, API needs login | Excluded: royalty-free is not redistributable; CC0 flagged items need per-item checks, not worth it |
| IKEA and other manufacturer models | Proprietary, not redistributable | n/a | n/a | n/a | Excluded. User-added GLB (already in the app) covers these |
| Other not researched | [glTF Sample Assets](https://github.com/KhronosGroup/glTF-Sample-Assets) (mixed licences, few furniture), OpenGameArt (per-item), Thingiverse (per-item) | | | | skip |

## Can we reach about 2,000?

- CC0 only (Poly Haven + Kenney + Quaternius + CC0 part of Poly Pizza): realistic **500-900** furniture/fixture models.
  Most of these are low poly and stylised, mixed with realistic Poly Haven scans: the catalog would look uneven.
- With CC-BY (Poly Pizza, Google Scanned Objects): maybe **1,500-2,500**, at the price of an attribution file and a
  credits screen. The unverified part is how many Poly Pizza models are home furniture; sample the API before promising 2,000.
- ABO would be the single best fit (real scale, real furniture, PBR) but only if Amazon confirms a licence that allows
  redistribution; with CC BY-NC it is out.
- The five categories in `models/meta.mjs` (Salon/Hol/Yatak odası/Mutfak/Banyo) are too coarse for 2,000 items; add a
  sub-category/tags field (catalog-filter.js already groups by category) before importing.

## Recommendation

1. **Phase 1, CC0 only**: Poly Haven furniture/lighting/appliances, Kenney Furniture Kit, Quaternius interior packs. No
   attribution duty, still record author and source. Target about 500.
2. **Phase 2, CC-BY**: Poly Pizza models filtered to home furniture, plus selected Google Scanned Objects kitchen/bath items.
   Attribution file and in-app credits ("Kaynaklar") mandatory. Target 1,500+.
3. **Never**: BlenderKit royalty-free, ABO while NC, 3D-FRONT/3D-FUTURE/ShapeNet, IKEA, Objaverse non-CC0, Sketchfab mirroring.

### Storage

- 2,000 GLBs at 0.3-1 MB is 0.6-2 GB: too much for the main repo (GitHub warns at 50 MB per file and recommends repos well
  under 1-5 GB), and a clone would carry it forever. Keep `models/` for the small core set.
- Put the library in a **separate repo or release assets** (`homeplot-catalog`: one zip per category + `index.json`
  with meta, licence, thumbnail), fetched on demand by `serve.py` into an ignored folder (`~/.homeplot/catalog/`) or
  per model into the browser's IndexedDB like user models. Git LFS is a poor fit: bandwidth quotas hit forks and CI.
  Release-asset limits (about 2 GB per file, unverified) should be re-checked.
- Budget: decimate/resize textures to 1k, median file under 300 KB (Poly Haven median 5.6k triangles is fine), `.glb` only,
  no external files (the existing `glb_external` check refuses them).

### Attribution tracking

Extend the `meta` whitelist (`models/meta.mjs`, its Python mirror `ai/sandbox.py`, and `tests/models-sandbox.test.mjs`) with
`author` (text), `source` (`polyhaven|kenney|quaternius|polypizza|...`), `sourceUrl` (http(s)), `license` (`CC0-1.0|CC-BY-4.0`),
`licenseUrl`. Generate `catalog/ATTRIBUTION.md` and the credits screen from `models.json`; the import script refuses an
entry without all of them and any licence outside the allow-list `CC0-1.0`, `CC-BY-4.0`. Keep the original licence text in the pack.
Poly Haven API users add a "Powered by Poly Haven" credit.

### Import pipeline (per source, `tools/catalog-import/<source>.mjs`)

1. **List**: source API/zip -> candidates with licence, author, URL; drop non-allow-listed licences.
2. **Download** into a scratch folder (rate-limited, set a descriptive User-Agent, respect each site's API terms).
3. **Normalise**: load with three's GLTFLoader, bake to one GLB, origin = floor centre, front +z, y up, bottom at y = 0
   (conventions of CLAUDE.md "Catalog models"); scale from real size when the source has it (Poly Haven `dimensions`,
   ABO if allowed), else a per-category height prior then manual check; reuse `fitBox` from `src/usermodels.js`.
4. **Optimise**: decimate (meshopt/gltf-transform), 1k textures, size cap.
5. **Classify**: map source categories to Salon/Hol/Yatak odası/Mutfak/Banyo + sub-category; lamps get `light`.
6. **Thumbnail**: reuse `catalog-thumbs.js`/`models/preview.html` renderer, headless Chrome as in `ai/render.py`.
7. **Verify and publish**: `checkSize`/`metaErrors`, dedupe by geometry hash and name, write `index.json` + zips.

Open decisions for the owner: accept CC-BY (needed for 2,000)? Separate pack repo vs release assets? Ask Amazon about ABO?
