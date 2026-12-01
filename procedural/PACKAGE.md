<!-- SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors -->
<!-- SPDX-License-Identifier: MIT -->

# Regional overview package

Node 24, from the web component root:

```sh
node procedural/package-region.mjs region.json --out new-package
node procedural/package-region.mjs --grid grid.json \
  --area hv_wg_4_5=north.json --area hv_wg_5_5=east.json \
  --out new-package --max-side 65
node --test tests/procedural-package.test.js tests/procedural-region.test.js
```

The direct mode is preferred for large regions. It reads a bounded grid manifest
and one converted procedural document at a time, never native binary files or
paths embedded in JSON. First pass: compose each explicit binding with
composeRegion, combine compatible layer definitions, authoritative loaded index
entries, routes, warnings, physical range and exact original edge diagnostics.
Second pass: reread each source, reject changed byte hashes, compose again and
write one detail with the merged layers and original composed warnings. All
unconverted manifest cells remain placeholders. Neither pass guesses a road,
uses resref digits as coordinates, or changes a datum or terrain seam.

The monolithic mode accepts positional INPUT.json or --input INPUT.json.
It is capped at 128 MiB; direct inputs are each capped at 64 MiB, with at most
4096 bindings/index cells. No aggregate source-byte buffer or full region grid
is built in direct mode. Memory retains the manifest, compact overview records,
all route metadata, feature IDs and native edge samples, plus one converted
area and its composed copy and serialization. The shared per-document validator
still limits each detail and the final overview to 16 million visited JSON
values; oversized routes or a very large --max-side may exceed that cap.

## Files and contract

- overview.json is finux-procedural-map version 1. The complete areaIndex,
  original converted sourceHashes, units/axes, region ID, routes (including
  arbitrary spline metadata), physical range, seams and layers remain intact.
  region.streaming.version is 1, and detailSources maps loaded area IDs to
  {url, sha256, bytes, sourceSha256}. Relative detail URLs use a safe filename
  (a- prefix for short lower-case IDs, h- SHA-256 of the JSON-encoded ID otherwise).
  sha256 hashes exact detail UTF-8 bytes; sourceSha256 is the original converted
  source hash, not the native descriptor hash or the detail hash.
- Each detail is a standalone version-1 document, one original namespaced area
  record unchanged, identical layers/axes/units/warnings and no region.
  Unknown top-level and regional metadata in monolithic inputs is stored once
  in the first detail's packageMetadata; its location and omitted keys are
  recorded in streaming.omissions. Direct-source unknown root fields remain
  in that area's packageMetadata.convertedRoot.
- Each loaded overview area has extensions.proceduralDetail.level = overview,
  approximate = true, sampling method, original and sampled dimensions/spacing,
  omitted metadata keys and counts of detail-only features/rasters. Exact
  road/river features and authoritative routes survive; object/other feature
  evidence and non-water rasters are detail-only. Source identity, regionSource,
  original-placement source identity and native file hash records remain.
  Other area/extension/grid metadata is detail-only. The overview is not a
  regeneration input or a substitute for native terrain.
- Default max-side 65; accepted integers 2–257. Decimate on one integer stride
  dividing both grid interval counts, retaining corners, square spacing,
  extents, native-local elevation and null/finite water samples. If no stride
  satisfies exact extents and bound, reject rather than distort. Sparse water
  and narrow features may disappear in this approximate view. No smoothing,
  invented data, seam repair, or physical Z conversion of stored samples.
- receipt.json is written last and records overview SHA/bytes, detail aggregate
  bytes/count, route/index counts and full versus sampled elevation/water counts.
  No timestamps. Same input bytes and options yield deterministic outputs;
  direct bindings can be reordered without changing output.

Output must be a new directory under an existing non-symlink parent. Existing
outputs, symlink inputs/parents and explicit parent traversal are refused.
Files are exclusively created with restrictive permissions. An interrupted or
failed operation may leave an incomplete directory WITHOUT receipt.json; use
a new destination after inspection. This is an offline tool for an owner-
controlled output parent, not protection against a concurrent hostile process
with write access to the same directory. No output is installed or published.

## Pure Node helper API

packageRegion(doc, {maxSide=65, onDetail}) and
packageSources(grid, bindings, {gridSha256, maxSide=65, readSource, onDetail})
return {overview, overviewBytes, receipt}. Neither mutates input, uses network,
or writes files. Callbacks are synchronous: readSource(binding) returns
{resref, doc, sha256, dataRef?}, with SHA of exact converted input bytes, and
onDetail({areaId, url, bytes, record}) receives one exact UTF-8 Buffer at a time.
Callbacks may observe partial output on error; do not publish until success.
verifyDetail(bytes, overview, areaId) checks byte length/hash, source binding
and standalone area identity/dimensions, returning the parsed detail.
The caller must supply trusted manifest/source hashes; the helper does not
re-open source files. The CLI computes them. detailURL(id) and checkMaxSide(n)
are also exported. No browser or viewer code changes.

## Read-only road-source audit (Finux source pin b7726fc0)

- finux-core/docs/design/hrafnvik-world-grid.json: current regional_alignment
  says legacy road/generator coordinate recipes are historical and current area
  coordinates, neighbours and alignment notes authoritative. Older south_road,
  coastal_region.routes, road_boundary_y and stream control fields are not
  current full editable splines.
- finux-core/tools/areas/align_regional_landmarks.py: explicitly records that
  distinction when changing placement. finux-core/tools/areas/prepare_regional_grid.py
  only adds plain stock grass cells, segmented transitions and arrivals,
  preserving existing authored terrain. It creates no road curve intent.
- finux-core/docs/design/world-map/regional-roads-water-contracts-20261125.json:
  mine.main_anchors/south_branch/east_branch, west.western_road/ferry_road,
  greycliff_route.course/branches and seam/arrival/datum records are explicit
  historic production-plan geometry, some draft subsections alongside cumulative
  installed/loaded receipts. Their local/group frames require reconciliation
  with the current manifest and current terrain/provider before reuse.
- finux-core/docs/design/world-map/coast-road-contracts-20261125.json:
  area-pair local edge XY, 3.8m widths and arrival positions, not complete
  centreline geometry; native client walk false.
- finux-core/tools/areas/hrafnvik_coastal_region.py: ROUTES contains old cell-
  coordinate tile paths applied via stock tile connectivity; not metric splines.
  restore_hrafnvik_native_roads.py restores historical tile IDs/orientation,
  not control points. expand_regional_exteriors.py preserves portal alignment,
  not authoring centreline geometry.
- Current exact saved Landscaper paintCurves (when actually present in verified
  saved source) are the authoritative explicit anchors, optional offset handles,
  radius/material and ownership evidence; procedural/model.js retains their
  original records and region.js lifts eligible road/river lines. No such curves
  are known in the coordinator's real fixtures. No verified current live
  saved curve records were found in the bounded pinned Finux-core audit.
  Native provider/ARE linkage and current saved projects must be checked by
  the coordinator. Do not infer roads from material colours or import stale plans.

### Cumulative terrain-design route recovery (not performed by packager)

The contract's cumulative.terrain_design explicitly describes geometry from
native exports selected for the cumulative module. Its 39 map receipts carry
editor_map, area, coordinate, datum_m, candidate_sha256, version, provider and
provider_sha256. All 39 receipt coordinates match the pinned manifest. The
reported source candidate is a0cb084557661c80bcc2c46bbb56a27271e0964e; it is
not accessible as a commit in this filtered repository. The coordinator reports
38/39 candidates still match the current provider and datum; in04/hv_wg_0_2
has been replaced. This is stronger evidence than a historical design plan,
but not a recovery of exact saved paintCurves.

The following JSON pointers are relative to
/cumulative/terrain_design/design in regional-roads-water-contracts-20261125.json.
Each is an ordered array of global XY metre pairs, with 320 m original
contract cell size. The listed cells are receipt editor_map names traversed
by the straight segments; non-receipt extensions and stale in04 are separately
identified. These are point courses, not records of Bézier handles, interpolation
rules, ownership runs, road width/material or per-vertex physical Z. Without
the actual generating implementation, whether points were sparse original
generator anchors or sampled vertices is unverified. Use only their recorded
piecewise-linear meaning for extraction, not a fitted spline.

| Pointer suffix | Points | Receipt-backed cells | Outside receipts or stale |
| --- | ---: | --- | --- |
| /east-water/road | 12 | em123, em113 | fx_millford, fx_willowmead |
| /eastmere/road | 22 | el111, el121, el122, el132 | fx_willowmead, fx_eastmere |
| /silverbough/road | 17 | in54, svnorth, svwood | fx_elf_village |
| /trunks/routes/millford | 21 | tr94, tr104, tr114 | hv_wg_7_4, fx_millford |
| /trunks/routes/dwarfhold | 18 | tr85, tr86, tr87 | hv_wg_6_5 |
| /trunks/routes/goblin_spurs/0 | 4 | tr85 | hv_wg_7_4 |
| /trunks/routes/goblin_spurs/1 | 5 | tr85 | none |
| /inland/routes/watch_barony | 21 | in14, in03 | hv_wg_2_2, stale in04 |
| /inland/routes/gate | 4 | none currently verified | stale in04 only |
| /inland/routes/barony_coast | 25 | in03, in02, in01 | stale in04 |
| /inland/routes/lateral | 8 | in02 | none |
| /inland/routes/wood | 20 | in54, in55, in56 | none |
| /inland/routes/bramble | 9 | in56, in46 | none |

Bounded extraction specification for the native coordinator:

1. Pin the contract bytes and current world grid, including the full SHA-256
   of both. Whitelist only the 13 pointers above. Require finite XY pairs
   in original order. Keep full original course and original point indices
   as provenance; no simplification, extrapolation or joining separate arrays.
2. Verify each covered receipt's candidate file SHA, active first-winning
   provider SHA, native ARE identity and FX_WORLD_Z0, and exact current manifest
   placement/dimensions. Do not derive placements from editor_map/resref digits.
   Reject duplicates and ambiguity. Bind the resulting route to the actual
   region.sourceHashes entry for every verified converted area; record
   candidate/provider hashes separately from converted-file and detail hashes.
3. Intersect each straight segment with verified area footprints, inserting
   only exact line/rectangle intersection vertices where needed. Keep each
   contiguous verified fragment separate. Mark gaps/unverified extensions
   explicitly; do not bridge them. Boundary-only contacts require explicit
   ownership review, and no route through stale in04 is accepted. Recheck
   candidate material/terrain evidence and road seams before treating any
   fragment as matching current rendered road, but never infer geometry from
   colours. A receipt proves terrain identity, not the road algorithm.
4. Preserve exact original XY and keep Z absent. If the viewer supports a
   linear authoring mode, these may become editable *recovered design-course*
   records after review, with pointer, original points, segment/clip indices,
   source hashes, frame and coverage status retained. Width is not in these
   13 arrays: require separately verified route-specific width from the
   generating source or an explicit owner decision. Do not substitute the
   unrelated 3.8 m coast-seam width. If width or linear interpolation cannot be
   established, retain as non-regenerating reference overlays, not enabled
   authoritative routes. No fabricated smooth spline handles, ownership runs,
   material, height or enabled regeneration. Cumulative road_seams.world_xy_m
   and ground_world_m are boundary checks, not complete route definitions.
5. Keep exact saved paintCurves preferred if subsequently found. The arrays
   headwater, middle, lower_course, shore and other water design data are
   not road pointers; neither old draft plans nor these are automatically
   extracted. No packager or live module changes result from this audit.
