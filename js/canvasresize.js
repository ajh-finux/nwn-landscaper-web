// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Resize canvas (File menu): tiles added to or taken off each side of the canvas open, with a small map of what that makes. The
// work is CanvasArea.resized's (canvas.js); the engine swaps the canvas whole and keeps the old one aside (canvassave.js).

import { ask } from './ask.js';
import { resizeCanvas, saveCanvas } from './canvassave.js';
import { engine, NEEDS_ENGINE } from './api.js';
import { $, say } from './dom.js';

const SIDES = { west: 'resizeWest', east: 'resizeEast', south: 'resizeSouth', north: 'resizeNorth' };

/** What canvasui.js gives this file: as its own `ctx`. */
let ctx = null;

export function initCanvasResize(c) {
    ctx = c;
    $('btnResizeCanvas').onclick = show;
    for (const id of Object.values(SIDES)) $(id).oninput = shown;
    $('resizeGo').onclick = go;
}

/** The boxes' numbers (an empty one is 0). */
const sides = () => Object.fromEntries(Object.entries(SIDES).map(([k, id]) => [k, Number($(id).value || 0)]));

function show() {
    const a = ctx.area();
    if (!a?.canvas) return;
    $('resizeTitle').textContent = `Resize ${a.name}`;
    for (const id of Object.values(SIDES)) $(id).value = 0;
    $('resizeMsg').textContent = engine.up ? '' : NEEDS_ENGINE;
    shown();
    $('resizeDialog').showModal();
}

/** The size the boxes make, or why they can't, and the map. */
function shown() {
    const a = ctx.area(),
        s = sides(),
        why = a.whyNotResize(s),
        zero = !Object.values(s).some(v => v);
    $('resizeSize').textContent = zero
        ? `Now ${a.tiles}×${a.tilesY} tiles.`
        : (why ?? `From ${a.tiles}×${a.tilesY} to ${a.tiles + s.west + s.east}×${a.tilesY + s.south + s.north} tiles.`);
    $('resizeSize').classList.toggle('bad', !!why && !zero);
    $('resizeGo').disabled = !!why || !engine.up;
    if (Object.values(s).every(Number.isInteger)) drawMap(a, s);
}

/** The map: the canvas as it is dashed, as it would be filled, its pieces in it, north up. */
function drawMap(a, { west, east, south, north }) {
    const x0 = Math.min(0, -west),
        x1 = Math.max(a.tiles, a.tiles + east),
        y0 = Math.min(0, -south),
        y1 = Math.max(a.tilesY, a.tilesY + north),
        svg = $('resizeMap'),
        rect = (x, y, w, h, cls) => {
            const r = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
            for (const [k, v] of Object.entries({ x: x - x0, y: y1 - y - h, width: Math.max(0, w), height: Math.max(0, h), class: cls }))
                r.setAttribute(k, v);
            return r;
        };
    svg.setAttribute('viewBox', `-1 -1 ${x1 - x0 + 2} ${y1 - y0 + 2}`);
    svg.replaceChildren(
        rect(-west, -south, a.tiles + west + east, a.tilesY + south + north, 'now'),
        ...a.canvas.pieces.map(p => rect(p.x, p.y, p.w, p.h, 'piece')),
        rect(0, 0, a.tiles, a.tilesY, 'was'),
    );
}

const count = (n, one, many = `${one}s`) => (n ? [`${n} ${n === 1 ? one : many}`] : []);

/** What taking a side in leaves out (`lost`, CanvasArea.resized's), in words; empty when nothing. */
export function lostText(lost) {
    const list = [
        ...count(lost.objects, 'placeable'),
        ...count(lost.things, 'creature, trigger or other thing', 'creatures, triggers and other things'),
        ...count(lost.entrances, 'entrance'),
        ...count(lost.effects, 'effect'),
        ...count(lost.bridges, 'bridge'),
        ...count(lost.walls, 'wall'),
        ...lost.gone,
    ];
    const out = [];
    if (list.length) out.push(`Outside the new edge, so removed: ${list.join(', ')}.`);
    if (lost.letGo.length)
        out.push(
            `Cut by the new edge: ${lost.letGo.join(', ')}. Their ground and water stay, but as plain ground and water that the Draw tool no longer changes.`,
        );
    return out;
}

/** Resizes the canvas open as the boxes say, after asking when anything is left out, and opens it at its new size. */
async function go() {
    const a = ctx.area(),
        s = sides(),
        msg = $('resizeMsg');
    if (a.whyNotResize(s)) return;
    $('resizeGo').disabled = true;
    msg.textContent = '';
    try {
        const { canvas, lost } = a.resized(s),
            text = lostText(lost);
        if (Object.values(s).some(v => v < 0)) {
            text.unshift('The ground past the sides you take in is cut off.');
            const ok = await ask({
                title: `Make ${a.name} smaller?`,
                text: [...text, "Undo can't bring it back, but the engine keeps the canvas as it was among the deleted areas."].join(
                    '\n\n',
                ),
                ok: 'Resize',
                danger: true,
            });
            if (!ok) return;
        }
        msg.textContent = 'Resizing…';
        // (the engine swaps the canvas it has: the last change goes to it first)
        await ctx.flushSave();
        const saved = await saveCanvas(a, ctx.me());
        if (!saved.ok) throw new Error(saved.error);
        await resizeCanvas(a, canvas);
        $('resizeDialog').close();
        ctx.setArea(canvas);
        say(`${a.name} is ${canvas.tiles}×${canvas.tilesY} tiles now. Undo starts again from here.`);
    } catch (err) {
        msg.textContent = `Couldn't resize ${a.name}: ${err.message}`;
    } finally {
        $('resizeGo').disabled = false;
    }
}
