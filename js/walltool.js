// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Draw > Wall: clicks lay the points of a wall, fence or hedge (walls.js), Enter builds it, a click on the first point closes it in a
// ring. A click on a wall opens it: its fields show in the panel and change it as they change, dragging it moves it, dragging a
// point moves that. A gate's kind picked in the panel goes in where the wall is clicked next; a click on a gate chooses it, dragging
// it slides it along. A point made a corner turns the wall at once there. An end put down on another wall joins it. Each change is
// one edit (commands.js `wall`, `wallRemove`), undone with Ctrl+Z and shared in a live session.

import { $, el, say } from './dom.js';
import { edit } from './edits.js';
import { saveSoon } from './save.js';
import { closePicker, openPicker, swatch } from './texturepicker.js';
import {
    BRIGHTNESS_MAX,
    BRIGHTNESS_MIN,
    GATE_KINDS,
    WALL_HEIGHT_DEFAULT,
    WALL_HEIGHT_MAX,
    PALISADE_HEIGHT_DEFAULT,
    WALL_POINTS_MAX,
    WALL_SETS,
    WALL_STYLES,
    checkWall,
    gateAt,
    gateSpots,
    gatesKept,
    growsIvy,
    growsMoss,
    heightLeast,
    heightMost,
    joinAt,
    nearestOnWall,
    nextGateId,
    ownTextures,
    wallAt,
    wallLength,
    wallLine,
    wallMaterial,
    wallNoun,
    wallRecord,
    withGate,
} from './walls.js';

/** Pixels from a wall's point within which a press takes hold of it. */
const GRAB_PX = 12;

/** What drawtool.js gives (initWallTool): `area()`, `view`, and `refresh()` (redraws the Draw tool). */
let ctx = null;
/** The wall open: `{ id (null: being drawn), points, seed, chosen (the point Backspace takes out; null: the last), corners
 *  (the points that are corners, by number; an end may be one, for when the wall goes on), gates, gate (the chosen one's id, or
 *  null) }`, or null. */
let open = null;
/** What a press holds: `{ kind: 'point' | 'move' | 'gate', k, at (where the press was), was (the points then), level (pressed on the
 *  wall's model: at that height) }`, or null. */
let drag = null;
let hover = null;
/** The wall whose fields the panel shows, as it was then (JSON). */
let shown = null;
/** The kind of gate the next click on the open wall puts in it, or null. */
let placing = null;
/** No gate waits for its place, nor is one lit. */
function disarm() {
    placing = null;
    ctx?.view.setSpots?.(null);
}

const copy = points => points.map(p => [...p]);
const savedWall = () => (open?.id == null ? null : (ctx.area()?.walls.find(w => w.id === open.id) ?? null));

const ring = () => $('drawWallClosed').checked && open.points.length >= 3;
/** Whether point `k` of the open wall may be a corner: a ring's any, another's all but its ends. */
const inner = k => ring() || (k > 0 && k < open.points.length - 1);

/** A percentage field as 0 to 1. */
const share = id => Math.min(100, Math.max(0, +$(id).value || 0)) / 100;

/** The textures the panel has chosen (its hidden field, names with commas between); none: the style's own. */
const chosenTextures = () => $('drawWallTextures').value.split(',').filter(Boolean);
/** The Brightness field as 0.4 to 1.6; 1 for one it can't read. */
const brightness = () => Math.min(BRIGHTNESS_MAX, Math.max(BRIGHTNESS_MIN, (+$('drawWallBrightness').value || 100) / 100));

/** The wall the panel and `open` make. */
function made() {
    const picked = $('drawWallStyle').value,
        style = WALL_STYLES.includes(picked) ? picked : 'coursed',
        base = $('drawWallBase').checked,
        height = Math.min(heightMost(style), Math.max(heightLeast({ style, base }), +$('drawWallHeight').value || WALL_HEIGHT_DEFAULT));
    return wallRecord({
        id: open.id,
        points: open.points,
        closed: ring(),
        corners: open.corners.filter(inner),
        height,
        style,
        base,
        cap: $('drawWallCap').value,
        wear: share('drawWallWear'),
        moss: share('drawWallMoss'),
        soil: share('drawWallSoil'),
        weeds: share('drawWallWeeds'),
        ivy: share('drawWallIvy'),
        textures: chosenTextures(),
        brightness: brightness(),
        seed: open.seed,
        gates: open.gates,
    });
}

/** Shows wall `w`'s fields in the panel. */
function showFields(w) {
    shown = JSON.stringify(w);
    $('drawWallHeight').value = w.height;
    $('drawWallStyle').value = w.style;
    $('drawWallBase').checked = !!w.base;
    $('drawWallCap').value = w.cap ?? 'broad';
    $('drawWallWear').value = Math.round((w.wear ?? 0) * 100);
    $('drawWallMoss').value = Math.round((w.moss ?? 0) * 100);
    $('drawWallSoil').value = Math.round((w.soil ?? 0) * 100);
    $('drawWallWeeds').value = Math.round((w.weeds ?? 0) * 100);
    $('drawWallIvy').value = Math.round((w.ivy ?? 0) * 100);
    $('drawWallTextures').value = (w.textures ?? []).join(',');
    $('drawWallBrightness').value = Math.round((w.brightness ?? 1) * 100);
    $('drawWallClosed').checked = !!w.closed;
    // (ticked when every point that may be a corner is one)
    const most = w.closed ? w.points.length : w.points.length - 2;
    if (most > 0) $('drawWallCorners').checked = w.corners?.length === most;
    styleFields();
}

/** The style and textures the look tiles were last drawn for. */
let looksFor = null;
const MATERIALS = {
    stone: ['Stone', ['rock', 'stone']],
    wood: ['Wood', ['wood', 'bark', 'plank']],
    iron: ['Iron', ['metal', 'iron']],
    leaves: ['Leaves', ['leaves', 'treefol', 'ivy']],
};

/** The panel's looks for the style: its own, the ready-made sets of its material, and Other, any texture of the game's or a hak's
 *  (walls.js WALL_SETS), the chosen one lit. */
function lookTiles() {
    const style = $('drawWallStyle').value,
        input = $('drawWallTextures'),
        box = $('drawWallLooks');
    if (looksFor === `${style}|${input.value}`) return;
    looksFor = `${style}|${input.value}`;
    closePicker();
    const material = wallMaterial(style),
        [label, words] = MATERIALS[material],
        own = ownTextures(style),
        sets = [["Style's own", []], ...WALL_SETS[material]],
        other = sets.some(([, t]) => t.join() === input.value) ? null : chosenTextures();
    const pick = names => {
        input.value = names.join();
        input.dispatchEvent(new Event('change'));
    };
    // (a hedge's second texture is hidden behind its leaves; an install without a set's textures doesn't offer it)
    const pictures = (names, tile) =>
        el(
            'span',
            { className: 'wall-look-pictures' },
            ...(material === 'leaves' ? names.slice(0, 1) : [...new Set(names)]).map(t => {
                const img = el('img', { alt: '', loading: 'lazy', src: swatch(t, 64) });
                img.onerror = () => tile().classList.add('missing');
                return img;
            }),
        );
    const tile = (name, names, chosen, title) => {
        const b = el('button', { type: 'button', className: 'wall-look', title });
        b.append(
            pictures(names, () => b),
            el('span', { textContent: name }),
        );
        b.setAttribute('aria-pressed', String(chosen));
        return b;
    };
    const tiles = sets.map(([name, names]) => {
        const b = tile(name, names.length ? names : own, names.join() === input.value, (names.length ? names : own).join(', '));
        b.onclick = () => pick(names);
        return b;
    });
    const any = other
        ? tile(other.join(', '), other, true, `${other.join(', ')}: click to pick another`)
        : el('button', { type: 'button', className: 'wall-look wall-look-other', textContent: 'Other…' });
    any.id = 'drawWallLookOther';
    any.title ||= "Any texture of the game's or a hak's";
    // (the picker sets a field of its own: the panel's holds a set)
    any.onclick = () => {
        const one = el('input', { type: 'hidden', value: other?.length === 1 ? other[0] : '' });
        one.addEventListener('change', () => pick(one.value ? [one.value] : []));
        openPicker(box, one, ['wall', label, own[0], words, "style's", material === 'leaves']);
    };
    $('drawWallLookLabel').textContent = label;
    const held = box.contains(document.activeElement);
    box.replaceChildren(...tiles, any);
    if (held) box.querySelector('[aria-pressed="true"]')?.focus();
}

/** Only courses have a coping, only iron a low wall under it, leaves and iron grow no moss, a hedge no ivy, and some may be higher. */
function styleFields() {
    const style = $('drawWallStyle').value;
    $('drawWallCap').disabled = style !== 'coursed';
    $('drawWallBaseRow').hidden = style !== 'iron';
    const w = { style, base: $('drawWallBase').checked };
    $('drawWallMoss').disabled = !growsMoss(w);
    $('drawWallIvy').disabled = !growsIvy(style);
    $('drawWallHeight').min = heightLeast(w);
    $('drawWallHeight').max = heightMost(style);
    showSliders();
    lookTiles();
}

/** The numbers of the panel that have a slider beside them. */
const SLIDERS = ['drawWallWear', 'drawWallMoss', 'drawWallSoil', 'drawWallWeeds', 'drawWallIvy', 'drawWallBrightness'];
function showSliders() {
    for (const id of SLIDERS) {
        $(`${id}Slide`).value = $(id).value;
        $(`${id}Slide`).disabled = $(id).disabled;
    }
}

const opened = w => ({
    id: w.id,
    points: copy(w.points),
    seed: w.seed,
    chosen: null,
    corners: [...(w.corners ?? [])],
    gates: (w.gates ?? []).map(g => ({ ...g })),
    gate: null,
});
const chosenGate = () => open?.gates.find(g => g.id === open.gate) ?? null;
/** What to call `w`, with its number: "Hedge 3". */
const named = w => `${wallNoun(w.style)[0].toUpperCase()}${wallNoun(w.style).slice(1)} ${w.id}`;
const sentence = err => `${err.message[0].toUpperCase()}${err.message.slice(1)}.`;

const KEYS = 'Drag it or a point · Shift+click adds or removes a point · Delete, Esc';

function openWall(w) {
    disarm();
    open = opened(w);
    showFields(w);
    say(`${named(w)}, ${Math.round(wallLength(w))} m. ${KEYS}`);
}

function hint() {
    const n = open.points.length;
    say(
        n < 2
            ? 'Click the next point of the wall. Escape drops it.'
            : `${n} points, ${Math.round(wallLength({ points: open.points }))} m. Enter builds it${n > 2 ? '; click the first point to close it in a ring' : ''}; Backspace takes ${open.chosen != null ? 'the chosen' : 'the last'} point out; Escape drops it.`,
    );
}

/** Puts point `p` in the open wall as its `k`th, the corners after it numbered on. */
function putPoint(k, p) {
    open.points.splice(k, 0, p);
    open.corners = open.corners.map(c => (c >= k ? c + 1 : c));
    if ($('drawWallCorners').checked) open.corners = [...open.corners, k].sort((a, b) => a - b);
}

/** Takes the open wall's point `k` out. */
function dropPoint(k) {
    open.points.splice(k, 1);
    open.corners = open.corners.filter(c => c !== k).map(c => (c > k ? c - 1 : c));
}

/** Where point `k` of the open wall goes when it is put at `p`: an end by another wall, onto that wall. `m`: the wall model under
 *  the pointer, over other ground than its own. */
function putAt(k, p, m) {
    const end = !ring() && (k === 0 || k === open.points.length - 1);
    if (!end) return [p.x, p.y];
    const on = joinAt(
        ctx.area().walls.filter(w => w.id !== open.id),
        m && m.id !== open.id ? m : p,
    );
    return on ? [on.x, on.y] : [p.x, p.y];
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
                dropPoint(k);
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
            putPoint(at, [q.x, q.y]);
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
            putPoint(open.points.length, [p.x, p.y]);
            open.points[open.points.length - 1] = putAt(open.points.length - 1, p, m);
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
    open = { id: null, points: [], seed: 1 + a.nextWallId, chosen: null, corners: [], gates: [], gate: null };
    putPoint(0, [p.x, p.y]);
    open.points[0] = putAt(0, p, null);
    drag = { kind: 'point', k: 0, at: p, was: [], laid: true };
    hint();
    ctx.refresh();
    return true;
}

/** Where the gate chosen in the panel goes in the open wall with the pointer at `p` (event `e`): `{ at, bad? }` as the view shows
 *  it (`why` it can't go there), or null off the wall. */
function landing(p, e) {
    const m = ctx.view.pickWall?.(e.clientX, e.clientY) ?? null,
        w = made(),
        q = m ?? p;
    if (!q || !(m ? m.id === open.id : nearestOnWall(w, q).distance <= 0.6)) return null;
    const gate = { id: nextGateId(w), kind: placing, at: nearestOnWall(w, q).at },
        spot = x => ({ ends: gateSpots(x).find(s => s.id === gate.id).ends, height: w.height });
    try {
        return { at: spot(withGate(w, gate)) };
    } catch (err) {
        return { at: spot({ ...w, gates: [...(w.gates ?? []), gate] }), bad: true, why: sentence(err) };
    }
}

/** The pointer's look over `p` (event `e`), nothing held: what a press there would do. Lights where a gate chosen would go. */
function cursor(p, e) {
    if (open && placing) {
        const to = landing(p, e);
        ctx.view.setSpots?.(to && { at: to.at, bad: to.bad });
        say(to?.why ?? PLACE);
        return !to ? 'default' : to.bad ? 'not-allowed' : 'pointer';
    }
    ctx.view.setSpots?.(null);
    const m = ctx.view.pickWall?.(e.clientX, e.clientY) ?? null;
    if (open) {
        const drawing = open.id == null;
        if (pointAt(e) >= 0) return 'grab';
        if (!drawing && (m || p)) {
            if (gateAt(made(), m?.id === open.id ? m : (p ?? m))) return 'grab';
            if (m ? m.id === open.id : open.points.length > 1 && nearestOnWall(made(), p).distance <= 0.6)
                return e.shiftKey ? 'copy' : 'move';
        }
        if (drawing) return 'crosshair';
    }
    if (m || (p && wallAt(ctx.area().walls, p))) return 'pointer';
    return open ? 'default' : 'crosshair';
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
    else open.points[drag.k] = putAt(drag.k, p, e ? (ctx.view.pickWall?.(e.clientX, e.clientY) ?? null) : null);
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

/** The point the panel's Corner button is about: the chosen one, or the last laid of a wall being drawn; null when none may be one. */
function cornerPoint() {
    if (!open) return null;
    const k = open.chosen ?? (open.id == null && open.points.length ? open.points.length - 1 : null);
    return k !== null && (open.id == null || inner(k)) ? k : null;
}

/** Makes the open wall's points in `list` corners, or no longer. */
function setCorners(list, on) {
    open.corners = [...new Set(on ? [...open.corners, ...list] : open.corners.filter(k => !list.includes(k)))].sort((a, b) => a - b);
    if (open.id != null) apply();
    ctx.refresh();
}

/** The panel's corner fields as the open wall has them. */
function showCorners() {
    const k = cornerPoint(),
        on = k !== null && open.corners.includes(k);
    $('drawWallCorner').disabled = k === null;
    $('drawWallCorner').classList.toggle('active', on);
    $('drawWallCorner').setAttribute('aria-pressed', String(on));
}

/** Puts a gate of the kind picked into the open wall where `p` is on it, or as near as there is room. */
function addGate(p) {
    const w = made(),
        gate = { id: nextGateId(w), kind: placing, at: nearestOnWall(w, p).at };
    if (!setGate(gate)) return;
    disarm();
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

/** The steepest slope a gate follows, as metres up a metre along (20 degrees: the engine's TILT_MOST). */
const GATE_SLOPE = 0.364;
/** What to say when the chosen gate of `w` hangs off the ground at one end, or null: on a slope steeper than a gate follows. */
function hangs(a, w) {
    const spot = gateSpots(w).find(s => s.id === open.gate);
    if (!spot || spot.kind === 'gap') return null;
    const [l, r] = spot.ends.map(([x, y]) => a.groundAt(x, y)),
        [p, q] = spot.ends,
        off = (Math.abs(l - r) - GATE_SLOPE * Math.hypot(q[0] - p[0], q[1] - p[1])) / 2;
    return off < 0.15
        ? null
        : `Gate ${spot.id} is ${Math.round(off * 100)} cm off the ground at one end: this slope is too steep for it. Flatten the ground under it (Flatten, 4).`;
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
    const chosen = open.chosen;
    openWallQuietly(r.wall);
    if (!isNew && chosen !== null && chosen < open.points.length) open.chosen = chosen;
    hover = null;
    saveSoon();
    say(hangs(a, r.wall) ?? `${named(r.wall)}${isNew ? ' built' : ''}, ${Math.round(wallLength(r.wall))} m. ${KEYS}, Ctrl+Z`);
    ctx.view.updateWalls().then(() => {
        const why = ctx.view.wallErrors?.get(r.wall.id);
        if (why) say(`${named(r.wall)} isn't shown: ${why}`);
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
    const was = savedWall();
    edit(ctx.area(), { type: 'wallRemove', id: open.id });
    say(`${named(was)} taken away (Ctrl+Z puts it back).`);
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
    disarm();
}

/** Enter, Backspace, Delete and Escape with a wall open. Whether `e` was one of them. */
function key(e) {
    if (!open || e.ctrlKey || e.metaKey || e.altKey) return false;
    if (e.key === 'Enter') apply();
    else if (e.key === 'Escape') {
        if (placing) disarm();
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
        dropPoint(open.chosen ?? open.points.length - 1);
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
        spots = gateSpots(made()),
        gate = spots.find(s => s.id === open.gate);
    return {
        path: open.points.length > 1 ? wallLine(open.points, ring(), open.corners.filter(inner)).map(at) : [],
        edges: [],
        anchors: open.points.map(at),
        // (each gate: its opening, with a ring at its middle)
        handles: spots.flatMap(s => s.ends.map(e => [at(e), at(s.middle)])),
        hover: open.id == null && !drag ? hover : null,
        chosen: gate ? at(gate.middle) : open.chosen != null && open.points[open.chosen] ? at(open.points[open.chosen]) : null,
    };
}

/** The other walls' lines, faint in the overlay. */
const outlines = a => a.walls.filter(w => w.id !== open?.id).map(w => wallLine(w.points, w.closed, w.corners).map(([x, y]) => ({ x, y })));

/** After undo, redo or another's edit: the wall open closes if it was taken away, and follows it if it changed. */
function follow(a) {
    const now = open?.id == null ? null : a.walls.find(w => w.id === open.id);
    if (open?.id != null && !now) close();
    else if (now && !drag && JSON.stringify(now) !== shown) openWallQuietly(now);
    showGates();
    showCorners();
}

/** Wires the panel's Wall fields. `c`: see `ctx`. */
export function initWallTool(c) {
    ctx = c;
    const changed = e => {
        // (stone's textures are no use to a fence)
        const style = $('drawWallStyle').value;
        // (a palisade stands over anyone's head)
        if (e?.target?.id === 'drawWallStyle' && style === 'palisade' && +$('drawWallHeight').value <= WALL_HEIGHT_MAX)
            $('drawWallHeight').value = PALISADE_HEIGHT_DEFAULT;
        if (wallMaterial(style) !== wallMaterial(looksFor?.split('|')[0])) $('drawWallTextures').value = '';
        styleFields();
        // (closed in a ring, its ends may be corners too)
        if (open && ring() && $('drawWallCorners').checked) open.corners = [...open.points.keys()];
        if (open?.id != null) apply();
        ctx.refresh();
    };
    for (const field of ['Style', 'Base', 'Cap', 'Height', 'Wear', 'Moss', 'Soil', 'Weeds', 'Ivy', 'Textures', 'Brightness', 'Closed'])
        $(`drawWall${field}`).onchange = changed;
    for (const id of SLIDERS) {
        const slide = $(`${id}Slide`);
        slide.oninput = () => {
            $(id).value = slide.value;
        };
        // (once it is let go: each change builds the wall again)
        slide.onchange = changed;
    }
    $('drawWallSeed').onclick = () => {
        if (!open) {
            say('Click a wall first: this builds it another way.');
            return;
        }
        open.seed = (open.seed + 1) % 0x100000000;
        if (open.id != null) apply();
    };
    $('drawWallCorner').onclick = () => {
        const k = cornerPoint();
        if (k !== null) setCorners([k], !open.corners.includes(k));
    };
    $('drawWallCorners').onchange = () => {
        if (open) setCorners([...open.points.keys()], $('drawWallCorners').checked);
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
                const now = placing === kind ? null : kind;
                disarm();
                placing = now;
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
    cursor,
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
