// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The Draw tool's waterfalls: a lip drawn by hand where water should pour over, for a fall the export doesn't find by itself
// (it finds one wherever water spills over a drop into lower water, falls.js). The engine throws a sheet of water over the lip
// to the side whose ground is lower, down to the ground or `height` metres, and puts the game's waterfall sound at its foot
// unless `sound` is false. No heights or paint: the record is the lip, its points every LIP_STEP metres along the curve, so
// the editor and the engine read the same line.

import { checkAnchors, curvePath } from './roads.js';
import { checkSections } from './sections.js';
import * as dm from './dmath.js';

/** The most metres a drawn fall drops (0: to the ground). */
export const FALL_HEIGHT_MAX = 200;
/** Metres between a lip's points. */
const LIP_STEP = 0.5;

const finite = v => typeof v === 'number' && Number.isFinite(v);
const mm = v => Math.round(v * 1000) / 1000;

/** The lip through `anchors`: [x, y] points about LIP_STEP apart, first anchor to last. */
export function lipOf(anchors) {
    const path = curvePath(anchors),
        out = [[mm(path[0].x), mm(path[0].y)]];
    let run = 0;
    for (let k = 1; k < path.length; k++) {
        run += dm.hypot(path[k].x - path[k - 1].x, path[k].y - path[k - 1].y);
        if (run >= LIP_STEP || k === path.length - 1) {
            out.push([mm(path[k].x), mm(path[k].y)]);
            run = 0;
        }
    }
    return out;
}

/** Waterfall command `cmd` (`{ anchors, height?, sound? }`) as the record `id` keeps, or an error: its lip inside the area. */
export function waterfallRecord(area, cmd, id) {
    const anchors = checkAnchors(cmd.anchors);
    checkSections(anchors, 'waterfall');
    if (cmd.height != null && !(finite(cmd.height) && cmd.height >= 0 && cmd.height <= FALL_HEIGHT_MAX))
        throw new Error(`a waterfall drops 0 (to the ground) to ${FALL_HEIGHT_MAX} m`);
    if (cmd.sound != null && typeof cmd.sound !== 'boolean') throw new Error('sound is true or false');
    const lip = lipOf(anchors);
    if (lip.some(([x, y]) => x < 0 || y < 0 || x > area.sizeX || y > area.sizeY)) throw new Error("a waterfall's lip lies inside the area");
    if (dm.hypot(lip.at(-1)[0] - lip[0][0], lip.at(-1)[1] - lip[0][1]) < 0.3 && lip.length < 3)
        throw new Error("a waterfall's lip is longer than that");
    const out = { id, featureKind: 'waterfall', anchors, lip };
    if (cmd.height > 0) out.height = cmd.height;
    if (cmd.sound === false) out.sound = false;
    return out;
}

/** Whether `c` is a waterfall record as a saved area holds it. */
export function validWaterfall(c) {
    if (c?.featureKind !== 'waterfall' || !Number.isInteger(c.id) || c.id < 1) return false;
    try {
        checkSections(checkAnchors(c.anchors), 'waterfall');
    } catch {
        return false;
    }
    if (c.height !== undefined && !(finite(c.height) && c.height > 0 && c.height <= FALL_HEIGHT_MAX)) return false;
    if (c.sound !== undefined && c.sound !== false) return false;
    return (
        Array.isArray(c.lip) &&
        c.lip.length >= 2 &&
        c.lip.length <= 4096 &&
        c.lip.every(p => Array.isArray(p) && p.length === 2 && p.every(finite))
    );
}

/** The area's drawn waterfalls as the engine takes them (its header's `falls`), or undefined when there are none. Keys in
 *  this order: the engine's saved-area reading (editor_area.rs falls_of) writes them so. */
export function fallsForExport(area) {
    const falls = area.curves
        .filter(c => c.featureKind === 'waterfall')
        .map(c => ({ height: c.height ?? 0, lip: c.lip, sound: c.sound !== false }));
    return falls.length ? falls : undefined;
}
