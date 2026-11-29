// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import test from 'node:test';
import { selectionPanel } from '../js/selection-panel.js';

test('Select options close and reopen without changing the tool, selection or controls', () => {
    let focused;
    const panel = { hidden: true, settings: { shape: 'lasso', delta: 7 }, selected: ['object:1'] },
        close = { focus: () => (focused = 'close') },
        reopen = { focus: () => (focused = 'reopen') },
        controller = selectionPanel(panel, close, reopen);
    controller.sync(true);
    assert.equal(panel.hidden, false);
    assert.equal(reopen.hidden, true);
    close.onclick();
    assert.equal(panel.hidden, true);
    assert.equal(reopen.hidden, false);
    assert.equal(focused, 'reopen');
    controller.sync(false);
    assert.equal(reopen.hidden, true);
    controller.sync(true);
    assert.equal(panel.hidden, true);
    assert.equal(reopen.hidden, false);
    reopen.onclick();
    assert.equal(panel.hidden, false);
    assert.equal(reopen.hidden, true);
    assert.equal(focused, 'close');
    assert.deepEqual(panel.settings, { shape: 'lasso', delta: 7 });
    assert.deepEqual(panel.selected, ['object:1']);
});
