# Procedural map viewer

The standalone viewer reads version 1 Finux procedural map JSON without the engine or game files. It makes no requests to
the editor, writes no maps and does not persist display settings. It does not regenerate terrain, seasons, roads or watersheds.

## Run

From the web component directory, serve the static files:

```bash
python3 -m http.server 8000 --bind 127.0.0.1
```

Open <http://127.0.0.1:8000/procedural-viewer.html>. Choose **Open JSON** and select a converted map on your computer.
For a game-free example, open [the synthetic fixture](../tests/fixtures/procedural-viewer.json) from the checkout.
The viewer uses native JavaScript modules, so use a local HTTP server rather than a `file:` page.
The existing editor entry point does not change.

## Read a map

- Choose an area. Each area is independent: the viewer does not infer adjacency, offsets or a composite map.
- Drag to pan, scroll or use the zoom buttons, and use Fit to return to the declared area extent.
  Arrow keys pan when the map has focus. Tab to a feature and press Enter or Space to inspect it.
- Elevation is a north-up heat map with a range in metres for the current area. The legend uses the actual minimum and maximum.
  The viewer reads rows from south to north and treats the grid origin as the centre of the southwest sample.
  It clips sample cells to the declared area extent. It uses nearest-neighbour colours, not an interpolated surface.
- Explicit `water` rasters use the same grid placement and a translucent blue overlay. Finite surface elevations mark wet cells;
  null marks dry cells. Blue opacity is 65% times the layer's effective alpha. Water remains visible when elevation is hidden.
  Water masks are cached per selected area; navigation and layer changes do not rebuild the masks.
- The scale bar and grid use metres. Each point is a fixed-screen-size symbol and label, not a building footprint.
  Labels are off initially to keep clustered symbols readable. Toggle Labels to show all point labels; selected, hovered and
  keyboard-focused points retain their labels when the toggle is off. Polygons use the supplied outline, including holes.
  Lines use the supplied coordinates; original road curves stay in properties.
- Layers appear in source order (by their order field). Toggle visibility or change influence for personal display;
  effective alpha is opacity times influence when visible. Source locks and original influence are not changed.
  Zero-weight seasonal layers remain invisible until display influence changes; this does not regenerate a season.
- Select a feature for its coordinates, properties, provenance and uncertainty. Missing metadata is marked unknown.
  Conversion warning count and a short preview appear below the status, with painted-road intent warnings first.
  The area source and warnings section shows full warnings, the source record and non-elevation raster metadata.
  No raster colours are interpreted as roads, streams or watersheds.

## Limits

The viewer accepts up to 64 MiB of JSON and 4,194,304 samples per grid. A malformed document is rejected before replacing the
current map. Explicit water rasters are drawn; other non-elevation rasters are listed without interpreting their values.
A null raster or null raster values means absent. An empty area or absent elevation is permitted.
Unknown fields are retained in memory; no engine, map editing, export, terrain regeneration or composite view is provided.
The grid and colour ramp are display aids, not surveyed geometry. Point labels may overlap in dense areas when Labels is enabled.

## Check

```bash
node --test tests/procedural-viewer.test.js
```

Run the browser against the synthetic fixture and a real converted wilderness document. Check north-up orientation,
rectangular spacing, fit, zoom, feature inspection, water mask alignment, fractional layer influence, malformed-file rejection and area switching.
Check responsiveness with a 513 by 513 elevation grid and hundreds of features.
