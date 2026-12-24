// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// A stream's water for the AI that cuts it: the levels worked out from its ground, as the Draw tool's Step down slopes does, and
// where it holds water once cut. A bed that stays dry down part of its line is allowed (a cliff's face), so nothing refuses it.

import { SPACING } from '../js/area.js';
import { curvePath } from '../js/roads.js';
import { lowestDryGround, wetStream } from '../js/streams.js';
import { stepsOf, withoutSteps } from '../js/streamsteps.js';

/** The shortest dry stretch worth telling (m): a fall's own face is shorter or as long as its drop. */
const DRY_MIN = 3;

const round = v => Math.round(v * 100) / 100;

/** What a stream's command takes for `anchors` with water `water` deep, its levels from the ground along it (`own`: its record
 *  when it is cut again): stepping down where the ground falls, or one level. */
export function wetFields(area, anchors, { width, depth, water }, own = null) {
    const plan = stepsOf(area, anchors, { width, depth, water }, own);
    if (plan) return { anchors: plan.anchors, level: plan.level, depth: plan.depth, faces: plan.faces };
    const bare = withoutSteps(anchors),
        low = lowestDryGround(area, curvePath(bare), width, own);
    if (low === null) throw new Error('the stream runs only through other water: it has no ground of its own to hold its water in');
    return { anchors: bare, ...wetStream(low, depth, water) };
}

/** How far over their water the levels a stream's sections are given run down a face (streams.js `faces`), null with none: only
 *  below a step. Without it any rise that deep along the line was taken for a cliff, and left dry with the water stopped at it. */
export function facesFor(anchors, depth) {
    const parts = anchors.slice(1, -1).flatMap(p => p.section ?? []);
    return parts.some(v => v.level != null) ? Math.max(depth, ...parts.map(v => v.depth ?? 0)) : null;
}

/** Stream `s` as it lies in `area`: `{ levels }`, its water's along its line, and `dry`, the stretches of DRY_MIN or more without
 *  any: `{ from, to, ground_over_water_m }`, the last how far the ground there stands over that part's level. */
export function waterAlong(area, s) {
    const path = curvePath(s.anchors),
        levels = [],
        dry = [];
    // (the ground before the cut, where this stream's own bed knows it)
    const under = new Map((s.bed ?? []).map(e => [e[0], e[1]]));
    let level = s.level,
        next = 1,
        run = null;
    const end = () => {
        if (run?.length >= DRY_MIN) dry.push({ from: run.from, to: run.to, ground_over_water_m: round(run.over) });
        run = null;
    };
    for (const [n, p] of path.entries()) {
        while (next < s.anchors.length - 1 && Math.hypot(p.x - s.anchors[next].x, p.y - s.anchors[next].y) < SPACING / 2) {
            level = s.anchors[next].section ? (s.anchors[next].section.level ?? s.level) : level;
            next++;
        }
        const i = Math.round(p.x / SPACING),
            j = Math.round(p.y / SPACING);
        if (i < 0 || j < 0 || i >= area.nx || j >= area.ny) continue;
        const k = j * area.nx + i,
            w = area.waterLevel[k],
            at = { x: round(p.x), y: round(p.y) };
        if (Number.isFinite(w) && w > area.heights[k]) {
            if (levels.at(-1) !== round(w)) levels.push(round(w));
            end();
            continue;
        }
        const over = (under.get(k) ?? area.heights[k]) - level;
        if (!run) run = { from: at, to: at, length: 0, over };
        else {
            run.length += Math.hypot(p.x - path[n - 1].x, p.y - path[n - 1].y);
            run.to = at;
            run.over = Math.max(run.over, over);
        }
    }
    end();
    return { levels, dry };
}

/** What draw_stream says of cut stream `s`'s water; nothing for a dry one. */
export function waterReport(area, s) {
    if (s.level == null) return {};
    const { levels, dry } = waterAlong(area, s);
    return {
        water: { levels_m: levels },
        ...(dry.length && {
            dry,
            dry_note:
                'No water lies along `dry`: the ground there stands `ground_over_water_m` over the level. Down a cliff that is right ' +
                '(draw_waterfall pours over it); elsewhere use `water_depth`, cut deeper than that, or raise the level.',
        }),
    };
}
