// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { engine } from './browser.js';

const { gisAdapter, regionBounds, regionAreaAt } = await import('../js/gis-companion.js');
const { atlasAdapter } = await import('../js/atlas-companion.js');
const { suiteRegistry, switcher } = await import('../js/suite.js');
const bytes = readFileSync(new URL('../demo/region.json', import.meta.url));
const doc = JSON.parse(bytes);
const route = 'GET /demo/region.json';
const registry = suiteRegistry([atlasAdapter, gisAdapter]);

test('half-open footprints use the actual unequal extents and stable IDs independent of order', () => {
    assert.equal(registry.get('worldview').title, 'NWN GIS');
    assert.equal(registry.get('atlas').title, 'Atlas Explorer');
    assert.equal(registry.get('gis'), undefined);
    const reversed = structuredClone(doc);
    reversed.region.areaIndex.reverse();
    for (const source of [doc, reversed]) {
        assert.deepEqual(regionBounds(source), { west: 0, south: 0, east: 40, north: 20 });
        for (const [x, y, id] of [
            [0, 0, 'wide-west'], [19.99, 19.99, 'wide-west'], [20, 0, 'short-east'], [39.99, 14.99, 'short-east'],
            [20, 15], [25, 17], [40, 5], [10, 20], [-1, 0], [0, -1],
        ]) assert.equal(regionAreaAt(source, x, y)?.areaId, id);
    }
});

test('GIS resolves transformed clicks and native selection to the same synthetic profile and cleans up', t => {
    engine.reset();
    engine.routes.set(route, (_, options) => {
        assert.equal(options.redirect, 'error');
        assert.equal(options.cache, 'no-store');
        return new Response(bytes);
    });
    document.createElementNS = (_, name) => document.createElement(name);
    globalThis.DOMPoint = class {
        constructor(x, y) { Object.assign(this, { x, y }); }
        matrixTransform(transform) { return transform(this); }
    };
    t.after(() => {
        delete document.createElementNS;
        delete globalThis.DOMPoint;
    });
    return gisAdapter.open({ signal: new AbortController().signal }).then(view => {
        const [notice, identity, pick, profile, map] = view.root.children;
        assert.match(notice.textContent, /Read-only · Writes deferred/);
        assert.match(identity.textContent, /perf-4 · v1/);
        assert.equal(identity.title, 'd8507c06602c6529d7fa0c5645583bca807ab1569e41d7f253f8f1cc2146a64f');
        assert.equal(view.focusTarget, pick);
        assert.deepEqual(pick.children.map(o => o.value), ['wide-west', 'short-east']);
        assert.equal(pick.value, 'wide-west');
        assert.match(profile.textContent, /local elevation 10–15 m/);
        const [west, , east] = map.children;
        assert.deepEqual([west.x, west.y, west.width, west.height], ['32', '32', '320', '320']);
        assert.deepEqual([east.x, east.y, east.width, east.height], ['352', '112', '320', '240']);
        map.getScreenCTM = () => ({ inverse: () => p => ({ x: (p.x - 8) * 2, y: (p.y - 4) * 2 }) });
        map.onclick({ clientX: 184, clientY: 100 });
        assert.equal(pick.value, 'short-east');
        assert.match(profile.textContent, /20 × 15 m .*local elevation 5–10 m · Z offset 10 m/);
        const selected = east.fill;
        map.onclick({ clientX: 210, clientY: 40 });
        assert.equal(pick.value, '');
        assert.match(profile.textContent, /Outside/);
        assert.equal(west.fill, east.fill);
        pick.value = 'wide-west';
        pick.onchange();
        assert.equal(west.fill, selected);
        assert.match(profile.textContent, /^wide-west/);
        view.destroy();
        assert.equal(map.onclick, null);
        assert.equal(pick.onchange, null);
        assert.deepEqual(engine.log, [route]);
    });
});

test('GIS refuses the same area IDs from a different revision', async () => {
    engine.reset();
    engine.routes.set(route, () => new Response(bytes + ' '));
    await assert.rejects(gisAdapter.open({ signal: new AbortController().signal }), /GIS map identity mismatch/);
});

test('return during GIS fetch aborts the request and ignores a late response or failure', async () => {
    for (const fail of [false, true]) {
        engine.reset();
        const started = Promise.withResolvers(), late = Promise.withResolvers();
        engine.routes.set(route, (_, options) => {
            started.resolve(options.signal);
            return late.promise;
        });
        const shown = [];
        const nav = switcher(registry, item => shown.push(item.id));
        const pending = nav.select('worldview');
        const signal = await started.promise;
        assert(await nav.select('landscaper'));
        assert(signal.aborted);
        if (fail) late.reject(new Error('obsolete'));
        else late.resolve(new Response(bytes));
        assert.equal(await pending, false);
        assert.deepEqual(shown, ['landscaper']);
        assert.equal(nav.active(), 'landscaper');
    }
});
