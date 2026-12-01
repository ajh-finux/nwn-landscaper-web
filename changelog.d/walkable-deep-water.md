<!-- markdownlint-disable-file MD041 -->
- **Deep water: Walkable** in the Export settings, for modules that script swimming: deep water keeps its surface but the
  walkmesh, path nodes and path check treat it as ground. The module must make row 17 of its own `surfacemat.2da` walkable.
  Off by default ([Walkable deep water](https://github.com/plenarius/nwn-landscaper/blob/master/docs/handbook/export.md#walkable-deep-water)).
