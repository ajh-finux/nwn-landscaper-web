// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

export function precisionStep(value, label = 'Step') {
    const step = Number(value);
    if (!Number.isFinite(step) || step < 0.1 || step > 100) throw new Error(`${label} must be 0.1–100 m.`);
    return step;
}
const clean = n => Number(n.toPrecision(14));
// Snap one group reference, preserving every member's relative layout.
// Bounds concern member origins, matching the existing atomic move backend.
export function precisionDelta(delta, settings, members, area) {
    if (!Number.isFinite(delta.dx) || !Number.isFinite(delta.dy)) throw new Error('Enter a finite east and north offset.');
    if (!['free', 'east-west', 'north-south'].includes(settings.axis)) throw new Error('Choose a movement axis.');
    const spacing = precisionStep(settings.spacing, 'Grid spacing'),
        poses = [...members];
    function bounded(value, axis, size) {
        let min = -size,
            max = size;
        for (const pose of poses) {
            if (!Number.isFinite(pose[axis]) || pose[axis] < 0 || pose[axis] > size) throw new Error('Selection is outside the map.');
            min = Math.max(min, -pose[axis]);
            max = Math.min(max, size - pose[axis]);
        }
        if (!settings.snap) return Math.max(min, Math.min(max, value));
        if (value === 0) return 0; // Enabling Snap alone never starts a move.
        const reference = poses[0]?.[axis] ?? 0;
        const low = Math.ceil((reference + min) / spacing - 1e-10),
            high = Math.floor((reference + max) / spacing + 1e-10);
        if (low > high) return 0;
        let index = Math.max(low, Math.min(high, Math.round((reference + value) / spacing)));
        let snapped = clean(index * spacing - reference);
        // Floating-point edge cases must still obey the backend's exact bounds.
        if (!poses.every(p => p[axis] + snapped >= 0 && p[axis] + snapped <= size)) {
            index += snapped < 0 ? 1 : -1;
            if (index < low || index > high) return 0;
            snapped = clean(index * spacing - reference);
        }
        if (Math.sign(snapped) !== Math.sign(value) && snapped !== 0) return 0;
        return snapped || 0;
    }
    return {
        dx: bounded(settings.axis === 'north-south' ? 0 : delta.dx, 'x', area.sizeX),
        dy: bounded(settings.axis === 'east-west' ? 0 : delta.dy, 'y', area.sizeY),
    };
}
