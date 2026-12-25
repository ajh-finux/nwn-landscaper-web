// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import * as THREE from 'three';
import { CanvasDocument } from './canvas-document.js';
import { $, say } from './dom.js';
import { bindings, textFocus } from './keybindings.js';
import { focusSelection } from './focus-selection.js';
import { precisionDelta, precisionStep } from './selection-precision.js';
import { writeSelectionDefaults } from './editor-settings.js';
import { groupPose, groupFor, groupIdsFor } from './persistent-groups.js';
import { monolithGroupId } from './monolith-circle.js';
import { matchKey, matchingObjects, renderedObjectIds } from './select-match.js';

const cross = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
function hull(points) {
    const sorted = points.sort((a, b) => a.x - b.x || a.y - b.y),
        half = [];
    for (const p of sorted) {
        while (half.length > 1 && cross(half.at(-2), half.at(-1), p) <= 0) half.pop();
        half.push(p);
    }
    const lower = half.slice();
    half.length = 0;
    for (const p of sorted.reverse()) {
        while (half.length > 1 && cross(half.at(-2), half.at(-1), p) <= 0) half.pop();
        half.push(p);
    }
    return lower.slice(0, -1).concat(half.slice(0, -1));
}
function onSegment(p, a, b) {
    return (
        Math.abs(cross(a, b, p)) < 1e-6 &&
        p.x >= Math.min(a.x, b.x) - 1e-6 &&
        p.x <= Math.max(a.x, b.x) + 1e-6 &&
        p.y >= Math.min(a.y, b.y) - 1e-6 &&
        p.y <= Math.max(a.y, b.y) + 1e-6
    );
}
export function inside(p, polygon) {
    let yes = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const a = polygon[i],
            b = polygon[j];
        if (onSegment(p, a, b)) return true;
        if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) yes = !yes;
    }
    return yes;
}
function intersects(a, b, c, d) {
    return (
        (cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0) ||
        onSegment(a, c, d) ||
        onSegment(b, c, d) ||
        onSegment(c, a, b) ||
        onSegment(d, a, b)
    );
}
export function overlaps(a, b) {
    if (!a.length || !b.length) return false;
    if (a.some(p => inside(p, b)) || b.some(p => inside(p, a))) return true;
    return a.some((p, i) => b.some((q, j) => intersects(p, a[(i + 1) % a.length], q, b[(j + 1) % b.length])));
}
export function marquee(shape, points) {
    const a = points[0],
        b = points.at(-1);
    if (shape === 'lasso') return points;
    if (shape === 'circle') {
        const r = Math.hypot(b.x - a.x, b.y - a.y);
        return Array.from({ length: 64 }, (_, i) => ({
            x: a.x + Math.cos((i * Math.PI) / 32) * r,
            y: a.y + Math.sin((i * Math.PI) / 32) * r,
        }));
    }
    return [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }];
}
export function enclosed(inner, outer) {
    return (
        inner.length > 0 &&
        inner.every(p => inside(p, outer)) &&
        !inner.some((a, i) =>
            outer.some((c, j) => {
                const b = inner[(i + 1) % inner.length],
                    d = outer[(j + 1) % outer.length];
                return cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0;
            }),
        )
    );
}
const pose = o => Object.fromEntries(['x', 'y', 'z', 'bearing', 'zOffset'].filter(k => Number.isFinite(o[k])).map(k => [k, o[k]]));
export function staleMembers(members, objects) {
    const byId = new Map(objects.map(o => [o.identity, o]));
    return [...members]
        .filter(([id, expected]) => !byId.has(id) || Object.keys(expected).some(k => byId.get(id)[k] !== expected[k]))
        .map(([id]) => id);
}

/** Project visible model/marker bounds, matched only to current document IDs.
 * Instanced Things markers contribute their own instance's bounds, never the
 * bounds of the whole batch. No origin-only fallback selects hidden objects. */
export function projectedObjects(view, objects, dx = 0, dy = 0, rotation = null) {
    const rect = view.renderer.domElement.getBoundingClientRect(),
        known = new Set(objects.map(o => o.identity)),
        points = new Map();
    view.camera.updateMatrixWorld();
    const visible = node => {
        for (let n = node; n; n = n.parent) if (n.visible === false) return false;
        const materials = Array.isArray(node.material) ? node.material : [node.material];
        return materials.some(m => m && m.visible !== false && !(m.transparent && m.opacity === 0));
    };
    function add(node, identity, matrix = node.matrixWorld) {
        if (!known.has(identity) || !node.geometry || !visible(node) || node.isSprite) return;
        if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
        const box = node.geometry.boundingBox;
        if (!box || box.isEmpty()) return;
        const out = points.get(identity) || [];
        for (const x of [box.min.x, box.max.x])
            for (const y of [box.min.y, box.max.y])
                for (const z of [box.min.z, box.max.z]) {
                    const v = new THREE.Vector3(x, y, z).applyMatrix4(matrix);
                    if (rotation?.angle) {
                        const { angle, pivot, sizeY } = rotation,
                            x = v.x - pivot.x,
                            y = sizeY - v.z - pivot.y;
                        v.x = pivot.x + Math.cos(angle) * x - Math.sin(angle) * y;
                        v.z = sizeY - (pivot.y + Math.sin(angle) * x + Math.cos(angle) * y);
                    }
                    v.x += dx;
                    v.z -= dy;
                    v.project(view.camera);
                    if (Number.isFinite(v.x) && Number.isFinite(v.y) && v.z >= -1 && v.z <= 1)
                        out.push({ x: rect.left + ((1 + v.x) * rect.width) / 2, y: rect.top + ((1 - v.y) * rect.height) / 2 });
                }
        points.set(identity, out);
    }
    view.objectGroup?.updateMatrixWorld(true);
    for (const root of view.objectGroup?.children || []) {
        if (root.userData.decal) continue;
        root.traverse(node => add(node, `object:${root.userData.object?.id}`));
    }
    view.originalPreviewGroup?.updateMatrixWorld(true);
    for (const [key, entry] of view.originalPreviews || []) entry.container.traverse(node => add(node, `original:${key}`));
    for (const root of [view.thingGroup, view.thingModelGroup]) {
        root?.updateMatrixWorld(true);
        root?.traverse(node => {
            if (node.isInstancedMesh) {
                const instance = new THREE.Matrix4();
                for (const [i, id] of (node.userData.things || []).entries()) {
                    if (id == null) continue;
                    node.getMatrixAt(i, instance);
                    add(
                        node,
                        typeof id === 'string' ? `original:${id}` : `thing:${id}`,
                        new THREE.Matrix4().multiplyMatrices(node.matrixWorld, instance),
                    );
                }
            } else if (node.userData.thing != null) {
                const id = node.userData.thing;
                add(node, typeof id === 'string' ? `original:${id}` : `thing:${id}`);
            }
        });
    }
    return new Map(
        [...points]
            .map(([id, ps]) => [id, hull(ps)])
            .filter(
                ([, ps]) =>
                    ps.length >= 3 &&
                    overlaps(ps, [
                        { x: rect.left, y: rect.top },
                        { x: rect.right ?? rect.left + rect.width, y: rect.top },
                        { x: rect.right ?? rect.left + rect.width, y: rect.bottom ?? rect.top + rect.height },
                        { x: rect.left, y: rect.bottom ?? rect.top + rect.height },
                    ]),
            ),
    );
}

export function selectObjects(ctx, submit, changeMode) {
    const view = ctx.view,
        canvas = view.renderer.domElement,
        shape = $('selectionShape'),
        operation = $('selectionOperation'),
        match = $('selectionMatch'),
        mode = $('selectionObjectMode'),
        east = $('selectionDeltaEast'),
        north = $('selectionDeltaNorth'),
        apply = $('selectionObjectsApply'),
        cancel = $('selectionObjectsCancel'),
        groupList = $('savedGroup'),
        groupName = $('savedGroupName'),
        angle = $('savedGroupAngle'),
        createGroup = $('savedGroupCreate'),
        renameGroup = $('savedGroupRename'),
        ungroup = $('savedGroupUngroup');
    let svg = null,
        selectionArea = ctx.area(),
        members = new Map(),
        lineMember = null,
        gesture = null,
        pending = false,
        wasActive = false;
    shape.value = 'lines';
    operation.value = 'replace';
    match.value = 'touching';
    mode.value = 'select';
    east.value = north.value = angle.value = '0';
    const active = () => ctx.tool() === 'select' && shape.value !== 'lines';
    const objects = () => ctx.selectionObjects?.() ?? new CanvasDocument(ctx.area(), ctx.thingsTool.originals).objects();
    const groups = () => ctx.area().groups ?? [];
    const selectedGroup = () => groups().find(g => g.members.length === members.size && g.members.every(id => members.has(id)));
    const payload = () => [...members].map(([identity, expected]) => ({ identity, expected }));
    const savedPayload = g => g.members.map(identity => ({ identity, expected: members.get(identity) }));
    const degrees = () => Number(angle.value);
    const editable = () => !ctx.readOnly() && (!ctx.connected || ctx.connected());
    // A rebuild keeps the Area instance; replacement (even with the same name
    // and created id) invalidates selection and any open context menu.
    function syncArea() {
        if (selectionArea === ctx.area()) return;
        selectionArea = ctx.area();
        members.clear();
        lineMember = null;
        gesture = null;
        resetDelta();
    }
    const selectedMembers = () => {
        syncArea();
        return active()
            ? payload()
            : lineMember?.groupTargets ?? (lineMember ? [{ identity: lineMember.identity, expected: lineMember.expected }] : []);
    };
    function pickLine(identity) {
        syncArea();
        const o = identity && objects().find(x => x.identity === identity);
        if (lineMember && !o) ctx.clearLineSelection?.(lineMember.identity);
        lineMember = o ? { identity: o.identity, expected: pose(o), moving: 0 } : null;
        refresh();
    }
    // Track only the current explicit local selection/operation. A receipt for
    // a different click, an old map or another contributor must not rebase it.
    function beginLineCommand(c) {
        syncArea();
        if (ctx.tool() !== 'select' || active() || !lineMember) return null;
        const selecting = c.type === 'select' || c.type === 'focus',
            moving = c.type === 'move' || c.type === 'group-transform';
        if (
            (!selecting && !moving) ||
            (c.identity !== lineMember.identity && !(Array.isArray(c.members) && c.members.some(m => m?.identity === lineMember.identity)))
        )
            return null;
        if (moving) {
            if (staleMembers(new Map([[lineMember.identity, lineMember.expected]]), objects()).length && !lineMember.moving) return null;
            lineMember.moving++;
        }
        return { member: lineMember, area: selectionArea, selecting, moving };
    }
    function finishLineCommand(token, result) {
        if (token.moving) token.member.moving--;
        syncArea();
        if (token.area !== selectionArea || token.member !== lineMember || ctx.tool() !== 'select' || active()) return false;
        const o = token.selecting ? result?.selection : result?.object || result?.objects?.find(o => o.identity === lineMember.identity);
        if (o?.identity === lineMember.identity) {
            // Selecting is not an edit: a peer may have moved the object
            // between the visible hit and the host's selection receipt.
            // Do not silently bless that race. Only our own move may advance
            // the captured pose; subsequent peer patches remain stale.
            if (token.selecting && staleMembers(new Map([[lineMember.identity, lineMember.expected]]), [o]).length) return false;
            lineMember.expected = pose(o);
        }
        refresh();
        return true;
    }
    async function removeSelection(targets = selectedMembers(), area = ctx.area()) {
        if (pending || gesture || !targets.length || ctx.tool() !== 'select' || !editable()) return;
        if (ctx.area() !== area) throw new Error('Map changed; reselect before removing');
        if (!active() && lineMember?.moving && targets.some(m => m.identity === lineMember.identity))
            throw new Error('Wait for the selected object move to finish before removing.');
        const current = new Map(targets.map(m => [m.identity, m.expected]));
        if (staleMembers(current, objects()).length) throw new Error('Selection changed or was removed. Reselect before removing.');
        pending = true;
        refresh();
        try {
            await submit({ type: 'remove', members: targets, mapCreated: area.created });
            if (ctx.area() === area) {
                let selectionChanged = false;
                for (const id of current.keys()) if (members.delete(id)) selectionChanged = true;
                if (lineMember && current.has(lineMember.identity)) {
                    ctx.clearLineSelection?.(lineMember.identity);
                    lineMember = null;
                    selectionChanged = true;
                }
                if (selectionChanged) resetDelta();
                say(`Removed ${targets.length} selected object(s). Undo restores them.`);
            }
        } finally {
            pending = false;
            refresh();
        }
    }
    function menuFor(identity) {
        if (ctx.tool() !== 'select') return [];
        syncArea();
        const all = new Map(objects().map(o => [o.identity, o]));
        const o = all.get(identity);
        if (!o) return [];
        const area = ctx.area(),
            selection = selectedMembers(),
            group = groupFor(area, identity);
        // Right-click takes a fresh pose for the hit or its complete stone group.
        const targets = active() && selection.some(m => m.identity === identity)
            ? selection
            : group && monolithGroupId(group.id)
              ? group.members.map(id => ({ identity: id, expected: all.has(id) ? pose(all.get(id)) : {} }))
              : [{ identity, expected: pose(o) }];
        return [
            {
                label: targets.length > 1 ? `Delete ${targets.length} selected objects` : 'Delete',
                disabled: pending || !!gesture || !editable() || (!active() && !!lineMember?.moving && lineMember.identity === identity),
                run: () => removeSelection(targets, area).catch(err => say(err.message)),
            },
        ];
    }
    const editGroupSpline = $('savedGroupEditSpline');
    if (editGroupSpline)
        editGroupSpline.onclick = () => {
            const g = selectedGroup();
            if (!g || !editable() || hasPreview()) return;
            ctx.openOwnedSpline?.('group:' + g.id, true);
        };
    let groupOptions = '',
        shownGroup = '';
    function chooseGroup(g) {
        const all = new Map(objects().map(o => [o.identity, o]));
        members = new Map(g.members.map(id => [id, all.has(id) ? groupPose(all.get(id)) : {}]));
        groupName.value = g.name;
        resetDelta();
        refresh();
    }
    groupList.onchange = () => {
        const g = groups().find(x => x.id === groupList.value);
        if (g) chooseGroup(g);
    };
    async function groupAction(action) {
        if (pending || ctx.readOnly() || (ctx.connected && !ctx.connected())) return;
        const g = selectedGroup();
        if (action !== 'create' && !g) throw new Error('Choose a saved group');
        const c =
            action === 'create'
                ? { type: 'group', action, id: crypto.randomUUID(), name: groupName.value, members: payload() }
                : { type: 'group', action, id: g.id, name: groupName.value, expectedMembers: [...g.members] };
        pending = true;
        refresh();
        try {
            await submit(c);
        } finally {
            pending = false;
            refresh();
        }
    }
    createGroup.onclick = () => groupAction('create').catch(err => say(err.message));
    renameGroup.onclick = () => groupAction('rename').catch(err => say(err.message));
    ungroup.onclick = () => groupAction('ungroup').catch(err => say(err.message));
    angle.oninput = refresh;
    const moveAxis = $('selectionMoveAxis'),
        gridSnap = $('selectionGridSnap'),
        gridSpacing = $('selectionGridSpacing'),
        nudgeStep = $('selectionNudgeStep');
    const nudges = [
        [$('selectionNudgeWest'), -1, 0],
        [$('selectionNudgeEast'), 1, 0],
        [$('selectionNudgeSouth'), 0, -1],
        [$('selectionNudgeNorth'), 0, 1],
    ];
    moveAxis.value = 'free';
    gridSnap.checked = false;
    gridSpacing.value = nudgeStep.value = '1';
    function delta(raw = { dx: Number(east.value), dy: Number(north.value) }) {
        try {
            precisionStep(nudgeStep.value, 'Nudge step');
            return precisionDelta(
                raw,
                { axis: moveAxis.value, snap: gridSnap.checked, spacing: gridSpacing.value },
                members.values(),
                ctx.area(),
            );
        } catch (err) {
            return { dx: NaN, dy: NaN, error: err.message };
        }
    }
    const hasPreview = () => pending || !!gesture || Number(east.value) !== 0 || Number(north.value) !== 0 || degrees() !== 0;
    const hasDelta = () => {
        const d = delta();
        return d.dx !== 0 || d.dy !== 0 || degrees() !== 0;
    };
    function setDelta(raw) {
        const next = delta(raw);
        if (next.error) throw new Error(next.error);
        east.value = String(next.dx);
        north.value = String(next.dy);
    }
    function resetDelta() {
        east.value = north.value = angle.value = '0';
    }
    function polygon(points, colour, fill = 'none', dashed = false) {
        const p = document.createElementNS('http://www.w3.org/2000/svg', 'polygon'),
            rect = canvas.getBoundingClientRect();
        p.setAttribute('points', points.map(p => `${p.x - rect.left},${p.y - rect.top}`).join(' '));
        p.setAttribute('stroke', colour);
        p.setAttribute('stroke-width', '2');
        p.setAttribute('fill', fill);
        if (dashed) p.setAttribute('stroke-dasharray', '6 4');
        svg.append(p);
    }
    function refresh() {
        syncArea();
        if (!active() && wasActive) {
            gesture = null;
            resetDelta();
        }
        wasActive = active();
        svg?.replaceChildren();
        $('selectionObjects').hidden = !active();
        $('selectionLinesHelp').hidden = active();
        $('selectionSummary').hidden = active();
        if (!active() && !(ctx.tool() === 'select' && lineMember)) return;
        if (!svg) {
            svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            svg.classList.add('object-selection-overlay');
            svg.setAttribute('aria-hidden', 'true');
            document.body.append(svg);
        }
        for (const control of [shape, operation, match, mode, east, north]) control.disabled = pending;
        $('selectionObjectsClear').disabled = pending || !members.size;
        $('selectionFocus').disabled = pending || !members.size || !!gesture;
        const rect = canvas.getBoundingClientRect();
        Object.assign(svg.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
        svg.setAttribute('viewBox', `0 0 ${rect.width} ${rect.height}`);
        const all = objects();
        if (!active()) {
            const selected = new Set(selectedMembers().map(m => m.identity));
            for (const [id, outline] of projectedObjects(view, all))
                if (selected.has(id)) polygon(outline, '#ffe17c');
            return;
        }
        const stale = staleMembers(members, all),
            { dx, dy, error } = delta();
        const displayed = renderedObjectIds(view, all),
            seeds = all.filter(o => members.has(o.identity) && displayed.has(o.identity));
        $('selectionSameModel').disabled = pending || !seeds.some(o => matchKey(o, 'model'));
        $('selectionSameType').disabled = pending || !seeds.some(o => matchKey(o, 'type'));
        $('selectionObjectsCount').textContent =
            `${members.size} selected${stale.length ? ` · ${stale.length} changed or removed; reselect before moving` : ''}`;
        const g = selectedGroup(),
            signature = JSON.stringify(groups().map(x => [x.id, x.name]));
        if (signature !== groupOptions) {
            groupOptions = signature;
            groupList.replaceChildren();
            for (const item of [{ id: '', name: 'Choose a group' }, ...groups()]) {
                const option = document.createElement('option');
                option.value = item.id;
                option.textContent = item.name;
                groupList.append(option);
            }
        }
        groupList.value = g?.id ?? '';
        if (shownGroup !== groupList.value) {
            shownGroup = groupList.value;
            if (g) groupName.value = g.name;
        }
        const locked = pending || ctx.readOnly() || (ctx.connected && !ctx.connected());
        groupList.disabled = pending;
        groupName.disabled = locked;
        createGroup.disabled = locked || members.size < 2 || !!stale.length || [...members.keys()].some(id => groupFor(ctx.area(), id));
        const fence = g && ctx.area().paintCurves?.find(c => c.generation?.kind === 'palisade' && c.generation.groupId === g.id);
        if (editGroupSpline) {
            editGroupSpline.hidden = !fence;
            editGroupSpline.disabled = locked || !!gesture || hasPreview() || !!stale.length;
        }
        renameGroup.disabled = locked || !g;
        ungroup.disabled = locked || !g || !!fence;
        angle.disabled = locked || !g;
        const partial = groups().some(x => x.members.some(id => members.has(id)) && !x.members.every(id => members.has(id)));
        const invalid =
            !Number.isFinite(dx) ||
            !Number.isFinite(dy) ||
            !Number.isFinite(degrees()) ||
            Math.abs(degrees()) > 360 ||
            (degrees() !== 0 && !g) ||
            partial;
        $('selectionObjectsPreview').textContent = invalid
            ? error || (partial ? 'Choose the complete saved group before moving.' : 'Enter valid offsets and rotation.')
            : `Preview: Δ east ${dx.toFixed(2)} m · Δ north ${dy.toFixed(2)} m${g ? ` · rotation ${degrees()}°` : ''}. Apply moves the selection together in one Undo step.`;
        const reference = members.values().next().value;
        if (!invalid && gridSnap.checked && reference)
            $('selectionObjectsPreview').textContent +=
                ` Grid reference: (${reference.x.toFixed(2)}, ${reference.y.toFixed(2)}) m, first selected object.`;
        for (const control of [moveAxis, gridSnap, gridSpacing, nudgeStep]) control.disabled = pending;
        for (const [button, x, y] of nudges)
            button.disabled =
                pending ||
                !members.size ||
                invalid ||
                (x !== 0 && moveAxis.value === 'north-south') ||
                (y !== 0 && moveAxis.value === 'east-west');
        apply.disabled =
            pending || !members.size || !hasDelta() || invalid || !!stale.length || ctx.readOnly() || (ctx.connected && !ctx.connected());
        apply.dataset.applyReady = String(!apply.disabled);
        cancel.disabled = pending || (!gesture && !hasDelta());
        for (const [id, outline] of projectedObjects(view, all)) if (members.has(id)) polygon(outline, '#ffe17c');
        if (hasDelta() && !invalid && !stale.length) {
            const rotation =
                g && degrees() !== 0
                    ? { angle: (degrees() * Math.PI) / 180, pivot: members.get(g.members[0]), sizeY: ctx.area().sizeY }
                    : null;
            for (const [id, outline] of projectedObjects(view, all, dx, dy, rotation))
                if (members.has(id)) polygon(outline, '#61e5ea', 'none', true);
        }
        if (gesture?.points) polygon(marquee(shape.value, gesture.points), '#61e5ea', '#61e5ea22', true);
    }
    function cancelGesture() {
        if (gesture?.move) {
            east.value = String(gesture.dx);
            north.value = String(gesture.dy);
        }
        gesture = null;
        refresh();
    }
    function clear() {
        if (pending) return;
        members.clear();
        lineMember = null;
        gesture = null;
        resetDelta();
        refresh();
    }
    shape.onchange = () => {
        if (pending) return;
        cancelGesture();
        lineMember = null;
        resetDelta();
        changeMode(active());
        refresh();
    };
    mode.onchange = () => {
        if (mode.value === 'move') $('selectionMovement').open = true;
        cancelGesture();
        refresh();
    };
    east.oninput = north.oninput = refresh;
    function precisionChanged() {
        if (pending) return;
        gesture = null;
        try {
            setDelta({ dx: Number(east.value), dy: Number(north.value) });
        } catch (err) {
            say(err.message);
        }
        refresh();
    }
    east.onchange = north.onchange = precisionChanged;
    for (const control of [moveAxis, gridSnap, gridSpacing, nudgeStep]) {
        control.onchange = precisionChanged;
        control.oninput = refresh;
    }
    for (const [button, x, y] of nudges)
        button.onclick = () => {
            if (pending || !active() || !members.size) return;
            try {
                const current = delta(),
                    step = precisionStep(nudgeStep.value, 'Nudge step');
                setDelta({ dx: current.dx + x * step, dy: current.dy + y * step });
            } catch (err) {
                say(err.message);
            }
            refresh();
        };

    function focus() {
        if (!active() || pending || gesture || selectionArea !== ctx.area()) return;
        const all = objects(),
            stale = new Set(staleMembers(members, all)),
            ids = new Set([...members.keys()].filter(id => !stale.has(id)));
        const result = focusSelection(view, ids, ctx.beforeSelectionFocus);
        if (!result.count) say('No current visible selected objects to focus.');
        else if (!result.moved) say('Selection cannot fit within the camera limits.');
        else
            say(
                `Focused ${result.count} selected objects${result.count < members.size ? `; ${members.size - result.count} hidden or stale skipped` : ''}.`,
            );
        refresh();
    }
    $('selectionFocus').onclick = focus;
    $('selectionObjectsClear').onclick = clear;
    function selectMatching(criterion) {
        if (pending || !members.size) return;
        const all = objects(),
            displayed = renderedObjectIds(view, all),
            hits = matchingObjects(all, members, displayed, criterion),
            next = operation.value === 'replace' ? new Set() : new Set(members.keys());
        if (!hits.length) return;
        for (const object of hits)
            for (const id of groupIdsFor(ctx.area(), object.identity)) {
                if (operation.value === 'subtract') next.delete(id);
                else next.add(id);
            }
        if (next.size > 1024) {
            say('Select at most 1024 objects at a time. Narrow the selection before matching.');
            return;
        }
        // Matching is an explicit reselect, refreshing expected poses as before.
        members = new Map(all.filter(o => next.has(o.identity)).map(o => [o.identity, pose(o)]));
        for (const id of next) if (!members.has(id)) members.set(id, {});
        gesture = null;
        resetDelta();
        refresh();
        say(`Matched ${hits.length} displayed objects by ${criterion} across the area.`);
    }
    $('selectionSameModel').onclick = () => selectMatching('model');
    $('selectionSameType').onclick = () => selectMatching('type');
    cancel.onclick = () => {
        cancelGesture();
        resetDelta();
        refresh();
    };
    async function commit() {
        if (pending || !members.size || !hasDelta()) return;
        if (ctx.readOnly()) throw new Error('This map is read-only');
        if (staleMembers(members, objects()).length) throw new Error('Selection changed or was removed. Reselect before moving.');
        const { dx, dy } = delta();
        if (!Number.isFinite(dx) || !Number.isFinite(dy)) throw new Error('Enter a finite east and north offset');
        if (!Number.isFinite(degrees()) || Math.abs(degrees()) > 360 || (degrees() !== 0 && !selectedGroup()))
            throw new Error('Choose a saved group and enter a valid rotation');
        pending = true;
        refresh();
        try {
            const g = selectedGroup();
            const result = await submit(
                g
                    ? {
                          type: 'group-transform',
                          id: g.id,
                          members: savedPayload(g),
                          dx,
                          dy,
                          angle: (degrees() * Math.PI) / 180,
                      }
                    : { type: 'move', members: payload(), dx, dy },
            );
            const updated = result?.result?.objects || result?.objects || [];
            members = new Map(
                [...members].map(([id, expected]) => [
                    id,
                    pose(
                        updated.find(o => o.identity === id) ||
                            (g ? objects().find(o => o.identity === id) : null) || { ...expected, x: expected.x + dx, y: expected.y + dy },
                    ),
                ]),
            );
            resetDelta();
        } finally {
            pending = false;
            refresh();
        }
    }
    apply.onclick = () => commit().catch(err => say(err.message));
    view.controls?.addEventListener('change', refresh);
    // Model previews load asynchronously; pickability follows the visible view.
    const timer = setInterval(() => {
        if (active() && members.size) refresh();
    }, 500);
    timer.unref?.();
    return {
        active,
        refresh,
        clear,
        get hasPreview() {
            return hasPreview();
        },
        applyDefaults(p) {
            if (hasPreview()) throw new Error('Apply or cancel the active selection preview before changing defaults.');
            const changed = shape.value !== p.shape;
            writeSelectionDefaults({ shape, operation, match, axis: moveAxis, snap: gridSnap, spacing: gridSpacing, nudge: nudgeStep }, p);
            if (changed) shape.onchange();
            else refresh();
        },
        pickLine,
        pickMonolithGroup(identity) {
            if (ctx.tool() !== 'select' || active() || hasPreview()) return false;
            const group = groupFor(ctx.area(), identity);
            if (!group || !monolithGroupId(group.id)) return false;
            syncArea();
            const all = new Map(objects().map(o => [o.identity, o]));
            if (!group.members.every(id => all.has(id))) return false;
            lineMember = {
                identity,
                expected: pose(all.get(identity)),
                moving: 0,
                groupTargets: group.members.map(id => ({ identity: id, expected: pose(all.get(id)) })),
            };
            refresh();
            say(`${group.name} · ${group.members.length} stones selected. Delete removes the group.`);
            return true;
        },
        useLines() {
            if (hasPreview()) return false;
            shape.value = 'lines';
            shape.onchange();
            return true;
        },
        // Reconnect may reconstruct an unchanged selection, never reuse the
        // old member/token or rebase a pending edit onto the new document.
        get lineSelection() {
            syncArea();
            if (ctx.tool() !== 'select' || active() || !lineMember) return null;
            return {
                identity: lineMember.identity,
                expected: { ...lineMember.expected },
                busy: pending || !!gesture || !!lineMember.moving,
            };
        },
        beginLineCommand,
        finishLineCommand,
        menuFor,
        removeSelection,
        cancelGesture,
        get dragging() {
            return !!gesture;
        },
        get moving() {
            return !!gesture?.move;
        },
        down(e) {
            if (!active()) return false;
            if (pending) return true;
            const point = { x: e.clientX, y: e.clientY };
            if (mode.value === 'move') {
                const start = view.pick(e.clientX, e.clientY);
                if (start && members.size) gesture = { move: true, start, ...delta() };
            } else {
                resetDelta();
                gesture = { points: [point], operation: e.altKey ? 'subtract' : e.shiftKey ? 'add' : operation.value };
            }
            try {
                canvas.setPointerCapture(e.pointerId);
            } catch {
                /* released pointer */
            }
            refresh();
            return true;
        },
        move(e) {
            if (!gesture) return false;
            if (gesture.move) {
                const p = view.pick(e.clientX, e.clientY);
                if (p) {
                    try {
                        setDelta({ dx: gesture.dx + p.x - gesture.start.x, dy: gesture.dy + p.y - gesture.start.y });
                    } catch (err) {
                        say(err.message);
                    }
                }
            } else {
                const p = { x: e.clientX, y: e.clientY };
                if (shape.value === 'lasso') {
                    if (Math.hypot(p.x - gesture.points.at(-1).x, p.y - gesture.points.at(-1).y) >= 2) gesture.points.push(p);
                } else gesture.points = [gesture.points[0], p];
            }
            refresh();
            return true;
        },
        up(e) {
            if (!gesture) return false;
            if (e.type !== 'pointerup') {
                cancelGesture();
                return true;
            }
            this.move(e);
            if (gesture.points) {
                const all = objects(),
                    outlines = projectedObjects(view, all),
                    start = gesture.points[0],
                    end = gesture.points.at(-1),
                    click = Math.hypot(end.x - start.x, end.y - start.y) < 3 && gesture.points.length < 3,
                    boundary = marquee(shape.value, gesture.points),
                    hits = [...outlines]
                        .filter(([, ps]) =>
                            click ? inside(end, ps) : match.value === 'enclosed' ? enclosed(ps, boundary) : overlaps(boundary, ps),
                        )
                        .map(([id]) => id),
                    next = gesture.operation === 'replace' ? new Map() : new Map(members);
                const byId = new Map(all.map(o => [o.identity, o]));
                for (const hit of hits)
                    for (const id of groupIdsFor(ctx.area(), hit))
                        if (gesture.operation === 'subtract') next.delete(id);
                        else if (!next.has(id)) next.set(id, byId.has(id) ? pose(byId.get(id)) : {});
                if (next.size > 1024) say('Select at most 1024 objects at a time. Use a smaller shape.');
                else members = next;
            }
            gesture = null;
            refresh();
            return true;
        },
        key(e) {
            if (
                ctx.tool() !== 'select' ||
                e.defaultPrevented ||
                e.isComposing ||
                textFocus(e) ||
                e.target?.isContentEditable ||
                e.target?.closest?.('#canvasChat') ||
                document.querySelector?.('dialog[open]:not(#editorSettingsDialog)')
            )
                return false;
            if (bindings.is('selection.delete', e) && selectedMembers().length) {
                if (!e.repeat) removeSelection().catch(err => say(err.message));
                return true;
            }
            if (!active()) {
                if (!lineMember || !bindings.is('cancel', e)) return false;
                if (!pending) pickLine(null);
                return true;
            }
            if (e.target?.closest?.('button')) return false;
            if (bindings.is('selection.focus', e)) {
                focus();
                return true;
            }
            if (bindings.is('cancel', e)) {
                if (pending) return true;
                if (gesture || hasDelta()) {
                    cancelGesture();
                    resetDelta();
                    refresh();
                } else clear();
                return true;
            }
            if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && hasDelta()) {
                commit().catch(err => say(err.message));
                return true;
            }
            return false;
        },
    };
}
