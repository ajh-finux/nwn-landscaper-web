# Native imported-area roundtrip (offline)

This bridge stages original native import files, reconstructs their exact
converted documents, normalizes the working areas to canonical inline-grid
editor saves, regenerates the regional edit, and calls the existing guarded
writeback adapter. The optional native phase uses the ordinary native exporter,
including its tile fingerprint, mesh, walkmesh, HAK, ARE/GIT and module logic.
It does not implement an alternative baker or edit a running module.

## Capture contract

Use an owner-controlled, frozen, separate directory. Capture the importer
descriptor and binary siblings from the same revision as its entire import
directory. Obtain the exact original-object response from that same authorized
import (not a hand-constructed list or one belonging to a different import).
An optional saved editor revision carries existing original overrides, groups,
IDs and other edits; never export an approximate overview.

Required layout (repeat per area):

    capture/
      plan.json
      grid.json
      edits.json                       # optional, exact region-edit JSON
      exports/r0000000.json           # native descriptor, imported:true
      exports/r0000000.f32
      exports/r0000000.materials
      exports/r0000000.blend          # when descriptor names this
      exports/r0000000.import/        # COMPLETE original import directory
      exports/r0000000.import.view.png # optional
      originals/r0000000.json          # exact {originals:[...]} response
      converted/r0000000.json          # exact converter output for above
      areas/r0000000.json              # optional canonical saved working revision
      areas/r0000000.underlay          # optional
      areas/r0000000.underlays/        # optional
      resources/data/textures/catalog.json
      resources/data/textures/         # exact referenced texture images/library
      resources/data/skies/            # optional dependency snapshot
      resources/data/blueprints/       # optional
      resources/data/scripts/          # optional
      resources/nwn/hak/               # original/additional HAK dependencies
      resources/nwn/tlk/               # original TLK dependencies
      resources/nwn/override/          # required overrides, if any
      resources/module/                # explicit module repository dependencies

Each .import directory includes area.are, area.git, source.json, haks.json,
keep.json, legacy-tiles.json, all native tile pictures, object flats and their
texture files, and all remaining original importer sidecars. The source note
must name the real native area resref; a local import with an empty or
unassigned source note is not eligible for this native identity path.
The capture does not authenticate provenance by itself. It hashes the
authorized, frozen source selected by the operator and verifies it again before
and after copying. Never regenerate keep.json against edited heights.

Example plan.json (illustrative identifiers, not a claim about production):

    {
      "format": "finux-native-import-plan",
      "version": 1,
      "areas": [
        {"alias":"r0000000","resref":"hv_wg_4_5","module":"hrafnvik","saved":true},
        {"alias":"r0000001","resref":"hv_wg_5_5","module":"hrafnvik","saved":false}
      ],
      "roadMaterials": {"road-global":"floorCobble"},
      "waterMaterials": {"river-global":"dirtGravel"},
      "adapterContract":"converted-hash-v2"
    }

Use the actual aliases, resrefs, module name and material IDs. An explicit
module binding must agree with any captured saved/native module identity; for
a fresh import without one it supplies the name of the isolated new module.
Use the same module name for areas that need to share a module. Without a
module binding a fresh import with no module field uses its editor alias.
Optional plan.haks lists exact additional resource dependencies in order.
Original palette indices are preserved; explicitly requested road and river-bed
textures may be appended only if the captured catalog has their exact render
files. Use waterMaterials to map a generated water route ID to an exact catalog
texture ID, or null to retain source paint. Without an override, the route's
explicit bedMaterial is used. Conflicting section bed materials are refused;
no bed texture is inferred. Omit unused mappings. floorCobble and dirtGravel
are the mixed-trial IDs; cobble in the older synthetic fixture is not a catalog
claim.
No substitution or material inference. A foreign import alias is refused:
this version supports one retained native context per loaded area.

grid.json uses the existing region composer contract. Native FX_WORLD_Z0 must
agree with the manifest's vertical_datum_m; don't estimate a physical datum.
For a synthetic two-area fixture with 3x3 tiles, adjacent coords [0,0] and [1,0]
and datums 5 and 12, the two native grids are 49x49 at 0.625 m spacing. Real
32x32 imports use 513x513 grids. Use actual grid coordinates and datums.
The edits file uses the actual SHA-256 of each converted file as sourceHashes,
and references existing route IDs only where their original source curves
still match the saved revision. New authoring routes may be added normally.

## Commands

From nwn-landscaper-web, for each captured alias:

    node procedural/convert.mjs /trial/capture/exports/r0000000.json --originals /trial/capture/originals/r0000000.json --out /trial/capture/converted/r0000000.json
    node procedural/convert.mjs /trial/capture/exports/r0000001.json --originals /trial/capture/originals/r0000001.json --out /trial/capture/converted/r0000001.json

Use the existing composer/editor to prepare region edits against those exact
converted bytes, then freeze the complete capture:

    node procedural/native-import-roundtrip.mjs capture /trial/capture --out /trial/custody.json
    node procedural/native-import-roundtrip.mjs stage /trial/capture --custody /trial/custody.json --out /trial/roundtrip-stage

Stage-only produces editable output, not native geometry. For the actual
native trial build the engine with this branch's narrow engine integration,
then stage to a DIFFERENT, nonexistent destination:

    node procedural/native-import-roundtrip.mjs stage /trial/capture --custody /trial/custody.json --out /trial/roundtrip-native --engine /absolute/path/to/landscaper --game /absolute/path/to/read-only-game

The bridge starts one offline native command per affected area, sets a fresh
HOME/XDG profile and explicit game/user roots, and passes the captured HAK/TLK
dependencies. The isolated native environment explicitly sets LANDSCAPER_JOBS=1
rather than inheriting a worker count or defaulting to all CPUs. No live
workspace, module install, network API, or inherited NWN_HOME is used. The supplied game installation and engine binary must be
trusted; use an isolated read-only game installation and network-disabled
native trial when verifying. The native CLI marker, exact path checks and
link refusals are defense-in-depth, not a sandbox for an untrusted executable.
The parent directory must be owner-controlled and stable during the operation.

The native hook binds the original area resref before the generated module
adopts original ARE/GIT records or sets entry/WalkLayers identity. The editor
alias and original import references remain unchanged. This preserves native
resref link targets even when the editor alias is an unrelated short name.
The existing exporter keeps unchanged original tiles and rebuilds changed
fingerprints using its native mesh and walkmesh generation. The native
entrypoint checks original GIT identities/positions, original keep
fingerprints, missing models, changed tile rebuild selection and exact
generated/installed area resrefs. A missing native resource, stale source,
unknown datum, ambiguous material, unsafe path or conflicting identity fails
rather than guessing. This checks the actual export path, but is not an
independent geometric analysis of the produced MDL/WOK.

## Output

The entire output is published as a new directory only on success, after
rechecking the frozen source inventory. No overwrite or in-place mutation.
A failed stage before native export begins is removed. Once native execution
starts, a failure leaves its uniquely named sibling .native-import-* staging
directory unpublished, with native logs, available reports/partial artifacts
and a failure.json receipt (status: failed-unpublished, requested output,
custody hash and error). The CLI prints the retained directory and exits
nonzero; the requested output is not published and the lock is released.
If the failure receipt itself cannot be written, the staging directory is
still retained. These failed stages contain full resource snapshots and may
be large; remove them explicitly after reviewing the evidence. They are not
successful exports or inputs for automatic retry. The output includes:

- custody.json, evidence/ and canonical/ with original descriptor/grid evidence,
  exact originals response, original converted data, and canonical saves;
- canonical-converted/, region.json, preview.json and generation-report.json;
- profile/data/landscaper/areas/ with editable patched saves, plus exact copied
  import sidecars in profile/data/landscaper/exports/;
- roundtrip.json recording distinct native descriptor, binary grid, originals,
  captured converted, canonical saved and canonical converted hashes, adapter
  receipt, editable outputs and staged profile file hashes;
- with native execution, per-area native export reports and evidence, fresh
  MOD/HAK files, and the isolated installed module(s) under profile/nwn/.

The legacy adapter at the assigned base conflates saved-byte and converted-byte
SHA-256 namespaces. The legacy-saved-hash-v1 compatibility projection is
explicit and temporary: it is supplied only to the guarded adapter after
independent byte and reconstruction checks. Persisted converted hashes and
the roundtrip report keep the real namespaces separate.
converted-hash-v2 passes the actual canonical converted-file hashes and
separately supplies saved SHA-256, binding.convertedSha256 and the captured
originals/sidecar evidence. Use it with the integrated water/forest adapter.
Forest-only generated features are outputs even when no raster changes; the
original exemplar and nearby evidence areas receive no output from the adapter.
Supply plan.forestBlueprints keyed by the generator's exact modelKey. Each
receipt must identify the verified source conversion, explicit blueprint,
actual model/appearance and independent native blueprint evidence as defined
by native-forest.js. The bridge permits hash rebinding only when the original
exemplar is unchanged across the verified canonicalization. The adapter must
validate the receipt; the bridge additionally requires an exact owned Things
append and allocation receipt, preserving every pre-existing object, Thing and
other counter. Native forest-only export verifies actual GIT placements by
stable ls_thing ID, tag, blueprint and XY in both fresh and isolated installed
modules, excluding adopted originals (ls_orig) from the generated Thing
identity namespace. Adopted original keys must occur exactly once unless
explicitly removed; historical ls_thing marks are retained and unedited
original records must remain equal to their source plus the adoption marker; no rebuilt tile is required when terrain is unchanged. This is not
native collision certification. No changes here to the adapter, generator,
route sections, loader or model.

This bridge produces the selected areas using the established export
semantics; it does not clone an entire original module, all unrelated areas,
or all its resource dependencies. Supply the required snapshots. Linked
destinations outside the trial module remain external; include them in the
test if they must resolve. Native original preservation uses the established
GIT-list/ARE adoption machinery, and the coordinator must compare actual
output ARE/GIT against the source for nonterrain fields and edited originals.

## Verification commands

    node --test tests/procedural-native-import-roundtrip.test.js
    cd ../nwn-landscaper
    cargo fmt --check
    cargo test --locked --lib native_import_export
    cargo build --locked --release

The Node tests cover two-area regeneration, native-local height and physical
seam equality, metadata and ID retention, stale input and material refusal,
and the filesystem stage-only path. Integrate the generator and water/forest
worker returns before running the extended converted-hash-v2 cases: mixed
road/river with route and override bed mappings, cliff-only terrain, forest-only
Things with a saved plc_tree exemplar, exact receipt refusal, and stage CLI
publication for each. The combined all-four case exercises disjoint road,
river, cliff and forest corridors in one transaction, including blueprint
receipt rebinding after palette additions and original Things/objects/groups
preservation. Its filesystem variant also verifies the retained source bytes. Synthetic model/blueprint and image evidence in these
fixtures is not evidence about production assets. Their small fake ARE/GIT/image sidecars
are custody fixtures, not native assets. Rust tests cover binary-GIT original
identity/position checking and fresh module resource identity.

After integrating both concurrent workers, run the actual native two-area
trial above, inspect roundtrip-evidence.json and the produced HAK MDL/WOK
geometry at changed and adjacent tiles, compare exported ARE/GIT placements,
tags, door/waypoint links and original removals/moves/edits against the source,
and reopen the staged editor saves. Verify native linked destinations in the
isolated module and walk the regenerated terrain. Verify unmodified source
hashes and preserve any failure evidence from the coordinator's isolated
execution. Do not install into production.

At the return branch, source-level V8 execution of the actual converter,
composer, generator, adapter and bridge against the synthetic fixture
succeeded, with shim byte/hash primitives (not Node SHA-256 or filesystem
execution). Real Node test suite, Rust compilation/tests, and native module
export have not been run here.

Follow-up source verification: the five synchronous bridge fixture tests passed
in V8 against water adapter aa7c753ac38b00a30fe9811ada2815156370462e and generator
bf4bee18b44a5a3575e7391b95f63843f6b552a0, using shim byte/digest/assert primitives.
The coordinator reported the preceding native three-hook tests and CLI build
passed; the new GIT verification hunk and expanded stage-CLI tests still need
native compilation/execution. No native filesystem or actual export run is
claimed for this follow-up.

## Final acceptance checkpoint (2026-12-02)

Coordinator-reported native evidence, before this final test/documentation-only
return: generator bf4bee18b44a5a3575e7391b95f63843f6b552a0, water adapter
aa7c753ac38b00a30fe9811ada2815156370462e and bridge 9c68b98d34082b99050be09e13d4e5e24a3d8627:
38 focused native Node tests passed. The real frozen 3x3 native import pair
(FX_WORLD_Z0 0/7, original plc_tree) staged all four generation kinds with 16
Things, 1035 terrain changes, zero unsupported features and zero seam conflicts.
The coordinator verified the floorCobble and dirt catalog entries and the actual
stock UTP SHA-256, appearance and model receipt. The isolated native export on
worker-3 was in progress, not yet an accepted MOD/HAK result.

Final ordinary-chat source check: all six synchronous regression functions
passed against the exact generator and adapter pins above, including the new
all-four fixture (511 changed samples per area, 185 changed cliff samples per
area, three generated water bodies per area, 16 generated Things in the second
area). This synthetic result uses V8 shim byte/hash/assert primitives, not real
Node SHA-256 or filesystem execution. The new combined stage CLI case has been
committed but awaits native execution. No implementation or exporter contract
changes were made after the previously returned ab154e3e83921380a5cfac57f95424ea71c7e0c8.

Remaining acceptance: import the final test/doc delta, format once, run the
combined native test suite, verify the isolated real native export (including
changed MDL/WOK terrain and GIT Thing identities), reopen the staged saves and
check the real browser/export integration after the 0.10.2 merge. Native
collision, full-module dependency completeness and external linked-destination
resolution are not certified by staging. Preserve original-byte custody and
LANDSCAPER_JOBS=1 for the native trial. No production changes are authorized.

## Real-fixture identity and failure-diagnostics correction

The coordinator reported that the real original plc_tree itself originated as
an exported Thing with ls_thing=1. Import adoption retains that historical
mark and assigns ls_orig, while the current editor can independently allocate
Thing ID 1. The native verifier now distinguishes those namespaces and tests
the same-ID case; it does not change counters, rewrite original source data,
or alter the native updater. The real trial capture remains unchanged.

The prior worker-3 run reached native export but could not satisfy the newer
forestThingsVerified receipt before the earlier Rust hook was integrated.
The regression fixtures cover distinct adopted/generated identities, missing
or duplicate generated instances, wrong generated tags, missing or altered
unedited originals, and retention of diagnostics after failed native child or
post-export verification. Native Rust compilation, the new filesystem CLI
test and the real fixture rerun remain coordinator checks; no real export
success is claimed for this correction.
