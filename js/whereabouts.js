// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Where the others in a live session work: a mark with each one's name on the ground they last changed, and Follow, which takes
// the camera along with one of them until you move it yourself. Worked out from their commands; nothing more is sent.

import { SPACING } from './area.js';
import { $, el, say } from './dom.js';
import { sender } from './chatui.js';

/** The least and most ground (metres) Follow keeps in view round a change. */
const VIEW_MIN = 30;
const VIEW_MAX = 120;
/** How long the camera takes to a new place (ms), and a mark stays bright after its owner's last change. */
const GLIDE_MS = 1400;
const BRIGHT_MS = 15000;
/** The view from the ground's level Follow keeps between (radians): lower, hills hide the work; higher, it looks like a map. */
const PITCH = [0.35, 0.62];
/** How far back it stands, for each metre across it keeps in view. */
const BACK = 1.2;

/** Whether `p` is a place: an x and a y in metres. */
const isPoint = p => Number.isFinite(p?.x) && Number.isFinite(p?.y);

/** What of a command isn't about where it is: lookups, and how things were. */
const ASIDE = new Set(['was', 'names', 'crowns', 'categories', 'bases', 'import']);

/** Every point (`x`, `y`) and sample (`i`, `j`) in `v`, a command's value, into `out`, as points. */
function pointsIn(v, out, depth = 0) {
    if (!v || typeof v !== 'object' || ArrayBuffer.isView(v) || depth > 6) return out;
    if (isPoint(v)) out.push(v);
    else if (Number.isInteger(v.i) && Number.isInteger(v.j)) out.push({ x: v.i * SPACING, y: v.j * SPACING });
    for (const [k, w] of Object.entries(v)) if (!ASIDE.has(k)) pointsIn(w, out, depth + 1);
    return out;
}

/** The records of `area` that `cmd` names by id (a `set`'s paths, a removal's `list` and `ids`). */
function named(area, cmd) {
    const paths = (cmd.changes ?? []).map(c => [c.path?.[0], c.path?.[1]?.id]);
    const ids = (cmd.ids ?? []).map(id => [cmd.list, id]);
    return [...paths, ...ids].map(([list, id]) => (Array.isArray(area[list]) ? area[list].find(r => r.id === id) : null)).filter(Boolean);
}

/** Where command `cmd` works on `area`: `{ x, y, size }`, its middle and how far across it is (metres), or null when it is no one
 *  place (a setting, the whole area filled). `rect`: the samples it changed, when it says. */
export function placeOf(area, cmd, rect) {
    let pts = pointsIn(cmd, []);
    if (!pts.length) pts = pointsIn(named(area, cmd), []);
    if (!pts.length && rect) {
        const whole = rect.i1 - rect.i0 >= area.nx - 1 && rect.j1 - rect.j0 >= area.ny - 1;
        if (!whole)
            pts = [
                { x: rect.i0 * SPACING, y: rect.j0 * SPACING },
                { x: rect.i1 * SPACING, y: rect.j1 * SPACING },
            ];
    }
    if (!pts.length) return null;
    const [x0, x1] = [Math.min(...pts.map(p => p.x)), Math.max(...pts.map(p => p.x))],
        [y0, y1] = [Math.min(...pts.map(p => p.y)), Math.max(...pts.map(p => p.y))];
    const within = (v, most) => Math.min(Math.max(v, 0), most);
    return {
        x: within((x0 + x1) / 2, area.sizeX),
        y: within((y0 + y1) / 2, area.sizeY),
        size: Math.max(x1 - x0, y1 - y0) + 2 * (Number.isFinite(cmd.radius) ? cmd.radius : 0),
    };
}

/** The marks and Follow over `view`, for the area `area()`. `changed()`: who is followed changed. */
export class Whereabouts {
    constructor({ view, area, changed }) {
        Object.assign(this, { view, area, changed });
        /** By participant (pid): `{ place, at, mark, person }`. */
        this.seen = new Map();
        /** Who else is in the session, by pid. */
        this.here = new Map();
        this.following = null;
        this.glide = 0;
        this.drawing = 0;
        view.controls.addEventListener('start', () => this.stop());
    }

    /** Participant `pid` worked at `place` (placeOf's). */
    worked(pid, place) {
        if (!place) return;
        const s = this.seen.get(pid) ?? { mark: null };
        this.seen.set(pid, Object.assign(s, { place, at: performance.now(), person: this.here.get(pid) }));
        this.draw();
        if (this.following === pid) this.go(place);
    }

    /** Who is in the session, `me` left out: marks of those gone go, and following them ends. */
    people(list, me) {
        const here = new Map(list.filter(p => p.pid !== me).map(p => [p.pid, p]));
        this.here = here;
        for (const [pid, s] of this.seen) {
            s.person = here.get(pid) ?? null;
            if (s.person) continue;
            s.mark?.remove();
            this.seen.delete(pid);
        }
        if (this.following && !here.has(this.following)) this.following = null;
        this.draw();
    }

    /** Follows `pid`, or stops when they are followed already. */
    toggle(pid) {
        if (this.following === pid) return this.stop();
        this.following = pid;
        const s = this.seen.get(pid);
        if (s) this.go(s.place);
        else say('The camera moves with their next change.');
        this.changed();
    }

    /** Stops following (the camera moved by hand). */
    stop() {
        cancelAnimationFrame(this.glide);
        if (!this.following) return;
        this.following = null;
        this.changed();
    }

    /** Glides the camera to `place` from the side it looks from now, unless the place is in the middle of the view already. */
    go(place) {
        const { view } = this,
            a = this.area(),
            c = view.controls,
            cam = view.camera;
        const size = Math.min(Math.max(place.size * 1.4, VIEW_MIN), VIEW_MAX);
        const to = c.target.clone().set(place.x, a.groundAt(place.x, place.y), a.sizeY - place.y);
        const off = cam.position.clone().sub(c.target);
        const flat = Math.hypot(off.x, off.z);
        const far = size * BACK;
        const slope = Math.atan2(off.y, flat);
        if (this.inView(place) && slope < PITCH[1] + 0.1 && off.length() < far * 1.8 && off.length() > far * 0.5) return;
        const turn = flat > 0.01 ? Math.atan2(off.x, off.z) : 0,
            pitch = Math.min(Math.max(slope, PITCH[0]), PITCH[1]);
        const eye = to.clone().add(
            to
                .clone()
                .set(Math.sin(turn) * Math.cos(pitch), Math.sin(pitch), Math.cos(turn) * Math.cos(pitch))
                .multiplyScalar(far),
        );
        // (over a hill between, not in it)
        const under = [Math.min(Math.max(eye.x, 0), a.sizeX), Math.min(Math.max(a.sizeY - eye.z, 0), a.sizeY)];
        eye.y = Math.max(eye.y, a.groundAt(...under) + 6);
        const from = { eye: cam.position.clone(), at: c.target.clone() };
        const start = performance.now(),
            ms = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : GLIDE_MS;
        cancelAnimationFrame(this.glide);
        const step = now => {
            const t = ms ? Math.min(1, Math.max(0, now - start) / ms) : 1,
                eased = t * t * (3 - 2 * t);
            cam.position.lerpVectors(from.eye, eye, eased);
            c.target.lerpVectors(from.at, to, eased);
            c.update();
            view.invalidate();
            if (t < 1) this.glide = requestAnimationFrame(step);
        };
        this.glide = requestAnimationFrame(step);
    }

    /** Whether `place` is in the middle half of the view. */
    inView(place) {
        const p = this.view.screenAt(place.x, place.y);
        if (!p) return false;
        const r = this.view.renderer.domElement.getBoundingClientRect();
        return Math.abs(p.x - r.left - r.width / 2) < r.width / 4 && Math.abs(p.y - r.top - r.height / 2) < r.height / 4;
    }

    /** Keeps the marks on their places while there are any. */
    draw() {
        if (this.drawing) return;
        const step = () => {
            this.drawing = 0;
            const now = performance.now();
            let any = false;
            for (const s of this.seen.values()) {
                if (!s.person) continue;
                any = true;
                if (!s.mark) {
                    s.mark = el('div', { className: `live-mark${s.person.kind === 'agent' ? ' agent' : ''}` });
                    $('viewport').append(s.mark);
                }
                s.mark.textContent = sender(s.person);
                const p = this.area() && this.view.screenAt(s.place.x, s.place.y);
                const r = $('viewport').getBoundingClientRect();
                s.mark.hidden = !p || p.x < r.left || p.x > r.right || p.y < r.top || p.y > r.bottom;
                if (p)
                    s.mark.style.transform = `translate(${(p.x - r.left).toFixed(1)}px, ${(p.y - r.top).toFixed(1)}px) translate(-50%, -100%)`;
                s.mark.classList.toggle('still', now - s.at > BRIGHT_MS);
            }
            if (any) this.drawing = requestAnimationFrame(step);
        };
        this.drawing = requestAnimationFrame(step);
    }
}
