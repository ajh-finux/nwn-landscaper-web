# NWN World Builder: first-look browser review

This is a synthetic, browser-only review of the proposed shared suite navigation and authoring UI, not a release candidate, PR, native engine integration or production deployment.

From this directory, run python3 -m http.server 8769 --bind 127.0.0.1 (use a free local port), then open:

- http://127.0.0.1:8769/?finuxTool=worldview — NWN GIS. Open Technical options and import demo/region.json, or select an area in Atlas and open it in GIS. The two unequal-sized area footprints, gradients and routes are synthetic. Source/datum and seam checks are demonstrators, not native evidence.
- http://127.0.0.1:8769/?finuxTool=atlas — Atlas Explorer, the same synthetic registered geometry as GIS.
- http://127.0.0.1:8769/?finuxCatalog=texture — Texture Foundry. Material study, Library & catalog (three synthetic swatches), and Image → mosaic (synthetic image or your own locally chosen image).
- http://127.0.0.1:8769/?finuxTool=architect — Architect local draft.
- http://127.0.0.1:8769/?finuxTool=placeables — browser UI, no installed asset catalog.

NWN World Builder title first, then Atlas, GIS, Landscaper, Architect, Library, Foundry. Full registered tool names remain in tooltips/accessibility labels, stable route IDs unchanged. Click or use Enter on the same header chevron for Full → Compact → Line → Full; Line exposes only the centered control, and the narrower header uses the short-label chooser. Header mode survives reload. The side collapse tab has narrow painted chrome with a larger pointer/keyboard hit target. Foundry distinguishes MISSING (a listed/invalid/unavailable thumbnail, not evidence of the native texture) from REF (metadata only). Failed thumbnail URLs are not retried by selecting/filtering; deliberately Reload catalog to retry. Missing runtime catalog remains explicit and clears the exported digest; no fabricated thumbnail. Existing local draft/export guards apply. No engine is running, so no native area writes, asset installation, live collaboration, module data, engine-dependent export, or native collision acceptance. The Landscaper 3D view is not supported by this static fixture. Some unavailable engine/asset functions report errors; don't point this packet at a live module.

Only source code, upstream/vendor license notices, the CC0 ambientCG moss sample (see adjacent license), upstream MIT-authored start controls, and original synthetic fixtures are included. Stock game texture/model resources, private authored maps/art/footprints, private reference/usage catalog, private Hraf town-square study, private provenance repository metadata, and engine binaries are not included. Fieldstone-specific raster assets are omitted pending explicit redistribution review. No upstream merge or acceptance claimed. This first-look snapshot (first-look-synthetic-v3-9cdf63ac5aee) is distinct from the owner's local review. It updates shared browser chrome and missing-thumbnail handling only. Regular source code licenses retain their original notices; authorize redistribution of Finux additions before public push.

## AI equivalent

- scope=browser-review-only, native_engine=false, release_candidate=false, publication=false.
- Serve directory read-only on loopback. Active app IDs worldview, atlas, texture-foundry, architect, placeables. landscaper native renderer excluded from acceptance.
- demo/region.json synthetic unequal-area source, atlas/viewer-manifest.json synthetic geometry, textures/catalog.json three synthetic swatches, texture-foundry/demo-*.png synthetic geometric images.
- Title first; Atlas/GIS/Landscaper/Architect/Library/Foundry short labels/order; exact registered names tooltip/a11y, stable routes unchanged. One Full→Compact→Line→Full control and saved header state, narrow chooser; wider hit target than narrow painted side tab. MISSING=listed/invalid/unavailable thumbnail, not native texture proof; REF=metadata only. Failed URL cached for current catalog session, intentional Reload retries, no filter/select retry. Catalog absence status/digest clear, no fabricated image.
- Normal authoring draft-local/export guards retained. No runtime/native install/export/write/collision/collaboration claim. No live module target.
- Provenance: no stock game texture/model resources, private maps/art/footprints/reference/usage records/private repo provenance or binary; fieldstone raster omitted pending rights. CC0 moss notice retained, upstream MIT start controls. License notices retained. Separate authorization before public release of Finux additions. No claim of upstream integration.

## GIS follow-up: dock zones, area navigation, draft preview cache

GIS uses the shared four-zone dock controller (mouse or keyboard Move controls, independent shades, Layers close/reopen). Atlas and GIS use a single pinned synthetic source with two unequal-size areas. Right-click a selected area to generate a schematic draft roads/streams preview; the same-origin cache follows the validated browser draft, including old/new route corridor invalidation and Undo. Atlas highlights areas with draft work. The preview is not native terrain generation.

The retained-native catalogue link validates exact native import identity and revision when an operator installs a reviewed native binding registry and its digest in the source pin. No native bindings, maps, module, engine or live data are distributed here: native navigation is explicitly unavailable in the synthetic review. This source-only branch is not a complete upstream-current paired RC; no PR, rollout or maintainer acceptance is claimed.

## Current review source follow-up: shared controls and same-window handoff

This source-only synthetic review carries the browser code for the owner's current same-window suite review: a compact Build panel reports the loaded and available review markers without reloading; actual pane visibility, resize, Move and Float/Redock controls; one shared schematic preview request/visibility state in Atlas and GIS with a clock tooltip; a common absolute-metre elevation aperture (Global and Locked alternatives); and same-window native handoff/Return code that preserves the mounted source tool and guards the exact native area identity and pending native save. The private review was tested with retained native imports and the owner reported the same-window round-trip working. The public static fixture has no reviewed native registry or engine; it refuses native navigation before any catalogue fetch. No public native map/asset data or native write/merge acceptance is claimed. The native edited minimap remains unresolved; schematic routes are not proof of native roads. Historical route provenance is presented separately below.

The public marker is `suite-first-look-synthetic-v4-route-provenance-r2`, deliberately distinct from the owner's private Current. This is a source-review update on the existing first-look branch, not a matched upstream-current RC, PR, install, or maintainer acceptance.

### Historical route examples and viewport preservation

This static synthetic fixture adds one imaginary recorded course and one imaginary proposed course, both hidden by default. The Layers panel can show each separately; the proposed course is dashed. The existing synthetic authored roads and stream remain visible and unchanged. The new synthetic evidence is independently pinned in demo/atlas-route-evidence.json; old public proposal documents bound to the earlier layer set require review before re-import. Presentation partitioning preserves the source evidence/geometry and its proposal basis for the same manifest. No native road/water classification or private map is included. The same-window Atlas source ignores zero-size hidden layout transitions so an already panned and zoomed viewport is not reset on Return; real nonzero resize still redraws. Public native navigation remains unavailable without an actual reviewed native registry.
