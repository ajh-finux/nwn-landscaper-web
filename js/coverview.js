// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The painted ground cover (cover.js) in the view: a mesh for each 10 m tile that has any, grown (covergrowth.js) as the export
// grows it. Only the tiles near what the camera looks at are grown, a few a frame, the nearest first: a whole large area of grass
// is millions of triangles, and from further off they are under a pixel.

import * as THREE from 'three';
import { SPACING, TILE } from './area.js';
import { coloursAs, coverShown, tints } from './cover.js';
import { EVERY, FLAT_NZ, grow, newMesh, sheet, spot } from './covergrowth.js';
import { lyingOutline } from './footing.js';

/** Tiles are grown this near (m) the camera's target or the camera, and dropped again once this far. */
const NEAR = 90;
const FAR = 130;
/** How long (ms) a frame may spend growing. */
const BUDGET = 5;
/** Half the width (m) of the ground a dry-stone wall stands on. */
const WALL_HALF = 0.4;

export class CoverView {
    /** `view`: view.js's, whose `area`, `scene`, `controls` and `objectGroup` it reads. */
    constructor(view) {
        this.view = view;
        this.group = new THREE.Group();
        this.group.name = 'cover';
        view.scene.add(this.group);
        const { width, height, data } = sheet(),
            map = new THREE.DataTexture(data, width, height);
        map.colorSpace = THREE.SRGBColorSpace;
        map.minFilter = map.magFilter = THREE.LinearFilter;
        map.needsUpdate = true;
        this.material = new THREE.MeshLambertMaterial({ map });
        this.tiles = new Map();
        this.stale = new Set();
        this.area = null;
        this.shown = null;
        this.changed = true;
        /** Whether the ground is tinted where there is cover (cover.js), by the ground's shader (view.js, COVER_FRAGMENT). */
        this.tinted = false;
        this.colours = coloursAs(c => new THREE.Color(c).toArray());
    }

    setTinted(on) {
        this.tinted = on;
        this.tint();
    }

    /** The tints for the ground's shader as the cover is now. */
    tint() {
        const { uCover, uCovered } = this.view.uniforms,
            on = this.tinted && !!this.area && !!this.shown;
        uCovered.value = on;
        if (!on) return;
        const { nx, ny } = this.area,
            { image } = uCover.value,
            same = image.width === nx && image.height === ny,
            data = tints(this.shown, this.colours, same ? image.data : null);
        if (!same) {
            uCover.value.dispose();
            uCover.value = new THREE.DataTexture(data, nx, ny);
            uCover.value.minFilter = uCover.value.magFilter = THREE.LinearFilter;
        }
        uCover.value.needsUpdate = true;
    }

    /** Samples `r` (ground, paint, water or cover) changed: their tiles are grown again. */
    mark(r) {
        this.changed = true;
        if (!r || !this.tiles.size) return;
        const at = v => Math.floor((v * SPACING) / TILE);
        for (let y = at(r.j0 - 2); y <= at(r.j1 + 2); y++) for (let x = at(r.i0 - 2); x <= at(r.i1 + 2); x++) this.stale.add(`${x},${y}`);
    }

    /** Objects were added, moved or taken out: the tiles whose own changed are grown again. */
    markObjects() {
        this.objectsChanged = true;
    }

    clear() {
        for (const t of this.tiles.values()) this.drop(t);
        this.tiles.clear();
        this.stale.clear();
    }

    drop(t) {
        if (!t.mesh) return;
        this.group.remove(t.mesh);
        t.mesh.geometry.dispose();
    }

    /** Grows what is missing or stale near the camera, for a few milliseconds. Whether the view must be drawn again. */
    frame() {
        const { view } = this,
            area = view.area;
        if (!area) return false;
        if (area !== this.area) {
            this.clear();
            this.area = area;
            this.changed = true;
        }
        if (this.changed) {
            this.changed = false;
            this.shown = coverShown(area);
            this.tint();
        }
        if (!this.shown) {
            const had = this.tiles.size > 0;
            this.clear();
            return had;
        }
        if (this.objectsChanged) {
            this.objectsChanged = false;
            this.standing = null;
            for (const [key, t] of this.tiles) if (t.standing !== this.standingOn(key)) this.stale.add(key);
        }
        const eyes = [view.controls.target, view.camera.position].map(p => [p.x, area.sizeY - p.z, p]),
            // (from high up only the ground under the target is near enough to see a blade)
            up = view.camera.position.distanceTo(view.controls.target);
        const away = (x, y) => Math.max(up / 2, Math.min(...eyes.map(([u, v]) => Math.hypot((x + 0.5) * TILE - u, (y + 0.5) * TILE - v))));
        let drew = false;
        for (const [key, t] of this.tiles)
            if (away(t.x, t.y) > FAR) {
                this.drop(t);
                this.tiles.delete(key);
                this.stale.delete(key);
                drew = true;
            }
        const wanted = [],
            reach = Math.ceil(NEAR / TILE);
        for (const [u, v] of eyes)
            for (let y = Math.max(0, Math.floor(v / TILE) - reach); y <= Math.min(area.tilesY - 1, Math.floor(v / TILE) + reach); y++)
                for (let x = Math.max(0, Math.floor(u / TILE) - reach); x <= Math.min(area.tiles - 1, Math.floor(u / TILE) + reach); x++) {
                    const key = `${x},${y}`,
                        d = away(x, y);
                    if (d <= NEAR && (!this.tiles.has(key) || this.stale.has(key))) wanted.push({ key, x, y, d });
                }
        wanted.sort((a, b) => a.d - b.d);
        const start = performance.now();
        for (const { key, x, y } of wanted) {
            const was = this.tiles.get(key);
            // (a tile near both eyes is listed twice)
            if (was && !this.stale.has(key)) continue;
            if (was) this.drop(was);
            this.stale.delete(key);
            const mesh = this.tile(x, y, key);
            if (mesh) this.group.add(mesh);
            drew ||= !!mesh || !!was?.mesh;
            this.tiles.set(key, { x, y, mesh, standing: this.standingOn(key) });
            if (performance.now() - start > BUDGET) break;
        }
        return drew;
    }

    /** What stands on the ground, by the tiles it reaches: each solid object's base outline and each wall's line, area metres. */
    solids() {
        if (this.standing) return this.standing;
        const out = new Map(),
            { area, view } = this;
        const put = (pts, wide, of) => {
            const xs = pts.map(p => p[0]),
                ys = pts.map(p => p[1]),
                box = [Math.min(...xs) - wide, Math.min(...ys) - wide, Math.max(...xs) + wide, Math.max(...ys) + wide];
            for (let y = Math.floor(box[1] / TILE); y <= Math.floor(box[3] / TILE); y++)
                for (let x = Math.floor(box[0] / TILE); x <= Math.floor(box[2] / TILE); x++) {
                    const key = `${x},${y}`;
                    if (!out.has(key)) out.set(key, []);
                    out.get(key).push({ pts, wide, box, of });
                }
        };
        for (const c of view.objectGroup?.children ?? []) {
            const o = c.userData.object,
                flat = c.userData.flat;
            if (!o || !flat || c.userData.decal || o.solid === false) continue;
            const base = lyingOutline(o, flat);
            if (!base || base.length < 3) continue;
            const cos = Math.cos(o.bearing) * o.scale,
                sin = Math.sin(o.bearing) * o.scale;
            put(
                base.map(([x, y]) => [o.x + cos * x - sin * y, o.y + sin * x + cos * y]),
                0,
                `${o.model} ${o.x} ${o.y} ${o.bearing} ${o.scale} ${o.pitch ?? 0} ${o.roll ?? 0} ${o.age ? JSON.stringify(o.age) : ''}`,
            );
        }
        for (const w of area.walls) {
            const line = w.closed ? [...w.points, w.points[0]] : w.points;
            for (let k = 0; k + 1 < line.length; k++) put([line[k], line[k + 1]], WALL_HALF, `wall ${line[k]} ${line[k + 1]}`);
        }
        this.standing = out;
        return out;
    }

    /** What stands in tile `key`, to tell whether it changed. */
    standingOn(key) {
        return (this.solids().get(key) ?? []).map(s => s.of).join('|');
    }

    /** Tile (x, y)'s plants, or null when nothing grows there. */
    tile(tx, ty, key) {
        const { area, shown } = this,
            { nx, ny, heights: h } = area,
            solids = this.solids().get(key) ?? [];
        const clamp = (v, n) => Math.min(Math.max(v, 0), n - 1),
            k = (x, y) => clamp(Math.round(y / SPACING), ny) * nx + clamp(Math.round(x / SPACING), nx);
        const slope = (i, j) => {
            const a = clamp(i - 1, nx),
                b = clamp(i + 1, nx),
                c = clamp(j - 1, ny),
                d = clamp(j + 1, ny);
            const u = -(h[j * nx + b] - h[j * nx + a]) / ((b - a) * SPACING),
                v = -(h[d * nx + i] - h[c * nx + i]) / ((d - c) * SPACING),
                len = Math.hypot(u, v, 1);
            return [u / len, v / len, 1 / len];
        };
        const taken = (x, y) =>
            solids.some(({ pts, wide, box }) => {
                if (x < box[0] || y < box[1] || x > box[2] || y > box[3]) return false;
                if (pts.length === 2) return segment(x, y, pts[0], pts[1]) <= wide;
                return pts.every(([ax, ay], n) => {
                    const [bx, by] = pts[(n + 1) % pts.length];
                    return (bx - ax) * (y - ay) - (by - ay) * (x - ax) >= 0;
                });
            });
        const mesh = newMesh(),
            at = (x, y) => shown[k(x, y)],
            ground = (x, y) => area.heightAt(x, y),
            per = TILE / EVERY;
        for (let j = ty * per; j < (ty + 1) * per; j++)
            for (let i = tx * per; i < (tx + 1) * per; i++) {
                const s = spot(i, j, at);
                if (!s) continue;
                const q = k(s.x, s.y),
                    a = q % nx,
                    b = (q - a) / nx;
                if (area.chasm?.[q] || area.surfaceLevel[q] > h[q] + 0.02 || area.void(a, b)) continue;
                const up = slope(a, b);
                if (up[2] < FLAT_NZ || taken(s.x, s.y)) continue;
                grow(s, i, j, up, ground, mesh);
            }
        if (!mesh.positions.length) return null;
        const pos = new Float32Array(mesh.positions.length),
            nor = new Float32Array(pos.length);
        for (let q = 0; q < pos.length; q += 3) {
            pos.set([mesh.positions[q], mesh.positions[q + 2], area.sizeY - mesh.positions[q + 1]], q);
            nor.set([mesh.normals[q], mesh.normals[q + 2], -mesh.normals[q + 1]], q);
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute(mesh.uvs, 2));
        const out = new THREE.Mesh(geo, this.material);
        out.receiveShadow = true;
        return out;
    }
}

/** How far (x, y) is from the line from `a` to `b`. */
function segment(x, y, a, b) {
    const dx = b[0] - a[0],
        dy = b[1] - a[1],
        len = dx * dx + dy * dy,
        t = len > 0 ? Math.min(1, Math.max(0, ((x - a[0]) * dx + (y - a[1]) * dy) / len)) : 0;
    return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy);
}
