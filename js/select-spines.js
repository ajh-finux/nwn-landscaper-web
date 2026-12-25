// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { curveLayer, identityEditable } from './authoring-tools.js';
import { hasWallFeatures, wallFeatureGroupIds } from './dry-stone-features.js';
import { ownedDryStoneGate } from './wall-accessories.js';
import { bindings, textFocus } from './keybindings.js';
import * as THREE from 'three';
import { SPACING } from './area.js';
import { itemFree } from './layers.js';
import { streamWater } from './streams.js';
import { curveLine } from './sides.js';
import { curveNoun } from './roads.js';
import { cedarSavedStockLines, legacyCedarStockOutline } from './cedar-rail-fence.js';
import { modularArcStations } from './modular-barrier.js';
import { handles, sampleCurve, filledOutline } from './paint-curve.js';
import { $, say } from './dom.js';

// Resolve the existing authority, never infer ownership from a blueprint/tag.
export function palisadeSpineFor(area, identity) {
    const group = typeof identity === 'string' && identity.startsWith('group:') ? identity.slice(6) : null;
    const attached=(area?.paintCurves??[]).filter(c=>hasWallFeatures(c.profile?.dryStone)&&
        (group?wallFeatureGroupIds(c).includes(group):area.groups.some(g=>wallFeatureGroupIds(c).includes(g.id)&&g.members.includes(identity))));
    if(attached.length) {
        if(attached.length!==1)return null;
        const curve=attached[0], layer=curveLayer(area,curve);
        try {
            const owned=ownedDryStoneGate(area,curve);
            return layer.visible&&!layer.locked&&owned.length&&identityEditable(area,'thing:'+owned[0].id)?'road:'+curve.id:null;
        } catch {return null;}
    }
    const matches = (area?.paintCurves ?? []).filter(
        c =>
            c.generation?.kind === 'palisade' &&
            (group ? c.generation.groupId === group : c.generation.members?.some(t => identity === 'thing:' + t.id)),
    );
    if (matches.length !== 1) return null;
    const curve = matches[0],
        layer = curveLayer(area, curve);
    const groups = area.groups?.filter(g => g.id === curve.generation.groupId);
    if (groups?.length !== 1 || !Array.isArray(curve.generation.members)) return null;
    const saved = groups[0], ids = curve.generation.members.map(t => 'thing:' + t.id);
    if (!layer?.visible || layer.locked || !ids.length || saved.members.length !== ids.length ||
        !saved.members.every((id, i) => id === ids[i])) return null;
    const owned = new Set(ids), live = new Set(area.things.map(t => 'thing:' + t.id));
    if (owned.size !== ids.length || !ids.every(id => live.has(id)) ||
        area.groups.some(g => g !== saved && g.members.some(id => owned.has(id)))) return null;
    // identityEditable already visits the full (now proven exclusive)
    // group. Calling it on each member made a 505-piece fence take >20 s.
    if (!identityEditable(area, ids[0])) return null;
    return 'road:' + curve.id;
}

export function isGeneratedFence(curve) {
    return curve?.authoringOnly === true && curve.featureKind === 'palisade' &&
        curve.generation?.kind === 'palisade' &&
        (curve.profile?.cedarRail === true || ['wattle', 'wattle-left', 'wattle-right'].includes(curve.profile?.modularBarrier?.style));
}

/** Only saved Fence-tool families can be regrabbed; imported or standalone
 * stock is still an ordinary Thing, even with the same blueprint. */
export function fenceSpineFor(area, identity) {
    const spine = palisadeSpineFor(area, identity);
    if (!spine) return null;
    const curve = area.paintCurves.find(c => 'road:' + c.id === spine);
    return isGeneratedFence(curve) ? curve.id : null;
}

export function drawFenceTarget(area, view, e) {
    const picked = view.pickThing(e.clientX, e.clientY, true);
    if (picked != null) {
        return { id: typeof picked === 'number' ? fenceSpineFor(area, 'thing:' + picked) : null, blocked: true };
    }
    const rect = view.renderer.domElement.getBoundingClientRect();
    const mouse = new THREE.Vector2(e.clientX, e.clientY);
    const project = p => {
        const v = new THREE.Vector3(p.x, p.height, area.sizeY - p.y).project(view.camera);
        return new THREE.Vector2(rect.left + ((1 + v.x) * rect.width) / 2, rect.top + ((1 - v.y) * rect.height) / 2);
    };
    let best = 5, identity = null;
    for (const c of area.paintCurves) {
        if (!isGeneratedFence(c) || !c.profile.cedarRail) continue;
        for (const { id, points: [a,b] } of cedarPickLines(area, c, view.showsThing?.bind(view))) {
            const distance = projectedLineDistance(mouse, project(a), project(b));
            if (distance < best) {
                identity = id;
                best = distance;
            }
        }
    }
    if (!identity || view.pickObject?.(e.clientX, e.clientY)) return { id: null, blocked: false };
    return { id: fenceSpineFor(area, identity), blocked: true };
}

function projectedLineHit(mouse, start, end) {
    const delta = end.clone().sub(start);
    const t = Math.max(0, Math.min(1, mouse.clone().sub(start).dot(delta) / (delta.lengthSq() || 1)));
    return { t, distance: start.addScaledVector(delta, t).distanceTo(mouse) };
}
const projectedLineDistance = (...args) => projectedLineHit(...args).distance;

// Thin pickable meshes can miss by a few screen pixels, especially viewed
// from above. Keep a pick-only line on the actual saved stock; don't render
// it as an authored guide or reconstruct ownership from a model name.
function cedarPickLines(area, curve, visible) {
    if (!visible ||
        palisadeSpineFor(area, 'group:' + curve.generation?.groupId) !== 'road:' + curve.id) return [];
    return cedarSavedStockLines(area, curve, visible);
}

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
                    closed = !!(curve.fill || curve.closed), legacy = legacyCedarStockOutline(curve);
                const lines = legacy ? [] : [modularArcStations(curve.profile?.modularBarrier, curve.anchors) ??
                    (closed ? filledOutline(ctx.area(), curve.anchors) : sampleCurve(curve.anchors, 0.625, ctx.area()))],
                    markers = legacy ? [] : [...curve.anchors];
                for (let i = 0; !legacy && !curve.profile?.modularBarrier && !curve.profile?.dryStone && i < curve.anchors.length; i++) {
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
                        (legacy ? 'Legacy Cedar fence · original guide not saved' : '') ||
                        (curve.authoringOnly ? curve.featureKind + ' ' + (index + 1) : '') ||
                        `${curve.fill ? 'Shape' : curve.closed ? 'Outline' : 'Road'} ${index + 1}`,
                    lines,
                    markers,
                    editable: true,
                    ...(curve.featureKind === 'stream' && {
                        streamNodes: curve.anchors,
                        addNode: event => editor.doubleClick(event),
                        removeNode: event => editor.removeContextNode(event),
                    }),
                    ...(curve.profile?.cedarRail && curve.shapePreset === 'open-zigzag' && {
                        ownedPickLines: () => cedarPickLines(area, curve, ctx.view.showsThing?.bind(ctx.view)),
                    }),
                    contextCurrent: () => {
                        if (ctx.area() !== area) return false;
                        const current = area.paintCurves.find(c => c.id === curve.id);
                        if (!current || current.version !== version) return false;
                        const layer = curveLayer(area, current);
                        return (
                            layer.visible &&
                            !layer.locked &&
                            (current.generation?.kind !== 'palisade' ||
                                palisadeSpineFor(area, 'group:' + current.generation.groupId) === 'road:' + current.id)
                        );
                    },
                    remove: () => editor.removeSaved(),
                    hit: e => editor.hit(e),
                    activate: event => editor.open(curve.id, event),
                    clear: () => editor.reset(),
                };
            });
}
/** Native sectioned curves share the ordinary Select tool, but edit through their own command path. */
export function nativeSpines(ctx) {
    return () => {
        const area = ctx.area();
        if (!area || !ctx.openNativeCurve || ctx.readOnly?.() || area.canvas || area.paintCurves?.length) return [];
        return (area.curves ?? []).filter(c => itemFree(area, `curve:${c.id}`)).map(c => {
            const point = p => ({ x: p.x, y: p.y, ...(c.featureKind === 'stream' && c.level != null && {
                height: Math.max(area.heightAt(p.x, p.y), c.level) + 0.18,
            }) });
            return {
                id: `native:${c.id}`,
                label: `${curveNoun(c)} ${c.id}`,
                lines: [curveLine(c).map(point)],
                markers: c.anchors.map(point),
                editable: true,
                hit: () => false,
                activate: () => ctx.area() === area && !ctx.readOnly?.() && itemFree(area, `curve:${c.id}`) && ctx.openNativeCurve(c.id),
            };
        });
    };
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
            if (ownedWater.has(body.authoringCurveId) || streamWater(area, body)) return [];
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
    group.userData.splineGuides = true;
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
            ? new THREE.PointsMaterial({ color, size, sizeAttenuation: false, depthTest: !view.splineXray })
            : new THREE.LineBasicMaterial({ color, depthTest: !view.splineXray });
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
    function projector() {
        const rect = canvas.getBoundingClientRect();
        return p => {
            const v = ground(p).project(view.camera);
            return new THREE.Vector2(rect.left + ((1 + v.x) * rect.width) / 2, rect.top + ((1 - v.y) * rect.height) / 2);
        };
    }
    const visible = (p, q = null, t = 0) =>
        !view.splinePointVisible || view.splinePointVisible(q ? ground(p).lerp(ground(q), t) : ground(p));
    function nearest(e, candidates = entries) {
        const mouse = new THREE.Vector2(e.clientX, e.clientY), screen = projector();
        let hit = null,
            distance = 10;
        for (const entry of candidates)
            for (const p of entry.markers) {
                const d = screen(p).distanceTo(mouse);
                if (d < distance && visible(p)) {
                    distance = d;
                    hit = entry;
                }
            }
        if (hit) return hit;
        distance = 7;
        for (const entry of candidates)
            for (const line of entry.lines)
                for (let i = 1; i < line.length; i++) {
                    const { distance: d, t } = projectedLineHit(mouse, screen(line[i - 1]), screen(line[i]));
                    if (d < distance && visible(line[i - 1], line[i], t)) {
                        distance = d;
                        hit = entry;
                    }
                }
        return hit;
    }
    function choose(identity, event) {
        clear();
        const entry = entries.find(e => e.id === identity);
        selected = entry?.id ?? null;
        entry?.activate(event);
        refresh();
    }
    return {
        refresh,
        clear,
        contextItems(e, allowed, beforeChoose = () => {}, identity = null) {
            if (ctx.tool() !== 'select') return [];
            // Only rendered saved splines qualify; ordinary water handles have
            // their own editor and must not become spline commands.
            const candidates = entries.filter(entry => entry.contextCurrent?.());
            const hit = identity ? candidates.find(entry => entry.id === identity) : nearest(e, candidates);
            if (!hit) return [];
            const valid = () => ctx.tool() === 'select' && allowed() && hit.contextCurrent();
            const activate = () => {
                if (!valid()) return false;
                beforeChoose();
                choose(hit.id, e);
                return selected === hit.id;
            };
            const disabled = !valid();
            const items = [{ label: 'Edit spline', disabled, run: activate }];
            if (hit.streamNodes) {
                const mouse = new THREE.Vector2(e.clientX, e.clientY), screen = projector();
                const anchor = hit.streamNodes.some(p => screen(p).distanceTo(mouse) < 10 && visible(p));
                items.push({
                    label: anchor ? 'Remove node' : 'Add node here',
                    disabled: disabled || (anchor && hit.streamNodes.length <= 2),
                    run: () => {
                        if (anchor && hit.streamNodes.length <= 2) return;
                        if (activate()) (anchor ? hit.removeNode : hit.addNode)(e);
                    },
                });
            }
            items.push({ label: 'Delete spline', disabled, run: () => (activate() ? hit.remove() : undefined) });
            return items;
        },
        get selectedId() {
            return selected;
        },
        select: choose,
        // The Draw inspector already owns this saved draft; do not reactivate it.
        adopt(identity) { selected = identity; refresh(); },
        ownedPieceAt(e) {
            // Preserve normal guide/handle picking. This small tolerance is
            // only a fallback when the mesh ray missed and no actual line is hit.
            if (ctx.tool() !== 'select' || nearest(e)) return null;
            const mouse = new THREE.Vector2(e.clientX, e.clientY), screen = projector();
            let nearestId = null, distance = 5;
            for (const entry of entries) if (entry.ownedPickLines && entry.contextCurrent?.()) {
                for (const { id, points: [a, b] } of entry.ownedPickLines?.() ?? []) {
                    const d = projectedLineDistance(mouse, screen(a), screen(b));
                    if (d >= distance) continue;
                    nearestId = id;
                    distance = d;
                }
            }
            return nearestId;
        },
        deselect() {
            clear();
            refresh();
        },
        down(e) {
            if (ctx.tool() !== 'select') return false;
            const current = entries.find(entry => entry.id === selected);
            if (current?.editable && current.hit(e)) return false;
            const hit = nearest(e);
            if (hit && hit.id === selected) return !hit.editable;
            choose(hit?.id, e);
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
                    document.querySelector?.('dialog[open]:not(#editorSettingsDialog)')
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
