# Outdoor legacy tile inspection and purge

Use **Show > Original ground only** to inspect the original imported ground image. It overrides ordinary Imported base image visibility without changing that setting; Legacy tile details remains independent. Untick to return to the painted view. No map or camera edits are made.

Use **Show > Inspect and purge legacy tiles** to select ground reset, scenery removal, or both. Choose a grass catalogue texture, run Dry-run preview, review counts and exact object identities, then Apply. The same authoritative CanvasDocument command serves both local editor and shared canvas. One successful purge adds one Undo/Redo step; the existing host saves and broadcasts the standard patch. Current paint and curve-owned visible samples remain intact, including secondary imported images. Matching saved curve underlays are rebased to grass so road movement/deletion cannot restore the old ground. Counts of curve underlays are per-curve entries (crossing curves can count the same sample twice). Original source resources remain available for Undo and inspection.

Scenery identification requires the area's retained import context, matching surface dimensions, its original row-major tile/cluster instance IDs and exact model references, and an unambiguous stable ID counter. New imports retain an explicit ordered mesh inventory; historical imports reconstruct the sequence from existing mesh keys. Native placeables, copied models with other IDs, grouped objects, and records with explicit or uncertain provenance are excluded. Historical files cannot prove provenance if old tooling reused instance IDs or altered an inventory; review the dry-run identities before Apply. Missing or inconsistent context produces exclusions rather than broad deletion. Manually painting the identical primary material index is indistinguishable from untouched original ground in the old grid. Interior and underground areas are refused. Heights, water, doors, transitions, things, groups and unrelated placeables are not reset.

## Deterministic local CLI

The shared authoritative host must already be connected (the existing relay does not execute editor mathematics itself). No browser interaction or AI is needed to issue the commands. Use the same private JSON context with session and token as submit-road-conversion.py. Never put credentials on the command line or commit the context. From nwn-landscaper-web:

```sh
python3 scripts/legacy-purge.py --context /private/canvas.json --ground --scenery --grass grassMedium --plan /private/purge-plan.json
python3 scripts/legacy-purge.py --context /private/canvas.json --apply /private/purge-plan.json
```

Without --apply only preview is requested. Omit either scope to operate independently. The plan binds session hash, area, snapshot hash, revision, options and host preview token. Retrying the same saved plan in the same contributor/session returns its original operation receipt without editing twice. After an explicitly rejected operation, create a fresh plan (new filename and --attempt 1, then increment if needed). Never treat a timed-out request as a rejection; retry its saved plan to recover the receipt. The dry run also checks the existing relay's 8 MiB acknowledgement limit for Apply and immediate Undo/Redo; exceptionally large maps are blocked without mutation instead of risking a partial shared acknowledgement. The host refuses stale snapshots/revisions, read-only or disconnected state, pending editor previews, invalid textures and malformed commands. Credentials are not printed. This command does not deploy an area or delete import resources.

## Native verification

Run `node --test tests/view.test.js tests/legacy-purge.test.js tests/canvas-document.test.js tests/paint-curve.test.js` with the project's Node version, `python3 tests/legacy-purge.test.py`, and the engine's focused import and canvas tests. Verify on an isolated outdoor imported map with actual source resources, host and guest, a clipped/crossing saved road, both individual scopes, undo/redo, reopen, an interior rejection and CLI retry. The retained import inventory lookup requires the updated engine; the relay protocol is unchanged. No live map was edited in source development.
