- Place: **Level the ground under it**, for a building or other object baked into the terrain. The ground under it is laid
  flat at the height of the ground at its door (a building's door is then flush with the ground; without one, the average of
  the ground under it) and banks back to the ground around it, with no cliff. **How level** lays it part of the way, but the
  doorstep always all the way. Moving, turning, sizing or removing the object, or turning it off, gives the ground back; undo,
  redo, saving and live sessions keep it. An engine older than this release doesn't send buildings' doors: with one, a
  building is levelled at the average too.
- `place_objects` takes `level_pct` for each object, and the new `level_objects` turns it on, changes it or turns it off on
  placed objects.
