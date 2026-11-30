// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { bindings, textFocus } from './keybindings.js';
import * as THREE from 'three';
import { paintRadius } from './tools.js';
import { $, el, say } from './dom.js';
import {
    handles,
    insertAnchor,
    MAX_ANCHORS,
    MAX_FILL_ANCHORS,
    sampleCurve,
    filledOutline,
    filledSamples,
    roadSamples,
    generateShape,
    startingNodeCount,
    curvePoint,
} from './paint-curve.js';

export function paintCurveEditor(ctx, submit) {
    const button = $('btnPaintCurve'),
        list = $('paintCurveList'),
        tools = $('paintCurveTools');
    const group = new THREE.Group(),
        view = ctx.view;
    const canvas = view.renderer.domElement;
    const width = $('paintCurveWidth'),
        material = $('paintCurveMaterial');
    let radius = Math.min(50, +ctx.sizeIn.value);
    let enabled = false,
        anchors = [],
        selected = -1,
        id = null,
        base = null;
    const kind = $('paintCurveKind'),
        moveShape = $('paintCurveMove'),
        corner = $('paintCurveCorner'),
        smooth = $('paintCurveSmooth');
    const countInput = $('paintCurveStartingNodes'),
        countLabel = $('paintCurveStartingNodesLabel'),
        countHint = $('paintCurveStartingNodesHint');
    const fillInput = $('paintCurveFill'),
        fillLabel = $('paintCurveFillLabel');
    const counts = { rectangle: '4', ellipse: '4' };
    let shapeKind = 'road',
        filledShape = true,
        moving = false,
        inserting = false,
        ghost = null;
    const generated = () => shapeKind === 'rectangle' || shapeKind === 'ellipse';
    const closed = () => shapeKind !== 'road';
    const fill = () => closed() && filledShape;
    const limit = () => (closed() ? MAX_FILL_ANCHORS : MAX_ANCHORS);
    const minimum = () => (closed() ? 3 : 2);
    const cornerPoint = (x, y) => ({ x, y, incoming: { x: 0, y: 0 }, outgoing: { x: 0, y: 0 } });
    let path = [],
        targets = [],
        drag = null,
        pending = null,
        listed = null,
        loadedDraft = null,
        draftId = null,
        retry = null;
    const sheet = ctx.area;
    const editing = () => ['paint', 'select'].includes(ctx.tool());
    const addNode = $('paintCurveAddNode'),
        removeNode = $('paintCurveRemoveNode'),
        deleteRoad = $('paintCurveDelete'),
        repaintRoadButton = $('paintCurveRepaint');
    const draftSignature = () =>
        JSON.stringify([anchors, closed(), fill(), fill() ? 1 : radius, fill() ? 1 : +ctx.strengthIn.value, ctx.paintTexture()]);
    const curveLabel = () => (closed() ? 'shape' : 'road');
    function operation(c) {
        const signature = JSON.stringify(c);
        if (retry?.signature === signature) return retry.command;
        const version = crypto.randomUUID();
        const command = { ...c, curve: { ...c.curve, version } };
        retry = { signature, command };
        return command;
    }
    function savedRoadBlock(action = 'deleting') {
        if (!enabled || !editing() || !id) return `Choose a saved ${curveLabel()}. Escape cancels an unsaved preview.`;
        if (pending || drag || inserting) return `Finish the ${curveLabel()} edit in progress before ${action}.`;
        if (ctx.readOnly?.()) return 'This map is read-only.';
        if (ctx.connected && !ctx.connected()) return `Reconnect to the shared map before ${action}.`;
        if (sheet().paintCurves.find(c => c.id === id)?.version !== base)
            return `This ${curveLabel()} changed. Reopen it before ${action}.`;
        if (draftSignature() !== loadedDraft)
            return `Apply or cancel the ${curveLabel()} draft before ${action} the saved ${curveLabel()}.`;
        return '';
    }
    function refreshCount() {
        countLabel.hidden = !generated();
        countHint.hidden = !generated() && shapeKind !== 'freeform';
        countInput.disabled = !generated() || !!id || !!pending || anchors.length > 0;
        if (!generated()) {
            countHint.textContent = 'Freeform nodes are placed by clicking the outline.';
            return;
        }
        countInput.min = shapeKind === 'ellipse' ? 3 : 4;
        countInput.max = MAX_FILL_ANCHORS;
        if (countInput.value !== counts[shapeKind]) countInput.value = counts[shapeKind];
        try {
            const n = startingNodeCount(shapeKind, countInput.value);
            const detail = shapeKind === 'ellipse' ? ` · ${+(360 / n).toFixed(3)}° per node` : '';
            countHint.textContent = `${n} starting nodes${detail}. ${anchors.length ? 'Locked for this draft.' : 'Set before the first corner.'}`;
            countInput.setAttribute?.('aria-invalid', 'false');
        } catch (err) {
            countHint.textContent = err.message;
            countInput.setAttribute?.('aria-invalid', 'true');
        }
    }
    function insertionBlock() {
        if (!enabled || !editing()) return 'Open a curve first.';
        if (pending || drag) return 'Finish the current curve edit first.';
        if (ctx.readOnly?.()) return 'This map is read-only.';
        if (ctx.connected && !ctx.connected()) return 'Reconnect before adding a node.';
        if (id && sheet().paintCurves.find(c => c.id === id)?.version !== base) return 'This curve changed. Reopen it first.';
        if (anchors.length < minimum()) return 'Place the outline before adding a node.';
        if (anchors.length >= limit()) return `Maximum ${limit()} anchors`;
        return '';
    }
    function clearGhost() {
        if (!ghost) return;
        ghost.removeFromParent();
        ghost.geometry.dispose();
        ghost.material.dispose();
        ghost = null;
    }
    function endInsertion() {
        inserting = false;
        clearGhost();
        if (canvas.style?.cursor === 'crosshair' && ctx.tool() === 'select') canvas.style.cursor = '';
    }
    function refreshDelete() {
        refreshCount();
        const blocked = insertionBlock();
        if (blocked && inserting) endInsertion();
        addNode.disabled = !!blocked;
        addNode.title = blocked || `Click the boundary where you want a new node (${bindings.label('curve.add')})`;
        addNode.textContent = inserting ? 'Cancel insertion' : 'Add node';
        addNode.classList.toggle('active', inserting);
        addNode.setAttribute?.('aria-pressed', String(inserting));
        $('paintCurveInsertHint').hidden = !inserting;
        removeNode.disabled = !!pending || inserting || anchors.length <= minimum() || selected < 0;
        kind.value = shapeKind;
        kind.disabled = !!id || !!pending || anchors.length > 0;
        list.disabled = material.disabled = width.disabled = !!pending;
        for (const name of ['Apply', 'Cancel', 'Close']) $('paintCurve' + name).disabled = !!pending;
        $('paintCurveWidthLabel').hidden = fill();
        $('paintCurveShapeActions').hidden = !closed();
        fillLabel.hidden = !closed();
        fillInput.checked = fill();
        fillInput.disabled =
            !closed() || !!id || !!pending || !!drag || inserting || !!ctx.readOnly?.() || (ctx.connected && !ctx.connected());
        fillInput.title = id ? 'Saved paint mode cannot be changed; delete the saved shape before creating a different mode.' : '';
        moveShape.disabled = !!pending || inserting || anchors.length < minimum();
        moveShape.classList.toggle('active', moving);
        moveShape.setAttribute?.('aria-pressed', String(moving));
        corner.disabled = smooth.disabled = !!pending || inserting || selected < 0;
        const reason = savedRoadBlock();
        deleteRoad.disabled = !!reason;
        deleteRoad.title = reason || `Delete the saved ${curveLabel()} and restore its owned paint (${bindings.label('selection.delete')})`;
        const repaintBlock = savedRoadBlock('repainting');
        repaintRoadButton.disabled = !!repaintBlock;
        repaintRoadButton.title = repaintBlock || 'Restore the saved paint footprint, recording clipped paint as its new underlay';
    }
    async function removeRoad() {
        const reason = savedRoadBlock();
        if (reason) {
            say(reason);
            return;
        }
        const a = sheet(),
            saved = id,
            label = closed() ? 'Shape' : 'Road';
        const command = operation({ type: 'brush', tool: 'paint', curve: { action: 'delete', id: saved, base } });
        const { version } = command.curve;
        pending = version;
        refreshDelete();
        try {
            await submit(command, version);
            if (sheet() !== a) return;
            // A host patch may already have cleared this editor. Never clear
            // another road or a new draft chosen while the command was pending.
            if (pending === version) {
                clear();
                refreshList();
                ctx.onRoadDeleted?.(saved);
                say(`${label} deleted. Undo restores the record and its paint.`);
            } else if (!enabled && !a.paintCurves.some(c => c.id === saved)) {
                say(`${label} deleted. Undo restores the record and its paint.`);
            }
        } catch (err) {
            if (pending === version) say(err.message);
        } finally {
            if (pending === version) pending = null;
            refreshDelete();
        }
    }
    deleteRoad.onclick = removeRoad;
    repaintRoadButton.onclick = async () => {
        const reason = savedRoadBlock('repainting');
        if (reason) {
            say(reason);
            return;
        }
        const a = sheet(),
            saved = id,
            label = closed() ? 'Shape' : 'Road';
        const command = operation({ type: 'brush', tool: 'paint', curve: { action: 'repaint', id: saved, base } });
        const { version } = command.curve;
        pending = version;
        refreshDelete();
        try {
            await submit(command, version);
            if (sheet() === a && pending === version && id === saved) {
                // A guest receipt can arrive before its patch. The accepted
                // version is known; the stale guard waits for the local patch.
                // Geometry is unchanged, so keep the selected anchor and draft.
                base = version;
                retry = null;
                say(`${label} repainted. Undo restores the previous paint.`);
            }
        } catch (err) {
            if (pending === version) say(err.message);
        } finally {
            if (pending === version) pending = null;
            refreshDelete();
        }
    };
    function clearPreview(clearFill = true) {
        clearGhost();
        if (clearFill) view.clearCurveFillPreview?.();
        group.removeFromParent();
        for (const child of group.children) {
            child.geometry.dispose();
            child.material.dispose();
        }
        group.clear();
        targets = [];
        path = [];
    }
    function ground(p) {
        const a = sheet(),
            x = Math.max(0, Math.min(a.sizeX, p.x)),
            y = Math.max(0, Math.min(a.sizeY, p.y));
        return new THREE.Vector3(x, a.heightAt(x, y) + 0.18, a.sizeY - y);
    }
    function draw(points, color, size = 0) {
        if (!points.length) return;
        const g = new THREE.BufferGeometry().setFromPoints(points.map(ground));
        const item = size
            ? new THREE.Points(g, new THREE.PointsMaterial({ color, size, sizeAttenuation: false, depthTest: false }))
            : new THREE.Line(g, new THREE.LineBasicMaterial({ color, depthTest: false }));
        item.material.depthWrite = false;
        item.renderOrder = size ? 9 : 8;
        group.add(item);
    }
    function redraw() {
        clearPreview(false);
        refreshDelete();
        if (!anchors.length) {
            view.clearCurveFillPreview?.();
            return;
        }
        const a = sheet();
        const spacing = Math.max(0.625, (anchors.length * Math.hypot(a.sizeX, a.sizeY) * 9) / 16000);
        let valid = true;
        if (closed() && anchors.length >= 3) {
            try {
                path = filledOutline(a, anchors);
                const samples = fill() ? filledSamples(a, anchors, path) : roadSamples(a, anchors, radius, +ctx.strengthIn.value, true);
                if (!id || draftSignature() !== loadedDraft) {
                    // Existing manual clips remain protected during ordinary Apply.
                    const old = a.paintCurves.find(c => c.id === id);
                    for (const [start, count, under] of old?.runs ?? [])
                        if (under < 0) for (let k = start; k < start + count; k++) samples.delete(k);
                    view.setCurveFillPreview?.(samples, ctx.paintTexture());
                } else view.clearCurveFillPreview?.();
            } catch (err) {
                valid = false;
                view.clearCurveFillPreview?.();
                say(err.message);
            }
        }
        if (!closed() || anchors.length < 3) view.clearCurveFillPreview?.();
        if (!path.length) {
            try {
                path = sampleCurve(anchors, spacing, a, closed() && anchors.length >= 3);
            } catch (err) {
                valid = false;
                say(err.message);
                path = [];
            }
        }
        if (path.length > 1) draw(path, valid ? 0x64e9ed : 0xff6666);
        targets = anchors.map((p, index) => ({ ...p, index, part: 'anchor' }));
        draw(anchors, 0xfdf7de, 9);
        if (anchors.length > 1 && selected >= 0) {
            const p = anchors[selected],
                h = handles(anchors, selected, closed() && anchors.length >= 3);
            for (const part of ['incoming', 'outgoing']) {
                if (!closed() && (part === 'incoming' ? !selected : selected === anchors.length - 1)) continue;
                const end = h[part];
                draw([p, end], 0xffb74a);
                draw([end], 0xffb74a, 8);
                targets.push({ x: end.x, y: end.y, index: selected, part });
            }
            draw([p], 0x64e9ed, 10);
        }
        view.scene.add(group);
    }
    function refreshList() {
        if (listed === sheet().paintCurves) return;
        listed = sheet().paintCurves;
        list.replaceChildren(el('option', { value: '', textContent: ctx.tool() === 'select' ? 'Choose a curve' : 'New curve' }));
        for (const [i, c] of listed.entries()) {
            const label = c.name || `${c.fill ? 'Shape' : c.closed ? 'Outline' : 'Road'} ${i + 1}`;
            list.append(el('option', { value: c.id, textContent: `${label} · ${c.texture}` }));
        }
        list.value = id || '';
    }
    function clear() {
        endInsertion();
        clearPreview();
        anchors = [];
        selected = -1;
        shapeKind = 'road';
        filledShape = true;
        moving = false;
        id = base = drag = pending = loadedDraft = draftId = retry = null;
        list.value = '';
        refreshDelete();
    }
    function mode(on) {
        clear();
        enabled = on;
        button.setAttribute('aria-pressed', String(on));
        button.classList.toggle('active', on);
        tools.hidden = !on;
        if (on) {
            refreshList();
            radius = Math.min(50, +ctx.sizeIn.value);
            showWidth();
            const catalog = new Map(ctx.library.catalog.map(t => [t.id, t.name]));
            for (const tex of sheet().palette) if (!catalog.has(tex)) catalog.set(tex, tex);
            material.replaceChildren(...Array.from(catalog, ([value, name]) => el('option', { value, textContent: name })));
            selectMaterial(ctx.paintTexture());
        }
        refreshDelete();
    }
    function showWidth() {
        const diameter = 2 * paintRadius(1, +ctx.strengthIn.value);
        width.min = diameter * 0.5;
        width.max = diameter * 50;
        width.value = +(diameter * radius).toFixed(4);
        refreshDelete();
    }
    function selectMaterial(tex) {
        if (!enabled) return;
        if (!Array.from(material.children).some(o => o.value === tex)) material.append(el('option', { value: tex, textContent: tex }));
        material.value = tex;
        if (closed() && anchors.length >= 3) redraw();
        else refreshDelete();
    }
    material.onchange = () => {
        ctx.selectTexture(material.value);
        if (closed() && anchors.length >= 3) redraw();
        else refreshDelete();
    };
    width.onchange = () => {
        const diameter = 2 * paintRadius(1, +ctx.strengthIn.value);
        if (width.value && Number.isFinite(+width.value)) radius = Math.min(50, Math.max(0.5, +width.value / diameter));
        ctx.sizeIn.value = radius;
        ctx.sizeIn.oninput();
        showWidth();
        if (closed() && !fill() && anchors.length >= 3) redraw();
    };
    ctx.sizeIn.addEventListener('input', () => {
        radius = Math.min(50, +ctx.sizeIn.value);
        showWidth();
        if (closed() && !fill() && anchors.length >= 3) redraw();
    });
    ctx.strengthIn.addEventListener('input', () => {
        showWidth();
        if (closed() && !fill() && anchors.length >= 3) redraw();
    });
    $('paintCurveApply').onclick = commit;
    $('paintCurveCancel').onclick = () => {
        if (!pending) clear();
    };
    $('paintCurveClose').onclick = () => {
        if (!pending) mode(false);
    };
    countInput.oninput = () => {
        if (countInput.disabled || !generated()) {
            refreshCount();
            return;
        }
        counts[shapeKind] = countInput.value;
        refreshCount();
    };
    countInput.onchange = countInput.oninput;
    kind.onchange = () => {
        if (id || pending || anchors.length) {
            if (anchors.length && !id) say('Apply or cancel the current outline before changing its starting shape.');
            refreshDelete();
            return;
        }
        const next = kind.value;
        if (!['road', 'freeform', 'rectangle', 'ellipse'].includes(next)) return;
        clear();
        shapeKind = next;
        refreshDelete();
    };
    fillInput.onchange = () => {
        if (!closed() || id || pending || drag || inserting || ctx.readOnly?.() || (ctx.connected && !ctx.connected())) {
            refreshDelete();
            return;
        }
        filledShape = fillInput.checked;
        redraw();
    };
    moveShape.onclick = () => {
        if (!moveShape.disabled) {
            moving = !moving;
            refreshDelete();
        }
    };
    corner.onclick = () => {
        if (!corner.disabled) {
            const p = anchors[selected];
            anchors[selected] = cornerPoint(p.x, p.y);
            redraw();
        }
    };
    smooth.onclick = () => {
        if (!smooth.disabled) {
            const p = anchors[selected];
            anchors[selected] = { x: p.x, y: p.y };
            redraw();
        }
    };
    button.onclick = () => {
        if (pending) return;
        if (ctx.tool() !== 'paint') ctx.selectTool('paint');
        mode(!enabled);
    };
    function load(c) {
        clear();
        if (!c) return;
        id = c.id;
        base = c.version;
        list.value = id;
        anchors = structuredClone(c.anchors);
        shapeKind = c.fill || c.closed ? 'freeform' : 'road';
        filledShape = !!c.fill;
        selected = 0;
        ctx.selectTexture(c.texture);
        radius = c.radius;
        ctx.sizeIn.value = radius;
        ctx.strengthIn.value = c.strength;
        ctx.sizeIn.oninput();
        showWidth();
        loadedDraft = draftSignature();
        redraw();
    }
    list.onchange = () => {
        if (!pending) load(sheet().paintCurves.find(s => s.id === list.value));
        else list.value = id || '';
    };
    addNode.onclick = () => {
        if (inserting) endInsertion();
        else {
            const blocked = insertionBlock();
            if (blocked) {
                say(blocked);
                return;
            }
            moving = false;
            inserting = true;
        }
        refreshDelete();
    };
    removeNode.onclick = () => {
        if (pending || inserting || anchors.length <= minimum() || selected < 0) return;
        anchors.splice(selected, 1);
        selected = Math.min(selected, anchors.length - 1);
        redraw();
    };
    function screen(p, rect) {
        const v = ground(p).project(view.camera);
        return new THREE.Vector2(rect.left + ((1 + v.x) * rect.width) / 2, rect.top + ((1 - v.y) * rect.height) / 2);
    }
    function nearest(e, lineOnly = false) {
        const rect = canvas.getBoundingClientRect(),
            mouse = new THREE.Vector2(e.clientX, e.clientY);
        let hit = null,
            best = 11;
        for (const t of lineOnly ? [] : targets) {
            const d = screen(t, rect).distanceTo(mouse);
            if (d < best) {
                best = d;
                hit = t;
            }
        }
        if (hit) return hit;
        // Measure on the displayed line, with a tolerance in screen pixels at any zoom.
        let start = path.length ? screen(path[0], rect) : null;
        best = 7;
        for (let i = 1; i < path.length; i++) {
            const end = screen(path[i], rect),
                line = end.clone().sub(start);
            const f = Math.max(0, Math.min(1, mouse.clone().sub(start).dot(line) / (line.lengthSq() || 1)));
            const d = start.clone().addScaledVector(line, f).distanceTo(mouse);
            if (d < best) {
                const p = path[i],
                    prev = path[i - 1],
                    t0 = p.segment === prev.segment ? prev.t : 0;
                best = d;
                hit = { part: 'line', index: p.segment, t: t0 + f * (p.t - t0), lo: t0, hi: p.t };
            }
            start = end;
        }
        return hit;
    }
    // Refine the projected polyline hit on the actual cubic. Interpolating t
    // on a chord alone is not exact, even for a straight zero-handle edge.
    function insertionHit(e) {
        const hit = nearest(e, true);
        if (!hit) return null;
        const rect = canvas.getBoundingClientRect(),
            mouse = new THREE.Vector2(e.clientX, e.clientY);
        const point = t => curvePoint(anchors, hit.index, t, closed());
        const distance = t => screen(point(t), rect).distanceToSquared(mouse);
        let lo = hit.lo,
            hi = hit.hi;
        for (let i = 0; i < 32; i++) {
            const left = lo + (hi - lo) / 3,
                right = hi - (hi - lo) / 3;
            if (distance(left) <= distance(right)) hi = right;
            else lo = left;
        }
        const t = (lo + hi) / 2,
            p = point(t),
            a = sheet();
        if (t <= 0.001 || t >= 0.999 || distance(t) > 49 || p.x < 0 || p.y < 0 || p.x > a.sizeX || p.y > a.sizeY) return null;
        return { index: hit.index, t, point: p };
    }
    function insertAt(hit) {
        anchors = insertAnchor(anchors, hit.index, hit.t, closed());
        selected = hit.index + 1;
        endInsertion();
        redraw();
    }
    function hoverInsertion(e) {
        clearGhost();
        if (e.altKey || ctx.picking()) return;
        const hit = insertionHit(e);
        if (!hit) return;
        const geometry = new THREE.BufferGeometry().setFromPoints([ground(hit.point)]);
        const material = new THREE.PointsMaterial({
            color: 0xffb74a,
            size: 14,
            sizeAttenuation: false,
            depthTest: false,
            depthWrite: false,
        });
        ghost = new THREE.Points(geometry, material);
        ghost.renderOrder = 10;
        group.add(ghost);
    }
    function down(e, p) {
        if (!enabled || !editing() || e.altKey || ctx.picking()) return false;
        if (pending) return true;
        if (inserting) {
            canvas.tabIndex = -1;
            canvas.focus({ preventScroll: true });
            const blocked = insertionBlock();
            if (blocked) {
                endInsertion();
                refreshDelete();
                say(blocked);
                return true;
            }
            const hit = insertionHit(e);
            if (hit) insertAt(hit);
            else say('Click an editable boundary between its existing nodes.');
            return true;
        }
        if (!p) return true;
        canvas.tabIndex = -1;
        canvas.focus({ preventScroll: true });
        const hit = nearest(e);
        if (moving && hit && closed()) {
            const points = path.length ? path : anchors;
            const bounds = {
                x0: Math.min(...points.map(q => q.x)),
                x1: Math.max(...points.map(q => q.x)),
                y0: Math.min(...points.map(q => q.y)),
                y1: Math.max(...points.map(q => q.y)),
            };
            drag = {
                pointerId: e.pointerId,
                part: 'whole',
                x: e.clientX,
                y: e.clientY,
                start: { ...p },
                anchors: structuredClone(anchors),
                bounds,
            };
            return true;
        }
        if (!hit) {
            if (ctx.tool() === 'select') return true;
            if (generated() && !anchors.length) {
                try {
                    startingNodeCount(shapeKind, countInput.value);
                    counts[shapeKind] = countInput.value;
                } catch (err) {
                    say(err.message);
                    return true;
                }
            }
            if (anchors.length >= limit()) throw new Error(`Maximum ${limit()} anchors`);
            if (closed() && (id || (shapeKind !== 'freeform' && anchors.length >= 3))) return true;
            if (closed() && shapeKind !== 'freeform' && anchors.length === 1) {
                try {
                    anchors = generateShape(shapeKind, anchors[0], p, counts[shapeKind]);
                } catch (err) {
                    say(err.message);
                    return true;
                }
                selected = 0;
                redraw();
                return true;
            }
            selected = anchors.length;
            anchors.push(closed() ? cornerPoint(p.x, p.y) : { x: p.x, y: p.y });
        } else selected = hit.index;
        drag = { pointerId: e.pointerId, part: hit?.part ?? 'anchor', x: e.clientX, y: e.clientY };
        if (hit?.part === 'line') {
            const t = hit.t;
            const left = 3 * t * (1 - t) ** 2,
                right = 3 * (1 - t) * t ** 2;
            const norm = left ** 2 + right ** 2;
            if (norm > 0.000001) {
                drag.bend = {
                    start: p,
                    outgoing: handles(anchors, selected, closed() && anchors.length >= 3).outgoing,
                    incoming: handles(anchors, (selected + 1) % anchors.length, closed() && anchors.length >= 3).incoming,
                    left: left / norm,
                    right: right / norm,
                };
            }
        }
        redraw();
        return true;
    }
    function doubleClick(e) {
        if (!enabled || !editing() || e.altKey || ctx.picking()) return false;
        if (insertionBlock()) return false;
        const hit = insertionHit(e);
        if (!hit) return false;
        insertAt(hit);
        return true;
    }
    function move(e, p) {
        if (inserting) {
            if (insertionBlock()) {
                endInsertion();
                refreshDelete();
            } else hoverInsertion(e);
            return true;
        }
        if (!drag || drag.pointerId !== e.pointerId) return false;
        if (!p || Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 1) return true;
        const anchor = anchors[selected];
        if (drag.part === 'whole') {
            const a = sheet(),
                { x0, x1, y0, y1 } = drag.bounds;
            const x = Math.max(-x0, Math.min(a.sizeX - x1, p.x - drag.start.x));
            const y = Math.max(-y0, Math.min(a.sizeY - y1, p.y - drag.start.y));
            anchors = drag.anchors.map(q => ({ ...q, x: q.x + x, y: q.y + y }));
        } else if (drag.part === 'anchor') {
            anchor.x = p.x;
            anchor.y = p.y;
        } else if (drag.part === 'line') {
            const bend = drag.bend;
            if (!bend) return true;
            const a = sheet();
            // Minimum handle displacement that moves B(t) by the pointer delta, keeping both end anchors fixed.
            const shifted = (origin, control, weight) => ({
                x: Math.max(-a.sizeX, Math.min(a.sizeX, control.x - origin.x + (p.x - bend.start.x) * weight)),
                y: Math.max(-a.sizeY, Math.min(a.sizeY, control.y - origin.y + (p.y - bend.start.y) * weight)),
            });
            anchor.outgoing = shifted(anchor, bend.outgoing, bend.left);
            const next = anchors[(selected + 1) % anchors.length];
            next.incoming = shifted(next, bend.incoming, bend.right);
        } else anchor[drag.part] = { x: p.x - anchor.x, y: p.y - anchor.y };
        redraw();
        return true;
    }
    async function commit() {
        if (pending || drag) return;
        endInsertion();
        refreshDelete();
        if (ctx.readOnly?.() || (ctx.connected && !ctx.connected())) {
            say('Map is read-only or disconnected.');
            return;
        }
        if (id && sheet().paintCurves.find(c => c.id === id)?.version !== base) {
            say('This curve changed. Reopen it first.');
            return;
        }
        if (anchors.length < minimum()) {
            say(closed() ? 'A closed shape needs at least three anchors.' : 'Click at least two anchors to apply the curve.');
            return;
        }
        try {
            if (fill()) filledSamples(sheet(), anchors);
            else if (closed()) roadSamples(sheet(), anchors, radius, +ctx.strengthIn.value, true);
        } catch (err) {
            say(err.message);
            return;
        }
        const a = sheet(),
            filled = fill(),
            isClosed = closed(),
            signature = draftSignature();
        if (!id && !draftId) draftId = crypto.randomUUID();
        const saved = id ?? draftId;
        const command = operation({
            type: 'brush',
            tool: 'paint',
            radius: filled ? 1 : radius,
            strength: filled ? 1 : +ctx.strengthIn.value,
            texture: ctx.paintTexture(),
            curve: {
                id: saved,
                base,
                anchors: structuredClone(anchors),
                ...(filled ? { fill: true } : isClosed ? { closed: true } : {}),
            },
        });
        const { version } = command.curve;
        pending = version;
        refreshDelete();
        try {
            const receipt = await submit(command, version);
            if (sheet() === a && pending === version) {
                const unchanged = receipt?.result?.changed === false || receipt?.changed === false;
                if (isClosed || (ctx.tool() === 'select' && id)) {
                    // A guest receipt can precede its authoritative patch.
                    const record = a.paintCurves.find(c => c.id === saved);
                    if (record && (record.version === version || unchanged)) load(record);
                    else {
                        id = saved;
                        base = unchanged ? base : version;
                        loadedDraft = signature;
                        moving = false;
                        retry = null;
                        if (isClosed) shapeKind = 'freeform';
                        redraw();
                    }
                } else clear();
                refreshList();
                say(
                    unchanged
                        ? 'Curve unchanged.'
                        : isClosed
                          ? 'Shape applied. Edit the selected outline or choose New curve.'
                          : 'Curve applied. Choose it from the list to edit it again.',
                );
            }
        } catch (err) {
            if (pending === version) say(err.message);
        } finally {
            if (pending === version) pending = null;
            refreshDelete();
        }
    }
    refreshDelete();
    return {
        open(identity) {
            const record = sheet().paintCurves.find(c => c.id === identity);
            if (!record) return false;
            mode(true);
            load(record);
            return true;
        },
        hit(e) {
            return enabled && editing() && (!!pending || inserting || !!nearest(e));
        },
        down,
        doubleClick,
        move,
        selectMaterial,
        refreshDelete,
        get inserting() {
            return inserting;
        },
        leave: clearGhost,
        get awaiting() {
            return !!pending;
        },
        get hasPreview() {
            return enabled && (!!pending || !!drag || inserting || (anchors.length > 0 && (!id || draftSignature() !== loadedDraft)));
        },
        get dragging() {
            return !!drag;
        },
        release() {
            drag = null;
            refreshDelete();
        },
        reset() {
            mode(false);
        },
        refresh() {
            if (enabled) {
                refreshList();
                redraw();
            }
        },
        key(e) {
            if (!enabled || !editing()) return false;
            if (pending && (bindings.is('cancel', e) || bindings.is('confirm', e))) return true;
            if (inserting && bindings.is('cancel', e)) {
                endInsertion();
                refreshDelete();
                return true;
            }
            if (bindings.is('selection.delete', e)) {
                if (
                    e.defaultPrevented ||
                    e.isComposing ||
                    textFocus(e) ||
                    e.target?.isContentEditable ||
                    e.target?.closest?.('#canvasChat') ||
                    document.querySelector?.('dialog[open]')
                )
                    return false;
                if (!e.repeat) removeRoad();
                return true;
            }
            if (!anchors.length) return false;
            if (bindings.is('curve.add', e) && !addNode.disabled) {
                if (e.repeat) return true;
                addNode.click();
                return true;
            }
            if (bindings.is('curve.remove', e) && !removeNode.disabled) {
                removeNode.click();
                return true;
            }
            if (bindings.is('confirm', e)) {
                if (anchors.length < minimum())
                    say(closed() ? 'A closed shape needs at least three anchors.' : 'Click a second anchor to apply the curve.');
                else commit();
                return true;
            }
            if (bindings.is('cancel', e)) {
                if (!pending) clear();
                return true;
            }
            return false;
        },
    };
}
