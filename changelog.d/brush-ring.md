- The brush ring under the pointer no longer disappears after the camera moves away from where it was first drawn. The view
  kept the ring's first place as the place to draw it from, so the ring was hidden anywhere that place was off screen
  (plenarius/nwn-landscaper#247).
- A brush stroke ends when its button comes up anywhere on the page. A right-click in the middle of a stroke, then letting go
  over a panel, left the stroke running: it went on painting or sculpting wherever the pointer went, with no button held.
