// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import test from 'node:test';
import { selectContextItems } from '../js/select-context.js';

test('Select secondary-click resolves placed scenery and original things for host and guest without local edits', async () => {
    for (const host of [true, false]) {
        let tool = 'select',
            object = { id: 8, model: '@import:tree' },
            thing = null;
        const sent = [];
        const ctx = {
            tool: () => tool,
            readOnly: () => true, // shared mode locks local tools
            view: { pickObject: () => object, pickThing: () => thing },
            selectTool: t => (tool = t),
            thingsTool: { pick: () => assert.fail('must not enter local editor') },
        };
        const shared = {
            active: true,
            host,
            selectObjectMenu: identity => [{ label: 'Delete', run: async () => sent.push({ type: 'remove', identity }) }],
        };
        let items = selectContextItems(ctx, shared, 1, 2);
        assert.deepEqual(
            items.map(i => i.label),
            ['Delete'],
        );
        await items[0].run();
        // An original marker over imported scenery still opens its own menu.
        thing = 'door:7';
        items = selectContextItems(ctx, shared, 1, 2);
        await items[0].run();
        assert.deepEqual(sent, [
            { type: 'remove', identity: 'object:8' },
            { type: 'remove', identity: 'original:door:7' },
        ]);
        assert.equal(tool, 'select');
        object = null;
        thing = null;
        assert.deepEqual(selectContextItems(ctx, shared, 1, 2), []);
    }
});

test('local Select retains the explicit properties action, but deletion stays in Select', () => {
    let tool = 'select',
        picked;
    const ctx = {
        tool: () => tool,
        readOnly: () => false,
        view: { pickObject: () => null, pickThing: () => 5 },
        selectTool: t => (tool = t),
        thingsTool: { pick: hit => (picked = hit) },
    };
    const shared = { active: false, selectObjectMenu: () => [{ label: 'Delete', run() {} }] };
    const items = selectContextItems(ctx, shared, 1, 2);
    items[1].run();
    assert.equal(tool, 'select');
    items[0].run();
    assert.equal(tool, 'things');
    assert.equal(picked, 5);
    assert.equal(selectContextItems(ctx, shared, 1, 2), null);
});

test('Select falls through an empty object menu to the spline menu, but retains a real object menu', () => {
    const ctx = {
        tool: () => 'select',
        readOnly: () => false,
        view: { pickThing: () => null, pickObject: () => ({ id: 7 }) },
    };
    const spline = [{ label: 'Edit spline', run() {} }];
    let objectItems = [];
    let calls = 0;
    const shared = {
        selectObjectMenu: () => objectItems,
        selectSplineMenu: (x, y) => {
            assert.deepEqual([x, y], [4, 5]);
            calls++;
            return spline;
        },
    };
    assert.equal(selectContextItems(ctx, shared, 4, 5), spline);
    objectItems = [{ label: 'Delete', run() {} }];
    assert.equal(selectContextItems(ctx, shared, 4, 5), objectItems);
    assert.equal(calls, 1);
    ctx.tool = () => 'paint';
    assert.equal(selectContextItems(ctx, shared, 4, 5), null);
});
