# Persistent building/door groups

Select the building first (rotation pivot), then add its doors and return waypoints using Select > Box/Circle/Lasso. Enter a name and Create from selection. Existing group members select their whole group, including members not currently rendered. Select a saved group by name; enter metre offsets and a rotation in degrees (positive turns east toward north), then Apply transform. Ungroup removes only the membership metadata. For groups with missing members, select the group and explicitly ungroup or restore the missing member; transforms fail rather than substitute a nearby object.

Each area holds optional `groups: [{id, name, members: [stableIdentity,...]}]`. The first identity is the rotation pivot. The objects/original overrides remain the authoritative poses, never a second set of transforms. Old maps omit groups. Group edits are ordinary shared commands and one global undo step. Names are labels, not identities; membership is exclusive and explicit. Native FXPG_SOURCE_ID values and original keys are retained unchanged. Neither source-ID similarity, a tag suffix, the order of an exterior-links manifest, nor physical proximity proves a building/door attachment.

Shared API:
* `{type:"group",action:"create",id,name,members:[{identity,expected:{x,y,z?,bearing?}}]}`
* `{type:"group",action:"rename",id,name,expectedMembers:[identity,...]}` or action "ungroup"
* `{type:"group-transform",id,members:[{identity,expected:{x,y,z?,bearing?}}],dx,dy,angle}` — angle radians, pivot first member, then translate.

Use inspected poses, including every finite Z and bearing, in saved member order. The host checks all before taking the undo snapshot. The MCP tools are manage_group, transform_group, and inspect_session (map.groups). Single-object semantic transforms of members are rejected; the shared canvas drag and coordinate controls send whole-group translation. Direct legacy transforms are redirected to Select. Height adjustment follows the existing terrain-aware move rules, not a new rigid vertical placement system. Grouped outline XY points rotate with the same pivot.

The saved project, project copy, shared snapshots and last editor export header retain explicit membership. In File > Import, choose a Landscaper editor export and a fresh map name to import that exported revision (not later working-copy changes); the shared command is file/import with editorExport set to the source map name. It copies the original resource context and retains IDs, editable roads and editor thing records. A raw native MOD/ARE/GIT import is not the inverse of the editor export: baked geometry can no longer be mapped back to individual editor object IDs. Do not infer those identities; retain the editor project/export context. No native game objects are annotated or modified just to store editor group IDs. No existing Hrafnvik group is auto-created.

Verification: run the existing web test runner with tests/persistent-groups.test.js, tests/group-move.test.js, tests/select-objects.test.js, tests/canvas-document.test.js, tests/export.test.js and the full suite. Run Rust serve::canvas tests, cargo fmt/check, MCP smoke checks and browser acceptance with a disposable map. Verify export/reopen and project copy, native destinations/links and the placement on terrain. Never replace the live Hrafnvik project or deploy from the filtered GitHub branch.

## Explicit removal

Select's Delete shortcut and object context menu submit a removal command through the host in shared mode, or the same
document command locally. A shape selection includes the saved groups selected by that shape; right-clicking an unselected
object targets that object alone. A marker takes precedence over tile scenery beneath it, as in the original marker menu.
The command checks the identities and captured poses before taking one Undo step.
An explicit removal drops only the removed identities from saved groups. Groups with fewer than two remaining members
are dissolved. No other object or link is removed. Undo restores the objects, original visibility and group records.
Restoring an original by itself does not recreate former group membership. Unexpected missing members still remain
explicit until repaired or ungrouped.
