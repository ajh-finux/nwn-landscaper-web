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
