- **Draw's panel, tidied:** one short line per kind (road, stream, cliff, forest edge) with a **?** that opens its handbook
  section, where the longer text now lives. The fields sit in one grid in the same order for every kind (**Width** first,
  then the kind's own, **Side**, **Soft edge**), each with its unit; a field that waits on a tick is greyed out rather than
  hidden, and the box keeps one height across the kinds, so **Apply** and the textures below don't jump when you switch. The
  box is at the top of the panel, titled **Draw**.
- **No red lines along a dry stream's bank on a hillside:** where the hill's slope and the bed's own bank together passed the
  50 degree walk limit, the stream left thin lines of unwalkable ground along its uphill bank, which **Walkable** showed red
  and the game's paths went round. A dry stream now cuts its bed a little shallower there, so it leaves no walkable ground
  unwalkable; a narrow, deep bed that is steeper than that on its own is cut as asked. A dry stream saved before keeps its bed
  until you change it (it has no `walk` in the area file).
