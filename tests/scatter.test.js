// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The Scatter panel (scatter.js): what each share makes of the mix, its Density's scale, and the setup a brush preset keeps.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';

const {
    sharePercents,
    DEFAULT_SHARE,
    densityAt,
    densityPos,
    densitySpacing,
    DENSITY_TOP,
    scatterMix,
    scatterSetup,
    cleanScatterSetup,
    applyScatterSetup,
    scatterCommand,
} = await import('../js/scatter.js');
// (the panel names the mix's models through the Place tool's library)
(await import('../js/place.js')).initPlace({ view: {}, area: () => null, tool: () => 'scatter', readOnly: () => false });

test('each share shows as its percentage of the mix', () => {
    assert.deepEqual(sharePercents([5, 20]), [20, 80]);
    assert.deepEqual(sharePercents([DEFAULT_SHARE, DEFAULT_SHARE, DEFAULT_SHARE]), [33, 33, 33]);
    assert.deepEqual(sharePercents([0, 0]), [0, 0]);
    assert.deepEqual(sharePercents([1, 0, 3]), [25, 0, 75]);
});

test('Density goes down to 0.1 per 100 m² in tenths, then whole numbers up to 60', () => {
    assert.equal(densityAt(0), 0.1);
    assert.equal(densityAt(1), 0.2);
    assert.equal(densityAt(8), 0.9);
    assert.equal(densityAt(9), 1);
    assert.equal(densityAt(DENSITY_TOP), 60);
    for (let pos = 0; pos <= DENSITY_TOP; pos++) assert.equal(densityPos(densityAt(pos)), pos);
    assert.equal(densityPos(0.01), 0);
    assert.equal(densityPos(500), DENSITY_TOP);
    // (the closest two may stand: 0.1 per 100 m² is about 32 m apart)
    assert.equal(Math.round(densitySpacing(0.1)), 32);
    assert.equal(densitySpacing(1), 10);
});

/** The Scatter panel's inputs, as index.html has them. */
function panel() {
    const $ = id => document.getElementById(id);
    $('scatterPanel').hidden = true;
    $('scatterDensity').value = '20';
    $('scatterMin').value = '0.8';
    $('scatterMax').value = '1.25';
    $('scatterLean').value = '0';
    $('scatterSolid').checked = true;
    $('scatterSteep').checked = true;
    return $;
}

test('the Scatter setup a preset keeps comes back whole: mix, density, sizes, lean and tick boxes', () => {
    const $ = panel();
    scatterMix.clear();
    scatterMix.set('tree_a', 5);
    scatterMix.set('tree_b', 20);
    $('scatterDensity').value = String(densityPos(0.2));
    $('scatterMin').value = '0.6';
    $('scatterMax').value = '1.5';
    $('scatterLean').value = '10';
    $('scatterSolid').checked = false;
    const saved = JSON.parse(JSON.stringify(scatterSetup()));
    assert.deepEqual(saved, {
        mix: [
            ['tree_a', 5],
            ['tree_b', 20],
        ],
        density: 0.2,
        min: 0.6,
        max: 1.5,
        lean: 10,
        solid: false,
        steep: true,
    });
    panel();
    scatterMix.clear();
    scatterMix.set('rock_a', 10);
    applyScatterSetup(cleanScatterSetup(saved));
    assert.deepEqual([...scatterMix], saved.mix);
    assert.equal(scatterCommand(false, [], 3).density, 0.2);
    assert.equal(+$('scatterMin').value, 0.6);
    assert.equal(+$('scatterLean').value, 10);
    assert.equal($('scatterSolid').checked, false);
    assert.match($('scatterDensityOut').textContent, /^0\.2 per 100 m², 22 m apart$/);
    // (the shares list shows the two)
    assert.equal($('scatterShares').children.length, 2);
});

test('a saved Scatter setup is cleaned: what is wrong is left out, and nothing left is none', () => {
    assert.equal(cleanScatterSetup(null), null);
    assert.equal(cleanScatterSetup({ density: 'lots' }), null);
    assert.deepEqual(cleanScatterSetup({ mix: [['ok', 3], [5, 1], ['neg', -1], 'x', ['big', 5000]], density: 0.3, steep: 'yes' }), {
        mix: [
            ['ok', 3],
            ['big', 1000],
        ],
        density: 0.3,
    });
});
