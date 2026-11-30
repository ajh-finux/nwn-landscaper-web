<!-- markdownlint-disable-file MD041 -->
- **An imported area opened in the editor keeps its untouched tiles on export.** The editor saved a shadow strength into it,
  which the engine reads as a change to every tile, so it rebuilt them all.
