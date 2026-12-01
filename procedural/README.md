<!-- SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors -->
<!-- SPDX-License-Identifier: MIT -->

# Procedural map interchange

The converter writes a derived, read-only document from a saved Landscaper area or a native import descriptor.
The original map remains the source of truth. No engine or network is needed.

From the web component root with Node 24:

```sh
node procedural/convert.mjs saved-area.json --out procedural-area.json
node procedural/convert.mjs wildnorth.json --out wildnorth-procedural.json
node procedural/convert.mjs imported-area.json --out imported-procedural.json --originals originals.json
node --test tests/procedural-converter.test.js
```

The native descriptor is the JSON written by `landscaper import`: `imported: true`, `data`, dimensions, spacing and optional
`materials` and `blend` sibling filenames. The CLI checks exact byte lengths, rejects traversal and symlink grid files,
and decodes little-endian Float32 heights. Native chasm runs are converted to a mask. Native halo grids are outside this slice.
The descriptor and its referenced grid hashes are retained in `extensions.nativeImport`. The header SHA-256 is in
`area.source.sha256`. No import pictures, textures, ARE, GIT, keep files or other files inside the import directory are read.

The optional originals file is a captured `/api/originals?name=...` response (an object containing `originals`), or its
placements array. It must correspond to the same area; the converter cannot verify that pairing. Without it, missing original
placements and unresolved override keys and group members are reported. The CLI refuses all existing output paths.

## Interchange

- Version 1 uses metres, X east, Y north, southwest origin. Elevation and raster rows run south to north, west to east.
  The grid includes both edges, with 16 intervals per 10 m tile. A 32 by 32 tile area has 513 by 513 samples.
- Layers are flat ordered records, with unique IDs, visibility, locking, opacity and influence weight (both 0–1).
  The base and three overlays start visible with weight 1. The four optional seasons (`spring`, `summer`, `autumn`, `winter`)
  start at weight 0. Additional layers are supported; caller-supplied layers keep their settings, and missing converter overlays
  are added. Effective opacity is opacity times weight when visible, otherwise zero.
  Stable converter layer IDs:
  - `base`: terrain, material and blend evidence, and chasm mask.
  - `water`: visible water surface raster (kind `water`).
  - `roads`: explicit saved road curves, closed paint outlines and filled paint shapes.
  - `objects`: placed objects, things and retained originals.
- Features preserve object, thing, original and curve identities. Anonymous objects receive source-array-index IDs with a
  warning. Models are points with their saved orientation and model metadata, not inferred building footprints.
  Explicit trigger and encounter outlines are polygons. Saved road curves are sampled lines; filled shapes are polygons.
  Exact curve anchors, handles, material and paint ownership runs remain in `properties.curve`.
- Rasters include material indices (`material`), optional second indices and weights (`material-blend-index` and
  `material-blend-weight`), chasms (`chasm`) and visible water surface elevation (`water`). Null means absent.
  Material paint is evidence only, not recovered road or stream intent. The palette is in `extensions.palette`.
- Extensions retain water definitions, groups, original overrides, supplied originals, unknown placements and other source
  metadata. Unknown records and unresolved references produce warnings.

The dependency-free browser core exports `convertArea(input, options)`, `validateDocument(doc)`, `initialLayers()`
and `effectiveLayerOpacity(layer)`. The conversion options supply `path` and `sha256`, with optional `originals` and
`layers`. The CLI handles native binary reads and hashing before calling this same core.

The core follows the pinned Area grid, water flood and paint-curve conventions without importing their editor/rendering
dependencies. Its display curves are not an editable ownership calculation. Limits include 1,048,576 samples per grid,
64 MiB per CLI input file, bounded JSON depth, curve samples and water flood work. Full generation, native raw ARE/GIT
parsing, import-image interpretation, editor integration and seasonal gameplay are not implemented.
