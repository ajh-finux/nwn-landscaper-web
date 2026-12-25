// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// A stream's water for the AI that cuts it: the levels worked out from its ground, as the Draw tool's Step down slopes does, and
// where it holds water once cut. A bed that stays dry down part of its line is allowed (a cliff's face), so nothing refuses it.

import { SPACING } from '../js/area.js';
import { fallColumns } from '../js/falls.js';
import { curvePath } from '../js/roads.js';
import { lowestDryGround, streamWater, wetStream } from '../js/streams.js';
import { outletLeak, stepsOf, withoutSteps } from '../js/streamsteps.js';

/** The shortest dry stretch worth telling (m): a fall's own face is shorter or as long as its drop. */
const DRY_MIN = 3;

/** How much of a fall must lie outside the beds for a spill (m). */
const SPILL_MIN = 1;
/** Spills closer together than this (m) are told as one. */
const SPILL_APART = 4;

const round = v => Math.round(v * 100) / 100;

/** What a stream's command takes for `anchors` with water `water` deep, its levels from the ground along it (`own`: its record
 *  when it is cut again): stepping down where the ground falls, or one level. */
export function wetFields(area, anchors, { width, depth, water }, own = null) {
    // (one Draw set to flow from its first point steps that way again)
    const fromFirst = !!own?.fromFirst,
        plan = stepsOf(area, anchors, { width, depth, water, fromFirst }, own);
    const leak = plan && outletLeak(area, anchors, { width, depth, water, fromFirst }, own);
    if (leak)
        throw new Error(
            `the ${leak.level.toFixed(2)} m water it leaves would all run out down it: no ground along it holds that water back. The highest ` +
                `before it falls away is at (${leak.x.toFixed(1)}, ${leak.y.toFixed(1)}), ${leak.ground.toFixed(2)} m at its lowest across ` +
                `the stream. Raise a sill there to ${(leak.level + 0.3).toFixed(1)} m or more, ${Math.ceil(width) + 8} m across the stream ` +
                'and 5 m along it, and cut it again: it steps down past the sill by itself. Or lower the water it leaves',
        );
    if (plan) return { anchors: plan.anchors, level: plan.level, depth: plan.depth, faces: plan.faces };
    const bare = withoutSteps(anchors),
        low = lowestDryGround(area, curvePath(bare), width, own);
    if (low === null) throw new Error('the stream runs only through other water: it has no ground of its own to hold its water in');
    return { anchors: bare, ...wetStream(low, depth, water) };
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

/** Where stream `s`'s water falls out over its bank, not down its own steps: `[{ from, to, drop_m }]`. The game draws a fall there.
 *  A fall is one when it crosses SPILL_MIN or more of dry ground outside every bed, and strays from them or lands past the next part
 *  down (the edge of a proper one runs beside its own bed). Not off the stream's ends, where it may run over a cliff. */
export function spillsOf(area, s) {
    const { nx } = area,
        own = new Set(s.bed.map(e => e[0])),
        beds = new Set(area.curves.flatMap(c => (c.featureKind === 'stream' ? c.bed.map(e => e[0]) : []))),
        levels = [s.level, ...s.anchors.map(p => p.section?.level)].filter(l => l != null),
        ends = [s.anchors[0], s.anchors.at(-1)],
        at = ([x, y]) => Math.round(y / SPACING) * nx + Math.round(x / SPACING),
        // (more than two samples from any bed)
        far = p => {
            for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) if (beds.has(at(p) + j * nx + i)) return false;
            return true;
        },
        out = [];
    for (const c of fallColumns(area)) {
        // (one drawn by hand is meant)
        if (!c.step || !own.has(at(c.start)) || ends.some(e => Math.hypot(e.x - c.start[0], e.y - c.start[1]) <= s.width)) continue;
        const dry = c.points.filter(p => !beds.has(at(p)) && Number.isNaN(area.surfaceLevel[at(p)])),
            [a, b] = [c.points[0], c.points.at(-1)],
            past = levels.some(l => l < a[2] - 0.1 && l > c.foot[2] + 0.1);
        if ((dry.length / c.points.length) * Math.hypot(b[0] - a[0], b[1] - a[1]) < SPILL_MIN || !(past || dry.some(far))) continue;
        // (one spill is many columns side by side)
        if (out.some(o => Math.hypot(o.from.x - c.start[0], o.from.y - c.start[1]) < SPILL_APART)) continue;
        const place = p => ({ x: round(p[0]), y: round(p[1]) });
        out.push({ from: place(c.start), to: place(c.foot), drop_m: round(a[2] - c.foot[2]) });
    }
    return out;
}

/** How much more ground (m²) other water covers before it is told as run out. */
const FLOOD_MIN = 60;

/** The ground (samples) each of `area`'s own bodies of water covers, a stream's left out: `[{ body, wet }]`. */
export function pondsOf(area) {
    return area.water
        .filter(b => !streamWater(area, b))
        .map(body => {
            let wet = 0;
            area.flood(body, undefined, () => wet++);
            return { body, wet };
        });
}

/** The lakes and seas a cut let out over ground they didn't cover (`before`: pondsOf's from before it, `bed` its samples): `{ ran_out,
 *  ran_out_note }`, or nothing. */
export function floodReport(area, before, bed) {
    const ran = pondsOf(area).flatMap(({ body, wet }) => {
        const was = before.find(b => b.body.id === body.id);
        if (!was) return [];
        const more = (wet - was.wet - bed.length) * SPACING * SPACING;
        return more < FLOOD_MIN ? [] : [{ level_m: round(body.level), over_m2: Math.round(more) }];
    });
    return ran.length
        ? {
              ran_out: ran,
              ran_out_note:
                  'The cut let this water out over ground beyond its bed: undo it, raise the ground where it leaves that water, or keep the bed ' +
                  'clear of its shore.',
          }
        : {};
}

/** What draw_stream says of cut stream `s`'s water; nothing for a dry one. */
export function waterReport(area, s) {
    if (s.level == null) return {};
    const { levels, dry } = waterAlong(area, s),
        spills = spillsOf(area, s);
    return {
        water: { levels_m: levels },
        ...(dry.length && {
            dry,
            dry_note:
                'No water lies along `dry`: the ground there stands `ground_over_water_m` over the level. Down a cliff that is right ' +
                '(draw_waterfall pours over it); elsewhere use `water_depth`, cut deeper than that, or raise the level.',
        }),
        ...(spills.length && {
            spills,
            spills_note:
                'Its water falls out over its bank at each `from`, down to `to`: raise the ground between them, move the step ' +
                'below it, or use `water_depth`.',
        }),
    };
}
