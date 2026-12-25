// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// Translate each contributor's controls into the same API commands as the AI.
import { bindings } from './keybindings.js';
import { $ } from './dom.js';
import { placementSettings } from './place.js';
import { scatterMix } from './scatter.js';
import { entranceSettings } from './entrancetool.js';
import { nearest } from './entrance.js';
import { paintRadius } from './tools.js';
// The window sees releases even when capture fails or the pointer leaves the canvas.
export function bindTimedBrushRelease(input, canvas, win, doc, stop) {
    for (const type of ['pointerup', 'pointercancel']) {
        win.addEventListener(
            type,
            e => {
                if (input.endTimedPointer(e) && e.target === canvas) stop(e);
            },
            true,
        );
    }
    win.addEventListener('blur', () => input.endTimedPointer());
    doc.addEventListener('visibilitychange', () => {
        if (doc.visibilityState !== 'visible') input.endTimedPointer();
    });
}
export function canvasInput(ctx, send, sendTimed = send) {
    let drag = null,
        pointer = null,
        polygon = [];
    let paint = null,
        paintAnchor = null;
    let timedPointer = null,
        timedPending = false;
    // At most one held dab awaits acknowledgement; never queue timer ticks locally.
    const isTimed = () => drag?.type === 'brush' && drag.tool !== 'paint';
    function timedDab(command) {
        if (timedPending) return;
        const pending = sendTimed(command);
        if (!pending || typeof pending.then !== 'function') return;
        timedPending = true;
        Promise.resolve(pending)
            .catch(() => {
                if (isTimed()) drag = null;
                timedPointer = null;
            })
            .finally(() => {
                timedPending = false;
            });
    }
    function flushPaint() {
        if (paint.points.length) send({ ...drag, points: paint.points });
        paint.points = [];
        paint.extent = 0;
    }
    function addPaint(x, y) {
        const distance = paint.last ? Math.hypot(x - paint.last.x, y - paint.last.y) : 0;
        // Each brush command accepts up to 64 points over a 64 metre path.
        if (paint.points.length === 64 || paint.extent + distance > 63) flushPaint();
        if (paint.points.length) paint.extent += distance;
        paint.last = { x, y, dt: 0.1 };
        paint.points.push(paint.last);
    }
    function tracePaint(p, finish = false) {
        if (!p) return;
        if (!paint.last) {
            addPaint(p.x, p.y);
            return;
        }
        const from = paint.last,
            distance = Math.hypot(p.x - from.x, p.y - from.y),
            spacing = paintRadius(drag.radius, drag.strength);
        if (!distance || (!finish && distance < spacing)) return;
        const steps = Math.ceil(distance / spacing);
        for (let i = 1; i < steps; i++) {
            addPaint(from.x + (p.x - from.x) * (i / steps), from.y + (p.y - from.y) * (i / steps));
        }
        addPaint(p.x, p.y);
    }
    const floorTexture = () =>
        ctx.library.byId.get(ctx.paintTexture())?.category === 'Floors'
            ? ctx.paintTexture()
            : ctx.library.byId.has('woodOld')
              ? 'woodOld'
              : undefined;
    const createThing = (p, outline) => {
        const k = ctx.thingsTool.armed,
            blueprint = ctx.thingsTool.blueprint;
        if (k.blueprint && !blueprint) throw new Error('Choose a blueprint first');
        return {
            type: 'create',
            kind: 'thing',
            properties: {
                kind: k.kind,
                blueprint: blueprint?.resref || '',
                x: p.x,
                y: p.y,
                ...(blueprint?.name ? { name: blueprint.name } : {}),
                ...(k.preset?.fields ? { fields: k.preset.fields } : {}),
                ...(outline ? { outline } : {}),
            },
        };
    };
    function finishShape() {
        if (polygon.length < 3) throw new Error('An outline needs at least three corners');
        send(createThing({ x: polygon[0][0], y: polygon[0][1] }, polygon));
        polygon = [];
        ctx.thingsTool.draft = null;
        ctx.thingsTool.refresh();
    }
    return {
        release() {
            if (paint) {
                tracePaint(pointer, true);
                flushPaint();
                paintAnchor = paint.last;
            }
            paint = null;
            drag = null;
            timedPointer = null;
        },
        endTimedPointer(e) {
            if (isTimed() && (e == null || e.pointerId === timedPointer)) {
                this.release();
                return true;
            }
            return false;
        },
        resetPaint() {
            paintAnchor = null;
            if (paint || isTimed()) drag = null;
            timedPointer = null;
            paint = null;
        },
        cancel() {
            this.resetPaint();
            drag = null;
            polygon = [];
            ctx.thingsTool.draft = null;
        },
        down(e, p) {
            if (isTimed()) return true;
            pointer = p;
            const tool = ctx.tool(),
                a = ctx.area(),
                radius = Math.min(50, +ctx.sizeIn.value),
                strength = +ctx.strengthIn.value;
            if (tool === 'paint' && (ctx.picking() || e.altKey)) {
                this.resetPaint();
                drag = null;
                ctx.setPicking(false);
                ctx.pickTexture(p);
                return true;
            }
            if (['raise', 'lower', 'smooth', 'flatten', 'paint', 'dig'].includes(tool)) {
                const sample = a.sampleAt(p.x, p.y);
                const level =
                    tool === 'dig' ? (a.void(sample.i, sample.j) ? (a.roof ?? 0) - 6 : a.heightAt(p.x, p.y)) : a.heightAt(p.x, p.y);
                drag = {
                    type: 'brush',
                    tool,
                    radius: tool === 'dig' ? Math.max(3, radius) : radius,
                    strength,
                    level,
                    ...(tool === 'flatten' ? { flattenProfile: 'level-core-v1' } : {}),
                    ...(tool === 'paint'
                        ? {
                              texture: ctx.paintTexture(),
                              ...(Number(ctx.softnessIn?.value) > 0 ? { softness: Number(ctx.softnessIn.value) } : {}),
                          }
                        : tool === 'dig'
                          ? { texture: floorTexture() }
                          : {}),
                };
                if (tool === 'paint') {
                    paint = { points: [], extent: 0, last: null };
                    if (e.shiftKey && paintAnchor) {
                        tracePaint(paintAnchor);
                        this.release();
                    } else tracePaint(p);
                } else {
                    timedPointer = e.pointerId;
                    this.dab();
                }
                return true;
            }
            if (tool === 'water') {
                const sample = a.sampleAt(p.x, p.y),
                    body = a.bodyAt(sample.i, sample.j);
                if (e.shiftKey) {
                    send({ type: 'water', action: 'remove', x: p.x, y: p.y });
                    return true;
                }
                drag = {
                    type: 'water',
                    x: p.x,
                    y: p.y,
                    startY: e.clientY,
                    level: body?.level ?? a.heightAt(p.x, p.y) + 0.3,
                    ground: body ? a.heights[body.j * a.nx + body.i] : a.heightAt(p.x, p.y),
                    endY: e.clientY,
                };
                return true;
            }
            if (['room', 'ramp', 'descent'].includes(tool)) {
                drag = { type: tool, from: { x: p.x, y: p.y } };
                return true;
            }
            if (tool === 'entrance') {
                if (e.shiftKey) {
                    const hit = nearest(a.entrances, p.x, p.y);
                    if (hit) send({ type: 'entrance', action: 'remove', id: hit.id });
                } else send({ type: 'entrance', action: 'create', properties: entranceSettings(p) });
                return true;
            }
            if (tool === 'scatter') {
                drag = { type: 'scatter', action: e.shiftKey ? 'remove' : 'add', radius };
                this.dab();
                return true;
            }
            if (tool === 'place' && !ctx.view.pickObject(e.clientX, e.clientY)) {
                if (!e.shiftKey) {
                    const settings = placementSettings();
                    if (!settings.model) throw new Error('Choose a placeable first');
                    send({ type: 'create', kind: 'object', properties: { ...settings, x: p.x, y: p.y } });
                }
                return true;
            }
            if (tool === 'things' && ctx.view.pickThing(e.clientX, e.clientY, true) == null) {
                if (ctx.thingsTool.armed.shape) {
                    if (polygon.length >= 3 && Math.hypot(p.x - polygon[0][0], p.y - polygon[0][1]) < 1.5) finishShape();
                    else {
                        polygon.push([p.x, p.y]);
                        ctx.thingsTool.draft = polygon;
                        ctx.thingsTool.refresh();
                    }
                } else send(createThing(p));
                return true;
            }
            return false;
        },
        move(e, p) {
            if (isTimed()) {
                if (e.pointerId !== timedPointer) return;
                if (e.buttons != null && !(e.buttons & 1)) {
                    this.release();
                    return;
                }
                pointer = p;
                return;
            }
            if (paint) {
                if (p) tracePaint(p);
                else if (pointer) {
                    tracePaint(pointer, true);
                    flushPaint();
                    paint.last = null;
                }
                pointer = p;
            } else if (p) pointer = p;
            if (drag?.type === 'water') drag.endY = e.clientY;
        },
        up() {
            if (!drag) return;
            const d = drag;
            this.release();
            if (d.type === 'water')
                send({
                    type: 'water',
                    action: 'set',
                    x: d.x,
                    y: d.y,
                    level: Math.max(d.ground + 0.05, d.level + (d.startY - d.endY) * 0.03),
                });
            if (d.type === 'room')
                send({ ...d, to: { x: pointer.x, y: pointer.y }, level: ctx.area().heightAt(d.from.x, d.from.y), texture: floorTexture() });
            if (d.type === 'ramp')
                send({
                    ...d,
                    to: { x: pointer.x, y: pointer.y },
                    width: Math.min(50, Math.max(3, +ctx.sizeIn.value) * 2),
                    ...($('rampRise').value === '' ? {} : { rise: +$('rampRise').value }),
                    keepWalkable: $('rampWalkable').checked,
                    ...($('rampStairs').checked ? { step: +$('rampStep').value } : {}),
                    carve: $('rampCarve').checked,
                });
            if (d.type === 'descent')
                send({
                    ...d,
                    to: { x: pointer.x, y: pointer.y },
                    floors: Math.round(+$('descentFloors').value),
                    drop: +$('descentDrop').value,
                    clearance: +$('descentCeiling').value,
                    flip: $('descentFlip').checked,
                    texture: floorTexture(),
                });
        },
        dab() {
            if (paint) {
                flushPaint();
                return;
            }
            if (isTimed()) {
                if (drag.tool !== ctx.tool()) {
                    this.release();
                    return;
                }
                if (pointer) timedDab({ ...drag, points: [{ x: pointer.x, y: pointer.y, dt: 0.1 }] });
            }
            if (drag?.type === 'scatter' && pointer)
                send({
                    ...drag,
                    x: pointer.x,
                    y: pointer.y,
                    count: 4,
                    seed: Math.floor(Math.random() * 4294967296),
                    spacing: Math.sqrt(100 / +$('scatterDensity').value),
                    minScale: Math.min(+$('scatterMin').value, +$('scatterMax').value),
                    maxScale: Math.max(+$('scatterMin').value, +$('scatterMax').value),
                    models: [...scatterMix].map(([model, share]) => ({ model, share })),
                    avoidSteep: $('scatterSteep').checked,
                    solid: $('scatterSolid').checked,
                });
        },
        get timedDragging() {
            return isTimed();
        },
        get hasPreview() {
            return !!drag || !!paint || polygon.length > 0;
        },
        get dragging() {
            return !!drag;
        },
        finishShape,
        key(e) {
            if (!polygon.length) return false;
            if (bindings.is('confirm', e)) {
                finishShape();
                return true;
            }
            if (bindings.is('cancel', e)) {
                this.cancel();
                ctx.thingsTool.refresh();
                return true;
            }
            return false;
        },
    };
}
