// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// The Draw tool (ported from ajh-finux's draw-tools.js and paint-curve-editor.js): a Road, or a Stream. Clicks on the ground lay
// a curve's anchors; dragging as you click pulls out its handles, and an anchor or handle drags to reshape it. Enter applies it
// as one edit (commands.js `curve`): a road painted with the Paint panel's texture or mix, a stream's bed cut (streams.js),
// and with Paint its bed painted so, its edge soft over Soft edge metres;
// Escape drops it; Backspace takes the last anchor back. A saved curve, clicked, opens again to be reshaped, changed or deleted
// (Delete).

import { $, say } from './dom.js';
import { edit } from './edits.js';
import { saveSoon } from './save.js';
import { showWater } from './water.js';
import { curvePath, roadEdges, handlesOf, pathLength, fadeMax, ROAD_WIDTH_MIN, ROAD_WIDTH_MAX, ANCHORS_MAX } from './roads.js';
import { STREAM_WIDTH_MIN, STREAM_DEPTH_MIN, STREAM_DEPTH_MAX } from './streams.js';

/** Pixels from an anchor or handle within which a press takes hold of it. */
const GRAB_PX = 10;
/** Metres a press must be dragged before it pulls out handles rather than only laying an anchor. */
const PULL = 0.5;

/** What strokes.js gives (initDrawTool): its ctx (app.js's), and paintSource(). */
let ctx = null;
let source = null;
/** The curve being drawn or reshaped: `{ area, id (null: a new one), anchors, own (a saved road's or stream's texture or mix,
 *  null for a stream with none) }`, or null. */
let draft = null;
/** What Draw draws: 'road' or 'stream'. */
let kind = 'road';
const noun = () => (kind === 'stream' ? 'stream' : 'road');
/** What a press holds: `{ kind: 'anchor' | 'in' | 'out' | 'pull', k }`, or null. */
let drag = null;
let hover = null;

const metres = v => Math.round(v * 1000) / 1000;
const spot = p => ({ x: metres(p.x), y: metres(p.y) });
/** The road's or stream's width the panel sets, metres. */
export const roadWidth = () =>
    Math.min(ROAD_WIDTH_MAX, Math.max(kind === 'stream' ? STREAM_WIDTH_MIN : ROAD_WIDTH_MIN, +$('drawWidth').value || 4));
const depth = () => Math.min(STREAM_DEPTH_MAX, Math.max(STREAM_DEPTH_MIN, +$('drawDepth').value || 1));
const width = roadWidth;
/** The stream bed paint's soft edge the panel sets, metres (0: hard), at most half its width. */
const fade = () => Math.min(fadeMax(width()), Math.max(0, +$('drawFade').value || 0));
/** Whether the stream being drawn paints its bed. */
const bedPaint = () => kind === 'stream' && $('drawBed').checked;

/** Whether a curve is being drawn. */
export const drawingCurve = () => !!draft;

/** Draws the area's roads, faint, and the draft over them; nothing outside the Draw tool. */
export function refreshDraw() {
    if (!ctx) return;
    const a = ctx.area();
    if (draft && draft.area !== a) draft = null;
    // (undo may take away the road being reshaped)
    if (draft?.id != null && !a.curves.some(c => c.id === draft.id)) draft = null;
    if (ctx.tool() !== 'draw' || !a) {
        ctx.view.setDrawOverlay(null);
        $('palette').classList.remove('draw-stream');
        return;
    }
    const saved = a.curves.filter(c => c.id !== draft?.id).map(c => curvePath(c.anchors));
    let d = null;
    if (draft?.anchors.length) {
        const path = draft.anchors.length > 1 ? curvePath(draft.anchors) : [];
        d = {
            path,
            edges: path.length ? roadEdges(path, width()) : [],
            anchors: draft.anchors,
            handles: draft.anchors.length > 1 ? draft.anchors.flatMap((_p, k) => handlePairs(k)) : [],
            hover: !drag && hover ? hover : null,
        };
    }
    ctx.view.setDrawOverlay({ saved, draft: d });
    showButtons();
}

/** Anchor `k`'s handles as [anchor, handle, 'in' | 'out'], for the view and to take hold of. */
function handlePairs(k) {
    const h = handlesOf(draft.anchors, k),
        p = draft.anchors[k],
        out = [];
    if (k > 0) out.push([p, h.in, 'in']);
    if (k < draft.anchors.length - 1) out.push([p, h.out, 'out']);
    return out;
}

function showButtons() {
    const n = draft?.anchors.length ?? 0,
        stream = kind === 'stream';
    $('drawApply').disabled = n < 2;
    $('drawApply').title = stream ? 'Cut the stream (Enter)' : 'Paint the road (Enter)';
    $('drawCancel').disabled = !draft;
    $('drawDelete').hidden = draft?.id == null;
    $('drawDelete').textContent = `Delete ${noun()}`;
    $('drawOwnRow').hidden = (stream && !(bedPaint() && draft?.own)) || draft?.id == null;
    $('drawFadeRow').hidden = !bedPaint();
    $('drawStreamRow').hidden = !stream;
    $('drawStreamNote').hidden = !stream;
    $('drawRoadNote').hidden = stream;
    $('drawLevel').disabled = !$('drawWet').checked;
    $('palette').classList.toggle('draw-stream', stream && !bedPaint() && ctx?.tool() === 'draw');
    for (const [id, k] of [
        ['drawRoad', 'road'],
        ['drawStream', 'stream'],
    ]) {
        $(id).classList.toggle('active', kind === k);
        $(id).setAttribute('aria-pressed', String(kind === k));
    }
}

/** Draws `k` ('road' or 'stream') from now on; a curve under way of the other kind is dropped. */
function setKind(k) {
    if (k === kind) return;
    if (draft) cancelDraw();
    kind = k;
    refreshDraw();
    showButtons();
}

/** The lowest ground along the draft's line and round its ends (a bank's width and a metre out), to the 10 cm below: a
 *  stream's first level, which doesn't spill at its low end where the slope runs on down past it. */
function lowestGround(a) {
    if (!draft || draft.anchors.length < 2) return null;
    const path = curvePath(draft.anchors),
        reach = width() / 2 + 1,
        round = [];
    for (const p of [path[0], path.at(-1)])
        for (let k = 0; k < 16; k++)
            for (const r of [reach / 2, reach]) {
                const q = { x: p.x + r * Math.cos((k * Math.PI) / 8), y: p.y + r * Math.sin((k * Math.PI) / 8) };
                if (q.x >= 0 && q.y >= 0 && q.x <= a.sizeX && q.y <= a.sizeY) round.push(q);
            }
    return Math.floor(Math.min(...[...path, ...round].map(p => a.groundAt(p.x, p.y))) * 10) / 10;
}

/** Drops the curve under way; a saved road being reshaped stays as it was. */
export function cancelDraw() {
    draft = null;
    drag = null;
    hover = null;
    refreshDraw();
}

/** Wires the Draw panel. `c`: strokes.js's ctx; `paintSource()`: what Paint paints now. */
export function initDrawTool(c, paintSource) {
    ctx = c;
    source = paintSource;
    $('drawApply').onclick = apply;
    $('drawCancel').onclick = () => {
        cancelDraw();
        say('');
    };
    $('drawDelete').onclick = remove;
    $('drawWidth').oninput = refreshDraw;
    $('drawBed').onchange = showButtons;
    // (Enter and Escape in the panel's own fields apply and drop too: the editor's keys pass over a field being typed in)
    $('drawBox').addEventListener('keydown', e => {
        if (!e.target.matches('input') || (e.key !== 'Enter' && e.key !== 'Escape')) return;
        e.preventDefault();
        if (e.key === 'Enter') apply();
        else {
            cancelDraw();
            say('');
        }
    });
    $('drawRoad').onclick = () => setKind('road');
    $('drawStream').onclick = () => setKind('stream');
    $('drawWet').onchange = () => {
        // (a first level from the ground under the line, once there is one)
        if ($('drawWet').checked && $('drawLevel').value === '') {
            const l = lowestGround(ctx.area());
            if (l !== null) $('drawLevel').value = l;
        }
        showButtons();
    };
    showButtons();
}

/** The road or stream whose middle line passes nearest ground point `p`, within its half width and a metre; else whose drawn
 *  line passes within GRAB_PX of the pointer (`e`): a stream's bed can lie below the bank the pointer meets first. Or null. */
function curveAt(a, p, e) {
    return groundCurveAt(a, p) ?? screenCurveAt(a, e);
}

function screenCurveAt(a, e) {
    let best = null,
        near = GRAB_PX;
    for (const c of a.curves)
        for (const q of curvePath(c.anchors)) {
            const s = ctx.view.screenAt(q.x, q.y),
                d = s ? Math.hypot(s.x - e.clientX, s.y - e.clientY) : Infinity;
            if (d <= near) {
                near = d;
                best = c;
            }
        }
    return best;
}

function groundCurveAt(a, p) {
    let best = null,
        near = Infinity;
    for (const c of a.curves) {
        const reach = c.width / 2 + 1;
        for (const q of curvePath(c.anchors)) {
            const d = Math.hypot(q.x - p.x, q.y - p.y);
            if (d <= reach && d < near) {
                near = d;
                best = c;
            }
        }
    }
    return best;
}

/** The anchor or handle of the draft within GRAB_PX of the pointer, as a drag, or null. */
function grab(e) {
    const close = q => {
        const s = ctx.view.screenAt(q.x, q.y);
        return s && Math.hypot(s.x - e.clientX, s.y - e.clientY) <= GRAB_PX;
    };
    for (let k = 0; k < draft.anchors.length; k++) if (close(draft.anchors[k])) return { kind: 'anchor', k };
    if (draft.anchors.length < 2) return null;
    for (let k = 0; k < draft.anchors.length; k++) for (const [, h, kind] of handlePairs(k)) if (close(h)) return { kind, k };
    return null;
}

/** A press on the ground at `p` in the Draw tool. Whether the pointer should be kept until it comes up. */
export function drawDown(e, p) {
    const a = ctx.area();
    if (a.canvas) {
        say('Draw works on an area; on a canvas, open one of its pieces.');
        return false;
    }
    if (draft && draft.area !== a) draft = null;
    if (draft) {
        drag = grab(e);
        if (drag) return true;
    } else {
        const c = curveAt(a, p, e);
        if (c) {
            kind = c.featureKind === 'stream' ? 'stream' : 'road';
            const own = c.mix ? { mix: c.mix } : c.texture ? { texture: c.texture } : null;
            draft = { area: a, id: c.id, anchors: structuredClone(c.anchors), own };
            $('drawWidth').value = c.width;
            $('drawOwn').checked = true;
            if (kind === 'stream') {
                $('drawDepth').value = c.depth;
                $('drawWet').checked = c.level !== undefined;
                if (c.level !== undefined) $('drawLevel').value = Math.round(c.level * 1000) / 1000;
                $('drawBed').checked = !!own;
                $('drawFade').value = c.fade ?? 0;
            }
            refreshDraw();
            say(
                `${kind === 'stream' ? 'Stream' : 'Road'} ${c.id} is open: drag its anchors and handles, click to add anchors at its end. Enter applies, Escape leaves it as it was, Delete removes it.`,
            );
            return false;
        }
    }
    draft ??= { area: a, id: null, anchors: [], own: null };
    if (draft.anchors.length >= ANCHORS_MAX) {
        say(`A ${noun()} has at most ${ANCHORS_MAX} anchors: press Enter to apply it.`);
        return false;
    }
    draft.anchors.push(spot(p));
    drag = { kind: 'pull', k: draft.anchors.length - 1 };
    refreshDraw();
    hint();
    return true;
}

function hint() {
    const n = draft.anchors.length;
    if (n < 2) say(`Click the next point of the ${noun()} (drag as you click to curve it). Escape drops it.`);
    else
        say(
            `${n} anchors, ${Math.round(pathLength(curvePath(draft.anchors)))} m. Enter applies it, Backspace takes the last anchor back, Escape drops it.`,
        );
}

/** The pointer moved to ground point `p` (null: off the ground). */
export function drawMove(p) {
    if (!draft || !p) return;
    if (!drag) {
        hover = draft.anchors.length ? spot(p) : null;
        refreshDraw();
        return;
    }
    const at = draft.anchors[drag.k],
        off = { x: metres(p.x - at.x), y: metres(p.y - at.y) };
    if (drag.kind === 'anchor') Object.assign(at, spot(p));
    else if (drag.kind === 'pull') {
        if (Math.hypot(off.x, off.y) < PULL) return;
        at.out = off;
        at.in = { x: -off.x, y: -off.y };
    } else {
        // (the other handle mirrors it, so the curve stays smooth through the anchor)
        const other = drag.kind === 'in' ? 'out' : 'in';
        at[drag.kind] = off;
        at[other] = { x: -off.x, y: -off.y };
    }
    refreshDraw();
}

/** The pointer came up. Whether the Draw tool held it. */
export function drawUp() {
    if (!drag) return false;
    drag = null;
    refreshDraw();
    return true;
}

/** Enter, Backspace, Delete and Escape while a curve is being drawn. Whether `e` was one of them. */
export function drawKey(e) {
    if (!draft || e.ctrlKey || e.metaKey || e.altKey) return false;
    if (e.key === 'Enter') apply();
    else if (e.key === 'Escape') {
        cancelDraw();
        say('');
    } else if (e.key === 'Backspace') {
        draft.anchors.pop();
        if (!draft.anchors.length) cancelDraw();
        else {
            refreshDraw();
            hint();
        }
    } else if (e.key === 'Delete' && draft.id != null) remove();
    else return false;
    return true;
}

/** Applies the draft as one edit: a new road or stream, or the open one redrawn. */
function apply() {
    if (!draft || draft.anchors.length < 2) return;
    if (kind === 'stream') {
        applyStream();
        return;
    }
    const a = ctx.area();
    const src = draft.id != null && $('drawOwn').checked ? draft.own : source();
    if (src.error) {
        say(src.error);
        return;
    }
    const cmd = {
        type: 'curve',
        featureKind: 'road',
        anchors: draft.anchors,
        width: width(),
        ...(src.mix ? { mix: src.mix } : { texture: src.texture }),
        ...(draft.id != null && { id: draft.id }),
    };
    let r;
    try {
        r = edit(a, cmd);
    } catch (err) {
        say(`The road wasn't drawn: ${err.message}`);
        return;
    }
    const was = draft.id;
    draft = null;
    hover = null;
    ctx.view.markDirty(r.rect, false);
    ctx.view.syncPalette();
    saveSoon();
    refreshDraw();
    say(`${was != null ? `Road ${was} redrawn` : `Road ${r.curve} drawn`}. Click it to change it again; Ctrl+Z takes it back.`);
}

/** Cuts the draft stream as one edit: a new one, or the open one cut anew. */
function applyStream() {
    const a = ctx.area();
    const wet = $('drawWet').checked;
    if (wet && $('drawLevel').value === '') $('drawLevel').value = lowestGround(a);
    const level = +$('drawLevel').value;
    if (wet && !Number.isFinite(level)) {
        say('Give the water a level, in metres.');
        return;
    }
    const src = !bedPaint() ? null : draft.id != null && draft.own && $('drawOwn').checked ? draft.own : source();
    if (src?.error) {
        say(src.error);
        return;
    }
    const cmd = {
        type: 'curve',
        featureKind: 'stream',
        anchors: draft.anchors,
        width: roadWidth(),
        depth: depth(),
        ...(wet && { level }),
        ...(src && (src.mix ? { mix: src.mix } : { texture: src.texture })),
        ...(src && fade() > 0 && { fade: fade() }),
        ...(draft.id != null && { id: draft.id }),
    };
    let r;
    try {
        r = edit(a, cmd);
    } catch (err) {
        say(`The stream wasn't cut: ${err.message}.`);
        return;
    }
    const was = draft.id;
    draft = null;
    hover = null;
    ctx.view.markDirty(r.rect);
    if (src) ctx.view.syncPalette();
    showWater(r.wet);
    saveSoon();
    refreshDraw();
    say(`${was != null ? `Stream ${was} cut anew` : `Stream ${r.curve} cut`}. Click it to change it again; Ctrl+Z takes it back.`);
}

function remove() {
    if (draft?.id == null) return;
    const a = ctx.area(),
        id = draft.id,
        stream = a.curves.find(c => c.id === id)?.featureKind === 'stream';
    const r = edit(a, { type: 'curveRemove', id });
    draft = null;
    ctx.view.markDirty(r.rect, stream);
    if (stream) showWater(r.wet);
    saveSoon();
    refreshDraw();
    say(
        stream
            ? `Stream ${id} removed: the ground it cut and painted is back, but where you changed it since. Ctrl+Z takes it back.`
            : `Road ${id} removed: the ground under it is back, but where it was painted over. Ctrl+Z takes it back.`,
    );
}
