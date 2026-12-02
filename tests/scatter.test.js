// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The Scatter panel's shares (scatter.js): what each makes of the mix, as the panel shows it.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const { sharePercents, DEFAULT_SHARE } = await import('../js/scatter.js');

test('each share shows as its percentage of the mix', () => {
    assert.deepEqual(sharePercents([5, 20]), [20, 80]);
    assert.deepEqual(sharePercents([DEFAULT_SHARE, DEFAULT_SHARE, DEFAULT_SHARE]), [33, 33, 33]);
    assert.deepEqual(sharePercents([0, 0]), [0, 0]);
    assert.deepEqual(sharePercents([1, 0, 3]), [25, 0, 75]);
});
