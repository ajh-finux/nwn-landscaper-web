// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The Entrance tool: a click carves an entrance into the ground (entrance.js shapes it), and its panel says where each
// entrance's door leads.

import {
    rockFor,
    facing,
    reshaped,
    groundBehind,
    nearest as nearestEntrance,
    plan,
    options as entranceOptions,
    partsOf,
    natural,
    KINDS,
    CAVE_SIZES,
    CLOSURES,
    APPROACHES,
    DRESSING,
    KIND_SURFACE,
    RANGES,
} from './entrance.js';
import { walkSurfaces, loadBridgeKits } from './bridgetool.js';
import { openPicker, swatch } from './texturepicker.js';
import { api } from './api.js';
import { $, el, say } from './dom.js';
import { saveSoon } from './save.js';
import { showWater } from './water.js';
import { edit } from './edits.js';
import { entranceAreas, goToButtons } from './arealinks.js';

/** What app.js gives this file (initEntranceTool): `area()`, `view`, the texture `library` and the brush's `sizeIn` slider. */
let ctx = null;

let entranceRender = 0;
/** The Entrance panel: this area's entrances and where each leads. */
export async function showEntrances() {
    // Only the latest of overlapping renders fills the panel.
    const mine = ++entranceRender;
    const box = $('entranceList');
    if (!ctx.area().entrances.length) {
        box.innerHTML = '<p class="note">No entrances yet.</p>';
        return;
    }
    let doors = [],
        links = [];
    try {
        doors = (await (await api(`/api/doors?module=${encodeURIComponent(ctx.area().module || ctx.area().name)}`)).json()).doors ?? [];
        // (the builder's own areas a door leads into, to go to: arealinks.js)
        links = (await (await api('/api/links?all=1')).json()).links ?? [];
    } catch {
        /* none */
    }
    if (mine !== entranceRender) return;
    box.textContent = '';
    ctx.area().entrances.forEach(e => {
        // (from the entrance's id, not its place: taking another one out never renames this door)
        const tag = ctx.area().doorTag(e);
        const row = document.createElement('div');
        row.className = 'entrance-row';
        const others = doors.filter(d => !d.tag.startsWith(`${ctx.area().name}_ent`));
        const select = el('select', {}, new Option("(not linked here: the toolset's link stays)", ''));
        for (const d of others) select.add(new Option(`${d.tag} (area ${d.area})`, d.tag, e.link === d.tag, e.link === d.tag));
        if (e.link && !others.some(d => d.tag === e.link)) select.add(new Option(e.link, e.link, true, true));
        row.append(
            el('b', { textContent: `Entrance ${e.id}` }),
            el('span', {}, 'door ', el('code', { textContent: tag }), ' leads to'),
            select,
            goToButtons(entranceAreas(e.link, links, ctx.area().name), ctx.goTo),
        );
        select.onchange = ev => {
            // The area's own entrance of this id: `e` may be a copy it no longer holds (an undo, redo or another area since).
            const now = ctx.area().entrances.find(x => x.id === e.id);
            if (!now) {
                showEntrances();
                return;
            }
            const path = ['entrances', { id: e.id }, 'link'];
            edit(ctx.area(), { type: 'set', changes: [ev.target.value ? { path, value: ev.target.value } : { path }] });
            saveSoon();
            // (its Go to follows the new link)
            showEntrances();
        };
        box.appendChild(row);
    });
    if (!doors.length)
        box.append(
            el('p', {
                className: 'note',
                textContent: `No other entrance doors in module ${ctx.area().module} yet: export the other area into it first.`,
            }),
        );
}

// Entrances: a click on a slope carves one facing into it (where it
// rises); on flat ground, facing away from the camera. Shift removes the
// one clicked and puts back the ground it was cut from.
/** The entrance a press at `p` would carve, from the panel's fields `f`: entrance.js plan's answer with them, or null in a cave's
 *  rock (the void), where none starts. */
function planAt(p) {
    const a = ctx.area(),
        s = a.sampleAt(p.x, p.y);
    if (a.void(s.i, s.j)) return null;
    const f = fields();
    let dir = facing(a, p, f.approach);
    if (dir === null) {
        // (on flat ground, and a sinkhole or a stair down anywhere: facing away from the camera)
        const c = ctx.view.camera.position;
        dir = Math.atan2(a.sizeY - c.z - p.y, c.x - p.x) + Math.PI;
    }
    // Its kind, size and options from the panel; inside one tile, for the game's pathfinding; the floor where it lands.
    return { ...plan(a, p, dir, f), f };
}

/** The pointer's look over `p` (null: off the ground) with the Entrance tool, nothing held. Lights the mouth a press would carve,
 *  red where none fits. */
export function entranceCursor(p, e) {
    const a = ctx.area();
    if (!p || a.beyond(p.x, p.y)) {
        ctx.view.setSpots(null);
        return '';
    }
    if (nearestEntrance(a.entrances, p.x, p.y, ...(e.shiftKey ? [] : [2.5]))) {
        ctx.view.setSpots(null);
        return 'pointer';
    }
    const to = e.shiftKey ? null : planAt(p);
    if (!to) {
        ctx.view.setSpots(null);
        return e.shiftKey ? '' : 'not-allowed';
    }
    const { x, y, dir, width, height, floor } = to.entrance,
        ends = [-width / 2, width / 2].map(s => [x - Math.sin(dir) * s, y + Math.cos(dir) * s]);
    ctx.view.setSpots({ at: { ends, z: floor, height }, bad: !!to.refused });
    return to.refused ? 'not-allowed' : 'crosshair';
}

/** The Entrance tool's press on the ground at `p` (metres): adds a cave entrance there, or with Shift removes the nearest.
 *  `e` is the pointer event. */
export function entranceDown(e, p) {
    const a = ctx.area();
    if (e.shiftKey) {
        const hit = nearestEntrance(a.entrances, p.x, p.y);
        if (!hit) return;
        shown({ ...edit(a, { type: 'entranceRemove', id: hit.id, restore: true }), entrance: null, was: hit });
        saveSoon();
        return;
    }
    // A click on an entrance opens it: its fields then change it.
    const hit = nearestEntrance(a.entrances, p.x, p.y, 2.5);
    if (hit) {
        openEntrance(hit.id);
        return;
    }
    if (openId != null) closeEntrance();
    const planned = planAt(p);
    if (!planned) {
        say('In a cave, click the floor right beside a wall: the entrance is carved into that wall.');
        return;
    }
    const { entrance: ent, moved, refused, asked, f } = planned;
    ctx.view.setFitMarks(refused?.fits ?? []);
    if (refused) {
        say(refusal(refused.fits));
        return;
    }
    if (f.textures) ent.textures = f.textures;
    if (Number.isInteger(f.surface)) ent.surface = f.surface;
    // Its id is the counter's, which the edit moves past it (and undo leaves there), so the id is never given again.
    ent.id = a.entranceNextId;
    // The rock the panel picked, else rock that suits the slope: what's painted right behind the mouth.
    const ground = groundBehind(a, ent);
    ent.rock = (natural(f.kind) && f.rock) || rockFor(ctx.library.byId.get(ground)?.category, ground, id => ctx.library.byId.has(id));
    const r = edit(a, { type: 'entranceAdd', entrance: ent });
    shown(r);
    say(
        `Entrance ${ent.id} (${KINDS[ent.kind].label.toLowerCase()}): its door will be tagged ${a.doorTag(ent)}` +
            (moved > 0.05 ? ` (moved ${moved.toFixed(1)} m to sit inside one tile)` : '') +
            (asked ? `, ${ent.depth.toFixed(2).replace(/0$/, '')} m deep, not ${asked} m, to sit inside one tile` : '') +
            (ent.rock && !r.painted ? `. Its rock isn't painted: this area has 255 textures, the most it can.` : ''),
    );
    saveSoon();
}

/** The note when a cave can't be placed: it would cross a tile's edge, and where along the wall it fits (`fits`, plan's). */
export function refusal(fits) {
    const where = fits.map(({ s }) => `${Math.abs(s).toFixed(1)} m to the ${s > 0 ? 'left' : 'right'}`).join(' or ');
    return where
        ? `This cave would cross a tile's edge here. Along this wall it fits ${where} (marked green).`
        : "This cave would cross a tile's edge here, and nowhere within 12 m along this wall is it in one tile, even 2 m deep.";
}

/** The view after an entrance edit's result `r`. */
function shown(r) {
    const a = ctx.area();
    if (r.rect) ctx.view.markDirty(r.rect);
    if (r.objects) ctx.view.syncObjects();
    ctx.view.syncPalette();
    if (a.water.length) showWater(r.wet);
    // (a drawn fall runs over a cave's hood: again after a cave is cut or taken out)
    else if (a.curves.some(c => c.featureKind === 'waterfall')) ctx.view.updateFalls();
    ctx.view.updateEntrances();
    if (r.was) ctx.view.markEntrance(r.was);
    if (r.entrance) ctx.view.markEntrance(r.entrance);
    ctx.view.updateShade();
    showEntrances();
}

// --- The panel's fields: the next entrance's, or the open one's ---------------------------------------------------------

/** The open entrance's id, or null: the fields then set the next one placed. */
let openId = null;
/** The textures the fields hold, by part (empty: the kind's). */
let textures = {};
/** The rock a natural kind is cut in (a texture library id), or null: the hill's, picked where it is cut. */
let rock = null;
const clamp = (v, [lo, hi], d) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);

/** What the fields say: `{ kind, width, height, depth, closure, approach, dressing, textures, surface, rock }`. */
function fields() {
    const kind = KINDS[$('entKind').value] ? $('entKind').value : 'cave',
        d = KINDS[kind];
    const surface = $('entSurface').value;
    return {
        kind,
        width: clamp(+$('entWidth').value, RANGES.width, d.width ?? 4),
        height: clamp(+$('entHeight').value, RANGES.height, d.height),
        depth: clamp(+$('entDepth').value, RANGES.depth, d.depth),
        closure: CLOSURES.includes($('entClosure').value) ? $('entClosure').value : d.closure,
        approach: APPROACHES.includes($('entApproach').value) ? $('entApproach').value : d.approach,
        dressing: DRESSING.filter(x => $(`entDress-${x}`)?.checked),
        textures: Object.keys(textures).length ? { ...textures } : undefined,
        surface: surface === '' ? null : Number(surface),
        rock,
    };
}

/** Fills the fields from entrance (or kind preset) `e`. */
function fill(e) {
    const o = entranceOptions(e);
    $('entKind').value = o.kind;
    $('entWidth').value = String(e.width ?? KINDS[o.kind].width ?? 4);
    $('entHeight').value = String(o.height);
    $('entDepth').value = String(e.depth ?? KINDS[o.kind].depth);
    $('entClosure').value = o.closure;
    $('entApproach').value = o.approach;
    for (const x of DRESSING) if ($(`entDress-${x}`)) $(`entDress-${x}`).checked = o.dressing.includes(x);
    textures = { ...(e.textures ?? {}) };
    rock = e.rock ?? null;
    surfaceField(e.surface ?? null);
    textureRows();
    // (a cave's sizes for natural kinds only: a built one is cut to its door)
    $('entSizes').hidden = ['gate', 'adit', 'barrow', 'stairwell'].includes(o.kind);
}

/** Footsteps: the kind's first (empty: none of its own), then the game's walkable surfaces. */
function surfaceField(keep) {
    const select = $('entSurface'),
        kind = $('entKind').value;
    const rows = walkSurfaces();
    const label = r => rows.find(x => x.row === r)?.label ?? `row ${r}`;
    const own = KIND_SURFACE[kind];
    const list = rows.map(x => x.row);
    if (Number.isInteger(keep) && !list.includes(keep)) list.push(keep);
    select.replaceChildren(
        new Option(Number.isInteger(own) ? `Kind's (${label(own)})` : "Kind's (the floor's paint)", ''),
        ...list.map(r => new Option(label(r), String(r))),
    );
    select.value = Number.isInteger(keep) ? String(keep) : '';
}

/** A Textures row for each part the fields' entrance has: its swatch and name, a click opening the bridge's picker, × back to
 *  the kind's own; and a natural kind's Rock row first. */
function textureRows() {
    const box = $('entTextures');
    const f = { ...fields(), x: 0, y: 0 };
    const parts = partsOf(f);
    box.replaceChildren();
    box.hidden = !parts.length && !natural(f.kind);
    if (box.hidden) return;
    box.append(el('div', { className: 'bridge-textures-head', textContent: 'Textures' }));
    if (natural(f.kind)) box.append(rockRow());
    for (const [part, label, stock, words] of parts) {
        const own = stock ?? 'rock';
        const input = el('input', { type: 'hidden', value: textures[part] ?? '' });
        const img = el('img', { className: 'bridge-swatch', alt: '' });
        img.onerror = () => img.classList.add('missing');
        img.onload = () => img.classList.remove('missing');
        const name = el('span', { className: 'bridge-texture-name' });
        const pick = el(
            'button',
            { type: 'button', className: 'bridge-texture-pick', title: `The ${label.toLowerCase()}'s texture` },
            img,
            name,
        );
        const reset = el('button', {
            type: 'button',
            className: 'small bridge-texture-reset',
            textContent: '×',
            title: "Back to the kind's own",
        });
        const row = el('div', { className: 'bridge-texture' }, el('span', { textContent: label }), pick, reset, input);
        const show = () => {
            const v = input.value;
            img.src = v || stock ? swatch(v || stock, 64) : '';
            name.textContent = v || (stock ? `${stock} (kind's)` : "the hill's rock (kind's)");
            name.classList.toggle('own', !v);
            reset.hidden = !v;
        };
        show();
        input.addEventListener('change', () => {
            const v = input.value.trim().toLowerCase();
            if (v && /^[a-z0-9_]{1,16}$/.test(v)) textures[part] = v;
            else delete textures[part];
            show();
            changed();
        });
        pick.onclick = () => openPicker(row, input, [part, label, own, words, "kind's"]);
        reset.onclick = () => {
            input.value = '';
            input.dispatchEvent(new Event('change'));
        };
        box.append(row);
    }
}

/** The ground library's textures as the picker lists them: with nothing typed its rock and those whose names hold `words`. */
function libraryTextures(words) {
    const lib = ctx.library;
    return {
        find: async q => {
            const holds = (t, w) => t.name.toLowerCase().includes(w) || t.id.toLowerCase().includes(w);
            return lib.catalog
                .filter(t => (q ? holds(t, q) : t.category === 'Rock' || words.some(w => holds(t, w))))
                .map(t => ({ name: t.name, value: t.id, note: t.category }));
        },
        src: id => (lib.byId.has(id) ? lib.swatchUrl(id) : ''),
    };
}

/** The Rock row: the texture the cave's rock (its arch, cut walls and the rock round it) is painted, a click opening the
 *  library's textures; with no entrance open, × back to the hill's (picked where it is cut). */
function rockRow() {
    const lib = ctx.library;
    const input = el('input', { type: 'hidden', value: rock ?? '' });
    const img = el('img', { className: 'bridge-swatch', alt: '' });
    img.onerror = () => img.classList.add('missing');
    img.onload = () => img.classList.remove('missing');
    const name = el('span', { className: 'bridge-texture-name' });
    const pick = el(
        'button',
        { type: 'button', className: 'bridge-texture-pick', title: "The rock's texture: its arch, its cut walls and the rock round it" },
        img,
        name,
    );
    const reset = el('button', {
        type: 'button',
        className: 'small bridge-texture-reset',
        textContent: '×',
        title: "Back to the hill's: the rock that suits the ground it is cut into",
    });
    const row = el('div', { className: 'bridge-texture' }, el('span', { textContent: 'Rock' }), pick, reset, input);
    if (rock && lib.byId.has(rock)) img.src = lib.swatchUrl(rock);
    else img.removeAttribute('src');
    name.textContent = rock ? (lib.byId.get(rock)?.name ?? rock) : "the hill's";
    name.classList.toggle('own', !rock);
    // (an open entrance's rock is always one: it was picked when it was cut)
    reset.hidden = !rock || openId != null;
    input.addEventListener('change', () => {
        const v = input.value.trim();
        rock = v || null;
        textureRows();
        if (rock) changed();
    });
    pick.onclick = () =>
        openPicker(row, input, ['rock', 'Rock', null, ['rock', 'cliff', 'stone']], libraryTextures(['rock', 'cliff', 'stone']));
    reset.onclick = () => {
        input.value = '';
        input.dispatchEvent(new Event('change'));
    };
    return row;
}

/** A field changed: the open entrance takes it at once (one Ctrl+Z), else it is kept for the next. */
function changed() {
    if (openId == null) return;
    const a = ctx.area(),
        e = a.entrances.find(x => x.id === openId);
    if (!e) {
        closeEntrance();
        return;
    }
    const next = reshaped(a, e, fields());
    const r = edit(a, { type: 'entranceSet', id: openId, entrance: next });
    shown(r);
    if (next.rock !== e.rock && !r.painted) say(`Its rock isn't painted: this area has 255 textures, the most it can.`);
    saveSoon();
}

/** Opens entrance `id` in the panel: its fields then change it. */
export function openEntrance(id) {
    const e = ctx.area().entrances.find(x => x.id === id);
    if (!e) return;
    openId = id;
    fill(e);
    $('entranceOpen').hidden = false;
    $('entranceOpen').textContent = `Entrance ${id} is open: its fields change it. Escape closes it.`;
    $('entClose').hidden = false;
    say(`Entrance ${id} open: change its fields; each change is one Ctrl+Z.`);
}

/** Closes the open entrance: the fields set the next one again. */
export function closeEntrance() {
    openId = null;
    $('entranceOpen').hidden = true;
    $('entClose').hidden = true;
}

/** The open entrance's id, or null. */
export const openEntranceId = () => openId;

/** Escape closes the open entrance; returns whether it did. */
export function entranceKey(e) {
    if (e.key === 'Escape' && openId != null) {
        closeEntrance();
        return true;
    }
    return false;
}

/** Fills the panel's lists once: kinds, closures, approaches and dressing. */
function makeFields() {
    $('entKind').replaceChildren(...Object.entries(KINDS).map(([k, d]) => new Option(d.label, k)));
    const words = {
        open: 'Open and dark',
        wood: 'Wooden door',
        iron: 'Iron door',
        stone: 'Stone door',
        double: 'Great double door',
        portcullis: 'Portcullis',
        bars: 'Bars',
        rubble: 'Rubble (a gap to pass)',
        vines: 'Hanging vines',
        water: 'A waterfall',
    };
    $('entClosure').replaceChildren(...CLOSURES.map(c => new Option(words[c], c)));
    const ways = { level: 'Level', steps: 'Steps up', down: 'Stair down', spiral: 'Slope down a pit' };
    $('entApproach').replaceChildren(...APPROACHES.map(c => new Option(ways[c], c)));
    $('entDressing').replaceChildren(
        el('div', { className: 'bridge-textures-head', textContent: 'Dressing' }),
        ...DRESSING.map(x => {
            const box = el('input', { type: 'checkbox', id: `entDress-${x}` });
            box.onchange = () => {
                textureRows();
                changed();
            };
            return el('label', { className: 'check' }, box, ` ${x[0].toUpperCase()}${x.slice(1)}`);
        }),
    );
    // A kind sets its own options (and an open entrance takes them at once).
    $('entKind').onchange = () => {
        const kind = $('entKind').value,
            d = KINDS[kind];
        const keep = openId != null ? ctx.area().entrances.find(x => x.id === openId) : null;
        fill({ kind, width: d.width ?? keep?.width ?? +ctx.sizeIn.value, depth: d.depth, textures: {}, rock: keep ? keep.rock : rock });
        changed();
    };
    for (const id of ['entWidth', 'entHeight', 'entDepth', 'entClosure', 'entApproach', 'entSurface'])
        $(id).onchange = () => {
            if (id === 'entApproach' || id === 'entKind') textureRows();
            changed();
        };
    for (const b of $('entSizes').querySelectorAll('button')) {
        b.onclick = () => {
            const [w, h, d] = CAVE_SIZES[b.dataset.size];
            $('entWidth').value = String(w);
            $('entHeight').value = String(h);
            $('entDepth').value = String(d);
            changed();
        };
    }
    $('entClose').onclick = closeEntrance;
    fill({ kind: 'cave', width: Math.min(8, Math.max(2.5, +ctx.sizeIn.value || 4)) });
    // (the game's walkable surfaces come with the bridge kits' list)
    loadBridgeKits()?.then?.(() => surfaceField(fields().surface));
}

/** Gives the Entrance tool the editor. */
export function initEntranceTool(c) {
    ctx = c;
    makeFields();
}
