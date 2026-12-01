// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// What Open's list says when it has no areas, for each way the page runs. An area is saved as soon as it is made (save.js
// saveNew), on the engine's disk or, in the page that runs its engine itself (try/), in this browser: exporting has nothing to
// do with it.

/** Open's text for an empty list. `up`: the engine answers; `web`: it runs in this page; `team`: a team server; `viewing`:
 *  the user whose workspace an admin is looking at; `owner`: whose area this page edits by invite (guest.js); `needsEngine`:
 *  what to say without the engine (api.js NEEDS_ENGINE). */
export function emptyText({ up, web = false, team = false, viewing = null, owner = null, needsEngine }) {
    if (!up) return needsEngine;
    if (viewing) return `${viewing} has no areas.`;
    if (owner) return 'You have no areas of your own yet. Back to mine, then File, New area makes one.';
    if (web) return 'No areas in this browser yet. File, New area makes one, and this browser keeps it as you work.';
    if (team) return 'You have no areas yet. File, New area makes one, saved to your workspace as you work.';
    return 'No areas yet. File, New area makes one, saved as you work.';
}
