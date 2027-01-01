// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The World page (world.html): a module's areas on a map, what is wrong with its exits, and the way into the Landscaper. What one
// arranges here is kept in the module's world file (the engine's docs/DESIGN-world.md); the module is never written.

import { api, failure } from '../api.js';
import { $, el, store } from '../dom.js';
import { Atlas, isFault, MODES, modeOf } from './atlas.js';
import { AreaMap } from './areamap.js';
import { Arrive, exitName } from './arrive.js';
import { Details } from './details.js';
import { edited, joined, parted } from './edits.js';
import { List } from './list.js';
import { Make } from './make.js';
import { Pictures } from './pictures.js';
import { Routes } from './routes.js';
import { Scene } from './scene.js';
import { WorldMap } from './worldmap.js';

const CHOSEN = 'landscaper.world.module';
const ROUTES = 'landscaper.world.routes';
const SLOW_MS = 2500;
const SAID_MS = 7000;
const LARGE = 300; // areas; a module with more, and pins, opens on the world map
const DRAG = 5; // pixels before a press is a drag
const TILE = 10;

/** What the page's parts share: what is open, chosen and shown, and how to change it. */
const page = {
    /** The module's world (atlas.js); null until it is read. */
    atlas: null,
    /** @type {Pictures} */
    pictures: null,
    /** The area chosen (its resref), the exit of it chosen (`{ area, at }`), or the route on the world map. */
    selected: null,
    exit: null,
    trip: null,
    /** `areas` or `world`. */
    view: 'areas',
    /** The region shown (an id, '' for areas in none), or null for all. */
    region: null,
    arranging: false,
    /** Which of the ways only scripts make are drawn. */
    modes: { ship: true, portal: true, foot: false },
    /** Whether the press that ended was a drag, so no click. */
    moved: false,
    within: r => page.region === null || page.atlas.region(r) === page.region,
    pick,
    pickTrip,
    edit,
    lead,
    askArea,
    askSpot,
    setView,
    tell,
    modules: listModules,
};
const map = $('map');
page.map = new AreaMap(page, map, $('ways'));
page.world = new WorldMap(page, $('worldLines'));
const list = new List(page);
const details = new Details(page);
const scene = new Scene(page);
page.arrive = new Arrive(page, scene);
page.routes = new Routes(page, scene);
new Make(page);

/** What the person was asked to click: `{ area(r) }` or `{ spot(pin) }`; null while nothing is. */
let asked = null;
/** The world files before each change, to undo to, and those undone. */
const past = [];
const undone = [];
let opening = 0;
let due = 0;

const shownMap = () => (page.view === 'world' ? page.world : page.map);

/** Draws the map in the next frame. */
function redraw() {
    if (due) return;
    due = requestAnimationFrame(() => {
        due = 0;
        if (page.atlas) shownMap().draw();
    });
}

// ---- choosing

/** Chooses area `r`: `go` brings it into view, `exit` marks one of its exits. */
function pick(r, { go = false, exit = null } = {}) {
    if (asked?.area) {
        const { area } = asked;
        stopAsking();
        return area(r);
    }
    if (!page.within(r)) setRegion(page.atlas.region(r));
    Object.assign(page, { selected: r, trip: null, exit });
    const home = page.map.home(r);
    if (go && page.view === 'areas' && home) page.map.show(home, home === r ? exit?.at : undefined);
    if (go && page.view === 'world') page.world.show(r);
    if (list.tab === 'problems') list.draw();
    list.mark();
    details.draw();
    redraw();
    address();
}

function pickTrip(q) {
    Object.assign(page, { selected: null, exit: null, trip: q });
    list.mark();
    details.draw();
    redraw();
    address();
}

/** Keeps the module and area in the address, for a reload or a link. */
function address() {
    const at = [page.atlas.module, page.selected].filter(Boolean).map(encodeURIComponent).join('/');
    history.replaceState(null, '', `${location.pathname}${location.search}#${at}`);
}

function setView(view) {
    page.view = view;
    $('world').hidden = view !== 'world';
    for (const [id, own] of [
        ['viewAreas', 'areas'],
        ['viewWorld', 'world'],
    ])
        $(id).setAttribute('aria-pressed', view === own);
    if (view === 'world' && !page.world.fitted) page.world.fit();
    key();
    details.draw();
    redraw();
}

function setRegion(region) {
    page.region = region;
    $('region').value = region ?? 'all';
    page.trip = null;
    if (page.selected && !page.within(page.selected)) Object.assign(page, { selected: null, exit: null });
    page.world.fitted = false;
    page.map.build();
    page.world.build();
    page.map.fit();
    if (page.view === 'world') page.world.fit();
    key();
    list.draw();
    details.draw();
    redraw();
}

let hush = 0;
/** Says `text` over the map for a while. */
function tell(text) {
    clearTimeout(hush);
    $('say').textContent = text;
    $('say').hidden = false;
    hush = setTimeout(() => {
        $('say').hidden = !asked;
    }, SAID_MS);
}

/** Asks for a click on an area, on the map or in the list, and gives it to `then`. */
function askArea(text, then) {
    ask(text, { area: then });
}

/** Asks for a click on the world map, and gives the pin there to `then`. */
function askSpot(text, then) {
    ask(text, { spot: then });
}

function ask(text, what) {
    clearTimeout(hush);
    asked = what;
    map.classList.add('asking');
    const cancel = el('button', { type: 'button', textContent: 'Cancel', onclick: stopAsking });
    $('say').replaceChildren(text, ' ', cancel);
    $('say').hidden = false;
}

function stopAsking() {
    asked = null;
    map.classList.remove('asking');
    $('say').hidden = true;
}

// ---- the world file

/** Makes `change` (edits.js) in the world file and keeps it; whether it was kept. `r`: the area it was made from, which stays where it is
 *  on the screen. */
async function edit(change, r) {
    const before = page.atlas.file;
    if (await save(edited(before, change), r)) {
        past.push(before);
        undone.length = 0;
        controls();
        return true;
    }
    return false;
}

/** Asks for the area exit `e` of area `a` should lead to, then for the spot there. */
function lead(a, e) {
    askArea(`Click the area ${exitName(e)} in ${page.atlas.name(a)} should lead to, on the map or in the list.`, b =>
        page.arrive.open(a, e, b),
    );
}

async function step(from, to) {
    if (!from.length) return;
    const before = page.atlas.file;
    if (await save(edited(from.at(-1), {}), page.selected)) {
        from.pop();
        to.push(before);
        controls();
    }
}

let saving = false;

/** Whether `file` was kept as the world file; the page shows what the engine answers. */
async function save(file, r) {
    if (saving) return false;
    saving = true;
    const { atlas } = page;
    const query = new URLSearchParams({ module: atlas.module, base: atlas.version });
    const res = await api(`/api/world?${query}`, { method: 'PUT', body: JSON.stringify(file) });
    saving = false;
    if (page.atlas !== atlas) return false;
    if (res.ok) {
        take(await res.json(), r);
        return true;
    }
    const why = await failure(res);
    // (Another tab or program saved: what it saved is shown, and nothing before that can be undone to.)
    if (res.status === 409) {
        const now = await api(`/api/world?module=${encodeURIComponent(atlas.module)}`);
        if (now.ok && page.atlas === atlas) {
            past.length = undone.length = 0;
            take(await now.json(), r);
        }
        tell('The world file was changed elsewhere since this page read it. The page shows it as it is now: do that again.');
        return false;
    }
    take(null, r);
    tell(`Not kept: ${why}`);
    return false;
}

/** Shows `answer` as the world (null: the one there is, as it was), with area `r` where it was on the screen. */
function take(answer, r) {
    const was = r in page.map.pos ? page.map.pixel(page.map.pos[r]) : null;
    if (answer) page.atlas = new Atlas(answer);
    page.trip = null;
    page.map.build();
    page.world.build();
    if (was && r in page.map.pos) {
        const now = page.map.pixel(page.map.pos[r]);
        page.map.x += was[0] - now[0];
        page.map.y += was[1] - now[1];
    }
    regions();
    controls();
    key();
    list.draw();
    list.mark();
    details.draw();
    redraw();
}

function controls() {
    const { arranging } = page;
    $('arrange').setAttribute('aria-pressed', arranging);
    map.classList.toggle('arranging', arranging);
    for (const [id, files] of [
        ['undo', past],
        ['redo', undone],
    ]) {
        $(id).hidden = !arranging && !past.length && !undone.length;
        $(id).disabled = !files.length;
    }
    $('views').hidden = !page.atlas.pinned && !arranging;
    if ($('views').hidden && page.view === 'world') setView('areas');
}

$('arrange').onclick = () => {
    page.arranging = !page.arranging;
    if (!page.arranging) stopAsking();
    else {
        const how =
            page.view === 'world'
                ? 'Drag a pin to move it.'
                : 'Drag an area beside another to join them. Hold Shift to bring what is joined to it. Arrow keys move the chosen one a tile.';
        tell(`${how} The module itself is never changed.`);
    }
    controls();
    details.draw();
    redraw();
};
$('undo').onclick = () => step(past, undone);
$('redo').onclick = () => step(undone, past);

/** Keeps where what was dragged lies now. */
function drop({ areas, near, spots }) {
    Object.assign(page, { selected: areas[0], exit: null });
    address();
    const change = near ? joined(page.atlas, areas, near, spots) : parted(page.atlas, areas);
    if (change) return edit(change, areas[0]);
    take(null, areas[0]);
    tell('Drop it beside another area to join them. On its own it has no spot to keep.');
}

// ---- moving about

let press = null;
map.onpointerdown = e => {
    if (e.button || !page.atlas || e.target.closest('.bar, #say')) return;
    const shown = shownMap();
    press = { x: e.clientX, y: e.clientY, shown, from: [shown.x, shown.y] };
    page.moved = false;
    if (!page.arranging || asked) return;
    const area = page.view === 'areas' && e.target.closest('.area');
    if (area) press.lift = () => page.map.lift(area.dataset.area, e.shiftKey);
    else if (e.target.spot) press.spot = { spot: e.target.spot, xy: e.target.spot.xy };
};
addEventListener('pointermove', e => {
    if (!press) return;
    const [x, y] = [e.clientX - press.x, e.clientY - press.y];
    if (!page.moved && Math.hypot(x, y) < DRAG) return;
    if (!page.moved) {
        press.lift?.();
        // (what was said may cover where it goes)
        if (!asked) $('say').hidden = true;
    }
    page.moved = true;
    const { shown, spot } = press;
    if (page.map.held) page.map.carry(x, y);
    else if (spot) spot.spot.xy = [spot.xy[0] + x / shown.k, spot.xy[1] + y / shown.k];
    else {
        map.classList.add('held');
        shown.x = press.from[0] + x;
        shown.y = press.from[1] + y;
    }
    redraw();
});
for (const type of ['pointerup', 'pointercancel']) {
    addEventListener(type, e => {
        const ended = press;
        press = null;
        map.classList.remove('held');
        if (!ended) return;
        const dropped = type === 'pointerup';
        if (page.map.held) {
            const held = page.map.release();
            if (dropped) drop(held);
            else take(null, held.areas[0]);
        } else if (ended.spot && page.moved) {
            const { spot, xy } = ended.spot;
            const areas = spot.areas.filter(r => page.atlas.ownPin(r));
            if (dropped && !areas.includes(page.selected)) Object.assign(page, { selected: areas[0], exit: null });
            if (dropped) edit({ areas: Object.fromEntries(areas.map(r => [r, { pin: page.world.pinAt(spot.xy) }])) }, areas[0]);
            else spot.xy = xy;
        } else if (dropped && !page.moved && asked?.spot && page.view === 'world') {
            const box = map.getBoundingClientRect();
            const { spot } = asked;
            stopAsking();
            // (No click on a pin that was there.)
            page.moved = true;
            spot(page.world.pinAt(page.world.under(e.clientX - box.left, e.clientY - box.top)));
        }
        redraw();
    });
}
map.addEventListener(
    'wheel',
    e => {
        if (!page.atlas) return;
        e.preventDefault();
        const box = map.getBoundingClientRect();
        shownMap().zoom(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX - box.left, e.clientY - box.top);
        redraw();
    },
    { passive: false },
);
const zoom = f => {
    if (!page.atlas) return;
    shownMap().zoom(f, map.clientWidth / 2, map.clientHeight / 2);
    redraw();
};
$('zoomIn').onclick = () => zoom(1.35);
$('zoomOut').onclick = () => zoom(1 / 1.35);
$('fit').onclick = () => {
    if (!page.atlas) return;
    shownMap().fit();
    redraw();
};
$('viewAreas').onclick = () => {
    setView('areas');
    const home = page.selected && page.map.home(page.selected);
    if (home) page.map.show(home);
};
$('viewWorld').onclick = () => {
    setView('world');
    if (page.selected) page.world.show(page.selected);
};
new ResizeObserver(redraw).observe(map);

/** The arrow keys on the map: the chosen area a tile over while arranging (Shift: with what is joined to it), else the view. */
map.onkeydown = e => {
    const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
    if (!by || !page.atlas || e.target !== map) return;
    e.preventDefault();
    const { atlas, selected } = page;
    if (!page.arranging || page.view === 'world') {
        const shown = shownMap();
        shown.x -= by[0] * 60;
        shown.y += by[1] * 60;
        return redraw();
    }
    const group = selected && atlas.group(selected);
    const near = group?.areas.find(r => r !== selected);
    if (!near) return tell('Choose an area that lies beside another first.');
    const spot = [0, 1].map(i => atlas.at[selected][i] - atlas.at[near][i] + by[i] * TILE);
    edit(joined(atlas, [selected], near, { [selected]: spot }), near);
};
addEventListener('keydown', e => {
    if (e.key === 'Escape' && asked) stopAsking();
    if (!page.atlas || !(e.ctrlKey || e.metaKey) || document.querySelector('dialog[open]') || e.target.closest('input')) return;
    const k = e.key.toLowerCase();
    if (k !== 'z' && k !== 'y') return;
    e.preventDefault();
    if (k === 'y' || e.shiftKey) step(undone, past);
    else step(past, undone);
});

// ---- what is shown

function regions() {
    const { atlas } = page;
    const count = new Map();
    for (const r in atlas.areas) count.set(atlas.region(r), (count.get(atlas.region(r)) ?? 0) + 1);
    const ids = [...count.keys()].filter(Boolean).sort((a, b) => count.get(b) - count.get(a));
    $('regionBox').hidden = !ids.length;
    if (page.region !== null && !count.has(page.region)) page.region = null;
    const option = (value, text) => el('option', { value, textContent: text });
    const none = count.get('') && ids.length ? [option('', `No region (${count.get('')})`)] : [];
    $('region').replaceChildren(option('all', 'All'), ...ids.map(id => option(id, `${atlas.regionName(id)} (${count.get(id)})`)), ...none);
    $('region').value = page.region ?? 'all';
}
$('region').onchange = () => setRegion($('region').value === 'all' ? null : $('region').value);

/** The key under the map, with a switch for each kind of route the module has. */
function key() {
    const { atlas, view, within, modes } = page;
    const count = Object.fromEntries(Object.keys(MODES).map(m => [m, new Set()]));
    for (const w of atlas.ways) if (w.by && (within(w.from) || within(w.to))) count[modeOf(w.kind)].add([w.from, w.to].sort().join());
    const switches = Object.keys(MODES)
        .filter(m => count[m].size)
        .map(m => {
            const b = el('button', { type: 'button' }, el('i', { className: m }), `${MODES[m].name} (${count[m].size})`);
            b.setAttribute('aria-pressed', modes[m]);
            b.onclick = () => {
                modes[m] = !modes[m];
                store.set(ROUTES, JSON.stringify(modes));
                b.setAttribute('aria-pressed', modes[m]);
                redraw();
            };
            return b;
        });
    const dots = [
        ['way', 'Way to another area'],
        ['in', 'Way inside'],
        ['bad', 'Broken'],
        ...([...atlas.changes, ...atlas.routes].some(c => !c.stale) ? [['changed', 'Changed here, not in the module yet']] : []),
    ].map(([kind, text]) => el('span', {}, el('i', { className: kind }), text));
    $('key').replaceChildren(...(view === 'world' ? [] : dots), ...switches);
    $('key').hidden = !$('key').childElementCount;
}

/** Opens module `name`, at area `r` when it has it. */
async function open(name, r) {
    const mine = ++opening;
    stopAsking();
    page.pictures?.close();
    $('drawing').textContent = '';
    Object.assign(page, { atlas: null, selected: null, exit: null, trip: null, region: null, arranging: false });
    past.length = undone.length = 0;
    $('world').hidden = true;
    $('app').classList.add('reading');
    $('message').textContent = 'Reading the module…';
    $('makeOpen').disabled = true;
    const slow = setTimeout(() => {
        $('message').textContent = 'Reading the module. A large one takes up to half a minute the first time.';
    }, SLOW_MS);
    const res = await api(`/api/world?module=${encodeURIComponent(name)}`);
    clearTimeout(slow);
    if (mine !== opening) return;
    if (!res.ok) {
        $('message').textContent = `${name} can't be read: ${await failure(res)}`;
        return;
    }
    const atlas = new Atlas(await res.json());
    page.atlas = atlas;
    page.pictures = new Pictures(
        name,
        (r, size) =>
            (page.view === 'areas' && page.map.pictureSize(r) === size) ||
            (r === page.selected && size === 'medium') ||
            (r === scene.area && size === 'large'),
        left => {
            $('drawing').textContent = left > 1 ? `Drawing ${left} pictures, once for each area` : '';
            details.picture();
            scene.picture();
            redraw();
        },
    );
    $('app').classList.remove('reading');
    $('makeOpen').disabled = false;
    const count = Object.keys(atlas.areas).length;
    const faults = atlas.findings.filter(isFault).length;
    $('sum').textContent = `${count.toLocaleString('en')} areas${faults ? `, ${faults} ${faults === 1 ? 'problem' : 'problems'}` : ''}`;
    regions();
    page.map.build();
    page.world.build();
    page.world.fitted = false;
    page.map.fit();
    controls();
    setView(count > LARGE && atlas.pinned ? 'world' : 'areas');
    list.draw();
    if (r in atlas.areas) pick(r, { go: true });
    else address();
}

/** Lists the modules on this machine to choose from, with the one chosen kept: them, or null when they can't be read. */
async function listModules() {
    const res = await api('/api/world/modules');
    if (!res.ok) {
        if (!page.atlas) $('message').textContent = await failure(res);
        return null;
    }
    const modules = await res.json();
    const from = { checkout: "The module's source folder", modules: 'Your modules', game: "The game's own" };
    const groups = Map.groupBy(modules, m => m.from);
    const chosen = $('module').value;
    const all = [...groups].map(([where, some]) =>
        el('optgroup', { label: from[where] ?? where }, ...some.map(m => el('option', { value: m.name, textContent: m.name }))),
    );
    $('module').replaceChildren(...all);
    if (chosen) $('module').value = chosen;
    return modules;
}

async function start() {
    try {
        Object.assign(page.modes, JSON.parse(store.get(ROUTES)));
    } catch {
        // (kept by something else: as they are)
    }
    const modules = await listModules();
    if (!modules) return;
    $('module').onchange = () => {
        store.set(CHOSEN, $('module').value);
        open($('module').value);
    };
    const [linked, r] = location.hash.slice(1).split('/').map(decodeURIComponent);
    const name = [linked, store.get(CHOSEN), modules[0]?.name].find(n => modules.some(m => m.name === n));
    if (!name) {
        $('message').textContent = "No modules were found on this machine: put one in the game's modules folder.";
        return;
    }
    $('module').value = name;
    await open(name, r);
}

await start();
