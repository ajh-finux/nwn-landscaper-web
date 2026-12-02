// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { curveLayer } from './authoring-tools.js';
import { bindings, textFocus } from './keybindings.js';
import * as THREE from 'three';
import { SPACING } from './area.js';
import { handles, sampleCurve, filledOutline } from './paint-curve.js';
import { $, say } from './dom.js';

// Providers expose real saved geometry and activate its existing editor. Keeping
// the list here small lets another genuine spine join without changing picking.
export function roadSpines(ctx, editor) {
    return () =>
        ctx
            .area()
            .paintCurves.filter(c => curveLayer(ctx.area(), c).visible && !curveLayer(ctx.area(), c).locked)
            .map((curve, index) => {
                const area = ctx.area(),
                    version = curve.version,
                    closed = !!(curve.fill || curve.closed);
                const lines = [closed ? filledOutline(ctx.area(), curve.anchors) : sampleCurve(curve.anchors, 0.625, ctx.area())],
                    markers = [...curve.anchors];
                for (let i = 0; i < curve.anchors.length; i++) {
                    const h = handles(curve.anchors, i, closed);
                    for (const part of ['incoming', 'outgoing']) {
                        if (!closed && (part === 'incoming' ? i === 0 : i === curve.anchors.length - 1)) continue;
                        // Vector2.height aliases its y coordinate; overlay points use
                        // height only for an explicit elevation, as water seeds do.
                        const point = { x: h[part].x, y: h[part].y };
                        lines.push([curve.anchors[i], point]);
                        markers.push(point);
                    }
                }
                return {
                    id: `road:${curve.id}`,
                    label:
                        curve.name ||
                        (curve.authoringOnly ? curve.featureKind + ' ' + (index + 1) : '') ||
                        `${curve.fill ? 'Shape' : curve.closed ? 'Outline' : 'Road'} ${index + 1}`,
                    lines,
                    markers,
                    editable: true,
                    contextCurrent: () => {
                        if (ctx.area() !== area) return false;
                        const current = area.paintCurves.find(c => c.id === curve.id);
                        if (!current || current.version !== version) return false;
                        const layer = curveLayer(area, current);
                        return layer.visible && !layer.locked;
                    },
                    remove: () => editor.removeSaved(),
                    hit: e => editor.hit(e),
                    activate: () => editor.open(curve.id),
                    clear: () => editor.reset(),
                };
            });
}
export function waterHandles(ctx) {
    return () => {
        const area = ctx.area();
        // Generated stream, lake and coastline patches belong to the saved spline or outline.
        // Keep the spline or outline selectable through roadSpines, even when its layer is hidden or locked.
        const ownedWater = new Set(
            area.paintCurves.filter(c => c.authoringOnly && ['stream', 'lake', 'coastline'].includes(c.generation?.kind)).map(c => c.id),
        );
        return area.water.flatMap((body, index) => {
            if (ownedWater.has(body.authoringCurveId)) return [];
            const point = { x: body.i * SPACING, y: body.j * SPACING, height: body.level + 0.18 },
                lines = [];
            if (body.bounds) {
                const [i0, j0, i1, j1] = body.bounds;
                lines.push(
                    [
                        [i0, j0],
                        [i1, j0],
                        [i1, j1],
                        [i0, j1],
                        [i0, j0],
                    ].map(([i, j]) => ({ x: i * SPACING, y: j * SPACING, height: body.level + 0.18 })),
                );
            }
            return [
                {
                    id: `water:${body.i}:${body.j}:${body.bounds?.join(',') ?? ''}`,
                    label: `Water ${index + 1}`,
                    lines,
                    markers: [point],
                    activate() {
                        $('selectionWater').hidden = false;
                        $('selectionWaterInfo').textContent =
                            `Seed ${point.x.toFixed(2)}, ${point.y.toFixed(2)} m · Level ${body.level.toFixed(2)} m${body.bounds ? ' · Imported flood bounds shown' : ''}`;
                        $('selectionWaterEdit').onclick = () => ctx.selectTool('water');
                    },
                    clear() {
                        $('selectionWater').hidden = true;
                    },
                },
            ];
        });
    };
}
export function selectSpines(ctx, providers) {
    const group = new THREE.Group(),
        view = ctx.view,
        canvas = view.renderer.domElement;
    let entries = [],
        selected = null;
    function dispose() {
        group.removeFromParent();
        for (const child of group.children) {
            child.geometry.dispose();
            child.material.dispose();
        }
        group.clear();
    }
    function ground(p) {
        const a = ctx.area(),
            x = Math.max(0, Math.min(a.sizeX, p.x)),
            y = Math.max(0, Math.min(a.sizeY, p.y));
        return new THREE.Vector3(x, p.height ?? a.heightAt(x, y) + 0.18, a.sizeY - y);
    }
    function draw(points, color, size = 0) {
        if (!points.length) return;
        const geometry = new THREE.BufferGeometry().setFromPoints(points.map(ground));
        const material = size
            ? new THREE.PointsMaterial({ color, size, sizeAttenuation: false, depthTest: false })
            : new THREE.LineBasicMaterial({ color, depthTest: false });
        material.depthWrite = false;
        material.transparent = true;
        material.opacity = 0.65;
        const item = size ? new THREE.Points(geometry, material) : new THREE.Line(geometry, material);
        item.renderOrder = 6;
        group.add(item);
    }
    function clear() {
        entries.find(e => e.id === selected)?.clear?.();
        selected = null;
        $('selectionWater').hidden = true;
    }
    function refresh() {
        dispose();
        if (ctx.tool() !== 'select') {
            clear();
            entries = [];
            return;
        }
        const previous = entries.find(e => e.id === selected);
        entries = providers.flatMap(provider => provider());
        if (selected && !entries.some(e => e.id === selected)) {
            previous?.clear?.();
            clear();
        }
        for (const entry of entries) {
            if (entry.id === selected && entry.editable) continue;
            const color = entry.id === selected ? 0xffdc75 : entry.id.startsWith('water:') ? 0x6598b5 : 0x7da9a4;
            for (const line of entry.lines) draw(line, color);
            draw(entry.markers, color, 6);
        }
        entries.find(e => e.id === selected && !e.editable)?.activate();
        if (entries.length) view.scene.add(group);
        $('selectionSummary').textContent =
            `${entries.length} editable curves or water bodies. ${selected ? (entries.find(e => e.id === selected)?.label ?? '') : 'Nothing selected.'}`;
    }
    function nearest(e, candidates = entries) {
        const rect = canvas.getBoundingClientRect(),
            mouse = new THREE.Vector2(e.clientX, e.clientY);
        const screen = p => {
            const v = ground(p).project(view.camera);
            return new THREE.Vector2(rect.left + ((1 + v.x) * rect.width) / 2, rect.top + ((1 - v.y) * rect.height) / 2);
        };
        let hit = null,
            distance = 10;
        for (const entry of candidates)
            for (const p of entry.markers) {
                const d = screen(p).distanceTo(mouse);
                if (d < distance) {
                    distance = d;
                    hit = entry;
                }
            }
        if (hit) return hit;
        distance = 7;
        for (const entry of candidates)
            for (const line of entry.lines)
                for (let i = 1; i < line.length; i++) {
                    const start = screen(line[i - 1]),
                        end = screen(line[i]),
                        delta = end.clone().sub(start);
                    const t = Math.max(0, Math.min(1, mouse.clone().sub(start).dot(delta) / (delta.lengthSq() || 1)));
                    const d = start.addScaledVector(delta, t).distanceTo(mouse);
                    if (d < distance) {
                        distance = d;
                        hit = entry;
                    }
                }
        return hit;
    }
    function choose(identity) {
        clear();
        const entry = entries.find(e => e.id === identity);
        selected = entry?.id ?? null;
        entry?.activate();
        refresh();
    }
    return {
        refresh,
        clear,
        contextItems(e, allowed, beforeChoose = () => {}) {
            if (ctx.tool() !== 'select') return [];
            // Only rendered saved splines qualify; ordinary water handles have
            // their own editor and must not become spline commands.
            const hit = nearest(
                e,
                entries.filter(entry => entry.contextCurrent?.()),
            );
            if (!hit) return [];
            const valid = () => ctx.tool() === 'select' && allowed() && hit.contextCurrent();
            const activate = () => {
                if (!valid()) return false;
                beforeChoose();
                choose(hit.id);
                return selected === hit.id;
            };
            const disabled = !valid();
            return [
                { label: 'Edit spline', disabled, run: activate },
                { label: 'Delete spline', disabled, run: () => (activate() ? hit.remove() : undefined) },
            ];
        },
        get selectedId() {
            return selected;
        },
        select: choose,
        deselect() {
            clear();
            refresh();
        },
        down(e) {
            if (ctx.tool() !== 'select') return false;
            const current = entries.find(entry => entry.id === selected);
            if (current?.editable && current.hit(e)) return false;
            const hit = nearest(e);
            if (hit?.id === selected) return !hit.editable;
            choose(hit?.id);
            return hit ? true : 'empty';
        },
        key(e) {
            if (ctx.tool() !== 'select') return false;
            if (selected && !entries.find(entry => entry.id === selected)?.editable && bindings.is('selection.delete', e)) {
                if (
                    e.defaultPrevented ||
                    e.isComposing ||
                    textFocus(e) ||
                    e.target?.isContentEditable ||
                    e.target?.closest?.('#canvasChat') ||
                    document.querySelector?.('dialog[open]')
                )
                    return false;
                if (!e.repeat) say('Delete supports saved roads and editable objects, not this selected line or water body.');
                return true;
            }
            if (!bindings.is('cancel', e)) return false;
            clear();
            refresh();
            return true;
        },
    };
}
