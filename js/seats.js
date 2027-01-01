// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The way someone sitting on a bench or a chair faces in the game, as an arrow on every seat: what a seat is and its use points
// come from the engine (its seats.rs, `/api/seat`), the rule for the direction is here (sitterFaces).

import * as THREE from 'three';
import { api, json } from './api.js';
import { bridgeLine } from './bridgeline.js';

/** The steepest a use point may lie below its seat before the game drops it: 60 degrees, as the server has it. */
const STEEPEST = 1.0472;
/** The arrows' colours: turning with the seat, and always east. */
const TURNS = new THREE.Color(0x4fe3ff),
    EAST = new THREE.Color(0xff8a1f);
/** How high over the seat's foot an arrow lies (m): about its seat. */
const LIFT = 0.5;

/**
 * Which way (radians from east, as a bearing) someone faces on `seat` (the engine's `{ use }`) standing at `x`, `y`, `z`, turned
 * to `bearing`: from its centre towards the nearer use point, as the game does it. With none it may use, `fixed`: east, whichever way it
 * is turned (`high`: it has a use point, but too far below it). `heightAt(x, y)`: the floor there. The seat's drawn size and tilt
 * don't count: the game takes neither for its points.
 */
export function sitterFaces(seat, { x, y, z, bearing }, heightAt) {
    const c = Math.cos(bearing),
        s = Math.sin(bearing);
    const [first, second] = seat.use.map(([px, py]) => {
        const dx = c * px - s * py,
            dy = s * px + c * py,
            dz = heightAt(x + dx, y + dy) - z,
            flat = Math.hypot(dx, dy);
        return Math.atan2(-dz, flat) > STEEPEST ? null : { dx, dy, far: Math.hypot(flat, dz) };
    });
    if (!first) return { bearing: 0, fixed: true, ...(seat.use.length && { high: true }) };
    const near = second && second.far <= first.far ? second : first;
    return { bearing: Math.atan2(near.dy, near.dx), fixed: false };
}

/** Whether object `o` may stand on something walked on rather than on the ground: a walkable top, an imported floor or a bridge. The
 *  editor doesn't know how high those are walked, so `o`'s use points then count as level with it. */
export function onTopOf(area, o, models) {
    if (o.z - area.floorAt(o.x, o.y) < 0.05) return false;
    const under = t => {
        if (t === o || !(t.walkTop || t.model.startsWith('@import:'))) return false;
        const f = models?.loadedFlat(t.model),
            reach = f ? Math.hypot(...[0, 1].map(k => Math.max(Math.abs(f.min[k]), Math.abs(f.max[k])))) * t.scale : 0;
        return Math.hypot(t.x - o.x, t.y - o.y) <= reach;
    };
    const deck = b => {
        const line = bridgeLine(b),
            { along, across } = line.frame(o.x, o.y);
        return along >= 0 && along <= line.length && Math.abs(across) <= b.width / 2;
    };
    return area.objects.some(under) || (area.bridges ?? []).some(deck);
}

const WINDS = ['east', 'north-east', 'north', 'north-west', 'west', 'south-west', 'south', 'south-east'];

/** What an arrow says, for its tooltip and the properties: `faces` from sitterFaces. */
export function seatWords({ bearing, fixed, high }) {
    if (fixed)
        return `A sitter always faces east here, whichever way the seat is turned: ${high ? 'it stands too high over the ground beside it' : 'its model gives the game no point to face'}.`;
    return `A sitter faces ${WINDS[((Math.round(bearing / (Math.PI / 4)) % 8) + 8) % 8]}`;
}

/** The seats the engine knows, each asked for once. */
export class SeatBook {
    /** `changed()`: called when an answer has come in. */
    constructor(changed) {
        this.changed = changed;
        this.seats = new Map(); // model and script -> the engine's `{ use }`, null: no seat, undefined: asked for
    }

    /** The seat a placeable of `model` with the OnUsed script `script` is, null when nobody sits on it, undefined until the engine says. */
    of(model, script = '') {
        // (cut from tiles or an import's: no placeable)
        if (!model || model.startsWith('@')) return null;
        const key = `${model}:${script}`.toLowerCase();
        if (!this.seats.has(key)) {
            this.seats.set(key, undefined);
            api(`/api/seat?model=${encodeURIComponent(model)}&script=${encodeURIComponent(script)}`)
                .then(async r => {
                    // (an engine that is away is asked again; one from before seats has none)
                    if (r.status >= 500) this.seats.delete(key);
                    else this.seats.set(key, r.ok ? ((await json(r)).seat ?? null) : null);
                    if (this.seats.get(key)) this.changed();
                })
                .catch(() => this.seats.delete(key));
        }
        return this.seats.get(key);
    }
}

/** A flat shape along +x of `parts` (convex outlines, `[x, z]` each), every one with a dark rim `rim` m wide under it. */
function flatShape(parts, rim) {
    const pos = [],
        col = [],
        fan = (pts, shade) => {
            for (let i = 1; i + 1 < pts.length; i++)
                for (const [x, z] of [pts[0], pts[i], pts[i + 1]]) {
                    pos.push(x, 0, z);
                    col.push(shade, shade, shade);
                }
        };
    const grown = pts => {
        const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length,
            cz = pts.reduce((a, p) => a + p[1], 0) / pts.length;
        return pts.map(([x, z]) => [x + Math.sign(x - cx) * rim, z + Math.sign(z - cz) * rim]);
    };
    for (const p of parts) fan(grown(p), 0.04);
    for (const p of parts) fan(p, 1);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    return g;
}

const box = (x0, x1, half) => [
    [x0, -half],
    [x1, -half],
    [x1, half],
    [x0, half],
];
const head = (x0, x1, half) => [
    [x0, -half],
    [x1, 0],
    [x0, half],
];
/** The arrow from a seat's centre, and the broken one of a seat that always faces east. */
const SHAPES = [
    () => flatShape([box(0.1, 0.75, 0.06), head(0.75, 1.15, 0.22)], 0.04),
    () => flatShape([box(0.1, 0.24, 0.06), box(0.33, 0.47, 0.06), box(0.56, 0.7, 0.06), head(0.77, 1.17, 0.22)], 0.04),
];

/** The arrows in the view: one draw for each of the two shapes, however many seats there are. */
export class SeatArrows {
    constructor() {
        this.group = new THREE.Group();
        this.material = new THREE.MeshBasicMaterial({
            vertexColors: true,
            side: THREE.DoubleSide,
            forceSinglePass: true, // flat: one draw does both sides
            // (through the seat's back and what stands before it, as the things' facing lines are)
            depthTest: false,
            depthWrite: false,
            transparent: true,
            fog: false,
        });
        this.meshes = [null, null];
        this.drawn = [[], []];
    }

    /** Draws an arrow for each of `seats`: `{ position, faces }`, its foot in the view and sitterFaces's answer. */
    set(seats) {
        this.drawn = [seats.filter(s => !s.faces.fixed), seats.filter(s => s.faces.fixed)];
        const m = new THREE.Matrix4();
        this.drawn.forEach((list, k) => {
            let mesh = this.meshes[k];
            if (list.length > (mesh?.instanceMatrix.count ?? 0)) {
                if (mesh) {
                    this.group.remove(mesh);
                    mesh.dispose();
                }
                mesh = new THREE.InstancedMesh(mesh?.geometry ?? SHAPES[k](), this.material, list.length + 16);
                mesh.renderOrder = 6;
                for (let i = 0; i < mesh.instanceMatrix.count; i++) mesh.setColorAt(i, k ? EAST : TURNS);
                this.meshes[k] = mesh;
                this.group.add(mesh);
            }
            if (!mesh) return;
            list.forEach(({ position, faces }, i) => {
                m.makeRotationY(faces.bearing).setPosition(position.x, position.y + LIFT, position.z);
                mesh.setMatrixAt(i, m);
            });
            mesh.count = list.length;
            mesh.visible = list.length > 0;
            mesh.instanceMatrix.needsUpdate = true;
            mesh.computeBoundingSphere();
        });
    }

    /** What the arrow `raycaster` meets first says, or ''. */
    says(raycaster) {
        const hit = raycaster.intersectObjects(
            this.group.children.filter(c => c.visible),
            false,
        )[0];
        return hit ? seatWords(this.drawn[this.meshes.indexOf(hit.object)][hit.instanceId].faces) : '';
    }
}
