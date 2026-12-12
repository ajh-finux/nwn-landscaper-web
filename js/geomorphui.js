// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The Geomorphs panel (Area > Geomorphs): Save as geomorph (a square of whole tiles into a set, its sockets shown on its edges,
// a click on one overrides it), Stamp (a set's geomorph turned and mirrored, placed at a tile corner) and Generate (a layout of a
// set's geomorphs from the engine, every slot stamped, its slot grid drawn over the area, a slot rerolled or locked). The
// stamping itself is geomorph.js's, as one edit (commands.js geomorphStamp and geomorphLayout).

import { $, el, say } from './dom.js';
import { ask } from './ask.js';
import { TILE } from './area.js';
import {
    cutGeomorph,
    kindOf,
    readGround,
    readSockets,
    effectiveSockets,
    slotEdited,
    sizeOf,
    keepLayout,
    lockOf,
    rerollBody,
    SIDES,
} from './geomorph.js';
import * as gapi from './geomorphapi.js';
import { setOverlay } from './underlay.js';

/** Whether two slots hold the same geomorph the same way round. */
const same = (a, b) => a.id === b.id && (a.turn ?? 0) === (b.turn ?? 0) && !!a.mirror === !!b.mirror && (a.level ?? 0) === (b.level ?? 0);

/** What app.js gives this file (initGeomorphs): `area()`, `readOnly()`, `view`, `apply(cmd)` (an edit, all redrawn) and
 *  `opened(open)` (the panel shown or hidden). */
let ctx = null;
/** Whether the panel is open; what a click on the ground does ('save', 'stamp', 'slot', 'socket' or null); the square picked
 *  to save; the geomorph last saved (its set, id, record and the overrides being made); the slot chosen. */
let open = false;
let mode = null;
let square = null;
let saved = null;
let chosenSlot = null;
/** The area the panel last showed. */
let shownFor = null;
/** The sets as the engine listed them, and set name -> its set.json (with previews), fetched once a panel opening. */
let sets = [];
const setInfo = new Map();

const name16 = /^[a-z0-9_]{1,16}$/;
const randomSeed = () => Math.floor(Math.random() * 2 ** 31);

/** Wires the panel. */
export function initGeomorphs(c) {
    ctx = c;
    document.addEventListener('pointerdown', down, true);
    $('geoClose').onclick = () => toggleGeomorphs(false);
    $('geoSavePick').onclick = () => setMode(mode === 'save' ? null : 'save');
    $('geoSave').onclick = () => run(saveSquare);
    $('geoSaveOverride').onclick = () => run(saveOverride);
    $('geoStampPlace').onclick = () => setMode(mode === 'stamp' ? null : 'stamp');
    $('geoStampSet').onchange = () => {
        $('geoStampSet').dataset.chosen = '1';
        run(() => fillGeomorphs($('geoStampSet').value));
    };
    $('geoGenSet').onchange = () => {
        $('geoGenSet').dataset.chosen = '1';
    };
    $('geoSaveSet').onchange = () => {
        square = null;
        saved = null;
        refresh();
    };
    $('geoGenSeedNew').onclick = () => {
        $('geoGenSeed').value = randomSeed();
    };
    $('geoGenerate').onclick = () => run(() => generateAll(Number($('geoGenSeed').value)));
    $('geoRerollAll').onclick = () => run(() => generateAll(randomSeed(), true));
    $('geoReroll').onclick = () => run(rerollSlot);
    $('geoLock').onclick = () => run(lockSlot);
    $('geoDone').onclick = () => {
        chosenSlot = null;
        setMode(null);
        say('The layout stays with the area: Area > Geomorphs rerolls a slot later.');
        refresh();
    };
    $('geoGenSeed').value = randomSeed();
}

/** Opens or closes the panel (`on`: which; left out, the other). */
export function toggleGeomorphs(on = !open) {
    open = on;
    $('geoPanel').hidden = !open;
    if (!open) setMode(null);
    ctx.opened?.(open);
    if (open) run(loadSets);
    refresh();
}

/** Whether the panel is open. */
export const geomorphsOpen = () => open;

/** Runs `f` (async), saying its error. */
async function run(f) {
    try {
        await f();
    } catch (err) {
        say(err.message);
        $('geoNote').textContent = err.message;
    }
}

function setMode(m) {
    mode = m;
    $('geoSavePick').classList.toggle('active', m === 'save');
    $('geoStampPlace').classList.toggle('active', m === 'stamp');
    if (m === 'save') say('Click the ground: the square to save is laid round the tile you click.');
    if (m === 'stamp') say('Click the ground: the geomorph is stamped round the tile corner nearest the click.');
    draw();
}

async function loadSets() {
    sets = await gapi.listSets();
    setInfo.clear();
    const opts = (withNew = false) => [
        ...sets
            .filter(s => !s.damaged)
            .map(s => el('option', { value: s.name, textContent: `${s.title ?? s.name} (${s.count}, ${s.size}×${s.size})` })),
        ...(withNew ? [el('option', { value: '', textContent: 'New set…' })] : []),
    ];
    const keep = id => $(id).value;
    for (const [id, withNew] of [
        ['geoSaveSet', true],
        ['geoStampSet', false],
        ['geoGenSet', false],
    ]) {
        const was = keep(id);
        $(id).replaceChildren(...opts(withNew));
        if ([...$(id).options].some(o => o.value === was)) $(id).value = was;
    }
    const kind = ctx.area() && kindOf(ctx.area());
    // (the first set of the area's kind, for the ones not chosen yet)
    const fit = sets.find(s => !s.damaged && s.kind === kind)?.name;
    for (const id of ['geoStampSet', 'geoGenSet']) if (fit && !$(id).dataset.chosen) $(id).value = fit;
    if ($('geoStampSet').value) await fillGeomorphs($('geoStampSet').value);
    $('geoNote').textContent = sets.length ? '' : 'No sets yet: save a square of a cave as the first geomorph of one.';
    refresh();
}

async function info(set) {
    if (!setInfo.has(set)) setInfo.set(set, await gapi.getSet(set));
    return setInfo.get(set);
}

async function fillGeomorphs(set) {
    const s = set ? await info(set) : null,
        list = $('geoStampId'),
        was = list.value;
    // (another set chosen meanwhile: that one's fill shows)
    if ($('geoStampSet').value !== set) return;
    list.replaceChildren(...(s?.geomorphs ?? []).map(g => el('option', { value: g.id, textContent: g.name || g.id })));
    if ((s?.geomorphs ?? []).some(g => g.id === was)) list.value = was;
    list.dataset.set = set ?? '';
}

// --- Picking on the ground --------------------------------------------------------------------------------------------------

/** The size of the square to save: the chosen set's, or the New set size. */
function saveSize() {
    const set = sets.find(s => s.name === $('geoSaveSet').value);
    return set?.size ?? Math.max(1, Math.min(16, Math.round(Number($('geoSaveSize').value) || 4)));
}

/** The square of `size` tiles round area point `p`: its south-west tile, kept inside the area. */
function squareAt(p, size) {
    const a = ctx.area(),
        clamp = (v, most) => Math.max(0, Math.min(most - size, v));
    return { tx: clamp(Math.round(p.x / TILE - size / 2), a.tiles), ty: clamp(Math.round(p.y / TILE - size / 2), a.tilesY), size };
}

function down(e) {
    if (!open || !mode || e.button !== 0 || e.target !== ctx.view.renderer.domElement) return;
    const p = ctx.view.pick(e.clientX, e.clientY);
    if (!p) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    if (mode === 'save') {
        square = squareAt(p, saveSize());
        saved = null;
        say(`Square from tile ${square.tx}, ${square.ty}, ${square.size} tiles a side: name it and Save.`);
        refresh();
    } else if (mode === 'stamp') run(() => stampAt(p));
    else if (mode === 'slot') chooseSlot(p);
    else if (mode === 'socket') toggleSocket(p);
}

// --- Save as geomorph ---------------------------------------------------------------------------------------------------------

async function saveSquare() {
    const a = ctx.area();
    if (!a || ctx.readOnly()) throw new Error('Open an area you can change first.');
    if (!square) throw new Error('Pick the square to save first (Pick square, then click the ground).');
    const set = $('geoSaveSet').value || $('geoSaveNew').value.trim().toLowerCase(),
        id = $('geoSaveId').value.trim().toLowerCase();
    if (!name16.test(set)) throw new Error('A set name is 1 to 16 of a-z, 0-9 and _.');
    if (!name16.test(id)) throw new Error('A geomorph id is 1 to 16 of a-z, 0-9 and _.');
    const gm = { ...cutGeomorph(a, square.tx, square.ty, square.size), name: $('geoSaveName').value.trim() || id };
    const got = await gapi.saveGeomorph(set, id, gm);
    saved = { set, id, gm, record: got, override: structuredClone(got.override ?? { n: [], e: [], s: [], w: [] }) };
    setInfo.delete(set);
    await loadSets();
    setMode('socket');
    say(`Saved ${set}/${id}. Its sockets are drawn on its edges: click one to override what was read.`);
}

/** Cycles the override of the socket nearest area point `p` of the geomorph last saved: read, then the other state, then read. */
function toggleSocket(p) {
    if (!saved || !square) return;
    const near = socketMarks().reduce((b, m) => {
        const d = Math.hypot(m.x - p.x, m.y - p.y);
        return d < (b?.d ?? 4) ? { ...m, d } : b;
    }, null);
    if (!near) return;
    const o = saved.override;
    o[near.side] ??= [];
    const was = o[near.side][near.k] ?? null,
        read = saved.record.sockets?.[near.side]?.[near.k] ?? null;
    o[near.side][near.k] = was !== null ? null : read ? 'closed' : { level: 0, width: 'passage' };
    for (const s of SIDES) while (o[s].length < square.size) o[s].push(null);
    $('geoSaveOverride').disabled = false;
    refresh();
}

async function saveOverride() {
    if (!saved) return;
    saved.record = await gapi.saveGeomorph(saved.set, saved.id, { ...saved.gm, override: saved.override });
    $('geoSaveOverride').disabled = true;
    setInfo.delete(saved.set);
    say(`Saved ${saved.set}/${saved.id} with its sockets overridden.`);
    refresh();
}

/** The socket markers of the geomorph last saved, in area metres: { side, k, x, y, socket (effective), override }. */
function socketMarks() {
    if (!saved || !square) return [];
    const eff = effectiveSockets({ sockets: saved.record.sockets, override: saved.override }),
        x0 = square.tx * TILE,
        y0 = square.ty * TILE,
        s = square.size * TILE,
        out = [];
    for (const side of SIDES)
        eff[side].forEach((socket, k) => {
            const along = (k + 0.5) * TILE,
                [x, y] = { n: [x0 + along, y0 + s], s: [x0 + along, y0], e: [x0 + s, y0 + along], w: [x0, y0 + along] }[side];
            out.push({ side, k, x, y, socket, override: saved.override?.[side]?.[k] ?? null });
        });
    return out;
}

// --- Stamp ----------------------------------------------------------------------------------------------------------------------

async function stampAt(p) {
    const a = ctx.area();
    if (!a || ctx.readOnly()) throw new Error('Open an area you can change first.');
    const set = $('geoStampSet').value,
        id = $('geoStampId').value;
    if (!set || !id) throw new Error('Choose a set and a geomorph to stamp.');
    const gm = await gapi.getGeomorph(set, id, await info(set));
    const size = sizeOf(gm),
        at = squareAt(p, size);
    ctx.apply({
        type: 'geomorphStamp',
        geomorph: gm,
        tx: at.tx,
        ty: at.ty,
        turn: Number($('geoStampTurn').value) / 90,
        mirror: $('geoStampMirror').checked,
    });
    say(`Stamped ${gm.name || id} at tile ${at.tx}, ${at.ty}: Ctrl+Z takes it back.`);
}

// --- Generate -------------------------------------------------------------------------------------------------------------------

/** The Generate settings from the panel, as the engine takes them, with seed `seed` and locked slots `locked`. */
function settings(seed, locked = []) {
    const side = (s, k) => ($(s).value ? { side: $(s).value, index: Math.max(0, Number($(k).value) || 0) } : null);
    const lo = Number($('geoGenLevelMin').value) || 0,
        hi = Math.max(lo, Number($('geoGenLevelMax').value) || 0);
    return {
        slots: [Math.max(1, Number($('geoGenW').value) || 3), Math.max(1, Number($('geoGenH').value) || 3)],
        entrance: side('geoGenEntrance', 'geoGenEntranceAt'),
        exit: side('geoGenExit', 'geoGenExitAt'),
        loops: $('geoGenLoops').value,
        dead_ends: $('geoGenDeadEnds').value,
        seed,
        levels: [lo, hi],
        locked,
    };
}

/** Generates a layout with seed `seed` and stamps it (`again`: a reroll of the area's layout, its locked slots kept). */
async function generateAll(seed, again = false) {
    const a = ctx.area();
    if (!a || ctx.readOnly()) throw new Error('Open an area you can change first.');
    const old = again ? a.layout : null;
    const set = old?.set ?? $('geoGenSet').value;
    if (!set) throw new Error('Choose a set to generate from.');
    const s = await info(set);
    if (s.kind !== a.kind) throw new Error(`${set} is a set for ${s.kind === 'interior' ? 'interiors' : 'caves'}: open or make one.`);
    const locked = (old?.slots ?? []).filter(x => x.locked);
    if (again && old?.slots.some(x => !x.locked && slotEdited(a, x))) {
        const ok = await ask({
            title: 'Reroll the edited slots?',
            text: 'Some unlocked slots were changed since they were generated: a reroll replaces them, and that work is lost (Ctrl+Z brings it back).',
            ok: 'Reroll',
            cancel: 'Cancel',
            danger: true,
        });
        if (ok !== true) return;
    }
    const st = again ? { ...old.settings, seed, locked: locked.map(lockOf) } : settings(seed);
    const [w, h] = st.slots;
    if (w * s.size > a.tiles || h * s.size > a.tilesY)
        throw new Error(`${w}×${h} slots of ${s.size} tiles need ${w * s.size}×${h * s.size} tiles: this area is ${a.tiles}×${a.tilesY}.`);
    const layout = await gapi.generate(set, st).catch(err => {
        throw unmet(err);
    });
    const kept = keepLayout(a, layout, s.roof, locked);
    const geomorphs = await gapi.geomorphsOf(kept);
    const which = kept.slots.map((x, k) => (x.locked ? -1 : k)).filter(k => k >= 0);
    ctx.apply({ type: 'geomorphLayout', layout: kept, geomorphs, slots: which });
    $('geoGenSeed').value = layout.seed;
    chosenSlot = null;
    setMode('slot');
    say(`Generated ${w}×${h} slots of ${set} (seed ${layout.seed}): click a slot to reroll or lock it.`);
    refresh();
}

/** A refusal with the engine's unmet connection said in words. */
function unmet(err) {
    const c = err.body?.connection;
    if (!c) return err;
    const where = c.b ? `between slots ${c.a.join(',')} and ${c.b.join(',')}` : `at slot ${c.a.join(',')} (${c.side})`;
    return new Error(`${err.message}: the set has no geomorph for the connection ${where}.`);
}

function chooseSlot(p) {
    const l = ctx.area()?.layout;
    if (!l) return;
    const x = Math.floor((p.x / TILE - l.origin[0]) / l.size),
        y = Math.floor((p.y / TILE - l.origin[1]) / l.size);
    chosenSlot = l.slots.findIndex(s => s.x === x && s.y === y);
    if (chosenSlot < 0) chosenSlot = null;
    refresh();
}

async function rerollSlot() {
    const a = ctx.area(),
        l = a?.layout,
        s = l?.slots[chosenSlot];
    if (!s) throw new Error('Click a slot of the layout first.');
    if (s.locked) throw new Error('That slot is locked: unlock it to reroll it.');
    if (slotEdited(a, s)) {
        const ok = await ask({
            title: 'Reroll an edited slot?',
            text: 'This slot was changed since it was generated: a reroll replaces it, and that work is lost (Ctrl+Z brings it back).',
            ok: 'Reroll',
            cancel: 'Cancel',
            danger: true,
        });
        if (ok !== true) return;
    }
    // (a few fills, for one that differs: the slot's neighbours may leave it one choice)
    let fresh = null;
    for (let k = 0; k < 8 && (!fresh || same(fresh, s)); k++) {
        const got = await gapi.generate(l.set, rerollBody(l, s, randomSeed())).catch(err => {
            throw unmet(err);
        });
        fresh = got.slots.find(x => x.x === s.x && x.y === s.y);
        if (!fresh) throw new Error('The engine gave no geomorph for that slot.');
    }
    if (same(fresh, s)) {
        say(`No other geomorph of ${l.set} fits slot ${s.x},${s.y} between its neighbours.`);
        return;
    }
    const next = structuredClone(l);
    Object.assign(next.slots[chosenSlot], { id: fresh.id, turn: fresh.turn, mirror: fresh.mirror, level: fresh.level ?? 0 });
    const geomorphs = await gapi.geomorphsOf({ set: l.set, slots: [fresh] });
    ctx.apply({ type: 'geomorphLayout', layout: next, geomorphs, slots: [chosenSlot] });
    say(`Slot ${s.x},${s.y} is now ${fresh.id}${fresh.mirror ? ' mirrored' : ''}, turned ${fresh.turn * 90}°.`);
    refresh();
}

function lockSlot() {
    const a = ctx.area(),
        s = a?.layout?.slots[chosenSlot];
    if (!s) throw new Error('Click a slot of the layout first.');
    const slots = structuredClone(a.layout.slots);
    slots[chosenSlot].locked = !s.locked;
    ctx.apply({ type: 'set', changes: [{ path: ['layout', 'slots'], value: slots }] });
    refresh();
}

// --- Drawing --------------------------------------------------------------------------------------------------------------------

/** After any edit, or a change of the panel: its buttons and the slot grid over the area. */
export function refresh() {
    if (!ctx) return;
    // (another area opened: the square picked and the slot chosen were the last one's)
    if (ctx.area() !== shownFor) {
        shownFor = ctx.area();
        square = saved = chosenSlot = null;
        if (mode === 'save' || mode === 'socket') setMode(null);
    }
    const a = ctx.area(),
        l = a?.layout,
        s = l?.slots[chosenSlot] ?? null;
    if (open) {
        $('geoSaveNewRow').hidden = !!$('geoSaveSet').value;
        $('geoSave').disabled = !square;
        $('geoSaveOverride').hidden = !saved;
        $('geoSlot').hidden = !l;
        $('geoRerollAll').disabled = !l;
        $('geoReroll').disabled = $('geoLock').disabled = !s;
        $('geoLock').textContent = s?.locked ? 'Unlock slot' : 'Lock slot';
        $('geoSlotNote').textContent = s
            ? `Slot ${s.x},${s.y}: ${s.id}, turned ${(s.turn ?? 0) * 90}°${s.mirror ? ', mirrored' : ''}, level ${s.level ?? 0}${s.locked ? ', locked' : ''}${slotEdited(a, s) ? ', edited since' : ''}.`
            : l
              ? `Layout of ${l.set}, seed ${l.seed}: click a slot to reroll or lock it.`
              : '';
    }
    draw();
}

/** The slot grid, the square being saved and its sockets, as a picture laid over the area (underlay.js setOverlay). */
function draw() {
    const a = ctx?.area();
    const l = a?.layout;
    if (!a || !open || (!l && !square)) return setOverlay(null);
    const px = Math.min(8, 2048 / Math.max(a.sizeX, a.sizeY)),
        c = document.createElement('canvas');
    c.width = Math.round(a.sizeX * px);
    c.height = Math.round(a.sizeY * px);
    const g = c.getContext('2d'),
        X = x => x * px,
        Y = y => c.height - y * px;
    g.lineWidth = 2;
    g.font = `${Math.max(10, Math.round(px * 2.2))}px sans-serif`;
    g.textAlign = 'center';
    if (l) {
        const size = l.size * TILE;
        l.slots.forEach((s, k) => {
            const x0 = l.origin[0] * TILE + s.x * size,
                y0 = l.origin[1] * TILE + s.y * size;
            const edited = slotEdited(a, s);
            g.strokeStyle = k === chosenSlot ? '#ffd24a' : edited ? '#ff8a5c' : 'rgba(120,200,255,0.9)';
            g.lineWidth = k === chosenSlot ? 4 : 2;
            g.strokeRect(X(x0) + 2, Y(y0 + size) + 2, size * px - 4, size * px - 4);
            g.fillStyle = 'rgba(0,0,0,0.6)';
            const label = `${s.id}${s.turn ? ` ${s.turn * 90}°` : ''}${s.mirror ? ' ⇋' : ''}${s.locked ? ' 🔒' : ''}${edited ? ' ✎' : ''}`;
            const w = g.measureText(label).width + 8;
            g.fillRect(X(x0 + size / 2) - w / 2, Y(y0 + size / 2) - px * 2.4, w, px * 3.2);
            g.fillStyle = '#fff';
            g.fillText(label, X(x0 + size / 2), Y(y0 + size / 2));
        });
    }
    if (square) {
        g.strokeStyle = '#7dff8a';
        g.lineWidth = 3;
        g.setLineDash([8, 6]);
        g.strokeRect(X(square.tx * TILE), Y((square.ty + square.size) * TILE), square.size * TILE * px, square.size * TILE * px);
        g.setLineDash([]);
        for (const m of socketMarks()) {
            g.fillStyle = m.socket ? '#4dff6a' : '#888';
            g.beginPath();
            g.arc(X(m.x), Y(m.y), px * 1.6, 0, 2 * Math.PI);
            g.fill();
            if (m.override !== null) {
                g.strokeStyle = '#ffd24a';
                g.stroke();
            }
            if (m.socket) {
                g.fillStyle = '#000';
                g.fillText(String(m.socket.level), X(m.x), Y(m.y) + px * 0.8);
            }
        }
    }
    setOverlay({ id: 'geomorphs', u: { x: a.sizeX / 2, y: a.sizeY / 2, w: a.sizeX, h: a.sizeY, angle: 0, opacity: 0.9 }, image: c });
}

/** The sockets of the square being saved as they would read before a save (geomorph.js readSockets), for a test. */
export function previewSockets() {
    const a = ctx.area();
    if (!square) return null;
    const gm = cutGeomorph(a, square.tx, square.ty, square.size);
    return readSockets(readGround(gm.ground), a.roof, gm.base);
}

/** New area's Generate: the panel opened on the new area, as many slots of the area's kind's first set as fit, generated. */
export async function generateNew() {
    toggleGeomorphs(true);
    await run(async () => {
        await loadSets();
        const a = ctx.area(),
            s =
                sets.find(x => !x.damaged && x.kind === a.kind && x.name === $('geoGenSet').value) ??
                sets.find(x => !x.damaged && x.kind === a.kind);
        if (!s) throw new Error('No set of geomorphs for this kind of area yet: save one first (Save as geomorph).');
        $('geoGenSet').value = s.name;
        $('geoGenW').value = Math.max(1, Math.floor(a.tiles / s.size));
        $('geoGenH').value = Math.max(1, Math.floor(a.tilesY / s.size));
        $('geoGenEntranceAt').value = Math.floor((Number($('geoGenH').value) - 1) / 2);
        $('geoGenExitAt').value = Math.floor((Number($('geoGenH').value) - 1) / 2);
        await generateAll(Number($('geoGenSeed').value));
    });
}
