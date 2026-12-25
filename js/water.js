// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The Water tool: bodies of water, each filling the hollow around the point it was started at up to its level.

import { WET_DEPTH } from './area.js';
import { say } from './dom.js';
import { saveSoon } from './save.js';
import { edit, editLive } from './edits.js';
import { streamWater } from './streams.js';

/** What app.js gives this file (initWater): `area()` and `view`. */
let ctx = null;

// How much a body's level moves per pixel the pointer is dragged (m).
const LEVEL_PER_PIXEL = 0.03;

/** The Water tool's press at `p` (metres): starts a body there or takes the one clicked; Shift drains it. Returns what
 *  waterDrag() needs, or null. `e` is the pointer event. */
export function waterDown(e, p) {
    const a = ctx.area(),
        { i, j } = a.sampleAt(p.x, p.y);
    const body = a.bodyAt(i, j);
    if (
        body?.authoringCurveId ||
        streamWater(a, body) ||
        a.paintCurves?.some(c => ['stream', 'lake'].includes(c.generation?.kind) && c.generation.heights.some(([k]) => k === j * a.nx + i))
    ) {
        say('Edit or delete the saved curve to change its generated water.');
        return null;
    }
    if (e.shiftKey) {
        if (!body) return null;
        showWater(edit(a, { type: 'waterDrain', body: a.water.indexOf(body) }).wet);
        saveSoon();
        return null;
    }
    const ground = a.heights[j * a.nx + i];
    if (!body) {
        // A new body's drag sets its level in the same edit (and undo step).
        const cmd = { type: 'waterAdd', i, j, level: ground + 0.3 },
            live = editLive(a, cmd);
        showWater(live.result.wet);
        return { cmd, live, startY: e.clientY, startLevel: cmd.level, ground };
    }
    // A body that was there takes its edit (and undo step) with its first change of level: a click that only takes it changes
    // nothing, and must not empty Redo.
    const g = a.heights[body.j * a.nx + body.i];
    return {
        cmd: { type: 'waterLevel', body: a.water.indexOf(body), level: body.level },
        live: null,
        startY: e.clientY,
        startLevel: body.level,
        ground: g,
    };
}

/** Dragging up or down sets the body's level. `w` is what waterDown() gave. */
export function waterDrag(e, w) {
    const level = Math.max(w.ground + WET_DEPTH + 0.05, w.startLevel + (w.startY - e.clientY) * LEVEL_PER_PIXEL);
    if (!w.live) {
        if (level === w.cmd.level) return;
        w.cmd = { ...w.cmd, level };
        w.live = editLive(ctx.area(), w.cmd);
        showWater(w.live.result.wet);
    } else {
        w.cmd = { ...w.cmd, level };
        showWater(w.live.update(w.cmd)?.wet ?? null);
    }
    say(`Water level ${level.toFixed(2)} m (${(level - w.ground).toFixed(1)} m deep where you clicked)`);
}

/** Redraws the water after an edit flooded it again: the ground only where a sample got wetter or drier (`wet`, commands.js; a
 *  drag redrew the whole ground on every pointer move, 49 ms a move on a 32×32 area). */
export function showWater(wet) {
    ctx.view.updateWater();
    ctx.view.markDirty(wet, false);
}

/** Gives the Water tool the editor. */
export function initWater(c) {
    ctx = c;
}
