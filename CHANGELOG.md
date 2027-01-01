# Changelog

All notable changes to the Landscaper's web editor. Versions follow [Semantic Versioning](https://semver.org/). Each release is
tagged with the same `vX.Y.Z` as the engine's, [nwn-landscaper](https://github.com/plenarius/nwn-landscaper), and works with the engine
of that release; before 1.0, a minor version may change the HTTP API between them. The engine has its own changelog. Changes
not released yet wait in `changelog.d/`, a file each, until the release puts them in its section.

## 0.33.0

- **The top bar says which area is open** again, with its size, for an area that isn't a canvas.
- **See where ground cover is painted:** the ground is tinted where it grows, a colour for each kind and stronger where there is more,
  with a small key to the colours. On by itself while you paint cover or take it off, or any time from **Show** (`K`). In the view only.
  (landscaper #591)
- **History (Area, History…, `Y`):** every edit to an area is kept, with who made it and when, an AI's too. Pick one to see where it
  was and which later steps changed the same, then take it back alone, put it back, or go back to right after it
  (landscaper #590).
- **Undo** goes on after you reopen an area, and past the last 40 steps.
- **Ambience:** Fill and the leaves brush start each tree's falling leaves in its crown, 1.5 m over its lowest leaves, instead of
  at one height for every tree; the view shows them falling from there.
- **Sky & fog:** choosing "(None)" for the sky no longer asks the engine for a picture of a sky that isn't there, which showed as errors.
- **World map, one module with everything in it:** "Make the module…" lists the areas you worked on in the Landscaper and what you
  changed on the map, makes a new module with all of it, and offers it with its haks as a zip. What could not go in is named with the
  reason and stays waiting. The module you started from is never changed.
- **World map, where exits lead:** choose an exit, the area it should lead to and where one arrives there, and have the exit there lead
  back. Both sides are one step to undo. A Changes tab lists what the module doesn't have yet, each with a way to put it back, and your
  copies in the Landscaper get the changes when you open them from the map.
- **World map (File, World map):** a module's areas side by side with their pictures, exits and names, what is wrong
  with the exits, and a map of the world to pin them on. Drag areas beside each other to arrange them; the module is never changed.
  Import an area from there under a name of your choice, or open the copy you have.
- **Open an area by address:** `/?area=<name>` opens that area of yours.
- **World map, ship and portal routes:** add a ship captain or a portal to an area, or a new destination to one that is there: choose
  where players arrive, what they say to go, the price, and a way back. Routes that wait are marked on the map and listed under
  Changes, each with a way to take it out. The module is never changed.
- Released with the engine's 0.33.0.

## 0.32.9

- **View:** an area with nothing that casts a shadow no longer redraws the view every frame, which kept the processor busy on
  machines without a graphics card.
- Released with the engine's 0.32.9: a Ruined building is broken down to its walls, with no scraps of roof left floating over
  them and its fallen beams inside them.

## 0.32.8

- **No change to the editor.** Released with the engine's 0.32.8: on a Diving floor, the export no longer closes open water where
  the game's path nodes have no way through, and a start point no longer moves between exports.

## 0.32.7

- **Deep water: Diving** in the Export settings, for modules that script diving: by the shore the walkmesh is as at Swim depth,
  then it goes evenly down to the bed's depth over 24 m as one smooth floor. It needs an engine that knows the setting.

## 0.32.6

- Place: **Level the ground under it**, for a building or other object baked into the terrain. The ground under it is laid
  flat at the height of the ground at its door (a building's door is then flush with the ground; without one, the average of
  the ground under it) and banks back to the ground around it, with no cliff. **How level** lays it part of the way, but the
  doorstep always all the way. Moving, turning, sizing or removing the object, or turning it off, gives the ground back; undo,
  redo, saving and live sessions keep it. An engine older than this release doesn't send buildings' doors: with one, a
  building is levelled at the average too.
- `place_objects` takes `level_pct` for each object, and the new `level_objects` turns it on, changes it or turns it off on
  placed objects.

## 0.32.5

- **No change to the editor.** Released with the engine's 0.32.5: exporting works again in the browser version, a deck meets its bank,
  and an imported area's objects follow the ground you reshaped.

## 0.32.4

- **No change to the editor.** Released with the engine's 0.32.4: a script can dim water mist and ground fog for one player.

## 0.32.3

- **No change to the editor.** Released with the engine's 0.32.3: a builder importing an area the Landscaper exported to the module
  gets it under the name they chose.

## 0.32.2

- **No change to the editor.** Released with the engine's 0.32.2: rain stays out of placed sheds, tents and other shelters.

## 0.32.1

- **Canvases:** a piece changed in the toolset opens back into its canvas from **Import an existing area**. **Back from the
  toolset** lists what came in for that piece and what couldn't, with **Keep mine** on each clash and a button that puts the
  canvas back as it was; **Pieces** opens the list again. What was placed in the toolset shows on the canvas. Needs an engine
  that brings pieces back.
- **Areas:** an area whose saved object counter fell behind its ids gives the later copy of a repeated id a new one when it
  opens: selecting one of two objects with the same id outlined both as one long sliver.
- **Team server:** when your sign-in runs out, the editor says so, with a button to reload and sign in, instead of saying the
  engine isn't running and turning every tool but sculpting off.

## 0.32.0

- **Seats:** an arrow on every bench, chair and other seat shows the way someone sitting on it faces in the game, and turns with it. A
  broken orange one marks a seat whose sitters face east however it is turned; the pointer over an arrow, and a seat's
  properties, say so in words. **Show > Seats: the way a sitter faces** hides them. Needs an engine with `/api/seat`.
- Things: **Raise** in every thing's properties stands it so many metres above its usual height, or below it when negative: a door
  in the opening of an upper floor, say. The view draws its model, marker, box and facing line there. An imported area's own
  objects have it too.
- `add_things` and `edit_thing` take `raise_m`, and `inspect_region` says it.

## 0.31.1

- Draw > Wall: **Palisade**, round logs sharpened to a point and set side by side, among the fences. It can be up to 3 m high and
  starts at 2.6 m. `draw_wall` has it as `palisade`.
- Draw > Wall: a **Stockade** gate, two leaves of sharpened logs 2.4 m high and 3.7 m wide, for a palisade. The module's
  `doortypes.2da` needs a row for it, which the handbook names. `draw_wall` has it as the `stockade` gate.

## 0.31.0

- Draw > Stream: **Flows from its first point**, under **Step down slopes**, makes the water start where you began drawing and only
  run down from there; where the ground rises again it runs on level, cut through the rise as a canal. Off by default: the water
  still flows whichever way cuts less ground. The stream keeps the setting. When that canal cuts deeper
  than 6 m, the status line says how deep.
- A cave mouth's rock (its arch, its cut walls and the rock round it) can be picked in the Entrance panel: a **Rock** row under
  **Textures** for every natural kind. The arch is a model the brush can't paint, so this is how to change it.
- Things: **Size** in the properties of a creature, door or placeable draws it smaller or larger, from 0.1 to 5 times, in the view
  and in the game. It changes only the look: it still blocks and walks at its own size.
- Things: an imported area's own creatures, doors and placeables have **Size**, and its placeables **Tip forwards** and **Lean
  sideways**, in their properties. The view draws them so, and the export writes only what differs from the area's own.
- Paint's Ground cover has **Dandelions**: toothed leaves low on the ground and one to five yellow heads on bare stems.
- A library texture that carries its own ground cover sets the Ground cover row when you choose it; choosing another gives back
  what the row had, unless you changed it in between.
- `add_things` and `edit_thing` take `scale`.
- Select: the outline of a selected tree hugs it. It was a box twice as wide, and with the camera close a long sliver across the view;
  a click beside a tree no longer picks it.
- An aged building no longer vanishes when it was aged while the engine was away (stopped or restarting): it shows as new
  until the engine answers again, then aged, with no reload.

## 0.30.1

- Weeds along a wall look right in the view with the engine's new small modelled plants.

## 0.30.0

- Place and Select: **Age and growth** wears any baked object, a building or a headstone, with **Wear**, **Moss** and **Ivy**, and makes it
  **Ruined**, **Abandoned** or **Burnt out**. **Reshuffle** ages it another way.
- `age_objects` does the same for an AI, and `place_objects` takes `age`.
- The AI's pictures (`look_around`, `review_area`) draw the creatures, doors and placeables placed in the area, name those they can't,
  and wait for walls and bridges. A picture taken right after a wall was built used to miss it.
- `review_area` also takes pictures of entrances, walls and hedges, and in a cave of its halls. It took a cave's from inside the rock.
- The AI's pictures are taken from the height it asked for. Looking level or uphill, the camera was lifted, in a cave above its
  ceiling; over deep water it stood on the bed.
- The AI's pictures (`look_around`, `review_area`) no longer tint ground too steep to walk red, so cliffs look as they do in the game.
- Draw > Bridge: **Age and growth**, the sliders a building has. **Wear** takes boards or slats out of the deck, rails off a wooden
  bridge and stones off a stone one's parapets; **Moss** and **Ivy** grow over it. `draw_bridge` takes `age` too.
- `draw_bridge` with `id` keeps a bridge's turned deck texture and its footsteps.
- Place: a **building** button with 47 whole buildings (cottages, farms, inns, towers, temples, windmills, tents), cut from the tiles
  of your own game. They are baked into the terrain, never placeables. `list_placeables` finds them and `place_objects` places
  them.
- **File → Resize canvas…** adds tiles to any side of a canvas, or takes them off. What is on the canvas stays where it is on the
  ground, and new room carries on from the ground at the edge. A side can't be taken in through a piece; for anything else that
  would be cut off, the editor says what goes and asks first. It needs an engine with `/api/canvas-resize`.
- Bridges, walls, fences and hedges on a canvas are kept when it is saved, and go with an area made into one. They were gone when the
  canvas was opened again.
- Cutting a canvas lists the bridges and walls that change piece.
- A stream, road or cliff drawn by a cave mouth goes over the ground as it is there now. Where the ground round the mouth had been
  reshaped since the mouth was cut, it was planned over the old ground, and a stream could be refused for a pit no longer there.
- The 3D view and the AI's pictures draw a cave's ceiling as low as the export builds it, under the rock's black tops. They showed as
  a black gap between the walls and the ceiling; the game had none.
- The 3D view draws a cave's hood as the export builds it: its top runs on over the carve's cut faces into the hill behind and
  beside it, where it stopped at its rock with the cut open behind it, and it stays under low ground beside it (landscaper #440,
  #482).
- **Area → Roof height…** makes a cave's or an interior's roof 3 to 20 m high, at any time: the rock goes with it, and what you dug,
  painted and placed stays. **New area** asks for it too, and Claude has `set_roof`. The camera sees as much of the floor as before.
- **Ceiling height** says so when the roof is lower than it, and no longer draws the rock tops as grey ground then.
- A geomorph saved into a set from a cave at another height joins the set's others at their floor and roof.
- A cliff drawn on past the area's edge comes out whole. Where its line crossed the edge, thin fins of ground up to 10 m long stood out
  in front of the wall, and past the edge too.
- Select: **Picks: Ground heights** makes Box, Circle and Lasso pick a patch of the ground. **Copy** keeps its heights, also
  while another area opens, and **Paste** shows the ground as it would be under the pointer, turned a quarter turn with `Q` and
  `E`, mirrored, either its shape at the new spot's level (**Keep the shape**) or its heights **Exactly**, faded in over a soft
  edge; a click puts it down as one change, and the trees and placeables on it follow the ground.
- Pieces: **Alt+drag** a cut to move only the clicked piece's edge and the pieces directly across from it, not every piece along
  the line. A piece across that is wider moves its whole edge; a gap may open, and a move that would make pieces overlap is
  refused. With Alt held, the map tints the pieces that would move.
- **Draw:** what you draw stays at the top of the panel as its settings scroll, as tiles with icons. A wall's gates are tiles too, its
  wear, moss, soil, weeds and brightness have sliders beside their numbers, and **Apply** stands out from **Cancel**.
- **Draw:** a road's textures follow its settings, without the empty space there was between them.
- **Paint:** **Brush** or **Fill a shape**, and **One texture** or **Mix**, are tiles at the top of the panel, which stay there as the
  textures scroll. Picking, replacing and adding textures are plain buttons under them, and **Turn** and **Mirror** share a line.
- **Paint and Draw:** the texture search stays in view as the list scrolls, with a list beside it that shows one kind of texture or
  those already in the area. **One texture** shows the texture you paint with. Clicking the lit tile in Draw goes back up to its settings.
- **Fill** puts embers over a campfire or brazier added in Things too, not only over those of Place.
- A stream with a cave cut into its bed or its fall can still be changed, moved and removed: the cave is carved again over it. It was
  refused as ground changed by hand. Water the cave parts keeps both its parts.
- Shift-click with the Entrance tool puts back the ground an entrance was cut from, its paint and its water, as the AI's
  `remove_entrance` does. It left the hole behind.
- The rock over a cave's mouth no longer pokes through the waterfall it is behind. The engine of the same version builds it so in the
  game.
- A narrow waterfall's sides no longer show a pale band in the 3D view.
- A stream's waterfall keeps its whole width when a cave is cut behind it: it lands on the ground before the mouth. The part over the
  dry floor used to go missing. The engine of the same version draws it so in the game.
- A cave mouth cut behind a stream's waterfall leaves the whole fall as it was: it comes down in one sheet in front of the mouth,
  thrown clear of the rock over it. Half of it used to vanish, and the rest broke over a ledge half way down. The mouth then has no
  water of its own. The engine of the same version builds it so in the game.
- The roof of a cave cut into a cliff is the cliff's own top and face, where it bulged up over the ground on the cliff.
- **Share live** marks where each of the others works, with their name on the ground they last changed. **Follow**, beside a name
  in the status bar, takes the camera along with them, an AI too, until you move the view.
- **Draw > Wall:** a gate follows the slope it stands on. The status line asks for flatter ground only where it is steeper than 20 degrees.
- **Paint:** Ground cover grows pebbles, grass, weeds, flowers or a mix of them out of the ground where you paint, as thick as you set
  it, with the texture or alone. It is part of the ground in the game, not placeables. The AI's `stroke` and `fill_shape` take it
  too.
- The 3D view no longer draws dark and bright specks along the edges between ground textures.
- **Hover:** the pointer shows what a click would do in Draw, Entrance, Place and Things: open, take hold, move, add a point, or can't
  go here. A gate, a door or an entrance lights the place it would go in yellow before you click, or red where it doesn't fit.
- **Doors:** a door goes into the doorway of an imported area's building, or onto a room's wall, facing the right way; dragged beside
  one, it goes in. A door with no model shows as a box along its facing, not across it.
- The brush's ring no longer shows with tools that have no brush.
- **Draw > Wall has a wrought iron fence**, which rusts as it wears, painted black or white if you like, and may stand on a low stone
  wall.
- **Ivy %** grows ivy up any wall or fence. The AI's `draw_wall` tool can do all of it too.
- **Draw:** a stream that steps down out of a lake or a pond starts at that water's level. Its first part was set by the ground alone, lower
  than the lake, whose water then ran over the first step: the stream was refused. The AI's `draw_stream` with `water_depth` too.
- **Clear day and Dark night have Layonara's own skies:** photographed clouds by day, and sharp stars by night. The engine
  fetches them by itself the first time it starts; until then, or with an older engine, the looks pick the skies they did.
  Areas keep the sky they have until you pick a look again.
- The low-sun looks (Dusk, Dawn, Golden haze) get the same stars by night, where Preset skies isn't installed.
- **MCP:** an AI that leaves an area always leaves it. A dropped connection could keep it in the list of people for a while, and
  `new_area` then refused to replace the area.
- Ambience: **Fill** spreads falling leaves over a big tree's crown, one for each 4 by 4 m of it, in place of one near its trunk.
  The brush puts leaves only under a tree's crown, and the view drifts them on the area's wind (**Area settings**, **Wind**).
- `new_area` with `replace` can start an area over while people are in it: it asks them in the chat, and once a person says yes
  everyone in the session gets the new area. It was refused until they had all left.
- A look changed by hand remembers which one it was: `set_look` and `list_looks` give it as `started_from`, where they only said
  `custom`.
- **The Dusk look is a natural warm evening:** a low sun, soft shade and a thin warm haze, in place of orange light
  under a heavy pink-brown haze. With an engine that has the Landscaper's own evening sky, it has that sky by day too, with no sky pack.
  Areas that have the look keep their colours until you pick it again.
- `set_look` and `list_looks` say what the sky will be in the game, hour by hour, and when it doesn't go with the light. An AI asked
  for a warm evening used to get evening light under a plain blue sky, unsaid.
- An AI that places birds or mist is told why they count no particles: the game draws them otherwise, and they do show.
- An AI in a live session can place particles and birds: `fill_ambience` puts them where the area calls for them, `place_ambience`
  puts them at points, `clear_ambience` takes them away. Its pictures show them, as the editor's view does.
- An AI may give `inspect_region` and `view_map` a rectangle's corners as they are, `{ x0, y0, x1, y1 }`, not only inside `region`.
- **An AI that comes back to an area hears what was said there while it was away.** Each area has its own chat, and messages written
  in one while the AI worked in another were lost. Its tools now say which area it hears.
- **Creatures an AI adds have the look it picked.** `add_things` takes `fields`, so the looks `list_blueprints` offers can be placed,
  and pictures (the AI's and the editor's) show a creature in its own look, no longer its blueprint's.
- Names an AI gives to creatures and other things reach the game. They were kept in the editor only.
- An AI in a live session can cut a whole descent with `draw_descent`: halls one below the other, joined by walkable ramps, as the
  Descent tool cuts them. It takes as many floors as the box holds and says where each hall is and how deep.
- An AI that names a texture the library doesn't have is told so. Before, the ground was painted grey and the export failed.
- An AI is told which flames, smoke and glows its pictures leave out, and which of them the game won't show either because the object
  is baked into the ground.
- An AI in a live session can cut entrances with `draw_entrance`: every kind of the Entrance tool, changed or moved later, and linked
  to another area's door. It says the door's tag, whether the link can work, whether a player can get to its mouth, and where near by
  one fits when it is refused. `remove_entrance` takes one out and puts the ground back.
- The AI's map marks entrances, and its pictures show their doorways as the game does, without the editor's orange mark.
- An AI in a live session can export the area with `export_area`, once a person in the chat has asked for it or said yes. It reads
  the chat itself, asks there when nobody has, and never publishes. A yes covers every area it names, for half an hour.
- An AI's path check (`check_paths`) knows the area's drawn walls and bridges. They were left out, so it could call a way clear
  that a wall blocks. It also names each gate that can't be used, and the walkable ground no way leads to.
  It says why a route stops and at which tile, and that every gate can be used when it can.
- An AI is told when something it places in a cave or an interior ends up inside the rock or on the wall's face, and where the nearest
  floor is. `review_area` lists what stands there already.
- An AI in a live session can light the tiles with `paint_lights`, as the Light tool does: one of its looks or two colours by name,
  on the tiles it points at, in a rectangle, or everywhere.
- An AI that draws a road, cliff, coast, lake, forest edge or waterfall is told its id, so it can change or remove it without asking
  for all the area's.
- An AI in a live session can set an area's light, sky, fog, water, grass, weather, music and ambient sound by name, all in one undo
  step, with `set_look`. `list_looks` says which looks and skies there are, and finds music and sounds by a word.
- The AI's pictures wait for the sky. The first pictures under a new sky showed the fog's plain colour in its place.
- An AI's `view_map` shows walls, fences and hedges with their gates, and bridges. It left them all out.
- An AI in a live session can make a new area: `new_area` takes any of New area's starts, a size, a start height and a module, and
  the AI is in the area at once. An area with that name is replaced only when it is asked to, and never while someone is in it.
  A cave's or interior's height is its floor's. A dig that opens nothing, up at the rock's top, says so.
- An AI that takes away objects or things is told which of the ids aren't there. It used to hear that all went.
- An AI can start a coast past the area's edge, as it can a road, and point `look_around` out past the edge.
- An AI's `ramp` says where a player would be stopped on it, and why: too steep, too narrow up a cliff, or ending below the ground it
  was to reach. It used to report every ramp as done.
- An AI's review of an area is quicker: the path check, the game's check and the pictures are made at the same time.
- An AI's review of an area names the gates nobody can walk through and the ground nobody can reach, as its path check does.
- An AI sees how big a thing is before it places it: `list_placeables`, and `list_blueprints` for placeables and doors, give sizes in
  metres.
- An AI can cut a stream with `water_depth`: its levels are worked out from the ground and step down it, as Draw's **Step down slopes**
  does. It had to guess each level.
- An AI's `draw_stream` answers with the stream's water levels, and with the stretches that hold no water. It used to say nothing of them.
- An AI's stream can start or end past the area's edge, as its road can.
- **Fill** with water mist no longer misses a small pool: each still pool 4 m wide or more gets some.
- The view draws water mist and ground fog as the game does, in drifting sheets, not round puffs.
  They no longer count towards the particles alive, as they are none.
- The 3D view shows the flames, smoke and glows of placeables, doors and objects not baked into the ground, and the star the game
  draws at a lamp: a torch looks lit. What the game leaves dark is dark here: an object baked in, or a torch its blueprint starts
  unlit.
- An AI's `look_around` and `review_area` pictures show them too.
- Draw, Wall: three more styles. Zigzag rail is split rails stacked crosswise with no posts, Buck and rail is poles on crossed legs,
  and Dead hedge is cut branches between stakes. `draw_wall` has them as `zigzag`, `buck` and `deadhedge`.
- The water over a cave mouth set **Behind a waterfall** falls as one sheet with an even foot. Where rock stood out beside the mouth,
  its lines ran down up to 1.5 m apart and tore its lower edge into rags with holes.
- The view draws the water over a cave mouth behind a waterfall as the game does, streaked and soft at its sides. It was a flat,
  square-edged sheet.
- **Paint → Add your own…** adds textures of your own to paint with: from your module's haks, picked by thumbnail, or from picture
  files (PNG, TGA, DDS, JPG, WebP), dropped or chosen. A normal map named `<name>_n` goes with its picture. Those you added can be
  removed there too.
  A regular pattern, as tiles, bricks or planks, can be ticked as one: its lines then stay straight.
- **Things > Starts** sets the state a placeable starts in: on, off, open or closed. **On** lights a torch or lantern its blueprint
  leaves unlit, in the 3D view as in the game, and turns off Static, which would keep it dark. It needs the engine of the same
  release.
- Refilling the ground past the area's edge (`refill_band`, a rebuilt import) no longer paints loops of rock and road on the grass. A
  cliff's rock goes only where the ground past the edge is steep, a lake's bed only under water, and a road or stream that meets the
  edge runs straight on.
- The AI's `draw_road` and `draw_stream` say where the edit left a road a player can't walk along, and why (`stops_players`): deep water
  across it, say, or ground too steep.
- Scatter: a **Creatures** mode strews placed creatures from the creature list (blueprints and looks) along a stroke, each facing
  its own way, on walkable dry ground only, up to 1 per 100 m² (0.2 by default) and 20 a stroke, as each is a creature with its
  own AI in the game. Shift-drag erases only creatures. One undo step a stroke, in a live session too.
- `scatter` takes `creatures` (and `creature_density`) in place of `models` to do the same for an AI.
- **Scatter** and **Draw > Forest edge** place trees on an imported area's tiles that still have a fixed part, such as rocks or a
  building. They kept their spacing from the tile's middle, so at a low density nothing came (landscaper #479).
- Scatter: a brush preset saved in Scatter keeps the whole panel, the models and their shares, **Density**, **Smallest**,
  **Largest**, **Lean up to** and the two tick boxes, and loading it shows its models picked in the panel (landscaper #510).
  Presets saved before keep their size and strength.
- Scatter: **Density** goes down to 0.1 per 100 m², in tenths below 1, and says how far apart it keeps them: a large brush held
  down filled sparse trees or ferns far too densely at 1 (landscaper #511). `scatter` takes `density` down to 0.1 too.
- You are listed once in a live session. Pressing Share as the page joined by itself listed you twice, and the second you stayed until
  the page was closed, for Follow to pick.
- The editor tells the engine it is still there, so someone whose computer went to sleep or lost its network leaves the list (with an
  engine that has `/api/session/here`).
- A cliff redrawn, moved, removed or undone over ground that was smoothed or shaped since takes all of its height away again. It
  left its lift in that ground: each redraw piled up on the last, into towers, and undo didn't bring them down.
- A stream with water cut from a lake whose shore slopes up from it starts at the lake's level and steps down past its rim. It
  took the shallows for a gap in the rim and started lower, and the lake ran out down it.
- `draw_stream` refuses a stream out of a lake that nothing would hold back, and says where a sill does; when a cut lets other water
  out, it says so.
- `edit_by_rule`'s `replace` with no conditions repaints the band past the edge too, as it said.
- `inspect_region` takes boxes under 5 m, or one point, as they are; it answered for the ground round them.
- `review_area` looks at a walled ring from inside it, and doesn't count a cave's solid rock as bare land. `look_around` can stand in
  the scenery past the edge. `ramp`, `draw_cliff`, `stroke` and `new_area` say their limits.
- Soft paint edges stay soft from afar. Past some 30 m each drew as an even strip of half and half with a hard line on both sides.
- A coast or a stream with a texture paints its bed past the area's edge too, as far as its water goes on. The sea bed changed colour
  in a straight line at the edge. In the editor a deep sea no longer turns pale over its last metres.
- A stream whose parts are given their water levels by hand, in Draw or by an AI, cuts its bed through a rise in the ground between two
  steps. It took any rise higher than the bed is deep for a cliff, and left a dry, pebbled ledge with the water stopped at it.
- The AI's `draw_stream` says where a stream's water falls out over its bank and where it lands (`spills`), as past a bend above a
  lower part. It cut such a stream without a word.
- Place: **Tip** and **Lean** tilt the selected object about its foot, baked or placeable, and a leaning one sinks enough to keep
  its base in the ground. Things has the same for its placeables.
- Scatter: **Lean up to** leans what it scatters, each its own way, for old gravestones, posts and wind-bent trees.
- `place_objects`, `add_things` and `edit_thing` take `tilt_deg`, and `scatter` takes `lean_deg`.
- While sharing, a waterfall or a forest edge can be undone in an area with a big coast or long streams.
  So can a brush stroke over a sea bed, and paint over a road. All were refused as too big.
- Draw, Wall: choose what a wall, fence or hedge is made of. There are six ready-made looks for each, such as slate, sandstone, dark
  or silver timber, and an autumn or duller hedge, shown as pictures. Other picks any texture of the game's or a hak's; for a hedge
  it offers only those with see-through gaps. Bright % makes it darker or lighter.
- `draw_wall` takes `look`, `textures` and `brightness`, and `find_game_textures` takes `cut_out`.
- A road, a stream or anything else drawn, moved or removed beside water that already couldn't stay in its bed (the ground beside it
  lowered by hand, say) is no longer refused for it. One such place locked every curve round it.
- A stream, lake or coast refused because its water would spill now says where, how high the ground is there, and the level that would hold.
- Scenery past the edge that lies low on the sea's side of a coast is sea. After **Refill**, it could refuse the coast, and every
  stream drawn near it, until the coast was drawn again.

## 0.29.0

- A cave behind a waterfall: its water runs down the face of the rock beside the mouth, where its sides fell through that rock,
  so the sheet seemed to drop inside the rock framing the mouth (#442).
- **Things:** creatures stand on the map as their models, dressed as the game shows them, instead of a cone, where the team
  server can bake them (a cone until then, and without one). A selected creature has its picture in the panel. An original
  or a toolset object standing on a dock, a bridge or an upper floor is drawn there, not on the ground under it.
- **Draw > Wall** builds dry-stone field walls: click along the line and press Enter, or click the first point to close a ring.
  Coursed (squared stones under a coping) or rough (weathered rubble, as in the Yorkshire Dales), 0.6 to 1.8 m high. They
  follow the ground when you shape it. Click a wall to move it, bend it or change it. From ajh-finux's fork.
- Assistants can draw, change and remove walls with `draw_wall` and `remove_wall`.
- The view draws a fall from its lip, as the export now does: from a deep pool it started on the bed rising to the lip, inside the
  pool. Its sides keep within the water it comes from and the water it lands in, where they stood out over the banks.
- **Draw > Wall** builds fences and hedges too: pick **Post and rail**, **Picket**, **Wattle** or **Clipped hedge** as its Style. They
  bend, turn corners, close in a ring and take gates as walls do, wear as they age, and end against a stone wall they are drawn
  into. A hedge can be up to 2.5 m high.
- Assistants can build them with `draw_wall` (`style`).
- Paint's **Pick the mix** (Shift+I): a click on the ground makes the textures under the brush the mix, each weighed by how
  much of that ground it covers, so mixed ground can be painted again as it is (nwn-landscaper#455).
- **Draw > Stream** with **Water** steps down a slope by itself: it splits into sections, each with its own water level close
  under its ground, and the water falls from one to the next, where before the whole stream was cut down to its lowest point as
  one deep trench. Over ground that falls less than about a metre it stays one level, as before. The steps are ordinary
  sections: click the stream to move or change them. Untick **Step down slopes** for one level. A saved stream stays as it is
  until you open it and tick that ([nwn-landscaper#452](https://github.com/plenarius/nwn-landscaper/issues/452)).
- **Draw > Wall** makes corners: tick **Corners at its points** for a square garden, or click one point and **Corner**.
- A wall whose end you put on another joins it in a T, and walls that cross are joined too. Move a wall and the ends joined to it
  go with it.
- Assistants can do both with `draw_wall` (`corners`, and ends put on another wall).
- **Draw > Wall** has **Soil %** and **Weeds %**: dark soil along the foot of a wall, fence or hedge, and grass, nettles, ferns and a
  few flowers growing there. Both are ajh's ideas.
- Assistants can set them with `draw_wall` (`soil`, `weeds`).
- **Draw > Wall** has gates: click a wall, pick **Field**, **Garden**, **Iron** or **Gap**, and click the wall where it goes. Drag a
  gate along the wall, open it the other way, change its kind or delete it. They are the game's own gates, between stone posts, and
  stay locked or scripted as the toolset leaves them. The kinds are ajh-finux's.
- **Check paths** marks a gate the game's pathfinding misses, by its number, so you can slide it along.
- Assistants can give a wall gates with `draw_wall`.
- **Draw > Wall** has **Wear %** and **Moss %**: an old wall slumps, loses coping stones and has fallen ones at its foot, and moss
  grows on it in patches. The editor shows both as the game draws them. Both are ajh's ideas.
- Assistants can do both with `draw_wall` (`wear`, `moss`).

## 0.28.2

- A cave clicked on a wall, or less than 6 m before it, is cut at the wall's foot with its floor the ground there (0.2 m over the water
  at a pool, with no earth ramp out into it). It is never moved into the wall or out of it to fit a tile: it slides along the
  wall up to 1 m to keep the cave in one tile, then makes it shallower (down to 2 m, and says so), and where neither is enough
  the editor places nothing and marks where along the wall it fits (#436).
- A waterfall drawn over a cave runs over its hood and lands in front of the mouth, not down inside the cave (#436).

## 0.28.1

- **No change to the editor.** The engine's 0.28.1 sends a team server's reports to the team.

## 0.28.0

- The Entrance tool has kinds: a cave mouth (with Crawl, Person, Wagon and Maw sizes), a choked cave, a great carved gate, a
  mine adit, a barrow, a stairwell down, a sinkhole, a sea cave and a cave behind a waterfall. Width, height, depth, closure
  (open, a door of wood, iron or stone, a great double door, a portcullis, bars, rubble, vines, a waterfall), approach,
  dressing, each built part's texture (the Bridge tool's picker) and the floor's footsteps are fields in its panel. Click an
  entrance to open it: a change applies at once and carves it again, one Ctrl+Z each, shared in a live session.
- The map marks an entrance whose door the game can't walk to. A new entrance's ramp is at least 2.4 m wide with walkable
  sides, a barrow's mound is walkable all over, a stair down's treads are shorter so it fits in a tile with its room, and a
  sinkhole is 6 m across, its floor one slope from the far rim down to its mouth, the whole of it in one tile, so the game
  can walk to each. An entrance's stock pieces stand on the ground where they are.
- A gate's carve keeps level ground across its whole carved face and a sample behind it, and lets the ground beside its
  steps fall with them (and 1.5 m past the face's ends), so no slope of the hill stands in front of the face; a stairwell's
  landing reaches under its walls; a sinkhole's pit reaches its mouth (no straight notch walls in it), the slope down it
  painted earth (walked) and its wall and a sample round its rim rock; a maw's walls are painted rock.
- A stairwell's ground runs under its treads as one even slope, so it no longer shows over them, and slopes down beside the
  stair's head so the game still walks into it. A sinkhole is a ragged pit whose wall drops upright all round, its floor a
  slope from a cut through the far rim down to the mouth, with no rock rim round its mouth's room and no rope unless one is
  asked for. A gate's face has dressed-stone wing walls past its ends; a waterfall's water pours over a rock lip.
- A crawl hole carved into a steep slope can be walked into: its ramp's sides slope down to the ground beside it, and the
  outcrop's rock keeps off the tile's edge beside it. The ground beside a gate's steps slopes to the ground past it instead
  of ending in a cliff a route round the gate couldn't get past. The 3D view draws a sinkhole's roof as the ground round it,
  in its paint and its light, as the game does, not as a plain grass slab.
- A new sinkhole and stairwell are smaller and sit in a corner of their tile, leaving a clear lane beside them and past their
  end for routes across it: a sinkhole's mouth 2.5 by 1.9 m, its pit 1.4 times the mouth's width across (about 3.5 m) and
  3 m deep, and a stairwell 1.6 by 1.8 m, eight steps down. A stairwell has no rock rim round its room. The 3D view darkens a
  sinkhole's pit, its wall and its rim's rock as the game does, the slope down it darker the deeper it goes. Needs the engine
  with the same sizes.
- The 3D view draws a stairwell's stone roof, its coping and the stone head over its door as the game does, its roof lit
  behind a shut door. Needs the engine with the same.
- A new sinkhole's way down starts 2.5 m in from its tile's edge, where the tile has room, not at the edge: routes across
  its tile cost the game's pathfinding less than half as much, and none fails.

## 0.27.2

- On a team server, **File, Hand over…** gives the area open to another builder of the team, to finish and publish as theirs:
  pick them, see what moves (its export, import, hak and module, and the assignment it needs), and confirm. Its owner can,
  and an admin for anyone's area, also from their read-only view of another workspace
  ([handbook](https://github.com/plenarius/nwn-landscaper/blob/master/docs/handbook/publish.md#working-as-a-team)).

## 0.27.1

- **Graphics:** Help names the graphics the 3D view draws with. When that is software rendering (the processor drawing in the
  graphics card's place: slow, and the CPU busy), a notice over the view says so once, with what to do: update the graphics
  drivers, and on a laptop with two graphics chips set the app or browser to High performance in Windows' Graphics settings.
  The view now asks for the faster of two graphics chips where the browser lets it choose.
- **Help:** where the top bar wraps Help to its left end, its menu opens from there instead of off the page.
- **Things:** the objects placed in the toolset that the next export keeps are drawn too, so they aren't built over or
  missed. A click on one names it; it is moved and edited in the toolset.

## 0.27.0

- **Things:** a thing placed from a blueprint shows the blueprint's own value in grey in each box it doesn't change: its
  scripts, conversation and numbers. A script's button opens the blueprint's script. A box with a value of the thing's own has
  **Use the blueprint's** beside it, which takes that value out. The empty boxes read as "no scripts", though the export
  writes the blueprint's.

## 0.26.0

- **Select**: right-click an entry in **In the area** for the menu a right-click on it in the view opens: Properties, Delete,
  Focus, the same model or type, its group.
- Collapse the left tool sidebar to icons for more map space. Select and Draw stay at the top in both modes.
- Brush options stays below the map, even when the tool sidebar is collapsed, and makes way for the map in Select and Draw,
  which have no brush.
- Set the size of the editor controls and its text separately under Help → Appearance.
- **Draw**: Apply and Cancel stay at the foot of the panel, so a builder who scrolls down the textures to pick one no longer
  scrolls back up to apply.
- **Publish** says first what goes and where, in one line. Updates to the shared files every Landscaper area uses are one
  highlighted line, and the files already in the haks and not sent again are a quiet line of counts.
- **Things**: a placed sound has **Play** in its properties, to hear it as the game plays it. The Show menu's toggle is now
  **Sound previews**, as the editor plays sound only when you press Play.
- A placed object's **Tag** says at once that it can't have spaces (the game's scripts find the object by it) and offers one
  that would do, instead of the export refusing it later.
- `view_map` gives the exact map coordinates for a pixel and can pin a view to the same live map revision.
- `view_map` waits a moment for live edits to settle before it answers, instead of refusing while they come in.

## 0.25.0

- Publish's button is **Send for review** (it was **Open the pull requests**), and its messages no longer say pull requests: a
  review service may make drafts instead, and the dialog lists whatever it made.

## 0.24.0

- The Export dialog has a **Cave ceiling** row for a cave with a roof: on or off, how deep its domes and hollows go (relief,
  0 to 4 m, 2 by default) and up to three library textures it blends (empty: the walls' rock and rocks like it). The 3D view
  draws the deeper ceiling as the export builds it, in its first texture.

## 0.23.0

- **A cave's floor no longer stops in a hard line at an open edge.** A cave or an interior now has a band too, and its export
  sends it: where a passage or a lake is dug out to the edge, the floor and water run on past it in the game under the
  ceiling, fading to black, and rock that stands to the edge stays black there. Until you shape it, the band follows the edge
  as you dig. The export dialog offers **Scenery past the edge** for caves too, built by default
  ([Export](https://github.com/plenarius/nwn-landscaper/blob/master/docs/handbook/export.md#scenery-past-the-edge)).
- **The 3D view draws a cave's ceiling**, as the game does since landscaper's ceiling: rock at the roof over the open floor and
  water, with the same swell and dips and 2.5 m clear of floor and water, on over the band. Its faces look down only, so the
  usual camera above the roof sees through it to the cave; lowered into the cave, it sees rock overhead
  ([Caves](https://github.com/plenarius/nwn-landscaper/blob/master/docs/handbook/caves.md#the-ceiling)).
- The Export dialog has a short swimmers' row beside deep water's surface row: walked water over a bed 0.6 to 1.2 m deep takes
  it, so a module's swimming can let tall creatures wade where short ones swim. A team server's
  `LANDSCAPER_DEEP_WATER_SHORT_SURFACE` fills it in. Walkability shows that water red when the module doesn't walk the row, and
  the note under deep water names both rows. Empty, the export is the same as before.

## 0.22.0

- **The camera no longer slows to a crawl after a while.** Zooming and panning used to leave the point the view turns round
  and zooms toward wherever it drifted, up in the air or deep under the ground, until it sat a metre from the camera: the
  wheel, a middle-drag and a right-drag then barely moved the view, and only a reload helped. Each turn, move and zoom now
  starts from the ground at the middle of the view, so the wheel zooms toward what you look at and a drag moves the ground
  under the pointer by about as much as the pointer moves, however long the session. A right-click whose release a menu took
  (the Select tool's) or a drag let go outside the window no longer leaves the view ignoring the wheel and every press after
  it, or turning as the pointer moves with no button held
  ([Getting started](https://github.com/plenarius/nwn-landscaper/blob/master/docs/handbook/getting-started.md#move-around)).
- **Undo while sharing live keeps a stream's dry bed as it was.** A stream drawn before dry beds kept walkable ground
  walkable, removed or changed and put back by a live undo too big to send as a change, came back with the newer dry bed.
  Ground changed by hand where two streams overlap is now the builder's in both, so taking the top one away never lays the
  lower one's height back over it.
- **A coast's sea goes on to the edge, and a coast or a lake may be as large as the area.** A coast's **Width** is now
  where its floor reaches full depth, not where the sea stops: past it the sea holds that depth on out to the area's
  edge (and on a canvas to the canvas's), stopping only at other water, a chasm or the line's rounded ends, inside the
  area and past its edge alike, so it no longer ends in a wall out at sea. Its rounded ends rise smoothly all the way
  out. A coast saved before keeps the bed it was cut with until it is changed. Draw > Coast no longer says a coast is
  too long or wide when it runs from one side of the area to the other, or winds: a coast or a lake may cut as much of
  the area as it holds (a stream keeps its own limit). Undo works for one while sharing live however large it is, and
  keeps what others changed since. Large beds are saved packed, so an area or canvas with one stays small enough to
  save, and drawing, saving and opening one is much faster; while a point of a big one is dragged, its dots are a rough
  look that keeps up, and the exact plan follows when it is let go. A stream drawn over a lake or a coast's sea no
  longer leaves the ground under it marked as changed by hand after the next edit, which kept a step there when the
  coast or lake was changed later. Saving one that large needs an engine that takes an area of up to 32 MB and a canvas
  save of up to 72 MB ([nwn-landscaper#384](https://github.com/plenarius/nwn-landscaper/pull/384)).
- A wide object, such as a rock formation an import keeps from its tiles, follows the ground under its whole foot (its
  outline, not the box round it) when a brush, a Draw curve or another height edit moves it, not the ground under its middle
  alone. Ground raised unevenly under one no longer leaves part of it hanging over a gap: it rises by as little as the ground
  under it did, and sinks into the ground that rose more. Ground lowered under one side doesn't bury it: it goes down no further
  than the ground under its middle did. A brush that moves the ground waits a moment for the models standing on it when they
  are still loading. The AI in a live session moves them the same way, and every editor ends with the same heights
  ([Shaping the ground](https://github.com/plenarius/nwn-landscaper/blob/master/docs/handbook/terrain.md)).

## 0.21.0

- **Back from the toolset.** Importing an area the Landscaper exported opens your editable area, with what the toolset changed
  since merged in, and a note listing it. Where you changed the same thing too, the toolset's is used, and **Keep mine** in the
  note puts yours back; a door deleted in the toolset is listed there too, to bring back. An import runs whatever save is still
  waiting first and holds any change made while it runs, so the area coming back isn't saved over.

## 0.20.5

Not released on its own: it ships in 0.21.0.

- **No change to the editor.** The engine's 0.20.5 fixed a high bridge whose ends lie a metre or so over their banks.

## 0.20.4

- **Walkable shows water the game won't walk.** With deep water exported as walked or swum on a `surfacemat.2da` row the module
  doesn't walk, that water is red under Walkable. Check paths gives each stretch of it one red marker with the routes it stops
  (instead of a marker for every route), names the rows the module walks that look like water, and **Use row** sets Export's
  surface row to the likeliest one; Undo takes it back.
- Area settings: **Play** beside each music and ambient sound choice plays it as the game does, one at a time, until **Stop** or
  the dialog closes. **Sound** in the **Show** menu turns the editor's sound off or on, with its volume beside it, kept in this
  browser. Needs an engine with `/api/area-sound`.
- Select: **In the area**, a list of everything placed in the area on the right of the view: creatures, placeables, doors,
  triggers and transitions, encounters, waypoints, sounds, stores, items, and what Place and Scatter put down, grouped by kind
  with counts, with a filter by name, tag or resref. A row selects what it names and brings the camera round it; what is
  selected in the view is lit in the list. A row's × deletes it. A group's tick is the Show menu's for that kind: it hides or
  shows every row of its group on the map, and nothing else (Place and Scatter's, real placeables too, always show in Select).
  It follows every change, others' in a live session and an imported area's own objects as they arrive, and stays quick with
  thousands of placeables.
- **Show > Trees.** Unticked, the view hides the trees (placed, scattered or planted by a forest edge, and the area's own tree
  placeables) in every tool, to sculpt or paint the ground under a forest: clicks, the Select tool, a saved group's selection
  and Scatter's erase pass them by. The area and its export keep them, and the choice is remembered in this browser.
- **Area settings shows every section.** A field the dialog can't show now says so in its place, keeping the area's value,
  instead of leaving out every section after it (Weather, Music and sound, Look, Local variables); and OK no longer fails on an
  area whose stored settings hold a plain value where a group (weather, music) belongs.
- **Area settings opens at once in a heavy area.** What it needs from the engine is asked when the Area menu opens, both
  questions together, instead of one after the other on the click, each waiting for the view's next frame.
- View: placed objects are drawn in batches, every copy of a model in one draw, shadows too, and the view draws only while
  something changes or moves: a busy imported area with thousands of trees and rocks no longer keeps the editor busy.
- Draw, Bridge: laying or moving a bridge takes away the small plants and objects in its way and anything that reaches into
  its deck, so none comes up through it; Ctrl+Z puts them back.
- Things, Creature: looks the engine finds (a world's birds and beasts with no blueprint) show as "look" in the list, and place
  a creature wearing that look, named after it.
- A compass in the 3D view's lower right corner: its needle points north (y up the area) as the camera turns, and a click
  turns the view to face north. The status line already gives the pointer's position in metres.
- View: an object moved, turned or sized by an edit that changes it in place (a script's or a live session's) moves in the view
  at once, not only at the next full redraw.

## 0.20.3

- Draw, Bridge: **Turn** beside the deck's texture lays its planks the other way, and **Footsteps** picks the sound of feet on
  the deck: its style's, or any of the game's walkable surfaces.
- **A team server's own row for walked deep water.** Where the engine sets `LANDSCAPER_DEEP_WATER_SURFACE`, the Export
  dialog's surface row starts from that row for an area whose deep water was closed until now, rather than 17. A row an area
  with walked deep water already chose is kept. Needs the engine's same release.
- **A stream that already spilled no longer blocks every change.** A stream backed up by other water that couldn't hold it
  (its water past the area's edge running over its banks there, say) refused every road or stream drawn anywhere in the area,
  saying it "couldn't keep its water then". A change that doesn't reach it now goes through, and it keeps its water as it was.

## 0.20.2

- **No change to the editor.** Released with the engine's 0.20.2: a bridge that ramps down to a bank lower than the ground
  under it can be walked across.

## 0.20.1

- **No change to the editor.** Released with the engine's 0.20.1: a narrow bridge over a deep drop can be walked across,
  and an area with a bridge over walkable ground can be published.

## 0.20.0

- **A bridge can bend.** In Draw > Bridge, Shift+click its deck to bend it there and drag the bend where it should go;
  Shift+click a bend to straighten it again. Up to 16 bends, in a smooth curve, and every style follows them. Moving or turning
  the bridge takes its bends along. A bend tighter than the bridge is wide is refused, saying so. The AI bends one too:
  `draw_bridge` takes `via`. Needs the engine's same release.
- **A stone bridge can stand on piers.** In Draw > Bridge, a Stone arch has **Arches** (1 to 8): that many side by side, with
  a pier and its cutwaters between each two, for a long bridge over a river. The AI sets them too: `draw_bridge` takes
  `arches`. Needs the engine's same release.

## 0.19.6

- **A bridge the path check can't cross no longer breaks the export or Live check.** Its warning has no tile, and the map's
  markers read one, so the export of such an area said "Export failed: Cannot read properties of undefined" after building
  and installing it, and Live check stopped. Each kind of warning is now marked by its own label ("Bridge not crossed",
  "Ambience left out", or the kind's name for one this editor doesn't know), and the report counts bridges creatures can't
  walk across apart from winding tiles, with the engine's reason.

## 0.19.5

- **A bridge's parts take the textures you pick.** In Draw > Bridge, **Textures** shows each part of the style (a plank
  bridge's deck and wood, an arch's paving and stone, a rope bridge's slats, rope and posts) with its swatch: click one to pick
  another from thumbnails of the game's and the haks' textures, those the part is likely made of first, or search them by name.
  **×** puts the style's own back; each change is one Ctrl+Z. The AI picks them too: `draw_bridge` takes `textures`, and
  `find_game_textures` finds them by name with each one's colour. Needs the engine's 0.19.5.
- **A bridge can be as narrow as 2 m**, for a rope bridge that takes one creature at a time. A new one is still 4 m, room for
  two to pass.

## 0.19.4

- **An open bridge has a placed model's handles and keys.** In Draw > Bridge, `G` or the arrows move it, `R` or the ring turn
  it round its middle, `Q` and `E` turn it 15 degrees, `S` or the corner box set its width and `H` or the upward arrow its deck
  height, with a number typed for an exact value, Ctrl to snap and Esc to cancel. A rope bridge has no deck height and a kit
  sets its own width. Its model and outline follow the handles, and it is built where you let go, as one Ctrl+Z.

## 0.19.3

- **A rope bridge lies on its banks and hangs from their edges, and its outline sits on its deck.** Draw > Bridge drew a rope
  bridge's outline at the most it could sag, metres under the deck where its ends stand back on the banks. It now fits the rope
  as the engine does: on the straight line between its ends over the banks, sagging between their edges. Needs the 0.19.3
  engine.

## 0.19.2

- **Draw > Bridge takes a bridge by its model.** A click on a high deck seen at an angle opened the bridge whose footprint
  covered the ground behind it, or started a new one; now it opens the bridge under the pointer, and dragging it keeps the
  deck under the pointer. An open bridge's ends are taken where they are drawn, at the deck's height, as well as where its
  ramps meet the ground. Until a bridge's model has come from the engine, the ground under its deck still takes it.
- **Draw > Bridge draws its outline on the deck the engine builds.** The outline of a bridge and its end handles sat at the
  Deck value (or the ground where that was higher), so a deck whose ramps fall short of it, or a kit below its rims, showed
  its outline metres off the model. Now the outlines follow the deck along the bridge, ramps and all, and the ends sit where
  the deck meets the banks.
- **A bridge kit with Deck empty slopes from bank to bank.** Its empty Deck used to be filled in with the higher bank's height,
  so on banks of different heights the deck stood off the lower one. A kit now keeps no deck height when Deck is empty
  (`"deck": null` in the area file), and the engine runs it straight from one bank to the other; a number still keeps it level
  there. Kit bridges laid before keep the height they were saved with: open one, clear Deck and it slopes. Planks and
  arches are as before. Needs an engine that slopes kits.
- **Rope bridges.** **Style** has **Rope**: slats on ropes hung from posts at each bank, sagging in the middle, with rope
  handrails. It hangs from bank to bank, so **Deck** is greyed out for it, and the engine is told where water lies under it so
  it hangs clear. The MCP's `draw_bridge` takes `style: "rope"`. Needs an engine with rope bridges.

## 0.19.1

- **A kit bridge isn't fetched again when the ground under its middle changes.** Its pieces stand on its banks alone, so the
  engine is sent its two end heights, and sculpting or painting under it no longer downloads its whole model again.

## 0.19.0

- **Draw > Bridge.** Drag from one bank to the other to lay a bridge: its **Width** (4 m at least), **Deck** height (level with
  the higher bank when left empty), **Style** (wood planks or a stone arch, in the game's own textures) and **Rails**. The 3D
  view shows it as the engine builds it. Click a bridge to change it, drag it or an end to move it, Delete to take it away;
  each change is one Ctrl+Z and is shared in a live session. A server's bridge kits (three placeables fitted to the span)
  follow the two styles in **Style**. MCP: `draw_bridge` and `remove_bridge`, and `check_paths` says whether each bridge is
  crossed. Needs the engine's bridge models (plenarius/nwn-landscaper, Bridges).
- **Area > Swap tiles** on an imported area: pick a tile, then step through the tiles of its tileset that fit there with Next
  and Back (`]` and `[`), each step one undo. Tiles of a piece of several tiles can't be swapped; in a live session the others
  see the new tile's ground after they reload. Needs nwn-landscaper's tile swap routes.
- **Replace… in the Paint panel**: click the ground and every bit of ground with that texture is repainted with one texture or
  a mix, over the area or inside an outline drawn in Fill a shape, with a soft edge in metres where it meets other textures. One
  undo step. Edits by rule have a `replace` action and a `shape` outline for it, and the MCP tool `edit_by_rule` takes
  `replace` (`from`, `texture`, `fade`).
- **Place: set a selected object's height.** The Selected box has a **Height** field, in metres above the ground under the
  object (below it when negative), and `H` raises or sinks it with the mouse or a typed number, like `G`, `R` and `S`; an
  upward arrow handle does the same. The height stays when the object is moved, turned or sized, or the ground under it
  changes, so a tree that sat too deep can be lifted out. 0 stands it on the ground as before.
- **A stream's water is a depth in its bed**, not a height: Draw > Stream's Water level is now Water depth, up to the bed's
  depth (empty: full). Its level comes from the lowest dry ground along the line, so the bed is cut as a dry bed is there
  and a narrow stream on high ground no longer cuts a trench many metres wide down to a low level. One level still holds a
  stream's water, so on sloping ground its banks rise to the ground up the slope: the panel says how far and how wide, and a
  section's own water level (still a height) steps it down. Opened again, a stream shows its depths worked back from its
  level. Saved areas and the MCP's `draw_stream` keep the level as before. A stream's Width no longer offers less than its
  1.25 m least.
- **Live check skips a check that would ask the same again.** Autosave asks for a path check after every edit, edits the
  check doesn't read too (moving an underlay picture). When the area would be sent byte for byte as last time, within two
  minutes and with no export since, Live shows the last answer instead of asking the engine, whose check of a 20 by 20 area
  takes its cores for 10 to 14 seconds.

## 0.18.0

- **New area from a 3D model.** File > New area from a 3D model takes a diorama of land as a GLB file (an AI model maker's):
  pick its size in tiles, how tall its heights are and how much to smooth them, and the engine answers with the model from
  above, its heights and its colour groups. Give each group a texture (the library's, as the Paint panel lists them, its
  suggestion first) and say what it is, tick roads, water, tree patches and buildings, and Create makes the area with the
  model laid over it as a map. The roads, lakes, river beds with their pools and waterfalls are then drawn with Draw's own
  tools, the tree patches planted as closed forest edges with the trees you pick (Scatter's mix by default), and each
  building marked by a waypoint with a map note: every one is one undo step, and the status line says what was drawn and why
  anything was not. It needs an engine with the GLB import route, and shows only to those who may make areas there. The MCP
  server's `import_model` does the same for an AI in a shared session.
- **Imported boulders are placed as rocks.** New area from a 3D model places the boulders the engine finds as the library's
  loose rocks and boulders wider than tall, each the one nearest its shape and colour, scaled to its width and sunk a little;
  the dialog's Boulders box leaves them out. The MCP server's `import_model` does the same, with `rocks` to name the models.
- **The MCP server's paint fades at its edges by default.** `stroke` paint, `fill_shape`, roads, stream beds, lakes and coasts
  now blend into the ground round them over a metre or more instead of ending along a line, `list_textures` gives each
  texture's colour, and the instructions ask an AI to keep one surface in textures of nearly one colour.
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
- **Alt+wheel sizes the brush** over the view, as `[` and `]` do, by a tenth of its size a notch. The wheel alone still zooms.

## 0.17.0

- **Stones and cobbles with relief in the view.** A texture whose library entry has a normal map (the engine's `normal`, needs
  an engine with normal maps) now lights its stones as the game will: a lit side and a shaded side, from three sides on slopes,
  at the same mean brightness as flat. Where textures meet it follows the export's choice: baked tiles draw flat, blended tiles
  give relief to the paints the export gives normal maps (all of up to four, the two covering most of five or six). The Show
  menu's **Ground relief (normal maps)** turns it off, for a slow machine.

## 0.16.0

- **Murmuration in the Ambience panel.** The engine's new flock kind shows as a dark swirl of points 22 m up, and the brush keeps
  one to a 60 m stretch, since one flock fills a view.
- **Geese in a V, crows and a soaring hawk in the Ambience panel.** The engine's new bird kinds draw as dark points high up; the
  geese and crows take the panel's wind bearing as the way they fly.
- **Streams and lakes in caves.** Draw's Stream and Lake now work in a cave or an interior: the bed and banks are cut into dug
  floor only, so the water stops at the rock walls. A coast is still refused there, as it runs on into land a cave doesn't
  have.

## 0.15.0

- **Shared editing: every browser works an edit out the same, to the last bit.** An edit is applied in each editor of a live
  session, and JavaScript lets each browser compute `Math.sin`, `cos`, `atan`, `atan2`, `exp`, `log`, `pow`, `hypot` and
  `**` its own way, so an editor in Chrome and one in Firefox could drift apart and one be made to load the area again. The
  code an edit runs now uses `js/dmath.js` instead: those functions after fdlibm, from + - * / and square roots alone, which
  every browser computes exactly (to the bit as V8 has them, but `pow`, within a few units in the last place). A test fails
  if that code uses the browser's own again. The plain brush is four times quicker with it, `Math.hypot` being slow.

## 0.14.0

- **Edit by rule:** a `rule` edit paints, raises, lowers or scatters wherever the ground meets conditions (its slope, height,
  or distance from water, cliffs, objects or a texture), fading in at the edges and broken into patches by seeded noise. The
  AI's `edit_by_rule` tool uses it, so grass follows the damp ground and rocks gather at cliff feet instead of following a
  brush. On an imported area it can follow the original tiles' ground (their dirt roads, their beaches) and keeps off what
  they built (docks, decks, paving) and, when painting, their cliff faces, unless told otherwise. A scatter says how many it
  placed and why it skipped the rest. Every editor in a live session works out the same edit, and one
  undo takes it back.
- **AI: `review_area` checks what the game will make of the area.** Besides its pictures, it asks the engine about what
  no picture in the editor shows: a sky row with no model (the game draws only the fog's colour), doors and transitions
  that lead to no tag in the module, and models the engine can't load. These come first in its `problems`.
- **AI in a live session:** it now knows what an import's baked pieces are. `inspect_region` gives each its kind (a tile's
  fixed part along its cliffs, or a tree, plant, rock or structure), its size and textures, and counts them by kind;
  `session_info` counts the whole area's. A brush stroke that would move an import's cliffs (steep ground falling 1.5 m or
  more) is refused, naming the tiles, unless `over_cliffs` says to: moving that ground stretches the cliff and leaves the
  tile's rocks hanging. The server's instructions now say to look in game before the first edit, to keep an area's layout
  when reworking it, to lead paths to its transitions, and to ask about what it can't see.
- **AI in a live session:** `look_around` takes pictures of its copy of the area from cameras it places, as the editor's 3D
  view draws it: from a person's eye height on a path, or from higher up. It uses the machine's GPU when it can, so a picture
  takes a fraction of a second once the first has loaded the area's models, and the AI can look after every change and judge
  the area as someone walking there sees it. It needs Chrome or Chromium installed (or `LANDSCAPER_BROWSER` naming one).
- **AI in a live session:** it now sees an imported area's own objects as the editor shows them, taken out and moved ones as they
  are now. `session_info` counts them by kind and lists the area's transitions (the doors and triggers that lead elsewhere,
  with the tag and the areas they lead to), `inspect_region` lists those in its rectangle, and `view_map` draws them, the
  transitions outlined in yellow. Before, the AI saw none of them, so it couldn't lead a path to an exit.
- **AI rebuild, from its first trial.** Pieces a rebuild keeps (a dock, a ship) keep their height whatever is done to the
  ground under them, and the clearing's rounding leaves their ground alone. The clearing joins an import's water, a body a
  tile, into whole seas, and grows the band past the edge from the new ground near it (`refill_band` does it again when
  the edge is done): its slopes go on and level off and its paint goes on in patches, rather than every detail on the edge
  running out 50 m as a streak, and it is the new land and sea, not the old tiles. The cliff guard lets cleared tiles
  be reshaped. `water_level` and `water_drain` take a point in the water or its id, which stay the same when other water is
  drained. `draw_coast` takes `floor_below_level` for a sea floor under the water rather than under the ground.
  `check_paths` names what is cut off from most of the rest and counts the Landscaper's own waypoints, transitions and
  entrances.
- **AI: rebuild an imported area.** Besides reworking an import, the AI can start it again: `rebuild_brief` reads what the
  area connects to and what it is like, `clear_for_rebuild` clears its tiles' ground and pieces and rounds off their
  terraces, `move_originals` and `remove_originals` place the area's own things in the new landscape (its transitions stay
  on their edges), and `check_paths` runs the export's path check to show every transition and door is still joined.
- **AI: `review_area`.** Before it calls work done, the AI reviews the area as a player would find it: pictures at a
  person's eye on the way to each transition, past each edge and along the roads, and checks its own pictures may not
  show: the band past the edge in streaks, objects floating or sunk into the ground (by their model's size), steep faces
  with no rock on them, ground of one texture with nothing in it, and the path check. Its instructions say to end every
  piece of work with it.
- **The view's waterfall beside a higher bank no longer climbs it.** A curtain stands off the highest rock across its width,
  so where a bank rose beside a stream's step, the sheet's edge was lifted up the bank, metres over the pool it fell from. It
  now stays under its own water, as landscaper's export draws it.
- **A look to match.** An underlay picture can be marked as a look to match: a photo of what the area should feel like,
  not laid on the ground, with a note of what to take from it (Area > Underlay).
- **AI: reference pictures.** `references` shows the AI the area's pictures, the maps with where they lie and the looks with
  their notes; `add_reference` keeps a picture file with the area; `review_area` sets its own views beside the looks.
- **The Underlay panel's Picture row** no longer shows, empty, before the area has two pictures.
- **The view's water no longer hangs in the air at a stream's step.** Where a stream stepped down to lower water, or a body's
  bounds stopped it on lower ground, a piece of the upper surface stood out past the lip, up to a cell wide. It now ends at
  the lip, and the lower water runs on under the step, as landscaper's export draws it.
- **A browser without WebGL 2 says so instead of showing a blank editor.** Firefox with WebGL 2 turned off, or with its
  graphics driver blocked, opened the editor with no tools and an empty view. It now gets the page that explains why and
  how to turn 3D graphics on, which covers Firefox and the browsers built on it as well as Chrome and Brave.

## 0.13.0

- **A stream with water runs on through a levelled road across it, whichever you drew first.** A road drawn over such a
  stream no longer fills its bed as a causeway that dams it: the stream cuts through the road as it did when drawn after
  it, with the same ground, water and paint either way. Tick **Ford the streams it crosses** to wade across instead. A dry
  stream's groove is still crossed flat, and lakes and coasts are unchanged. A road already over a stream in a saved area
  stays until you change either. A causeway made a ford after the stream was drawn over it no longer leaves the grass under
  the road's soft edge in the bed.
- **Murky, Stagnant green and Dark pool water in the view look like the game's:** dark in the look's own colour and nearly
  opaque (Murky slate grey-green, no longer brown), and falls into them take their pool's colour, as the engine now draws them.
- **A narrow stream running diagonally over a cliff falls down it in the view:** where the grid's own ways find no fall
  straight off its lip, the diagonals are tried too, so it no longer shows nothing or two panes falling sideways across it.
  Its sound and spray come with it. None falls diagonally between two samples of a bank standing over the water, and a
  straight edge still falls straight right up to a pond's corner.
- **Draw**: the Road note says to pick its texture or mix from the list below, and a reopened road, stream or other painted
  curve offers **Keep its texture or mix** (untick it to paint it with the one chosen now).
- **Waterfalls.** Water now falls in the view where it spills over a drop into water at least 1 m lower: a pond over a cliff,
  a stream stepping down, a cascade over ledges, its streaks running down as in the game. Draw > **Waterfall** pours one over
  a line you draw on the lip of any drop, down to the ground or a drop you set, with the game's waterfall sound at its foot
  (untick **Sound** for none). A stream's section can hold its water at its own **Water** level: the stream falls there, its
  lip holding the water above. Export's **Waterfall sounds** turns the sounds at every fall's foot off. Needs the engine with
  falling water.
- **Waterfalls in the view look like the game's:** thin grey-cyan water between denser streaks, the ground showing through,
  glassy over the lip and fading out at its open sides, no longer a solid white sheet. Over a diagonal or curving lip the
  sheet falls straight off it, not in panes along the grid crossing at odd angles.
- **Roads across stepped streams.** A ford across a stream's lower section now dips under that section's water instead of
  the first section's, so it no longer dams the water below it. A ford over a stretch where the stream's bed stands above its
  water (a groove down a steep pass) dips onto the bed, its banks at the ground, instead of standing over it as a raised
  causeway. A levelled road's bank, cut back into the ground beside it, no longer lowers the banks of a section up a step,
  whichever was drawn first, so a road across a stream below a fall is no longer refused for the water above it; a stepped
  stream drawn over a levelled road cuts through it as any stream does. Taking that stream away, drying it
  or lowering its water (undo and redo included) lays the road as it would be without it. A road across the step itself that
  lets the upper water down is refused naming the road, not the step. A stepped stream refused because a step can't hold
  its water names the point the step is at, where it lies, and the levels and ground there.
- **Groups** in Select: keep a selection as a named group, such as a building with its doors and their waypoints. A click on any
  member selects the whole group, which moves and turns as one round its first member. Rename it, ungroup it, or pick it by name
  from the panel's list. Deleting a member takes it out of its group, and a group left with one member ends. Every change is one
  Ctrl+Z, and is shared in a live session. Groups are kept in saves, area files, canvases and exports; an area saved before
  them opens as it was. From ajh-finux's fork.
- **Draw > Lake and Draw > Coast.** A lake's bed cut inside an outline you click round, its depth falling from the shore by a
  profile: a smooth bell (the default), a steep bank, a bell with a flat floor, or a bowl, a shelf or flat. A coast's sea bed
  cut on one side of a shore line: a shallow shelf, then a deeper fall out to its width, its ends easing back up to the
  land. Before Apply the panel shows the
  cross-section in metres and blue dots on the ground show where and how deep it will cut. Both are dry or hold water and keep
  a stream's rules: the ground only goes down, nothing spills, roads lie over them, hand changes stay yours, one undo
  step, in a live session too. A lake's water stays off the area's edge; a coast's sea runs on past it into the scenery
  band, its bed following the profile and its water too, so no wall shows at the edge, its shore past an end opening
  out to open sea. Their waterlines run smoothly between the ground's samples, and a lake brimming at a cliff top falls
  into the water below; at the area's edge the view's falls are the game's, into the band's water too. On a canvas made
  from an area, a coast's sea runs on to the canvas's edge as it did in the band, and follows the coast there when it is
  moved or turned; ground changed by hand on that sea floor stays yours. Click one to change
  or delete it.
  The AI tools have `draw_lake` and `draw_coast`. From ajh-finux's fork.
- **Layers** in Draw: sort roads, streams, lakes, coasts, cliffs, forest edges, waterfalls and underlay pictures into named
  layers. Hide a layer (its lines and pictures not drawn, its curves not clicked open) or lock it (drawn, but nothing in it
  changes), order, rename and remove them; put the open curve in one, and pick the layer new curves go in. Every change is one
  Ctrl+Z, and is shared in a live session. Save a layer to a layer file (`.ls-layer.json`) and import it into another area as
  a new layer, in one Ctrl+Z: what lies outside the area or paints with a texture missing here is left out, and said.
- **Underlay: several pictures**, up to 16, each with its own place, size, turn, see-through and Show, put over or under the
  others, and in a layer. An area with one underlay opens and saves as before. From ajh-finux's fork.
- Fixed: in a live session, an undo or redo that moved, turned or sized objects back changed the area but left the models
  drawn where they were, in every editor, so a click there picked nothing.
- **Stone circles.** Draw > **Megalith** places a ring of standing stones: click the centre, then the rim, pick a placeable and
  how many, and Enter places them as one group that one Ctrl+Z takes back. Placeables are ticked in Show when the stones go
  down, so they stay in view. The AI tools have `draw_megalith`. From ajh-finux's fork.
- **Ambience Fill: no rapids round a lake.** A drawn lake's steep banks were taken for a fast river bed, so Fill's rapids
  spattered round its still shore. Rapids now need narrow water: none of the water joined to it within 12 m lies more than
  6 m from its shore, so a separate pool nearby, past dry ground, doesn't take them from a steep channel.
- **Lakes among roads.** A lake goes under a ford it crosses again, whichever was drawn first. A lake that crosses a
  causeway cuts it and goes under no causeway, and a lake changed to cross a causeway it lay under for being beside it goes
  back over it, as if drawn now. A stream with a water level no longer counts as a road when a lake is placed. A road whose
  texture, mix or soft edge alone changes keeps its place instead of moving on top, so a lake across it stays. A ford's
  paint in a lake's or stream's bed comes and goes with the water, in either order.
- **Roads beside lakes and coasts.** A levelled road's bank no longer buries a lake's or a coast's water it doesn't cross: it
  eases down before the water, and makes the same ground whichever was drawn first (a lake or a coast drawn beside a levelled
  road now goes under it, as a stream does under a ford). A lake drawn across a road's middle still cuts the road.
- **Roads by water they don't cross.** A levelled road's bank no longer buries water it doesn't cross: on a cliff top, it eases
  down the cliff but stops before the pool under a fall or a stream at the cliff's foot, whichever was drawn first. A ford with
  a stream under it comes back as it was without the stream when the stream is taken away, undo and redo included.
- **Select** (`V`): drag a box, circle or lasso round trees, rocks, placeables, things and an imported area's own objects, then
  move, turn or delete them together. Shift adds and Alt subtracts; **Same model** and **Same type** add every shown match across
  the area; **Focus** (`Shift+F`) brings the camera round them. Type a move and a turn (with an axis, a grid snap and nudge
  buttons), see where they go in a dashed outline, and press Enter: one change, one Ctrl+Z, sent to a live session as any
  change is. Moved models stand on the ground where they go. **Lines** picks a Draw curve or a body of water to open or delete.
  From ajh-finux's fork.
- **A stepped stream pours over its own steps.** Where a stream's section steps its water down and the ground past the step stood over the
  higher water, its bed there was left as a dry strip over that water, so nothing fell and the view and the export found no waterfall. The
  bed down a step's face now stays no higher than 2 cm over the water above it, as at a mouth, so the water pours over and falls: over the
  step's lip (half the stream's width and half its easing past the step), on down its face while the ground stands over that lip all across
  the bed, and over a strip left dry all across on its upper side, within that reach. It does so whichever end the stream was drawn from, a
  cliff right at the step too. Ground further down is cut as before. Streams already in an area keep their ground until you change them. A
  ford across the top of a step lies under the water above it, which runs onto it, its banks holding that water; a hill right past a step is
  cut through to the lip. The view draws no fall over a dry hump past a step that stands over the water above.
- **Turn and mirror a texture as you paint.** Paint's texture panel has **Turn** (0°, 90°, 180°, 270°, clockwise seen from
  above) and **Mirror**, for the brush, Fill a shape, a mix (every texture in it the same way) and the roads, stream beds and
  cliff faces Draw paints. The swatches show the texture as it will be laid, the view draws it so, and picking turned ground
  up picks its turn too. Each turn or mirror of a texture is a texture of its own in the area, so it counts towards the
  area's 255, and the editor says so when the limit stops a stroke. Saves, undo and shared editing carry it; areas saved
  before keep their textures as they were. Needs the engine with turned textures to export.
- **Water connects.** A stream whose water reaches the area's edge runs on past it into the scenery band, straight on the way
  its line ends, bed and water, as a coast's sea does; moving, changing, deleting or undoing it gives the band its ground back,
  but where you changed it by hand since. Where water meets water it joins, whichever is drawn first: a stream into a lake, a
  coast's sea, a pond or another stream at its level is one surface; a stream higher than the water it meets steps down at its
  mouth, a sill holding its own water, rapids under 1 m and a waterfall from 1 m, with Ambience Fill's rapids and spray there; a
  lake, sea or pond higher than a stream reaching it backs up its bed; side streams and crossings join the same way, and a pond
  flooded in a hollow touching a stream's or lake's water takes its level. Deleting one gives back only what it cut: a stream
  whose lake is gone keeps its water above its sill and ends in a dry bed. On a canvas, water crossing a cut lines up on both
  sides when it is cut into areas, and a stream that ran out past its area's edge keeps its channel there on a canvas made from
  that area as you change it. A stream steps down in 16 places at most. An area file with a curve this editor can't read now
  opens with every other curve and says so, instead of opening with none; one holding more than the 256 curves an area keeps
  opens with the first 256 and says so. `docs/WATER.md` describes the editor's water model;
  the AI tools' `draw_stream` says the new rules.

## 0.12.0

- **Open says where each area came from; Go to linked area.** Each row of Open says how the area was made, as recorded:
  imported from the module or your own file, made new, a copy of a showcase area, opened from an area file or cut from a canvas.
  A door, transition or cave entrance that leads to a door or waypoint in another of your areas (the same tag exactly) gets **Go
  to linked area**: it saves the area open first, waits while a live session still has your edits on their way, and opens the
  area only if it is still the one offered. From ajh-finux's fork.
- The brush ring under the pointer no longer disappears after the camera moves away from where it was first drawn. The view
  kept the ring's first place as the place to draw it from, so the ring was hidden anywhere that place was off screen
  (plenarius/nwn-landscaper#247).
- A brush stroke ends when its button comes up anywhere on the page. A right-click in the middle of a stroke, then letting go
  over a panel, left the stroke running: it went on painting or sculpting wherever the pointer went, with no button held.
- **Help > Keyboard shortcuts…** (or F1) lists every shortcut, and you can give each one other keys: type them in its box
  (`Ctrl+Shift+Z`, `G`, `Left`, `F2`), or leave it empty for none. A key another shortcut already uses where both work is
  refused with a line naming that shortcut; so are the fixed keys (F1, F5, Ctrl+S, Enter, Escape) and the browser's own
  (Ctrl+W, Ctrl+T, Ctrl+C...). **Defaults** puts every key back. Your keys are yours: kept in this browser, one set for the
  local editor and one per person on a team server. The tool buttons, menus and status line name the keys you chose. The
  fixed keys and the mouse are listed under the shortcuts. From ajh-finux's fork.
- **Area > Clear the original tiles…:** on an imported outdoor area, the original tileset's ground painted over with a grass
  texture you pick, the objects cut from its tiles taken out, or both. A preview counts what changes and lists each object that
  goes or stays; Apply is one undo step, in a live session too. Your paint, roads, streams, heights, water, doors, things and
  objects stay, and a road over the old ground keeps grass under it. **Show > Original ground only**, **Imported ground
  picture** and **Imported tile objects** show an import's picture over your paint, plain green in its place, or the area without
  its tiles' objects, in the view only. From ajh-finux's fork.
- **Raise, Lower, Smooth, Flatten, Dig and Chasm:** trees, rocks and placeables standing on the ground a brush moves now move up or
  down with it as you brush, instead of ending up buried or floating; so do they under a ramp, a room, a descent, a cave entrance,
  a chasm along the edge and an imported heightmap. One above the ground (on a bridge, hung on a wall) keeps its height above it,
  under Draw's curves too, and Ctrl+Z puts them back. Areas saved before open as they were.
  ([nwn-landscaper#257](https://github.com/plenarius/nwn-landscaper/issues/257))
- **Place's quick buttons find what a thing is:** **tree** no longer lists paintings, tapestries, banners or a folding screen
  that show trees, **boulder** no longer lists a statue of a man carrying one, and **rock**, **pillar**, **statue** and **ruin**
  pass over a tree on a rock, a statue on a pillar or a shrine with a statue. A name that starts with a picture, banner or
  statue names that thing, and words after "on" or "with" name what it stands on or carries. A typed search still matches any
  word.

## 0.11.0

- **Draw: a causeway's faces are the road's.** Where a levelled road stands on faces in a stream's bed, the faces take the
  road's texture or mix, and its soft edge fades into them, so the causeway reads as a built embankment rather than the bed's
  gravel piled up. Areas saved before keep their paint until the road or the stream under it is drawn again.
- **Draw > Cliff, from an in-game check:** a cliff's top edge is a clean line in the game: its face is now a slope a quarter of
  its height across (at least about a metre), where a step from one sample to the next came out in stair steps and notches on
  the game's mesh, and the face paint covers every corner of it, so no wedge of grass runs down it. A line cliff given no
  **Falloff** runs a slope back from its top over three times its height (one you can walk), not a second face, and its face
  paint stays off that slope; a falloff of 0 is still sheer. A line cliff's ends come down to the ground over twice its height
  whatever its falloff, its face lying back as it gets lower, so it dies into a grass slope rather than ending in a rock dome;
  its face paint thins out over the end, from about half its height to a quarter, the foot first, blended into the grass,
  rather than stopping in a straight edge square across the face. A face stands up from the ground: a cliff along the grid no
  longer has a pale shelf a metre up its foot. A ridge (**Both**) paints its sides as faces wherever they are steep, whatever
  its falloff; only sheer sides were painted. A steep-sided ridge's sides now rise from a toe at their foot (no strip along
  it) and round over into a rounded crest, not a knife edge; its ends come down over one and a half times its height, its
  sides lying back into a rounded nose, so a short ridge keeps a level crest instead of reading as a pyramid. A
  line cliff that would leave a strip of ground narrower than 5 m against the area's edge runs on to the edge instead; a closed
  outline (a plateau) keeps the shape you drew. **Rough** (0 to 1, default 1) makes its top edge wander and dip as rock does, the
  same every time for that cliff, without moving its foot.
  A cliff drawn before this keeps its sheer back and smooth face when it is laid again.
- **Draw > Cliff:** the ground on one side of a curve raised by a height, 1 to 100 m wide, a step at the line easing back to the
  ground over a falloff at its edge and ends; on both sides a ridge, below zero a step down, and round a **Closed outline** a
  plateau rising over the falloff inward. **Paint its face** paints the ground it made steeper than 45 degrees with the Paint
  panel's texture or mix. A cliff owns the heights and paint it changed: moving or deleting it gives the ground back, except
  where you changed it since. It runs on into the scenery band past the area's edge.
- **Draw > Forest edge:** the trees picked in Scatter (its mix, shares, sizes and switches) planted beside a curve or all over a
  closed outline, one to a cell of a grid **Spacing** apart (0.625 to 20 m) fixed to the area, at a **Density**, never in water
  or on another object. A forest edge owns its trees: reshaping it plants it anew, deleting it takes them away, and a tree you
  moved or changed since stays where you put it.
- Both work as roads and streams do: reopen, change or delete them, one undo step each, in a live session and on a canvas, and
  the AI tools have `draw_cliff`, `remove_cliff`, `draw_forest_edge` and `remove_forest_edge`. Areas saved before them open as
  they were. Ported from ajh-finux's regional terrain sections.
- **Draw:** objects standing on the ground a road, stream or cliff changes now move up or down with it, when the curve is drawn,
  changed or deleted (Ctrl+Z puts them back), and a forest's trees stay its own; one above the ground (on a bridge, hung on a
  wall) stays where it is. Messages about a curve name it by its kind ("cliff 3"), not always "road".
- **Draw: fords.** A levelled road can **Ford the streams it crosses**: instead of a causeway that dams the stream, the road
  dips through it, 0.3 m under the water (shallow enough to wade in the game) or onto a dry bed, with ramps of 1 in 4 either
  side, and the water runs on over it, keeping the stream's own outline and width, its edge running on across the road
  without a step. Beside the dip the bed eases into the road
  rather than standing as a wall, and over a dry bed the road follows the bed's fall, so there's no lip. Over a deep pool the
  road's fill stops at wading depth. It comes out the same whichever
  you draw first: a stream drawn across a ford goes under it. One undo step; old areas open unchanged; the AI tools have it as
  `draw_road`'s `ford`.
- **Draw: roads and streams stack their heights as they stack paint.** Each levelled road and each stream is a layer over the
  ground beneath it, in the order they were drawn. A levelled road across a stream keeps the level it would have without it
  and crosses flat, a causeway over the bed, instead of dipping into the trench: within the stream its sides drop straight to
  the bed at 45 degrees, as its banks do, rather than easing out along the trench, so the water runs to their foot on both
  sides, along the ground as at a bank, rather than stopping in straight lines, and runs over it as a ford in the rare place it lies below the
  water (one the water would run out along is refused, naming the road). A stream changed keeps its place under the roads
  drawn over it since, so it can be moved under a levelled road, which fills its new bed. Deleting the road shows the stream's
  bed beneath it; deleting the stream lets the road lie on the ground. A soft road's edge over another road or a painted bed
  blends over what is under it again when that is moved or deleted. Heights you change by hand stay yours.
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
- **Draw: a levelled road laid again eases its bank out.** When a cliff, stream or road under a levelled road changes and the
  road's bank needs to reach further than before, the road still takes no new ground, but its bank now eases down to the
  ground within the ground it has, instead of stopping in a step (up to a few metres high) the game's paths had to go round.
  Hand edits beside it stay yours.
- **Draw: soft, levelled roads that run on past the edge.** A road can fade into the ground over a **Soft edge** of a few
  metres, and **Level the ground under it**: flat across it, smoothed along it, easing into the slope beside it. Moving or
  deleting it puts back the heights it still owns; a height tool used on it since keeps its change. A road now paints on into the
  scenery band past the area's edge, a click on an open road or stream puts a point in it, and Backspace takes out the point you
  last pressed. Every tool that paints over a road or a stream's painted bed (digging, rooms, entrances, a mix or soft brush, a
  filled shape) now takes that ground from it, and Draw works on a canvas: an area made into a canvas keeps its roads and
  streams, and both are drawn there as on an area. Roads drawn before this change behave as they did. Levelling ported from
  ajh-finux's stream work.
- **Draw: roads you can change later.** A new Draw tool (G) lays a road along a curve: click its points on the ground, drag as
  you click to bend it, and Enter paints it the width you set with the Paint panel's texture or mix. Click a road again to drag
  its points and handles, change its width or texture, or delete it. The road knows the ground it painted: moving or deleting it
  puts back what was under it, except where you have painted over it since (the same texture too). One undo step each; it works
  in a live session, and the AI tools have it as `draw_road` and `remove_road`. Areas without roads save as before. Ported from
  ajh-finux's spline work; streams, lakes and the other kinds come next.
- **Draw: sections.** Part of a road or a stream can have its own width, and a stream's part its own depth and banks too, so
  a road widens into a square or a stream into a pool. Click a point of the curve and tick **Section from this point**: the
  part from it to the next point with a section takes the section's values, easing in from the part before over **Ease**
  metres (0 is a step). Roads and streams drawn before this change are as they were. The AI tools' `draw_road` and
  `draw_stream` take a `section` on an anchor. See the handbook's
  [Draw page](https://landscaper.layonara.com/handbook/draw/#sections). Ported from ajh-finux's route sections.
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
- **Export settings, shorter.** Each option has one line on the way you chose: what it does and its size in the open area. An
  option that makes no difference there is hidden, and its **?** opens its section of the handbook's
  [export page](https://landscaper.layonara.com/handbook/export/#export-settings), which now holds the measurements. The dialog
  fits a 1080p screen.
- **A waiting export says what it waits for**: behind a path check, an import or another export, by name and for how long; the
  shared textures' build is a step of its own; a step with no estimate that runs past 30 s says how long it has run.
- **The view draws a steep face's paint stopping at its foot,** as the export now does: the ground in front of a cliff's foot is
  smoothed with its own paint (inside a soft brush's fade, with its weights there), so the face's rock no longer lies on the
  grass in front of it. Ground in front steeper than about 40 degrees keeps it, as does a face whose lower part slopes up gently (50 to 65
  degrees within 1.25 m of the foot), as the export does;
  a repainted run eases in from such a foot over about 1.9 m. Near such a foot the view
  draws ground as rock where the export does: from about 40 degrees at the foot, easing to the usual 50 a metre and a quarter
  away.
- **Paint: a large Mix brush is quick again.** Since patches started blending into each other, a 30 m Mix dab took about half
  as long again as before; it is back to its old time, and painting the same ground gives the same result as before.
- **Open: each area has a Delete button.** An old area no longer has to be opened first to delete it: Delete on its row asks as
  File, Delete area does, and the area open stays open. Deleting the area open still opens another, and the status line names
  it. An area kept only in this browser can be deleted from the list too.
- **In the app, saving a file says where it went**: File, Save area file and Package for your module… (and a canvas's
  package) send the file to the app, which asks where to save it with the system's Save dialog; the editor then says the folder
  and the name it was written under, with **Show folder** beside it, or "Not saved" after Cancel. An app from before this, and
  a browser, download the file as before.
- **Sharing: an editor that joined or reloaded no longer drifts from the others.** The editor now holds the band's heights to
  the centimetre and objects to the millimetre after every edit, as a save keeps them, so an edit that reads them (a levelled
  road past the edge after a stroke there, a scatter among placed objects) gives the same area in every editor. Before, the
  one that had loaded the engine's save got other heights, and whichever saved second was loaded again.
- **Export no longer stops silently when a shared area is loaded again while its dialog is open.** The area open then is
  exported with the settings chosen; if another area was opened instead, the status line says the export didn't start.
- **Soft edges as the game draws them.** The view draws soft paint (a brush's Softness, a mix's Soft edge, a road's or stream
  bed's Soft edge) faded as wide as it was painted, as the engine now exports it. With **Soft edge** on, a mix's patches blend
  into each other instead of meeting at sharp lines, from the brush, **Fill a shape** and Draw roads alike. Needs
  nwn-landscaper's matching export to show the same in the game.

## 0.10.2

- **Report a problem on a team server** opens a report box in the editor: a title, the three questions and, for the team only, the
  versions, the open area and the last errors (which can be left out). **Send** gives it to the team through the engine (nwn-landscaper's
  `POST /api/report`), and the box says the report's number and links its page. A team server without a reports hub, or with an
  older engine, still says to report to the team.
- **Help > Report a problem…** opens the handbook's report page in your browser with a draft: the editor's and engine's
  versions, where it runs, and the last errors the page met, with your home folder and name taken out. You check and edit it
  there before it becomes a public issue. An error in the report box has a **Report this** link that does the same. Help now
  shows in a browser too. On a team server it opens the report box above instead.
- The File menu says at its top that every change saves itself, and Ctrl+S (⌘S) saves at once and says so instead of the
  browser saving the page. A builder looked for a Save button and didn't find out that there is none to press.
- **Paint: Fill a shape.** Beside the brush, Paint can now fill an outline: click corners on the ground (or Shift-drag a
  rectangle), then click the first corner or press Enter, and its inside is painted with the texture, its edge faded in by
  Softness, or with the mix. One undo step; it reaches into the scenery band past the area's edge, works in a live session, and
  the AI tools have it as `fill_shape`. Asked for by Hellblazer, to turn a part of the map into grass or rock in one go.
- Undoing a Fill a shape clears its "Filled … m². Ctrl+Z takes it back." line from the status bar.
- On a team server, **Share live** says that others get in by invite (**File > Invite…**), in its tooltip and once sharing
  starts: nobody else can open an area in your workspace, so "others who open it" left people waiting.

## 0.10.1

- Scatter's mix gives each model a share: type 5 for willows and 20 for birches and one in five of what the brush strews is a
  willow. The list under the sliders shows each model's share and the percentage it makes; × takes one out. A stroke keeps the
  shares it was made with, and strokes made before shares replay as they did. Asked for by Hellblazer.
- The Paint panel has a search box: type part of a texture's name, id, category or pack (`dry gra`, `rock`) and only the
  matches show, in every category; Escape empties it.
- In the desktop app, the version menu asks the app about updates every 30 minutes, so a release it finds while the editor is
  open shows as **Update to X.Y.Z** without a reload.

## 0.10.0

- File, Save area file and Open area file… carry an area to the Forge from the Landscaper on your computer, or back. A name
  taken offers a free one or Replace mine…, and what didn't come along is listed after the open. Get more textures lists the
  textures areas brought in, with Remove for an admin.
- The brush goes from 0.5 m to 50 m (it was 1 m to 30 m), as the AI tools already allowed, and the camera comes in to 1 m from
  what it looks at (it stopped at 5 m). From ajh-finux's fork.
- Each tool remembers its own brush size and strength, kept in your browser (one set for each person on a team server), and
  the brush row has presets: Save… names the current size and strength for that tool, the list brings one back, Delete removes
  it. Brush settings and presets come from ajh-finux's fork.

## 0.9.0

- **An AI in the session, and a chat.** While an area is shared, a chat panel at the lower right talks to everyone in the
  session (Enter sends; Chat in the status bar opens it again). An AI can join through the new MCP server in `mcp/`, from
  Claude Code, Claude Desktop or another AI client: the list of people marks it `(AI)`, and it looks at the map, edits with the
  editor's own commands, undoes its own changes and chats
  ([An AI in the session](https://github.com/plenarius/nwn-landscaper/blob/master/docs/handbook/mcp.md)).
- **Deep water: Swim depth** in the Export settings, beside Closed and Walkable (lake bed): the walkmesh over deep water lies
  0.9 m under the surface, so a swim animation keeps the swimmer's head out of the water. The module still makes row 17 of
  its own `surfacemat.2da` walkable
  ([Walkable deep water](https://github.com/plenarius/nwn-landscaper/blob/master/docs/handbook/export.md#walkable-deep-water)).
- **Deep water's surface row.** Beside Walkable and Swim depth, a surface row field sets the `surfacemat.2da` row walked deep
  water is written with (17 unless changed, 0 to 255), for modules whose row 17 also marks chasms or lava; the note says the
  module makes that row walkable.
- **Invitees see where they stand.** On a page editing someone else's area by invite, the lit **Sharing live** button reads
  **Leave** and goes back to your own areas, as **Back to mine** does; the path check button says **Owner only** and why,
  where it was a blank button. The status bar keeps to one line: the help line gives way first, so **Back to mine** stays in
  view. **File, Open** with no areas says that **File, New area** makes one, saved as you work, instead of asking you to
  export first.
- **Invites: edit someone else's area live, on a team server.** **File, Invite…** lets the area's owner (or an admin) name
  team users who may edit it with them live, in the owner's workspace, for an hour up to 30 days or until revoked; the dialog
  lists who is invited, with **Revoke**. An invitee finds the area under **Shared with me** in **File, Open**, and opening it
  always joins its live session; export, publish, delete and the owner's other areas stay out of reach. Revoking, or an invite
  running out, ends their session at once with a message saying why
  ([Share live](https://github.com/plenarius/nwn-landscaper/blob/master/docs/handbook/share-live.md#invite-others-on-a-team-server)).
- **Share live: undo takes back your own change, whatever others did since.** Ctrl+Z undoes your latest change even when
  others have edited after it, and leaves their work as it is: where someone changed part of yours since, that part stays theirs,
  and the status bar says so. Ctrl+Y makes it again. It reaches your last 40 changes, also for someone who joined after them;
  a change too big to undo while shared (a whole heightmap) says so, and the next Ctrl+Z goes on to the one before
  ([Share live](https://github.com/plenarius/nwn-landscaper/blob/master/docs/handbook/share-live.md#while-shared)).
- The path check's button names what it checks in every state: **Paths** before the first check, **Paths…** while checking (shorter
  than "Checking…", which overflowed the button at 1280 px), **Paths off**, as it already said **Paths OK**. "Live" read like the
  live session's status beside **Sharing live**.
- **Share live: several editors on one area at once.** **Share live** in the top bar joins the area's live session on the
  engine; everyone in it sees each change as it is made (a stroke when the brush lifts), and the status bar lists who is in. Each
  editor applies everyone's edits in the engine's order, taking its own unconfirmed ones back and applying them again on top, so
  all end with the same area. Undo and redo take back your own changes and leave everyone else's. A dropped connection holds
  edits until it is back. An area opened while others share it joins them. Autosave is off while shared: the engine saves
  ([Share live](https://github.com/plenarius/nwn-landscaper/blob/master/docs/handbook/share-live.md)).
- **Export settings: trees as placeables by default.** An area that never chose now exports its trees as shaded placeables,
  for a much smaller hak (the vale showcase's 53 to 29 MB); on a GTX 1050 the vale and grassland drew as fast as baked and
  the dense forest about 16% slower. Off (baked) stays a choice
  ([Trees as placeables](https://github.com/plenarius/nwn-landscaper/blob/master/docs/handbook/export.md#trees-as-placeables)).
- **Underlay: a flat layer of its own.** The picture now lies flat at one height (a cave's floor, or an outdoor area's mean
  ground) and is drawn over the ground, unlit: a cave shows it over undug rock too, digging and filling back no longer bends
  its lines round the walls, hills no longer warp it, and the light, shadows and time of day leave its colours alone. Things,
  markers and outlines are still drawn over it.
- **Deep water: Walkable** in the Export settings, for modules that script swimming: deep water keeps its surface but the
  walkmesh, path nodes and path check treat it as ground. The module must make row 17 of its own `surfacemat.2da` walkable.
  Off by default ([Walkable deep water](https://github.com/plenarius/nwn-landscaper/blob/master/docs/handbook/export.md#walkable-deep-water)).

## 0.8.5

- **Export settings: Blended is the default ground where textures meet.** An area that never chose now exports blended, for a
  hak about half the size and an export about five times faster, at about a tenth to a third fewer frames where textures meet
  on older graphics cards; Baked stays a choice
  ([Ground where textures meet](https://github.com/plenarius/nwn-landscaper/blob/master/docs/handbook/export.md#ground-where-textures-meet)).
- **Export settings: blended maps at their new size.** The estimate counts a tile of two or three textures at 12 KB, as the
  engine now writes its map as a 24-bit TGA, and a tile of four at 16 KB.
- **Export settings: rebuilt imported tiles are estimated about 6% smaller**, as the engine's thinner walkmesh and ground make
  them (Lake Dantuc rebuilt: about 53 MB, was 56.8).
- **Trees as placeables**: the Export settings note says the trees keep their shade under other crowns, cost about 2.4 KB of
  module each, and aren't cut away between the camera and the player as a baked crown is. Needs an engine with shaded tree
  placeables ([Trees as placeables](https://github.com/plenarius/nwn-landscaper/blob/master/docs/handbook/export.md#trees-as-placeables)).
- **Trees as placeables** in the Export settings dialog, off by default: on, the area's trees (objects over 4 m tall) are
  written as static placeables the game draws from its own model, instead of a copy in every tile they stand over, and keep
  their shadows and footprint. With blended ground, the vale showcase's hak went from 53 to 29 MB, the forest's from 268 to
  188 MB. Needs an engine with the setting
  ([Trees as placeables](https://github.com/plenarius/nwn-landscaper/blob/master/docs/handbook/export.md#trees-as-placeables)).

## 0.8.4

- **Chasms in caves and interiors.** The Chasm tool no longer refuses an enclosed area. There it opens only in dug floor, never
  in rock, so a chasm stops at the cave's walls, and the ceiling over it stays where it was. A chasm against a wall drops under
  the floor beside it and the wall is drawn lit down to the floor, fading only below it, as the engine's export now makes it.
- **Export to NWN opens an Export settings dialog**, every time, with each choice that changes what the export builds and what
  it costs in the open area: the ground where textures meet (baked or blended) and a smaller download, which leave Sky & fog;
  the scenery past the edge (build it or none); for an imported area, its untouched tiles kept or every tile rebuilt; and the
  ground picture size (256, 512 or 1024 px). Under the choices, an estimate of the hak from the last export's, and the last
  export's measured size and time. The area keeps the choices (a canvas for its every piece), so Enter exports as last time;
  an area set before keeps its ground and download ([Export settings](https://github.com/plenarius/nwn-landscaper/blob/master/docs/handbook/export.md#export-settings)).
- **An imported area's band stays out of its export until you shape it** (sculpt or paint past the edge, or place something
  there), so an untouched import keeps every tile along its edge as the original tileset's. Shaped, the scenery past the edge is
  built and the tiles along the edge are built again to draw it. The Export settings' note on the scenery past the edge says so.
- **The export report says how many of an imported area's tiles stay the original tileset's own**, and why the others were
  built again, from engines that keep the tiles you didn't change.
- **Scenery past the edge, for an imported area: Keep the original border** (its default), **Rebuild the edge scenery** or
  **None**, each with what it costs. Kept, the game draws the original tileset's own hills and trees past the edge, as round the
  original area, for a few KB of hak; rebuilt, the band goes into the export and the tiles along the edge are built again to
  draw it (Lake Dantuc: 25.9 MB of hak against 2.0 MB). Needs an engine that keeps the original border
  ([An imported area's border](https://github.com/plenarius/nwn-landscaper/blob/master/docs/handbook/export.md#an-imported-areas-border)).
- **Every dropdown's arrow sits 10 px in from its edge**, drawn by the editor instead of the browser, which put it against the
  border in some (the Entrance tool's door list, among others).
- **Smaller download.** A choice in the Export settings dialog (Export to NWN): the export encodes the area's baked ground
  pictures so players download less of its hak (7 to 10 % less on the showcase; the hak itself stays the same size), for an
  export about a sixth longer and ground a little softer up close. Off by default. The note under it says what it costs, and the
  export's report says when it was on. Needs the engine from [nwn-landscaper#173](https://github.com/plenarius/nwn-landscaper/pull/173).
- **Walkable top in Place.** A new switch beside Blocks walking makes a baked model's top ground creatures walk on (stairs,
  ramps, bridges, flat rocks), with a walk sound to pick (stone, wood, dirt, grass, carpet, metal, sand, snow). It applies to the
  next model and to the selected one, and is saved as `walkTop` and `walkSurface` (left out when off). Needs the engine's walkable
  tops (plenarius/nwn-landscaper#181).

## 0.8.3

- **Ground where textures meet: baked or blended.** **Sky & fog** has a **Ground** choice: **Baked**, a picture a tile, as
  before and the default, or **Blended**, the game mixing the library textures as it draws. Under it the panel says what each
  costs for the open area: how many tiles mix textures, the hak each way, and that blended ground draws slower where textures
  meet (on a GTX 1050 or a laptop's Intel Iris Plus, about a tenth to a third fewer frames there). A look's preset keeps the
  choice, and the export's report says which ground it drew and the hak's size. Needs an engine that knows the choice; an older
  one bakes as before.
- **Area > Module haks…** on your own machine (the app or `landscaper serve`): the haks Place and Scatter offer placeables from,
  and that an export bakes and lists, set in the editor instead of `LANDSCAPER_HAKS`. Type them, one a line with the highest
  first, or **Use a module's haks…** to fill the list from a module in your user folder's `modules` (or one you uploaded); the
  haks it can't find are named, and saving reloads the editor with the new placeables. Not on a team server, whose module gives
  the haks, nor in the browser's page; a list set with `LANDSCAPER_HAKS` or `--haks` is shown and can't be changed here. The
  notice for placeables whose models aren't found points to it. Needs the engine's `/api/haks` (the same release).

## 0.8.2

- **File → Open a showcase says what each area costs to export:** its size in tiles and metres, its hak's size and its
  baked objects, under each card, so you see the cost before you copy the look.
- **A new canvas's note says how it is cut into areas** (its Pieces mode) instead of that cutting comes later, which it did
  in 0.8.0.
- **The browser page's panels that need the game link to the desktop app** instead of a "Use my game folder" button that
  only said "Coming soon".

## 0.8.1

- **An area too large to publish can still be tried on dev.** The Publish dialog says it is too large to publish, with its
  size and the limit (for example "the tile files are 476 MB, more than the 200 MB a publish takes"), and keeps **Try on
  dev** on, which takes any size. The canvas's Publish dialog does the same.
- **Publish the whole module shows only for a module of two or more exported areas**, as meant: it showed for a lone area
  too.

## 0.8.0

- **Canvases in the editor:** File → **New canvas** makes a landscape of up to 128 by 128 tiles, and **Open canvas** opens one
  again. Every sculpting and painting tool works on it, with undo, as on an area. It is drawn at full detail round what the
  camera looks at (48 by 48 tiles at most) and at a quarter of the detail beyond, so a 64 by 64 canvas draws 1.2 million
  triangles instead of 2.1 million; **Full detail near** turns the full detail off for broad shaping. Saves send only the
  16 by 16 tile blocks a change reached: one Raise stroke across a block border sends two blocks, not the 16 of a 64 by 64
  canvas.
- **File → Make a canvas from this area:** the open area becomes the first piece of a new canvas, named as the area and where
  it was, with room round it to grow (8 tiles a side unless you change it, 5 at least). Its band becomes the canvas's ground
  round it, carried on outward past that; its paint, soft paint weights, chasm, water, objects, things, entrances, ambience,
  lights, settings and atmosphere come along, and its tags keep the area's name, so its doors keep theirs. Exporting that
  piece builds the same area. The area itself is left as it was. A cave or an interior can't become a canvas.
- **Cutting a canvas into pieces:** a canvas has a **Pieces** mode next to **Sculpt**. It shows the canvas from above: drag
  across the ground to cut out a piece on tile lines, drag a cut to move it (the pieces on both sides follow), **Join** two
  pieces that make a rectangle, or **Grid…** for an even grid to start from. Ground no piece covers is a gap, hatched, never
  exported. While a cut moves, the panel lists what changes piece (entrances, placeables, creatures, lakes) and says that their
  tags stay; a piece over 32 tiles a side, the game's limit, is refused while dragging, with the piece named. **Open this
  piece** edits one piece at full detail with an 8-tile ring of its neighbours' ground dimmed round it, so a brush crosses the
  cut; a small map of the canvas marks it. **Check paths** checks one piece or all of them and across their crossings, with an
  engine that cuts canvases. Every cut change is one undo step.
- **Export, Check paths and Publish work on a canvas.** Export builds every piece into the canvas's module, and the progress
  box names the piece under way ("rivl02, piece 2 of 3"). Publish lists the pieces with ticks on the ones that changed since
  the last publish and why, refuses pieces changed since their export ("export again first"), checks the ticked pieces and
  their paths before sending, and shows the pieces to send too, moved corners and pieces no longer on the canvas. Package and
  Try on dev take the ticked pieces; a package doesn't count as a publish.
- **Export shows how long it will take, and a progress bar.** As the tiles start, the report box says about how long the
  export will take and how many tiles are already cached, then shows a bar with the step and the time left. **Cancel export**
  stops it at the next tile, with nothing changed. The page in a browser shows the same from its engine's progress, on its one
  thread, without Cancel. An engine older than the job route exports as before.
- **New area's starts are picture cards**, in two groups: **Blank** (flat, gentle hills, rough hills, cave, interior) and
  **Starter landscapes** (canyon, snowy mountain pass, dune desert, valley with a lake, descending cave). Each card shows a
  picture of what it makes; hovering over it, or picking it, says what that is. The arrow keys move between them. **Start
  height** shows only for flat ground and hills, the starts it changes. The descending crypt and dungeon samples are gone; the
  descending cave stays.
- **File → Open a showcase** opens a copy of one of the handbook's showcase areas (forest, swamp, plains, lake valley, canyon,
  mountain pass, dunes, cave descent), picked by its still, to look round and change. The copy is a new area under the
  showcase's name, or the next free one when you have an area of that name: it never replaces one. The areas come with the
  editor, so this works offline in the app, on a team server and in the browser.
- **The browser page's export downloads compressed:** each file of the zip is deflated, so the swamp showcase's export is
  236 MB instead of 691 MB, its files the same bytes. Deflating it takes about 17 s.
- **The browser page fetches the game's TGA textures compressed,** as `<name>.tga.bin`, which GitHub Pages compresses and the
  engine's `scripts/try-page.sh` names so: a sky's 3.1 MB TGA downloads as about 1.4 MB.
- **Saved areas are smaller.** A band you never shaped is left out of the save and filled again when the area opens; a shaped
  band keeps only its own samples, its heights to the centimetre. Objects keep their points to the millimetre and leave out a
  bearing, size, solid or baked setting that is the default. The forest showcase's save went from 2.6 MB to 1.5 MB. Older saves
  open as before. An editor older than this release opens a new save with a fresh first fill in place of a shaped band, and
  with objects missing those defaults, so open new saves only with this release or later.
- **A river running out past the edge keeps its bed in the band's first fill when the area opens.** The fill was made before
  the area's water was read, so it eased the bed away.
- **Paint has a Softness.** The texture fades out towards the brush's rim, and each point under the fade keeps the new
  texture and the old one by weight, so the edge lies where the brush put it, not on the 0.625 m grid's steps. Natural ground
  draws it ragged, laid surfaces sharp, and a texture whose `edge` is `soft` as a blend as wide as the fade; the export bakes
  the same edges. Softness 0 paints hard, as before. A point holds two textures at most: painting a third over it keeps the
  two that weigh most there.
- **The Mix brush's soft edge fades the mix in by weight** instead of breaking it up into specks the smoothing then removed.
- **The sample landscapes' edges follow their rules:** the snowy pass's snow ends where the slope passes about 60 degrees, the
  canyon's sand where its floor rises, between the grid's points.
- An area saves its weights in a `blend` field; an area painted without them saves exactly as before.
- **Number boxes, checkboxes and radio buttons in the editor's colours.** Every number box (New area's sizes and start height,
  the area settings, Ramp, Descent, the underlay, object properties and the rest) is dark with the text boxes' border and
  corners, without the browser's white box and spinner; the arrow keys still step it. Checkboxes and
  radio buttons tick in the accent colour instead of the browser's blue, and the browser's own controls (an unticked box, a
  list's popup, a scroll bar) are drawn dark.
- **Delete area in the browser page says what happens there.** It no longer points to a data folder and an exported module the
  page doesn't have: the area leaves the browser's storage, and File, Download area is the way to keep a copy.

## 0.7.4

- **Update to X.Y.Z in the app.** In the desktop app, the version menu offers a newer release when the app finds one (a dot
  shows beside the version), with what is new, and asks before the app installs it and starts again. An app installed from the
  `.deb` offers the release's page instead, to download the new `.deb`.
- **Scenery past the edge: the mix brush, Scatter and Place work on the band.** The mix paints the band round the area with the
  area's own patches, so they run on across the edge. Scatter and Place stand trees, rocks and bushes on the band, which the game
  draws past the edge (models near it, cards farther out), casting shade and never in the way; Scatter keeps off the band's steep
  ground and water, and Shift-drag erases there too. Placeables, things, entrances and particles stay inside the area, and the
  editor says why when you try. The export's report counts the objects on the band as scenery, not as outside the area.
- **Carry the scenery outward,** in the Scatter panel, fills the band with scenery like what stands near the area's edge: the
  same models in about the same density and mix, off steep ground and water, thinning a little towards the band's rim. One undo
  takes it back, and pressing it again tops the band up rather than doubling it.
- **The band's first fill eases out from the edge.** It carried each edge sample straight out, so a hilly edge ran out as long
  ridges and steps. Now the strip by the edge matches it and further out the bumps spread into slopes. A band still as the old
  first fill left it is filled again when the area opens; a band you shaped is kept.
- **Help → Handbook and the browser page's links go to <https://landscaper.layonara.com/>,** where the handbook moved.
- **The browser page starts without downloading its engine again.** The page keeps `landscaper.wasm` and the stock models it
  fetched in the browser's Cache Storage, named by their SHA-256 in `try/site.json`, and reads them from there on later
  visits; a release with a new engine or stock bundle fetches the new files and deletes the old ones. The engine is kept only
  when its SHA-256 matches. Firefox is no longer asked for persistent storage, which made it show a prompt.
- **The browser page has the Preset skies pack and the game's skies.** When the page carries them (the engine's
  `scripts/try-page.sh`), its engine installs the pack on the first visit, so each preset shows its sky, the Sky row lists the
  seven as installed, and an area with one exports with `ls_skies.hak`.
- **The Sky & fog panel no longer shows a broken picture** for a sky it can't picture, such as one that isn't installed: it
  showed one again whenever the panel was redrawn. It shows nothing there now.
- **The note for a preset whose sky isn't installed** says how to install Preset skies: `landscaper skies get preset-skies`.
- **The Sky & fog looks show their colours:** each look's swatch had no width, so its button showed only its name.
- **The browser page exports a 16 by 16 area,** such as the swamp showcase. Its export ran out of memory at the end, so the page
  draws the area's in-game minimaps from its terrain, not from above with its objects; and an export over 5 minutes was cut
  off by the browser, so the editor now sends its requests to the page's engine directly, not through the Service Worker.
- **An interior's walls stand upright in the view,** on the room's edge, as the game draws them with the engine of the same
  release. A door pushed a little into a wall is drawn on the wall's line, and any other thing there on the floor at its foot,
  where the game puts them.
- **Natural ground no longer has dark dots every metre or so.** Since 0.7.3 grass, dirt, mud, sand and rock drew a small dark
  triangle in the middle of each of the cells that hide their repeat, on every texture and on the lake beds. The view now
  blends those cells without the sum of their weights dropping out.
- **Walkable is in the top bar,** beside the path check's status, instead of at the foot of the tool column, where a laptop's
  screen had to scroll to reach it. W still toggles it. Where the bar is short of room, Walkable, Markers, Check paths and
  Export show their icons only, in that order, with the name in the tooltip; in the Things tool the Show button says
  **Show: all**.
- **The path check's markers start hidden.** The status button still counts the spots; **Markers** (M) shows them on the map,
  and the browser remembers that choice. The Check paths report and the status's tooltip say so.
- **The browser page's title stays in the top bar.** With the bar full, its "Download to desktop" badge broke onto a second
  line and pushed the title out of the bar.
- **Show > Scenery (Place and Scatter).** Untick it to hide the trees, rocks and bushes in the view, to sculpt or paint the
  ground under a forest. Place, Scatter and Things still show them, and the area and its export keep them. The browser
  remembers it.
- **An interior's walls show their own paint down to the floor** in the view, as the game draws them with the engine of the
  same release: the floor's paint no longer climbs the lower part of a wall.

## 0.7.3

- **Grass in the Sky & fog panel.** A tick turns on the game's own animated grass for the area, with its density and height;
  off by default. Picking a look keeps it. It needs the engine's grass (nwn-landscaper 0.7.3 or later).
- **The browser page opens an area from a link.** `?area=<address>` (the handbook showcase's **Open in Landscaper**) fetches
  that area file from the page's own site, keeps it in the browser and opens it. If the browser already has an area of that
  name, you choose to open yours or the link's under a free name; yours is never replaced.
- **The browser page links to the desktop app.** A small "Download to desktop" badge under the title opens the handbook's
  page on installing it for each system.
- **Natural ground and rock hide their repeat.** The view draws a natural texture's repeat in small hex cells, each shifted its
  own way and blended into its neighbours, with a slow change of brightness, as the game's tiles do
  (plenarius/nwn-landscaper's matching change); laid surfaces keep their regular pattern, and a texture's `vary` in the catalog
  sets it.
- **Water that isn't clear.** Sky & fog has **Water**: Clear, Murky, Stagnant green or Dark pool, saved in the area's light and
  fog (`atmosphere.water`) and drawn in its colour in the view. The Swamp look picks Murky; an area without one stays Clear.
- **An area always opens in light to work in.** Sky & fog's **Show in the view** starts off, so an area opens in the view's
  working light; tick it to see the area's own light and fog, and the page remembers that. Light too dark to work in (a cave by
  night) keeps some of the working light under it, its fog lifted as much: such a cave drew as a black screen.

## 0.7.2

- **Each texture at its own size.** The view draws a texture repeating every `metres` its library entry gives (4 when it
  doesn't say), as the game's tiles do: the starter set's cliff rock, swamp rock and canyon rock repeat every 8 m
  (plenarius/nwn-landscaper's matching change).

## 0.7.1

- **The Ambience tool's kinds say which one the brush paints.** Each kind's tooltip said "The brush places it", the chosen one
  or not; now the chosen kind says the brush paints it, and the others say a click makes it the brush's.
- **Ambience: no particle cap.** The brush and Fill no longer stop at 1,500 particles alive: how busy an area is, is the
  builder's call. The panel still counts them by day and at night, and past 1,500 notes the area may be heavy on slower
  machines, as a guide rather than a limit.
- **Cliffs turned from the sun are lit as the export lights them.** The view's shade no longer darkens ground turned away
  from the game's sun for the shadow it casts on itself (the sun doesn't reach it anyway), and steep ground takes some of the
  sun or moon bounced off the ground below it, as the game's tiles now do (plenarius/nwn-landscaper's matching change).
- **A placeable whose model the engine doesn't have shows as a box.** An area from another install drew nothing where those
  stood; now each is a translucent box you can see, select and move, one line over the view names the models once for the area,
  and Live stays green or amber instead of red.
- **The browser page uses its stock placeables.** With the game's stock models beside it, the page fetches each one when an area
  or a panel first needs it, Place and Scatter work, and Export takes the page's own shaders without asking for the game folder.
- **Missing textures:** an area painted with textures the library hasn't got draws them as a magenta checker, not grey ground,
  and a notice says which and how much of the ground each covers. Its dialog adds starter ones from the game (an admin, with an
  engine that can) or swaps each for a library texture, as one step of undo. Export refuses with the same words.
- **The view draws painted edges as the export now bakes them.** Where two textures meet, the view showed the paint's 0.625 m
  grid, the same sawtooth the game did. It now smooths each texture's paint over about 1.5 m and draws the edge there, by the
  engine's own rule: sharp on a smooth line for laid surfaces (cobbles, flagstones, floors, planks), ragged by the same noise and
  by the textures' own light and dark for natural ground, as the texture catalog's `edge` (or the texture's category) says.
  What the view shows is what the game will show after export, to a few millimetres. Specks a sample or two across, like the mix
  brush's soft edge, are smoothed away in the view as in the game. Steep ground keeps its one texture a face. Needs the engine's
  soft paint bake (nwn-landscaper #95).
- **Walls meet the floor without stripes in the view.** At a crease, where the face's own slope and the smoothed one part (a
  cave wall's foot, a cliff's base), a texture's three projections blend by the face's own, as the export now blends them in
  the game. Blended by the smoothed normal, the wall's foot streaked in a band where it met the floor.
- **The browser page's start card no longer says there is nothing to install.**
- **Open shows the area files it can't open.** Below your areas, greyed, each `.json` of the areas folder the engine leaves out
  of its list, with the reason: a name longer than 9 characters, broken JSON, or a `name` that isn't the file's name. A file
  copied in by hand used to vanish from Open without a word. Needs the engine's `unlisted` (nwn-landscaper #94); with an older
  engine Open is as before.
- **A lake's shore is smooth in the view, not a sawtooth.** The water stopped at the 0.625 m cells where the shallows under 15 cm
  began, so its edge stepped along the grid. It now runs on over the shallows to where the ground comes up through it, as the
  game draws it (nwn-landscaper #89): a ford shows a faint film of water, and the band's and the edge scenery's water follow. The
  shallows stay dry to walk on and paint.

## 0.7.0

- **Every area has a band of ground round it, shown past its edge in the game.** 50 m beyond each side, drawn round the area in
  place of the old extruded edge. Raise, Lower, Smooth, Flatten and Paint shape and paint it where the brush reaches past the
  edge, with undo; the area's water runs on into it where its ground is lower. A new area, and an old one when it is opened, gets
  a first fill that carries its edge straight out, as the game's edge scenery showed it before. An export sends it as the
  area's halo, and the engine draws it past the edge in the game. A cave or an interior has none. Needs the engine's `halo`
  (nwn-landscaper #78 and its band export).
- **The Ambience tool (A) places particles.** A palette of the particle pack's kinds; **Fill** puts the ticked ones where the
  area calls for them (mist on water, more where it is wide; spray where water drops; leaves under trees; fireflies on grass
  near water; motes and light shafts in gaps in the trees and at cave mouths; sand on dune crests; snow on ridges; ground fog in
  hollows), at a density the builder sets, with the wind's bearing for snow and sand. The brush adds the chosen kind, Shift-drag
  clears it. The panel counts the particles alive by day and at night against the area's cap of 1,500, and Fill and the brush
  stop there. The view draws them as moving points in each kind's colour, night-only kinds by night. The area keeps them, with
  undo, and an export sends them as `ambience`, each standing on the ground or water as it is then. Needs the engine's
  `/api/particles` and baked emitters.
- **Delete works on the area the page opens at its start.** The area last open, opened again when the page starts (a reload,
  or the browser reloading a tab it put to sleep), didn't keep which copy of it the engine had. Delete then said another tab
  or computer had saved it when none had, until the area was opened again from File, Open, or changed. Its first save after
  the start is checked now too.
- **The editor in the desktop app.** Opened by the app (at `/?app`), the editor has a Help menu with the handbook, the data
  folder and the log, and an Area, Game folders… item that shows the app's page for the game's folders again. It leaves out
  "How to start the engine", since the app starts its engine, and says to restart the app if that engine stops answering. In a
  browser the editor is as before. Needs the app's engine for the menu's items (the engine's step 2 of
  [DESIGN-desktop-app.md](https://github.com/plenarius/nwn-landscaper/blob/master/docs/DESIGN-desktop-app.md)).
- **Dig's edges are clean outdoors.** In an outdoor area a dug edge is now a steep bank (about 63°, still too steep to walk)
  that climbs from the floor to the ground around it, instead of a saw-tooth of drops straight down that followed the grid's
  0.625 m steps. The edge keeps its ragged outline. In a cave or an interior, Dig's walls go straight down as before.
- **Tool keys work after Sky & fog.** A tool's letter (B Light, A Ambience and the others) picks the tool right after a click
  on a slider, radio button or tick box in a panel, which used to swallow it until a click in the view; text and number boxes
  still keep every key. Picking a tool closes Sky & fog, which lay over the tool's panel.
- **A small Valley with a lake can be walked.** Its hills rose 15 m wherever the area was, so in an 8 by 8 area they made a
  ring of slopes too steep to climb, with gaps the game can't path through: Check paths showed up to 50 blocked routes, most
  into a corner cut off behind it. Under 16 tiles across the hills are now lower, as steep as in the 16 by 16 sample and no
  steeper; 100 new 8 by 8 valleys had no blocked routes. The 16 by 16 sample and larger are unchanged.
- **The Light tool (B) paints local light.** Each tile has two lights, and the tool gives the tiles under the brush two of
  the game's 32 tile light colours (`lightcolor.2da`); Shift-drag turns them off, and Whole area and All off do the whole area
  as one undo step. Presets per kind of area (none outdoors by day, warm pools in a village at night, cold blue in a cave, and
  more), outlined when they suit the open area. A tile is 10 m, so this is a broad wash: lamps stay placeables. The view draws
  the wash on the ground, and the area keeps the colours and sends them with an export as `lights`. Needs the engine of this
  release (an older one leaves the lights off).
- **The Light brush lights the hall the pointer is over in a cave.** A cave's rock tops are drawn black, so from a slanted
  camera a lower hall shows through the space above the rock in front of it; the brush lit the rock's tiles there, where no
  light shows, and the hall stayed dark (a *Descending cave*'s bottom hall, say). It now looks through rock tops to the
  ground behind them. The other tools still stop at the rock.
- **A long descent no longer shows as blocked.** A new *Descending cave* showed "68 blocked" in the live check, though every
  route in it is walkable: NWN's route search gives up when the way is about 20 tiles longer than going straight there, so
  one click from one end of the descent to the other stops, and two or three shorter clicks get there. With an engine that
  tells these routes apart (`routes.long`), the live check says *Paths OK* and its tooltip counts them, and Check paths says
  how many are too long for one click and how many clicks they take. Blocked routes stay red as before.
- **Place, Scatter, Things, Scripts and Import say when they need the game.** With an engine that has none of the game's
  files (the coming web demo; `/api/me` answers `"game": false`), each says so plainly, in place of lists that would stay
  empty, with a **Use my game folder** button. Reading the game folder in the page comes later; for now the button says so.
- **The snowy pass and rough hills can be walked everywhere.** The pass's cliffs rose 30 to 46 m over 26 m, eased at both
  ends, so a lower cliff was hardly steeper than walkable ground but in its middle, and the shoulder's wandering width
  flattened ledges into it: Check paths showed blocked routes onto them in about 1 in 6 new passes. Its cliffs now rise half
  straight, half eased, over 16 m, too steep to climb from foot to top. Rough hills scattered small patches too steep to walk
  over their slopes, and NWN's route search got lost among the holes they left: 15 blocked and 25 too-long routes in 32 new
  areas. Patches under about 16 m² are now smoothed away (the hills keep their whole height). Over 24 new areas of each, both
  have no blocked routes; the other samples are unchanged.
- **Sky & fog picks the sky.** Each preset names its sky, so choosing a preset sets the sky too: the Preset skies pack's when it
  is installed, else the game's nearest one. A Sky row shows the sky's picture and lists the installed skies and the game's, to
  pick another; Area settings no longer has a sky box of its own. The 3D view draws the sky around its camera, by day or by
  night, so the horizon looks as in the game. A new preset, Dawn, goes with the pack's Dawn haze sky, and the sample landscapes
  take their presets' skies. Needs the engine of this release (an older one shows no pictures and keeps the area's sky box).
- **Steep ground lit and painted as the engine exports it.** A steep face slanting across the samples, like a river's bank,
  takes its slope over 1.25 m each way for its light, blended in between 15 and 30 degrees, as the engine now gives the game:
  each sample's own slope swung from one to the next there and showed as dark blotches along the face. Gentler ground is lit
  as before, and whether ground is too steep to walk still goes by each sample's own slope. Steep ground now takes the texture
  that weighs most where the four samples around it blend, as the engine cuts it, instead of the nearest sample's.
- **The editor can run its engine in the browser**, with nothing to install: the coming "try it" page (the engine's
  [DESIGN-web-demo.md](https://github.com/plenarius/nwn-landscaper/blob/master/docs/DESIGN-web-demo.md)). The engine built for
  WebAssembly runs in a Worker of the page, a Service Worker passes it the editor's requests, and the areas and the texture
  library stay in the browser's storage between visits. File has **Download area** and **Open area from a file**; Export
  downloads a zip of the module and its haks. `scripts/try-site.sh` makes the page from a release's engine and the demo
  texture pack. From `landscaper serve` and the desktop app the editor is as before.
- **A yes-or-no question no longer shows an empty text box** (Delete area, replacing an area of the same name).
- **In the browser, Export asks for your game folder**, so the area draws right in the game: its tiles' shaders are made from
  three small files of the game, read from your own install and kept only while the page is open. Chromium remembers the
  folder; Firefox and Safari ask each visit. Without it the export still downloads, with a line saying it needs them.
- **In the browser, an area over 16 by 16 asks first**: exporting it may need more memory than the browser has.
- **Water too shallow to see is drawn dry.** Ground under less than 15 cm of water shows as dry ground, as the engine now
  exports it and the game shows it: the game draws water that shallow almost clear. A click there starts a new body of water
  instead of taking the one around it, and a body's level can't be dragged below 20 cm over the ground clicked. Needs the
  engine of this release.
- **Doors look like doors.** In the Things tool a door, and a placeable placed from a blueprint, is drawn as its model, with
  its textures, turned the way it faces and standing on the ground, instead of a coloured box that never turned; an imported
  area's own doors too, a little greyed as their markers were. The selected one has the Place tool's handles and keys: drag,
  G to move, R to turn, Q/E, the arrows and the ring (no size: the game has none for doors). A door the tile itself draws,
  or one whose model can't be found, keeps its marker.
- **The version beside the title.** The top bar says which version is running, small, after *NWN Landscaper*: the engine's
  (from its `/api/me`, which needs this release's engine) and this editor's (from the CHANGELOG.md next to it). A click shows
  both and links to the release's notes. An engine and editor of different releases show both, in orange; a build from
  `main` or `master` after a release says `+dev` after that release's version.

## 0.6.1

- **No change to the editor.** Released with the engine's 0.6.1: no more dark teeth along river banks, and a signed Windows
  build.

## 0.6.0

- **Paint a mix of textures.** Mix, at the top of the Paint panel, paints several textures at once as a blend of patches,
  the way Scatter mixes models: click textures to put them in the mix or take them out (Shift-click starts a mix from One
  texture, Shift with the eyedropper adds the ground's texture), and give each a weight. *Patch size* sets how big the patches
  are, 1 to 20 m. The same ground always takes the same patches, so going over it again changes nothing; *Reshuffle* lays them
  out anew. With a mix the brush's strength is *Cover*: how much of the ground the mix paints, in whole patches, the rest
  keeping its texture; *Soft edge* thins it out toward the brush's rim. The mix stays in this browser for every area; the area
  file is the same as for any painting. A tile with several textures gets its own baked texture in the hak (about 175 KB):
  half of a 16 × 16 area in a mix made its hak 24 MB larger and its export 11 seconds longer (on four cores).
- **The quick buttons match whole words.** **rock** found anything with "rock" inside a word, a rocking chair with an old
  woman among them; it now finds rock, rocks and rocky. The other buttons do the same (cacti for cactus, bushy for bush).
  Typed searches still match inside words.
- **Lighter undo, browser copy and brush.** Each undo step keeps only the rectangle of ground it changed and the lists it
  changed, not a copy of the whole area: 40 brush strokes on a 32×32 area hold 2.1 MB instead of 66 MB. Undo and redo work
  as before. The copy the editor keeps when a save fails is in IndexedDB instead of localStorage, so an area bigger than
  localStorage's 5 to 10 MB still fits; a copy an older page kept is moved there at the next start. While you sculpt or paint,
  only the changed part of the ground goes to the GPU: 0.67 MB a frame instead of 12.7 MB on a 32×32 area, and a frame
  takes about 3.6 ms instead of 7.3 ms on a GeForce GTX 1050.

## 0.5.0

- **Texture categories fold.** Each category in the Paint panel is a heading that opens and closes, with its count, and
  *Collapse all* and *Expand all* sit at the top; which ones are closed is remembered in the browser. A closed category still
  shows the texture you paint with, and picking a texture from the ground opens its category.
- **Sample landscapes take a team library's own textures.** Where a library lacks the starter library's ids, each part of a
  sample landscape takes the library's texture of the same category (snow, sand, rock…) instead of the default grass: the
  snowy pass is snowy and the dunes sandy with any library that has snow and sand.
- **The module's haks' placeables in Place and Scatter.** With an engine that reads the module's haks, the panels offer their placeables
  too (a module of 57 haks: 6,259 models where the game alone gives 1,304; "cactus" finds 52, "bush" 71). Each result names where it comes
  from (the game or a hak), and a list under the search box picks one source alone. Results come 48 at a time with **Show more**, the
  count above them. The list is indexed once (about 220 ms in Chromium, with its download); a search then takes under 1 ms, and results
  show 50 to 90 ms after the typing pause. Rows whose model is nowhere (placeables.2da's `user01` placeholders) are no longer offered.
- **Small plants and Large plants.** Two chips beside rock, tree, bush and the rest, and a new **cactus** chip. The engine finds the
  plants by their names (bush, shrub, fern, flower, cactus, reed, grass, weed...; not trees, vases, planters or wall ivy) and sizes each
  by its model's height: from 1.5 m a plant is large (with that module's haks, 274 small and 93 large). In Scatter a group's chip also
  makes the mix: up to 12 of the group's models, a few of each kind in turn and spread across each kind, without cacti and reeds (they
  grow in their own places: their chip or a search adds them). Needs the engine of the same release (`/api/placeable-groups`).
- **Thumbnails don't pile up.** A search's pictures not drawn yet when the next search replaces its results are skipped, and the page
  takes clicks and keys between two pictures.
- **Get more textures** (the Paint panel): a dialog of the texture packs the engine offers (name, size, texture count, licence,
  credits and a few swatches) and those installed, with **Install** (its download, check and install shown on a progress bar,
  going on with the dialog closed) and **Remove** (refused, with the areas named, while one paints with the pack). After either,
  the library and the palette load again; a texture painted with that left gives way to the default. Builders on a team server
  see the list without the buttons. Needs the engine of the same release (`/api/textures/packs`).
- **Textures keep their size on every slope.** The view draws each texture from three sides at once (from above, along x and
  along y), blended by which way the ground faces, as the engine of the same release draws it in the game. Steep ground took its
  texture from the side along x + y, so a slope facing north-east or south-west smeared it into streaks; walkable slopes took it
  from above, 1.6 times stretched at 50 degrees. An older engine still exports the old way.
- **Scattered and placed objects stand on their base.** On a slope, a tree sank until only its crown showed, and a bush
  until only its top did: the editor stood each one on the lowest ground under its whole bounding box, crown and all. It now
  stands on the lowest ground under its base: its walkmesh's footprint (a tree's trunk), or else its lowest 0.3 m. Moving,
  turning or sizing one settles it the same way.
- **"Not on steep ground or water" looks under the whole base**, not only its middle: a bush no longer stands in a lake
  beside its shore.

## 0.4.0

- **Chasm** (key `c`): a bottomless drop that blocks the way, for a cliff edge, a canyon rim, a gap between ledges or a
  floating island. The brush opens one with a slightly ragged rim; Shift-drag fills it back in, the ground as it was.
  *Along the whole edge* opens one the brush's width all round the area. The view draws its walls fading to black and its
  floor black, as the game does; nothing walks in it or on its rim, and water stops at it. To cross one, leave ground at
  least 6 m wide over the middle of a tile edge. Not in caves or interiors. Needs the engine of the same release: an older
  one exports the ground there as it is.
- **The ground beyond the area's edge is drawn as ground again.** The view drew it black on every outdoor area, as if it
  were a cave's rock.

## 0.3.1

- **No change to the editor.** Released with the engine's 0.3.1, whose exports of imported areas are quicker again.

## 0.3.0

- **The view shows baked objects' shadows.** Trees and other baked objects cast their shadows on the ground as the engine
  bakes them: from the game's sun, through the gaps in leaves, at the area's shadow strength, in either light.
  Placeables (object mode) cast none, as in the game.
- **Baked shadows are as dark as in the game.** The view darkened them about half as much: the game multiplies them in display
  colours and the view did in linear ones.
- **Four sample landscapes** in New area: a canyon (a sandy floor between stepped rock walls), a snowy mountain pass (a path
  over a saddle between cliffs, snow falling), a dune desert and a valley with a lake. Each is painted with the starter
  library's textures (or the area's default where a team's library lacks them), lit, and given a sky box and weather; each is
  different every time. Their walkable ground passes the path check: every route works, with a few *too winding* tiles where a
  wall crosses the grid at an angle.
- **Import heightmap** (Area menu): a greyscale image becomes the open area's ground, black and white at the heights you give,
  stretched over the area or cropped to its shape. 16-bit PNGs are read at full precision (the browser alone gives 8 bits,
  256 levels); 8-bit images can be smoothed to hide their steps. Undoable.
- **Underlay** (Area menu): a picture under the ground to paint, raise and place on top of, such as a battlemat or a map from
  a book. It can be made see-through, moved by dragging, turned, sized by its width or by two points a known distance apart
  (in metres or feet), and hidden with `U`. Where it lies is saved with the area; the picture is kept by the engine beside
  the area, so it is there on another computer. Needs the engine of the same release (`/api/underlay`).

## 0.2.4

- **The Place list's pictures check which way up they come back.** On a builder's machine they stayed upside down after
  0.2.3, so the editor now draws a test picture once and reads which way its rows arrive before turning the pictures.

## 0.2.3

- **The Place list's pictures are the right way up in every browser.** Some browsers turned them upside down (a builder's
  birch trees stood on their crowns); the editor now reads each picture's pixels itself.

## 0.2.2

- **The Show button says when it doesn't apply.** In the Things tool every kind of thing shows, whatever is ticked, so the
  button reads *Show: all (Things tool)* there and *Show (n)* elsewhere.

## 0.2.1

- **Test on the dev server is gone** from the Share menu, with its dialog: Try on dev, in the Publish dialog, replaces it. New
  scripts can't be tried on dev; they go through Publish. A transition's *Pick a waypoint of an existing area* now asks the
  engine's `/api/waypoints`. Needs the engine of the same release.

## 0.2.0

- **Try on dev**, beside the Publish dialog's button, where the review service takes trials. It puts the area, or with the box
  ticked its whole module, on the dev server with no restart, once the check finds no errors. The dialog then says whether to
  reconnect, how to walk in (`;forge <area>`, with a Copy button for each area), what went wrong or needs a look, and how long
  the trial has left. **Keep it longer** pushes the hour back; **Release** puts dev's areas back to live. Opening the dialog shows
  the trial you have, without keeping it longer. Needs the engine of the same release.

## 0.1.2

- No change to the page. Tagged with the engine's 0.1.2, whose publish now sends only the files the Landscaper made.

## 0.1.1

- **Released as downloads with the engine.** Each nwn-landscaper release now has an archive per system (Windows, macOS, Linux)
  holding the engine and this page, in `web/` beside the program: unpack it and start the program, and the editor opens in the
  browser. The page itself is unchanged. README, "Install".

## 0.1.0

The first public release: the page that sculpts, paints, digs caves and places things in an NWN area, and talks to the engine to
open, save, import, check and export it.

What changed for builders since the review of the private builds (#61 to #73):

- **New area: Escape and Cancel make nothing.** After one Create, Escape used to make a blank area over the open one. The name
  box starts empty, and a name that an area already has asks before replacing it; the engine of the same release also refuses
  to replace it unless you agreed (#61).
- **Area settings: OK applies nothing while a number is out of range.** The dialog stays open and shows which one; Cancel always
  closes it (#62).
- **Autosave loses no change.** Opening another area, reloading, switching to another tab or closing the tab writes the waiting
  change first, or keeps it in the browser and hands it to the engine at the next start. Saves go one at a time. When the
  browser's copy and the engine's differ, the page asks which to keep. On a team server each builder's browser copies are their
  own (#63).
- **Undo: one step per action.** A drag of the size slider is one step, a click that only selects a placeable takes none, the
  ceiling height comes back with the descent that set it, and a cancelled move, turn or resize leaves undo and redo alone (#64).
- **Things: on/off settings can be turned off.** Locked, Plot, Useable and the other on/off settings are a choice of the
  blueprint's, On or Off, so Off turns off what the blueprint has on. An imported trigger or encounter you reshaped keeps its
  shape when you move or turn it (#65).
- **The page runs only its own code.** A Content-Security-Policy refuses scripts and requests from other sites; the engine of the
  same release also sends it as a header and keeps other sites from showing the editor in a frame (#66).
- **Sculpting and undo redraw only what changed**, ground, grid and shadows alike, and dragging a placeable moves only that one,
  so a stroke on a large area does far less work each frame. The page no longer holds on to memory for what it has replaced
  (#67, #68).
- **A stroke keeps its tool.** A tool key pressed during a stroke waits; a full texture list (255) says so before Paint or Dig
  starts, instead of painting with the wrong texture; and in a read-only area (an admin looking at another builder's workspace)
  a stroke changes nothing (#69).
- **Script, conversation and blueprint dialogs: Copy and Delete act on the item shown**, never on the one shown before it (#70).
- **The last thing you asked for wins.** Opening two areas quickly opens the second, and the publish check shows the plan you
  asked for last. A file server that only serves the page no longer counts as the engine (#71).
- **The sample descents paint with textures the library has**: the starter library's Flagstones, Cobblestones and Pebbles when
  the library lacks the samples' own, instead of failing the export (#72).
- **Entrances keep their number.** Each entrance's door is tagged `<area>_ent<number>`, and taking another entrance out no longer
  renames it. It needs the engine of the same release (#73).
- **Opening an area never loses a change.** Opening an area waits for its last change to be saved, so reopening it (or going
  back to it) within a moment of a change no longer shows the older copy and saves that over the change. An area the browser
  kept after a failed save goes to the engine when you open it again, or the page asks which copy to keep, instead of being
  replaced by the engine's older copy and then deleted. Opening an area no longer saves it straight back (#75).
- **A tab can't save over an area made again elsewhere.** Each new area carries an id (`created`) that the engine of the same
  release checks: when another tab or computer has made a new area of that name since, the page keeps your copy in the browser
  and asks whether to replace that area or open it (#75).
- **Two tabs on one area no longer save over each other.** Each save sends the version of the area it started from, and the
  engine of the same release refuses it when another tab or computer has saved the area since (areas from before `created` ids
  too). The page keeps that tab's copy in the browser and asks: keep this tab's (the engine keeps the other as
  `<name>.json.replaced-<time>`), or open the other one. A tab's own autosaves, however fast, never refuse each other (#77).
- **An admin's read-only view of another builder's workspace changes nothing.** Opening that builder's script no longer saves
  it over your own of the same name, their blueprints offer no Change, Delete or Make my own (which acted on yours), their
  conversations aren't saved on close, and the Things form stays locked after it redraws. A blueprint's dialog shows every
  field disabled, however it was opened. The page sends no request that changes something while you look, and the engine of
  the same release refuses one too (#75, #77).
- **Another area opening ends what was under way in the last one.** A stroke ends on the area it began on, an imported object's
  form no longer writes into the next area's object of the same key, and Export or Check paths that finish after you opened
  another area put no markers on it (#75).
- **Per user on a shared browser:** the area to open at the start and the dev server's way in. Area settings ask the engine for
  the music and load-screen names again after a failed load, instead of showing numbers until the page reloads (#75).
- **Room, Descent and Entrance work in an area with 255 textures.** They stopped halfway with an error, and a Descent then
  kept every tool key from working. Now the room or the descent is cut and the entrance made, with the floor or the rock left
  unpainted, and the status line says so (#76).
- **Undo takes back Sky & fog.** A preset, a colour, the fog, the view distance or the shadows' strength is one step each; a
  drag of a slider is one step (#76).
- **The Entrance panel follows undo, redo and opening another area.** A "leads to" choice made after an undo is kept and saved (#76).
- **A click on water that leaves its level as it was takes no undo step**, so Redo still works after it (#76).
- **Dialogs show and change the item opened last.** A blueprint, script or conversation dialog closed while it loaded and
  opened on another shows the second one and acts on it. Closing the dev server dialog while it loads stops its checks, which
  kept your claim on the dev server alive while the page was open. The Activity dialog shows the filter chosen last (#76).
- **Script and conversation suggestions are for what you typed last.** The script button (Write, View or Edit) shows for
  admins, read from `/api/me`, instead of from a search for a made-up name (#76).
- **A conversation you can't change no longer offers "+ Another way for the NPC to start"**, whose line was never saved (#76).
- Values from an area file (a thing's kind, a cave's roof height) go into request URLs encoded, and a picture name from the
  review service is used only when it is the 64 hexadecimal digits the service gives (#76).
- **The pointer over the view costs next to nothing.** The ground under it is found by walking the cells its ray crosses, and
  only again when the pointer, the camera or the ground moved: 0.08 ms instead of 27 ms on a 32×32 area, where a resting pointer
  held the editor near 20 frames a second (#78).
- **Sculpting a cave with a ceiling height redraws only what changed**, not the whole area each frame: a Dig frame on a 32×32
  cave takes 16 ms instead of 76 (#78).
- **Shadows bake again only where the ground moved.** Painting, Walkable (W), water, the textures arriving and opening the area
  no longer make the next stroke bake the whole area (317 ms against 40 on 32×32); undoing a Paint stroke bakes nothing, and an
  entrance added or undone bakes its surroundings (70 ms instead of 344). A water drag redraws the samples it wets or dries:
  4.5 ms a move instead of 49 (#78).
- **Many placed objects or things stay quick.** Placing, removing and undoing redraw only the objects that changed (with 300
  rocks: 1.2 ms to place or remove one instead of 240 and 221, 28 ms to undo instead of 550), and the things' markers are drawn
  in batches: 500 things take 351 draws instead of 1,892, and a frame of a drag 3 to 8 ms instead of 24 to 70 (#78).
- **The page starts lighter.** The texture library loads once instead of twice, the blank area shown when none was open isn't
  checked or looked up on the engine, and the script editor (CodeMirror, 512 KB) loads when it first opens. Thumbnails share one
  hidden renderer, which keeps nothing of what it drew (#78).
- **A new area with hills that isn't square gets hills of their full height.** Its hills were cut from a square as wide as its
  longer side, so they could stand lower than the hills asked for: on an 8 × 2 tile area with Hills (6 m), 1.1 m lower in half
  the areas and up to 3.2 m. Square areas get the same hills as before (#79).
- **File, Delete area.** It asks, naming the area open, then deletes it: it leaves your areas with its export, its name is free
  again, and the page opens your newest other area, or a blank one. Its copy in this browser goes too. The engine keeps its last
  copy for an admin (or you, on your own machine) to bring back; the module it was exported into and its hak stay. An area
  another tab or computer saved since this tab opened it is not deleted, nor one whose import your other areas use: the status
  line says which. Off in an admin's read-only view. It needs the engine of the same release (#80).
- **Export and Check paths send the area's palette, water, entrances and atmosphere in the request's body**, not its address,
  which keeps only the name and simple settings. It needs the engine of the same release, which refuses the old form (#80).

In this release too:

- **Things: "The blueprint's (on)" or "(off)".** The first choice of an on/off setting says what the blueprint has, read from the
  engine's `GET /api/blueprint-fields`. With an older engine, or one that can't be reached, it reads "The blueprint's" as before.
- The lint finds a request made without `api()` in any form (`window.fetch`, an aliased `fetch`, `XMLHttpRequest`, `sendBeacon`)
  and `srcdoc` set through `setAttribute`. `lint/fixtures/` holds what it must find and what it must let through, and
  `tests/lint.test.js` checks both (#79).
- README: the publishing note at the top is gone; autosave, Publish, the New area size (3 to 32 tiles each way) and the
  Content-Security-Policy are described as they work now.
- Tests: `node --test 'tests/*.test.js'` runs the area's undo, JSON and entrance ids, the save queue, Delete area, what an export
  sends and the read-only guard without a browser; CI runs them (#75, #80).
- `STYLE.md` is nwn-bake 0.5.2's again (measured layout data is CC0-1.0), and `scripts/shared-files.sh` checks the shared files
  against nwn-bake's in CI.
