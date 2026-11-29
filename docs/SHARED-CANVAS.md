# Shared canvas

Use the matching shared-canvas engine. Open a saved map, select **Shared canvas**,
enter a contributor name and choose **Host this map**. Keep that host tab open.
Other tabs/controllers use **Find sessions → Join**. No URL editing is required.

Each controller keeps its own Raise/Lower/Smooth, Place/Things selection, brush size
and strength. Changes and camera moves go to one arrival-order command queue. The
host's existing Area/brush implementation applies them and alone autosaves. Use
**Objects and shared actions** to search names/tags/stable identities, select/focus,
move by east/north metres, checkpoint and check paths. Unsupported original geometry
stays explicitly labelled and selectable. Focus changes the shared camera.

Each bounded terrain dab is one chronological global undo step. Undo/Redo affect
all contributors, including AI edits. Painting, water, placement/scatter, cave entrances, Dig, rooms, ramps/stairs,
descents and properties also use the shared command path. A path result
identifies its checked revision and becomes obsolete after another edit.

Guests receive a snapshot at join/reconnect and apply the host's patches. A missing
host/engine freezes edits visibly. Keep the host tab open: reloading it is not host
migration and does not preserve undo/pending work. Recover the last normal save or
explicit checkpoint before starting a new session. Normal saved maps survive an
engine restart; the live session itself is in memory.

The matching engine's docs/SHARED-CANVAS.md documents the protocol, input/resource
bounds, localhost/access boundary and official-SDK local MCP adapter. Speech,
procedural planning, permissions/region locks and tile-building group placement are
separate future work. Local file/export/package operations are supported; game-server deployment is separate.

## Session chat

A collapsible IRC-style chat panel sits at the bottom while sharing. Messages show
contributor names and timestamps. Enter sends; Shift+Enter inserts a line break.
Typing and draft undo do not operate the map. Failed sends retain the draft and
retry with the same operation ID. The relay attributes senders from their joined
identity, retains the last 100 messages (up to 1,000 characters each), and returns
them to authenticated contributors on join/reconnect. Session discovery does not
expose chat. Messages are plain text, not HTML.

Chat uses its own ordered IDs and never changes the map revision, map undo or
autosave. History is in memory for this session only and ends with the session or
engine restart. The MCP inspect_session result includes chat; send_chat_message
posts to the same conversation. Chat is coordination text, not an automatic edit
instruction or a voice service.

Chat reserves its own row, keeping the map centred above it. Drag the top edge
to resize, or use Up/Down, Home/End with the separator focused. Minimising returns
space to the map without changing the shared camera target. Height is local and
remembered. The chat footer shows the connected notification adapter's heartbeat,
queued/working state and delivery errors; stale adapters are shown as offline.

## Editing and files

Use the normal toolbar for all map editing tools. Water uses the existing flood
fill: click a hollow and drag upward to raise its water level; Shift-click drains
that body. All map edits, including properties, use chronological shared undo.
Object properties are edited on local drafts before submitting a command.

New/Open/Import/Export and Save As run through the host. Save As requires a new
name, copies retained import resources and opens the copy for everyone. A shared
map switch keeps the session chat. Commands sent against the prior map fail
rather than changing the new map. New maps and imports never overwrite a name.
Open offers deletion for other saved maps; the current shared map cannot be
deleted. Local export/package writes are separate from map undo. Scripts,
conversations and custom blueprints also have read/write AI interfaces; authoring
those separate files does not export or deploy the map.

In shared mode, use the object panel for numeric rotation and scale; Q/E turn a
selected placed object and Delete removes it through shared commands. The G/R/S
local transform handles stay inactive while sharing. Starting a host commits any
active local transform first; joining cancels a pending local transform before
accepting the authoritative snapshot.

## Filled spline shapes

Choose **Paint → Road / filled shape → New curve**, then **Filled freeform**,
**Filled rectangle**, or **Filled ellipse**. Freeform starts with corner nodes
(click three or more positions); rectangle and ellipse use two opposite corners.
Before the first bounding corner, set **Starting nodes** (default 4). Ellipses
accept 3–128, with an angular interval of 360° / count. Rectangles accept 4–128,
retain all four corners and allocate extra nodes along the longest remaining edge
intervals. The count and starting shape lock once a draft begins; Apply or
Cancel before changing them. Freeform uses manually clicked nodes instead.
Ellipses use tangent-matched cubic arcs, with radial error under 0.002 of the
larger radius (worst case three nodes). More nodes reduce this error. Inserting
a node subsequently subdivides the existing cubic without changing its geometry.
Choose a paint texture. The closed outline and selected texture preview are local
to your controller: the preview shades the real terrain, without changing its
height, palette, or paint. An unavailable texture image uses a muted coverage
tint. Original-ground inspection takes precedence. Buildings remain visible above
the ground and do not carve holes in the painted footprint.

Drag a node, handle, or boundary segment; use **Corner** or **Smooth** to change
the node's handles. Choose **Add node** (or Insert), hover over the orange insertion point and
click the boundary to subdivide at that position, including the closing edge.
Escape or the same button cancels insertion without discarding the draft.
Double-clicking a boundary also inserts a node. Use **Remove node** to remove
the selected node. Toggle
**Move whole shape** and drag an outline or node to translate the draft. Select
**Apply** to publish one undoable operation. **Cancel**, **Close**, or Escape
discard an unapplied draft. After Apply the shape stays selected. Reopen saved
shapes through Select mode or the curve list. **Delete** removes the selected
record and restores the ground it still owns; **Repaint** explicitly reclaims
manual clips in its footprint. Ordinary reshape/move/texture edits preserve
manual clips in the retained footprint. Later authored curves cover earlier
ones, and deleting an overlapping curve reveals the surviving layer or clean
underlay. All controllers share chronological Undo/Redo.

Shapes need 3–128 nodes (roads retain their existing 2–48 range). A closed
outline must be simple and inside the map: crossing, overlapping, degenerate
edges and holes are not supported. Curves flatten to at most 4,096 segments at
a target chord tolerance of 0.625/64 metres. The fill includes boundary samples
on the 0.625-metre ground lattice; rendering blends neighbouring samples.
The shape's footprint is limited by the map grid, not the road's 100,000-sample
limit. A 32 × 32 tile map can therefore use all 263,169 samples in one shape.
The relay caps command inputs at 256 KiB and acknowledgements at 8 MiB.
A 128-node shape sends only coordinates and texture/identity, not samples.
The host measures the UTF-8 snapshot plus patch and result before publishing
a fill-related edit; an oversized result is rolled back without consuming an
undo step. Material-only patches omit unchanged heights to reduce size.
Exceptionally fragmented underlays or very large map metadata can still hit
the wire limit; simplify fragmentation or map metadata before retrying.
Saved records carry the existing curve identity/version and runs, plus
`fill: true`; old open-road records are unchanged. Native export/editor
round-trip uses the existing paint-curve JSON preservation path.
