// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readAppearance } from '../js/appearance.js';

test('remembers UI and text scale independently', () => {
    assert.deepEqual(readAppearance('{"uiScale":75,"textSize":150}'), { uiScale: 75, textSize: 150 });
});

test('malformed and individually invalid preferences use defaults', () => {
    assert.deepEqual(readAppearance('broken'), { uiScale: 100, textSize: 100 });
    assert.deepEqual(readAppearance('{"uiScale":151,"textSize":125}'), { uiScale: 100, textSize: 125 });
    assert.deepEqual(readAppearance('{"uiScale":95,"textSize":"125"}'), { uiScale: 95, textSize: 100 });
});
