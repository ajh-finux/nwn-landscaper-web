<!-- SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors -->
<!-- SPDX-License-Identifier: MIT -->

# Composite procedural viewer and regional spline editing

## Open a region and navigate

Open `procedural-viewer.html` through the existing web server. **Open JSON**
still accepts a standalone version-1 document or a full composed region.
Composite region is the default for regional documents; the Area selector
retains the native-local viewer.

For a streaming package (see [package format](../procedural/PACKAGE.md)),
serve its overview.json and details directory together on the viewer's
origin. Enter the overview URL (absolute same-origin or relative to the
viewer page) in **Package URL** and choose **Open package**. Use HTTPS or
localhost so the browser can verify SHA-256. A locally uploaded overview
can be viewed and its routes edited/exported, but cannot resolve relative
detail URLs. Reopen it by URL to enable detail loading and terrain preview.

**Fit loaded / area** frames converted terrain; **Fit region** includes all
indexed footprints, including unconverted cells. Grey dashed rectangles
indicate unconverted placeholders, not invented terrain. Opening a package
initially fits the region without fetching detail chunks. **Focus** frames
the chosen area and requests its detail if available. Selecting a native-local
area also requests its detail. Zooming in or finishing a pan can request up to
two visible loaded areas near the view centre once their shorter footprint
dimension is at least 360 screen pixels. Use **Load / retry detail** for the
chosen focus or native-local area if a request fails. Fit actions do not
request all terrain.

## Overview versus original detail

The overview carries complete regional route records, index, placement,
converted-source hashes and coarse terrain (at most 65 samples per side for
this viewer). Terrain and water previews are approximate decimations; many
source features and other data are detail-only. The viewer replaces the
coarse area with its verified original detail as available. Full regional
routes remain independent of terrain LOD and cache eviction. Camera and
route authoring state are not reset by composite detail replacement.

The version-1 streaming manifest binds each loaded area to a safe relative
`details/<safeid>.json` path, exact byte count and SHA-256, plus the original
converted-source hash. Detail SHA-256 and converted-source SHA-256 are
different identities. The loader rejects cross-origin URLs, redirects,
unsafe detail paths, incorrect bytes/hashes, incompatible area identity,
frame or layers, and contradictory retained source evidence. Where
decimation metadata is supplied, original-grid dimensions, spacing and
retained samples are checked. Unconverted placeholders have no detail.

Requests are deduplicated and stale navigation requests are cancelled;
late results cannot populate the cache after cancellation. The detail status
reports loaded, pending and failed requests. Up to four unpinned original
full-area records are held in a least-recently-used cache, with up to four
pending fetches. Preview generation temporarily pins its required original
detail records separately; eviction falls back to the overview. Derived
preview areas are separate from the original detail cache.

The canvas uses one east/north metre transform; cached per-area raster
images are clipped to declared footprints and culled outside the viewport.
Layers remain display-only controls. Elevation colour is shared across
assigned physical elevations (native height plus recorded datum); the
package's original physical range is used for non-preview composite display
when supplied. Unassigned heights have no physical heatmap. The original
frame is provisional. The compact regional warning banner prioritizes
reference/recovery caveats and counts converter and datum warnings. It
lists at most the three largest seam differences above 0.01 m, counts
remaining mismatches, matches at or below 0.01 m, and incomparable seams.
All original conversion warnings, datum diagnostics and seam measurements
remain available under Area source and warnings, including exact and
sub-centimetre matches. No seam smoothing takes place during viewing or
editing.

## Edit regional routes

Select a road or river by clicking its line or using the Route selector.
The line has a 14-screen-pixel hit target independent of zoom. Selected
anchors and control handles also retain a constant screen size; overlapping
controls are resolved by nearest screen-space centre, with anchors preferred
on exact ties. Drag anchors or handles across area boundaries. Focus a
control and use arrow keys to nudge by one metre. Escape, pointer cancellation
or loss of capture discards an in-progress drag, not prior edits. Undo and
Redo store changed route records.

Choose **Add road spline** or **Add river spline**, click world-space anchor
positions and choose **Finish route**. New routes use cubic Bézier geometry
with centripetal Catmull-Rom automatic handles unless explicit handle offsets
are set. White circles are anchors; gold circles are incoming or outgoing
control handles. Moving an anchor preserves its existing relative explicit
handle offsets and physical Z. Moving a handle sets its explicit offset.
Width and river depth are in metres. Initial defaults are road width 4 m,
river width 6 m and depth 1 m. New routes use the matching unlocked overlay
if available, otherwise the first unlocked overlay.

Legacy LineString-only routes remain exact straight-segment polylines on
load. Select **Convert to spline** to deliberately change a legacy route
to cubic authoring. This can smooth its shape. A retained open paintCurve
record can supply its original anchors and offsets only when the converted
source binding and authoritative placement are available, its control hull
was not clipped, and its legacy converter samples match the existing
geometry. Otherwise conversion uses the current line's vertices as anchors
and retains old curve metadata only as provenance. No road centreline is
inferred from painted raster evidence; historical course records are not
asserted to be present-day production roads.

The canonical route property is `properties.spline` with
`type: "cubic-bezier"` and ordered world-metre anchors. Each anchor carries
`x`, `y`, optional physical `z`, and optional `incoming`/`outgoing`
relative XY offsets. The SVG draws the cubic segments directly; regeneration
uses deterministic samples of those same segments. Route identity, width
and provenance remain independent of the sampled LineString.

### Reference routes and preview inclusion

Disabled routes (for example recovered reference courses) remain visible
as dashed lines, selectable and editable with the same hit targets. The
**Use in preview** checkbox changes the selected route's enabled flag
through normal Undo/Redo history. Disabled routes never participate in
generation. Explicitly review the route, width and provenance before
enabling a historical reference. Layer visibility still controls whether a
route is drawn; a dashed route is not the same as an unconverted area.

Original local lines linked by parentRouteId are suppressed in composite
display to avoid duplicate authoritative route geometry; local inspection
remains available in single-area mode.

### Join, split and property sections

A selected route can be moved as one object by dragging its line away from
the anchor/handle hit targets. Its anchors, relative handles and section
stations translate together. Drag individual anchors or handles to reshape
the continuous route. This is one route record, not a second group or delta
store; all changes use the same RouteHistory Undo/Redo and source-bound
edits export/import.

**Join routes** selects a second route, one of the four endpoint orientations
(selected start/end to other start/end), and an explicit gap policy. Same-kind
routes must also share the same unlocked authoring layer and preview-enabled
state. Exact touching endpoints join without moving either route: their
shared endpoint is represented by one anchor whose incoming handle comes
from the first route and outgoing handle from the second. Opposite endpoint
orientations reverse anchor order and swap incoming/outgoing handles;
left/right directional properties are reversed too. A differing section
profile creates a property boundary at the join; equal adjacent profiles
coalesce. Original route IDs, provenance and original properties remain in
`properties.topology.sources` and section source records.

A nonzero endpoint gap is never joined implicitly. The live join preview shows
the selected endpoints and gap. **Add straight connector** inserts a linear
cubic segment while retaining both source endpoints and their existing
adjacent curves. **Snap other endpoint** explicitly relocates the second
route's chosen endpoint to the selected route's endpoint. Routes with
incompatible physical-Z availability, kind, layer, lock or preview-enabled
state are refused; align them explicitly first.

**Split** is the true route separation operation. It can split at a selected
interior anchor or at a chosen point on the curve. A point split uses
de Casteljau subdivision of the cubic segment, so both resulting curves
reproduce the original shape. The split station ID is shared by the two
new route endpoints; each route receives the correctly clipped section
ranges and retained source provenance. The original route ID stays with the
first half and the second half receives a new stable route ID/layer assignment.
The operation is one atomic history action.

**Property break** does not split the route. It inserts a station on the
curve (or uses a selected existing interior anchor) and divides the current
section into two independently configurable sections. The gold break marker
is attached to that stable anchor ID, not a world coordinate or array offset,
so it follows anchor edits and whole-route translation. Select a section in
the Route inspector to edit its width, river depth and available design
properties (falloff, height, density, side and blocking). Section records
store `id`, `startAnchorId`, `endAnchorId`, effective `properties` and
source records. The sections cover the entire route contiguously; regional
area boundaries do not create property breaks.

The persistent schema is `route.properties.sections` plus stable IDs on
`route.properties.spline.anchors`. Joined source history is retained under
`route.properties.topology.sources`. Existing routes without this schema
remain byte/geometry unchanged until an explicit topology or section
operation canonicalizes them. Legacy LineStrings are converted to straight
cubic segments with linear handles for that operation; they are not silently
smoothed. Export/import JSON preserves anchor IDs, handles, section ranges,
properties, topology provenance and route enable state. Undo/Redo treats
each Join, Split, Property break, section edit and whole-route move as one
atomic route-history change.

Terrain preview deliberately does not flatten section profiles. The current
terrain kernel supports route-wide uniform width, river depth and road crown,
but not differing per-section widths/depths/crowns or section-specific
falloff, height, density, side or blocking. The streaming scope check refuses
an unsupported selected profile before requesting full-detail chunks; the
generator repeats the guard before generating terrain. The route and its
sections remain editable/exportable. A regional section-aware road/river
kernel, blending between profiles and a regional hydrology solver are
deferred; no native deployment adapter is implied.

Topology operations are bounded to 256 anchors and 256 sections per route.
Joined source history is limited to 128 source routes; each section retains
at most 64 source records. Map-point station selection samples each cubic
segment at 128 bounded intervals and requires a click within 18 screen pixels.
Over-limit, stale, locked, incompatible or unsupported operations fail without
mutating the authoring snapshot.

### Join, split and property sections

A selected route can be moved as one object by dragging its line away from
the anchor/handle hit targets. Its anchors, relative handles and section
stations translate together. Drag individual anchors or handles to reshape
the continuous route. This is one route record, not a second group or delta
store; all changes use the same RouteHistory Undo/Redo and source-bound
edits export/import.

**Join routes** selects a second route, one of the four endpoint orientations
(selected start/end to other start/end), and an explicit gap policy. Same-kind
routes must also share the same unlocked authoring layer and preview-enabled
state. Exact touching endpoints join without moving either route: their
shared endpoint is represented by one anchor whose incoming handle comes
from the first route and outgoing handle from the second. Opposite endpoint
orientations reverse anchor order and swap incoming/outgoing handles;
left/right directional properties are reversed too. A differing section
profile creates a property boundary at the join; equal adjacent profiles
coalesce. Original route IDs, provenance and original properties remain in
`properties.topology.sources` and section source records.

A nonzero endpoint gap is never joined implicitly. The live join preview shows
the selected endpoints and gap. **Add straight connector** inserts a linear
cubic segment while retaining both source endpoints and their existing
adjacent curves. **Snap other endpoint** explicitly relocates the second
route's chosen endpoint to the selected route's endpoint. Routes with
incompatible physical-Z availability, kind, layer, lock or preview-enabled
state are refused; align them explicitly first.

**Split** is the true route separation operation. It can split at a selected
interior anchor or at a chosen point on the curve. A point split uses
de Casteljau subdivision of the cubic segment, so both resulting curves
reproduce the original shape. The split station ID is shared by the two
new route endpoints; each route receives the correctly clipped section
ranges and retained source provenance. The original route ID stays with the
first half and the second half receives a new stable route ID/layer assignment.
The operation is one atomic history action.

**Property break** does not split the route. It inserts a station on the
curve (or uses a selected existing interior anchor) and divides the current
section into two independently configurable sections. The gold break marker
is attached to that stable anchor ID, not a world coordinate or array offset,
so it follows anchor edits and whole-route translation. Select a section in
the Route inspector to edit its width, river depth and available design
properties (falloff, height, density, side and blocking). Section records
store `id`, `startAnchorId`, `endAnchorId`, effective `properties` and
source records. The sections cover the entire route contiguously; regional
area boundaries do not create property breaks.

The persistent schema is `route.properties.sections` plus stable IDs on
`route.properties.spline.anchors`. Joined source history is retained under
`route.properties.topology.sources`. Existing routes without this schema
remain byte/geometry unchanged until an explicit topology or section
operation canonicalizes them. Legacy LineStrings are converted to straight
cubic segments with linear handles for that operation; they are not silently
smoothed. Export/import JSON preserves anchor IDs, handles, section ranges,
properties, topology provenance and route enable state. Undo/Redo treats
each Join, Split, Property break, section edit and whole-route move as one
atomic route-history change.

Terrain preview deliberately does not flatten section profiles. The current
terrain kernel supports route-wide uniform width, river depth and road crown,
but not differing per-section widths/depths/crowns or section-specific
falloff, height, density, side or blocking. The streaming scope check refuses
an unsupported selected profile before requesting full-detail chunks; the
generator repeats the guard before generating terrain. The route and its
sections remain editable/exportable. A regional section-aware road/river
kernel, blending between profiles and a regional hydrology solver are
deferred; no native deployment adapter is implied.

Topology operations are bounded to 256 anchors and 256 sections per route.
Joined source history is limited to 128 source routes; each section retains
at most 64 source records. Map-point station selection samples each cubic
segment at 128 bounded intervals and requires a click within 18 screen pixels.
Over-limit, stale, locked, incompatible or unsupported operations fail without
mutating the authoring snapshot.

## Save and restore authoring edits

**Export edits JSON** downloads a separate `finux-region-edits` v1
document containing regionId, the complete authoritative region.sourceHashes
and full authoring route records, including editable anchors, relative
handles, physical Z, enabled flags and provenance. The sampled LineString
is not a substitute for the canonical spline. The source document and area
grids are unchanged. Download requested is not confirmation of filesystem
persistence; no native export is implied.

To resume after reload, first open the same original region or package.
Choose **Import edits JSON** and select the exported file (or use Open JSON
for a matching edits document). The file must be nonempty and at most
64 MiB. Its region identity, version, source hashes and route records are
validated before replacement. Confirm discarding unsaved edits or an active
draft if prompted. Invalid files and declined imports leave current
authoring state and history intact. Successful import replaces the authoring
routes, establishes a clean baseline and clears prior Undo/Redo and terrain
preview. Source terrain remains untouched.

## Regenerate original terrain locally

For a streaming package, select an enabled road or river and choose
**Preview regeneration**. The selected route must also belong to a visible,
nonzero-weight source layer. Display-only layer adjustments do not alter
the source generation policy.

The viewer computes the route corridor using the same bounded spline
samples used by generation, intersects it with the indexed area footprints,
and requests only the required original full-resolution details. Scope
selection uses conservative padded segment bounds, so a nearby boundary
cell may also be required. The original converted hashes and recorded
physical datums are retained in the bounded generation subset.
The generator explicitly rejects overview grids; coarse terrain is never
treated as full-resolution input.

Preview generation refuses missing/unconverted corridor terrain, unassigned
or contradictory required physical datums, a centreline leaving indexed
terrain, or a selected route whose source-bound provenance lies outside the
subset. It also refuses overlaps with other active route corridors when
the selected route cannot be isolated safely. Disjoint routes in the same
area are allowed. Existing road/river crossing and original water/chasm
refusals remain; bridge or combined overlapping-route generation requires
a separate policy/adapter. Disabled reference courses do not obstruct
generation.

The viewer imports `../procedural/generate.js` and generates an independent
preview using immutable original terrain. Only affected output areas are
merged into the displayed region; the original overview, detail cache,
authoring records and complete export hashes stay separate. Reset preview
restores original terrain and cancels a pending preview job. Editing a route
or selecting a single native-local area also discards preview terrain.
A later selected-route preview replaces, rather than accumulates with,
the preceding preview. No engine write request is sent.

Full composed (non-streaming) inputs retain the previous whole-document
preview behavior, including assigned-datum validation. An unavailable
generator or unsafe operation fails visibly instead of fabricating output.

### Current limits

- 64 MiB maximum per uploaded JSON, overview response or detail response.
- Four unpinned original detail records in the LRU cache; at most four
  pending detail fetches.
- Streaming generation: at most 16 pinned corridor areas and 128 MiB
  declared original detail bytes, with the existing 4,000,000 base and
  generated-raster sample limits and generator work guards.
- Cubic authoring: 2–256 anchors, at most 16,384 sampled points, bounded
  subdivision depth 24; chord length at most 4 m and lateral tolerance
  at most 0.025 m (or width/20 if smaller). Oversized or degenerate
  operations refuse rather than silently simplify.
- Regional corridor comparisons have bounded route, vertex and work
  limits. Unconverted areas remain placeholders; no automatic conversion,
  painted-road reconstruction, native export or deployment is implied.

## Verification

From the web component root with Node 24:

```sh
node --test tests/procedural-*.test.js
```

The focused viewer, spline and loader tests exercise editable route
roundtrip, physical-Z and handle preservation, nearest-control selection,
preview opt-in, source checks, 169-cell overview loading, stale cancellation,
hash failure/retry, cache eviction and selected-route generation.

On worker2, check both the original three-area composition and the
incremental streaming package against their manifest placements and
physical seam diagnostics. At Fit region, select a dashed reference route,
drag the intended overlapping control, cancel a drag with Escape, undo/redo
and enable the route deliberately. Confirm no initial detail requests, then
focus an area and verify its original chunk is fetched and accepted.
Export, reload the matching source, import the edits and check anchors,
handles, enabled flag and full source hashes. Preview an isolated local
route and inspect only its affected terrain, refusal paths and Reset preview.
Native browser acceptance is separate from automated source tests.
No production deployment, native map writes or game acceptance is in scope.
