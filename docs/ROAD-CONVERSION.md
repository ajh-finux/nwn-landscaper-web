# Adopt imported roads as editable curves

The candidate writer refuses to replace any existing output file.

The offline tracer reads the current saved area and the native import texture
map. It never writes either input. Native road texture labels plus current
paint determine coverage; meadow overrides and existing human curves win.
Broad plaza, workyard and apron interiors are excluded independent ground
patches. The review image shows them in grey, roads in beige, graph centrelines
in red, the clean-underlay collar in dark green, and existing human curves in
bright green. The report lists every excluded pad and traced route.

Use an isolated task environment with NumPy, Pillow, SciPy and scikit-image.
The pinned task evidence records the versions actually used. Generate under
managed task work, not inside the source checkout:

```sh
python3 scripts/trace-roads.py --area /path/to/current.json \
    --import-dir /path/to/current.import --output-dir /path/to/task/candidate
node scripts/adopt-road-candidate.mjs /path/to/current.json \
    /path/to/task/candidate/command.json /path/to/task/candidate/area.json
```

Inspect `review.png`, `graph.json` and `report.json` before using the command.
In particular, review narrow dirt paths and road endpoints at plaza boundaries.
Dirt tracks default to native `ttr01_dirt03`; arbitrary soil, fields and gravel
streambeds are excluded. Override the explicit source texture lists for other
maps. Import the required native cobble/road resources before submission.
The matching 5 m native texture repeat is part of those resource inputs.

For shared use, set the command's `revision` to the current host revision and
submit it through the ordinary brush command path. After preloading new texture
IDs into the live palette, regenerate from a fresh authoritative snapshot so
`conversion.palette` matches that palette. The current map and human curves
must still match the reviewed snapshot. A guarded loopback submission helper
uses a private context JSON with `session` and `token` fields:

```sh
python3 scripts/submit-road-conversion.py --command /path/to/command.json \
    --source-snapshot /path/to/fresh-snapshot.json --context /path/to/private-context.json \
    --receipt /path/to/new-receipt.json
```

It checks the full live snapshot, attaches the current revision and waits for the
host receipt. Retries use one stable operation ID. Run it only when the candidate
and native assets are ready for the intended live session. The host checks that
revision, palette, existing curves and every adopted material before applying.
Unknown replacement textures are rejected. One command makes one global undo
step, including new palette entries, underlay and all curve records. No live
file is overwritten by the offline tool.

Initial adoption changes zero material or height samples: it attaches editable
centrelines and exact footprints to the existing appearance. Each adopted run
stores `[start, count, clean-underlay-index, current-material-index]`. This
fourth value supports mixed imported/painted roads. On the first shape, width or
material change, the old footprint restores clean ground and the new curve
uses its selected native texture. Future saved runs use the normal three-value
format. Existing human curve underlays in the old road zone are rebased to
clean ground; their current appearance and ownership are preserved.

Later brush work, including same-colour paint, marks touched road samples as
no longer owned by that road. Subsequent reshaping preserves those samples.
Each graph edge has separate editable anchors and handles. Initial junction
footprints are partitioned to the nearest edge. Later curve edits retain
independent ownership at crossings: moving a branch reveals the remaining
curve, or clean ground when both depart. The latest curve is drawn on top.
Review connected road endpoints when redesigning a crossing.
Excluded broad ground patches remain as authored and are not curve records.
The conservative 1.25 m collar includes neighbouring material vertices to
prevent old baked road borders reappearing after a move. The native-scale
review and representative reshape check are still required for each import.

Focused checks:

```sh
node --test tests/road-conversion.test.js tests/paint-curve.test.js
python3 tests/trace-roads.test.py
python3 tests/submit-road-conversion.test.py
```
