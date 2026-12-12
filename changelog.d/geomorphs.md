- **Geomorphs: save, stamp and generate caves from squares of whole tiles.** Area > Geomorphs saves a square of a cave or an
  interior into a set (with the engine's geomorphs, needs an engine with them), shows the sockets the engine read on its edges
  and lets you click one to override it. Stamp places a set's geomorph at a tile corner, turned by 90° steps and mirrored, with
  its paint matched to the area's textures by name, its lights, water, objects, things and cave entrances copied with fresh ids
  and tags, and the seam blended where it meets open ground (the shared row the mean, half a tile each side eased, the paint
  softened across; rock stays rock). New area's **Generated cave** fills a cave from a set by a seed: the slot grid and each
  slot's geomorph are drawn over the area, a slot can be rerolled or locked, and the layout stays with the area, a slot
  edited since marked, so a reroll asks first. One undo takes back a stamp or a whole layout.
- **MCP: geomorph tools.** `list_geomorphs`, `save_geomorph`, `stamp_geomorph`, `generate_geomorphs`,
  `reroll_geomorph_slot` and `lock_geomorph_slot` let an AI in a live session do the same.
