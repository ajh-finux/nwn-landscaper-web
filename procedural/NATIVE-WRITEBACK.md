<!-- SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors -->
<!-- SPDX-License-Identifier: MIT -->

# Guarded offline regional native writeback

The adapter stages **new editable saved-area JSON files**, not live maps, a
workspace update, an ARE/GIT export, or a deployed module. It does not discover
or default to `NWN_HOME`. It consumes the section-aware procedural generator's
road, river, cliff and forest outputs from the same immutable source region.
The native-import roundtrip bridge separately verifies and retains the native
import sidecars and invokes the normal exporter in an isolated workspace.

## Invocation

Run from the `nwn-landscaper-web` component root with Node 24, after integrating
the matching section-terrain generator:

```sh
node procedural/regenerate.mjs region.json --out preview-r01
node procedural/native-writeback.mjs region.json \
  preview-r01/preview.json preview-r01/report.json \
  --source a=/path/to/original/a.json \
  --source b=/path/to/original/b.json \
  --road-materials road-materials.json \
  --water-materials water-materials.json \
  --forest-blueprints forest-blueprints.json \
  --out /path/to/new-writeback-r01

node --test tests/procedural-native-writeback.test.js tests/procedural-native-water.test.js
```

Only supply material maps for the generated routes that need them. A road map
is route ID to exact existing palette texture. A water map is route ID to
exact existing palette texture or JSON null (retain the original paint).
A water route can instead declare its bedMaterial property. Forest receipt
keys are the JSON-encoded pair [areaId, featureId], not route IDs.
No material map is required for cliff or forest. Forest alone requires its
explicit blueprint receipts, and may need source bindings for otherwise
untouched exemplar and neighboring clearance areas.

The direct CLI is for exact saved-area sources with the simple equal-hash
binding contract. For captured imports and original-placement sidecars,
use the separately owned native-import roundtrip bridge. The bridge supplies
canonical saved-area inputs with separate saved/converted hashes and verified
originals evidence to the pure adapter. Never supply a raw descriptor as an
editable save or use fabricated source hashes to bypass verification.

## Source custody and staging

The source is the editor's saved Area.toJSON format: inline base64 Float32
heights, U8 material indices, palette, optional U16 blend and native water
and placement lists. It is the format recognized by Area.fromJSON and native
editor_area::is_editor_area. Native import descriptors are not this format.

Each bound area has a finite assigned datum, verified dimensions, local origin
and 0.625m spacing. The adapter reconstructs source grids/rasters and relevant
metadata through convertArea and requires exact equality. It checks the
source saved-area name, recorded hashes, datum evidence, original coverage
and generation receipts. It never trusts generated content as source data.
Captured originals additionally need the exact originals projection and its
source descriptor from the verified import bridge. The bridge must verify raw
descriptor, saved JSON, converted JSON, originals response, raw GIT and all
required import-sidecar byte hashes before calling the adapter. The pure
adapter compares their supplied identities and reconstructed data; it does
not independently read or hash those files.

The direct CLI computes SHA-256 of the input bytes, refuses symlinks,
traversal, duplicate paths and output/source overlap, and rechecks all inputs
before publication. The final directory must be new and its parent must
already exist. It writes a sibling staging directory under an exclusive
cooperating lock, then publishes the complete output set with one same-
filesystem rename. On failure before publication the temporary directory and
lock are removed. The parent must be owner-controlled; this is not protection
against a hostile process with write access to it.

Only affected loaded areas are output. Original fields outside the explicitly
changed top-level value spans remain byte-for-byte unchanged. In changed
arrays all original records retain their content and order; the new value
span may have different JSON whitespace. The adapter preserves original
objects, doors, IDs/counters unrelated to generated additions, original
overrides, groups, settings, module and resref metadata, underlay, paint
curves, layer records, lighting, chasm and import references. It never
replaces existing placement arrays with approximate converted features.

## Terrain and material contract

Physical Z = native Z + the assigned area's datum. Generated elevation and
water levels are already native-local. The adapter rounds heights and levels
to Float32 as the native renderer does and **never subtracts the datum a
second time**. Source seams are reported; there is no implicit seam repair.

- Road: generated road-coverage must contain null outside and 1 inside,
  with explicit route-to-palette material mapping. Fractional road paint and
  conflicting overlapping material assignments are refused.
- River: generated water is a native-local level raster (null for no water).
  The companion water-bed-coverage raster contains 1 inside the accepted
  bed and null outside, including covered but unchanged or dry samples.
  Its count must agree with the generation report. Width, depth and flow
  decisions come from the generator's output, not recomputed hydrology.
  Legacy wet-only rasters are accepted if the wet count accounts for the
  entire reported footprint; a legacy constant-width river can reconstruct
  its coverage with count verification. Variable-width dry beds require the
  explicit typed mask. The adapter does not invent a lake or coastline
  generator: those kinds require valid produced level/coverage evidence.
- Cliff: generated cliff-coverage contains null outside, its exact layer
  weight inside. Native-local elevation changes are bounded by the configured
  raise profile and confined to that mask. Materials/blend are not repainted.
  Cliff changes beneath original point/outline placements or overlapping
  generated height ownership are refused.
- Forest: generated local Point features with parent route, section and
  model-source provenance are validated against the exact source exemplar,
  stable world lattice, original placement clearance and affected-area
  reports. Forest alone changes no elevation, material, blend or water.

A water bed mapping paints its covered dry and wet samples. Null explicitly
retains source paint. A requested water-bed texture must be an exact existing
palette entry; varying per-section bed materials require an explicit material
raster and are currently refused. Active blend or existing owned paint
samples cannot be silently replaced. Palette extension belongs to the
verified import bridge before generation and staging.

Mixed overlapping water/road/cliff footprints, original chasm or water
intersections, incompatible overlapping water courses and forest positions on
generated terrain are refused. There is no supported bridge-policy or
regional hydrology solver. Existing source water must retain its exact
individual flood coverage on the changed terrain; refusal is preferable to
silently enlarging or draining it.

## Native water

The adapter stages the canonical native records {id,i,j,level,bounds} and
proceduralWater ownership (regionId, areaId, routeId, sourceSha256, version).
The bounds are inclusive native sample indices. Equal Float32 surface
samples are represented by bounded row runs, combined vertically only when
the horizontal interval and exact level match. Sloping flow is not flattened.
Original water records remain first; legacy missing water IDs are assigned
using the native editor's identity convention before additions.

Sparse four-connected flood verification uses shared generation-stamped
scratch arrays and a bounded count of actual visited candidates. It checks
each original body's exact old/new flood membership and compares the
generated Float32 surface sample-by-sample. This replaces the prior
full-grid-per-body work estimate; 198 original bodies and 1,022 distinct
generated patches are covered by the 513 x 513 (32 x 32 tile) test. It is
not a promise of arbitrary-size runtime performance: the native engine and
editor still have their own flood costs. Excessive actual flood work or body
count is refused. Dry beds can have zero additional water bodies while
retaining explicit bed height and material changes.

## Native forest

The generator's non-baked placement intent is not by itself a native
placeable. The observed native export of Area.objects with baked:false
produced no native placeables on reimport. Therefore generated forest is
materialized in Area.things, not objects. Each addition has a fresh numeric
ID from nextThingId, kind:placeable, the verified blueprint resref, local
x/y/z, radian bearing, a stable area/id-based tag, and fields Static:0 and
Useable:1. The counter is advanced monotonically. Original objects, things
and their IDs are preserved. No scale or Appearance instance override is
invented: native Things require unit scale and the exact verified blueprint
appearance. Blocking intent remains in ownership metadata, not a guarantee
of impassable native collision or walkmesh.

Exemplars may be saved object model/appearance evidence, a saved Thing with
an explicit blueprint, or a captured imported original with its actual
TemplateResRef and preview appearance in the imported hak/TLK context.
For an original or Thing, the selected blueprint must match its existing
resref. An instance's actual appearance can differ from its UTP, so the
target blueprint's actual appearance/model must be checked independently.
Model-only exemplars need explicit mapping, never a guessed blueprint.

For each exemplar key, the verified target receipt has the following shape
(the values below are schematic, not a usable receipt):

```text
"[areaId,featureId] encoded as JSON": {
  version: 1,
  sourceSha256: <bound converted source hash>,
  model: <verified model>,
  appearance: <verified placeables.2da row>,
  blueprint: <verified UTP resref>,
  evidence: {
    target: <target context identity>,
    blueprint: {resref, source},
    blueprintModel: {resref, kind: "placeable", model},
    placeable: {model, row, source},
    blueprintAppearance: <actual UTP appearance row>,
    blueprintSha256: <actual UTP byte hash>
  }
}
```

The blueprint search and blueprint-model resolution, actual UTP resource,
and placeable catalog must refer to the same verified target context.
The offline adapter checks the receipt's internal consistency and binding;
it does not perform those live lookups. No generated native collision
certification follows from matching a blueprint, model and appearance.
The coordinator must run the normal engine export and reimport before
accepting native placement/pathfinding behavior.

The generated proceduralForest record retains region/source identity,
feature and route/section identity, exemplar and blueprint evidence and
blocking intent. The manifest's forest.identityMap records featureId,
nativeThingId, tag, routeId and sourceSha256. Source ownership checks
reject reusing staged generated records as the immutable original.

## Repetition, reset and limits

Regeneration is from the same immutable original sources into a different
new output directory. Identical inputs give deterministic bytes and generated
IDs. Reset means discard the previous staged result and regenerate from the
original with the changed routes; it is not allocator rewind or in-place
replacement of an edited native area. Do not use a previous output as a new
base. No original/source file is ever overwritten.

The adapter accepts full-detail areas within the original 3–32 tile dimension
guard and 1,048,576 sample grid ceiling. The direct CLI allows 64 MiB per
source and 128 MiB per region, preview, report, mapping or staged file.
Water is bounded by 65,535 body records and 32 million visited flood
candidates; forest by 8,192 generated placements and 32 million clearance
work units. These are adapter validation bounds, not native engine guarantees.
Original import and underlay references require their separately retained
sidecars. The output set alone is not a self-contained asset package.
Native export, reimport, collision, blending, arbitrary palette extension,
unconfigured terrain kinds and live module changes are outside this adapter.

## Pure API and manifest

`prepareNativeWriteback(regionDoc, {document, report}, bindings,
{roadMaterials, waterMaterials, forestBlueprints})` returns
`{files, manifest}` with no file access or mutation. Each saved binding
contains areaId, path, text, sha256 and optional byteLength. The bridge can
also provide convertedSha256 (distinct from the saved hash), originals,
originalsText and originalsSource ({path, sha256}). Every supplied hash must
have been verified against the actual bytes by the custody reader.

The manifest contains the source and converted identities, exact material and
blueprint maps, input/output hashes (CLI), datum rule, affected area receipts,
source seams, unsupported generator diagnostics, changed elevation and
material samples, water summaries, cliff coverage and forest identity maps.
The original SHA remains the basis of generated ownership. The full native
import receipt, including raw GIT and sidecars, is maintained by the import
bridge, not by a second export store.

`prepareNativeWater` and the native forest helpers are pure adapter
components; the integrated writeback path should be used for the complete
preflight and atomic staging. The native import bridge consumes the same
adapter rather than creating a separate materialization implementation.
