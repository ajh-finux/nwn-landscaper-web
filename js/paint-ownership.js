// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// Runs contain a grid start, length, and the material beneath an authored
// curve. A later brush owns the samples it touches, even with the same texture.
// Copy only changed records so undo snapshots can share immutable curve data.
export function protectPaintCurves(area, samples, except) {
    if (!samples.size || !area.paintCurves.length) return;
    const keys = Array.from(samples).sort((a, b) => a - b);
    let changed = false;
    const curves = area.paintCurves.map(curve => {
        if (curve.id === except) return curve;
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
