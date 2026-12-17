// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The camera's orbit point put back on the ground before each move, and presses whose release the orbit controls never saw
// (camanchor.js, view.js anchorTarget and dropLostPointers): after a long session the point had drifted a metre from the camera,
// in the air, and the wheel, a drag and a turn all barely moved the view.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { anchorDistance, controlsInternals, moveOrbitPoint, releasePointer, PAN_STATES } = await import('../js/camanchor.js');
const THREE = await import('three');
const { OrbitControls } = await import('three/addons/controls/OrbitControls.js');

/** An element for the controls to listen on: `throws` makes releasing a capture fail, as for a pointer gone from the page. */
function element({ throws = false } = {}) {
    const listen = { addEventListener() {}, removeEventListener() {} };
    return {
        ...listen,
        style: {},
        ownerDocument: listen,
        getRootNode() {
            return listen;
        },
        setPointerCapture() {},
        releasePointerCapture() {
            if (throws) throw new Error('NotFoundError');
        },
    };
}

/** Orbit controls round the origin, the camera 20 m off, gliding (damped) as after a turn. */
function controls(opts) {
    const camera = new THREE.PerspectiveCamera(50, 1.6, 0.5, 4000);
    camera.position.set(0, 12, 16);
    const c = new OrbitControls(camera, element(opts));
    c.enableDamping = true;
    c.dampingFactor = 0.1;
    // (the editor's buttons: view.js)
    c.mouseButtons = { LEFT: -1, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.ROTATE };
    c.update();
    return { c, camera };
}

test('the orbit point goes where the view meets the ground, within the zoom limits', () => {
    assert.equal(anchorDistance({ hit: 42.5, min: 1, max: 500 }), 42.5);
    assert.equal(anchorDistance({ hit: 0.2, min: 1, max: 500 }), 1);
    assert.equal(anchorDistance({ hit: 2000, min: 1, max: 500 }), 500);
});

test('a view that meets no ground leaves the point where it is, however level it looks', () => {
    // An enclosed area's edge seen from 20 m up, 2 degrees down, past the area: a level under the camera would put the point
    // 573 m out, and a 10 degree turn would swing the camera 100 m.
    assert.equal(anchorDistance({ hit: null, min: 1, max: 1000 }), null);
    assert.equal(anchorDistance({ hit: Number.POSITIVE_INFINITY, min: 1, max: 1000 }), null);
});

test('moving the point stops a turn still gliding, which would swing round it', () => {
    const travel = clear => {
        const { c, camera } = controls();
        c._sphericalDelta.theta = 0.3; // what is left of a turn
        const start = camera.position.clone();
        const to = c.target
            .clone()
            .sub(camera.position)
            .normalize()
            .multiplyScalar(c.target.distanceTo(camera.position) * 60);
        if (clear) moveOrbitPoint(c, camera.position.clone().add(to));
        else c.target.copy(camera.position.clone().add(to));
        for (let k = 0; k < 120; k++) c.update();
        return camera.position.distanceTo(start);
    };
    // (left gliding, the camera swings round a point 60 times as far off: hundreds of metres)
    assert.ok(travel(false) > 100, `left to glide it lurches ${travel(false)} m`);
    assert.ok(travel(true) < 1e-6, `moved with moveOrbitPoint the camera stays (${travel(true)} m)`);
});

test('a point that stays put leaves the glide alone', () => {
    const { c } = controls();
    c._sphericalDelta.theta = 0.3;
    moveOrbitPoint(c, c.target.clone());
    assert.equal(c._sphericalDelta.theta, 0.3);
});

test("three's OrbitControls still has the parts the editor reaches into", () => {
    // (a three upgrade that renames one fails here, in CI; the editor then leaves them be: controlsInternals)
    const { c } = controls();
    assert.ok(controlsInternals(c), 'OrbitControls has _pointers, _onPointerUp, _onPointerMove and _sphericalDelta');
    assert.equal(controlsInternals({}), false);
    assert.doesNotThrow(() => releasePointer({}, 1));
    assert.equal(c.state, -1, 'no press: state -1 (NONE)');
    // Its pans: a middle-drag, a touch pan and a pinch with a pan.
    assert.deepEqual([...PAN_STATES], [2, 4, 5]);
});

test('a press whose release never came is let go as the controls let go of one', () => {
    for (const throws of [false, true]) {
        const { c } = controls({ throws });
        c.cursorStyle = 'grab';
        let ended = 0;
        c.addEventListener('end', () => ended++);
        c._onPointerDown({ pointerId: 1, pointerType: 'mouse', button: 2, clientX: 10, clientY: 10, pageX: 10, pageY: 10 });
        assert.deepEqual(c._pointers, [1]);
        assert.equal(c.state, 0, 'turning');
        releasePointer(c, 1);
        const how = throws ? 'when its capture cannot be released' : 'normally';
        assert.deepEqual(c._pointers, [], `${how}: no pointer held`);
        assert.equal(c.state, -1, `${how}: idle`);
        assert.equal(ended, 1, `${how}: the end of the move told`);
        assert.equal(c.domElement.style.cursor, 'grab', `${how}: the cursor back`);
        // (one not held: nothing)
        releasePointer(c, 7);
        assert.equal(ended, 1);
    }
});
