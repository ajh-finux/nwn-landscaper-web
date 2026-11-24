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
