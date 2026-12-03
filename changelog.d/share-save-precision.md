<!-- markdownlint-disable-file MD041 -->
- **Sharing: an editor that joined or reloaded no longer drifts from the others.** The editor now holds the band's heights to
  the centimetre and objects to the millimetre after every edit, as a save keeps them, so an edit that reads them (a levelled
  road past the edge after a stroke there, a scatter among placed objects) gives the same area in every editor. Before, the
  one that had loaded the engine's save got other heights, and whichever saved second was loaded again.
- **Export no longer stops silently when a shared area is loaded again while its dialog is open.** The area open then is
  exported with the settings chosen; if another area was opened instead, the status line says the export didn't start.
