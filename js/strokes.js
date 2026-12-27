// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The pointer over the view: a press starts a stroke with the tool that is on (sculpt, paint, dig, a room, a ramp, a descent,
// water, an entrance, placing, scattering), dragging carries it on each frame, and letting go ends it. Also the right-click menu
// on a marker, the status line's position, and ?debug's pointer readout.

import { TILE, DEFAULT_TEXTURE, SHALLOW } from './area.js';
import { digFloor } from './roof.js';
import { roomRect, roomFloor, rampPlan, descentPlan, DIG_MIN } from './tools.js';
import { ask } from './ask.js';
import { $, say } from './dom.js';
import { models, transformer, selectObject, placeDown, placeDrag } from './place.js';

import { scatterMix, scatterCommand, showScatter } from './scatter.js';
import { creatureMix, creatureCommand, creaturesOn, creaturesPlaced } from './creaturemix.js';
import { ambienceCommand, ambienceReady, showAmbienceStroke } from './ambiencetool.js';
import { waterDown, waterDrag, showWater } from './water.js';
import { entranceCursor, entranceDown } from './entrancetool.js';
import { live } from './live.js';
import { showLightTool } from './lighttool.js';
import { saveSoon, unsaved } from './save.js';
import { edit, editLive, editLog, replayEdits } from './edits.js';
import { placeText } from './piecesui.js';
import { initShapeTool, shapeOn, drawingShape, shapeDown, shapeMove, shapeUp } from './shapetool.js';
import { initReplaceTool, replaceDown, replacing } from './replacetool.js';
import { initDrawTool, drawCursor, drawDown, drawMove, drawUp, roadWidth, drawsWidth, drawHandles, drawFrame } from './drawtool.js';
import { turnedId } from './turn.js';
import { coverSource } from './coverpanel.js';

/** How long a brush that moves the ground waits for the models standing on it (ms). */
const MODELS_WAIT_MS = 4000;

/** What app.js gives this file (initStrokes): `area()`, `tool()`, `readOnly()`, `view`, the Things tool (`thingsTool`),
 *  `selectTool(id)`, the Paint tool's `paintTexture()`, `mixOn()`, `currentMix()`, `picking()` ('one', 'mix' or false),
 *  `setPicking(on)`, `pickTexture(p, add)` and `pickMix(p)`, the texture
 *  `library`, the brush's `sizeIn`, `strengthIn` and `softnessIn` sliders, and the Light tool's `lightPair()`. */
let ctx = null;

// ?debug: show what the pointer is doing (to diagnose input on other machines).
const debug = new URLSearchParams(location.search).has('debug');
const dbg = { last: '-', downs: 0, strokes: 0, stamps: 0, note: '' };
function showDebug() {
    if (!debug) return;
    say(`[debug] last: ${dbg.last} · downs ${dbg.downs} · strokes ${dbg.strokes} · stamps ${dbg.stamps} ${dbg.note}`);
}

let canvas = null;
let stroke = null; // { tool, live (its edit, edits.js), last, ... }
let mouse = null; // last client position over the canvas
let rmb = null; // where and when a right-click began, to tell a click from a drag that turns the view
let placePointer = null; // the pointer whose Place press is waiting for its model

/** Sends pointer `pointerId`'s moves to the canvas until it is released, even off the canvas. The browser refuses a pointer that
 *  is no longer down; the stroke goes on without the capture, and ?debug shows the refusal. */
function capture(pointerId) {
    try {
        canvas.setPointerCapture(pointerId);
    } catch (err) {
        dbg.note = `(capture failed: ${err.message})`;
        showDebug();
    }
}

/** The pointer's look with nothing held, at event `e`. */
function hoverCursor(e) {
    const canvas = ctx.view.renderer.domElement,
        tool = ctx.tool(),
        at = () => ctx.view.pick(e.clientX, e.clientY);
    if (tool === 'things') {
        canvas.style.cursor = ctx.thingsTool.cursor(at(), e);
        return;
    }
    if (tool === 'place') {
        canvas.style.cursor = ctx.view.pickObject(e.clientX, e.clientY) != null ? 'pointer' : '';
        return;
    }
    if (ctx.view.pickThing(e.clientX, e.clientY, true) != null) {
        ctx.view.setSpots(null);
        canvas.style.cursor = 'pointer';
    } else canvas.style.cursor = tool === 'draw' ? drawCursor(at(), e) : tool === 'entrance' ? entranceCursor(at(), e) : '';
}

/** The stroke under way (null between strokes). */
export const currentStroke = () => stroke;
/** The handles' move or turn under way, the Place tool's, the Things tool's or a bridge's, or null. */
export const moving = () => [transformer, ctx?.thingsTool.transformer, ctx && drawHandles()].find(t => t?.active) ?? null;

function closeCtx() {
    const m = $('ctxMenu');
    if (m) m.hidden = true;
}
function openCtx(x, y, hit) {
    const items = ctx.thingsTool.menuFor(hit);
    if (!items.length) return;
    const m = $('ctxMenu');
    m.textContent = '';
    for (const it of items) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'menu-item';
        b.textContent = it.label;
        b.onclick = () => {
            closeCtx();
            ctx.selectTool('things');
            ctx.thingsTool.pick(hit);
            it.run();
        };
        m.appendChild(b);
    }
    m.style.left = `${Math.min(x, window.innerWidth - 190)}px`;
    m.style.top = `${Math.min(y, window.innerHeight - items.length * 44 - 12)}px`;
    m.hidden = false;
}

/** What a tool that works only inside the area says when pressed on the band past its edge. */
const PAST_EDGE = {
    things: 'Things stay inside the area: the band past its edge is scenery the game shows but nobody reaches.',
    entrance: 'Entrances stay inside the area: the band past its edge is scenery the game shows but nobody reaches.',
    ambience: "Particles stay inside the area: the game's scenery past its edge has none.",
};

/** The ramp tool's settings: the rise you typed (blank: to where the button comes up), and whether to keep it walkable. */
const rampOptions = () => ({ rise: $('rampRise').value === '' ? null : +$('rampRise').value, keepWalkable: $('rampWalkable').checked });
/** A ramp is twice the brush size wide, and at least as wide as the narrowest passage NWN's pathfinding keeps open. */
const rampWidth = () => Math.max(+ctx.sizeIn.value, DIG_MIN) * 2;
/** The descent tool's settings. */
const descentOptions = () => ({
    floors: Math.round(+$('descentFloors').value),
    drop: +$('descentDrop').value,
    flip: $('descentFlip').checked,
});
/** What a room or descent says when its floor can't take its texture. */
const FULL_PALETTE = 'this area has 255 textures, the most it can';
/**
 * The floor texture of a room or a descent (the Paint tool's when it is a floor, else old wood): its id, or undefined to leave
 * the floor as it is when the library lacks the texture, or when the area has 255 textures without it (`bare`: the builder is
 * told). Paint and Dig refuse to start then; a room or a descent is cut all the same.
 */
function floorPaint() {
    const id = ctx.library.byId.get(ctx.paintTexture())?.category === 'Floors' ? ctx.paintTexture() : 'woodOld';
    if (!ctx.library.byId.has(id)) return { texture: undefined, bare: false };
    if (!ctx.area().canPaint(id)) return { texture: undefined, bare: true };
    return { texture: id, bare: false };
}
const FULL_TEXTURES = 'This area has 255 textures, the most it can: paint with one it already has.';
/** The same, when the paint is turned or mirrored: that is a texture of its own. */
const FULL_TURNED =
    'This area has 255 textures, the most it can, and each turn or mirror of a texture counts as one: paint with one it already has, or set Turn to 0° and Mirror off.';

/** What Paint paints now, as a stroke or a shape carries it: `{ mix }` (its textures, weights, patch size, soft edge and seed),
 *  `{ texture, softness }`, or `{ error }` when the mix is empty or the area's palette has no room for it. */
function paintSource() {
    const a = ctx.area();
    // (Turn and Mirror lay every texture of a mix the same way: a turned texture is a palette entry of its own, turn.js.)
    const { degrees, mirror } = ctx.paintTurn?.() ?? { degrees: 0, mirror: false };
    const turned = id => turnedId(id, degrees, mirror);
    if (ctx.mixOn()) {
        const mix = ctx.currentMix(),
            ids = mix.textures.map(t => turned(t.id));
        if (!ids.length) return { error: 'The mix is empty: click textures in the panel to add them, or choose One texture.' };
        const missing = ids.filter(id => !a.palette.includes(id)).length;
        if (a.palette.length + missing > 255)
            return {
                error:
                    `This area has room for ${255 - a.palette.length} more textures; the mix needs ${missing}.` +
                    (degrees || mirror ? ' Each turn or mirror of a texture counts as one.' : ''),
            };
        return {
            mix: {
                textures: mix.textures.map((t, k) => ({ id: ids[k], weight: t.weight })),
                patch: mix.patch,
                soft: mix.soft,
                seed: mix.seed,
            },
        };
    }
    const texture = turned(ctx.paintTexture());
    if (!a.canPaint(texture)) return { error: texture === ctx.paintTexture() ? FULL_TEXTURES : FULL_TURNED };
    return { texture, softness: +ctx.softnessIn.value };
}

/** Ends the stroke under way: a room, ramp or descent is cut, the shadows and water follow the ground, and the area is saved
 *  a moment later. Also before another area opens, so a stroke never carries on into it. */
export const endStroke = () => {
    placePointer = null;
    if (ctx.thingsTool.drag) {
        ctx.thingsTool.up();
        return;
    }
    if (!stroke) return;
    const a = ctx.area();
    // (a brush's end floods the water again where it moved the ground)
    const ended = stroke.live?.end();
    let wet = ended?.wet ?? null;
    if (ended?.objects) ctx.view.syncObjects();
    if (stroke.ramp) {
        const r = edit(a, {
            type: 'ramp',
            from: spot(stroke.ramp.from),
            to: spot(stroke.ramp.to),
            ...rampOptions(),
            width: rampWidth(),
            step: $('rampStairs').checked ? +$('rampStep').value : null,
            carve: $('rampCarve').checked,
        });
        if (r.rect) ctx.view.markDirty(r.rect);
        if (r.objects) ctx.view.syncObjects();
        wet = r.wet;
        ctx.view.setRampPreview(null);
        say(
            a.enclosed() && r.rect && r.rect.changed < 20
                ? 'Nothing to lay it on there: dig or make a room first (or tick "Cut through rock").'
                : '',
        );
    }
    if (stroke.descent) {
        const r = edit(a, {
            type: 'descent',
            from: spot(stroke.descent.from),
            to: spot(stroke.descent.to),
            ...descentOptions(),
            headroom: +$('descentCeiling').value,
            texture: floorPaint().texture,
        });
        ctx.view.setDescentPreview(null);
        if (r.plan.error) {
            say(r.plan.error);
        } else {
            ctx.view.markDirty(r.rect);
            ctx.view.syncPalette();
            if (r.objects) ctx.view.syncObjects();
            wet = r.wet;
            say(
                `A descent of ${r.plan.floors} floors, down to ${r.plan.bottom.toFixed(1)} m.` +
                    (floorPaint().bare ? ` Its floors aren't painted: ${FULL_PALETTE}.` : ''),
            );
        }
    }
    if (stroke.room) {
        const r = edit(a, { type: 'room', from: spot(stroke.room.from), to: spot(stroke.room.to), texture: stroke.room.texture });
        ctx.view.markDirty(r.rect);
        if (r.objects) ctx.view.syncObjects();
        wet = r.wet;
        ctx.view.setRoomOutline(null);
        ctx.view.syncPalette();
        say(stroke.room.bare ? `The room's floor isn't painted: ${FULL_PALETTE}.` : '');
    }
    stroke.water?.live?.end();
    stroke.place?.live?.end();
    // The ground moved: its shadows too, and the particles standing on it. (Paint, light and particles leave it where it was.)
    const still = stroke.tool === 'paint' || stroke.tool === 'light' || stroke.tool === 'ambience';
    if (!stroke.water && !stroke.place && stroke.tool !== 'scatter' && !still) ctx.view.updateShade();
    // Sculpting may have flooded or drained hollows.
    if (!stroke.water && a.water.length && !still) showWater(wet);
    if (!still && !stroke.place && stroke.tool !== 'scatter' && a.ambience.length) ctx.view.updateAmbience();
    if (stroke.water) say('');
    stroke = null;
    saveSoon();
};

/** Sets up the pointer handlers over the view. */
export function initStrokes(c) {
    ctx = c;
    if (debug) {
        for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'mousedown', 'mouseup', 'lostpointercapture']) {
            ctx.view.renderer.domElement.addEventListener(
                type,
                e => {
                    dbg.last = `${type} button=${e.button} buttons=${e.buttons} type=${e.pointerType ?? '-'}${e.ctrlKey ? ' ctrl' : ''}${e.altKey ? ' alt' : ''}`;
                    if (type === 'pointerdown') dbg.downs++;
                    showDebug();
                },
                true,
            );
        }
    }

    // ?debug: the editor's state for test scripts.
    if (debug)
        window.landscaper = {
            area: () => ctx.area(),
            view: ctx.view,
            live: () => live,
            select: o => selectObject(o),
            transformer,
            ask,
            things: ctx.thingsTool,
            // The open area's edits (edits.js): its log, one more applied, and the log replayed onto the area as it was opened.
            edits: editLog,
            edit: cmd => edit(ctx.area(), cmd),
            // One applied as a tool does, with all it changed redrawn (app.js applyAll); edit() above leaves the view as it was.
            apply: cmd => ctx.apply(cmd),
            replay: replayEdits,
            // Whether the open area has a change the engine hasn't answered yet (tests/browser/driver.js waits on it).
            unsaved: () => unsaved(ctx.area()),
        };

    canvas = ctx.view.renderer.domElement;
    initShapeTool(ctx, paintSource);
    initReplaceTool(ctx, paintSource);
    initDrawTool(ctx, paintSource);

    // The Chasm tool's "Along the whole edge": a chasm the brush size wide round the area.
    $('chasmEdge').onclick = () => {
        const a = ctx.area();
        if (!a || ctx.readOnly() || currentStroke()) return;
        const r = edit(a, { type: 'chasmEdge', width: +ctx.sizeIn.value });
        ctx.view.markDirty(r.rect);
        if (r.objects) ctx.view.syncObjects();
        ctx.view.updateShade();
        if (a.water.length) showWater(r.wet);
        saveSoon();
        say(`A chasm ${ctx.sizeIn.value} m wide round the edge. Shift-drag fills parts of it in.`);
    };

    canvas.addEventListener('pointerdown', e => {
        // Moving, turning or sizing the selected object: a click keeps it, a right click cancels.
        const busy = moving();
        if (busy) {
            e.preventDefault();
            if (e.button === 0) busy.confirm();
            else if (e.button === 2) busy.cancel();
            return;
        }
        // Its handles: the Place tool's selected object, the Things tool's door or placeable, or Draw's open bridge.
        const handles =
            ctx.tool() === 'place' && ctx.view.selected
                ? transformer
                : ctx.tool() === 'things' && !ctx.readOnly()
                  ? ctx.thingsTool.transformer
                  : !ctx.readOnly()
                    ? drawHandles()
                    : null;
        if (e.button === 0 && ctx.area() && handles) {
            const h = handles.pickHandle(e.clientX, e.clientY);
            if (h) {
                // (where the handles' own moves are measured: a bridge's on its deck)
                const p = handles.ground(e);
                handles.last = { clientX: e.clientX, clientY: e.clientY };
                if (handles.begin(h.kind, h.axis, true, p ? { x: p.x, y: p.y } : null)) {
                    capture(e.pointerId);
                }
                return;
            }
        }
        if (e.button !== 0 || !ctx.area()) {
            dbg.note = `(ignored: button ${e.button})`;
            showDebug();
            return;
        }
        // A click on a marker that shows (the Show menu) selects it, from any tool: its properties open in the Things tool, as the
        // right-click menu does. (The Place tool has its own objects to pick.)
        // (Not when picking a texture up: a marker over the ground is not what is being asked about.)
        if (
            ctx.tool() !== 'things' &&
            ctx.tool() !== 'place' &&
            !ctx.readOnly() &&
            !(ctx.tool() === 'paint' && (ctx.picking() || replacing() || e.altKey))
        ) {
            const hit = ctx.view.pickThing(e.clientX, e.clientY, true);
            if (hit != null) {
                e.preventDefault();
                ctx.selectTool('things');
                ctx.thingsTool.pick(hit);
                return;
            }
        }
        mouse = { x: e.clientX, y: e.clientY };
        const p = ctx.view.pick(e.clientX, e.clientY);
        if (!p) {
            dbg.note = '(down missed the terrain)';
            showDebug();
            return;
        }
        // Things, entrances and particles are the game's own, which has none past the area's edge: the band takes scenery only.
        if (PAST_EDGE[ctx.tool()] && ctx.area().beyond(p.x, p.y) && ctx.view.pickThing(e.clientX, e.clientY) == null) {
            say(PAST_EDGE[ctx.tool()]);
            return;
        }
        if (ctx.tool() === 'things') {
            if (!ctx.readOnly() && ctx.thingsTool.down(e, p)) {
                capture(e.pointerId);
            }
            return;
        }
        // Someone else's workspace, read-only: nothing can change (and nothing would be saved). Picking a texture up still works.
        if (ctx.readOnly() && !(ctx.tool() === 'paint' && (ctx.picking() || e.altKey))) {
            say("You are looking at someone else's area, read-only: it can't be changed here.");
            return;
        }
        if (ctx.tool() === 'entrance') {
            entranceDown(e, p);
            return;
        }
        // Draw: a press lays an anchor, takes hold of one or a handle, or opens a saved road.
        if (ctx.tool() === 'draw') {
            if (drawDown(e, p)) capture(e.pointerId);
            return;
        }
        if (ctx.tool() === 'scatter' && creaturesOn()) {
            if (!e.shiftKey && !creatureMix.size) {
                say('Add creatures to the mix in the panel first.');
                return;
            }
            // (Shift's erase passes by what the Show menu hides, as the scenery's does)
            if (e.shiftKey && !ctx.thingsTool.shown.has('creature')) {
                say('Creatures are hidden: tick them in the Show menu to erase them.');
                return;
            }
            const radius = +ctx.sizeIn.value;
            stroke = { tool: 'scatter', brush: true, radius, live: editLive(ctx.area(), creatureCommand(e.shiftKey, radius)) };
            capture(e.pointerId);
            return;
        }
        if (ctx.tool() === 'scatter') {
            if (!e.shiftKey && !scatterMix.size) {
                say('Add models to the mix in the panel first.');
                return;
            }
            // Its edit begins once the mix's models are read (Shift's at once): the points before that would place nothing.
            const s = { tool: 'scatter', brush: true, radius: +ctx.sizeIn.value, live: null },
                a = ctx.area();
            stroke = s;
            const begin = flats => {
                if (stroke !== s || ctx.area() !== a) return;
                const cmd = scatterCommand(e.shiftKey, flats, s.radius);
                // (Shift's erase passes by the objects Show hides)
                const keep = e.shiftKey ? a.objects.filter(o => o.id != null && !ctx.view.objectVisible(o)).map(o => o.id) : [];
                if (keep.length) cmd.keep = keep;
                s.live = editLive(a, cmd);
            };
            if (e.shiftKey) begin([]);
            else
                Promise.all(
                    [...scatterMix.keys()].map(m =>
                        models.flat(m).then(
                            f => [m, f],
                            () => null,
                        ),
                    ),
                ).then(list => begin(list.filter(Boolean)));
            capture(e.pointerId);
            return;
        }
        if (ctx.tool() === 'ambience') {
            if (!ambienceReady()) return;
            // Shift clears the chosen kind.
            const radius = +ctx.sizeIn.value;
            stroke = { tool: 'ambience', brush: true, radius, live: editLive(ctx.area(), ambienceCommand(e.shiftKey, radius)) };
            capture(e.pointerId);
            return;
        }
        if (ctx.tool() === 'place') {
            const pointerId = e.pointerId;
            // Placing waits for the model: a quick click may be released first,
            // and must not leave a drag running (it turned the next object).
            placePointer = pointerId;
            placeDown(e, p).then(s => {
                if (s && placePointer === pointerId) {
                    stroke = { place: s };
                    capture(pointerId);
                } else s?.live?.end();
            });
            return;
        }
        if (ctx.tool() === 'water') {
            const w = waterDown(e, p);
            if (w) {
                stroke = { water: w };
                capture(e.pointerId);
            }
            return;
        }
        if (ctx.tool() === 'light') {
            // Shift turns the lights off.
            const radius = +ctx.sizeIn.value,
                pair = e.shiftKey ? [0, 0] : [...ctx.lightPair()];
            stroke = {
                tool: 'light',
                brush: true,
                radius,
                live: editLive(ctx.area(), { type: 'stroke', tool: 'light', radius, pair, points: [] }),
            };
            capture(e.pointerId);
            return;
        }
        if (ctx.tool() === 'chasm') {
            // Shift fills it in. The brush stays at the level where it started (see View.pickLevel).
            const radius = +ctx.sizeIn.value;
            const a = ctx.area(),
                s = { tool: 'chasm', brush: true, radius, level: p.z, live: null };
            stroke = s;
            const begin = () => {
                if (stroke === s && ctx.area() === a)
                    s.live = editLive(a, { type: 'stroke', tool: 'chasm', radius, fill: e.shiftKey, points: [] });
            };
            const wait = models?.settled(
                a.objects.map(o => o.model),
                MODELS_WAIT_MS,
            );
            if (wait) wait.then(begin);
            else begin();
            capture(e.pointerId);
            return;
        }
        // Replace…: the click picks the texture to replace (or, in Fill a shape, lays the outline's corners first).
        if (ctx.tool() === 'paint' && replacing() && replaceDown(e, p)) {
            e.preventDefault();
            return;
        }
        // The eyedropper (its button, the I key, or Alt-click): one click picks the texture, no paint goes down. With Shift it goes
        // into the mix, and the eyedropper stays on for the next. Pick the mix takes every texture under the brush as the mix.
        if (ctx.tool() === 'paint' && (ctx.picking() || e.altKey)) {
            e.preventDefault();
            const mix = ctx.picking() === 'mix';
            if (!e.shiftKey) ctx.setPicking(false);
            if (mix) ctx.pickMix(p);
            else ctx.pickTexture(p, e.shiftKey);
            return;
        }
        // Fill a shape: a press lays a corner (or, with Shift, starts a rectangle); the shape is painted when it closes.
        if (ctx.tool() === 'paint' && shapeOn()) {
            if (shapeDown(e, p)) capture(e.pointerId);
            return;
        }
        // A mix's textures, or the texture, must fit in the area's palette before the stroke starts.
        const cover = ctx.tool() === 'paint' ? coverSource(ctx.area()) : undefined;
        const src = ctx.tool() === 'paint' && !cover?.only ? paintSource() : null;
        if (src?.error) {
            say(src.error);
            return;
        }
        const mix = src?.mix ?? null;
        // A texture the area has no room for (255 at most) stops the stroke before it starts, not halfway with no paint.
        const texture = {
            paint: src?.texture,
            dig: ctx.paintTexture() === DEFAULT_TEXTURE ? 'dirt' : ctx.paintTexture(),
        }[ctx.tool()];
        if (texture && !ctx.area().canPaint(texture)) {
            say(FULL_TEXTURES);
            return;
        }
        const a = ctx.area(),
            tool = ctx.tool();
        // The tool is kept with the stroke: it is the one that stamps until the button comes up.
        stroke = { tool, last: performance.now() };
        if (tool === 'ramp') {
            // From here to where the button comes up; laid then.
            stroke.ramp = { from: p, to: p };
        } else if (tool === 'descent') {
            // The box from here to where the button comes up; filled then.
            stroke.descent = { from: p, to: p };
        } else if (tool === 'room') {
            // From here to where the button comes up; cut out then.
            const floor = floorPaint();
            stroke.room = { from: p, to: p, floor: roomFloor(a, p), texture: floor.texture, bare: floor.bare };
            ctx.view.setRoomOutline(roomRect(p, p, a.sizeX, a.sizeY), stroke.room.floor);
        } else {
            const cmd = { type: 'stroke', tool, radius: +ctx.sizeIn.value, strength: +ctx.strengthIn.value, points: [] };
            if (tool === 'flatten') cmd.flattenTo = a.heightAt(p.x, p.y);
            if (tool === 'paint') {
                if (cover) cmd.cover = cover;
                if (cover?.only) cmd.softness = +ctx.softnessIn.value;
                else if (mix) cmd.mix = mix;
                else Object.assign(cmd, { texture, softness: src.softness });
            }
            if (tool === 'dig') {
                // Down to the floor, or to the level of dug ground where it starts;
                // the floor painted with the picked texture (dirt unless painted).
                const start = a.heightAt(p.x, p.y);
                Object.assign(cmd, { texture, flattenTo: a.enclosed() && start >= a.roof - 0.5 ? digFloor(a) : start });
            }
            Object.assign(stroke, { brush: true, radius: cmd.radius, strength: cmd.strength, live: null });
            const s = stroke,
                begin = () => {
                    if (stroke !== s || ctx.area() !== a) return;
                    s.live = editLive(a, cmd);
                    if (tool === 'paint' || tool === 'dig') ctx.view.syncPalette();
                };
            // (a brush that moves the ground begins once the models standing on it are in, a few seconds at most: its edit
            // carries the wide ones' bases, so they follow all the ground under them)
            const wait =
                tool === 'paint'
                    ? null
                    : models?.settled(
                          a.objects.map(o => o.model),
                          MODELS_WAIT_MS,
                      );
            if (wait) {
                say('Reading the models standing on the ground first…');
                wait.then(begin);
            } else begin();
        }
        dbg.strokes++;
        dbg.note = '';
        showDebug();
        capture(e.pointerId);
    });
    // A right-click that doesn't move (a drag turns the view) on a marker: its menu, from any tool.
    canvas.addEventListener('pointerdown', e => {
        if (e.button === 2) rmb = { x: e.clientX, y: e.clientY, t: performance.now() };
    });
    canvas.addEventListener('pointerup', e => {
        if (e.button !== 2 || !rmb) return;
        const moved = Math.hypot(e.clientX - rmb.x, e.clientY - rmb.y),
            quick = performance.now() - rmb.t < 600;
        rmb = null;
        if (moved > 4 || !quick || !ctx.area() || ctx.readOnly()) return;
        const hit = ctx.view.pickThing(e.clientX, e.clientY, true);
        if (hit == null) {
            closeCtx();
            return;
        }
        openCtx(e.clientX, e.clientY, hit);
    });
    document.addEventListener(
        'pointerdown',
        e => {
            if (!e.target.closest('#ctxMenu')) closeCtx();
        },
        true,
    );
    document.addEventListener('keydown', e => {
        if (e.key === 'Escape') closeCtx();
    });

    canvas.addEventListener('pointermove', e => {
        mouse = { x: e.clientX, y: e.clientY };
        // No button held: its release never came (let go outside the window), so the stroke ends here rather than follow the pointer.
        if (stroke && e.buttons === 0 && e.pointerType === 'mouse') endStroke();
        // A marker you can click shows a pointer, whichever tool is on.
        // Over the ground, Draw, Entrance and Things show what a click there would do, and light where it goes.
        if (!stroke && !moving() && ctx.area() && !ctx.readOnly() && e.buttons === 0 && ctx.tool() !== 'select') hoverCursor(e);
        // (a seat's arrow says which way its sitter faces)
        if (e.buttons === 0) canvas.title = ctx.view.seatWordsAt(e.clientX, e.clientY);
        transformer.move(e);
        ctx.thingsTool.transformer.move(e);
        drawHandles()?.move(e);
        if (ctx.thingsTool.drag) {
            const p = ctx.view.pick(e.clientX, e.clientY);
            if (p) ctx.thingsTool.move(p);
        }
        if (ctx.tool() === 'paint' && drawingShape()) shapeMove(ctx.view.pick(e.clientX, e.clientY));
        if (ctx.tool() === 'draw') drawMove(ctx.view.pick(e.clientX, e.clientY), e);
        if (stroke?.water) waterDrag(e, stroke.water);
        if (stroke?.place) placeDrag(e, stroke.place);
        if (stroke?.ramp) {
            const p = ctx.view.pick(e.clientX, e.clientY);
            if (p) {
                stroke.ramp.to = p;
                const plan = rampPlan(ctx.area(), stroke.ramp.from, p, rampOptions());
                ctx.view.setRampPreview(plan, rampWidth());
                const dir = plan.dh > 0.05 ? 'up' : plan.dh < -0.05 ? 'down' : 'level';
                say(
                    `Ramp ${plan.len.toFixed(1)} m long, ${dir} ${Math.abs(plan.dh).toFixed(2)} m: ${plan.degrees.toFixed(0)}°${plan.eased ? ' (eased: it was too steep or too high)' : ''}`,
                );
            }
        }
        if (stroke?.descent) {
            const p = ctx.view.pick(e.clientX, e.clientY);
            if (p) {
                stroke.descent.to = p;
                const plan = descentPlan(ctx.area(), stroke.descent.from, p, descentOptions());
                ctx.view.setDescentPreview(plan);
                say(
                    plan.error ??
                        `${plan.floors} floors, ${plan.drop} m apart: ramps of ${plan.pitch.toFixed(0)} m at ${plan.degrees.toFixed(0)}°, the lowest at ${plan.bottom.toFixed(1)} m`,
                );
            }
        }
        if (stroke?.room) {
            const p = ctx.view.pick(e.clientX, e.clientY);
            if (p) {
                stroke.room.to = p;
                const r = roomRect(stroke.room.from, p, ctx.area().sizeX, ctx.area().sizeY);
                ctx.view.setRoomOutline(r, stroke.room.floor);
                say(`Room ${(r.x1 - r.x0).toFixed(2)} × ${(r.y1 - r.y0).toFixed(2)} m`);
            }
        }
    });
    canvas.addEventListener('pointerleave', () => {
        ctx.view.setSpots(null);
        mouse = null;
        ctx.view.setCursor(null);
        $('statusPos').textContent = '';
    });
    // On the document: a release over a panel ends the drag too. Capture can be gone by then (the view's orbit releases it when
    // the right button comes up mid-stroke), and the stroke went on painting under the pointer with no button held.
    document.addEventListener(
        'pointerup',
        () => {
            if (shapeUp() || drawUp()) return;
            if (moving()?.held) {
                moving().confirm();
                return;
            }
            endStroke();
        },
        true,
    );
    canvas.addEventListener('pointercancel', () => {
        if (moving()?.held) {
            moving().cancel();
            return;
        }
        endStroke();
    });

    ctx.view.onFrame = () => {
        if (ctx.view.selected) transformer.place(ctx.view.selected);
        ctx.thingsTool.frame();
        drawFrame();
        if (!ctx.area() || !mouse) return;
        // (The Light brush looks through rock tops to the floor behind: the hall the pointer is over, not the rock in front.)
        const p =
            stroke?.tool === 'chasm'
                ? ctx.view.pickLevel(mouse.x, mouse.y, stroke.level)
                : ctx.view.pick(mouse.x, mouse.y, ctx.tool() === 'light');
        // (in Draw, the ring is the road's width; the other tools here have no brush)
        const drawing = ctx.tool() === 'draw',
            ring = drawing ? drawsWidth() : !['select', 'things', 'entrance'].includes(ctx.tool());
        ctx.view.setCursor(ring ? p : null, drawing ? roadWidth() / 2 : +ctx.sizeIn.value);
        if (p) {
            const tx = Math.floor(p.x / TILE),
                ty = Math.floor(p.y / TILE);
            const { i, j } = ctx.area().sampleAt(p.x, p.y);
            const walk = ctx.area().walkable(i, j),
                deep = ctx.area().depth(i, j);
            const a = ctx.area();
            const beyond = a.band && (p.x < 0 || p.y < 0 || p.x > a.sizeX || p.y > a.sizeY);
            const what = beyond
                ? 'the band round the area: shown past its edge in the game, never walked'
                : ctx.area().isChasm(i, j)
                  ? 'a chasm: nobody walks here'
                  : deep > SHALLOW
                    ? `water ${deep.toFixed(1)} m deep: too deep to walk`
                    : deep > 0
                      ? `shallow water ${deep.toFixed(1)} m: wading`
                      : walk
                        ? 'walkable'
                        : 'too steep to walk';
            $('statusPos').textContent =
                `${placeText(p.x, p.y) ?? `x ${p.x.toFixed(1)} m · y ${p.y.toFixed(1)} m`} · height ${p.z.toFixed(1)} m · tile ${tx},${ty} · ${what}`;
        }
        if (stroke?.brush && p) {
            const now = performance.now(),
                dt = (now - stroke.last) / 1000;
            stroke.last = now;
            // (a scatter stroke whose models are still being read places nothing yet)
            if (!stroke.live) return;
            const pt = { x: metres(p.x), y: metres(p.y) },
                radius = +ctx.sizeIn.value;
            if (radius !== stroke.radius) pt.radius = radius;
            if (SCULPT.has(stroke.tool)) pt.dt = Math.round(Math.min(dt, 0.1) * 1e4) / 1e4;
            if ((SCULPT.has(stroke.tool) || stroke.tool === 'paint') && +ctx.strengthIn.value !== stroke.strength)
                pt.strength = +ctx.strengthIn.value;
            const r = stroke.live.add([pt]);
            if (stroke.tool === 'light') {
                if (r?.changed) {
                    ctx.view.updateLights();
                    showLightTool();
                }
            } else if (stroke.tool === 'scatter') {
                showScatter(r);
                if (r?.things.length || r?.thingsRemoved.length) {
                    ctx.thingsTool.refresh();
                    creaturesPlaced(stroke, r);
                }
            } else if (stroke.tool === 'ambience') showAmbienceStroke(r);
            else if (r) {
                ctx.view.markDirty(r.rect, stroke.tool !== 'paint');
                if (r.band) ctx.view.markBand();
                // (the objects standing on the ground it moved, moved with it)
                if (r.objects) ctx.view.syncObjects();
            }
            dbg.stamps++;
            if (dbg.stamps % 10 === 0) showDebug();
        }
    };
}

/** The brushes whose strength and frame time set how far each point moves the ground. */
const SCULPT = new Set(['raise', 'lower', 'smooth', 'flatten']);

/** A point's metres as an edit keeps them: to the millimetre. */
const metres = v => Math.round(v * 1000) / 1000;
/** Area point `p` as an edit keeps it. */
const spot = p => ({ x: metres(p.x), y: metres(p.y) });
