<!-- SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors -->
<!-- SPDX-License-Identifier: MIT -->

# Deterministic regional preview regeneration

From the web component root (Node 24):

```sh
node procedural/regenerate.mjs REGION.json --edits EDITS.json --out NEWDIR
node --test tests/procedural-generation.test.js
```

The optional edits file is a complete route-array replacement, not a patch
against individual nodes. It uses format finux-region-edits version 1,
regionId and sourceHashes matching the original composed region. The
authoritative hashes are region.sourceHashes (converted input file hashes,
not native descriptor hashes). Index and retained converted-source hashes
must agree when present. The kernel verifies references, not the original
external file bytes; the assembler owns those hashes. No dataRef, native
metadata path or other JSON-supplied filename is dereferenced. The CLI reads
only the explicitly named input and edits JSON, refuses output traversal
components and existing output directories/files, and writes preview.json
and report.json into a new directory with exclusive file creation.

Browser-safe API: generateRegion(doc, edits = null, options = {}) returns
{document, report}. No options are currently defined. Pass the original
composed document each time; a generated preview is explicitly refused as
a base. No timestamp, randomness or seed is used. Source and edit objects
are never modified. Original features, groups, metadata and raster evidence
remain intact, even when a global route is moved or deleted. Derived
road-coverage and water rasters use stable per-area IDs and provenance
{parentRouteId, owner, revision}; modified elevation grids also identify
their contributing parent routes. The authoritative routes remain full
world-space LineStrings, not split into area-specific authoring records.

## Geometry and frame

Physical Z = native Z + explicitly recorded datum. Never assume a zero
datum. Native FX_WORLD_Z0 evidence, when present, must not contradict the
assigned datum. The report retains frame provenance and provisional or
unassigned confidence; agreement is not native gameplay acceptance.
Unassigned/unconverted areas do not stop generation elsewhere. A route
whose centreline leaves loaded assigned-datum terrain, or whose corridor
touches an unconverted/unassigned indexed footprint, is skipped in full.

All dimensions are metres; width is full corridor width. Each grid sample
inside a polyline's round-ended corridor is assigned the closest segment
(first segment wins an exact tie). Explicit vertex Z is physical. Missing
vertex Z is sampled bilinearly from the original terrain, averaging physical
values at a shared boundary, then interpolated linearly along each segment.
The road grade has a linear crown taper, default 0.03 m at centre and zero
at edge (properties.crown or crownM). River water follows the same profile;
bed target is water level minus properties.depth or depthM (default 1 m).
Generated native height = physical target minus that area's datum. Water
rasters contain native-local surface elevations, null on dry samples.
Road coverage rasters contain layer influence or null outside the corridor.

Enabled routes on visible nonzero-weight layers are processed in stable
route-ID order. Layer weight blends target elevation against original
terrain; opacity remains visual only. For same-kind overlapping corridors
the later sorted route wins the height at each overlap sample; each route's
coverage remains individually inspectable. This is not a junction solver.
Fractional influence may retain pre-existing physical edge differences.
Full-weight targets use the same world coordinates on both sides of a
shared sample. Differing grid spacings can yield different interpolated
edge profiles between samples.

Road/river corridor intersections, road overlap with original sampled
water, or route overlap with original chasm samples are unsupported and
skipped, not replaced by a dam or fabricated bridge. A bridge policy and
native bridge adapter are future work; even an explicit bridge request
cannot yet generate a bridge. Original raster evidence is preserved; no
guessed route or water drainage is inferred from painted materials.

Only corridor samples may change. There is no global smoothing or
resampling. Existing region.seams are retained as **source** diagnostics;
report.sourceSeams copies them, and report.seamConflicts compares original
and regenerated physical elevation along shared edges (including existing
mismatches and unassigned frames). The preview physicalElevationRange is
recomputed from assigned-datum preview grids. Report includes per-route
status and unsupported reasons, affected area IDs, world sample bounds,
changed sample counts and maximum absolute height changes.

## Limits and integration

This is a bounded, synchronous in-memory kernel: at most 64 loaded areas,
1024 indexed cells, 4 million base elevation samples, 4 million candidate
route/area raster samples, 128 routes, 4096 vertices per route, 16384 total
vertices, 100 m width, 32 million counted work units, and the model's
16 million JSON-node / 1,048,576 samples-per-grid validation bounds.
A limit violation throws instead of returning a partial result.
CLI JSON input/output is bounded to 128 MiB per file. Grid, route and
metadata copies can coexist; no streaming or performance guarantee for
every valid document. No unsupported bridge, slope engineering, bank
feathering, hydrology, flood connectivity, native collision, model placement
adjustment, manual material ownership reconciliation or pathfinding is
claimed. The preview renderer can display route lines and native-local
water/elevation; road-coverage styling is a consumer responsibility.

**The first regenerated output is procedural preview data, not a deployed
NWN module.** No native export adapter, HAK/MOD writes, live-map writes,
deployment or restart is included. Native worker-2 Node 24 execution and
three-area browser checks are required before acceptance. Integrate the
bounded file diff, not the filtered GitHub ancestry.
