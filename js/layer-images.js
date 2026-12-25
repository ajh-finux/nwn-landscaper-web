// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import * as THREE from 'three';
import { mountLayerPanel } from './layer-panel.js';
import { assetBlob } from './layer-interchange-assets.js';
import {
    areaLayerFrame,
    collectAreaLayer,
    exportLayerBundle,
    readLayerBundle,
    planLayerCopy,
    previewLayerCopy,
    downloadLayerBundle,
    assertSharedLayerSize,
} from './layer-interchange.js';
import { drawDestination, defaultDrawProfile } from './draw-tools.js';
import { stateOf, curveLayer, featureColors, identityEditable, prepareLayerEdit } from './authoring-tools.js';
import { sampleCurve } from './paint-curve.js';
import { api } from './api.js';
import { shared } from './canvas-state.js';
import { say } from './dom.js';

const make = (tag, props = {}, parent) => {
    const e = Object.assign(document.createElement(tag), props);
    parent?.append(e);
    return e;
};
const urlFor = source =>
    '/api/underlay?name=' +
    encodeURIComponent(source.name) +
    (source.layer === undefined ? '' : '&layer=' + encodeURIComponent(source.layer));
// Guests must never read a source through the ambient /api/underlay workspace.
// The server resolves the exact image ID from its acknowledged snapshot; the
// expected source layer is only a stale-reference check, never a path selector.
export function referenceImageRequest(area, image, session = shared) {
    if (image.asset) return { url: 'embedded:' + image.id, options: {}, asset: image.asset };
    if (!session.active || session.host) return { url: urlFor(image.source), options: {} };
    if (
        !session.session ||
        !session.token ||
        image.areaId !== undefined ||
        image.source.kind !== 'underlay' ||
        image.source.name !== area.name
    )
        return null;
    return {
        url: '/api/canvas/image',
        options: {
            cache: 'no-store',
            headers: {
                'X-Canvas-Session': session.session,
                'X-Canvas-Token': session.token,
                'X-Canvas-Area': area.name,
                'X-Canvas-Image': image.id,
                ...(image.source.layer === undefined ? {} : { 'X-Canvas-Image-Layer': image.source.layer }),
            },
        },
    };
}

// Keep the credential out of cache keys and error text. Compare the private
// request headers in memory, including the participant token on rejoin.
export function sameReferenceRequest(a, b) {
    if (!a || !b || a.url !== b.url) return false;
    if (a.asset || b.asset) return a.asset === b.asset || JSON.stringify(a.asset) === JSON.stringify(b.asset);
    const left = a.options.headers ?? {},
        right = b.options.headers ?? {};
    return Object.keys(left).length === Object.keys(right).length && Object.keys(left).every(key => left[key] === right[key]);
}

function dispose(mesh) {
    mesh.removeFromParent();
    mesh.geometry.dispose();
    mesh.material.map?.image?.close?.();
    mesh.material.map?.dispose();
    mesh.material.dispose();
}
export function initMainLayers(ctx) {
    let active = 'base',
        current = null,
        imageId = '',
        startingDraw = false,
        panel,
        lastState;
    const dialog = document.getElementById('authoringLayerDialog');
    const tools = document.getElementById('mainAuthoringTools');
    const group = new THREE.Group(),
        lines = new THREE.Group(),
        images = new Map();
    lines.userData.splineGuides = true;
    ctx.view.scene.add(group, lines);
    const state = () => stateOf(ctx.area());
    const layer = () => state().layers.find(l => l.id === active);
    const send = async op => {
        if (ctx.area().canvas) throw new Error('Authoring layers require a single saved area');
        if (ctx.readOnly()) throw new Error('Read-only area');
        return ctx.submit({ type: 'properties', layerOperation: op });
    };
    const notice = make('p', { role: 'status', textContent: '' }, tools);
    const imageScopeNotice = make(
        'p',
        {
            textContent:
                'Shared guest: reference images are read from the acknowledged host map. Uploads remain host-only; standalone legacy underlays are not shared by this route.',
            hidden: true,
        },
        tools,
    );
    const safe = fn => async () => {
        try {
            notice.textContent = '';
            await fn();
        } catch (err) {
            notice.textContent = err.message;
            say(err.message);
        }
    };
    panel = mountLayerPanel(document.getElementById('mainLayerPanel'), {
        compactRanges: true,
        getState: state,
        getActive: () => active,
        onActive: id => {
            active = id;
            renderControls();
        },
        onOperation: op => safe(() => send(op))(),
        onExport: async id => {
            const a = ctx.area();
            const snapshot = a.authoringLayers;
            const curves = a.paintCurves;
            const session = shared.active ? shared.session : null;
            const token = shared.active ? shared.token : null;
            const bundle = await exportLayerBundle(collectAreaLayer(a, state(), id), image => {
                const request = referenceImageRequest(a, image);
                if (!request) throw new Error('Reference image source is unavailable');
                return api(request.url, request.options);
            });
            if (
                a !== ctx.area() ||
                snapshot !== a.authoringLayers ||
                curves !== a.paintCurves ||
                session !== (shared.active ? shared.session : null) ||
                token !== (shared.active ? shared.token : null)
            )
                throw new Error('Layer or session changed during export; retry');
            downloadLayerBundle(bundle);
        },
        onImport: async file => {
            const a = ctx.area();
            const snapshot = a.authoringLayers;
            const curves = a.paintCurves;
            const session = shared.active ? shared.session : null;
            const token = shared.active ? shared.token : null;
            const currentTarget = () =>
                a === ctx.area() &&
                snapshot === a.authoringLayers &&
                curves === a.paintCurves &&
                !ctx.readOnly() &&
                (!shared.active || shared.connected) &&
                session === (shared.active ? shared.session : null) &&
                token === (shared.active ? shared.token : null);
            if (!currentTarget()) throw new Error('Open a writable connected area');
            const bundle = await readLayerBundle(file);
            if (!currentTarget()) throw new Error('Area changed; preview again');
            const plan = planLayerCopy(bundle, areaLayerFrame(a), state(), a.paintCurves);
            if (shared.active) assertSharedLayerSize(plan.op);
            // Use the same authoritative preflight as Apply, without invoking
            // its closure or changing the undo boundary.
            prepareLayerEdit({ area: a }, { type: 'properties', layerOperation: plan.op });
            // biome-ignore lint/suspicious/noAlert: explicit copy preview with native OK/Cancel
            if (!previewLayerCopy(plan, message => window.confirm(message))) return;
            if (!currentTarget()) throw new Error('Area changed; preview again');
            const result = await send(plan.op);
            if (result?.changed === false) throw new Error('Layer copy was not applied');
        },
    });
    const toggle = document.getElementById('btnAuthoringLayers');
    const syncOpen = () => {
        toggle.setAttribute('aria-expanded', String(dialog.open));
        toggle.classList.toggle('active', dialog.open);
    };
    const close = () => {
        dialog.close();
        syncOpen();
        toggle.focus();
    };
    toggle.onclick = () => {
        if (dialog.open) {
            close();
            return;
        }
        refresh();
        dialog.show(); // Nonmodal: the header button stays reachable.
        syncOpen();
        renderControls();
    };
    document.getElementById('closeAuthoringLayers').onclick = close;
    dialog.addEventListener('close', syncOpen);
    document.addEventListener(
        'keydown',
        e => {
            if (!dialog.open || e.key !== 'Escape' || e.defaultPrevented || document.querySelector?.('dialog:modal')) return;
            // Close Layers, not the map draft behind it.
            e.preventDefault();
            e.stopImmediatePropagation();
            close();
        },
        true,
    );
    syncOpen();
    async function startDraw(kind, stillCurrent = () => true, barrierType) {
        if (startingDraw) throw new Error('A Draw destination is already being prepared');
        if (!ctx.area() || ctx.area().canvas || ctx.readOnly() || (shared.active && !shared.connected))
            throw new Error('Draw requires a writable, connected single area');
        if (!shared.canStartDraw?.()) throw new Error('Apply or cancel the current curve first.');
        const a = ctx.area(),
            session = shared.active ? shared.session : null,
            token = shared.active ? shared.token : null,
            selected = active;
        const current = () =>
            stillCurrent() &&
            ctx.area() === a &&
            (shared.active ? shared.session : null) === session &&
            (shared.active ? shared.token : null) === token &&
            !ctx.readOnly() &&
            (!shared.active || shared.connected);
        let target = drawDestination(state().layers, kind, selected);
        startingDraw = true;
        try {
            if (target.create) await send({ type: 'add', layer: target.create });
            // A guest receipt may arrive ahead of its authoritative patch.
            // Bound the wait; never construct against a speculative layer.
            for (let attempt = 0; attempt < 30; attempt++) {
                if (!current()) throw new Error('Map, session or tool changed while preparing Draw');
                target = drawDestination(state().layers, kind, selected);
                if (!target.create) break;
                if (!shared.active) break;
                await new Promise(resolve => setTimeout(resolve, 100));
            }
            if (!current()) throw new Error('Map, session or tool changed while preparing Draw');
            if (target.create) throw new Error('Destination layer is awaiting the host update. Choose Draw again after it arrives.');
            if (kind === 'shape') return shared.startShapeCurve?.() ?? false;
            return shared.startDesignCurve?.(kind, target.id, defaultDrawProfile(kind), barrierType) ?? false;
        } finally {
            startingDraw = false;
        }
    }
    const assign = make('button', { type: 'button', textContent: 'Assign selected object / thing to active layer' }, tools);
    assign.onclick = safe(async () => {
        const a = ctx.area(),
            object = ctx.view.selected,
            t = ctx.thingsTool;
        if (object) await send({ type: 'assign', collection: 'objects', id: object.id, layerId: active });
        else if (t.selectedId != null && a.things.some(o => o.id === t.selectedId))
            await send({ type: 'assign', collection: 'things', id: t.selectedId, layerId: active });
        else if (t.selectedKey != null) await send({ type: 'assign', collection: 'originals', id: t.selectedKey, layerId: active });
        else throw new Error('Select an object or thing first');
    });
    const addRef = make('button', { type: 'button', textContent: 'Add reference image layer' }, tools);
    addRef.onclick = safe(async () => {
        const id = 'ref-' + crypto.randomUUID();
        await send({
            type: 'add',
            layer: { id, name: 'Reference images', kind: 'reference', order: Math.max(...state().layers.map(l => l.order)) + 1 },
        });
        active = id;
        refresh();
    });
    const file = make('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', ariaLabel: 'Choose reference image' }, tools);
    file.onchange = safe(async () => {
        const f = file.files[0];
        file.value = '';
        if (!f) return;
        const a = ctx.area(),
            owner = active,
            l = layer();
        if (ctx.readOnly() || (shared.active && !shared.host) || !l?.visible || l.locked || l.kind !== 'reference')
            throw new Error('Choose an unlocked reference layer; uploads require the saved-map owner/host');
        if (f.size > 16 * 1024 * 1024) throw new Error('Reference image exceeds 16 MiB');
        const startSession = shared.active ? shared.session : null,
            startToken = shared.active ? shared.token : null;
        const stillOwner = () =>
            ctx.area() === a &&
            !ctx.readOnly() &&
            (!shared.active || shared.host) &&
            (shared.active ? shared.session : null) === startSession &&
            (shared.active ? shared.token : null) === startToken;
        const bitmap = await createImageBitmap(f);
        const aspect = bitmap.width / bitmap.height;
        bitmap.close();
        if (!stillOwner()) throw new Error('Map or host changed before upload');
        const id = crypto.randomUUID(),
            source = { kind: 'underlay', name: a.name, layer: id };
        const response = await api(urlFor(source), { method: 'PUT', body: f });
        if (!response.ok) throw new Error('Reference image upload failed: ' + response.status);
        if (!stillOwner()) throw new Error('Map or host changed during upload; image not attached');
        const w = Math.min(a.sizeX, a.sizeY * aspect);
        await send({ type: 'putImage', image: { id, layerId: owner, source, x: a.sizeX / 2, y: a.sizeY / 2, w, h: w / aspect, angle: 0 } });
        imageId = id;
        refresh();
    });
    const imageList = make('select', { ariaLabel: 'Reference image' }, tools);
    const transforms = make('div', {}, tools);
    const field = (label, value, parent) => {
        const l = make('label', { textContent: label + ' ' }, parent);
        return make('input', { type: 'number', step: 'any', value: String(value) }, l);
    };
    const inputs = Object.fromEntries(
        ['x', 'y', 'w', 'h', 'angle'].map(k => [k, field(k === 'angle' ? 'Angle (radians)' : k + ' (m)', 0, transforms)]),
    );
    const apply = make('button', { type: 'button', textContent: 'Apply image transform' }, transforms);
    const remove = make('button', { type: 'button', textContent: 'Remove image reference' }, transforms);
    imageList.onchange = () => {
        imageId = imageList.value;
        renderControls();
    };
    apply.onclick = safe(async () => {
        const image = state().images.find(i => i.id === imageId && i.areaId === undefined);
        if (!image) throw new Error('Choose an image');
        await send({
            type: 'putImage',
            image: { ...image, ...Object.fromEntries(Object.entries(inputs).map(([k, e]) => [k, Number(e.value)])) },
        });
    });
    remove.onclick = safe(async () => {
        if (imageId) await send({ type: 'removeImage', id: imageId });
    });
    function renderControls() {
        const s = state(),
            l = layer(),
            writable = !ctx.readOnly() && l?.visible && !l?.locked;
        addRef.disabled = ctx.readOnly() || !!ctx.area().canvas;
        imageScopeNotice.hidden = !(shared.active && !shared.host);
        assign.disabled = !writable;
        file.disabled = !writable || l?.kind !== 'reference' || (shared.active && !shared.host);
        const list = s.images.filter(i => i.layerId === active && i.areaId === undefined);
        if (!list.some(i => i.id === imageId)) imageId = list[0]?.id ?? '';
        imageList.replaceChildren(...list.map(i => make('option', { value: i.id, textContent: i.id })));
        imageList.value = imageId;
        const image = list.find(i => i.id === imageId);
        transforms.hidden = imageList.hidden = !image;
        if (image)
            for (const [k, e] of Object.entries(inputs)) {
                if (document.activeElement !== e) e.value = image[k];
                e.disabled = !writable;
            }
        apply.disabled = remove.disabled = !writable || !image;
    }
    function refreshImages(a, s) {
        const keep = new Set();
        const ordered = s.layers.slice().sort((a, b) => a.order - b.order);
        for (const i of s.images) {
            if (i.areaId !== undefined) continue;
            const l = s.layers.find(x => x.id === i.layerId);
            const key = i.id,
                request = referenceImageRequest(a, i);
            if (!request) continue;
            keep.add(key);
            let entry = images.get(key);
            if (entry && !sameReferenceRequest(entry.request, request)) {
                dispose(entry.mesh);
                images.delete(key);
                entry = null;
            }
            if (!entry) {
                const g = new THREE.PlaneGeometry(1, 1);
                g.rotateX(-Math.PI / 2);
                const m = new THREE.MeshBasicMaterial({
                    blending: THREE.CustomBlending,
                    blendSrc: THREE.SrcAlphaFactor,
                    blendDst: THREE.OneMinusSrcAlphaFactor,
                    depthTest: false,
                    depthWrite: false,
                    fog: false,
                    toneMapped: false,
                    side: THREE.DoubleSide,
                });
                const mesh = new THREE.Mesh(g, m);
                mesh.visible = false;
                group.add(mesh);
                entry = { mesh, request, loaded: false };
                images.set(key, entry);
                const captured = entry;
                Promise.resolve()
                    .then(async () => {
                        if (request.asset) return assetBlob(request.asset);
                        const r = await api(request.url, request.options);
                        if (!r.ok) throw new Error('Image read failed');
                        return r.blob();
                    })
                    .then(blob => createImageBitmap(blob, { imageOrientation: 'flipY' }))
                    .then(bitmap => {
                        const area = ctx.area(),
                            latest = state().images.find(image => image.id === key && image.areaId === undefined);
                        if (
                            images.get(key) !== captured ||
                            area !== a ||
                            !latest ||
                            !sameReferenceRequest(request, referenceImageRequest(area, latest))
                        ) {
                            bitmap.close();
                            return;
                        }
                        const tex = new THREE.Texture(bitmap);
                        tex.colorSpace = THREE.SRGBColorSpace;
                        tex.flipY = false;
                        tex.needsUpdate = true;
                        captured.mesh.material.map = tex;
                        captured.mesh.material.needsUpdate = true;
                        captured.loaded = true;
                        refreshImages(ctx.area(), state());
                    })
                    .catch(err => {
                        if (images.get(key) === captured) say('Reference ' + key + ': ' + err.message);
                    });
            }
            const mesh = entry.mesh;
            mesh.position.set(i.x, 0, a.sizeY - i.y);
            mesh.rotation.y = i.angle;
            mesh.scale.set(i.w, 1, i.h);
            mesh.material.opacity = l.opacity;
            mesh.renderOrder = -0.9 + (0.8 * (ordered.findIndex(x => x.id === l.id) + 1)) / (ordered.length + 1);
            mesh.visible = entry.loaded && l.visible;
        }
        for (const [key, entry] of images)
            if (!keep.has(key)) {
                dispose(entry.mesh);
                images.delete(key);
            }
    }
    function refresh() {
        const a = ctx.area();
        if (!a) return;
        const s = state();
        if (current !== a) {
            imageId = '';
            for (const entry of images.values()) dispose(entry.mesh);
            images.clear();
            current = a;
        }
        if (!s.layers.some(l => l.id === active)) active = 'base';
        if (
            (ctx.thingsTool.selectedId != null && !identityEditable(a, 'thing:' + ctx.thingsTool.selectedId)) ||
            (ctx.thingsTool.selectedKey != null && !identityEditable(a, 'original:' + ctx.thingsTool.selectedKey))
        ) {
            ctx.thingsTool.selectedId = ctx.thingsTool.selectedKey = null;
            ctx.thingsTool.refresh();
        }
        if (lastState !== a.authoringLayers || dialog.open) {
            panel.refresh();
            renderControls();
            lastState = a.authoringLayers;
        }
        for (const mesh of [...lines.children]) dispose(mesh);
        for (const c of a.paintCurves) {
            if (!c.authoringOnly) continue;
            const l = curveLayer(a, c);
            if (!l.visible) continue;
            try {
                const points = sampleCurve(c.anchors, Math.max(0.625, (c.anchors.length * Math.hypot(a.sizeX, a.sizeY) * 9) / 16000), a);
                const geo = new THREE.BufferGeometry().setFromPoints(
                    points.map(p => new THREE.Vector3(p.x, a.heightAt(p.x, p.y) + 0.18, a.sizeY - p.y)),
                );
                const m = new THREE.LineBasicMaterial({
                    color: featureColors[c.featureKind] ?? 0xffffff,
                    transparent: true,
                    opacity: l.opacity,
                    depthTest: !ctx.view.splineXray,
                    depthWrite: false,
                });
                const line = new THREE.Line(geo, m);
                line.renderOrder = 7;
                lines.add(line);
            } catch (err) {
                say('Design line ' + c.id + ': ' + err.message);
            }
        }
        for (const node of ctx.view.objectGroup?.children ?? []) node.visible = ctx.view.objectVisible(node.userData.object);
        if (ctx.view.selected && !identityEditable(a, 'object:' + ctx.view.selected.id)) ctx.clearObject();
        refreshImages(a, s);
    }
    return { refresh, startDraw };
}
