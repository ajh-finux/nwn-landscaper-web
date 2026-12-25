// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Moving, turning and sizing the selected placeable, the way Blender does it. The Place tool has one for its objects; the Things
// tool another for its doors and placeables, which have no size in the game (`sizes: false`: no S, no corner box).
//
// Keyboard (selected object, Place tool): G grab, R rotate, S scale, H height, then move the mouse with no
// button held; click or Enter confirms, Esc or right click cancels. X or Y locks a move to that
// axis (again: free). Type a number for an exact value (G X 2, R 45, S 1.5). Shift is fine
// control, Ctrl snaps. Mouse: the same, from handles drawn on the object (two arrows, a
// square, a ring, a corner box and an upward arrow): press on one and drag.
//
// Everything goes through one `begin(mode, axis)`; the handles call it with the button held.

import { bindings } from './keybindings.js';
import { groupFor } from './persistent-groups.js';
import * as THREE from 'three';
import { editLive } from './edits.js';

const SNAP_MOVE = 0.5; // m
const SNAP_TURN = Math.PI / 36; // 5 degrees
const SNAP_SCALE = 0.1;
const SNAP_LIFT = 0.1; // m
const FINE = 0.2; // Shift: a fifth of the movement
const SCALE_RANGE = [0.1, 5];

const LABEL = { move: 'Move', rotate: 'Turn', scale: 'Size', lift: 'Height' };

/** Moving, turning and sizing the selected object, from the keys and from its handles: see the top of this file. */
export class Transformer {
    /**
     * @param {object} d
     * @param {object} d.view  the 3D view (scene, camera, pick, selected, moveObject, controls)
     * @param {() => object} d.area
     * @param {(o) => Promise<object>} d.flat  an object's model outline
     * @param {(o, flat) => number} d.settle  an object's height on the ground
     * @param {(msg: string) => void} d.say  the status line
     * @param {(o) => object} d.command  the edit (commands.js) that gives the area the object's place, turn and size as `o`
     *   (the transform's copy) has them
     * @param {(o) => void} d.changed  called after a change (panel, autosave)
     * @param {() => object} [d.selected]  the object to move: the view's selected one unless given
     * @param {(o, copy) => void} [d.moved]  draws the object where it now is (`copy`: the transform's): the view's moveObject unless given
     * @param {boolean} [d.sizes]  false: it moves and turns, but has no size (no S, no corner box)
     * @param {(o, x: number, y: number) => number[]} [d.keep]  where it may stand when moved to (x, y): inside the area unless given
     * @param {(o, lift: number) => void} [d.lift]  gives `o` a height above the ground (m): no H and no upward arrow without it
     * @param {(e) => {x: number, y: number} | null} [d.ground]  where the pointer `e` is in the area, which the moves follow: on
     *   the ground unless given
     * @param {number[]} [d.scaleRange]  the least and most size: SCALE_RANGE unless given
     * @param {(mode: string, o, now: string) => string} [d.describe]  what the status line says `o` is now, given what it says
     *   for a placeable (`now`)
     */
    constructor(d) {
        this.selected = () => d.view.selected;
        this.moved = o => d.view.moveObject(o);
        this.sizes = true;
        this.scaleRange = SCALE_RANGE;
        Object.assign(this, d);
        this.mode = null;
        this.axis = null;
        this.typed = '';
        this.held = false; // started from a handle, button down
        this.group = null;
        this.mods = { shift: false, ctrl: false };
    }

    get active() {
        return this.mode !== null;
    }

    // --- The handles -------------------------------------------------------------------------------------------------

    /** Draws the handles at the selected object (or removes them). */
    show(o) {
        const view = this.view;
        if (this.group) {
            view.scene.remove(this.group);
            // (the handles' geometry and materials are made for each selection)
            this.group.traverse(c => {
                c.geometry?.dispose();
                c.material?.dispose();
            });
            this.group = null;
        }
        if (!o) return;
        const g = new THREE.Group();
        this.group = g;
        const mat = color => new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.95 });
        const add = (mesh, kind, axis) => {
            mesh.renderOrder = 999;
            mesh.userData.handle = { kind, axis };
            g.add(mesh);
            return mesh;
        };
        const arrow = (color, axis, dir) => {
            const a = new THREE.Group();
            const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.8, 8), mat(color));
            shaft.position.y = 0.5;
            const tip = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.25, 12), mat(color));
            tip.position.y = 1.02;
            // The long, thin shaft is hard to hit: a fatter invisible one takes the clicks.
            const hit = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 1.2, 6), new THREE.MeshBasicMaterial({ visible: false }));
            hit.position.y = 0.65;
            for (const m of [shaft, tip, hit]) {
                m.renderOrder = 999;
                m.userData.handle = { kind: 'move', axis };
                a.add(m);
            }
            a.rotation.z = -Math.PI / 2; // +Y (the cylinder's axis) -> +X
            const holder = new THREE.Group();
            holder.add(a);
            holder.rotation.y = dir;
            g.add(holder);
        };
        arrow(0xe0402a, 'x', 0); // east
        arrow(0x55c24a, 'y', Math.PI / 2); // north (three -Z)
        add(new THREE.Mesh(new THREE.PlaneGeometry(0.32, 0.32), mat(0xffd34a)), 'move', null).rotation.x = -Math.PI / 2;
        g.children[g.children.length - 1].position.set(0.3, 0.02, -0.3);
        const ring = add(new THREE.Mesh(new THREE.TorusGeometry(1, 0.03, 8, 64), mat(0x4a90ff)), 'rotate', null);
        ring.rotation.x = -Math.PI / 2;
        const ringHit = add(
            new THREE.Mesh(new THREE.TorusGeometry(1, 0.16, 6, 48), new THREE.MeshBasicMaterial({ visible: false })),
            'rotate',
            null,
        );
        ringHit.rotation.x = -Math.PI / 2;
        if (this.lift) {
            // Upward (three +Y, the cylinder's own axis), beside the ring's middle so it doesn't hide the object.
            const up = new THREE.Group();
            const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.8, 8), mat(0xc070ff));
            shaft.position.y = 0.5;
            const tip = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.25, 12), mat(0xc070ff));
            tip.position.y = 1.02;
            const hit = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 1.2, 6), new THREE.MeshBasicMaterial({ visible: false }));
            hit.position.y = 0.65;
            for (const m of [shaft, tip, hit]) {
                m.renderOrder = 999;
                m.userData.handle = { kind: 'lift', axis: null };
                up.add(m);
            }
            up.position.set(-0.3, 0, 0.3);
            g.add(up);
        }
        if (this.sizes) {
            const box = add(new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), mat(0xe8e8e8)), 'scale', null);
            box.position.set(0.95, 0, -0.95); // outside the ring, which would take the clicks
        }
        view.scene.add(g);
        this.place(o);
    }

    /** Puts the handles where the object is, a size on screen that doesn't depend on distance. */
    place(o) {
        if (!this.group) return;
        const view = this.view;
        this.group.position.set(o.x, o.z + 0.05, view.area.sizeY - o.y);
        const d = view.camera.position.distanceTo(this.group.position);
        this.group.scale.setScalar(Math.max(0.6, d * 0.09));
    }

    /** The handle under the pointer, if any. */
    pickHandle(clientX, clientY) {
        if (!this.group) return null;
        const view = this.view;
        this.group.updateMatrixWorld(true); // (the last frame may predate the last move)
        view.aim(clientX, clientY);
        const hits = view.raycaster.intersectObject(this.group, true);
        return hits[0]?.object.userData.handle ?? null;
    }

    // --- Starting, following, finishing ------------------------------------------------------------------------------

    /** Starts a transform of the selected object. `held`: from a handle, so releasing confirms. */
    begin(mode, axis = null, held = false, at = null) {
        const o = this.selected();
        if (!o || this.mode || (mode === 'scale' && !this.sizes) || (mode === 'lift' && !this.lift)) return false;
        if (groupFor(this.area(), this.sizes ? `object:${o.id}` : o.key ? `original:${o.key}` : `thing:${o.id}`)) {
            this.say('Use Select → Saved groups to transform the whole group.');
            return false;
        }
        this.mode = mode;
        this.axis = axis;
        this.typed = '';
        this.held = held;
        // The transform works on a copy, and its edit gives the object the copy's numbers as they change.
        this.target = o;
        this.o = { ...o };
        this.orig = Object.fromEntries(['x', 'y', 'bearing', 'scale', 'z', 'lift'].filter(k => Object.hasOwn(o, k)).map(k => [k, o[k]]));
        // (a height follows the pointer up and down the screen, not over the ground)
        this.startY = this.last?.clientY ?? null;
        // One undo step for the whole transform, kept when it is confirmed: a cancelled one leaves the undo and redo
        // history as it was.
        this.live = editLive(this.area(), this.command(this.o), { defer: true });
        this.view.controls.enabled = false; // no camera moves while the mouse drives the object
        this.start = at ?? this.ground(this.last ?? null);
        this.startAngle = this.start ? Math.atan2(this.start.y - o.y, this.start.x - o.x) : 0;
        this.startDist = this.start ? Math.max(0.3, Math.hypot(this.start.x - o.x, this.start.y - o.y)) : 1;
        this.say(this.text());
        return true;
    }

    ground(e) {
        if (!e) return null;
        const p = this.view.pick(e.clientX, e.clientY);
        return p ? { x: p.x, y: p.y } : null;
    }

    /** The pointer moved (button held or not). */
    move(e) {
        this.last = { clientX: e.clientX, clientY: e.clientY };
        this.mods = { shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey };
        if (!this.mode) return;
        if (this.mode === 'lift') {
            if (this.startY === null) this.startY = e.clientY;
            else if (this.typed === '') this.followHeight(e.clientY);
            return;
        }
        if (!this.start) {
            this.start = this.ground(e);
            if (this.start) this.rebase();
            return;
        }
        if (this.typed !== '') return;
        const p = this.ground(e);
        if (!p) return;
        const o = this.o,
            k = this.mods.shift ? FINE : 1;
        if (this.mode === 'move') {
            let dx = (p.x - this.start.x) * k,
                dy = (p.y - this.start.y) * k;
            if (this.axis === 'x') dy = 0;
            if (this.axis === 'y') dx = 0;
            if (this.mods.ctrl) {
                dx = Math.round(dx / SNAP_MOVE) * SNAP_MOVE;
                dy = Math.round(dy / SNAP_MOVE) * SNAP_MOVE;
            }
            this.setPosition(this.orig.x + dx, this.orig.y + dy);
        } else if (this.mode === 'rotate') {
            let da = Math.atan2(p.y - o.y, p.x - o.x) - this.startAngle;
            da = Math.atan2(Math.sin(da), Math.cos(da)) * k; // the short way round
            if (this.mods.ctrl) da = Math.round(da / SNAP_TURN) * SNAP_TURN;
            o.bearing = (this.orig.bearing ?? 0) + da;
        } else {
            const f = 1 + (Math.hypot(p.x - o.x, p.y - o.y) / this.startDist - 1) * k;
            let s = (this.orig.scale ?? 1) * f;
            if (this.mods.ctrl) s = Math.round(s / SNAP_SCALE) * SNAP_SCALE;
            o.scale = Math.min(this.scaleRange[1], Math.max(this.scaleRange[0], s));
        }
        this.refresh();
    }

    /** The pointer at screen height `y`: a pixel is as many metres as it covers at the object, so the object keeps under it. */
    followHeight(y) {
        const view = this.view,
            px = view.renderer?.domElement.clientHeight || 1000,
            d = view.camera.position.distanceTo(new THREE.Vector3(this.o.x, this.o.z, (view.area?.sizeY ?? 0) - this.o.y)),
            per = (2 * d * Math.tan(((view.camera.fov ?? 50) * Math.PI) / 360)) / px;
        let v = (this.orig.lift ?? 0) + (this.startY - y) * per * (this.mods.shift ? FINE : 1);
        if (this.mods.ctrl) v = Math.round(v / SNAP_LIFT) * SNAP_LIFT;
        this.setHeight(v);
        this.refresh();
    }

    /** Height `v` above the ground (m), from the object's height when the transform began. */
    setHeight(v) {
        Object.assign(this.o, { z: this.orig.z, lift: this.orig.lift });
        if (this.o.lift === undefined) delete this.o.lift;
        this.lift(this.o, v);
    }

    rebase() {
        const o = this.o;
        this.startAngle = Math.atan2(this.start.y - o.y, this.start.x - o.x);
        this.startDist = Math.max(0.3, Math.hypot(this.start.x - o.x, this.start.y - o.y));
    }

    setPosition(x, y) {
        const a = this.area();
        [this.o.x, this.o.y] = this.keep ? this.keep(this.o, x, y) : [Math.min(a.sizeX, Math.max(0, x)), Math.min(a.sizeY, Math.max(0, y))];
    }

    async refresh() {
        const o = this.o;
        o.z = this.settle(o, await this.flat(o));
        // (a refresh that ends after the transform was kept or cancelled changes nothing)
        if (!this.live?.open) return;
        this.live.update(this.command(o));
        this.moved(this.target, o);
        this.place(o);
        this.say(this.text());
        this.changed(this.target, false);
    }

    /** The key pressed during a transform: true if it was used. */
    key(e) {
        if (!this.mode) return false;
        const k = e.key;
        if (bindings.is('cancel', e)) {
            this.cancel();
            return true;
        }
        if (bindings.is('confirm', e)) {
            this.confirm();
            return true;
        }
        if (this.mode === 'move' && (k === 'x' || k === 'X' || k === 'y' || k === 'Y')) {
            const axis = k.toLowerCase();
            this.axis = this.axis === axis ? null : axis;
            this.reapply();
            return true;
        }
        if (/^[0-9.]$/.test(k) || (k === '-' && this.typed === '')) {
            this.typed += k;
            this.reapply();
            return true;
        }
        if (k === 'Backspace') {
            this.typed = this.typed.slice(0, -1);
            this.reapply();
            return true;
        }
        return k.length === 1 || k.startsWith('Arrow'); // nothing else while transforming
    }

    /** A typed value, or the pointer's again after the axis or the number changed. */
    reapply() {
        const o = this.o,
            v = parseFloat(this.typed);
        if (this.typed !== '' && Number.isFinite(v)) {
            if (this.mode === 'move') {
                if (this.axis === 'y') this.setPosition(this.orig.x, this.orig.y + v);
                else this.setPosition(this.orig.x + v, this.orig.y);
            } else if (this.mode === 'rotate') {
                o.bearing = (this.orig.bearing ?? 0) + (v * Math.PI) / 180;
            } else if (this.mode === 'lift') {
                this.setHeight(v);
            } else {
                o.scale = Math.min(this.scaleRange[1], Math.max(this.scaleRange[0], v));
            }
        } else if (this.typed === '' || this.typed === '-') {
            // Back to where the mouse says.
            if (this.typed === '') {
                this.restorePose(o);
                if (this.mode === 'lift') this.setHeight(this.orig.lift ?? 0);
                if (this.last) this.move({ ...this.last, shiftKey: this.mods.shift, ctrlKey: this.mods.ctrl });
            }
        }
        this.refresh();
    }

    text() {
        const o = this.o;
        const typed = this.typed ? ` [${this.typed}]` : '';
        let now;
        if (this.mode === 'move')
            now = `${(o.x - this.orig.x).toFixed(2)} m east, ${(o.y - this.orig.y).toFixed(2)} m north${this.axis ? `, locked to ${this.axis.toUpperCase()}` : ''}`;
        else if (this.mode === 'rotate') now = `${((((((o.bearing ?? 0) - (this.orig.bearing ?? 0)) * 180) / Math.PI + 540) % 360) - 180).toFixed(1)}°`;
        else if (this.mode === 'lift') now = `${(o.lift ?? 0).toFixed(2)} m above the ground`;
        else now = `${o.scale.toFixed(2)}×`;
        if (this.describe) now = this.describe(this.mode, o, now);
        const hints = this.mode === 'move' ? 'X/Y lock an axis · ' : '';
        return `${LABEL[this.mode]}: ${now}${typed} — ${hints}type a number · Shift fine · Ctrl snap · click or Enter to keep · Esc to cancel`;
    }

    confirm() {
        if (!this.mode) return;
        // (its edit ends with the copy's last numbers, its height too, once the model's shape is read: at once, as it is)
        const { live, o, target } = this;
        this.finish();
        this.say('');
        this.flat(o).then(f => {
            o.z = this.settle(o, f);
            live.update(this.command(o));
            live.end();
            this.moved(target, o);
            this.changed(target, true);
        });
    }

    restorePose(o) {
        for (const key of ['x', 'y', 'bearing', 'scale']) {
            if (Object.hasOwn(this.orig, key)) o[key] = this.orig[key];
            else delete o[key];
        }
    }

    cancel() {
        if (!this.mode) return;
        const o = this.target;
        this.live.cancel();
        this.finish();
        this.moved(o, { ...o });
        this.place(o);
        this.changed(o, false);
        this.say('');
    }

    finish() {
        this.mode = null;
        this.axis = null;
        this.typed = '';
        this.held = false;
        this.view.controls.enabled = true;
        this.live = null;
    }
}
