// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// What the History panel (historyui.js) calls each step: "Raise, 12 m brush, near the north edge", made from its command
// (commands.js) as it is done, and where it changed the area.

import { SPACING } from './area.js';
import { curveName } from './roads.js';

const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const metres = v => `${+(+v).toFixed(1)} m`;

const STROKES = {
    raise: 'Raise',
    lower: 'Lower',
    smooth: 'Smooth',
    flatten: 'Flatten',
    paint: 'Paint',
    dig: 'Dig',
    chasm: 'Chasm',
    light: 'Light',
    scatter: 'Scatter',
    ambience: 'Ambience',
};
/** The lists of records a step's change may hold, and what one is called. */
const NOUNS = {
    objects: ['object', 'objects'],
    things: ['thing', 'things'],
    entrances: ['entrance', 'entrances'],
    water: ['body of water', 'bodies of water'],
    groups: ['group', 'groups'],
    layers: ['layer', 'layers'],
    underlays: ['underlay picture', 'underlay pictures'],
    bridges: ['bridge', 'bridges'],
    walls: ['wall', 'walls'],
    curves: ['drawn curve', 'drawn curves'],
};
/** The area's fields a `set` changes, as the builder knows them. */
const FIELDS = {
    settings: 'Area settings',
    atmosphere: 'Sky and fog',
    export: 'Export settings',
    clearance: 'Ceiling height',
    shadow: 'Shadows',
    originals: 'Original objects changed',
    ambience: 'Ambience',
    lights: 'Lights',
};

/** What the change says of list `f`: how many were added, taken out and changed. */
function tally(change, f) {
    const list = change?.records?.[f] ?? [];
    return {
        added: list.filter(e => !e.o && e.a !== undefined).length,
        gone: list.filter(e => !e.o && e.a === undefined).length,
        changed: list.filter(e => e.o).length,
    };
}

/** "Placed 18 objects, changed 2": what a change did to the records of `lists`, '' when nothing. */
function recordsSaid(change, lists = Object.keys(NOUNS)) {
    const out = [];
    for (const [key, word] of [
        ['added', 'Placed'],
        ['gone', 'Removed'],
        ['changed', 'Changed'],
    ])
        for (const f of lists) {
            const n = tally(change, f)[key];
            if (n) out.push(`${out.length ? word.toLowerCase() : word} ${count(n, ...NOUNS[f])}`);
        }
    return out.slice(0, 3).join(', ');
}

function strokeName(cmd, change) {
    const brush = `${metres(cmd.radius ?? 0)} brush`;
    if (cmd.tool === 'scatter') {
        const t = tally(change, 'objects'),
            creatures = tally(change, 'things');
        const n = cmd.erase ? t.gone + creatures.gone : t.added + creatures.added;
        const what = cmd.kind === 'creature' ? ['creature'] : ['object'];
        return `${cmd.erase ? 'Scatter erased' : 'Scattered'} ${count(n, ...what)}`;
    }
    if (cmd.tool === 'paint' && cmd.cover?.only)
        return `${cmd.cover.kind === 'none' ? 'Ground cover taken off' : 'Ground cover'}, ${brush}`;
    if (cmd.tool === 'chasm' && cmd.fill) return `Chasm filled in, ${brush}`;
    if (cmd.tool === 'ambience' && cmd.erase) return `Ambience erased, ${brush}`;
    return `${STROKES[cmd.tool] ?? 'Brush'}, ${brush}`;
}

/** A Draw curve's command `cmd`: the curve it made and how many points it is drawn through. */
function curveSaid(cmd, run) {
    const id = cmd.id ?? run?.state?.id,
        c = { ...cmd, id };
    return `${curveName(c)}${cmd.id === undefined ? '' : ' changed'}, ${count(cmd.anchors?.length ?? 0, 'point')}`;
}

const SIMPLE = {
    chasmEdge: 'Chasm along the edge',
    room: 'Room',
    roof: cmd => `Roof height, ${metres(cmd.height)}`,
    ramp: 'Ramp',
    descent: 'Descent',
    entranceAdd: 'Entrance',
    entranceSet: 'Entrance changed',
    entranceRemove: 'Entrance removed',
    bridge: cmd => (cmd.bridge?.id === undefined ? 'Bridge' : `Bridge ${cmd.bridge.id} changed`),
    bridgeRemove: cmd => `Bridge ${cmd.id} removed`,
    wall: cmd => (cmd.wall?.id === undefined ? 'Wall' : `Wall ${cmd.wall.id} changed`),
    wallRemove: cmd => `Wall ${cmd.id} removed`,
    waterAdd: 'Water added',
    waterLevel: cmd => `Water level, ${metres(cmd.level)}`,
    waterDrain: 'Water drained',
    waterJoin: 'Water joined into whole bodies',
    bandFill: 'Scenery past the edge grown again',
    shapePaint: cmd => (cmd.cover?.only ? 'Ground cover in a shape' : 'Paint in a shape'),
    geomorphStamp: 'Geomorph stamped',
    geomorphLayout: 'Geomorphs generated',
    heights: 'Heightmap',
    groundPaste: 'Ground pasted',
    lightFill: 'Lights, every tile',
    ambienceFill: 'Ambience filled in',
    ambienceClear: 'Ambience cleared',
    legacyPurge: 'Original tiles cleared',
    tileSwap: cmd => `Tile ${cmd.tx}, ${cmd.ty} swapped`,
    megalith: 'Standing stones',
    layerImport: cmd => `Layer "${cmd.name}" read in`,
    curveBack: 'A drawn curve put back',
    revert: 'A change put back',
};
const RULES = {
    paint: 'Paint by rule',
    replace: 'Texture replaced',
    raise: 'Raise by rule',
    lower: 'Lower by rule',
    scatter: 'Scatter by rule',
};
const DEEDS = {
    group: { create: 'made', rename: 'renamed', ungroup: 'let go' },
    layer: {
        create: 'made',
        rename: 'renamed',
        remove: 'removed',
        put: 'given more',
        show: cmd => (cmd.hidden ? 'hidden' : 'shown'),
        lock: cmd => (cmd.locked ? 'locked' : 'unlocked'),
        move: 'moved',
    },
    picture: { put: 'placed', remove: 'removed', move: 'moved' },
};

/** What command `cmd`, now applied (its `run`), which changed `change` (revert.js carryChange), did, without where. */
function deed(cmd, run, change) {
    const simple = SIMPLE[cmd.type];
    if (simple) return typeof simple === 'string' ? simple : simple(cmd);
    switch (cmd.type) {
        case 'stroke':
            return strokeName(cmd, change);
        case 'curve':
            return curveSaid(cmd, run);
        case 'curveRemove': {
            const old = run?.state?.old ?? run?.state?.forest ?? run?.state?.fall;
            return `${old ? curveName(old) : `Curve ${cmd.id}`} removed`;
        }
        case 'rule':
            return RULES[cmd.action] ?? 'Edit by rule';
        case 'moveMany':
            return `Moved ${count(
                ['objects', 'things', 'originals'].reduce((n, f) => n + (cmd[f]?.length ?? 0), 0),
                'thing',
            )}`;
        case 'removeMany':
            return `Removed ${count(
                ['objects', 'things', 'originals'].reduce((n, f) => n + (cmd[f]?.length ?? 0), 0),
                'thing',
            )}`;
        case 'group':
        case 'layer':
        case 'picture': {
            const what = { group: 'Group', layer: 'Layer', picture: 'Underlay picture' }[cmd.type];
            const did = DEEDS[cmd.type][cmd.action] ?? 'changed';
            return `${what}${cmd.name ? ` "${cmd.name}"` : ''} ${typeof did === 'string' ? did : did(cmd)}`;
        }
        case 'set': {
            const fields = [...new Set(cmd.changes.map(c => c.path[0]))];
            return recordsSaid(change) || FIELDS[fields[0]] || 'A setting changed';
        }
        default:
            return recordsSaid(change) || 'A change';
    }
}

/** Where `box` (boxOf's) is in `area`: "near the north edge", "in the middle", '' when it is most of the area or nowhere. */
export function whereIn(area, box) {
    if (!box) return '';
    if (box.x1 - box.x0 > area.sizeX * 0.7 && box.y1 - box.y0 > area.sizeY * 0.7) return '';
    const at = (lo, hi, size) => {
        const m = (lo + hi) / 2 / size;
        return m < 1 / 3 ? 0 : m > 2 / 3 ? 2 : 1;
    };
    const ns = ['south', '', 'north'][at(box.y0, box.y1, area.sizeY)],
        ew = ['west', '', 'east'][at(box.x0, box.x1, area.sizeX)];
    if (!ns && !ew) return 'in the middle';
    return ns && ew ? `in the ${ns}-${ew}` : `near the ${ns || ew} edge`;
}

/** The step's name: what it did and where. */
export function stepName(area, cmd, run, change, box) {
    const where = whereIn(area, box);
    const name = deed(cmd, run, change);
    return `${name[0].toUpperCase()}${name.slice(1)}${where ? `, ${where}` : ''}`;
}

/** The ground `change` (revert.js carryChange) touched on `area`, as `{ x0, y0, x1, y1 }` in metres, or null when it is no place
 *  (a setting). Made right after the change, while the records it changed are still there to be found. */
export function boxOf(area, change) {
    let b = null;
    const grow = (x, y) => {
        if (!Number.isFinite(x) || !Number.isFinite(y)) return;
        b = b
            ? { x0: Math.min(b.x0, x), y0: Math.min(b.y0, y), x1: Math.max(b.x1, x), y1: Math.max(b.y1, y) }
            : { x0: x, y0: y, x1: x, y1: y };
    };
    const at = v => {
        if (!v || typeof v !== 'object') return;
        if (Number.isFinite(v.x) && Number.isFinite(v.y)) grow(v.x, v.y);
        for (const k of ['from', 'to']) if (v[k]) at(v[k]);
        for (const k of ['anchors', 'points', 'outline']) if (Array.isArray(v[k])) for (const p of v[k]) at(p);
    };
    const grid = change?.grid?.rect;
    if (grid) {
        grow(grid.i0 * SPACING, grid.j0 * SPACING);
        grow(grid.i1 * SPACING, grid.j1 * SPACING);
    }
    for (const [f, list] of Object.entries(change?.records ?? {}))
        for (const e of list) {
            at(e.b);
            at(e.a);
            if (!e.o) continue;
            at(area[f]?.find(r => r.id === e.id));
            // (where it was, when it moved)
            const was = e.o;
            if (was.x?.b !== undefined || was.y?.b !== undefined) {
                const now = area[f]?.find(r => r.id === e.id);
                grow(was.x?.b ?? now?.x, was.y?.b ?? now?.y);
            }
        }
    for (const f of ['bridges', 'walls']) {
        const p = change?.fields?.[f];
        if (!Array.isArray(p?.a) || !Array.isArray(p?.b)) continue;
        const key = r => JSON.stringify(r),
            had = new Set(p.b.map(key)),
            has = new Set(p.a.map(key));
        for (const r of [...p.b.filter(r => !has.has(key(r))), ...p.a.filter(r => !had.has(key(r)))]) at(r);
    }
    if (!b && Array.isArray(change?.ambience?.a)) for (const p of [...change.ambience.a, ...change.ambience.b]) at(p);
    if (!b && change?.lights)
        for (const [k] of change.lights) {
            const tx = k % area.tiles,
                ty = Math.floor(k / area.tiles);
            grow(tx * 10, ty * 10);
            grow(tx * 10 + 10, ty * 10 + 10);
        }
    if (!b) return null;
    const r = v => Math.round(v * 10) / 10;
    return {
        x0: r(Math.max(0, b.x0)),
        y0: r(Math.max(0, b.y0)),
        x1: r(Math.min(area.sizeX, b.x1)),
        y1: r(Math.min(area.sizeY, b.y1)),
    };
}
