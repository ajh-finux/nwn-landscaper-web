- **Draw > Stream:** a stream's bed cut along a curve, drawn as a road is, 1.25 to 30 m wide and 0.25 to 10 m deep, deepest
  along its line and shallowing to nothing at its banks. Dry by default; tick **Water** and it is cut below the **Level** like
  a canal and holds water to it, only in its bed. The ground only ever goes down. A stream that would spill, run water off the
  area's edge, cross another stream or a chasm, or change other water isn't cut, and nothing changes. Click a stream to move
  it, change it or delete it: the ground it leaves comes back, except where you changed the height since. One undo step each;
  it works in a live session, and the AI tools have it as `draw_stream` and `remove_stream`. Above its water a stream's banks
  slope up to the ground at 45 degrees instead of standing as walls. **Paint its bed** paints the bed, dry or wet, with the
  Paint panel's texture or mix, its edge as soft as you like (**Soft edge**); the stream owns that paint as a road does, so
  moving or deleting it puts the ground's paint back, and paint laid over it later stays. Areas with many water bodies held
  to a part of the area flood faster after each edit. Ported from ajh-finux's spline work.
