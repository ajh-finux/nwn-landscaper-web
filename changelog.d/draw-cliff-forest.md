- **Draw > Cliff:** the ground on one side of a curve raised by a height, 1 to 100 m wide, a step at the line easing back to the
  ground over a falloff at its edge and ends; on both sides a ridge, below zero a step down, and round a **Closed outline** a
  plateau rising over the falloff inward. **Paint its face** paints the ground it made steeper than 45 degrees with the Paint
  panel's texture or mix. A cliff owns the heights and paint it changed: moving or deleting it gives the ground back, except
  where you changed it since. It runs on into the scenery band past the area's edge.
- **Draw > Forest edge:** the trees picked in Scatter (its mix, shares, sizes and switches) planted beside a curve or all over a
  closed outline, one to a cell of a grid **Spacing** apart (0.625 to 20 m) fixed to the area, at a **Density**, never in water
  or on another object. A forest edge owns its trees: reshaping it plants it anew, deleting it takes them away, and a tree you
  moved or changed since stays where you put it.
- Both work as roads and streams do: reopen, change or delete them, one undo step each, in a live session and on a canvas, and
  the AI tools have `draw_cliff`, `remove_cliff`, `draw_forest_edge` and `remove_forest_edge`. Areas saved before them open as
  they were. Ported from ajh-finux's regional terrain sections.
- **Draw:** objects standing on the ground a road, stream or cliff changes now move up or down with it, when the curve is drawn,
  changed or deleted (Ctrl+Z puts them back), and a forest's trees stay its own; one above the ground (on a bridge, hung on a
  wall) stays where it is. Messages about a curve name it by its kind ("cliff 3"), not always "road".
