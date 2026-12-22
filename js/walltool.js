// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Draw > Wall: clicks lay the points of a dry-stone wall (walls.js), Enter builds it, a click on the first point closes it in a
// ring. A click on a wall opens it: its fields show in the panel and change it as they change, dragging it moves it, dragging a
// point moves that. A gate's kind picked in the panel goes in where the wall is clicked next; a click on a gate chooses it, dragging
// it slides it along. Each change is one edit (commands.js `wall`, `wallRemove`), undone with Ctrl+Z and shared in a live session.

import { $, say } from './dom.js';
import { edit } from './edits.js';
import { saveSoon } from './save.js';
import {
    GATE_KINDS,
    WALL_HEIGHT_DEFAULT,
    WALL_HEIGHT_MAX,
    WALL_HEIGHT_MIN,
    WALL_POINTS_MAX,
    checkWall,
    gateAt,
    gateSpots,
    nearestOnWall,
    nextGateId,
    wallAt,
    wallLength,
    wallLine,
    wallRecord,
    withGate,
} from './walls.js';

/** Pixels from a wall's point within which a press takes hold of it. */
const GRAB_PX = 12;

/** What drawtool.js gives (initWallTool): `area()`, `view`, and `refresh()` (redraws the Draw tool). */
let ctx = null;
/** The wall open: `{ id (null: being drawn), points, seed, chosen (the point Backspace takes out; null: the last), gates, gate (the
 *  chosen one's id, or null) }`, or null. */
let open = null;
/** What a press holds: `{ kind: 'point' | 'move' | 'gate', k, at (where the press was), was (the points then), level (pressed on the
 *  wall's model: at that height) }`, or null. */
let drag = null;
let hover = null;
/** The wall whose fields the panel shows, as it was then (JSON). */
let shown = null;
/** The kind of gate the next click on the open wall puts in it, or null. */
let placing = null;

const copy = points => points.map(p => [...p]);
const savedWall = () => (open?.id == null ? null : (ctx.area()?.walls.find(w => w.id === open.id) ?? null));

/** The wall the panel and `open` make. */
function made() {
    const height = Math.min(WALL_HEIGHT_MAX, Math.max(WALL_HEIGHT_MIN, +$('drawWallHeight').value || WALL_HEIGHT_DEFAULT));
    return wallRecord({
        id: open.id,
        points: open.points,
        closed: $('drawWallClosed').checked && open.points.length >= 3,
        height,
        style: $('drawWallStyle').value === 'rough' ? 'rough' : 'coursed',
        cap: $('drawWallCap').value,
        seed: open.seed,
        gates: open.gates,
    });
}

/** Shows wall `w`'s fields in the panel. */
function showFields(w) {
    shown = JSON.stringify(w);
    $('drawWallHeight').value = w.height;
    $('drawWallStyle').value = w.style;
    $('drawWallCap').value = w.cap ?? 'broad';
    $('drawWallClosed').checked = !!w.closed;
    styleFields();
}

/** Rubble has no coping. */
function styleFields() {
    $('drawWallCap').disabled = $('drawWallStyle').value === 'rough';
}

const opened = w => ({
    id: w.id,
    points: copy(w.points),
    seed: w.seed,
    chosen: null,
    gates: (w.gates ?? []).map(g => ({ ...g })),
    gate: null,
});
const chosenGate = () => open?.gates.find(g => g.id === open.gate) ?? null;
const sentence = err => `${err.message[0].toUpperCase()}${err.message.slice(1)}.`;

const KEYS = 'Drag it or a point · Shift+click adds or removes a point · Delete, Esc';

function openWall(w) {
    placing = null;
    open = opened(w);
    showFields(w);
    say(`Wall ${w.id}, ${Math.round(wallLength(w))} m. ${KEYS}`);
}

function hint() {
    const n = open.points.length;
    say(
        n < 2
            ? 'Click the next point of the wall. Escape drops it.'
            : `${n} points, ${Math.round(wallLength({ points: open.points }))} m. Enter builds it${n > 2 ? '; click the first point to close it in a ring' : ''}; Backspace takes ${open.chosen != null ? 'the chosen' : 'the last'} point out; Escape drops it.`,
    );
}

/** The open wall's point under the pointer, or -1. */
function pointAt(e) {
    return open.points.findIndex(([x, y]) => {
        const s = ctx.view.screenAt(x, y);
        return s && Math.hypot(s.x - e.clientX, s.y - e.clientY) <= GRAB_PX;
    });
}

function down(e, p) {
    const a = ctx.area(),
        m = ctx.view.pickWall?.(e.clientX, e.clientY) ?? null;
    if (open) {
        const k = placing ? -1 : pointAt(e),
            drawing = open.id == null,
            near = open.points.length > 1 ? nearestOnWall(made(), p) : null,
            on = !drawing && (m ? m.id === open.id : near && near.distance <= 0.6);
        if (placing) {
            if (on) addGate(m ?? p);
            else say(PLACE);
            return true;
        }
        if (k >= 0 && e.shiftKey && !drawing) {
            if (open.points.length <= ($('drawWallClosed').checked ? 3 : 2)) say('A wall keeps two points at least, a ring three.');
            else {
                open.points.splice(k, 1);
                apply();
            }
            return true;
        }
        // (a click on the first point closes it; dragging it moves it)
        if (k >= 0) {
            open.chosen = k;
            open.gate = null;
            drag = { kind: 'point', k, at: p, was: copy(open.points), closes: drawing && k === 0 && open.points.length >= 3 };
            ctx.refresh();
            return true;
        }
        // (a gateway may have nothing in it to press but its ground)
        const gate = drawing ? null : gateAt(made(), m?.id === open.id ? m : p);
        if (gate) {
            open.gate = gate.id;
            open.chosen = null;
            drag = { kind: 'gate', at: m ?? p, level: m?.z, was: copy(open.points), gates: JSON.stringify(open.gates) };
            say(`Gate ${gate.id}, ${GATE_NAMES[gate.kind]}. Drag it along the wall · Delete, Esc`);
            ctx.refresh();
            return true;
        }
        if (on && e.shiftKey) {
            if (open.points.length >= WALL_POINTS_MAX) {
                say(`A wall has at most ${WALL_POINTS_MAX} points.`);
                return false;
            }
            // (on the wall's model the pointer is over other ground than the wall's)
            const was = copy(open.points),
                q = m ?? p,
                at = nearestOnWall(made(), q).k + 1;
            open.points.splice(at, 0, [q.x, q.y]);
            drag = { kind: 'point', k: at, at: q, was };
            ctx.refresh();
            return true;
        }
        if (on) {
            open.gate = null;
            drag = { kind: 'move', at: m ?? p, level: m?.z, was: copy(open.points) };
            return true;
        }
        if (drawing) {
            if (open.points.length >= WALL_POINTS_MAX) {
                say(`A wall has at most ${WALL_POINTS_MAX} points: press Enter to build it.`);
                return false;
            }
            const was = copy(open.points);
            open.points.push([p.x, p.y]);
            open.chosen = null;
            drag = { kind: 'point', k: open.points.length - 1, at: p, was, laid: true };
            hint();
            ctx.refresh();
            return true;
        }
    }
    const hit = m ? a.walls.find(w => w.id === m.id) : wallAt(a.walls, p);
    if (hit) {
        openWall(hit);
        drag = { kind: 'move', at: m ?? p, level: m?.z, was: copy(open.points) };
        ctx.refresh();
        return true;
    }
    // (a click beside the open wall closes it; the next one starts another)
    if (open) {
        close();
        say('');
        ctx.refresh();
        return false;
    }
    $('drawWallClosed').checked = false;
    open = { id: null, points: [[p.x, p.y]], seed: 1 + a.nextWallId, chosen: null, gates: [], gate: null };
    drag = { kind: 'point', k: 0, at: p, was: [], laid: true };
    hint();
    ctx.refresh();
    return true;
}

function move(p, e) {
    if (!drag) {
        hover = open?.id == null && open?.points.length && p ? { x: p.x, y: p.y } : null;
        if (open) ctx.refresh();
        return;
    }
    if (drag.level != null && e) p = ctx.view.pickLevel(e.clientX, e.clientY, drag.level);
    if (!p) return;
    const [dx, dy] = [p.x - drag.at.x, p.y - drag.at.y];
    // (a hand's shake as it clicks moves nothing)
    if (!drag.moved && Math.hypot(dx, dy) < 0.05) return;
    drag.moved = true;
    if (drag.kind === 'gate') slide(p);
    else if (drag.kind === 'move') open.points = drag.was.map(([x, y]) => [x + dx, y + dy]);
    else open.points[drag.k] = [p.x, p.y];
    ctx.refresh();
}

function up() {
    if (!drag) return false;
    const was = drag;
    drag = null;
    if (was.closes && !was.moved) {
        $('drawWallClosed').checked = true;
        apply();
    } else if (was.kind === 'gate') {
        if (was.gates !== JSON.stringify(open.gates)) apply();
    } else if (open.id != null && JSON.stringify(was.was) !== JSON.stringify(open.points)) apply();
    ctx.refresh();
    return true;
}

const GATE_NAMES = { field: 'a field gate', garden: 'a garden gate', iron: 'an iron gate', gap: 'a gap' };
const PLACE = 'Click the open wall where the gate goes. Escape leaves it.';

/** Puts a gate of the kind picked into the open wall where `p` is on it, or as near as there is room. */
function addGate(p) {
    const w = made(),
        gate = { id: nextGateId(w), kind: placing, at: nearestOnWall(w, p).at };
    if (!setGate(gate)) return;
    placing = null;
    open.gate = gate.id;
    apply();
}

/** Has `gate` in the open wall, slid to where there is room for it. Whether there is; says why not. */
function setGate(gate) {
    try {
        open.gates = withGate(made(), gate).gates;
        return true;
    } catch (err) {
        say(sentence(err));
        return false;
    }
}

/** The gate held goes along the wall to beside `p`, or as near as there is room for it. */
function slide(p) {
    const w = made();
    try {
        open.gates = withGate(w, { ...chosenGate(), at: nearestOnWall(w, p).at }, 5).gates;
    } catch {
        // (no room there: it stays at the last place it fits)
    }
}

/** Takes the chosen gate out: the wall is whole there again. */
function removeGate() {
    open.gates = open.gates.filter(g => g.id !== open.gate);
    open.gate = null;
    apply();
}

/** What to say when the chosen gate of `w` hangs off the ground at one end, or null: a leaf is level whatever the slope. */
function hangs(a, w) {
    const spot = gateSpots(w).find(s => s.id === open.gate);
    if (!spot || spot.kind === 'gap') return null;
    const [l, r] = spot.ends.map(([x, y]) => a.groundAt(x, y)),
        off = Math.abs(l - r) / 2;
    return off < 0.15
        ? null
        : `Gate ${spot.id} hangs level, ${Math.round(off * 100)} cm off this slope at one end: flatten the ground under it (Flatten, 4).`;
}

/** The panel's gate buttons as the open wall and its chosen gate have them. */
function showGates() {
    const gate = chosenGate(),
        kind = gate?.kind ?? placing;
    for (const k of GATE_KINDS) {
        const b = $(gateButton(k));
        b.classList.toggle('active', k === kind);
        b.setAttribute('aria-pressed', String(k === kind));
    }
    $('drawGateChosen').hidden = !gate;
    $('drawGateFlip').hidden = gate?.kind === 'gap';
    $('drawGateFlip').classList.toggle('active', !!gate?.flip);
    $('drawGateFlip').setAttribute('aria-pressed', String(!!gate?.flip));
}

const gateButton = kind => `drawGate${kind[0].toUpperCase()}${kind.slice(1)}`;

/** `w` with its gates where they stood on `was` (its line then), if its line changed other than by moving whole: a point bent at one
 *  end leaves a gate at the other where it is. */
function gatesKept(w, was) {
    const by = was?.points[0].map((v, j) => w.points[0][j] - v);
    const same =
        !was?.gates?.length ||
        !w.gates?.length ||
        (!was.closed === !w.closed &&
            was.points.length === w.points.length &&
            was.points.every((p, k) => p.every((v, j) => Math.abs(w.points[k][j] - v - by[j]) < 0.002)));
    if (same) return w;
    const { gates, ...bare } = w,
        stood = new Map(gateSpots(was).map(s => [s.id, s.middle]));
    return gates.reduce((made, g) => {
        const [x, y] = stood.get(g.id);
        return withGate(made, { ...g, at: nearestOnWall(bare, { x, y }).at });
    }, bare);
}

/** Applies the wall open as one edit: a new one, or the open one changed. */
function apply() {
    if (!open) return;
    const a = ctx.area(),
        isNew = open.id == null;
    let r;
    try {
        const w = gatesKept(made(), savedWall());
        checkWall(w);
        r = edit(a, { type: 'wall', wall: w });
    } catch (err) {
        say(sentence(err));
        // (a wall being drawn stays, to be put right; a built one goes back to what it is)
        const now = savedWall();
        if (now) openWallQuietly(now);
        else $('drawWallClosed').checked = false;
        ctx.refresh();
        return;
    }
    openWallQuietly(r.wall);
    hover = null;
    saveSoon();
    say(hangs(a, r.wall) ?? `Wall ${r.wall.id}${isNew ? ' built' : ''}, ${Math.round(wallLength(r.wall))} m. ${KEYS}, Ctrl+Z`);
    ctx.view.updateWalls().then(() => {
        const why = ctx.view.wallErrors?.get(r.wall.id);
        if (why) say(`Wall ${r.wall.id} isn't shown: ${why}`);
    });
    ctx.refresh();
}

function openWallQuietly(w) {
    const gate = open?.id == null || open.id === w.id ? open?.gate : null;
    open = opened(w);
    if (open.gates.some(g => g.id === gate)) open.gate = gate;
    showFields(w);
}

/** Takes the wall open away, as one edit. */
function remove() {
    if (open?.id == null) return;
    edit(ctx.area(), { type: 'wallRemove', id: open.id });
    say(`Wall ${open.id} taken away (Ctrl+Z puts it back).`);
    close();
    ctx.view.updateWalls();
    saveSoon();
    ctx.refresh();
}

/** Closes the wall open; nothing changes. */
function close() {
    open = null;
    drag = null;
    hover = null;
    placing = null;
}

/** Enter, Backspace, Delete and Escape with a wall open. Whether `e` was one of them. */
function key(e) {
    if (!open || e.ctrlKey || e.metaKey || e.altKey) return false;
    if (e.key === 'Enter') apply();
    else if (e.key === 'Escape') {
        if (placing) placing = null;
        else if (open.gate != null) open.gate = null;
        else close();
        say('');
        ctx.refresh();
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && chosenGate()) removeGate();
    else if (e.key === 'Delete' && open.id != null) remove();
    else if (e.key === 'Backspace') {
        if (open.id != null && open.points.length <= ($('drawWallClosed').checked ? 3 : 2)) {
            say('A wall keeps two points at least, a ring three: Delete removes the wall.');
            return true;
        }
        open.points.splice(open.chosen ?? open.points.length - 1, 1);
        open.chosen = null;
        if (!open.points.length) {
            close();
            say('');
        } else if (open.id != null) apply();
        else hint();
        ctx.refresh();
    } else return false;
    return true;
}

/** The Draw overlay's draft for the wall open, or null. */
function overlay() {
    if (!open) return null;
    const at = ([x, y]) => ({ x, y }),
        ring = $('drawWallClosed').checked && open.points.length >= 3,
        spots = gateSpots(made()),
        gate = spots.find(s => s.id === open.gate);
    return {
        path: open.points.length > 1 ? wallLine(open.points, ring).map(at) : [],
        edges: [],
        anchors: open.points.map(at),
        // (each gate: its opening, with a ring at its middle)
        handles: spots.flatMap(s => s.ends.map(e => [at(e), at(s.middle)])),
        hover: open.id == null && !drag ? hover : null,
        chosen: gate ? at(gate.middle) : open.chosen != null && open.points[open.chosen] ? at(open.points[open.chosen]) : null,
    };
}

/** The other walls' lines, faint in the overlay. */
const outlines = a => a.walls.filter(w => w.id !== open?.id).map(w => wallLine(w.points, w.closed).map(([x, y]) => ({ x, y })));

/** After undo, redo or another's edit: the wall open closes if it was taken away, and follows it if it changed. */
function follow(a) {
    const now = open?.id == null ? null : a.walls.find(w => w.id === open.id);
    if (open?.id != null && !now) close();
    else if (now && !drag && JSON.stringify(now) !== shown) openWallQuietly(now);
    showGates();
}

/** Wires the panel's Wall fields. `c`: see `ctx`. */
export function initWallTool(c) {
    ctx = c;
    const changed = () => {
        styleFields();
        if (open?.id != null) apply();
        ctx.refresh();
    };
    for (const id of ['drawWallStyle', 'drawWallCap', 'drawWallHeight', 'drawWallClosed']) $(id).onchange = changed;
    $('drawWallSeed').onclick = () => {
        if (!open) {
            say('Click a wall first: this lays its stones another way.');
            return;
        }
        open.seed = (open.seed + 1) % 0x100000000;
        if (open.id != null) apply();
    };
    for (const kind of GATE_KINDS)
        $(gateButton(kind)).onclick = () => {
            if (open?.id == null) {
                say(open ? 'Build the wall first (Enter), then give it gates.' : 'Click a wall first, then the gate it should have.');
                return;
            }
            const gate = chosenGate();
            if (gate) {
                if (gate.kind !== kind && setGate({ ...gate, kind })) apply();
            } else {
                placing = placing === kind ? null : kind;
                say(placing ? PLACE : '');
            }
            ctx.refresh();
        };
    $('drawGateFlip').onclick = () => {
        const gate = chosenGate();
        if (!gate) return;
        gate.flip = !gate.flip;
        apply();
    };
    $('drawGateDelete').onclick = () => {
        if (chosenGate()) removeGate();
    };
    styleFields();
}

/** What drawtool.js does with Draw > Wall. */
export const wallTool = {
    down,
    move,
    up,
    key,
    apply,
    remove,
    close,
    follow,
    overlay,
    outlines,
    isOpen: () => !!open,
    openId: () => open?.id ?? null,
};
