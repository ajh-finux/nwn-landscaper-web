- **Draw: sections.** Part of a road or a stream can have its own width, and a stream's part its own depth and banks too, so
  a road widens into a square or a stream into a pool. Click a point of the curve and tick **Section from this point**: the
  part from it to the next point with a section takes the section's values, easing in from the part before over **Ease**
  metres (0 is a step). Roads and streams drawn before this change are as they were. The AI tools' `draw_road` and
  `draw_stream` take a `section` on an anchor. See the handbook's
  [Draw page](https://landscaper.layonara.com/handbook/draw/#sections). Ported from ajh-finux's route sections.
