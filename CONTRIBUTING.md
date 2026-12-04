# Contributing

Issues and pull requests are welcome. For a change to how areas are built, exported or checked, look at the engine,
[nwn-landscaper](https://github.com/plenarius/nwn-landscaper), too: most of that work happens there, and this page only shows it.

## Before a pull request

- Follow [STYLE.md](STYLE.md), the standard shared with the engine and nwn-bake. Its Rust sections (*Rust*, the Rust rows of
  *The checks*, `cargo-deny` and `cargo-about`) don't apply here: this repository has no Rust. The rest does, in particular
  *Writing*, *JavaScript, CSS and HTML* and *Licences and REUSE*.
- Run `scripts/precheck.sh` before every push: in seconds it runs the checks first pushes most often fail (Biome, the
  changelog's fragments, Vale and markdownlint on the changed files).
- Run `scripts/check.sh` and `scripts/shared-files.sh`. They run the checks CI runs; [STYLE.md](STYLE.md#the-checks) lists the
  tools and how to install them.
- Keep the two rules in [README.md](README.md#development): data goes into the page as text, and every request to the engine
  goes through `api()`.
- Run the tests: `node --test 'tests/*.test.js'` (Node 24; CI runs them too). They cover what runs without the browser's
  drawing: the area, its undo and JSON, the save queue and the requests to the engine. A change to that logic comes with a
  test; for the rest, say in the pull request what you tried in the browser, against which engine.
  [tests/browser/](tests/browser/README.md) drives the editor in headless Chromium against a local engine for that.
- A change that users would notice gets a changelog entry as a file of its own, `changelog.d/<short-name>.md`, holding the
  bullet (or bullets) it would have put under `## Unreleased` in [CHANGELOG.md](CHANGELOG.md), in the same style, with links to
  our files written from `changelog.d/` (`../docs/X.md`). Don't edit
  CHANGELOG.md itself: each pull request's own file means two of them never conflict there. The release folds the files into
  its section (`scripts/changelog.sh release X.Y.Z`); `scripts/changelog.sh preview` shows them as that section, and
  `scripts/changelog.sh check` (run by CI) checks them.
- A change a builder sees also updates the handbook page that covers it, in the same piece of work. The handbook is
  nwn-landscaper's [docs/handbook/](https://github.com/plenarius/nwn-landscaper/tree/master/docs/handbook), so that is a pull
  request there, opened with this one and linked from it, with a new screenshot when the old one no longer shows the change.
  CI warns (and doesn't fail) when a pull request adds a `changelog.d/` file, to remind you.
- Don't change `STYLE.md` or the other shared files listed in it here alone: they are identical in every repository that
  follows it, and nwn-bake's copy is the master. `scripts/shared-files.sh` checks ours against nwn-bake's at the release
  pinned in `scripts/shared-files.sha256` (CI runs it with `--online`, which also checks the pins against nwn-bake). To take a
  new release's copies: `scripts/shared-files.sh --pin vX.Y.Z`.

## How the export draws the ground

The view follows the export closely; these are the parts that decide what a builder sees in the game (the engine's
`src/generator/`):

- **The mesh is a vertex every 0.5 m** (`RENDER_STEP`, `mdl.rs` `grid`), its heights read bilinearly between the area's samples
  0.625 m apart, so a mesh row can straddle a sample: a face's lowest or highest row may be gentler than the face.
- **Each face is walkable ground or steep at 50 degrees** (`WALKABLE_NZ`, a unit normal's up part of 0.64, `tile.rs` `part`).
  Steep faces take their texture from the paint itself, cut where it changes (`split.rs`) and drawn from three sides. Walkable
  faces take the ground's paint smoothed (`soft.rs`, this repository's `softpaint.js`), drawn from above.
- **The smoothing** is a Gaussian of 0.6 m over the paint as `soft.rs` reads it: at a face's foot (a sample at a corner of
  both steep and walkable cells, the steep ones rising from it, the walkable ones under about 40 degrees,
  the steep ones within 1.25 m steeper than 65 degrees; eased in over
  1.9 m along the foot from a foot that keeps it) the walkable
  ground's paint beside it, and inside a brush's fade its weights too (`foot_paint`, `footPaintAt` here), so a face's
  texture doesn't lie on the ground at its foot. Within 1.25 m of such a foot the export cuts its faces where the ground turns
  steeper than about 40 degrees at the foot, easing to 50 at 1.25 m (`foot_cut.rs`); the view draws steep by the same limit
  (`footSteepUp`). A rule changed in one must change in the other, with a test of the same case in both; the engine's
  `scripts/film-compare.sh` shows a change in the game, before and after.

By sending a pull request you agree to license your change under the MIT licence of this repository ([LICENSE](LICENSE)).

Report security problems privately: see [SECURITY.md](SECURITY.md).
