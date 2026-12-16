// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The compass in a corner of the 3D view (plenarius/nwn-landscaper#363): its needle points north (the area's y+) as the camera
// turns; a click turns the view to face north. The pointer's ground position is the status line's.

const SVG = 'http://www.w3.org/2000/svg';
/** The letters round the dial: their angle clockwise from north. */
const POINTS = [
    ['N', 0],
    ['E', 90],
    ['S', 180],
    ['W', 270],
];
const R = 21;

/**
 * Degrees clockwise from north the camera faces, from its world matrix's `elements` (three.js: x east, y up, z south). The
 * ground under the screen's up: its forward and up axes together, so it holds looking straight down and looking level alike.
 */
export function headingOf(e) {
    const east = e[4] - e[8],
        north = -(e[6] - e[10]);
    if (Math.hypot(east, north) < 1e-9) return 0;
    const deg = (Math.atan2(east, north) * 180) / Math.PI;
    return deg < 0 ? deg + 360 : deg;
}

/** The turn (radians, as View.orbitBy takes it) that brings a camera at offset (`x`, `z`) from what it looks at round to face north
 *  the short way: north is -z, so the camera goes south of its target. */
export function turnToNorth(x, z) {
    return -Math.atan2(x, z);
}

/** Puts the compass in `container` over `view`. */
export function initCompass(view, container) {
    const button = document.createElement('button');
    button.type = 'button';
    button.id = 'compass';
    button.title = 'Compass: the needle points north (y up the area, x east). Click to face north.';
    button.setAttribute('aria-label', 'Face north');
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('viewBox', '-28 -28 56 56');
    svg.setAttribute('aria-hidden', 'true');
    const dial = document.createElementNS(SVG, 'g');
    const ring = document.createElementNS(SVG, 'circle');
    ring.setAttribute('r', R + 4);
    ring.setAttribute('class', 'compass-ring');
    dial.append(ring);
    for (const deg of [45, 135, 225, 315]) {
        const t = document.createElementNS(SVG, 'line');
        t.setAttribute('y1', -(R + 4));
        t.setAttribute('y2', -(R + 1));
        t.setAttribute('transform', `rotate(${deg})`);
        t.setAttribute('class', 'compass-tick');
        dial.append(t);
    }
    const south = document.createElementNS(SVG, 'path');
    south.setAttribute('d', 'M -4 0 L 0 13 L 4 0 Z');
    south.setAttribute('class', 'compass-south');
    const north = document.createElementNS(SVG, 'path');
    north.setAttribute('d', 'M -4 0 L 0 -13 L 4 0 Z');
    north.setAttribute('class', 'compass-north');
    dial.append(south, north);
    const letters = POINTS.map(([s, deg]) => {
        const t = document.createElementNS(SVG, 'text');
        t.textContent = s;
        const a = (deg * Math.PI) / 180;
        t.setAttribute('x', (Math.sin(a) * R).toFixed(2));
        t.setAttribute('y', (-Math.cos(a) * R).toFixed(2));
        t.setAttribute('class', s === 'N' ? 'compass-n' : 'compass-letter');
        dial.append(t);
        return t;
    });
    svg.append(dial);
    button.append(svg);
    container.append(button);

    let shown = null;
    const update = () => {
        view.camera.updateMatrixWorld();
        const h = Math.round(headingOf(view.camera.matrixWorld.elements) * 10) / 10;
        if (h === shown) return;
        shown = h;
        dial.setAttribute('transform', `rotate(${-h})`);
        // (the letters stay upright)
        for (const t of letters) t.setAttribute('transform', `rotate(${h} ${t.getAttribute('x')} ${t.getAttribute('y')})`);
        button.dataset.heading = String(h);
    };
    view.controls.addEventListener('change', update);
    update();

    let turning = 0;
    button.addEventListener('click', () => {
        cancelAnimationFrame(turning);
        const off = view.camera.position.clone().sub(view.controls.target);
        const total = turnToNorth(off.x, off.z);
        if (Math.abs(total) < 1e-4) return;
        const start = performance.now(),
            ms = 250;
        let done = 0;
        const step = now => {
            const t = Math.min(1, (now - start) / ms),
                eased = t * (2 - t);
            view.orbitBy(total * eased - total * done, 0);
            done = eased;
            if (t < 1) turning = requestAnimationFrame(step);
        };
        turning = requestAnimationFrame(step);
    });
    return { update };
}
