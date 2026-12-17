// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Where the camera's orbit point goes before each move (view.js anchorTarget), and the orbit controls' presses let go when their
// release never reached them (view.js dropLostPointers). The orbit controls zoom toward that point, pan in steps of the distance
// to it and turn round it, but never move it onto the ground: after a while of zooming and panning it was a metre from the
// camera, up in the air or under the ground, and the wheel, a drag and a turn all barely moved the view.

/** OrbitControls' state with no press, and its states that move the view across (a middle-drag, a touch pan, a pinch). */
const NONE = -1;
export const PAN_STATES = new Set([2, 4, 5]);

/**
 * How far from the camera, along the line it looks down, the orbit point goes: where that line meets the ground (`hit`, its
 * distance), kept within the zoom's `min` and `max`. Null leaves the point where it is: the line meets no ground (it looks
 * past the area, or level), and a point put out on some level there would be far off, every turn swinging the area away.
 */
export function anchorDistance({ hit, min, max }) {
    if (hit == null || !Number.isFinite(hit)) return null;
    return Math.min(max, Math.max(min, hit));
}

/** Whether OrbitControls `c` has the parts of its own the editor reaches into (three r186's). An upgrade that renames one
 *  leaves the editor using them not at all, rather than failing on every release. */
export function controlsInternals(c) {
    return (
        Array.isArray(c?._pointers) &&
        typeof c._onPointerUp === 'function' &&
        typeof c._onPointerMove === 'function' &&
        typeof c._sphericalDelta?.set === 'function'
    );
}

/** Moves the orbit point of controls `c` to `to`. A turn still gliding (damping) stops: what is left of it would swing the
 *  camera round the new point, as much further as that point is further off. */
export function moveOrbitPoint(c, to) {
    if (c.target.distanceToSquared(to) < 1e-8) return;
    c.target.copy(to);
    if (typeof c._sphericalDelta?.set === 'function') c._sphericalDelta.set(0, 0, 0);
}

/** Lets OrbitControls `c` go of pointer `id` as its own release does: the controls kept it pressed, so ignored every later press. */
export function releasePointer(c, id) {
    if (!controlsInternals(c) || !c._pointers.includes(id)) return;
    try {
        c._onPointerUp({ pointerId: id });
    } catch {
        // (a pointer gone from the page: its capture can't be released, so the rest of the release by hand, as the controls do it)
        const k = c._pointers.indexOf(id);
        if (k >= 0) c._pointers.splice(k, 1);
        if (c._pointers.length) return;
        const doc = c.domElement.ownerDocument;
        doc.removeEventListener('pointermove', c._onPointerMove);
        doc.removeEventListener('pointerup', c._onPointerUp);
        c.dispatchEvent({ type: 'end' });
        c.state = NONE;
        if (c._cursorStyle === 'grab') c.domElement.style.cursor = 'grab';
    }
}
