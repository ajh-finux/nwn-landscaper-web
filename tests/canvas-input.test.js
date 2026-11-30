// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import test from 'node:test';
import './browser.js';

const { canvasInput } = await import('../js/canvas-input.js');

for (const gesture of ['Alt-click', 'armed eyedropper']) {
    test(`shared ${gesture} samples locally and the next click paints the sample`, () => {
        const point = { x: 12, y: 18 };
        const commands = [];
        const samples = [];
        let picking = gesture === 'armed eyedropper';
        let texture = 'grass';
        const input = canvasInput(
            {
                area: () => ({ sampleAt: () => ({ i: 0, j: 0 }), heightAt: () => 0 }),
                tool: () => 'paint',
                paintTexture: () => texture,
                sizeIn: { value: 2 },
                strengthIn: { value: 0.5 },
                picking: () => picking,
                setPicking: value => {
                    picking = value;
                },
                pickTexture: p => {
                    samples.push(p);
                    texture = 'floorCobble';
                },
            },
            command => commands.push(command),
        );
        assert.equal(input.down({ altKey: gesture === 'Alt-click' }, point), true);
        input.move({}, point);
        input.dab();
        input.up();
        assert.deepEqual(samples, [point]);
        assert.equal(picking, false);
        assert.deepEqual(commands, []);
        input.down({}, point);
        input.up();
        assert.equal(commands.length, 1);
        assert.equal(commands[0].texture, 'floorCobble');
    });
}

const { Area, SPACING } = await import('../js/area.js');
const { CanvasDocument } = await import('../js/canvas-document.js');

function paintSetup(tiles = 4, radius = 1) {
    const area = Area.create('painttest', tiles, 'flat');
    const commands = [];
    const ctx = {
        area: () => area,
        tool: () => 'paint',
        paintTexture: () => 'floorCobble',
        sizeIn: { value: radius },
        strengthIn: { value: 1 },
        picking: () => false,
    };
    return { ctx, area, commands, input: canvasInput(ctx, c => commands.push(c)) };
}

test('fast shared paint follows corners, batches legal commands and flushes the release point', () => {
    const { input, area, commands } = paintSetup(9, 0.625);
    input.down({}, { x: 2.5, y: 2.5 });
    input.move({}, { x: 82.5, y: 2.5 });
    input.dab();
    const batches = commands.length;
    input.dab();
    assert.equal(commands.length, batches);
    input.move({}, { x: 82.5, y: 40 });
    input.move({}, { x: 82.5, y: 40.25 });
    input.up();
    assert.deepEqual(commands.at(-1).points.at(-1), { x: 82.5, y: 40.25, dt: 0.1 });
    assert(commands.length < 6);
    const doc = new CanvasDocument(area);
    for (const c of commands) doc.apply(c);
    const texture = area.palette.indexOf('floorCobble');
    for (let x = 2.5; x <= 82.5; x += SPACING) assert.equal(area.materials[4 * area.nx + x / SPACING], texture);
    for (let y = 2.5; y <= 40; y += SPACING) assert.equal(area.materials[(y / SPACING) * area.nx + 132], texture);
});

test('Shift-click connects successive endpoints and clearing the anchor starts a new stroke', () => {
    const { input, commands } = paintSetup();
    const click = (x, y, shiftKey) => {
        input.down({ shiftKey }, { x, y });
        input.up();
    };
    click(2, 2, false);
    input.move({}, { x: 16, y: 2 });
    click(20, 20, true);
    assert(commands[1].points.every(p => p.x === p.y));
    assert(commands[1].points.length > 20);
    click(20, 5, true);
    assert(commands[2].points.every(p => p.x === 20));
    assert.equal(commands[2].points[0].y, 20);
    input.resetPaint();
    click(35, 5, true);
    assert.deepEqual(commands[3].points, [{ x: 35, y: 5, dt: 0.1 }]);
});

test('the brush ring tracks shared paint while independent views ignore peers and delayed own camera echoes', async t => {
    const { engine } = await import('./browser.js');
    const { initCanvas } = await import('../js/shared-canvas.js');
    const { initStrokes } = await import('../js/strokes.js');
    const { initPieces } = await import('../js/piecesui.js');
    const { ctx } = paintSetup();
    ctx.sizeIn.addEventListener = ctx.strengthIn.addEventListener = () => {};
    const capture = new Map();
    const canvas = {
        style: {},
        addEventListener(type, fn, capturing) {
            if (!capturing) return;
            if (!capture.has(type)) capture.set(type, []);
            capture.get(type).push(fn);
        },
        setPointerCapture() {},
    };
    const cameras = [],
        rings = [];
    ctx.view = {
        renderer: { domElement: canvas },
        controls: { addEventListener() {}, update() {}, target: { fromArray() {} } },
        camera: { position: { fromArray: p => cameras.push(p) } },
        pick: (x, y) => ({ x, y, z: 5 }),
        setCursor: p => rings.push(p ? [p.x, p.y] : null),
    };
    ctx.thingsTool = { frame() {} };
    const observer = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class { observe() {} };
    t.after(() => {
        if (observer === undefined) delete globalThis.ResizeObserver;
        else globalThis.ResizeObserver = observer;
    });
    const queryAll = document.querySelectorAll;
    document.querySelectorAll = () => [];
    t.after(() => {
        if (queryAll === undefined) delete document.querySelectorAll;
        else document.querySelectorAll = queryAll;
    });
    initPieces(ctx);
    t.mock.method(globalThis, 'setInterval', () => 0);
    initStrokes(ctx);
    const shared = await initCanvas(ctx);
    Object.assign(shared, { active: true, connected: true, contributor: 'me' });
    const event = (type, x, y) => {
        let stopped = false;
        for (const fn of capture.get(type)) {
            fn({
                type,
                button: 0,
                clientX: x,
                clientY: y,
                preventDefault() {},
                stopImmediatePropagation() {
                    stopped = true;
                },
            });
            if (stopped) break;
        }
        ctx.view.onFrame();
    };
    event('pointermove', 2, 3);
    event('pointerdown', 3, 4);
    event('pointermove', 10, 12);
    assert.deepEqual(rings, [
        [2, 3],
        [3, 4],
        [10, 12],
    ]);
    document.getElementById('btnPaintCurve').setAttribute = () => {};
    shared.resetPaint();
    ctx.tool = () => 'select';
    ctx.view.onFrame();
    assert.equal(rings.at(-1), null); // no ring even without moving the pointer
    canvas.style.cursor = 'grabbing';
    event('lostpointercapture', 10, 12);
    assert.equal(canvas.style.cursor, 'default'); // preserve Select release feedback
    ctx.tool = () => 'paint';
    ctx.view.onFrame();
    assert.deepEqual(rings.at(-1), [10, 12]);
    const events = ['camera', 'camera', 'focus'].map((type, i) => ({
        seq: i + 1,
        command: { type },
        receipt: {
            contributor: i === 1 ? 'peer' : 'me',
            result: { camera: { position: [i, 1, 0], target: [0, 0, 0] } },
        },
    }));
    engine.routes.set('GET /api/canvas', () => [{ contributors: [], events, revision: 0 }]);
    await document.getElementById('canvasReconnect').onclick();
    assert.deepEqual(cameras, [[2, 1, 0]]); // Only our own explicit Focus changes this independent view.
    assert.equal(shared.connected, true);
});

test('held sculpt has at most one unacknowledged dab and release drops future dabs', async () => {
    for (const tool of ['raise', 'lower', 'smooth']) {
        const { ctx } = paintSetup(4, 50);
        ctx.tool = () => tool;
        const commands = [];
        let ack;
        const input = canvasInput(
            ctx,
            () => assert.fail('unexpected unbounded submission'),
            c => {
                commands.push(c);
                return new Promise(resolve => {
                    ack = resolve;
                });
            },
        );
        const p = { x: 2, y: 2 };
        input.down({ pointerId: 7 }, p);
        for (let i = 0; i < 100; i++) input.dab();
        assert.equal(commands.length, 1);
        assert.equal(commands[0].radius, 50);
        assert.equal(input.endTimedPointer({ pointerId: 9 }), false);
        assert.equal(input.endTimedPointer({ pointerId: 7 }), true);
        ack();
        await Promise.resolve();
        await Promise.resolve();
        input.dab();
        assert.equal(commands.length, 1);
        assert.equal(input.dragging, false);
    }
});

test('tool switch, missing primary button and loss of focus cancel held sculpt', () => {
    const { ctx } = paintSetup();
    let tool = 'raise';
    ctx.tool = () => tool;
    const commands = [];
    const input = canvasInput(ctx, c => commands.push(c));
    const p = { x: 2, y: 2 };
    input.down({ pointerId: 7 }, p);
    input.resetPaint();
    input.dab();
    assert.equal(commands.length, 1);
    input.down({ pointerId: 7 }, p);
    tool = 'select';
    input.dab();
    assert.equal(commands.length, 2);
    tool = 'raise';
    input.down({ pointerId: 7 }, p);
    input.move({ pointerId: 7, buttons: 0 }, p);
    input.dab();
    assert.equal(commands.length, 3);
    input.down({ pointerId: 7 }, p);
    input.endTimedPointer();
    input.dab();
    assert.equal(commands.length, 4);
});

test('window capture release outside canvas, cancel, blur and hidden document stop a held brush', async () => {
    const { bindTimedBrushRelease } = await import('../js/canvas-input.js');
    const { ctx } = paintSetup(4, 50);
    ctx.tool = () => 'raise';
    const commands = [],
        handlers = new Map();
    const target = {
        visibilityState: 'visible',
        addEventListener(type, fn, capture) {
            handlers.set(type, { fn, capture });
        },
    };
    const input = canvasInput(ctx, c => commands.push(c));
    const canvas = {};
    bindTimedBrushRelease(input, canvas, target, target, () => assert.fail('outside release must not consume the control event'));
    assert.equal(handlers.get('pointerup').capture, true);
    for (const type of ['pointerup', 'pointercancel', 'blur', 'visibilitychange']) {
        input.down({ pointerId: 7 }, { x: 1, y: 1 });
        const before = commands.length;
        target.visibilityState = 'hidden';
        handlers.get(type).fn({ pointerId: 7, target: {} });
        for (let i = 0; i < 10; i++) input.dab();
        assert.equal(commands.length, before);
        assert.equal(input.dragging, false);
    }
});
