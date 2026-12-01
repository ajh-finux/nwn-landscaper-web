// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// Runs contain a grid start, length, underlay material, optional owned material,
// and optional underlay and owned blend values. Old runs imply hard paint. A later brush owns the samples it touches, even with the same texture.
// Copy only changed records so undo snapshots can share immutable curve data.
export function protectPaintCurves(area, samples, except) {
    if (!samples.size || !area.paintCurves.length) return;
    const keys = Array.from(samples).sort((a, b) => a - b);
    let changed = false;
    const curves = area.paintCurves.map(curve => {
        if (curve.id === except || (curve.authoringOnly && !curve.generation)) return curve;
        let index = 0,
            touched = false;
        const runs = [];
        for (const run of curve.runs) {
            const [start, count, under, ...owned] = run,
                end = start + count;
            while (keys[index] < start) index++;
            if (under < 0 || index === keys.length || keys[index] >= end) {
                runs.push(run);
                continue;
            }
            let pos = start;
            while (keys[index] < end) {
                const first = keys[index++];
                if (first > pos) runs.push([pos, first - pos, under, ...owned]);
                pos = first + 1;
                while (keys[index] === pos && pos < end) {
                    index++;
                    pos++;
                }
                runs.push([first, pos - first, -1, ...owned]);
            }
            if (pos < end) runs.push([pos, end - pos, under, ...owned]);
            touched = true;
        }
        if (!touched) return curve;
        changed = true;
        return { ...curve, runs };
    });
    if (changed) area.paintCurves = curves;
}

/** Whether a packed blend value names a valid secondary texture. Zero means hard paint. */
export function validRunBlend(v, paletteLength) {
    return Number.isInteger(v) && v >= 0 && v <= 65535 && (v === 0 || (v >= 256 && (v & 255) < paletteLength));
}

/** Adds sample k to compact, backward-compatible paint runs. Explicit ownership is needed for mixed adopted roads. */
export function appendPaintRun(runs, k, under, owned, underBlend = 0, ownedBlend = 0, explicit = false) {
    const data = underBlend || ownedBlend ? [under, owned, underBlend, ownedBlend] : explicit ? [under, owned] : [under];
    const tail = runs.at(-1);
    if (tail && tail[0] + tail[1] === k && tail.length === data.length + 2 && data.every((v, i) => v === tail[i + 2])) tail[1]++;
    else runs.push([k, 1, ...data]);
}
