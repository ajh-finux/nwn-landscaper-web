// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { blockStorage, engine } from './browser.js';
import { foundryAdapter } from '../js/foundry-companion.js';
import { suiteRegistry, switcher } from '../js/suite.js';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');

test('paving source is the unmodified public finux-cobble-v4 generator', () => {
    const source = readFileSync(new URL('../js/texture-foundry-material.js', import.meta.url));
    assert.equal(hash(source), 'e53e2aa9b0edc853b8e1a7f04eb71396a2879713e429772ec10b09eb6416aacb');
});

test('return during Foundry import cancels before canvas creation', async () => {
    const shown = [];
    const nav = switcher(suiteRegistry([foundryAdapter]), item => shown.push(item.id));
    const opening = nav.select('texture-foundry');
    assert(await nav.select('landscaper'));
    assert.equal(await opening, false);
    assert.deepEqual(shown, ['landscaper']);
    await assert.rejects(foundryAdapter.open({ signal: AbortSignal.abort() }), { name: 'AbortError' });
});

test('local condition and channel changes reproduce public RGBA and leave no draft on return', async t => {
    engine.reset();
    blockStorage(true);
    const create = document.createElement;
    const previous = globalThis.ImageData;
    t.after(() => {
        document.createElement = create;
        if (previous === undefined) delete globalThis.ImageData;
        else globalThis.ImageData = previous;
        blockStorage(false);
    });
    let digest;
    globalThis.ImageData = class {
        constructor(data, width, height) {
            assert(data instanceof Uint8ClampedArray);
            assert.deepEqual([width, height, data.length], [128, 128, 65536]);
            this.data = data;
        }
    };
    document.createElement = tag => {
        const node = create(tag);
        if (tag === 'canvas') node.getContext = () => ({
            putImageData(image, x, y) {
                assert.deepEqual([x, y], [0, 0]);
                digest = hash(image.data);
            },
        });
        return node;
    };
    let view;
    const nav = switcher(suiteRegistry([foundryAdapter]), (_, current) => { view = current; });
    assert(await nav.select('texture-foundry'));
    const nodes = e => [e, ...e.children.flatMap(nodes)];
    const all = nodes(view.root);
    const [condition, environment, channel] = all.filter(e => e.tagName === 'SELECT');
    assert.equal(view.focusTarget, condition);
    assert(all.some(e => e.textContent.includes('Not installed')));
    const recipe = all.find(e => e.tagName === 'PRE');
    const initial = recipe.textContent;
    const original = 'be8d4aac4b26f261fe605cf71198adb1b69519a85199395279016a4b8f865133';
    assert.equal(digest, original);
    condition.value = 'ruin';
    condition.onchange();
    environment.value = 'underdark';
    environment.onchange();
    assert.equal(digest, '33cd918fe8306256502dddbce95a3b5200a76c0a6c7e36420764230fdf28ab79');
    const ruin = JSON.parse(recipe.textContent);
    assert.equal(ruin.format, 'finux-texture-recipe/v1');
    assert.equal(ruin.algorithm, 'finux-cobble-v4');
    assert.equal(ruin.status, 'draft');
    assert.equal(ruin.settings.deterioration, 95);
    assert.equal(ruin.settings.environment, 'underdark');
    assert.deepEqual(ruin.patches, [{ tx: 0, ty: 0, size: 128, worldBounds: [0, 0, 4, 4] }]);
    channel.value = 'normal';
    channel.onchange();
    assert.equal(digest, 'c3d77799e329d7b0f8b89dea0694c15ab8415461e08d1ec19308e0cd4c2bbad5');
    assert.deepEqual(JSON.parse(recipe.textContent), ruin);
    assert(await nav.select('landscaper'));
    for (const control of [condition, environment, channel]) assert.equal(control.onchange, null);
    assert(await nav.select('texture-foundry'));
    assert.equal(digest, original);
    assert.equal(nodes(view.root).find(e => e.tagName === 'PRE').textContent, initial);
    assert(await nav.select('landscaper'));
    assert.deepEqual(engine.log, []);
});
