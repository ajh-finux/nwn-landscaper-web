// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { engine } from './browser.js';
import { architectAdapter } from '../js/architect-companion.js';
import { sampleGreatRoom, deckLevels, partGeometry } from '../js/architect-sample.js';
import { suiteRegistry, switcher } from '../js/suite.js';

function sample() {
    let serial = 0;
    return sampleGreatRoom(() => 'great-room-' + ++serial);
}

test('Great Room matches the public sample, including metadata, poses and registered ports', () => {
    const parts = sample();
    const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
    assert.equal(hash(parts), '95e2b74705b3787f64f457ea0ff6f2fbd143cd2216a07573c449165eae4aca13');
    assert.equal(hash(parts.map(partGeometry)), 'db79ae01ec236bcf34e30c561d52a41d22b39fa8a0a2f479db5b7f3fff3b4c9c');
    assert.deepEqual(deckLevels(parts), [0, 3]);
    assert.equal(new Set(parts.map(p => p.id)).size, 35);
    for (const patch of [{ classId: 'Block' }, { version: 2 }, { envelopeVersion: 2 }, { id: '' }, { pose: [0, NaN, 0] }])
        assert.equal(partGeometry({ ...parts[0], ...patch }), null);
});

test('level plans cover every component once and leave both upper openings empty', async t => {
    document.createElementNS = (_, tag) => document.createElement(tag);
    t.after(() => { delete document.createElementNS; });
    engine.reset();
    const view = await architectAdapter.open({ signal: new AbortController().signal });
    const [notice, level, summary, plan, label, status] = view.root.children;
    const [picker] = label.children;
    const [identity, dimensions, ports] = status.children;
    assert.match(notice.textContent, /Read-only/);
    assert.equal(view.focusTarget, level);
    const seen = [];
    for (const [value, count] of [['0', 7], ['3', 27], ['6', 1]]) {
        level.value = value;
        level.onchange();
        assert.equal(plan.children.length, count);
        for (const rect of plan.children) {
            const id = rect['data-part'];
            seen.push(id);
            plan.onclick({ target: { getAttribute: key => rect[key] } });
            assert.equal(picker.value, id);
            assert(identity.textContent.endsWith(' · ' + id));
            assert.equal(rect.fill, '#e5b455');
        }
        if (value === '0') {
            assert.match(summary.textContent, /^99 m²/);
            picker.value = 'great-room-12';
            picker.onchange();
            assert.match(dimensions.textContent, /9 × 11 × 0.25 m.*-0.25/);
            assert.match(ports.textContent, /X- .* X\+ .* Y- .* Y\+ .* Z- .* Z\+/);
        } else if (value === '3') {
            const decks = plan.children.slice(4);
            assert.equal(decks.reduce((sum, r) => sum + r.width * r.height, 0), 99 - 4 * 5 - 1.5 * 2.5);
            for (const [x, z] of [[0, 0], [3.5, -4]])
                assert(!decks.some(r => x >= +r.x && x < +r.x + +r.width && z >= +r.y && z < +r.y + +r.height));
        } else {
            assert.equal(identity.textContent, 'finux.geometry.prism v1 · great-room-11');
            assert.equal(ports.textContent, 'Snap ports · Y-');
        }
    }
    assert.deepEqual(seen.sort(), sample().map(p => p.id).sort());
    view.destroy();
    assert.deepEqual([picker.onchange, level.onchange, plan.onclick], [null, null, null]);
    assert.deepEqual(engine.log, []);
});

test('return during Architect module load prevents publication', async () => {
    const shown = [];
    const nav = switcher(suiteRegistry([architectAdapter]), item => shown.push(item.id));
    const pending = nav.select('architect');
    assert(await nav.select('landscaper'));
    assert.equal(await pending, false);
    assert.deepEqual(shown, ['landscaper']);
});
