// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The Entrance tool: a click carves an entrance into the ground (entrance.js shapes it), and its panel says where each
// entrance's door leads.

import { TILE } from './area.js';
import { shared } from './canvas-state.js';
import { carve, fitInTile, rockFor, groundBehind, nearest as nearestEntrance } from './entrance.js';
import { api } from './api.js';
import { $, el, say } from './dom.js';
import { saveSoon } from './save.js';
import { waterChanged } from './water.js';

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
    let doors = [];
    try {
        doors = (await (await api(`/api/doors?module=${encodeURIComponent(ctx.area().module || ctx.area().name)}`)).json()).doors ?? [];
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
        );
        select.onchange = ev => {
            // The area's own entrance of this id: `e` may be a copy it no longer holds (an undo, redo or another area since).
            const now = ctx.area().entrances.find(x => x.id === e.id);
            if (!now) {
                showEntrances();
                return;
            }
            if (shared.active) {
                shared.command({ type: 'entrance', action: 'update', id: e.id, properties: { link: ev.target.value || '' } });
                return;
            }
            ctx.area().beginStroke();
            now.link = ev.target.value || undefined;
            saveSoon();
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
// one clicked (its carving stays: Undo takes it back).
/** In a cave, the direction from p to the nearest wall (ground a metre
 *  or more above the floor there) within 5 m, or null. */
function nearestWall(p) {
    const floor = ctx.area().heightAt(p.x, p.y);
    let best = null,
        bestD = Infinity;
    for (let k = 0; k < 32; k++) {
        const a = (k * Math.PI) / 16;
        for (let d = 0.3; d <= 5; d += 0.3) {
            if (ctx.area().heightAt(p.x + Math.cos(a) * d, p.y + Math.sin(a) * d) > floor + 1) {
                if (d < bestD) {
                    bestD = d;
                    best = a;
                }
                break;
            }
        }
    }
    return best;
}

/** Prepare an entrance with the same direction/rock rules as the pointer tool. */
export function entranceSettings(p) {
    const a = ctx.area(),
        sample = a.sampleAt(p.x, p.y);
    if (a.void(sample.i, sample.j)) throw new Error('Click the floor beside a wall');
    const gx = a.heightAt(p.x + 1, p.y) - a.heightAt(p.x - 1, p.y),
        gy = a.heightAt(p.x, p.y + 1) - a.heightAt(p.x, p.y - 1);
    const wall = a.enclosed() ? nearestWall(p) : null,
        camera = ctx.view.camera.position;
    const dir = wall ?? (Math.hypot(gx, gy) > 0.1 ? Math.atan2(gy, gx) : Math.atan2(a.sizeY - camera.z - p.y, camera.x - p.x) + Math.PI);
    const e = { x: p.x, y: p.y, dir, width: Math.min(8, Math.max(2.5, +ctx.sizeIn.value)), depth: 4, floor: 0 };
    fitInTile(e, TILE, a.sizeX, a.sizeY);
    e.floor = a.heightAt(e.x, e.y);
    const ground = groundBehind(a, e);
    e.rock = rockFor(ctx.library.byId.get(ground)?.category, ground, id => ctx.library.byId.has(id));
    if (!e.rock) delete e.rock;
    return e;
}
/** The Entrance tool's press on the ground at `p` (metres): adds a cave entrance there, or with Shift removes the nearest.
 *  `e` is the pointer event. */
export function entranceDown(e, p) {
    const a = ctx.area();
    if (e.shiftKey) {
        const hit = nearestEntrance(a.entrances, p.x, p.y);
        if (!hit) return;
        a.beginStroke();
        a.entrances = a.entrances.filter(x => x !== hit);
        ctx.view.updateEntrances();
        showEntrances();
        ctx.view.markEntrance(hit);
        ctx.view.updateShade();
        saveSoon();
        return;
    }
    // In a cave: on the floor beside a wall, not on the rock (the void).
    const c = a.sampleAt(p.x, p.y);
    if (a.void(c.i, c.j)) {
        say('In a cave, click the floor right beside a wall: the entrance is carved into that wall.');
        return;
    }
    const gx = a.heightAt(p.x + 1, p.y) - a.heightAt(p.x - 1, p.y);
    const gy = a.heightAt(p.x, p.y + 1) - a.heightAt(p.x, p.y - 1);
    let dir;
    const wall = a.enclosed() ? nearestWall(p) : null;
    if (wall !== null) {
        dir = wall;
    } else if (Math.hypot(gx, gy) > 0.1) {
        dir = Math.atan2(gy, gx);
    } else {
        const c = ctx.view.camera.position;
        dir = Math.atan2(a.sizeY - c.z - p.y, c.x - p.x) + Math.PI;
    }
    const ent = { x: p.x, y: p.y, dir, width: Math.min(8, Math.max(2.5, +ctx.sizeIn.value)), depth: 4, floor: 0 };
    // Inside one tile, for the game's pathfinding; the floor where it lands.
    const moved = fitInTile(ent, TILE, a.sizeX, a.sizeY);
    ent.floor = a.heightAt(ent.x, ent.y);
    a.beginStroke();
    // Its id comes after the snapshot: undoing this entrance leaves the counter past it, so the id is never given again.
    ent.id = a.newEntranceId();
    a.entrances.push(ent);
    // Rock that suits the slope: what's painted right behind the mouth.
    const ground = groundBehind(a, ent);
    ent.rock = rockFor(ctx.library.byId.get(ground)?.category, ground, id => ctx.library.byId.has(id));
    // (unpainted when the area has 255 textures without it: materialIndex() would throw with the entrance half made)
    const rock = ent.rock && a.canPaint(ent.rock) ? a.materialIndex(ent.rock) : undefined;
    ctx.view.markDirty(carve(a, ent, rock));
    ctx.view.syncPalette();
    if (a.water.length) waterChanged();
    ctx.view.updateEntrances();
    ctx.view.markEntrance(ent);
    ctx.view.updateShade();
    showEntrances();
    say(
        `Entrance ${ent.id}: its door will be tagged ${a.doorTag(ent)}` +
            (moved > 0.05 ? ` (moved ${moved.toFixed(1)} m to sit inside one tile)` : '') +
            (ent.rock && rock === undefined ? `. Its rock isn't painted: this area has 255 textures, the most it can.` : ''),
    );
    saveSoon();
}

/** Gives the Entrance tool the editor. */
export function initEntranceTool(c) {
    ctx = c;
}
