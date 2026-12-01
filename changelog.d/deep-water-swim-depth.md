<!-- markdownlint-disable-file MD041 -->
- **Deep water: Swim depth** in the Export settings, beside Closed and Walkable (lake bed): the walkmesh over deep water lies
  0.9 m under the surface, so a swim animation keeps the swimmer's head out of the water. The module still makes row 17 of
  its own `surfacemat.2da` walkable
  ([Walkable deep water](https://github.com/plenarius/nwn-landscaper/blob/master/docs/handbook/export.md#walkable-deep-water)).
- **Deep water's surface row.** Beside Walkable and Swim depth, a surface row field sets the `surfacemat.2da` row walked deep
  water is written with (17 unless changed, 0 to 255), for modules whose row 17 also marks chasms or lava; the note says the
  module makes that row walkable.
