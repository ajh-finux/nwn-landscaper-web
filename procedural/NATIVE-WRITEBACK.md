<!-- SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors -->
<!-- SPDX-License-Identifier: MIT -->

# Guarded offline regional native writeback

This slice writes **new staged editable saved-area JSON files**. It does not
write native ARE/GIT, import sidecars, HAK/MOD, a workspace, an NWN module or
a live map. It never discovers or defaults to `NWN_HOME`.

Run from the `nwn-landscaper-web` component root with Node 24:

```sh
# First make a fresh procedural preview (source region remains unchanged).
node procedural/regenerate.mjs region.json --out preview-r01

# Exact explicit material mapping: route ID -> existing palette texture name.
# Example road-materials.json:
# { "road-global": "cobble" }

# Stage the two original saved areas touched by road-global.
node procedural/native-writeback.mjs region.json \
  preview-r01/preview.json preview-r01/report.json \
  --source hv_wg_4_5=/path/to/original/hv_wg_4_5.json \
  --source hv_wg_5_5=/path/to/original/hv_wg_5_5.json \
  --road-materials road-materials.json \
  --out /path/to/new-writeback-r01

node --test tests/procedural-native-writeback.test.js
```

The example assumes the composed region contains route ID `road-global` and
both source JSON files are the exact saved-area files used to create the
converted documents. Replace the route ID and paths with the actual
`region.routes[].id` and source bindings. The output parent must already exist;
the final output directory must not exist.

## Supported source and output

The supported source is the editor's saved `Area.toJSON()` format: a full
saved-area JSON object with inline base64 Float32 heights, U8 material indices,
palette, and optional U16 blend bytes. This is the format read by
`Area.fromJSON()` and recognized by native `editor_area::is_editor_area()`
(`heights` is a string and `spacing` is absent). Native `/api/save` also
accepts this saved-area JSON, but this CLI does not call that endpoint.

For each affected loaded area, supply its exact original saved-area JSON via
a repeated `--source AREA_ID=PATH`. The CLI hashes the exact file bytes and
requires equality with all three recorded identities:
`region.sourceHashes[areaId]`, `area.source.sha256`, and
`areaIndex.sha256` / `extensions.regionSource.convertedSha256`.
It re-reads every source after preparing the patch and refuses if a source
changed during the operation. The pure API accepts explicit source text and
a caller-supplied SHA; the CLI is responsible for computing and rechecking it.

The adapter reconverts each bound saved-area source with the existing
`convertArea()` implementation and requires exact equality of the source
native-local elevation grid and all original rasters (materials, blend,
chasm and water), plus the palette and relevant source metadata. It also
checks sample dimensions, 0.625 m spacing, local origin, resref/name identity,
and the explicit manifest vertical datum/frame provenance. A source that is
not the exact converted input is refused.

Output files retain the original saved-area `name.json` identity (which can differ from the region resref) plus one `writeback.json` manifest. The manifest records both names. Only
areas containing generated road coverage are staged. The source JSON text is
patched at the top-level `heights` and `materials` value spans only; the
scanner rejects duplicate top-level keys. All other source bytes and fields
remain exactly as supplied: objects, things and doors/linkage, IDs, groups,
originals/overrides, settings, module/resref, import texture/model references,
paint curves, authoring layers, underlay provenance, water, chasm, lighting,
band, and unknown metadata. Unchanged Float32 height samples and U8 material
samples are copied from the original raw bytes; only changed sample bytes are
written. No converted feature/placement approximation is copied back over
original objects or native records.

## Terrain frame and material policy

Physical Z = native Z + the area's explicitly assigned datum. The procedural
generator has already converted physical route elevations to target
native-local heights. The adapter writes preview elevation values directly
after Float32 rounding; it **does not subtract the datum a second time**.
The manifest records each changed sample's native before/after and physical
before/after heights, local/world XY, and owning route IDs.

Only generated `road-coverage` rasters are supported. Every generated road
route must have an explicit `roadMaterials` mapping to one exact, unique
texture name already present in each affected area's palette. No new palette
entry, texture inference or material-name normalization is attempted. Full
coverage influence (`1`) is required; fractional influence cannot be mapped
losslessly to the native primary material grid. If a sample has an active
secondary blend, changing its primary material is refused rather than
flattening or rewriting blend ownership. Existing blend bytes are otherwise
preserved. Conflicting overlapping road material requests are refused.

Generated river/water rasters are rejected before staging. Original water
bodies, water levels, chasm and their rasters are reconverted and checked,
then preserved unchanged. No water carving, water-level ownership,
drainage, bridge or native river-surface adapter is claimed. Unsupported
generated raster kinds are refused. A disabled or unsupported route with no
generated raster does not itself modify a saved area.

Unconverted placeholders elsewhere do not block a route wholly inside loaded,
assigned-datum areas. Affected areas must be loaded and have a finite,
provisional manifest datum; unknown/contradictory datums are refused. Source
seam diagnostics are retained in the manifest. Existing 21–22 m seam
differences are not smoothed or changed outside the road corridor.

## Refusal conditions

The adapter refuses, before creating an output directory, when any of these
apply:

- missing/extra/duplicate source bindings, stale source SHA or source changed
  during preparation;
- native import descriptor instead of saved-area JSON, missing original
  sidecar custody, or approximate overview data;
- unassigned or contradictory datum/frame, FX_WORLD_Z0 disagreement, invalid
  native-local sample, non-finite value, or changed source grid/raster;
- wrong resref/name, dimensions, sample count, 0.625 m spacing, origin,
  palette, material grid, blend grid or converted-source identity;
- generated route other than road, generated water/river raster, unsupported
  generated raster, incomplete route coverage, or elevation changes outside
  explicit road coverage;
- missing/ambiguous palette texture, palette entry not already present,
  fractional road influence, conflicting material assignments, or active
  blend ownership at a material sample;
- unsafe path component, symlink input/parent, source/output overlap, or
  pre-existing output directory.

The CLI requires explicit input paths and `--out`. It writes a sibling
temporary directory with exclusive files and restrictive permissions, then
publishes the complete set with one same-filesystem directory rename. A
sibling lock serializes cooperating invocations. The output parent must be
owner-controlled; this is not protection against a concurrent hostile process
with write access to that parent. A failed pre-publication operation removes
its temporary directory and lock.

## Bounds

The adapter accepts at most 1,048,576 samples per area (the existing procedural-model grid limit), 64 MiB per original saved-area source, and 128 MiB per region, preview, report, material-map or staged JSON file. It validates and holds source bytes, converted grids, preview rasters and staged text in memory; it is not a streaming or all-region native exporter.

## Manifest

`writeback.json` records the region and converted-source hashes, grid hash,
generation revision, frame rule, exact route-to-palette mapping, original seam
diagnostics, unsupported generator features, and per-area source/output hashes.
Each changed elevation sample includes linear index, local/world XY, native
and physical before/after heights, and route IDs. Each changed material sample
includes index, local/world XY, old/new palette indices and names, and route
IDs. Water is explicitly marked unchanged, with zero generated water samples.

## Explicit limitations and custody required for future expansion

- This slice supports saved-area JSON, not a raw native import descriptor.
  `convert.mjs` can normalize a descriptor and hash its height/material/blend
  sibling grids, but that is not complete custody of the import set. A safe
  native-descriptor adapter additionally needs a verified immutable inventory
  and hashes for the complete per-area `.import` sidecar (original ARE/GIT,
  source image/texture/model references and any other required native files),
  plus the matching source descriptor identity. Until that is available,
  `landscaper-native-import` sources are refused.
- Existing import references and underlay provenance in saved-area JSON are
  preserved byte-for-byte, but the referenced `.import` directory and
  underlay image files are not copied. Keep those original assets available
  in the workspace when reopening the staged area; the staged directory alone
  is not a self-contained asset package.
- The exact `originals` override record is preserved. External originals
  source files and original native object placements are not rewritten.
- Generated water, secondary-blend authoring, palette extension, new placeables,
  GFF editing, export settings, module resrefs, and native export are out of
  scope.
- The staged file is editable saved-area JSON, **not a native ARE/GIT export
  and not a deployed NWN module**. The coordinator must run Node 24/Biome tests,
  reopen the staged areas in an isolated editor profile, and verify native
  engine import/export before any later integration decision.

## Pure API

`prepareNativeWriteback(regionDoc, generated, bindings, {roadMaterials})`
returns `{files, manifest}` without filesystem access or mutation. Each
binding is `{areaId, path, text, sha256, byteLength?}`; SHA-256 must cover
the exact UTF-8 saved-area file bytes. `roadMaterials` maps each generated
road route ID to an existing palette texture name. The CLI computes and
rechecks binding hashes, adds output hashes/byte counts, and publishes the
result. This helper is Node-side source logic; no viewer, editor, or native
engine behavior is changed.
