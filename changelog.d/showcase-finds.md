- A cliff redrawn, moved, removed or undone over ground that was smoothed or shaped since takes all of its height away again. It
  left its lift in that ground: each redraw piled up on the last, into towers, and undo didn't bring them down.
- A stream with water cut from a lake whose shore slopes up from it starts at the lake's level and steps down past its rim. It
  took the shallows for a gap in the rim and started lower, and the lake ran out down it.
- `draw_stream` refuses a stream out of a lake that nothing would hold back, and says where a sill does; when a cut lets other water
  out, it says so.
- `edit_by_rule`'s `replace` with no conditions repaints the band past the edge too, as it said.
- `inspect_region` takes boxes under 5 m, or one point, as they are; it answered for the ground round them.
- `draw_entrance` no longer says a player can't get to a mouth that has a narrow way to it: it says to check.
- `review_area` looks at a walled ring from inside it, and doesn't count a cave's solid rock as bare land. `look_around` can stand in
  the scenery past the edge. `ramp`, `draw_cliff`, `stroke` and `new_area` say their limits.
- Soft paint edges stay soft from afar. Past some 30 m each drew as an even strip of half and half with a hard line on both sides.
- A coast or a stream with a texture paints its bed past the area's edge too, as far as its water goes on. The sea bed changed colour
  in a straight line at the edge.
