// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The Select tool's list of what is in the area (thinglist.js): which group each kind goes in, the names and resrefs shown,
// the filter, folded groups, and the rows in sight of a long list.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { Area } = await import('../js/area.js');
const { selectables } = await import('../js/selection.js');
const { LIST_GROUPS, ROW_HEIGHT, groupOf, listEntries, listRows, rowWindow } = await import('../js/thinglist.js');

function busy() {
    const a = new Area('list', 4, 4);
    a.objects.push(
        { id: 1, model: 'tnp_tree_t21', x: 5, y: 5, bearing: 0, scale: 1, baked: true },
        { id: 2, model: 'plc_chest1', x: 6, y: 5, bearing: 0, scale: 1, baked: false },
    );
    a.things.push(
        { id: 1, kind: 'creature', blueprint: 'nw_wolf', label: 'Wolf', x: 1, y: 1, tag: 'WOLF_A' },
        { id: 2, kind: 'trigger', fields: { Type: 1 }, x: 2, y: 2, tag: 'TO_TOWN', outline: [] },
        { id: 3, kind: 'trigger', x: 3, y: 3, tag: 'TRAP_1', outline: [] },
        { id: 4, kind: 'waypoint', blueprint: 'nw_waypoint001', x: 4, y: 4, name: 'Post', tag: 'WP_POST' },
        { id: 5, kind: 'placeable', blueprint: 'plc_barrel', x: 4, y: 4 },
    );
    const ghosts = [{ key: 'Door List:0', kind: 'door', resref: 'tm_door01', tag: 'DOOR_IN', name: 'Inn door', x: 9, y: 9 }];
    return selectables(a, ghosts);
}

test("each kind goes in its group, one Show menu tick's whole scope: Place's placeables with its scenery, transitions with triggers", () => {
    const by = new Map(busy().map(s => [s.identity, groupOf(s)]));
    assert.equal(by.get('object:1'), 'scenery');
    assert.equal(by.get('object:2'), 'scenery');
    assert.equal(by.get('thing:1'), 'creature');
    assert.equal(by.get('thing:2'), 'trigger');
    assert.equal(by.get('thing:3'), 'trigger');
    assert.equal(by.get('thing:5'), 'placeable');
    assert.equal(by.get('original:Door List:0'), 'door');
    for (const g of new Set(by.values()))
        assert.ok(
            LIST_GROUPS.some(x => x.id === g),
            g,
        );
});

test('entries name what the builder named, else its tag, else its resref; sorted by group then name', () => {
    const e = listEntries(busy());
    const wolf = e.find(x => x.identity === 'thing:1');
    assert.deepEqual([wolf.name, wolf.tag, wolf.resref], ['Wolf', 'WOLF_A', 'nw_wolf']);
    assert.equal(e.find(x => x.identity === 'thing:2').name, 'TO_TOWN');
    // (what the group doesn't say)
    assert.equal(e.find(x => x.identity === 'thing:2').note, 'transition');
    assert.equal(e.find(x => x.identity === 'thing:3').note, '');
    assert.equal(e.find(x => x.identity === 'object:2').note, 'placeable');
    assert.equal(e.find(x => x.identity === 'object:1').note, '');
    assert.equal(e.find(x => x.identity === 'thing:5').name, 'plc_barrel');
    assert.equal(e.find(x => x.identity === 'object:1').name, 'tnp_tree_t21');
    assert.equal(e.find(x => x.identity === 'original:Door List:0').resref, 'tm_door01');
    const order = LIST_GROUPS.map(g => g.id);
    for (let k = 1; k < e.length; k++) assert.ok(order.indexOf(e[k - 1].group) <= order.indexOf(e[k].group));
    const placeables = e.filter(x => x.group === 'placeable').map(x => x.name);
    assert.deepEqual(placeables, ['plc_barrel']);
    // A group's tick is the Show menu's: every group but Place and Scatter's has one, and no two groups share one.
    const kinds = LIST_GROUPS.map(g => g.kind).filter(Boolean);
    assert.equal(new Set(kinds).size, kinds.length);
    assert.equal(LIST_GROUPS.find(g => g.id === 'scenery').kind, null);
});

test('rows: a header with its count over each group; the filter matches name, tag or resref in any case', () => {
    const e = listEntries(busy());
    const all = listRows(e);
    const heads = all.filter(r => r.header);
    assert.deepEqual(
        heads.map(h => [h.header, h.count]),
        [
            ['creature', 1],
            ['placeable', 1],
            ['door', 1],
            ['trigger', 2],
            ['waypoint', 1],
            ['scenery', 2],
        ],
    );
    assert.equal(all.length, heads.length + e.length);
    // (a tag, a resref, a name)
    for (const [f, ids] of [
        ['wp_post', ['thing:4']],
        ['NW_WOLF', ['thing:1']],
        ['inn', ['original:Door List:0']],
        ['plc_', ['thing:5', 'object:2']],
        ['transition', ['thing:2']],
    ]) {
        const rows = listRows(e, { filter: f });
        assert.deepEqual(
            rows.filter(r => r.entry).map(r => r.entry.identity),
            ids,
            f,
        );
        assert.ok(rows.filter(r => r.header).every(h => h.count === rows.filter(r => r.entry?.group === h.header).length));
    }
    const some = listRows(e, { filter: 'plc_' }).filter(r => r.header);
    assert.deepEqual(
        some.map(h => [h.header, h.count, h.total]),
        [
            ['placeable', 1, 1],
            ['scenery', 1, 2],
        ],
    );
    assert.deepEqual(listRows(e, { filter: 'nothing like it' }), []);
});

test('a folded group keeps its header and count, not its rows', () => {
    const e = listEntries(busy());
    const rows = listRows(e, { collapsed: new Set(['scenery']) });
    assert.ok(rows.some(r => r.header === 'scenery' && r.count === 2));
    assert.ok(!rows.some(r => r.entry?.group === 'scenery'));
});

test('thousands of entries: listed quickly, and only the rows in sight made', () => {
    const a = new Area('big', 16, 16);
    for (let k = 1; k <= 20000; k++) a.objects.push({ id: k, model: `tree_${k % 40}`, x: k % 150, y: k / 150, bearing: 0, baked: true });
    const t = performance.now();
    const rows = listRows(listEntries(selectables(a)), { filter: 'tree_3' });
    assert.ok(performance.now() - t < 1500, 'listed in well under a second or so');
    assert.equal(rows.filter(r => r.entry).length, 500 * 11);
    const [first, last] = rowWindow(rows.length, 1000 * ROW_HEIGHT, 600);
    assert.ok(first <= 1000 && last >= 1000 + 600 / ROW_HEIGHT);
    assert.ok(last - first < 60);
    assert.deepEqual(rowWindow(3, 0, 600), [0, 3]);
});
