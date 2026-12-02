<!-- SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors -->
<!-- SPDX-License-Identifier: MIT -->

# Regional procedural assembly

From the web component root with Node 24:

```sh
node procedural/compose.mjs --grid ../finux-core/docs/design/hrafnvik-world-grid.json \
  --area hv_wg_4_5=north-procedural.json \
  --area hv_wg_5_5=east-procedural.json \
  --area hv_wg_4_8=bramblemere-procedural.json --out region.json
node --test tests/procedural-region.test.js tests/procedural-converter.test.js
```

The inputs are already converted single-area procedural JSON, not native import
descriptors. The CLI never reads referenced native data or changes any input,
and refuses existing output files. Each explicit resref binding is authoritative
unless contradicted by a recognized source identity or native frame metadata.
Unrecognized converter display names (e.g. wildnorth) may be bound explicitly;
the caller is responsible for verifying the native resource. No resref digits,
legacy road recipes or destination IDs determine placement.

The manifest's areas and extensions supply all cells, including reserved and
negative-coordinate cells. Tile size is 10 m. The current manifest has 169
distinct cells, each nominally 320 by 320 m. Only supplied areas have grids;
unconverted placeholders are metadata, never fabricated terrain. Loaded area
IDs are stable resrefs; original area IDs/names are retained in
extensions.regionSource. Actual dimensions are preserved, with mismatch
warnings; duplicate cells, overlapping footprints and rotations other than zero
are rejected. Identical layer IDs must have equivalent complete definitions;
generic additional layers and fractional opacity/weight are supported.

## Shared region extension

The existing version-1 header, local areas, layers and warnings are retained.
region.areaIndex records the resref/areaId, manifest coord, actual dimensions,
availability, placement (world X east, Y north, Z datum, rotation zero),
frame provenance/confidence and optional dataRef/sha256. dataRef is an
informational input basename, not a URL to fetch; sha256 hashes exact converted
input bytes. region.sourceHashes maps loaded area IDs to these hashes;
region.gridSha256 separately hashes the exact manifest bytes. There are no
timestamps; ordering is deterministic by resref and layer order/ID.

Area feature IDs are namespaced as encodeURIComponent(areaId) + ':' +
encodeURIComponent(originalId); properties.originalFeatureId keeps the exact
original feature identity. Raw feature properties, provenance, raster IDs,
group records, original overrides and extension data remain local evidence;
group member references remain original source IDs and can be resolved through
originalFeatureId. Regional route editing is implemented in the standalone composite viewer; see [regional spline editing](../docs/procedural-region-viewer.md) for stable anchor-attached sections, explicit Join/Split/Property break, source-bound edits and bounded local preview. The region package itself remains an immutable source interchange and does not write native area data.

Only explicit road/river LineString features with an explicit positive width
(or twice the saved curve radius) are lifted. Their local records remain for
inspection, with properties.parentRouteId identifying the authoritative full
world-space route in region.routes. Renderers can suppress duplicate display
of those local lines when showing routes. Original curve records are retained
as evidence, not inferred ownership. Missing-width lines remain local with a
warning. Closed outlines, shapes, water and painted material grids never
become guessed routes. Existing 2-D lines remain 2-D; no vertex elevation is
fabricated. Any later route vertex Z is physical, not native-local.

## Physical frame and seams

Physical Z = native elevation + placement.z. The only assigned datum is the
manifest's explicit vertical_datum_m, including zero; missing remains null.
Known values are provisional, not native acceptance. The composer inspects
FX_WORLD_Z0/GX/GY when present in retained source metadata or native descriptor
and rejects contradictory numeric values; observed datum alone never assigns
an absent manifest value. Unknown datum prevents physical comparison and must
prevent later cross-area physical regeneration. The shared physicalElevationRange
(min/max) uses only loaded assigned-datum terrain, or null if none.
All elevation and raster arrays stay native-local and unmodified; consumers
must add the datum for physical visualization and subtract it for target native
regeneration.

region.seams records loaded cardinal neighbors: x means west/east; y means
south/north. For coincident boundaries it compares physical edge heights at
the union of sample positions (linear edge evaluation if spacings differ),
reporting sample count, maximum and mean absolute discrepancy in metres.
Gaps, partial boundaries, unknown datums and discrepancies are warnings.
These are diagnostics, not seam repairs or acceptance; no smoothing,
resampling of stored grids, water carving, or native writes occurs. The actual
three-area native seam measurements must be checked on worker2.

Browser-safe exports: validateRegion(doc), areaPlacement(doc, areaId),
regionBounds(doc, {loadedOnly=false}), localToWorld(placement, [x,y]),
worldToLocal(placement, [x,y]), and composeRegion(grid, sources, {gridSha256}).
composeRegion sources are {resref, doc, sha256, dataRef?}. Bounds use actual
footprints and return west/south/east/north. Transforms are XY only.
The helper returns a validated independent document; unknown area IDs throw.

CLI memory limits: 64 converted files, 64 MiB per input and 128 MiB aggregate
input bytes including the manifest. The existing model validator limits each
grid to 1,048,576 samples and a document to 16 million JSON values/keys visited;
the region index is limited to 4096 entries. All parsed inputs, independent
output records and serialized output coexist in memory, so peak heap is larger
than input size. This is a bounded in-memory assembler, not a streaming loader
for all 169 cells at once. Neither regeneration nor atomic route editing is in
scope. No deployment or canonical history merge is implied.
