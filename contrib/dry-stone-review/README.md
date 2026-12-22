# Dry Stone wall maintainer review: web editor

Source review drop, not a runnable integration, release candidate, or pull request.
The source snapshots cover the wall fitter, plan shapes, tapered ends, mitres,
junctions, placement snapping, gate insertion/preview, export payload, and focused
tests. Selected integration diffs show editor insertion points and are examples
against their original working bases, not patches claimed to apply to this branch.
Do not apply all diffs as a stack. The engine companion is on the same-named
review branch of ajh-finux/nwn-landscaper.

The matching editor and engine need to be ported onto current upstream and built
together. Recheck real mouse placement, undo, save/reopen, native collision at
walls and gates, and long-wall bake before considering an integration PR. Tests
are included for review; this publication does not assert they run on this branch.

Only authored source, tests and selected review diffs are included. Fieldstone
and moss image assets, where present, are CC0: fieldstone atlas source is
ambientCG Rock063/Rock010, and moss attribution is in its adjacent license file.
No private reference photographs, game resources or map data are included.
