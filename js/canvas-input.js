// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// Translate each contributor's controls into the same API commands as the AI.
import { $ } from './dom.js';
import { placementSettings } from './place.js';
import { scatterMix } from './scatter.js';
import { entranceSettings } from './entrancetool.js';
import { nearest } from './entrance.js';
export function canvasInput(ctx, send) {
    let drag = null,
        pointer = null,
        polygon = [];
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
            drag = null;
        },
        cancel() {
            drag = null;
            polygon = [];
            ctx.thingsTool.draft = null;
        },
        down(e, p) {
            pointer = p;
            const tool = ctx.tool(),
                a = ctx.area(),
                radius = Math.min(25, +ctx.sizeIn.value),
                strength = +ctx.strengthIn.value;
            if (tool === 'paint' && (ctx.picking() || e.altKey)) {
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
                    ...(tool === 'paint' ? { texture: ctx.paintTexture() } : tool === 'dig' ? { texture: floorTexture() } : {}),
                };
                this.dab();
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
            if (p) pointer = p;
            if (drag?.type === 'water') drag.endY = e.clientY;
        },
        up() {
            if (!drag) return;
            const d = drag;
            drag = null;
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
                    width: Math.max(3, +ctx.sizeIn.value) * 2,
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
            if (drag?.type === 'brush' && pointer) send({ ...drag, points: [{ x: pointer.x, y: pointer.y, dt: 0.1 }] });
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
                    models: [...scatterMix].map(model => ({ model })),
                    avoidSteep: $('scatterSteep').checked,
                    solid: $('scatterSolid').checked,
                });
        },
        get dragging() {
            return !!drag;
        },
        finishShape,
        key(e) {
            if (!polygon.length) return false;
            if (e.key === 'Enter') {
                finishShape();
                return true;
            }
            if (e.key === 'Escape') {
                this.cancel();
                ctx.thingsTool.refresh();
                return true;
            }
            return false;
        },
    };
}
