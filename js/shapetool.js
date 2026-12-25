// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The Paint tool's Fill a shape (asked for by Hellblazer: "turn a section of the map into grass or rock facade"): clicks on
// the ground lay an outline's corners, a click on the first one (or Enter) closes it, and its inside is painted in one edit
// (commands.js shapePaint) with what the brush would paint, the texture or the mix. Shift-drag lays a rectangle. Backspace
// takes the last corner back; Escape drops the outline.

import { $, say } from './dom.js';
import { edit } from './edits.js';
import { saveSoon } from './save.js';
import { SHAPE_MIN, SHAPE_MAX, shapeArea } from './shapefill.js';

/** Pixels from the first corner within which a click closes the outline. */
const CLOSE_PX = 12;
/** Square metres past which a fill says it is large before it paints (a 32 × 32 tile area is 102,400). */
const LARGE = 40000;
let generation = 0;

/** What strokes.js gives (initShapeTool): its ctx (app.js's), and paintSource(). */
let ctx = null;
let source = null;
/** Whether Paint fills shapes rather than brushing. */
let on = false;
/** The outline being drawn: its area, its corners, and the rectangle a Shift-drag is laying ({ from, to }), or null. */
let shape = null;

/** Who takes a closed outline instead of it being filled (Replace…): (points) => whether it took it. */
let taker = null;
export const setShapeTaker = fn => {
    taker = fn;
};

/** Whether Paint is in Fill a shape. */
export const shapeOn = () => on;
/** Whether an outline is being drawn. */
export const drawingShape = () => !!shape;

/** Area metres as an edit keeps them: to the millimetre. */
const metres = v => Math.round(v * 1000) / 1000;
const spot = p => ({ x: metres(p.x), y: metres(p.y) });

function corners(r) {
    return [
        { x: r.from.x, y: r.from.y },
        { x: r.to.x, y: r.from.y },
        { x: r.to.x, y: r.to.y },
        { x: r.from.x, y: r.to.y },
    ];
}

function show(hover = null) {
    if (!shape) {
        ctx.view.setShapeOutline(null);
        return;
    }
    if (shape.rect) ctx.view.setShapeOutline(corners(shape.rect), true);
    else ctx.view.setShapeOutline(shape.points, false, hover);
}

/** Drops the outline under way, painting nothing. */
export function cancelShape() {
    generation++;
    if (!shape) return;
    shape = null;
    ctx?.view.setShapeOutline(null);
}

function setMode(fill) {
    if (!ctx) return;
    on = fill && !ctx.readOnly() && ctx.tool() === 'paint';
    cancelShape();
    $('paintBrushMode').classList.toggle('active', !on);
    $('paintBrushMode').setAttribute('aria-pressed', String(!on));
    $('paintShapeMode').classList.toggle('active', on);
    $('paintShapeMode').setAttribute('aria-pressed', String(on));
    $('shapeNote').hidden = !on;
}

export function resetShapeMode() {
    setMode(false);
}

/** Wires the panel's Brush and Fill a shape buttons. `c`: strokes.js's ctx; `paintSource()`: what Paint paints now
 *  (`{ texture, softness }`, `{ mix }` or `{ error }`). */
export function initShapeTool(c, paintSource) {
    ctx = c;
    source = paintSource;
    $('paintBrushMode').onclick = () => setMode(false);
    $('paintShapeMode').onclick = () => setMode(true);
    setMode(false);
}

/** A press on the ground at `p` in Fill a shape: a corner, the outline closed, or (Shift) a rectangle begun. Whether the
 *  pointer should be kept until it comes up (a rectangle's drag). */
export function shapeDown(e, p) {
    const a = ctx.area();
    if (!a || ctx.readOnly() || ctx.tool() !== 'paint' || !on) return false;
    generation++;
    if (shape && shape.area !== a) cancelShape();
    if (!shape && e.shiftKey) {
        shape = { area: a, points: [], rect: { from: p, to: p } };
        show();
        return true;
    }
    shape ??= { area: a, points: [], rect: null };
    const first = shape.points[0],
        at = first && ctx.view.screenAt(first.x, first.y);
    if (shape.points.length >= SHAPE_MIN && at && Math.hypot(at.x - e.clientX, at.y - e.clientY) <= CLOSE_PX) {
        fill(shape.points);
        return false;
    }
    if (shape.points.length >= SHAPE_MAX) {
        say('The polygon has reached its 128-corner limit. Close it or remove a corner.');
        return false;
    }
    shape.points.push(spot(p));
    show(p);
    hint();
    return false;
}

function hint() {
    const n = shape.points.length;
    say(
        n < SHAPE_MIN
            ? `${n} of at least ${SHAPE_MIN} corners. Backspace takes the last back, Escape drops the shape.`
            : `${n} corners, ${Math.round(shapeArea(shape.points))} m². Click the first corner or press Enter to fill it.`,
    );
}

/** The pointer moved to ground point `p` (null: off the ground): the rectangle follows it, or the outline's last side. */
export function shapeMove(p) {
    if (!shape || !p) return;
    if (shape.rect) {
        shape.rect.to = p;
        const r = shape.rect;
        say(`${Math.abs(r.to.x - r.from.x).toFixed(1)} × ${Math.abs(r.to.y - r.from.y).toFixed(1)} m`);
    }
    show(p);
}

/** The pointer came up: a rectangle being dragged is filled. Whether it was one. */
export function shapeUp() {
    if (!shape?.rect) return false;
    if (ctx.readOnly() || ctx.tool() !== 'paint' || ctx.area() !== shape.area) {
        cancelShape();
        return true;
    }
    const pts = corners(shape.rect).map(spot);
    if (shapeArea(pts) < 1) {
        cancelShape();
        say('Drag further for a rectangle, or click corners for any shape.');
    } else fill(pts);
    return true;
}

/** Enter, Backspace and Escape while an outline is being drawn. Whether `e` was one of them. */
export function shapeKey(e) {
    if (!shape || shape.rect || e.ctrlKey || e.metaKey || e.altKey) return false;
    if (e.key === 'Enter') {
        if (shape.points.length >= SHAPE_MIN) fill(shape.points);
        else hint();
    } else if (e.key === 'Backspace' || e.key === 'Escape') {
        if (e.key === 'Escape' && e.repeat) return true;
        shape.points.pop();
        if (!shape.points.length) {
            cancelShape();
            say('');
        } else {
            show();
            hint();
        }
    } else return false;
    return true;
}

/** Paints the inside of outline `points` with what the brush paints, as one edit. The outline stays when it can't be painted
 *  (the mix empty, the palette full), so it can be filled once that is fixed. */
function fill(points) {
    if (taker?.(points)) {
        shape = null;
        return;
    }
    const a = ctx.area();
    if (!a || !on || ctx.readOnly() || ctx.tool() !== 'paint' || shape?.area !== a) {
        cancelShape();
        return;
    }
    const src = source();
    if (src.error) {
        say(src.error);
        return;
    }
    shape = null;
    ctx.view.setShapeOutline(null);
    // The soft edge reaches in as far as the brush's soft rim would: Softness of the brush's radius, or a mix's 40% (mix.js).
    const radius = +ctx.sizeIn.value;
    const cmd = src.mix
        ? { type: 'shapePaint', points, mix: src.mix, fade: src.mix.soft ? metres(radius * 0.4) : 0, strength: +ctx.strengthIn.value }
        : { type: 'shapePaint', points, texture: src.texture, fade: metres(radius * src.softness) };
    const size = shapeArea(points);
    const token = ++generation;
    const run = () => {
        if (generation !== token || ctx.area() !== a || ctx.readOnly() || ctx.tool() !== 'paint' || !on) return;
        let r;
        try {
            r = edit(a, cmd);
        } catch (error) {
            say(error.message);
            return;
        }
        ctx.view.markDirty(r.rect, false);
        if (r.band) ctx.view.markBand();
        ctx.view.syncPalette();
        saveSoon();
        say(
            r.rect || r.band
                ? `Filled ${Math.round(size)} m². Ctrl+Z takes it back.`
                : 'Nothing to fill there: the shape is off the ground.',
        );
    };
    if (size < LARGE) run();
    else {
        // (said before the work starts, so the status line shows it while the page is busy)
        say(`Filling ${Math.round(size).toLocaleString('en')} m²: a large shape takes a moment…`);
        setTimeout(run, 50);
    }
}
