// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// tests/browser.js's fetch() is a fake engine: loaded beside tests/browser/driver.js, the driver never reaches its real engine
// and the editor seems never to start. Either order fails at once, saying so. (Each order in a Node of its own.)

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const browser = new URL('./browser.js', import.meta.url).href,
    driver = new URL('./browser/driver.js', import.meta.url).href;
const load = (...urls) =>
    spawnSync(process.execPath, ['--input-type=module', '-e', urls.map(u => `await import(${JSON.stringify(u)});`).join('')], {
        encoding: 'utf8',
    });

test('the driver alone, and browser.js alone, load', () => {
    for (const u of [driver, browser]) {
        const r = load(u);
        assert.equal(r.status, 0, r.stderr);
    }
});

test('the driver after browser.js fails, naming it', () => {
    const r = load(browser, driver);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /tests\/browser\.js is loaded, and its fetch\(\) is the node tests' fake engine/);
});

test('browser.js after the driver fails, naming it', () => {
    const r = load(driver, browser);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /must not load it/);
});
