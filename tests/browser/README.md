# Browser driver

`driver.js` drives the editor in headless Chromium against a real engine, for a check by hand or by an agent: start an engine,
open the editor, make an area, click and drag on the ground, press keys, take screenshots and read the area back. It is a test
helper: the release packs `index.html`, `css/`, `js/` and `vendor/` only, so none of this reaches users. `node --test` doesn't
run it; the tests in `tests/*.test.js` need no browser.

It works round what each first attempt ran into:

- **No `waitForFunction`:** the page's Content Security Policy refuses the `eval` it uses. `waitFor()` polls with
  `page.evaluate` instead, and `eval()` takes a function, never a string.
- **Screenshots of the 3D view:** Playwright's screenshots wait for steady frames, which the view never gives, so they stall.
  `screenshot()` asks Chrome for the picture directly (`Page.captureScreenshot`).
- **Software GL:** Chromium runs on its own Xvfb display with Mesa's OpenGL (WebGL2 on llvmpipe, about 3 times faster than
  SwiftShader), or headless with SwiftShader where Xvfb isn't installed.
- **A lost view:** on a loaded machine the software GL can lose its WebGL context, and every capture after is blank. Opening
  the page and `screenshot()` check the view (a lost context, a shader that didn't compile, a blank view); when the context
  was lost, they load the page again once (the area is autosaved; the camera put back) and try once more. A second loss
  fails the run, as does a view that fails with its context alive (a real bug). The reload clears the page's undo history,
  so an undo or redo after it (`press('Control+z')`, `apply({ type: 'undo' })`) fails saying so, instead of timing out.
  Chromium runs without its GPU watchdog, which lost the context when one slow frame outlasted it, and without its block on
  3D for a page that lost it a few times, which made the page's next load lose it again. `lost-view.js` checks it.
- **Runs side by side:** Xvfb picks its own display (`-displayfd`), taking the first one whose socket it can bind, so two runs
  started together never share one, and lock files left by killed runs hold nothing. `xvfb-parallel.js` checks it.
- **One run can't meet another's areas:** each run starts its own engine on a free port with a throwaway data folder (the
  engine autosaves areas there) and a fresh browser profile, and deletes both at the end.
- **Clicks that land where they should:** `screenPoint(x, y)` turns area metres into a page point and fails loudly when that
  point is off the view, under a panel or dialog, or picks other ground (a hill in front). Frame the camera first:
  `frameOn(x, y, size)` or `frameAll()`. Clicks and drags go through the mouse at that point; they don't wait for the view to
  settle.
- **Keys:** `press()` takes the focus off a text box first, as the editor passes over keys typed into one.
- **Commands from the script:** `window.landscaper.edit(cmd)` changes the area but not the view: a road applied so isn't drawn,
  and its texture, new to the area, draws black once something else redraws the ground. `apply(cmd)` (or `draw(cmd)`)
  applies it as the tools do and redraws all of it (the ground, the textures, the water, the objects), then waits until the
  view shows it.
- **Saved area files:** `openArea(path)` puts a file into the engine's data folder and opens it; no script of your own.
- **No `tests/browser.js`:** it stands in for a browser in `node --test`, and its `fetch()` is a fake engine, so with it loaded
  the driver never reaches its engine and the editor seems never to start. Loading both fails at once, saying so. Read the
  page's modules in the page instead, with `eval()`.

## You need

- Node 24.
- `playwright-core` 1.49 and its Chromium 1148. The driver looks in `~/.local/lib/node_modules/playwright-core` and
  `~/.cache/ms-playwright` first. Otherwise: `npm i -g playwright-core@1.49.1 && npx playwright-core install chromium`, or set
  `PLAYWRIGHT_CORE` to its folder.
- The engine, `landscaper`, on `PATH` or named by `LANDSCAPER_BIN`. Without one, build it from
  [nwn-landscaper](https://github.com/plenarius/nwn-landscaper): `cargo build --release -p landscaper`, then
  `LANDSCAPER_BIN=<checkout>/target/release/landscaper`.
- The game, for the game's textures and models: `LAYO_GAME`, then `NWN_ROOT`. Without one the engine runs on its built-in
  fallbacks, which is enough for sculpting and drawing.
- `Xvfb` for the faster software GL (`apt install xvfb`). Without it the driver runs Chromium headless on SwiftShader.

## Run

```sh
node tests/browser/draw-example.js            # screenshots in tests/browser/out/
node tests/browser/draw-example.js /some/dir  # or there
```

The example makes a 6 by 6 tile area, draws a road and a stream with the Draw tool, checks both are in the area's data, and
writes five screenshots. It exits 1 on a failure, with `failed.png` beside the others. Look at the screenshots: a passing run
only says the data is right.

```sh
node tests/browser/xvfb-parallel.js [N]       # N Xvfb servers at once (12), then two editors at once
```

```sh
node tests/browser/apply-example.js           # apply-*.png in tests/browser/out/
```

`apply-example.js` applies a road from the script with a texture new to the area and checks it is drawn in that texture, not
black (the view's textures, and the pixels on the road and beside it), takes it back with undo, and opens
`tests/fixtures/draw-before-cliffs.json` from the file, under its own name and another.

```sh
LANDSCAPER_TEXTURES=<library> node tests/browser/texture-turn.js [OUT] [--texture NAME] [--export]   # turn-*.png
```

`texture-turn.js` fills eight squares with one texture (Rooty road unless `--texture` names another) through Paint's Fill a
shape, at each Turn plain and mirrored, checks each is its own palette entry, screenshots the panel and each square from above,
and takes the last square back with Ctrl+Z and again with Ctrl+Y. With `--export` it exports the area and copies the game
folder it wrote (module and haks) to `OUT/turn-export`, for `nwn-director`. The library must have the texture: point
`LANDSCAPER_TEXTURES` at one that does.

```sh
LANDSCAPER_TEXTURES=<library> node tests/browser/relief.js [OUT] [--texture NAME]   # relief-on.png, relief-off.png
```

`relief.js` paints a square of a texture with a normal map (Pebbles unless `--texture` names another) on grass and screenshots
it under a low western sun with the Show menu's Ground relief ticked and unticked. It checks the relief changes the square and
not the grass, keeps the square's mean brightness under a high sun, and, with the texture's normal map made one known lean,
that the view's light matches the engine's formula at fixed points. The library's entry must have a `normal` (an engine with
normal maps writes it).

```sh
node tests/browser/compass.js                 # compass-*.png in tests/browser/out/
```

`compass.js` raises a plateau in the area's north half and checks the compass's needle at four quarter turns, an odd angle and
straight down, that a click on it turns the view back to north round the same point, that the status line gives the pointer's
metres, and that the compass stays clear of the report, the inspector and an open piece's panel, in a large and a small window.

```sh
node tests/browser/world.js [OUT]             # world-*.png
node tests/browser/world-menu.js              # File → World map, and an area from it in the editor's tab
```

`world.js` opens the World page on the game's own `Chapter2.nwm`, looks at a broken exit, joins two areas by dragging, undoes and
redoes it, pins one on the world map, reads it all back after a reload, imports an area, leads one of its exits to another area with
the way back, adds a captain with a ship and one back, takes one out and undoes that, lands in the copy in the Landscaper with the
exit in it, and makes a module with all of it. It needs the game and an engine that has `/api/world/make`; a debug build of it takes
about 3 minutes.

```sh
node tests/browser/history.js [OUT]           # history-*.png
```

`history.js` takes one hill of two back through the History panel and puts it back, undoes everything after a reload, goes back to
a step, folds the steps before one, then shares the area live with a second browser and takes back the other's step there.

```sh
node tests/browser/buildings.js [OUT] [--export]   # buildings-*.png
```

`buildings.js` finds the whole buildings under Place's **building** button and alone under their source, places one with
Placeable chosen and checks it is baked all the same, then puts every one down and screenshots them. With `--export` it exports
the area and copies the game folder it wrote to `OUT/buildings-export`.

```sh
node tests/browser/level-ground.js [OUT]      # level-*.png
```

`level-ground.js` places a cottage on a slope with Place's **Level the ground under it** off, then turns it on at 100% and 50%
from the panel, moves it and deletes it, checking the ground at each step (flat at the door's height under it, given back where
it was) and screenshotting its door from a person's height. Undo puts it back. It needs an engine that sends buildings' doors.

```sh
node tests/browser/thing-size.js [OUT]        # thing-size.png
```

`thing-size.js` sizes a creature and a placeable from the Size box in the Things tool's properties, checks the view draws each
at its size and the other creature at its own, and that Ctrl+Z puts the size back.

```sh
node tests/browser/thing-raise.js [OUT]       # thing-raise-*.png
```

`thing-raise.js` raises a door to a house's upper floor from its Raise box, and a creature and a chest up and down, checks the view
draws each there and that Ctrl+Z puts one back; then it exports, reads the heights in the area's GIT, lifts the door in the module as
a toolset would, and checks the import gives it that raise. It needs `nwn_erf` and `nwn_gff` as well.

```sh
node tests/browser/original-looks.js MODULE.mod AREA [OUT]   # original-looks/*.png
```

`original-looks.js` imports AREA (one with a creature and a placeable; the haks in the module's user folder come along), sizes
an original creature and sizes and tilts an original placeable from their properties, checks the area keeps only those changes
in `originals.edited` and the view draws them so, and that Ctrl+Z takes the last one back.

```sh
node tests/browser/lost-view.js               # lost-view-*.png in tests/browser/out/
```

`lost-view.js` loses the view's WebGL context on purpose, twice, and checks each screenshot after comes back drawn from the
camera where it was; then that a view hidden with its context alive fails, and an undo after the reloads fails saying why.

```sh
node tests/browser/tilt.js [OUT] [--export]   # tilt-*.png
```

`tilt.js` tips and leans a headstone from the Selected box, checks the view turns it as the game's visual transform does and
Ctrl+Z puts it back, then scatters headstones with **Lean up to**. With `--export` it leaves pairs of a baked and a real
placeable at the same tilt in `OUT/tilt-export`, to compare.

```sh
node tests/browser/seats.js [OUT]             # 1-arrows.png, 2-turned.png, 3-raised-blue.png, 4-raised-east.png, 5-hundred.png
```

`seats.js` puts down seats turned several ways, a barrel, a static chair and a baked bench, checks which get an arrow and which
way it points, that it turns with its seat and with Ctrl+Z and points east once its seat is raised too far, what the pointer
over it says and that **Show** hides the arrows, then prints what 102 of them cost to work out and to draw.

```sh
node tests/browser/ageing.js [OUT] [--export]   # ageing-*.png
```

`ageing.js` ages a building from the Place panel and a row of headstones from Select, checks each draws the engine's aged model and
Ctrl+Z puts them back, then sets out a village and a graveyard gone to ruin. With `--export` it exports the area and copies the game
folder it wrote to `OUT/ageing-export`.

```sh
node tests/browser/ageing-away.js [OUT]   # ageing-away.png, ageing-back.png
```

`ageing-away.js` ages a building while the engine is away (its requests refused), checks it stays drawn as new through a redraw,
then that it is drawn aged once the engine answers again, with no reload.

```sh
node tests/browser/bridge-ageing.js [OUT]   # bridge-ageing-*.png
```

`bridge-ageing.js` wears and grows over a plank bridge from the Draw panel, reshuffles it and puts it back with Ctrl+Z, then lays one of
each style new beside old.

```sh
node tests/browser/draw-waterfalls.js         # waterfalls-*.png in tests/browser/out/
```

`draw-waterfalls.js` raises a plateau, cuts a stream with water down its edge (a section at its own level), draws a waterfall
on the edge with Draw > Waterfall, checks the water and the view's falls, and takes the waterfall back with Ctrl+Z.

```sh
node tests/browser/draw-fords.js              # fords-*.png in tests/browser/out/
```

`draw-fords.js` cuts a stream stepping down a cliff, lays a levelled road with Ford across each of its two sections, checks each
lies at wading depth under its own section's water with the water running on over it, and screenshots them from the side.

```sh
node tests/browser/stream-depth.js            # depth-*.png in tests/browser/out/
```

`stream-depth.js` draws a full stream 1.25 m wide and 1 m deep on high ground with Draw > Stream, checking its trench is its bed
alone with its water at the ground, then a half-full one down a slope, checking its water stands at its low end and the panel's
note says its banks rise up the slope; each is opened again and its depths read back.

```sh
node tests/browser/stream-steps.js            # slope-*.png, valley-*.png and the areas' files in tests/browser/out/
```

`stream-steps.js` draws a stream with water down a plain slope and down a winding valley, each with Step down slopes off and then
on, checking the stepped one's water only steps down and its trench is shallower. It opens the stepped one again and applies it
unchanged, then changes one step's level by hand, checking the others stay and undo takes it back.

```sh
node tests/browser/stream-from-first.js       # from-first-*.png in tests/browser/out/
```

`stream-from-first.js` draws a stream with water over ground that dips from its first point and rises far, with Flows from its
first point off and then on, checking that off its water flows back from its far end and on it steps down from its start only.
It opens it again, checking the tick comes back, unticks it, and checks undo and redo take the tick back and forth.

```sh
node tests/browser/draw-road-water.js         # roadwater-*.png in tests/browser/out/
```

`draw-road-water.js` lays a ford by a stepped stream's fall, cuts the stream under it and takes it away again, checking the ground
is the ford's alone; then a ford on the cliff top by the fall, drawn after the stream and before it, checking the pool under the
fall keeps its water and bed; last, a causeway on a slope above a lake in both orders, checking both make the same ground and the
lake keeps its water. Screenshots each.

```sh
node tests/browser/draw-lakes-coasts.js       # lake-*, coast-*, layer-*.png in tests/browser/out/
```

`draw-lakes-coasts.js` draws a lake and a coast with Draw > Lake and Draw > Coast, checks their water, reopens the area, then
puts both in a new layer: hidden, neither line is drawn or opens on a click; locked, both are drawn but neither opens. Last,
Select's Lines picks the lake by the side that closes its outline.

```sh
node tests/browser/open-delete.js             # open-delete-*.png in tests/browser/out/
```

`open-delete.js` deletes areas from Open's list: another area while one stays open, one kept only in this browser, the area open
after another tab saved it (refused), the area open (another opens), and checks a read-only workspace shows no Delete.

```sh
node tests/browser/select-tool.js             # select-*.png in tests/browser/out/
```

`select-tool.js` scatters trees and adds two waypoints, then works the Select tool: a box drag, Same model, a move and quarter
turn typed in and applied with Enter (one Ctrl+Z puts it back; the trees stand on the ground where they went), Q, a lasso with
Shift adding, Delete and Ctrl+Z, Focus, the right-click menu, and Lines: a road picked, deleted, taken back and opened in Draw.

```sh
node tests/browser/groups.js                  # groups-*.png in tests/browser/out/
```

`groups.js` works saved groups: a rock clicked first and two more rocks and two waypoints added with Shift, grouped; a click on
one member takes the group; a move and quarter turn round the first rock, with every rock drawn where it went, and one Ctrl+Z;
Rename; a member deleted alone from its right-click menu leaves the group and Ctrl+Z brings it back; the page reloaded and the
area opened again with its group; Ungroup from the list and Ctrl+Z. Then, shared live with a second browser: the guest moves
the group, the host deletes a member, the guest ungroups it, and both pages hold the same area after each step.

```sh
node tests/browser/layers.js                  # layers-*.png in tests/browser/out/
```

`layers.js` works design layers: three cliffs, the first opened in Draw and put in a new layer; hidden, its line isn't drawn
and a click there opens nothing, and Ctrl+Z shows it again; locked, nothing in it opens. Two underlay pictures, the second put in
the layer; the layer saved to a layer file (the browser's download) and imported into another area as one Ctrl+Z, its curve a
new number there. Then, shared live with a second browser: the guest hides the layer, the host locks it and makes another, and
the guest's Ctrl+Z shows it again but keeps the host's lock and layer, both pages the same after each step.

```sh
node tests/browser/live-select.js             # live-select-*.png in tests/browser/out/
```

`live-select.js` opens two browsers on one engine: the host makes an area and shares it live, the guest opens it and joins. The
guest box-selects and moves a group, the host deletes one of the guest's selection and turns others with Q, and each Ctrl+Z takes
back only its own change; both pages must hold the same area after every step. Last it holds the guest's group move back on its
way while the host deletes one of its members, so the engine orders the delete first: the rest still move, the same in both.

```sh
node tests/browser/thing-list.js [OUT] [--area FILE]   # thing-list-*.png in tests/browser/out/
```

`thing-list.js` checks the Select tool's list of what is in the area: its groups and counts, the filter, a row clicked (selected,
the camera round it, a hidden kind too), Ctrl and Shift clicks, a rock clicked in the view lighting its row, a group's Show
tick hiding every row of its group on the map and nothing else, a row's delete and Ctrl+Z, and an imported area's own objects
answered late (held back in the page) listed at once; then a second browser joins live and its list follows the host's edits.
With `--area`, a saved area (a busy one, thousands of placeables) is opened last: the list is timed, scrolled to its end, and a
row far down is clicked.

```sh
NWN_HOME=<user folder> LANDSCAPER_HAKS=<haks> node tests/browser/place-chips.js   # place-chips-tree.png
```

`place-chips.js` clicks each of Place's quick buttons and prints how many each lists, then checks **tree** lists no painting,
tapestry or banner of a tree and every placeable named a tree. The haks give it the paintings to pass over; without them it
checks the game's own placeables.

```sh
NWN_HOME=<user folder> LANDSCAPER_HAKS=<haks> node tests/browser/creature-look.js [OUT] [QUERY]   # look-*.png
```

`creature-look.js` searches Things' creatures for a look (QUERY, default seagull), places it and checks it wears the look under
its name, then makes the builder's own blueprint from it and checks that wears the look too. The haks give it a world's own
looks; without them it finds the game's.

```sh
NWN_ROOT=<game> node tests/browser/blueprint-values.js [OUT] [RESREF]   # bpvalues-*.png
```

`blueprint-values.js` places a creature from a blueprint (RESREF, default nw_raven) and checks its properties panel shows the
blueprint's heartbeat script in grey, stores one typed over it, and takes it out again with **Use the blueprint's**.

```sh
node tests/browser/objects-follow-ground.js   # follow-*.png in tests/browser/out/
```

`objects-follow-ground.js` scatters trees and puts down a placeable, raises and lowers the ground under them, takes the lowering
back with Ctrl+Z and reloads the page, checking each time that every object stands on the ground. It prints the saved area's
file, kept for `landscaper export`.

```sh
node tests/browser/show-trees.js              # show-trees-*.png in tests/browser/out/
```

`show-trees.js` puts trees, boulders and a tree placeable on a new area and unticks Show > Trees: the trees are hidden and the
rest stays, a click in Place picks none of them, Scatter's Shift erase passes them by, the area's data is unchanged, and the
choice outlasts a reload. A saved group holding a hidden tree selects without it, and won't move without it.

```sh
node tests/browser/object-batches.js          # object-batches-*.png in tests/browser/out/
```

`object-batches.js` puts trees and boulders on a new area and checks they are drawn in batches, one per model mesh, with the
objects' own meshes only picked; that a move, Ctrl+Z and Show > Trees reach the batches; and that the view, idle, draws a few
times a second rather than every frame.

```sh
node tests/browser/object-set.js              # object-set.png in tests/browser/out/
```

`object-set.js` moves, turns and sizes a placed object with a `set` edit, as a script or a live session sends one, and checks
the view draws it there at once, and back again after Ctrl+Z.

```sh
node tests/browser/brush-ring.js              # ring-*.png in tests/browser/out/
```

`brush-ring.js` moves the pointer and the camera across an area and checks three.js draws the brush ring each time, then lets
a stroke go over the tool panel, once with a right-click in the middle of it, and checks the stroke ended there.

```sh
node tests/browser/brush-stamps.js
```

`brush-stamps.js` drags each brush over the ground and checks it changed the area, with no error in the page.

```sh
node tests/browser/keys-dialog.js             # keys-*.png in tests/browser/out/
```

`keys-dialog.js` opens Help > Keyboard shortcuts with F1 in a 1920 by 1080 window and checks it fits, that a clash is refused
with its line, that a tool rebound to F2 works, shows on its button and survives a reload, and that Defaults puts it back.

```sh
node tests/browser/area-links.js              # area-links-*.png in tests/browser/out/
```

`area-links.js` checks Open's origins and Go to linked area: one match, two, the area's edit saved before going, and an area
made again under its name since the list was read, which isn't opened. It needs an engine with `/api/links?all=1`.

```sh
node tests/browser/round-trip.js              # rt-*.png in tests/browser/out/
```

`round-trip.js` exports an area with a road, a plateau and a chest, changes its module as the toolset would (with `nwn_erf` and
`nwn_gff`), changes the same chest and tag in the editor, imports the module back, checks the editable area opens with the
toolset's changes and both clashes in the note, takes Keep mine on the tag, exports again (the toolset's waypoint stays), and
imports the module into a fresh workspace. It needs the game and an engine that brings areas back.

## Use

Copy `draw-example.js` and change the middle. The shape of a script:

```js
import { openEditor } from './driver.js';

const ed = await openEditor(); // an engine, Xvfb and Chromium of its own
try {
    await ed.newArea('mytest', { tiles: 8, start: 'flat' });
    await ed.frameOn(40, 40, 50, { top: true }); // area metres: x east, y north from the south-west corner
    await ed.tool('raise');
    await ed.dragGround([[30, 40], [50, 40]]);
    console.log(await ed.eval(() => window.landscaper.area().heightAt(40, 40)));
    await ed.screenshot('out/raised.png', { view: true });
} finally {
    await ed.close(); // stops Chromium, Xvfb and the engine, and deletes the data folder
}
```

`openEditor()` options: `engine` (the address of an engine already running, used as it is: then the driver doesn't clean its
data folder), `engineOpts` (for `startEngine()`: `bin`, `root`, `user`, `textures`, `env`, `keep` to leave the data folder for
reading), `gl` (`'xvfb'` or `'swiftshader'`), `width` and `height` (default 1600 by 1000), `query` (more of the page's query
string; `?debug` is always on, as `window.landscaper` needs it), `headed` (show the window on `DISPLAY`, to watch).

The `Editor` it returns:

- **Areas:** `newArea(name, { tiles, tilesY, start, base, replace })` through New area; `openArea(name)` through Open;
  `openArea(path, { as, replace })` puts saved area file `path` (an area's JSON, such as `tests/fixtures/*.json`) into the
  engine's data folder as area `as` (default the name in it) and opens it (`putArea()` only puts it); `reload()` reloads the
  page once the open area is saved. A name is 1 to 9 of `a-z`, `0-9` and `_`. A taken name fails
  unless `replace: true`. Clicks on the blank `untitled` area the page opens with are refused: a change to it is saved as
  `untitled`, and the next blank one then asks "Another untitled" and stops.
- **Commands:** `apply(cmd)` applies edit command `cmd` (`js/commands.js`) to the open area as one undo step, as the tools
  do, redraws all it may have changed and waits until the view shows it; it returns what the command changed (`rect`, a
  curve's id in `curve`...). `draw(cmd)` is the same. A road:
  `apply({ type: 'curve', featureKind: 'road', anchors: [{ x: 4, y: 20 }, { x: 36, y: 20 }], width: 6, texture: 'floorCobble' })`
  (the texture ids: `eval(() => [...window.landscaper.view.library.byId.keys()])`). `{ type: 'undo' }` works too.
- **Waiting:** `waitFor(f, { arg, timeout, what })` polls `f(arg)` in the page until it is truthy and returns it;
  `settle(frames)` waits for the view to draw; `drawn()` waits until the view draws the area as it is (its textures built,
  its changes redrawn); `saved()` waits until the engine has the area's last change
  (`window.landscaper.unsaved()`).
- **The camera:** `frameOn(x, y, size, { top })`, `frameAll({ top })` (`top` looks straight down).
- **Pointer and keys:** `screenPoint(x, y)`, `clickGround(x, y, { button, modifiers })`, `dragGround(points, { steps })`,
  `press(key)` with Playwright's key names (`'Enter'`, `'Control+z'`).
- **The panels:** `tool(id)` (`'raise'`, `'paint'`, `'draw'`...: `js/tools.js`), `texture(name)` (the first texture whose
  name starts with it), `clickElement(selector)`, `setInput(selector, value)` (a `true` or `false` ticks a checkbox).
- **Reading:** `eval(f, arg)` runs a function in the page, where `window.landscaper` has the area (`area()`), the view, the
  edit log and more (`js/strokes.js`, "?debug"); `area()` is the area's JSON; `status()` the status line; `question()` the
  open question dialog, which `answer(ok)` answers; `errors` the page's errors and failed requests so far. A wait that times
  out says what the page asks, its status line and its errors.
- **Pictures:** `screenshot(path, { view, clip })`: the whole page, the 3D view alone, or a box. It fails when the view
  isn't drawing (no WebGL, its context lost, a shader that didn't compile), and a capture of the view alone fails when one
  colour other than the view's backdrop covers over half of it, or the backdrop almost all of it: on a loaded machine
  software GL can fail so, and every capture after comes out blank.
- **The engine:** `engine.log` (its log file) and `engine.data` (its data folder), when the driver started it.

An error from a click names the area point, where on the page it fell and why it can't be clicked, and says what to frame.

```sh
node tests/browser/cover.js                   # cover-*.png in the folder given
```

`cover.js` paints each kind of ground cover with the brush and checks its plants are drawn, undone, redone, taken off with None and
there again after a reload, and that the ground is tinted where they are painted while cover is painted and by its key.

```sh
node tests/browser/canvas-round-trip.js       # crt-*.png in tests/browser/out/
```

`canvas-round-trip.js` exports a canvas, changes its piece as the toolset would and imports it: the note, Keep mine, and the canvas
put back as it was. It needs the game's files, and `nwn_erf` and `nwn_gff` on the PATH.

```sh
node tests/browser/cut-stretch.js             # cut-stretch-*.png in tests/browser/out/
```

`cut-stretch.js` drags one piece's stretch of a cut with Alt held on a canvas whose cut between two rows chains along five
pieces: a move that would overlap is refused, the other way moves only that piece and the pieces across from it, in one undo
step, and it is there after the canvas is opened again.
