// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import test from 'node:test';
import './browser.js';
const { Area } = await import('../js/area.js');
const { CanvasDocument } = await import('../js/canvas-document.js');
const { initCanvas } = await import('../js/shared-canvas.js');
const { shared } = await import('../js/canvas-state.js');
const { defaultDrawProfile } = await import('../js/draw-tools.js');
const { curveLayer } = await import('../js/authoring-tools.js');
const THREE = await import('three');
const $ = id => document.getElementById(id);

test('shared-canvas Draw lifecycle: roads, streams, terrain, lake profile controls and coastline', async t => {
    const previous = { ...shared };
    Object.assign(shared, { active: false, host: false, connected: false, drawKind: null });
    sessionStorage.removeItem('landscaper.canvas');
    t.after(() => {
        for (const key of Object.keys(shared)) if (!Object.hasOwn(previous, key)) delete shared[key];
        Object.assign(shared, previous);
    });
    t.mock.method(globalThis, 'setInterval', () => 0);
    let preview = null;
    const commands = [],
        apply = CanvasDocument.prototype.apply;
    t.mock.method(CanvasDocument.prototype, 'apply', function (command, ...args) {
        if (command.type === 'brush' && command.curve) commands.push(structuredClone(command));
        return apply.call(this, command, ...args);
    });
    const keys = [];
    t.mock.method(document, 'addEventListener', (type, fn) => {
        if (type === 'keydown') keys.push(fn);
    });
    const a = Area.create('drawtest', 4, 'flat'),
        scene = new THREE.Scene(),
        camera = new THREE.OrthographicCamera(-20, 20, 20, -20, 0.1, 120);
    camera.position.set(20, 50, 20);
    camera.up.set(0, 0, -1);
    camera.lookAt(20, 0, 20);
    camera.updateMatrixWorld();
    const capture = new Map();
    const canvas = {
        style: {},
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 400 }),
        addEventListener(type, fn, capturing) {
            if (!capturing) return;
            if (!capture.has(type)) capture.set(type, []);
            capture.get(type).push(fn);
        },
        setPointerCapture() {},
        focus() {},
    };
    const slider = value => ({ value, addEventListener() {}, oninput() {} });
    let tool = 'select',
        toolbarRefreshes = 0;
    const ctx = {
        area: () => a,
        tool: () => tool,
        selectTool(next, fromDraw = false) {
            if (!fromDraw && shared.drawKind && !shared.leaveDraw()) return false;
            if (tool !== next) shared.resetPaint?.();
            tool = next;
            shared.refreshSelection?.();
            return true;
        },
        canvasReadOnly: () => false,
        readOnly: () => false,
        picking: () => false,
        sizeIn: slider(1),
        strengthIn: slider(1),
        paintTexture: () => 'cobble',
        selectTexture() {},
        library: { catalog: [{ id: 'cobble', name: 'Cobble' }] },
        view: {
            scene,
            camera,
            renderer: { domElement: canvas },
            controls: { enableDamping: true, addEventListener() {} },
            pick: (x, y) => ({ x: x / 10, y: 40 - y / 10 }),
            setCurveFillPreview(samples, texture) {
                preview = { samples: new Set(samples), texture };
            },
            clearCurveFillPreview() {
                preview = null;
            },
        },
        thingsTool: { originals: [], refresh() {} },
        refreshAll: () => shared.refreshSelection(),
        refreshDrawToolbar: () => {
            toolbarRefreshes++;
        },
    };
    await initCanvas(ctx);
    const pointer = (type, x, y) => {
        let stopped = false;
        for (const fn of capture.get(type) ?? []) {
            fn({
                type,
                button: 0,
                buttons: type === 'pointerup' ? 0 : 1,
                pointerId: 1,
                clientX: x * 10,
                clientY: (40 - y) * 10,
                preventDefault() {},
                stopImmediatePropagation() {
                    stopped = true;
                },
            });
            if (stopped) break;
        }
        assert.equal(stopped, true, type + ' belongs to Draw');
    };
    const click = (x, y) => {
        pointer('pointerdown', x, y);
        pointer('pointerup', x, y);
    };
    const start = kind => {
        assert.equal(shared.startDesignCurve(kind, kind === 'stream' ? 'water' : 'roads', defaultDrawProfile(kind)), true);
        assert.equal(shared.drawKind, kind);
        assert.equal(tool, 'paint');
        assert.equal($('paintCurveTools').hidden, false);
    };
    const exited = () => {
        assert.equal(shared.drawKind, null);
        assert.equal(tool, 'select');
        assert.equal($('paintCurveTools').hidden, true);
    };
    const before = { heights: [...a.heights], materials: [...a.materials], blend: [...a.blend], water: structuredClone(a.water) };
    const at = (x, y) => {
        const { i, j } = a.sampleAt(x, y);
        return j * a.nx + i;
    };
    const snapshot = () => ({
        heights: [...a.heights],
        materials: [...a.materials],
        blend: [...a.blend],
        water: structuredClone(a.water),
        curves: structuredClone(a.paintCurves),
    });
    start('road');
    assert.match($('paintCurveHeading').textContent, /Road.*preview/);
    assert.match($('drawDesignHelp').textContent, /Apply generates a cobblestone road/);
    click(5, 5);
    click(20, 5);
    assert.deepEqual([...a.materials], before.materials); // a preview never paints
    assert.equal(commands.length, 0);
    assert.equal(shared.canStartDraw(), false);
    assert.equal(ctx.selectTool('select'), false);
    assert.match($('statusMsg').textContent, /Apply or cancel/);
    $('paintCurveClose').onclick();
    assert.match($('statusMsg').textContent, /Apply or cancel/);
    assert.equal(shared.drawKind, 'road');
    assert.equal($('paintCurveTools').hidden, false);
    await $('paintCurveApply').onclick();
    exited();
    assert.equal(a.paintCurves.length, 1);
    const road = structuredClone(a.paintCurves[0]);
    assert.equal(road.authoringOnly, true);
    assert.equal(curveLayer(a, road).id, 'roads');
    assert.equal(commands.at(-1).curve.generate, true);
    assert.equal(commands.at(-1).curve.authoringOnly, true);
    assert.equal(road.generation.kind, 'road');
    assert.equal(road.generation.version, 1);
    assert.equal(a.palette[a.materials[at(10, 5)]], 'floorCobble');
    assert.match($('statusMsg').textContent, /Road applied.*cobblestone generated/);

    start('stream');
    assert.match($('drawDesignHelp').textContent, /Apply cuts a stream bed/);
    click(5, 15);
    click(20, 15);
    $('drawWaterMode').value = 'source';
    $('drawWaterMode').onchange();
    assert.deepEqual([...a.heights], before.heights);
    assert.deepEqual(a.water, before.water);
    assert.equal(shared.canStartDraw(), false);
    await $('paintCurveApply').onclick();
    exited();
    assert.equal(a.paintCurves.length, 2);
    const stream = structuredClone(a.paintCurves[1]);
    assert.equal(stream.authoringOnly, true);
    assert.equal(stream.featureKind, 'stream');
    assert.equal(curveLayer(a, stream).id, 'water');
    assert.equal(stream.anchors.length, 2);
    assert.equal(commands.at(-1).curve.generate, true);
    assert.equal(stream.generation.kind, 'stream');
    assert.equal(stream.generation.version, 1);
    assert.ok(a.heights[at(10, 15)] < before.heights[at(10, 15)]);
    assert.ok(a.water.some(body => body.bounds && body.authoringCurveId === stream.id));
    assert.match($('statusMsg').textContent, /Stream applied.*bounded water generated/);
    assert.equal(ctx.selectTool('select'), true);
    assert.equal(shared.editDesignCurve(stream.id, stream.profile), true);
    assert.equal($('paintCurveList').value, stream.id);
    assert.match($('paintCurveHeading').textContent, /Stream.*generated/);
    assert.match($('paintCurveList').children.find(option => option.value === stream.id).textContent, /generated/);
    $('paintCurveClose').onclick();
    exited();

    const built = snapshot();
    start('stream');
    click(10, 2);
    click(10, 9); // crosses the generated road
    await $('paintCurveApply').onclick();
    assert.equal(shared.drawKind, 'stream');
    assert.equal(tool, 'paint');
    assert.equal($('paintCurveTools').hidden, false);
    assert.equal(shared.canStartDraw(), false);
    assert.match($('statusMsg').textContent, /crosses/i);
    assert.deepEqual(snapshot(), built);
    $('paintCurveCancel').onclick();
    exited();

    start('stream');
    assert.equal(ctx.selectTool('select'), true); // empty draft
    exited();
    start('stream');
    click(10, 20);
    $('paintCurveCancel').onclick();
    exited();
    start('stream');
    click(10, 20);
    let stopped = false;
    for (const fn of keys) {
        fn({
            key: 'Escape',
            preventDefault() {},
            stopImmediatePropagation() {
                stopped = true;
            },
        });
        if (stopped) break;
    }
    assert.equal(stopped, true);
    exited();
    assert.ok(toolbarRefreshes >= 8);
    assert.deepEqual(snapshot(), built);

    // A previously saved design is explicitly converted on Apply, not on open.
    const doc = new CanvasDocument(a);
    doc.apply({
        type: 'brush',
        tool: 'paint',
        radius: 2,
        strength: 1,
        curve: {
            id: 'legacy-road',
            version: 'design-v1',
            base: null,
            anchors: [
                { x: 5, y: 30 },
                { x: 20, y: 30 },
            ],
            authoringOnly: true,
            featureKind: 'road',
            layerId: 'roads',
            profile: defaultDrawProfile('road'),
        },
    });
    assert.equal(a.paintCurves.find(c => c.id === 'legacy-road').generation, undefined);
    shared.refreshSelection();
    assert.equal(shared.editDesignCurve('legacy-road', defaultDrawProfile('road')), true);
    assert.match($('paintCurveHeading').textContent, /saved design/);
    assert.match($('paintCurveList').children.find(option => option.value === 'legacy-road').textContent, /design only/);
    assert.equal(a.paintCurves.find(c => c.id === 'legacy-road').generation, undefined);
    await $('paintCurveApply').onclick();
    exited();
    assert.equal(commands.at(-1).curve.generate, true);
    assert.equal(commands.at(-1).curve.id, 'legacy-road');
    assert.equal(commands.at(-1).curve.base, 'design-v1');
    assert.equal(a.paintCurves.find(c => c.id === 'legacy-road').generation.kind, 'road');

    // Forest edge remains a metadata-only spline.
    doc.apply({
        type: 'properties',
        layerOperation: {
            type: 'add',
            layer: { id: 'forest-edges', name: 'Forest edges', kind: 'vector' },
        },
    });
    const ground = snapshot();
    assert.equal(shared.startDesignCurve('forest-edge', 'forest-edges', defaultDrawProfile('forest-edge')), true);
    assert.match($('drawDesignHelp').textContent, /Design only/);
    click(5, 24);
    click(20, 24);
    await $('paintCurveApply').onclick();
    exited();
    assert.equal(Object.hasOwn(commands.at(-1).curve, 'generate'), false);
    assert.equal(a.paintCurves.at(-1).featureKind, 'forest-edge');
    assert.equal(a.paintCurves.at(-1).generation, undefined);
    const afterForest = snapshot();
    assert.deepEqual(afterForest.heights, ground.heights);
    assert.deepEqual(afterForest.materials, ground.materials);
    assert.deepEqual(afterForest.blend, ground.blend);
    assert.deepEqual(afterForest.water, ground.water);

    // New shared terrain layer is created only on Apply, and its directional
    // material preview is the same footprint as the host write.
    const beforeTerrain = snapshot(),
        beforeLayers = structuredClone(a.authoringLayers);
    const startTerrain = () => shared.startDesignCurve('cliff', 'terrain-features', defaultDrawProfile('cliff'));
    assert.equal(startTerrain(), true);
    $('drawMaterial').value = 'cobble';
    $('drawMaterial').onchange();
    $('drawPaintPlacement').value = 'left';
    $('drawPaintPlacement').onchange();
    click(30, 8);
    click(30, 12);
    assert(preview.samples.has(at(27.5, 10)));
    assert(!preview.samples.has(at(32.5, 10)));
    assert.deepEqual(snapshot(), beforeTerrain);
    assert.deepEqual(a.authoringLayers, beforeLayers);
    $('paintCurveCancel').onclick();
    exited();
    assert.equal(preview, null);
    assert.deepEqual(a.authoringLayers, beforeLayers);
    assert.equal(startTerrain(), true);
    assert.equal($('drawPaintPlacement').value, 'left');
    click(30, 8);
    click(30, 12);
    const intended = [...preview.samples];
    await $('paintCurveApply').onclick();
    exited();
    assert(intended.every(k => a.palette[a.materials[k]] === 'cobble'));
    assert.equal(curveLayer(a, a.paintCurves.at(-1)).id, 'terrain-features');

    // Lake uses the same rectangle controls and remains a dry painted bed
    // unless the builder explicitly chooses a source.
    assert.equal(shared.startDesignCurve('lake', 'water', defaultDrawProfile('lake')), true);
    $('paintCurveKind').value = 'rectangle';
    $('paintCurveKind').onchange();
    $('drawMaterial').value = 'cobble';
    $('drawMaterial').onchange();
    click(26, 20);
    click(35, 26);
    assert.equal($('paintCurveFill').disabled, true);
    assert(preview.samples.has(at(30, 23)));
    const waterBeforeLake = structuredClone(a.water);
    await $('paintCurveApply').onclick();
    exited();
    assert.equal(a.paintCurves.at(-1).featureKind, 'lake');
    assert.equal(a.paintCurves.at(-1).fill, true);
    assert.equal(a.paintCurves.at(-1).profile.waterMode, 'dry');
    assert.deepEqual(a.water, waterBeforeLake);
    assert.equal(a.palette[a.materials[at(30, 23)]], 'cobble');

    // Reopen the saved lake so the section reflects its actual interior.
    // Distinct profile controls must update the draft without touching the map.
    const savedLake = structuredClone(a.paintCurves.at(-1));
    const beforeProfile = snapshot();
    assert.equal(shared.editDesignCurve(savedLake.id, savedLake.profile), true);
    assert.equal($('drawDepthPreset').value, 'bell-v1');
    $('drawDepthPreset').value = 'steep-bank-v1';
    $('drawDepthPreset').onchange();
    const steep = $('drawDepthLine').d;
    $('drawDepthPreset').value = 'bell-v1';
    $('drawDepthPreset').onchange();
    assert.notEqual($('drawDepthLine').d, steep);
    const bell = $('drawDepthLine').d;
    $('drawDepthPreset').value = 'capped-bell-v1';
    $('drawDepthPreset').onchange();
    assert.equal($('drawCapDepthField').hidden, false);
    $('drawCapDepth').value = '0.5';
    $('drawCapDepth').onchange();
    assert.notEqual($('drawDepthLine').d, bell);
    assert.deepEqual(snapshot(), beforeProfile);
    $('paintCurveCancel').onclick();
    exited();
    assert.deepEqual(snapshot(), beforeProfile);
    assert.equal(shared.editDesignCurve(savedLake.id, savedLake.profile), true);
    assert.equal($('drawDepthPreset').value, 'bell-v1');
    $('drawDepthPreset').value = 'capped-bell-v1';
    $('drawDepthPreset').onchange();
    $('drawCapDepth').value = '0.5';
    $('drawCapDepth').onchange();
    await $('paintCurveApply').onclick();
    exited();
    const capped = a.paintCurves.find(c => c.id === savedLake.id);
    assert.equal(capped.profile.depthPreset, 'capped-bell-v1');
    assert.equal(capped.profile.capDepth, 0.5);
    assert.equal(a.heights[at(30, 23)], 4.5);
    assert.equal(capped.profile.bedMaterial, savedLake.profile.bedMaterial);
    assert.equal(shared.editDesignCurve(capped.id, capped.profile), true);
    assert.equal($('drawDepthPreset').value, 'capped-bell-v1');
    assert.equal(+$('drawCapDepth').value, 0.5);
    $('paintCurveCancel').onclick();
    exited();
    const beforeCoast = snapshot();

    // Draw a short shoreline in the unoccupied NE corner. No bed material
    // is required for the actual planned-depth dots, which are draft-only.
    assert.equal(shared.startDesignCurve('coastline', 'water', defaultDrawProfile('coastline')), true);
    $('drawWidth').value = '5';
    $('drawWidth').onchange();
    $('drawBankWidth').value = '2';
    $('drawBankWidth').onchange();
    $('drawSeaSide').value = 'right';
    $('drawSeaSide').onchange();
    click(28, 33);
    click(28, 38);
    assert.match($('drawDepthOrientation').textContent, /shoreline → sea/);
    assert.match($('drawDepthNote').textContent, /planned cut scale/);
    const eastSection = $('drawDepthLine').d;
    $('drawSeaSide').value = 'left';
    $('drawSeaSide').onchange();
    assert.match($('drawDepthOrientation').textContent, /Sea ← shoreline/);
    assert.notEqual($('drawDepthLine').d, eastSection);
    $('drawSeaSide').value = 'right';
    $('drawSeaSide').onchange();
    assert.equal($('drawDepthLine').d, eastSection);
    assert.deepEqual(snapshot(), beforeCoast);
    $('paintCurveCancel').onclick();
    exited();
    assert.deepEqual(snapshot(), beforeCoast);
    assert.equal($('drawDepthSection').hidden, true);
    assert.equal(shared.startDesignCurve('coastline', 'water', defaultDrawProfile('coastline')), true);
    assert.equal($('drawSeaSide').value, 'right');
    click(28, 33);
    click(28, 38);
    await $('paintCurveApply').onclick();
    exited();
    assert.equal(a.paintCurves.at(-1).featureKind, 'coastline');
    assert.equal(a.paintCurves.at(-1).profile.seaSide, 'right');
    assert.equal(a.heights[at(27.5, 35)], beforeCoast.heights[at(27.5, 35)]);
    assert(a.heights[at(32.5, 35)] < beforeCoast.heights[at(32.5, 35)]);
    assert.deepEqual(a.water, beforeCoast.water);
});
