<!-- markdownlint-disable-file MD041 -->
- **Scenery past the edge, for an imported area: Keep the original border** (its default), **Rebuild the edge scenery** or
  **None**, each with what it costs. Kept, the game draws the original tileset's own hills and trees past the edge, as round the
  original area, for a few KB of hak; rebuilt, the band goes into the export and the tiles along the edge are built again to
  draw it (Lake Dantuc: 25.9 MB of hak against 2.0 MB). Needs an engine that keeps the original border
  ([An imported area's border](https://github.com/plenarius/nwn-landscaper/blob/master/docs/handbook/export.md#an-imported-areas-border)).
