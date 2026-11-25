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
all contributors, including AI edits. Other mutation tools are disabled while
sharing; end the session to return to the full single-user editor. A path result
identifies its checked revision and becomes obsolete after another edit.

Guests receive a snapshot at join/reconnect and apply the host's patches. A missing
host/engine freezes edits visibly. Keep the host tab open: reloading it is not host
migration and does not preserve undo/pending work. Recover the last normal save or
explicit checkpoint before starting a new session. Normal saved maps survive an
engine restart; the live session itself is in memory.

The matching engine's docs/SHARED-CANVAS.md documents the protocol, input/resource
bounds, localhost/access boundary and official-SDK local MCP adapter. Speech,
procedural planning, permissions/region locks and tile-building group placement are
separate future work. No export or game deployment is part of shared design commands.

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
