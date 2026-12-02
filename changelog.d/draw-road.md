- **Draw: roads you can change later.** A new Draw tool (G) lays a road along a curve: click its points on the ground, drag as
  you click to bend it, and Enter paints it the width you set with the Paint panel's texture or mix. Click a road again to drag
  its points and handles, change its width or texture, or delete it. The road knows the ground it painted: moving or deleting it
  puts back what was under it, except where you have painted over it since (the same texture too). One undo step each; it works
  in a live session, and the AI tools have it as `draw_road` and `remove_road`. Areas without roads save as before. Ported from
  ajh-finux's spline work; streams, lakes and the other kinds come next.
