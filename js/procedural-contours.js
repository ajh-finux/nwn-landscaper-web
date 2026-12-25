// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// Trace local XY contour segments on the shared, physical height levels.
// Null samples break the line. Bounding the number of levels avoids a
// pathological imported grid monopolizing the browser.
export function traceContours(grid, datum, interval, emit) {
    if (!grid || !Number.isFinite(datum) || !Number.isFinite(interval) || interval <= 0) return;
    const { width, height, spacing, origin, values } = grid;
    const edges = [[0, 1], [1, 2], [2, 3], [3, 0]];
    const dx = [0, 1, 1, 0], dy = [0, 0, 1, 1];
    for (let j = 0; j < height - 1; j++) {
        for (let i = 0; i < width - 1; i++) {
            const k = j * width + i;
            const samples = [values[k], values[k + 1], values[k + width + 1], values[k + width]];
            if (!samples.every(Number.isFinite)) continue;
            const first = Math.floor((Math.min(...samples) + datum) / interval) + 1;
            const last = Math.floor((Math.max(...samples) + datum) / interval);
            if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || last - first > 256) continue;
            for (let level = first; level <= last; level++) {
                const localHeight = level * interval - datum;
                const low = samples.map(value => value < localHeight);
                const intersections = [];
                for (const [a, b] of edges) {
                    if (low[a] === low[b]) continue;
                    const t = (localHeight - samples[a]) / (samples[b] - samples[a]);
                    intersections.push([origin[0] + (i + dx[a] + t * (dx[b] - dx[a])) * spacing,
                        origin[1] + (j + dy[a] + t * (dy[b] - dy[a])) * spacing]);
                }
                const major = level % 5 === 0;
                const metres = level * interval;
                if (intersections.length === 2) {
                    emit(intersections[0], intersections[1], major, metres);
                } else if (intersections.length === 4) {
                    const d = samples.map(value => value - localHeight);
                    const sameDiagonal = d[0] * d[2] >= d[1] * d[3];
                    emit(intersections[0], intersections[sameDiagonal ? 1 : 3], major, metres);
                    emit(intersections[2], intersections[sameDiagonal ? 3 : 1], major, metres);
                }
            }
        }
    }
}
