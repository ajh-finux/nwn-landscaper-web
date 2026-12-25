# NWN World Builder: first-look browser review

This is a synthetic, browser-only review of the proposed shared suite navigation and authoring UI, not a release candidate, PR, native engine integration or production deployment.

From this directory, run python3 -m http.server 8769 --bind 127.0.0.1 (use a free local port), then open:

- http://127.0.0.1:8769/?finuxTool=worldview — NWN GIS. Open Technical options and import demo/region.json from this directory. The two unequal-sized area footprints, gradients and routes are synthetic. Source/datum and seam checks are demonstrators, not native evidence.
- http://127.0.0.1:8769/?finuxTool=atlas — Atlas Explorer, synthetic geometry.
- http://127.0.0.1:8769/?finuxCatalog=texture — Texture Foundry. Material study, Library & catalog (three synthetic swatches), and Image → mosaic (synthetic image or your own locally chosen image).
- http://127.0.0.1:8769/?finuxTool=architect — Architect local draft.
- http://127.0.0.1:8769/?finuxTool=placeables — browser UI, no installed asset catalog.

The top mini-icons switch app views. The narrower header uses its chooser instead. Existing local draft/export guards apply. No engine is running, so no native area writes, asset installation, live collaboration, module data, engine-dependent export, or native collision acceptance. The Landscaper 3D view is not supported by this static fixture. Some unavailable engine/asset functions report errors; don't point this packet at a live module.

Only source code, upstream/vendor license notices, the CC0 ambientCG moss sample (see adjacent license), upstream MIT-authored start controls, and original synthetic fixtures are included. Stock game texture/model resources, private authored maps/art/footprints, private reference/usage catalog, private Hraf town-square study, private provenance repository metadata, and engine binaries are not included. Fieldstone-specific raster assets are omitted pending explicit redistribution review. No upstream merge or acceptance claimed. The first-look snapshot is distinct from the owner's local review. Regular source code licenses retain their original notices; authorize redistribution of Finux additions before public push.

## AI equivalent

- scope=browser-review-only, native_engine=false, release_candidate=false, publication=false.
- Serve directory read-only on loopback. Active app IDs worldview, atlas, texture-foundry, architect, placeables. landscaper native renderer excluded from acceptance.
- demo/region.json synthetic unequal-area source, atlas/viewer-manifest.json synthetic geometry, textures/catalog.json three synthetic swatches, texture-foundry/demo-*.png synthetic geometric images.
- Normal authoring draft-local/export guards retained. No runtime/native install/export/write/collision/collaboration claim. No live module target.
- Provenance: no stock game texture/model resources, private maps/art/footprints/reference/usage records/private repo provenance or binary; fieldstone raster omitted pending rights. CC0 moss notice retained, upstream MIT start controls. License notices retained. Separate authorization before public release of Finux additions. No claim of upstream integration.
