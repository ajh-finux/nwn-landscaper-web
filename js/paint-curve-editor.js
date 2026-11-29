// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { bindings, textFocus } from './keybindings.js';
import * as THREE from 'three';
import { paintRadius } from './tools.js';
import { $, el, say } from './dom.js';
import { handles, insertAnchor, MAX_ANCHORS, sampleCurve } from './paint-curve.js';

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
    let path = [],
        targets = [],
        drag = null,
        pending = null,
        listed = null,
        loadedDraft = null;
    const sheet = ctx.area;
    const editing = () => ['paint', 'select'].includes(ctx.tool());
    const addNode = $('paintCurveAddNode'),
        removeNode = $('paintCurveRemoveNode'),
        deleteRoad = $('paintCurveDelete'),
        repaintRoadButton = $('paintCurveRepaint');
    const draftSignature = () => JSON.stringify([anchors, radius, +ctx.strengthIn.value, ctx.paintTexture()]);
    function savedRoadBlock(action = 'deleting') {
        if (!enabled || !editing() || !id) return 'Choose a saved road. Escape cancels an unsaved preview.';
        if (pending || drag) return `Finish the road edit in progress before ${action}.`;
        if (ctx.readOnly?.()) return 'This map is read-only.';
        if (ctx.connected && !ctx.connected()) return `Reconnect to the shared map before ${action}.`;
        if (sheet().paintCurves.find(c => c.id === id)?.version !== base) return `This road changed. Reopen it before ${action}.`;
        if (draftSignature() !== loadedDraft) return `Apply or cancel the road draft before ${action} the saved road.`;
        return '';
    }
    function refreshDelete() {
        addNode.disabled = !!pending || anchors.length < 2 || anchors.length >= MAX_ANCHORS;
        removeNode.disabled = !!pending || anchors.length <= 2 || selected < 0;
        const reason = savedRoadBlock();
        deleteRoad.disabled = !!reason;
        deleteRoad.title = reason || `Delete the saved road and restore its owned paint (${bindings.label('selection.delete')})`;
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
            version = crypto.randomUUID();
        pending = version;
        refreshDelete();
        try {
            await submit({ type: 'brush', tool: 'paint', curve: { action: 'delete', id: saved, base, version } });
            if (sheet() !== a) return;
            // A host patch may already have cleared this editor. Never clear
            // another road or a new draft chosen while the command was pending.
            if (pending === version) {
                clear();
                refreshList();
                ctx.onRoadDeleted?.(saved);
                say('Road deleted. Undo restores the road and its paint.');
            } else if (!enabled && !a.paintCurves.some(c => c.id === saved)) {
                say('Road deleted. Undo restores the road and its paint.');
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
            version = crypto.randomUUID();
        pending = version;
        refreshDelete();
        try {
            await submit({ type: 'brush', tool: 'paint', curve: { action: 'repaint', id: saved, base, version } });
            if (sheet() === a && pending === version && id === saved) {
                // A guest receipt can arrive before its patch. The accepted
                // version is known; the stale guard waits for the local patch.
                // Geometry is unchanged, so keep the selected anchor and draft.
                base = version;
                say('Road repainted. Undo restores the previous paint.');
            }
        } catch (err) {
            if (pending === version) say(err.message);
        } finally {
            if (pending === version) pending = null;
            refreshDelete();
        }
    };
    function clearPreview() {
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
        clearPreview();
        refreshDelete();
        if (!anchors.length) return;
        const a = sheet();
        const spacing = Math.max(0.625, (anchors.length * Math.hypot(a.sizeX, a.sizeY) * 9) / 16000);
        path = sampleCurve(anchors, spacing, a);
        if (path.length > 1) draw(path, 0x64e9ed);
        targets = anchors.map((p, index) => ({ ...p, index, part: 'anchor' }));
        draw(anchors, 0xfdf7de, 9);
        if (anchors.length > 1 && selected >= 0) {
            const p = anchors[selected],
                h = handles(anchors, selected);
            for (const part of ['incoming', 'outgoing']) {
                if (part === 'incoming' ? !selected : selected === anchors.length - 1) continue;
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
        list.replaceChildren(el('option', { value: '', textContent: ctx.tool() === 'select' ? 'Choose a road' : 'New road' }));
        for (const [i, c] of listed.entries())
            list.append(el('option', { value: c.id, textContent: `${c.name || `Road ${i + 1}`} · ${c.texture}` }));
        list.value = id || '';
    }
    function clear() {
        clearPreview();
        anchors = [];
        selected = -1;
        id = base = drag = pending = loadedDraft = null;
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
        refreshDelete();
    }
    material.onchange = () => {
        ctx.selectTexture(material.value);
        refreshDelete();
    };
    width.onchange = () => {
        const diameter = 2 * paintRadius(1, +ctx.strengthIn.value);
        if (width.value && Number.isFinite(+width.value)) radius = Math.min(50, Math.max(0.5, +width.value / diameter));
        ctx.sizeIn.value = radius;
        ctx.sizeIn.oninput();
        showWidth();
    };
    ctx.sizeIn.addEventListener('input', () => {
        radius = Math.min(50, +ctx.sizeIn.value);
        showWidth();
    });
    ctx.strengthIn.addEventListener('input', showWidth);
    $('paintCurveApply').onclick = commit;
    $('paintCurveCancel').onclick = clear;
    button.onclick = () => {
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
    list.onchange = () => load(sheet().paintCurves.find(s => s.id === list.value));
    addNode.onclick = () => {
        if (pending || anchors.length < 2 || anchors.length >= MAX_ANCHORS) return;
        const index = Math.max(0, Math.min(selected, anchors.length - 2));
        anchors = insertAnchor(anchors, index, 0.5);
        selected = index + 1;
        redraw();
    };
    removeNode.onclick = () => {
        if (pending || anchors.length <= 2 || selected < 0) return;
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
                hit = { part: 'line', index: p.segment, t: t0 + f * (p.t - t0) };
            }
            start = end;
        }
        return hit;
    }
    function down(e, p) {
        if (!enabled || !editing() || e.altKey || ctx.picking()) return false;
        if (pending || !p) return true;
        canvas.tabIndex = -1;
        canvas.focus({ preventScroll: true });
        const hit = nearest(e);
        if (!hit) {
            if (ctx.tool() === 'select') return true;
            if (anchors.length >= MAX_ANCHORS) throw new Error('A curve can have up to 48 anchors');
            selected = anchors.length;
            anchors.push({ x: p.x, y: p.y });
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
                    outgoing: handles(anchors, selected).outgoing,
                    incoming: handles(anchors, selected + 1).incoming,
                    left: left / norm,
                    right: right / norm,
                };
            }
        }
        redraw();
        return true;
    }
    function doubleClick(e) {
        if (!enabled || pending || !editing() || e.altKey || ctx.picking()) return false;
        const hit = nearest(e, true);
        if (!hit || hit.t <= 0.001 || hit.t >= 0.999) return false;
        if (anchors.length >= MAX_ANCHORS) throw new Error('A curve can have up to 48 anchors');
        anchors = insertAnchor(anchors, hit.index, hit.t);
        selected = hit.index + 1;
        redraw();
        return true;
    }
    function move(e, p) {
        if (!drag || drag.pointerId !== e.pointerId) return false;
        if (!p || Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 1) return true;
        const anchor = anchors[selected];
        if (drag.part === 'anchor') {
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
            const next = anchors[selected + 1];
            next.incoming = shifted(next, bend.incoming, bend.right);
        } else anchor[drag.part] = { x: p.x - anchor.x, y: p.y - anchor.y };
        redraw();
        return true;
    }
    async function commit() {
        if (pending) return;
        if (anchors.length < 2) {
            say('Click at least two anchors to apply the curve.');
            return;
        }
        const version = crypto.randomUUID();
        pending = version;
        refreshDelete();
        try {
            await submit({
                type: 'brush',
                tool: 'paint',
                radius,
                strength: +ctx.strengthIn.value,
                texture: ctx.paintTexture(),
                curve: { id: id ?? crypto.randomUUID(), base, version, anchors: structuredClone(anchors) },
            });
            if (pending === version) {
                const saved = id;
                if (ctx.tool() === 'select' && saved) load(sheet().paintCurves.find(c => c.id === saved));
                else clear();
                refreshList();
                say('Curve applied. Choose it from the list to edit it again.');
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
            return enabled && editing() && !!nearest(e);
        },
        down,
        doubleClick,
        move,
        selectMaterial,
        refreshDelete,
        get hasPreview() {
            return enabled && (!!pending || !!drag || (anchors.length > 0 && (!id || draftSignature() !== loadedDraft)));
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
                addNode.click();
                return true;
            }
            if (bindings.is('curve.remove', e) && !removeNode.disabled) {
                removeNode.click();
                return true;
            }
            if (bindings.is('confirm', e)) {
                if (anchors.length < 2) say('Click a second anchor to apply the curve.');
                else commit();
                return true;
            }
            if (bindings.is('cancel', e)) {
                clear();
                return true;
            }
            return false;
        },
    };
}
