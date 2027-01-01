// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// File → World map: opens the map in a tab of its own, and an area opened there opens in the editor's tab, not in a third.
// `node tests/browser/world-menu.js`. It needs the game (LAYO_GAME or NWN_ROOT).

import assert from 'node:assert/strict';
import { openEditor, until } from './driver.js';

const MODULE = 'Chapter2.nwm';
const ed = await openEditor();
const { page } = ed;

try {
    await page.click('#menuFile > button');
    const [map] = await Promise.all([page.waitForEvent('popup'), page.click('#btnWorld')]);
    await until(async () => (await map.locator('#sum').textContent()).includes(' areas'), { what: 'the module to be read' });
    await map.selectOption('#module', MODULE);
    await until(async () => (await map.locator('#sum').textContent()).startsWith('79 areas'), { what: 'the other module' });
    await map.fill('#find', 'm2q2ab');
    await map.locator('#list .row').getByText("Jax's Barracks Level 1").click();
    await map.click('#importArea');
    await map.locator('#details form input').fill('menucopy');
    await map.locator('#details form button').click();
    await map.locator('#openCopy').waitFor({ timeout: 90000 });
    await map.click('#openCopy');
    await until(async () => (await page.locator('#areaInfo').textContent()).includes('menucopy'), { what: 'the area in the editor' });
    assert.equal(page.context().pages().length, 2, 'the area opened in a tab of its own');
    console.log("world-menu: the map opened from the menu, and the area in the editor's tab");
} finally {
    await ed.close();
}
