# Regional layer authoring prototype

Open the existing `procedural-viewer.html` with an original procedural region
document or a same-origin streamed package. All editing is in the composite
region's world-metre coordinate system. Original terrain, source features,
native-local grids, source hashes, datums and overview/detail cache remain the
base, not an editable copy of the original module. No native export or deployment.

## Layers and history

- The shared Layers panel edits the canonical `authoringLayers` v1 state.
  Roads and Streams are separate default layers. Choose a vector/design layer
  before drawing. Switching the road/stream mode selects its standard layer
  when the current selection is a default or unavailable drawing layer; an
  explicit custom layer choice is retained. The active layer is local UI state
  and is not saved.
- Add/name/reorder/show/hide/lock layers using the common panel. Enabled controls
  eligibility for preview; visibility and opacity affect display only. The
  active layer influence control preserves seasonal layer weights and changes
  preview influence explicitly. Feature groups, route order and image stack
  use the canonical layer order; raster terrain remains beneath reference
  images and editable linework. The selected route is drawn on top for editing.
- Use **Move to layer** to reassign a route without changing geometry, identity,
  provenance or physical Z. The canonical assignment and compatibility
  `route.layerId` change atomically, with exact Undo/Redo. Locked layers reject
  geometry, handle, width, profile, conversion and membership edits through
  RouteHistory, including programmatic calls. Unlock explicitly before editing.
  No layer removal silently deletes content. For lazy detail safety, any layer
  present in the original document is retained even when its loaded overview
  appears empty; newly created empty layers may be removed.
- Edit history uses immutable-by-convention snapshots of the route array and
  canonical layer state; source maps and grids are never stored in history.
  Undo/Redo controls are in the composite route editor. Export edits JSON
  includes canonical metadata and global routes with original region ID and
  exact source hashes. Import is an explicit validated authoring-document
  replacement (and clears history), not a lock-bypass editing command. Missing
  legacy metadata is initialized without reinterpreting original routes;
  existing source assignments are preserved and cannot be discarded by import.
  Import/export files remain bounded by the existing 64 MiB input limit.

## Generic design splines

Use the mode selector to draw a road, stream, forest edge, cliff boundary or
custom cubic spline. They share the existing `region.routes` identity,
geometry, world-space anchors, relative handles and nearest screen-pixel
control routing. Streams use the historical `river` kind on disk. Existing
legacy line strings stay exact until explicit spline conversion. Width,
falloff, height, side (left/right/both), density and blocking are optional
profile metadata; depth remains the existing stream parameter. Forest edges,
cliffs, custom lines and source routes marked authoringOnly have distinct
design linework, never a terrain or collision adapter. Dash indicates excluded
preview eligibility, not a terrain change.

Supported road/stream regeneration is still a bounded preview of original
full-resolution terrain. The generator filters unsupported kinds before the
road/river kernels and reports them as unsupported. In canonical documents,
only route enabled, layer enabled and explicit layer weight affect eligibility;
hide/opacity do not. Legacy direct generator callers with no canonical
metadata retain the prior v1 visibility behavior. The standalone viewer always
exports canonical metadata. The pinned loader uses visible as its legacy
eligibility switch, so the viewer supplies a transient enabled projection to
its scope calculation, excluding design-only routes before corridor checks;
the stored display projection remains unchanged. The selected corridor gets
only its relevant source hashes, routes, scoped assignments and images. No
loader source changes or cache policy changes are needed.

## Reference images

Create a reference layer (or select an existing one), then link a saved
underlay using the exact engine saved area name and optional image ID. The
scope is either an explicit indexed area or region world metres. X/Y denote
the image centre; width/height are metres and rotation is anticlockwise
radians. An area-scoped image's transform stays local; the regional renderer
adds only the manifest placement, never resref digit inference. Select an
image to edit numeric transform fields or remove its record; use layer opacity,
show and lock controls. Multiple records are independent. Removing a record
does not delete an engine asset. Images are drawn above terrain/water, below
feature/route linework. Numeric transform controls are the prototype; no
direct image drag or local binary upload is supplied.

The asset URL is only same-origin `/api/underlay?name=...` with optional
`layer=...`, same-origin credentials and X-Landscaper header. No external
URLs, redirects or inferred asset locations. A package opened by same-origin
URL uses that origin; for local JSON, asset base is unresolved until the user
explicitly opts into the site's staging engine. Standalone static serving
without an engine cannot fetch underlays; a visible error leaves the records
intact. The cache admits up to eight visible unique assets and 128 visible
records, at most 16 MiB encoded per asset and 4M decoded pixels per image;
dimension headers are checked before decode. Eviction aborts pending work and
closes bitmaps. Retry or zoom/hide to reduce visible assets. The prototype
does not embed image bytes in edits JSON or upload to the engine; actual
multiple-image serving depends on the engine worker's compatible endpoint.

## Integration and verification

Integrate the shared model, panel and CSS from Role A before running the
regional viewer; integrate the engine's scoped image support for live image
checks. Import file diffs against the private source pin, not filtered branch
ancestry. Run the native procedural tests including
`tests/regional-authoring-layers.test.js` and real worker-2 browser checks:
open the 39-area package, choose distinct layers, create and reassign generic
splines, lock and attempt pointer/keyboard/operation edits, test Escape and
Undo/Redo, toggle visibility while checking preview generation, export/reload
and import, select a road spanning two detail areas, confirm unchanged source
hashes/terrain, and test missing/real underlay assets with zoom and detail
loading. No live data or deployment is implied.
