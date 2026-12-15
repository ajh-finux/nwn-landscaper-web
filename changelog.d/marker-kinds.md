<!-- markdownlint-disable-file MD041 -->
- **A bridge the path check can't cross no longer breaks the export or Live check.** Its warning has no tile, and the map's
  markers read one, so the export of such an area said "Export failed: Cannot read properties of undefined" after building
  and installing it, and Live check stopped. Each kind of warning is now marked by its own label ("Bridge not crossed",
  "Ambience left out", or the kind's name for one this editor doesn't know), and the report counts bridges creatures can't
  walk across apart from winding tiles, with the engine's reason.
