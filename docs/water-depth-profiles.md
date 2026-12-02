# Water depth profiles and coastline (single-area authoring)

This is a bounded editor feature using the existing water-bed generation, paint runs, sparse height ownership and CanvasDocument command/undo boundary. Stream's existing parabolic cross-section is unchanged. New lakes default to **Smooth bell basin**. Existing lake identifiers `bowl`, `shelf`, `flat` and their stored explicit normalized control points use the original interpolation on distance / bankWidth without rescaling; they remain selectable as legacy profiles. Opening/saving a map does not migrate anything. Selecting a new analytic preset and Apply is the explicit migration; the legacy control points are not used for the new identifier.

## New lake profiles

Let D = natural maximum depth (m), B = requested bank width (m), d = distance from the flattened closed outline, R = greatest shoreline distance among the native covered ground samples, E = min(B,R), and S(t) = smoothstep(clamp(t,0,1)) = 3t² − 2t³.

- `steep-bank-v1`: D × S(d / (0.18 E)). A nearly cliff-like bank reaches full depth within 18% of the fitted bank width; the rest is deep flat bed.
- `bell-v1`: t = clamp(d/R,0,1); u = t + 0.5(1−E/R)t(1−t); depth = D × (1−cos(πu))/2. The bell reaches full depth at the deepest sampled interior without an artificial plateau even in broad lakes. A shorter requested bank width steepens the shoulder.
- `capped-bell-v1`: min(capDepth, the bell above). The separate cap is measured in metres (0.25–10 m), independent of D. A cap below D creates a flat central floor; a cap at or above D is nonlimiting.

The new profiles fit narrow outlines to their real sampled interior, reject outlines without an interior native sample and retain the previous work/sample limits. The native grid is 0.625 m; a bank narrower than that can look like a near-vertical step. Broad/irregular shapes use distance to the closest shoreline, not a global oval or an inferred centre; multiple deepest samples may tie.

## Coastline

Draw → Coastline is an open editable spline, stored as featureKind `coastline` on the existing water layer by default. No new polygon store or fluid solver. Select sea left/right relative to the first → last anchor direction. Only strictly seaward native samples within the authored width W are touched; the shoreline itself and the land side remain unchanged. A bounded, closest-segment directed distance raster has butt ends and local side semantics on bends. Self-crossing/touching courses reject. Seaward width W is 1.25–100 m, shore/shelf width B is at least 0.625 m and at least 0.625 m less than W, D is 0.25–10 m.

For distance d ≤ B, depth = 0.2D × S(d/B); beyond B depth = D × [0.2 + 0.8S((d−B)/(W−B))]. The shelf reaches 20% of maximum depth before the deeper decline. Reversing the spline direction swaps the sides. Dry beds clip at the map boundary without rescaling depth; a narrow seaward portion may therefore not reach D.

All water features retain dry-bed default, explicit constant source level and optional native bed material. Dry generation cuts down from local pre-generation ground; wet generation cuts to source level minus target depth without raising existing ground. Explicit wet coastline reaching an area edge, spilling outside its footprint, overlapping saved features or changing independent water rejects before mutation. Native bounded water patches and existing flood rules are used; no invented ocean, regional flow or cross-area hydrology. Existing manual paint (including same-colour strokes) and manually altered heights remain protected.

## Preview

The small live metre-labelled section uses the same depth function as generation. Before an outline exists it shows a nominal section; a lake draft uses the deepest sampled reach. It represents target depth relative to a datum rather than a survey of existing ground. The map's blue dots mark actual planned native height samples and encode planned cut depth from restored underlay, with a labelled scale, even when No paint is selected. The material mask uses the exact planned paint samples. The draft does not deform the live ground; old terrain remains visible until Apply. Cancel clears the draft, and one Apply uses one undo step. The saved outline and generated ownership remain the only editable feature.

## Native verification (coordinator)

```sh
node --test tests/water-profiles.test.js tests/terrain-spline-paint.test.js tests/authoring-generation.test.js tests/draw-tools.test.js tests/draw-lifecycle.test.js tests/select-spines.test.js tests/toolbox.test.js
```

Check the live browser cross-section, depth-dot overlay and material preview at equal widths/depth, saved legacy reopening, coastline left/right, source rejection, and host/guest Undo/Redo. Source-only smoke checks are not native/browser acceptance.
