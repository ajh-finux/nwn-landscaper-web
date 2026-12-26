// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTagResolver } from '../js/tag-facets.js';

// Test-only print samples. Deliberately give every value the same caption.
const samples = Object.freeze([
    { ink: 'z', paper: 'z', note: 'Proof one' },
    { ink: 'a', paper: 'x:y', note: 'Proof two' },
    { ink: 'a', paper: 'z', note: 'Draft one' },
    { ink: '', paper: 'x:y', note: 'Blank' },
].map(Object.freeze));
const ink = Object.freeze({ facet: 'ink', value: row => row.ink, label: () => 'Same' });
const paper = Object.freeze({ facet: 'paper', value: row => row.paper, label: () => 'Same' });
const schema = Object.freeze({ name: 'Print', text: row => row.note, facets: Object.freeze([ink, paper]) });
const resolve = createTagResolver(samples, schema);
const summary = result => result.groups.map(group => group.options.map(t => [t.id, t.count, t.active, t.implied]));

test('duplicate captions and shared values keep separate IDs and own-facet counts', () => {
    const selected = Object.freeze(['paper:z', 'ink:z', 'ink:z']);
    const result = resolve({ selected });
    assert.deepEqual(result.rows, [samples[0]]);
    assert.deepEqual(summary(result), [
        [['ink:z', 1, true, false], ['ink:a', 1, false, false]],
        [['paper:z', 1, true, false], ['paper:x:y', 0, false, false]],
    ]);
    assert.deepEqual(resolve({ selected: new Set([...selected].reverse()) }), result);
    assert.deepEqual(resolve({ selected: ['ink:a', ...selected] }).rows, [samples[0], samples[2]]);
    const conflict = resolve({ selected: ['ink:z', 'paper:x:y'] });
    assert.deepEqual(conflict.rows, []);
    assert.deepEqual(summary(conflict), [
        [['ink:z', 0, true, false], ['ink:a', 1, false, false]],
        [['paper:x:y', 0, true, false], ['paper:z', 1, false, false]],
    ]);
});

test('search uses only supplied text, preserves source ties and never invents missing facts', () => {
    assert.deepEqual(resolve().rows, samples);
    assert.deepEqual(summary(resolve({ query: '  pROof_' })), [
        [['ink:z', 1, false, false], ['ink:a', 1, false, false]],
        [['paper:z', 1, false, false], ['paper:x:y', 1, false, false]],
    ]);
    assert.deepEqual(resolve({ query: 'TWO_  proof' }).rows, [samples[1]]);
    assert.deepEqual(resolve({ query: ' '.repeat(1000) + 'absent' }).rows, samples);
    assert.deepEqual(resolve({ query: 'Same' }).rows, []);
    assert.deepEqual(summary(resolve({ query: 'blank' })), [
        [['ink:z', 0, false, false], ['ink:a', 0, false, false]],
        [['paper:x:y', 1, false, true], ['paper:z', 0, false, false]],
    ]);
    assert.deepEqual(createTagResolver([], schema)().groups, [{ facet: 'ink', options: [] }, { facet: 'paper', options: [] }]);
});

test('results retain row identity and isolate option and order changes between calls', () => {
    const first = resolve();
    const expected = structuredClone(first);
    assert.equal(first.rows[0], samples[0]);
    first.groups[0].options[0].label = 'Changed';
    first.groups.reverse();
    first.rows.pop();
    assert.deepEqual(resolve(), expected);
});

test('reject invalid descriptors, inconsistent labels and unknown or malformed selections', () => {
    for (const facets of [[], [null], [ink, ink], [{ ...ink, facet: '' }], [{ ...ink, facet: 'a:b' }],
        [{ ...ink, value: 'ink' }], [{ ...ink, label: null }], [{ ...ink, value: () => 0 }],
        [{ ...ink, value: () => ' ' }], [{ ...ink, label: () => '' }], [{ ...ink, label: row => row.note }]])
        assert.throws(() => createTagResolver(samples, { ...schema, facets }), TypeError);
    assert.throws(() => createTagResolver(samples, { ...schema, text: null }), TypeError);
    assert.throws(() => createTagResolver(samples, { ...schema, text: () => null }), TypeError);
    assert.throws(() => resolve({ query: 0 }), TypeError);
    for (const id of ['z', 'Same', 'ink:', 'ink:x:y', 'paper:a', 'ink:Z', null, { id: 'ink:z' }])
        assert.throws(() => resolve({ selected: [id] }), /Unknown Print tag/);
    for (const selected of [null, '', 'ink:z', {}]) assert.throws(() => resolve({ selected }), TypeError);
});
