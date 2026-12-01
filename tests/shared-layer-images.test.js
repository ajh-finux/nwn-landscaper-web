// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './browser.js';
const { Group } = await import('three');
const { initMainLayers, referenceImageRequest, sameReferenceRequest } = await import('../js/layer-images.js');
const { createAuthoringLayers, applyLayerOperation } = await import('../js/authoring-layers.js');

const area = { name: 'test' };
const image = { id: 'image:A', layerId: 'ref', source: { kind: 'underlay', name: 'test', layer: 'scan:A' }, x: 2, y: 3 };
const guest = { active: true, host: false, session: 'session-test', token: 'participant-test' };

test('host and standalone editor retain the existing underlay route; guest uses headers only', () => {
    const direct = { url: '/api/underlay?name=test&layer=scan%3AA', options: {} };
    assert.deepEqual(referenceImageRequest(area, image, { active: false }), direct);
    assert.deepEqual(referenceImageRequest(area, image, { ...guest, host: true }), direct);
    const scoped = referenceImageRequest(area, image, guest);
    assert.deepEqual(scoped, {
        url: '/api/canvas/image',
        options: {
            cache: 'no-store',
            headers: {
                'X-Canvas-Session': guest.session,
                'X-Canvas-Token': guest.token,
                'X-Canvas-Area': 'test',
                'X-Canvas-Image': 'image:A',
                'X-Canvas-Image-Layer': 'scan:A',
            },
        },
    });
    assert.ok(!scoped.url.includes('?'));
    assert.ok(!scoped.url.includes(guest.token));
    assert.ok(!scoped.url.includes(guest.session));
    assert.equal(scoped.options.method, undefined); // api defaults to GET
});

test('guest legacy canonical reference is scoped; missing credentials or unrelated area never fall back', () => {
    const legacy = { ...image, source: { kind: 'underlay', name: 'test' } };
    const scoped = referenceImageRequest(area, legacy, guest);
    assert.equal(scoped.url, '/api/canvas/image');
    assert.ok(!Object.hasOwn(scoped.options.headers, 'X-Canvas-Image-Layer'));
    assert.equal(referenceImageRequest(area, image, { ...guest, token: '' }), null);
    assert.equal(referenceImageRequest(area, image, { ...guest, session: '' }), null);
    assert.equal(referenceImageRequest({ name: 'other' }, image, guest), null);
    assert.equal(referenceImageRequest(area, { ...image, areaId: 'test' }, guest), null);
    assert.equal(referenceImageRequest(area, { ...image, source: { ...image.source, kind: 'url' } }, guest), null);
});

test('reference cache identity preserves transforms but invalidates stale source, session and credentials', () => {
    const request = referenceImageRequest(area, image, guest);
    assert.ok(sameReferenceRequest(request, referenceImageRequest(area, { ...image, x: 5, angle: 0.4 }, guest)));
    for (const other of [
        referenceImageRequest(area, { ...image, id: 'image:B' }, guest),
        referenceImageRequest(area, { ...image, source: { ...image.source, layer: 'scan:B' } }, guest),
        referenceImageRequest(area, { ...image, source: { kind: 'underlay', name: 'test' } }, guest),
        referenceImageRequest(area, image, { ...guest, token: 'rejoined' }),
        referenceImageRequest(area, image, { ...guest, session: 'replacement' }),
        referenceImageRequest(area, image, { ...guest, host: true }),
        referenceImageRequest({ name: 'other' }, { ...image, source: { ...image.source, name: 'other' } }, guest),
        null,
    ]) {
        assert.equal(sameReferenceRequest(request, other), false);
    }
});

test('main layer UI initializes, opens and retains the five reference transform controls', async t => {
    const keys = [];
    t.mock.method(document, 'addEventListener', (type, fn) => {
        if (type === 'keydown') keys.push(fn);
    });
    const panel = document.getElementById('mainLayerPanel'),
        tools = document.getElementById('mainAuthoringTools'),
        dialog = document.getElementById('authoringLayerDialog');
    // The shared DOM harness does not supply these two browser properties.
    panel.ownerDocument = document;
    dialog.show = () => {
        dialog.open = true;
    };
    dialog.showModal = () => assert.fail('Layers must remain nonmodal');
    panel.replaceChildren();
    tools.replaceChildren();
    const a = {
        name: 'test',
        sizeX: 10,
        sizeY: 10,
        authoringLayers: createAuthoringLayers(),
        paintCurves: [],
        things: [],
    };
    const commands = [];
    const scene = new Group();
    const submit = command => {
        commands.push(command);
        a.authoringLayers = applyLayerOperation(a.authoringLayers, command.layerOperation).state;
    };
    const main = initMainLayers({
        area: () => a,
        view: { scene },
        thingsTool: {},
        readOnly: () => false,
        submit,
    });
    main.refresh();
    document.getElementById('btnAuthoringLayers').onclick();
    assert.equal(dialog.open, true);
    const toggle = document.getElementById('btnAuthoringLayers');
    assert.equal(toggle['aria-expanded'], 'true');
    toggle.onclick();
    assert.equal(dialog.open, false);
    assert.equal(toggle['aria-expanded'], 'false');
    toggle.onclick();
    assert.equal(dialog.open, true);
    let stopped = false;
    for (const fn of keys)
        fn({
            key: 'Escape',
            preventDefault() {},
            stopImmediatePropagation() {
                stopped = true;
            },
        });
    assert.equal(stopped, true);
    assert.equal(dialog.open, false);
    toggle.onclick();
    assert.equal(dialog.open, true);
    assert.equal(scene.children.length, 2);
    assert.equal(panel.children.length, 1);

    const add = tools.children.find(e => e.textContent === 'Add reference image layer');
    const upload = tools.children.find(e => e.type === 'file');
    const imagePicker = tools.children.find(e => e.ariaLabel === 'Reference image');
    const transforms = tools.children.find(e => e.children.some(c => c.textContent === 'Apply image transform'));
    assert.ok(transforms, 'reference image transform panel exists on startup');
    const fields = transforms.children.filter(e => e.tagName === 'LABEL');
    assert.deepEqual(
        fields.map(e => e.textContent.trim()),
        ['x (m)', 'y (m)', 'w (m)', 'h (m)', 'Angle (radians)'],
    );
    assert.ok(fields.every(e => e.children.length === 1 && e.children[0].type === 'number' && e.children[0].step === 'any'));
    assert.equal(transforms.hidden, true);
    assert.equal(upload.disabled, true);

    await add.onclick();
    const layerId = commands[0].layerOperation.layer.id;
    assert.equal(commands[0].layerOperation.layer.kind, 'reference');
    assert.equal(upload.disabled, false);

    // Supply an existing image record and exercise the picker/transform
    // controls without fetching or decoding image pixels.
    const ref = {
        id: 'existing-image',
        layerId,
        source: { kind: 'underlay', name: a.name, layer: 'existing-image' },
        x: 2,
        y: 3,
        w: 8,
        h: 6,
        angle: 0.25,
    };
    a.authoringLayers = applyLayerOperation(a.authoringLayers, { type: 'putImage', image: ref }).state;
    imagePicker.value = ref.id;
    imagePicker.onchange();
    assert.equal(transforms.hidden, false);
    assert.deepEqual(
        fields.map(e => Number(e.children[0].value)),
        [2, 3, 8, 6, 0.25],
    );
    assert.ok(fields.every(e => !e.children[0].disabled));
    fields[0].children[0].value = '4.5';
    fields[4].children[0].value = '-0.5';
    await transforms.children.find(e => e.textContent === 'Apply image transform').onclick();
    assert.deepEqual(commands[1], {
        type: 'properties',
        layerOperation: { type: 'putImage', image: { ...ref, x: 4.5, angle: -0.5 } },
    });
    assert.deepEqual(a.authoringLayers.images[0], { ...ref, x: 4.5, angle: -0.5 });
    await transforms.children.find(e => e.textContent === 'Remove image reference').onclick();
    assert.deepEqual(commands[2], { type: 'properties', layerOperation: { type: 'removeImage', id: ref.id } });
    assert.deepEqual(a.authoringLayers.images, []);
    document.getElementById('closeAuthoringLayers').onclick();
    assert.equal(dialog.open, false);
    assert.equal(toggle['aria-expanded'], 'false');
});
