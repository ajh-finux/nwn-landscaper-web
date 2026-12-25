// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blockStorage, clearStorage } from './browser.js';
import { headerModes, toolbarWindowshade } from '../js/editor-pane.js';

const key = 'finux.suite.headerMode.v1';

function mount() {
    const bar = document.createElement('header');
    const button = document.createElement('button');
    button.hidden = true;
    bar.append(button);
    headerModes(bar, button);
    return { bar, button };
}

test('one button cycles through three header sizes and restores the last choice on a fresh page', () => {
    clearStorage();
    const { bar, button } = mount();
    assert.equal(button.hidden, false);
    assert.equal(bar.dataset.suiteHeaderMode, 'full');
    assert.equal(button['aria-label'], 'Use compact header');
    for (const [mode, label] of [
        ['compact', 'Collapse header to line'],
        ['line', 'Expand header to full'],
        ['full', 'Use compact header'],
    ]) {
        button.onclick();
        assert.equal(bar.dataset.suiteHeaderMode, mode);
        assert.equal(button['aria-expanded'], String(mode !== 'line'));
        assert.equal(button['aria-label'], label);
        assert.equal(button.title, label);
        assert.equal(mount().bar.dataset.suiteHeaderMode, mode);
    }
});

test('both old collapse settings work, a valid new mode takes priority and unknown modes fall back', () => {
    for (const legacy of ['finux.suite.topCollapsed.v1', 'finux.landscaper.topCollapsed.v1']) {
        clearStorage();
        localStorage.setItem(key, 'unknown');
        assert.equal(mount().bar.dataset.suiteHeaderMode, 'full');
        localStorage.setItem(legacy, 'true');
        assert.equal(mount().bar.dataset.suiteHeaderMode, 'compact');
        localStorage.setItem(key, 'full');
        assert.equal(mount().bar.dataset.suiteHeaderMode, 'full');
    }
});

test('blocked storage still allows cycling, and only button activation keys stay out of editor shortcuts', () => {
    clearStorage();
    blockStorage();
    try {
        const { bar, button } = mount();
        const stopped = [];
        for (const key of ['Enter', ' ', 'Escape', 'd']) button.onkeydown({ key, stopPropagation: () => stopped.push(key) });
        assert.deepEqual(stopped, ['Enter', ' ']);
        assert.equal(bar.dataset.suiteHeaderMode, 'full');
        button.onclick();
        assert.equal(bar.dataset.suiteHeaderMode, 'compact');
        assert.equal(mount().bar.dataset.suiteHeaderMode, 'full');
    } finally {
        clearStorage();
    }
});

test('sidebar and header retain independent preferences', () => {
    clearStorage();
    const sidebar = document.createElement('button');
    toolbarWindowshade(document.createElement('body'), sidebar);
    sidebar.onclick();
    const { button } = mount();
    button.onclick();
    button.onclick();
    assert.equal(localStorage.getItem('landscaper.sidebarCollapsed'), 'true');
    sidebar.onclick();
    assert.equal(mount().bar.dataset.suiteHeaderMode, 'line');
});
