# Section-aware procedural generation

Road/stream generation samples the complete cubic control hull and associates
each sampled segment with its anchor-attached section. Nearest centreline
selects width/depth/crown; ties at a property station use stable section ID.
No wider section's rounded end spills into a nearer narrow section. Explicit
touching split siblings use the same nearest-section ownership rule. Source
physical levels and original hazards use the existing regional kernel; native
road-coverage format remains unchanged. Varying widths enlarge streaming
corridor preflight. No source grids are mutated.

Forest/cliff are opt-in with route.properties.terrainGeneration =
{version:1, filled?:boolean, modelKey?:string, spacing?:number}. Legacy design
linework remains non-generating until explicitly enabled/configured. Both
sides means half width each, left/right means full width on the directed side.
Cliff raises the designated side by height, tapering over falloff at its outer
edge (limited to the available side width); filled cliff raises an interior plateau with inward falloff. Filled
outlines require three nodes, one section and a straight closing edge; unfill
before Join/Split. Forest/cliff joins require matching generation settings; the
bounding rectangle must be loaded and physically bound. Unassigned or missing
base, original water/chasm, mixed feature intersections and work overflow
reject rather than guessing. Original seams are reported, not secretly fixed.

Forest chooses an existing source placeable feature (modelKey is JSON
[areaId,featureId]). Native Things carry their explicit saved `blueprint`;
the converter preserves it with source index and stable original ID.
Imported originals carry the API's explicit `resref` (GIT TemplateResRef)
and successful instance `preview` (model, appearance, imported hak/TLK
context). The converted provenance.source and retained originalPlacements
record must agree; missing or conflicting template/preview/source evidence
rejects. An original instance appearance need not match its template, so
the native writer must independently resolve the exact UTP in the target
resource context and check its appearance. Source evidence is not a live
resource lookup. A saved Thing without model/row remains eligible as
blueprint intent; no model or appearance is inferred. The legacy model-only
Area.objects preview path remains, requiring a separately verified explicit
blueprint mapping before writeback. No invented default model or blueprint.
Streamed preview pins the exemplar's verified detail even if outside the
generation corridor. A world lattice with user spacing 0.625–20m and
deterministic route/coordinate hash produces nested density selections; solid
intent requires a compatible exemplar. For blueprint sources the solid flag
expresses eligibility for blocking intent, not measured collision; native
blueprint/model collision must be checked. This is editable placement intent, not
baked geometry or proof of an impassable walkmesh. Point clearance across neighboring areas and conservative outline bounds are
spacing heuristics, not model collision-volume certification. Cliff changes
under source point placements or outlines reject instead of moving them.
Actual pathfinding and collision require native verification.

Outputs: road-coverage and water retain existing raster schema. Each generated
river/area also emits exactly one binary `water-bed-coverage` raster with ID
`generated:water-bed:<routeId>`. The existing water surface raster retains ID
`generated:river:<routeId>` and native-local levels (physical Z minus the
area datum). Both rasters share the original elevation grid dimensions,
spacing and origin, route layerId and provenance
`{owner:'procedural-generation',revision:1,parentRouteId}`. Bed values are
1 for every accepted footprint sample (including dry or unchanged samples)
and null elsewhere, irrespective of layer weight. Their count equals the
route report's per-area `samples`; non-null surface values are a subset
of that mask. The bed mask is coverage, not a second water surface or a
height delta. The existing raster sample budget counts both grids. Native
writeback should use the authoritative mask rather than reconstructing
a variable-width corridor from wet samples. Cliff emits
cliff-coverage (null outside; layer weight within) plus changed native-local
elevation samples, provenance {owner:'procedural-generation',revision:1,
parentRouteId}. Forest appends features kind:'placeable', local Point geometry,
properties {model?,appearance?,blueprint?,fields?,x,y,z,bearing,scale,
baked:false,solid,placementIntent:true}, stable string feature IDs, and
provenance {owner,revision,parentRouteId,sectionId,modelSource}.
For explicit blueprint sources, modelSource additionally carries
collection ('thing' or 'original'), index, originalId or originalKey,
blueprint, blueprintSource ('saved-thing-blueprint' or 'original-template-resref'),
exact effective source fields, optional model/appearance, and for originals
the exact preview, originalFields and originalsSha256 when available.
The existing sourceSha256/convertedSha256 bindings remain. Generated
properties.blueprint is the exact source blueprint/resref; fields are
{Static:0,Useable:1}. Source fields are retained as evidence, not blindly
copied as new scripts, inventory or tags. For these native Things sources,
scale is 1. Missing model/appearance on a saved Thing must be resolved from
the explicit blueprint by the writer, never guessed. Native writeback must
allocate fresh numeric `nextThingId` IDs and append true
`Area.things` records with kind:'placeable', exact verified blueprint,
native-local pose and unique tags. Do not append to Area.objects with
baked:false (those do not survive native export). Preserve all originals,
things and objects; native writer must revalidate source custody and target
UTP/model/appearance/collision. This patch does not modify the separately
owned native writer. Affected
area reports include generatedPlacements. Generation from original remains
mandatory; preview reset discards generated output, history manages route
edits. No direct editing of generated preview points; edit route/model/density
then regenerate, or materialize through the separately owned writeback path.

Native tests: node --test tests/procedural-generation.test.js
tests/procedural-loader.test.js tests/procedural-route-sections.test.js
tests/regional-authoring-layers.test.js plus full integration suite and
Chrome. Verify boundary/reversal, source hash, preview reset and locked-route
controls. Native module writes are not part of this task.
