# Whole-layer interchange v1

Open Layers, choose a layer gear and **Export layer**. **Import layer** chooses a
local `.finux-layer.json` file. The preview lists source and destination frames,
settings, spline/image counts and ID conflicts. OK applies a fresh copy;
Cancel changes nothing. The copy keeps its original integer order value
(ties use existing stable ID ordering), settings including lock/visibility,
unknown compatible metadata, and known internal references. It does not
select the layer or overwrite any existing layer or source content.

Supported: single-area vector authoring curves (road, stream, lake, coastline,
terrain designs), regional routes, and PNG/JPEG/WebP reference images on
supported layers. Generated native paint/height/water ownership is excluded:
the copied area curves are editable design intent. Generation is a separate
normal explicit Apply/preview with the existing crossing/terrain preflight.
Regional copied routes retain their enabled/authoringOnly settings; importing
does not run a generation kernel. Original source regional layers require a
complete non-streamed region and no independent local features or rasters.
Lifted source curves represented by a route retain their source provenance.
Unloaded original layers, non-route source memberships, base/raster/objects,
seasonal layers, baked curves and other content classes reject with instructions
to use the map/region export instead. Area/region conversion, same-source
replace/merge, arbitrary coordinate transforms, and unsupported future
cross-layer/group schemas are deferred. No partial exports of unsupported
contents. Empty supported authored layers are valid empty layers.

## Bundle format

Uncompressed JSON is deliberately used instead of ZIP: no archive expansion,
entry paths, URL fetches on import, additional dependencies or separate asset
staging. Maximum encoded bundle and operation 2 MiB; each image at most
1 MiB compressed and 4M decoded pixels, at most 32 images and 128 records.
Existing native 8 MiB save/shared acknowledgement limits still apply. Shared
commands have a 224 KiB preflight limit (relay FIELDS limit 256 KiB);
larger layers require local import. Use a secure browser context (localhost or
HTTPS) for Web Crypto SHA-256 and image decoding. Unsupported/larger images
reject; resize them before exporting. No source URLs or paths are resolved
from imported files. Export reads only the currently acknowledged image
records through existing scoped local/shared or regional same-origin reads.

Example (no images in this small layer):

```json
{
  "format": "finux-layer",
  "version": 1,
  "source": {
    "kind": "area",
    "axes": "southwest-metres",
    "name": "source",
    "created": null,
    "width": 30,
    "height": 30
  },
  "layer": {
    "id": "survey",
    "name": "Survey",
    "kind": "vector",
    "order": 4,
    "visible": true,
    "locked": false,
    "opacity": 1,
    "enabled": true,
    "properties": {}
  },
  "records": [],
  "assignments": [],
  "images": [],
  "sourceAssignments": []
}
```

Nonempty records are complete native authoring curve or regional route JSON,
with generated ownership removed. Original layer/record/image provenance
and licensing fields survive. Known layerId/curveId/routeId/imageId,
parentRouteId/authoringCurveId and plural ID arrays are remapped; provenance
and unknown opaque metadata (e.g. future sections/groups) are retained, not
interpreted. Ambiguous identities across exported record classes reject.
Regional source contains region ID, exact source SHA-256 map, area IDs,
availability, dimensions and placements; import requires equality. Single
areas retain saved created identity (legacy null), name, dimensions and
southwest-metre axes; copying to another equally sized area is explicit in
preview. The main editor has no original source content SHA-256 field.

Each image record contains an additive `asset` object:
`{format:"finux-image-v1",mime:"image/png",sha256:"<64 hex digits>",chunks:[...]}`.
The chunks concatenate to canonical base64, in 32768-character chunks except
the last. Import/export validate encoding, headers, bounded dimensions and
SHA-256 and decode before presenting/creating the bundle. The synchronous
semantic command checks encoding and dimensions; SHA-256/decoding checks are
performed by the file interchange path. Imported assets are embedded in
existing authoringLayers records, not external URLs or uploads. Native
metadata validators preserve unknown bounded fields, including these
chunks. The destination gets fresh image IDs and a fresh scoped source
identity; the original source record is kept as provenance. Main and regional
image renderers decode embedded bytes instead of issuing a network request.
Bytes are immutable; transform or remove using existing image operations.
The asset is saved, shared through normal acknowledged metadata patches,
and removed/restored with undo/redo. No orphan uploaded files on cancel.

## Atomicity and integration

The typed `importLayerCopy` operation contains destination frame, expected
layer order, expected entity IDs/versions, fresh definition, records,
memberships and embedded images. Main editor preflights the same
`prepareLayerEdit` used by CanvasDocument and commits in its normal
history/patch boundary. The regional adapter validates the same layer
operation and full candidate route list, then commits through RouteHistory
once. No existing layer locks/geometry/terrain are altered. Import detects
changed map/session/history during file read and before Apply. Preview and
export do not mutate the model. Use existing read-only and shared permissions.

Run from the web component:
`node --test tests/layer-interchange.test.js tests/authoring-layers.test.js tests/main-authoring-layers.test.js tests/regional-authoring-layers.test.js`.
Coordinator should additionally run Biome and actual Chrome: export a vector
layer, cancel and apply import, verify single Undo/Redo, copy a small PNG
reference layer and reopen/save and shared guest view, test imported route
geometry in composite view, and reject unsupported/stale/oversized inputs.
No runtime or engine changes are part of this feature.
