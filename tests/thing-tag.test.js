// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// A thing's tag with a space is refused as it is typed: the export refused it, naming a number the builder never saw.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { tagProblem } = await import('../js/thingprops.js');

test('a tag with a space is refused with a tag that would do', () => {
    assert.match(tagProblem('Bird Cardinal, Flying'), /No spaces.*Bird_Cardinal,_Flying would do/);
    assert.equal(tagProblem('  birdcardinal  '), '');
    assert.equal(tagProblem(''), '');
});
