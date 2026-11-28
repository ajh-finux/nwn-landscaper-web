// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import test from 'node:test';
import { ParticipantView, validCamera } from '../js/participant-view.js';
const pose = n => ({ position: [n, 30, 40], target: [n, 0, 0] });
const input = (who, type = 'camera', seq = 1) => ({ contributor: who, command: { type }, seq });

test('two participants are independent by default, including joins and own camera echoes', () => {
    const a = new ParticipantView('a', 'map'),
        b = new ParticipantView('b', 'map');
    for (const viewer of [a, b]) {
        assert.equal(viewer.receive(input('a'), { camera: pose(1) }), null);
        assert.equal(viewer.receive(input('b'), { camera: pose(2) }), null);
        viewer.history([{ seq: 3, command: { type: 'camera' }, receipt: { contributor: 'a', result: { camera: pose(3) } } }]);
        assert.equal(viewer.current(), null);
    }
    assert.deepEqual(a.receive(input('a', 'focus', 4), { camera: pose(4) }), pose(4));
    assert.equal(b.receive(input('a', 'focus', 4), { camera: pose(4) }), null);
});

test('explicit follow filters contributor, permits their focus and stops on local input', () => {
    const a = new ParticipantView('a', 'map'),
        b = new ParticipantView('b', 'map');
    b.receive(input('a'), { camera: pose(1) });
    assert.deepEqual(b.follow('a'), pose(1));
    assert.equal(b.receive(input('stranger', 'focus', 2), { camera: pose(2) }), null);
    assert.deepEqual(b.receive(input('a', 'focus', 3), { camera: pose(3) }), pose(3));
    assert.equal(a.receive(input('b', 'focus', 4), { camera: pose(4) }), null);
    b.localInput();
    assert.equal(b.receive(input('a', 'camera', 5), { camera: pose(5) }), null);
    b.follow('a');
    assert.deepEqual(b.receive(input('b', 'focus', 6), { camera: pose(6) }), pose(6));
    assert.equal(b.target, null);
    assert.equal(b.follow('b'), null);
});

test('per-contributor presence fills join gaps without using the unattributed global view', () => {
    const b = new ParticipantView('b', 'map');
    b.people([{ id: 'a', connected: true, presence: { host: true, viewArea: 'map', view: pose(1), viewSeq: 2 } }]);
    assert.equal(b.current(), null);
    assert.deepEqual(b.follow('a'), pose(1));
    b.receive(input('a', 'camera', 4), { camera: pose(4) });
    b.people([{ id: 'a', connected: true, presence: { viewArea: 'map', view: pose(2), viewSeq: 3 } }]);
    assert.deepEqual(b.current(), pose(4)); // Stale presence cannot rewind a newer camera event.
    b.people([{ id: 'a', connected: false }]);
    assert.equal(b.target, null);
    b.setArea('other');
    b.people([{ id: 'a', connected: true, presence: { viewArea: 'map', view: pose(9), viewSeq: 10 } }]);
    assert.equal(b.follow('a'), null);
});

test('snapshot history ignores cameras from the previous map and malformed poses', () => {
    const b = new ParticipantView('b', 'next');
    b.history([
        { seq: 1, command: { type: 'camera' }, receipt: { contributor: 'a', result: { camera: pose(1) } } },
        {
            seq: 2,
            command: { type: 'file' },
            patch: { replacement: { name: 'next' } },
            receipt: { contributor: 'a', result: { camera: pose(2) } },
        },
    ]);
    assert.equal(b.follow('a'), null);
    for (const camera of [null, {}, { position: [1, 2, NaN], target: [0, 0, 0] }, { position: [1, 2, 4001], target: [0, 0, 0] }]) {
        assert.ok(!validCamera(camera));
        assert.equal(b.receive(input('a'), { camera }), null);
    }
    b.reset('b', 'next');
    assert.equal(b.target, null);
    assert.equal(b.cameras.size, 0);
});
