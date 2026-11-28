// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import test from 'node:test';
import './browser.js';

const { canvasInput } = await import('../js/canvas-input.js');

for (const gesture of ['Alt-click', 'armed eyedropper']) {
    test(`shared ${gesture} samples locally and the next click paints the sample`, () => {
        const point = { x: 12, y: 18 };
        const commands = [];
        const samples = [];
        let picking = gesture === 'armed eyedropper';
        let texture = 'grass';
        const input = canvasInput(
            {
                area: () => ({ sampleAt: () => ({ i: 0, j: 0 }), heightAt: () => 0 }),
                tool: () => 'paint',
                paintTexture: () => texture,
                sizeIn: { value: 2 },
                strengthIn: { value: 0.5 },
                picking: () => picking,
                setPicking: value => { picking = value; },
                pickTexture: p => {
                    samples.push(p);
                    texture = 'floorCobble';
                },
            },
            command => commands.push(command),
        );
        assert.equal(input.down({ altKey: gesture === 'Alt-click' }, point), true);
        input.move({}, point);
        input.dab();
        input.up();
        assert.deepEqual(samples, [point]);
        assert.equal(picking, false);
        assert.deepEqual(commands, []);
        input.down({}, point);
        input.up();
        assert.equal(commands.length, 1);
        assert.equal(commands[0].texture, 'floorCobble');
    });
}
