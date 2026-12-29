// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The Place tool: placeables found by a search and put down one at a time (baked into the tiles or as game objects), and the
// selected one moved, turned, sized or removed (G / R / S, the handles, the numbers in its panel).

import { ModelLibrary, PAGE, GROUPS, BUILDINGS, isBuilding } from './models.js';
import { Transformer } from './transform.js';
import { engine, NEEDS_ENGINE } from './api.js';
import { $, el, say } from './dom.js';
import { saveSoon } from './save.js';
import { groundUnder as groundUnderBase, keepPlaced, widesOf, outlineOf } from './footing.js';
import { patchAge, setTilt, setWalkTop } from './area.js';
import { agePanel } from './aged.js';
import { edit, editLive, widesFrom, padsShownBy } from './edits.js';
import { padShape, setLevel } from './pads.js';
import { recordChanges } from './commands.js';
import { keymap } from './keys.js';

/** What app.js gives this file (initPlace): `area()`, `tool()` and `view`. */
let ctx = null;

/** The placeables the engine found in the game (placeables.2da), and their models. */
export let models = null;
/** Moves, turns and sizes the selected object. */
export let transformer = null;
let placeModel = null;
/** Searches offered as buttons over the Place and Scatter panels' results. */
export const QUICK = ['rock', 'boulder', 'tree', 'bush', 'cactus', ...Object.keys(GROUPS), 'ruin', 'pillar', 'statue', 'fence', 'building'];

/** A source as the panels name it: the game's own files, the buildings cut from its tiles, or the hak's name. */
export const sourceName = source => (source === 'game' ? 'Game' : source === BUILDINGS ? 'Buildings' : source);

/** Search results as big swatches in `box`, a page at a time ("Show more" adds the next), each calling `pick(model)`; from
 *  `source` alone when one is given, the models in `first` first and those in `keep` whatever the search. `count` (an element) says how many match; `shown()` runs
 *  after each later page is in. */
export async function modelResults(box, query, pick, { source = '', count = null, shown = () => {}, first = null, keep = null } = {}) {
    await models.load();
    box.textContent = '';
    if (count) count.textContent = '';
    if (!models.list.length) {
        box.textContent = engine.up ? 'No placeables: the engine found none in the game.' : NEEDS_ENGINE;
        return;
    }
    // A group's chip: the plants measured first (once).
    if (GROUPS[query.trim().toLowerCase()]) await models.loadGroups();
    const several = models.sources().length > 1;
    const page = offset => {
        const { results, total } = models.search(query, { offset, source, first, keep });
        if (count)
            count.textContent = total ? `${total} found${total > PAGE ? `, ${Math.min(offset + results.length, total)} shown` : ''}` : '';
        if (!total) box.textContent = `Nothing matches “${query}”${source ? ` in ${sourceName(source)}` : ''}.`;
        for (const p of results) {
            const b = document.createElement('button');
            b.className = 'swatch';
            b.dataset.model = p.model;
            b.title = `${p.name} (${p.model}, ${sourceName(p.source ?? 'game')})`;
            b.append(el('img', { className: 'thumb', alt: '' }), el('span', { textContent: p.name }));
            // Where it comes from, when there is more than the game.
            if (several) b.append(el('small', { className: 'source', textContent: sourceName(p.source ?? 'game') }));
            b.onclick = () => pick(p.model);
            box.appendChild(b);
            models
                .thumbnail(p.model, () => b.isConnected)
                .then(url => {
                    if (url) b.querySelector('img').src = url;
                });
        }
        if (offset + results.length < total) {
            const more = el('button', {
                type: 'button',
                className: 'more',
                textContent: `Show more (${total - offset - results.length} left)`,
            });
            more.onclick = () => {
                more.remove();
                page(offset + results.length);
                shown();
            };
            box.appendChild(more);
        }
    };
    page(0);
}

/** Fills `select` with where the models come from (Anywhere, the game, each hak with its count), hidden when it is the game
 *  alone; keeps what was chosen. */
export function fillSources(select) {
    const list = models.sources();
    const was = select.value;
    select.replaceChildren(new Option('From anywhere', ''), ...list.map(s => new Option(`${sourceName(s.source)} (${s.count})`, s.source)));
    select.value = list.some(s => s.source === was) ? was : '';
    select.hidden = list.length < 2;
}

let placeShown = null;
/** Fills the Place panel with the placeables matching its search box (when empty: rocks, or every building), unless they already show. */
export async function showPlaceables() {
    const source = $('placeFrom').value;
    const query = $('placeSearch').value.trim() || (source === BUILDINGS ? 'building' : 'rock');
    if (placeShown?.query === query && placeShown.source === source) return;
    placeShown = { query, source };
    await modelResults($('placeResults'), query, selectPlaceable, {
        source,
        count: $('placeCount'),
        shown: () => selectPlaceable(placeModel),
    });
    fillSources($('placeFrom'));
    selectPlaceable(placeModel);
}
function selectPlaceable(model) {
    placeModel = model;
    for (const b of $('placeResults').children) b.classList.toggle('active', b.dataset.model === model);
}

let searchTimer = null;
/** Runs `fn` (a search) 250 ms after the last call: one timer for the Place and Scatter search boxes. */
export function searchSoon(fn) {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(fn, 250);
}
const showScale = () => {
    $('placeScaleOut').textContent = `${Math.round($('placeScale').value * 100)}%`;
};

/** Where object `o` sits: on the ground under it; an imported thing (a
 *  tree, a rock) on the ground at its middle, as the import stood it; an
 *  imported tile's cliffs and blocked ground (heights built in) where it is.
 *  Raised or sunk by its own height above the ground, `o.lift` (m). */
function settle(o, flat) {
    if (flat.fixed) return o.z;
    const ground = o.model.startsWith('@import:') ? ctx.area().groundAt(o.x, o.y) : groundUnder(o, flat);
    return o.lift ? Math.round((ground + o.lift) * 1000) / 1000 : ground;
}

/** Gives object `o` height `lift` above the ground (m, to the millimetre), left out at 0 so a save without one is as before. An
 *  imported tile, which keeps its own height (settle), moves by the change. */
export function setLift(o, lift) {
    const v = Math.round((Number.isFinite(lift) ? lift : 0) * 1000) / 1000;
    o.z += v - (o.lift ?? 0);
    if (v) o.lift = v;
    else delete o.lift;
}

/** The height object `o` (a copy where it is to go) stands at there, as Place settles one: for the Select tool's moves. */
export const footing = async o => settle(o, await models.shape(o.model));

/** Ground under object `o`: the lowest point under its base (footing.js), so it doesn't float on a slope or sink to its crown.
 *  Past the area's edge, the band's ground. */
export function groundUnder(o, flat) {
    return groundUnderBase(o, flat, (x, y) => ctx.area().groundAt(x, y));
}

/** What the editor says when a placeable is kept from the band. */
export const NO_PLACEABLE_PAST_EDGE =
    'A placeable stays inside the area: the game has no objects past its edge. Scenery can stand on the band there: choose Bake into terrain.';

/** Where object `o` may stand when asked for (x, y): baked scenery anywhere on the area or its band (keepPlaced), a placeable
 *  inside the area, saying so when it is held back. */
function keepIn(o, x, y) {
    const [kx, ky] = keepPlaced(ctx.area(), o, x, y);
    if ((kx !== x || ky !== y) && o.baked === false && ctx.area().beyond(x, y)) say(NO_PLACEABLE_PAST_EDGE);
    return [kx, ky];
}

/** Removes placed object `o` from the area (undoable), and deselects it. */
export function removeObject(o) {
    edit(ctx.area(), { type: 'remove', list: 'objects', ids: [o.id] });
    if (ctx.view.selected === o) selectObject(null);
    ctx.view.removeObjects(new Set([o]));
    saveSoon();
}

/** The place mode the panel shows: baked (true) or object (false). */
const placeBaked = () => $('placeMode').querySelector('.active')?.dataset.baked !== '0';
function showPlaceMode(baked) {
    for (const b of $('placeMode').children) b.classList.toggle('active', (b.dataset.baked === '1') === baked);
}

/** Shows the walkable top's settings: the surface only with the switch on, and both only for a baked object. */
function showWalkTop(on, surface, baked) {
    $('placeWalkTop').checked = on;
    $('placeWalkSurface').value = surface || 'stone';
    $('placeWalkTop').disabled = !baked;
    $('placeWalkSurface').hidden = !on || !baked;
}

/** The Place panel's levelling (pads.js): the selected object's, or what the next one placed gets; greyed for a model with no
 *  base to level under (`can` false). */
function showLevel(on, amount, can = true) {
    $('placeLevel').checked = on;
    $('placeLevel').disabled = !can;
    if (Number.isFinite(amount)) $('placeLevelAmount').value = String(Math.round(amount * 100));
    $('placeLevelOut').textContent = `${$('placeLevelAmount').value}%`;
    $('placeLevelRow').hidden = !on;
}

/** How level the panel asks for: 0 to 1. */
const levelAmount = () => +$('placeLevelAmount').value / 100;

/** Gives object `o` (of model `flat`) the panel's levelling, or takes it away when it is off or the model has no base. */
function levelling(o, flat, on = $('placeLevel').checked, amount = levelAmount()) {
    const shape = on ? padShape(flat) : null;
    setLevel(o, !!shape, amount, shape?.outline, shape?.door);
}

/** What the editor says when a building is asked for as a placeable. */
export const BUILDING_IS_BAKED = 'A building is always baked into the terrain: the game has no placeable of it.';

/** placeables.2da's row of a model (placeable mode's appearance); undefined when it has none. */
export const appearanceOf = model => models.list?.find(p => p.model === model)?.row ?? undefined;

/** Selects placed object `o` (null: none): its handles, its panel and the keys it takes on the status line. */
export function selectObject(o) {
    ctx.view.select(o);
    transformer.show(o);
    showObjectPanel(o);
    if (o) {
        $('placeScale').value = o.scale;
        showScale();
        showPlaceMode(o.baked !== false);
        age.show(o.age);
        showAges(o.baked !== false, models.loadedFlat(o.model)?.fixed);
        $('placeSolid').checked = o.solid !== false;
        showWalkTop(!!o.walkTop, o.walkSurface, o.baked !== false);
        showLevel(!!o.level, o.level?.amount, !!padShape(models.loadedFlat(o.model)));
        say(
            `${isBuilding(o.model) ? models.nameOf(o.model) : o.model} (${o.baked === false ? `placeable, tag ${ctx.area().name}_p${o.id}` : 'baked'}): drag to move · ${keymap.label('selected.move')} move · ${keymap.label('selected.rotate')} turn · ${keymap.label('selected.scale')} size · ${keymap.label('selected.lift')} height (or the handles) · ${keymap.label('selected.left')}/${keymap.label('selected.right')} turn 15° · ${keymap.label('selected.delete')} removes · Esc deselects`,
        );
    } else {
        say('');
    }
}

/** The Place tool's press on the ground at `p` (metres): selects the object under the pointer (Shift: removes it), or places
 *  the chosen model. Resolves to what placeDrag() needs, or null when there is nothing to drag. `e` is the pointer event. */
export async function placeDown(e, p) {
    // On an object: Shift removes it, else select it and drag to move it.
    const hit = ctx.view.pickObject(e.clientX, e.clientY);
    if (hit && e.shiftKey) {
        removeObject(hit);
        return null;
    }
    if (hit) {
        // Its undo step is taken when the drag first moves it: a click that only selects it makes none.
        selectObject(hit);
        return { object: hit, flat: await models.shape(hit.model), from: p, move: { dx: hit.x - p.x, dy: hit.y - p.y } };
    }
    if (e.shiftKey) {
        let best = null,
            bd = 2.5;
        for (const o of ctx.area().objects) {
            if (!ctx.view.objectVisible(o)) continue;
            const d = Math.hypot(o.x - p.x, o.y - p.y);
            if (d < bd) {
                best = o;
                bd = d;
            }
        }
        if (best) removeObject(best);
        return null;
    }
    if (!placeModel) {
        say('Pick a placeable in the panel first.');
        return null;
    }
    const baked = placeBaked() || isBuilding(placeModel);
    if (!baked && ctx.area().beyond(p.x, p.y)) {
        say(NO_PLACEABLE_PAST_EDGE);
        return null;
    }
    let flat;
    try {
        flat = await models.flat(placeModel);
    } catch {
        say(`${placeModel} can't be read.`);
        return null;
    }
    const o = {
        id: ctx.area().nextObjectId,
        model: placeModel,
        appearance: appearanceOf(placeModel),
        x: p.x,
        y: p.y,
        z: 0,
        bearing: $('placeRandom').checked ? Math.random() * Math.PI * 2 : 0,
        scale: +$('placeScale').value,
        solid: $('placeSolid').checked,
        baked,
    };
    if (o.baked) patchAge(o, age.value());
    if (o.baked) setWalkTop(o, $('placeWalkTop').checked, $('placeWalkSurface').value);
    o.z = groundUnder(o, flat);
    levelling(o, flat);
    // (a drag that turns it is part of the same edit)
    const live = editLive(ctx.area(), { type: 'add', list: 'objects', values: [o] }),
        object = live.result.added[0];
    // Not selected: the panel's settings are for the next one (selecting it
    // made changing them change this one instead). Click it to edit it.
    selectObject(null);
    ctx.view.addObject(object);
    if (!placeBaked() && baked) say(BUILDING_IS_BAKED);
    saveSoon();
    return { object, flat, from: p, live };
}

/** Dragging a new object turns it (towards the pointer); dragging a selected one moves it, kept on the ground. `s` is what
 *  placeDown() gave. */
export function placeDrag(e, s) {
    const p = ctx.view.pick(e.clientX, e.clientY);
    if (!p) return;
    const o = { ...s.object };
    if (s.move) {
        if (!s.live && Math.hypot(p.x - s.from.x, p.y - s.from.y) < 0.05) return;
        [o.x, o.y] = keepIn(o, p.x + s.move.dx, p.y + s.move.dy);
    } else {
        if (Math.hypot(p.x - s.from.x, p.y - s.from.y) < 0.3) return;
        o.bearing = Math.atan2(p.y - s.from.y, p.x - s.from.x);
    }
    o.z = settle(o, s.flat);
    const cmd = s.move ? placing(o, ['x', 'y', 'z']) : { type: 'add', list: 'objects', values: [o] };
    // A move's edit (and undo step) is taken when the drag first moves it: a click that only selects it makes none.
    if (s.live?.open) s.live.update(cmd);
    else if (s.move) s.live = editLive(ctx.area(), cmd);
    ctx.view.moveObject(s.object);
}

/** The edit that gives placed object `o`'s record (of the same id) `o`'s `fields`; one `o` hasn't (a `lift` of 0) is taken off. */
export const placing = (o, fields) => ({
    type: 'set',
    changes: fields.map(f =>
        o[f] === undefined ? { path: ['objects', { id: o.id }, f] } : { path: ['objects', { id: o.id }, f], value: o[f] },
    ),
});

/** The size slider's edit while it is dragged: one undo step for the drag. */
let sizing = null;

/** Changes the selected object with `change(o)` (on a copy: undoable), then settles it on the ground and saves. False when
 *  nothing is selected. `drag`: part of the slider's drag (one edit, until the slider's `change` ends it). */
export async function changeSelected(change, drag = false) {
    const o = ctx.view.selected;
    if (!o) return false;
    const next = structuredClone(o);
    change(next);
    next.z = settle(next, await models.shape(next.model));
    // (another area, or the object gone, while its model was read)
    if (!ctx.area().objects.includes(o)) return false;
    const path = ['objects', { id: o.id }];
    // (the pad it has laid is the edit's to settle, pads.js: never part of the change)
    const unpadded = (from, to) => {
        if (from.levelled === undefined) delete to.levelled;
        else to.levelled = from.levelled;
        return to;
    };
    // (a drag's edit is from the object as the drag found it: each step of the drag makes it again)
    if (drag && sizing?.open && sizing.from.id === o.id)
        sizing.update({ type: 'set', changes: recordChanges(path, sizing.from, unpadded(sizing.from, next)) });
    else if (drag) {
        const from = structuredClone(o);
        sizing = editLive(ctx.area(), { type: 'set', changes: recordChanges(path, o, next) });
        sizing.from = from;
    } else edit(ctx.area(), { type: 'set', changes: recordChanges(path, o, unpadded(o, next)) });
    ctx.view.moveObject(o);
    saveSoon();
    return true;
}

// --- Moving, turning, sizing and raising the selected placeable (G / R / S / H, handles, numbers) --------------------

/** The Place panel's age controls (aged.js): the selected object's, or what the next one placed gets. */
let age = null;
/** Greys them for what can't age: a placeable (the game draws its own model) and an import's fixed part. */
const showAges = (baked, fixed) => age.enable(baked && !fixed, 'Only what is baked into the terrain ages');

/** The selected object's numbers in the Place panel (or hides them). */
function showObjectPanel(o) {
    $('objPanel').hidden = !o;
    // (beside what it ages: the selected one's numbers, or how the next one is placed)
    $(o ? 'objAge' : 'nextAge').append($('placeAge'));
    if (!o) return;
    $('objX').value = o.x.toFixed(2);
    $('objY').value = o.y.toFixed(2);
    $('objAngle').value = (((((o.bearing * 180) / Math.PI) % 360) + 360) % 360).toFixed(1);
    $('objScale').value = o.scale.toFixed(2);
    $('objLift').value = (o.lift ?? 0).toFixed(2);
    // (an import's tile part has no foot to tilt about)
    const fixed = !!models.loadedFlat(o.model)?.fixed;
    for (const [id, k] of [
        ['objPitch', 'pitch'],
        ['objRoll', 'roll'],
    ]) {
        $(id).value = String(Math.round((((o[k] ?? 0) * 180) / Math.PI) * 10) / 10);
        $(id).disabled = fixed;
    }
}

/** Sets up the Place panel. */
export function initPlace(c) {
    ctx = c;
    models = new ModelLibrary();
    transformer = new Transformer({
        view: ctx.view,
        area: () => ctx.area(),
        flat: o => models.shape(o.model),
        settle: (o, flat) => settle(o, flat),
        keep: keepIn,
        command: o => placing(o, ['x', 'y', 'z', 'bearing', 'scale', 'lift']),
        lift: setLift,
        say,
        changed: (o, final) => {
            showObjectPanel(o);
            if (final) {
                ctx.area().objects.includes(o) && saveSoon();
            }
        },
    });
    ctx.view.models = models;
    // (from the models the view has in: it draws every object, so each one's is in by the time a brush reaches it)
    widesFrom((a, box, skip) =>
        widesOf(
            a,
            m => {
                const f = models.loadedFlat(m);
                return f ? outlineOf(f) : null;
            },
            box,
            skip,
        ),
    );
    for (const q of QUICK) {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = q;
        b.onclick = () => {
            $('placeSearch').value = q;
            showPlaceables();
        };
        $('placeChips').appendChild(b);
    }
    $('placeSearch').oninput = () => searchSoon(showPlaceables);
    $('placeFrom').onchange = showPlaceables;
    // The selected object takes the size too: one undo step for a drag of the slider (each input event took one, and 40 of
    // them pushed every earlier step out of the history). `change` ends the drag (or one key press).
    $('placeScale').oninput = () => {
        showScale();
        if (ctx.view.selected && ctx.tool() === 'place') {
            changeSelected(o => {
                o.scale = +$('placeScale').value;
            }, true);
        }
    };
    $('placeScale').onchange = () => sizing?.end();
    showScale();
    for (const b of $('placeMode').children) {
        b.onclick = () => {
            const sel = ctx.view.selected;
            if (sel && b.dataset.baked !== '1' && isBuilding(sel.model)) {
                say(BUILDING_IS_BAKED);
                return;
            }
            if (sel && b.dataset.baked !== '1' && ctx.area().beyond(sel.x, sel.y)) {
                say(NO_PLACEABLE_PAST_EDGE);
                return;
            }
            showPlaceMode(b.dataset.baked === '1');
            showAges(b.dataset.baked === '1');
            showWalkTop($('placeWalkTop').checked, $('placeWalkSurface').value, b.dataset.baked === '1');
            // The selected object takes the mode too (a placeable has no walkable top: its own walkmesh blocks).
            if (sel)
                changeSelected(o => {
                    o.baked = b.dataset.baked === '1';
                    if (!o.baked) setWalkTop(o, false);
                    if (!o.baked) delete o.age;
                }).then(() => ctx.view.select(ctx.view.selected));
        };
    }

    $('placeSolid').onchange = () => {
        if (ctx.view.selected && ctx.tool() === 'place')
            changeSelected(o => {
                o.solid = $('placeSolid').checked;
            });
    };
    const walkTopChanged = () => {
        showWalkTop($('placeWalkTop').checked, $('placeWalkSurface').value, placeBaked());
        if (ctx.view.selected && ctx.tool() === 'place')
            changeSelected(o => setWalkTop(o, $('placeWalkTop').checked, $('placeWalkSurface').value));
    };
    $('placeWalkTop').onchange = walkTopChanged;
    // Levelling: the selected object's (its slider's drag one undo step, as the size's), else the next one's.
    $('placeLevel').onchange = async () => {
        showLevel($('placeLevel').checked);
        const o = ctx.view.selected;
        if (!o || ctx.tool() !== 'place') return;
        const flat = await models.shape(o.model).catch(() => null);
        if ($('placeLevel').checked && !padShape(flat)) {
            say(`${models.nameOf(o.model)} has no base to level the ground under.`);
            showLevel(false, undefined, false);
            return;
        }
        changeSelected(next => levelling(next, flat));
    };
    $('placeLevelAmount').oninput = () => {
        showLevel($('placeLevel').checked);
        const o = ctx.view.selected;
        if (o?.level && ctx.tool() === 'place')
            changeSelected(next => {
                next.level.amount = levelAmount();
            }, true);
    };
    $('placeLevelAmount').onchange = () => sizing?.end();
    showLevel(false);
    // (an edit that levels the ground under an object, or gives it back, redraws it: the tools redraw only the object)
    padsShownBy((a, r) => {
        if (a !== ctx.area()) return;
        ctx.view.markDirty?.(r.rect);
        if (r.wet) {
            ctx.view.updateWater?.();
            ctx.view.markDirty?.(r.wet, false);
        }
        if (r.objects?.length) ctx.view.syncObjects?.();
    });
    $('placeWalkSurface').onchange = walkTopChanged;
    $('objX').onchange = () =>
        changeSelected(o => {
            [o.x] = keepIn(o, +$('objX').value, o.y);
        }).then(() => showObjectPanel(ctx.view.selected));
    $('objY').onchange = () =>
        changeSelected(o => {
            [, o.y] = keepIn(o, o.x, +$('objY').value);
        }).then(() => showObjectPanel(ctx.view.selected));
    $('objAngle').onchange = () =>
        changeSelected(o => {
            o.bearing = (+$('objAngle').value * Math.PI) / 180;
        }).then(() => showObjectPanel(ctx.view.selected));
    $('objLift').onchange = () => changeSelected(o => setLift(o, +$('objLift').value)).then(() => showObjectPanel(ctx.view.selected));
    const tilt = () => {
        const [pitch, roll] = ['objPitch', 'objRoll'].map(id => (Math.min(180, Math.max(-180, +$(id).value || 0)) * Math.PI) / 180);
        changeSelected(o => setTilt(o, pitch, roll)).then(() => showObjectPanel(ctx.view.selected));
    };
    const ageOne = async (set, sliding) => {
        if (ctx.view.selected && ctx.tool() === 'place') await changeSelected(o => patchAge(o, set), sliding);
        else if (!sliding && sizing?.open) sizing.end();
    };
    // (a slider's drag is one edit, as the size's is: `change` ends it)
    age = agePanel($('placeAge'), 'place', async (set, sliding) => {
        const [k] = Object.keys(set),
            slides = k in { wear: 0, moss: 0, ivy: 0 };
        await ageOne(set, slides);
        if (slides && !sliding) sizing?.end();
    });
    $('objPitch').onchange = tilt;
    $('objRoll').onchange = tilt;
    $('objScale').onchange = () =>
        changeSelected(o => {
            o.scale = Math.min(5, Math.max(0.1, +$('objScale').value || 1));
        }).then(() => {
            showObjectPanel(ctx.view.selected);
            if (ctx.view.selected) {
                $('placeScale').value = ctx.view.selected.scale;
                showScale();
            }
        });
}
