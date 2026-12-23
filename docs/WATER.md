# The editor's water

How the editor keeps water: who owns it, when it floods again, and how streams, lakes, coasts, ponds, the band and a canvas
fit together. The code is in `js/streams.js`, `js/lakes.js`, `js/joins.js`, `js/stack.js` and `js/band.js`; the engine
floods the same bodies the same way (`heightmap.rs` `flood`, `generator/falls.rs`).

## Bodies and who owns them

The area's water is a list of bodies, `{ i, j, level, bounds, id }`. Each is a flood seed: water fills every sample
reached from (i, j), four ways, whose ground is under `level`, inside `bounds`. Shallower than 15 cm it shows dry.

- **A pond** is a body the Water brush flooded (or one an imported area had). Nothing else owns it: the Water brush
  changes or drains it. Flooded where it touches a stream's or lake's water, it takes that water's level, one surface
  (commands.js `pondLevel`).
- **A stream, a lake or a coast** (Draw's `stream` curves) owns the bodies in its `water`: one per tile it holds water in,
  each bounded to that tile's piece of its bed, so its water can't run out over ground it didn't cut. Only Draw changes
  them, by changing or removing the curve.
- **A curve owns the ground it cut**: its `bed` lists `[sample, height under, height cut to]`, a fourth `0` once the
  builder changed that sample by hand. Removing or changing it puts back what it still owns; a sample changed by hand
  stays as the builder left it, and a new bed over one is refused (the "kept" rule).

## When water floods again

Every curve change relays the stack of curves (stack.js `planStack`): the curves from the changed one up are taken off and
cut again over the ground as it is. Then every stream's water is worked out again, all together (`solveWater`), and a
stream whose bodies come out different gets new ones; one whose water didn't change keeps its own. Only streams the change
reaches (cut again, near the changed ground, or joined to other water) are refused when their water can't stay in its
bed; any other keeps its water as it was.

The same change on the same area always makes the same water, so a live session's peers agree without sending it.

## Down a slope (`streamsteps.js`)

Each section of a stream holds its water at one level, so Draw splits a stream with water that runs down a slope into sections
with levels of their own, as a builder does by hand. A level is taken from the lowest ground so far the way the water flows,
so water never climbs: past the lowest ground it runs on level through any rise. A step drops 1.1 m at least, so water falls
over it (`falls.js`). The stream's record has `faces`: how far (m) the ground below a step may stand over the water there before
the stream runs down it as a dry groove. Everywhere else it is a canal, wet however shallow its water. A stream without
`faces` (sections made by hand) cuts the groove wherever ground stands over its water by more than the water's depth.

With `faces` the ground at a step is also cut to suit the fall the game draws there. The game's sheet reaches up to 1.5 m past
its water each side, so for 2.5 m below the step the ground beside the bed stays uncut: walls the sheet ends in, where 45 degree
banks left it hanging over them. The bed is shoaled to 0.5 m under the water right above the lip: from a deeper one the game took
the bed rising to the lip for the brink, and drew the sheet from inside the pool, hiding its water.

## Where waters meet (`joins.js`)

- **At one level** they are one surface: each is still its own curve's bodies, and neither counts the other as a spill.
- **A stream over lower water steps down.** The part of its line in and beside that water is a *mouth* (`mouths`:
  `[from, to, level]`, metres along its line): its water there is the lower water's, and its bed rises in a sill 2 cm over
  its own water right above it (never over the ground it was), the lip it falls over; below a section's own step, its bed
  down the face stands no higher than that over the water above, so it pours over there too. A hill right past the step is
  cut through to that lip as a mouth's face is, a slot as deep as the hill stands over the water (ground at 16 m for 6 m past
  a step from 9.5 m water: a channel 6.5 m deep). A mouth reaches along the line until
  the ground across the bed stands over the stream's own water, so a stream that holds its water keeps it up to there. Under
  a metre that is rapids, from a metre a fall (`falls.js`, Ambience Fill's rapids and waterfall). Mouths are found when the
  stream is drawn or changed, and for a stream already there when lower water is drawn beside it: that water then goes under
  the stream in the stack, as if drawn first, and the stream is laid again over it, so the same pieces make the same ground
  whichever was drawn first. It goes under only when no curve drawn since that levels the ground (a road) reaches its place,
  or a road over it would dam it: then it stays on top, and the stream's mouths are found again over it. Water already under
  the stream (a ford took it below both) stays where it is. A stream keeps 16 mouths at most (a saved area holds no more): a
  change that would give it more is refused.
- **Higher water backs up a stream** that reaches it (a lake, a coast, a pond, or the main stream a side stream ends in):
  its bed holds that water as far as it lies under its level, an estuary. A lake or a coast is never backed up.
- **Tributaries and crossings** are the cases above: one level joins, a higher one steps down into the lower on each side.
- **Removing either** gives back only what each cut. A mouth with no water left to open into is dry, and its sill keeps
  the rest of the stream's water where it was.

## The band and a canvas

- **The band** is the ring of ground round an area, out to the neighbours' halo. A coast's sea, and a stream whose water
  reaches the edge, run on into it: the bed goes on straight along the stream's last direction, cut into the band as a
  levelled road's heights are (`bandHeights`), the water seeded past the edge. A band sample changed by hand since stays
  the builder's (`bandKept`). A lake may not reach the edge.
- **A canvas** has no band. Made from an area, each curve's band heights land on the canvas's own ground round the old
  area (roads.js `coastOnto`, `bandOnto`). A coast, and a stream that ran out into the band, keep where that area was as
  `frame`: the canvas round it is their band, so their sea or channel there is cut again from them as they are then
  (lakes.js `frameBandOf`, streams.js `frameStreamOf`), and their water may reach the canvas's edge there. Cut into areas
  again, water that crosses a cut is seeded on both sides at the same level, so it lines up, and each area's band gets the
  piece past its edge.

## Opening an area

A curve the area file holds that this editor can't keep (validCurves) is left out alone, and the status line says how many:
its ground and water stay as they were. The others open as saved. A file holding more than the 256 curves an area keeps
(CURVES_MAX) opens with its first 256, and the status line says so.

## Work

Every Draw change floods the water there is once (joins.js `waterNow`, `floodEach`): one grid for every body, so the work is
the samples the water covers, not the area's times the bodies'. A change is refused only past FLOOD_WORK_MAX samples flooded.
A stepped stream finds which of its sections or mouths each sample belongs to through its line's pieces sorted by 8 m cells
(streams.js `levelsOf`), so a long stream costs its samples, not its samples times its pieces. Drawing water beside a stream
that steps into it still lays that stream again: its mouths change.
