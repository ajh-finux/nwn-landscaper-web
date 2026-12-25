// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The Select tool's Ground: a box, circle or lasso dragged on the ground picks a patch of its heights, Copy keeps them, and Paste
// carries a copy under the pointer, drawn at the heights it would give, until a click puts it down (commands.js groundPaste,
// one undo step). The copy is the page's, not the area's: it stays while another area is opened, to paste there. Q and E turn
// it a quarter turn: quarter turns put each sample on a sample, so the patch goes down as it was copied, never resampled.

import { $, say } from './dom.js';
import { keymap } from './keys.js';
import { SPACING } from './area.js';
import { copyGround, groundShape, patchJSON, pastePlan, pastedHeight, pasteCorner, GROUND_FADE_MAX } from './groundcopy.js';

const PICKED = 0xffe17c,
    PASTE = 0x61e5ea;
/** The copied patch: `{ patch, json, from, w, h }` (`from`: the area's name), kept for the page's life. */
let clipboard = null;

/**
 * Sets Ground up. `ctx`: `view`, `area()`, `apply(cmd)`, `editable()`, `on()` (the Select tool is chosen with Ground) and
 * `changed()` (redraw the panel).
 */
export function initGroundSelect(ctx) {
    const view = ctx.view;
    let area = null,
        gesture = null, // { kind, points: [{ x, y }] } in area metres, while dragged
        picked = null, // the shape picked, and its samples (groundShape)
        pasting = false,
        hover = null, // { x, y } where the pointer is on the ground, pasting
        plan = null; // the paste planned with the panel's settings, kept while they stay
    const fields = {
        turn: $('selectGroundTurn'),
        mirror: $('selectGroundMirror'),
        mode: $('selectGroundMode'),
        fade: $('selectGroundFade'),
    };
    fields.fade.max = String(GROUND_FADE_MAX);

    const fade = () => Math.min(GROUND_FADE_MAX, Math.max(0, Number(fields.fade.value) || 0));
    const settings = () => ({ turn: Number(fields.turn.value) / 90, mirror: fields.mirror.checked, mode: fields.mode.value, fade: fade() });
    function planned() {
        if (!clipboard) return null;
        const s = settings(),
            key = JSON.stringify(s);
        if (plan?.key !== key || plan.clip !== clipboard) plan = { key, clip: clipboard, ...pastePlan({ patch: clipboard.json, ...s }) };
        return plan;
    }
    function track() {
        const a = ctx.area();
        if (a === area) return;
        area = a;
        picked = null;
        gesture = null;
    }

    /** The outline of shape `s` (area metres), closed. */
    function outline(s) {
        const a = s.points[0],
            b = s.points.at(-1);
        if (s.kind === 'lasso') return s.points;
        if (s.kind === 'circle') {
            const r = Math.hypot(b.x - a.x, b.y - a.y);
            return Array.from({ length: 64 }, (_, k) => ({
                x: a.x + Math.cos((k * Math.PI) / 32) * r,
                y: a.y + Math.sin((k * Math.PI) / 32) * r,
            }));
        }
        return [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }];
    }
    /** Shape `s`'s outline on the ground, as line segments, a point at most a metre apart so it lies on the hills it crosses. */
    function onGround(s) {
        const a = ctx.area(),
            ring = outline(s),
            out = [];
        for (let k = 0; k < ring.length; k++) {
            const p = ring[k],
                q = ring[(k + 1) % ring.length],
                n = Math.max(1, Math.ceil(Math.hypot(q.x - p.x, q.y - p.y)));
            for (let t = 0; t < n; t++) {
                const x0 = p.x + ((q.x - p.x) * t) / n,
                    y0 = p.y + ((q.y - p.y) * t) / n,
                    x1 = p.x + ((q.x - p.x) * (t + 1)) / n,
                    y1 = p.y + ((q.y - p.y) * (t + 1)) / n;
                out.push([x0, y0, a.groundAt(x0, y0)], [x1, y1, a.groundAt(x1, y1)]);
            }
        }
        return out;
    }
    /** The paste under the pointer as a mesh of lines at the heights it would give, every few samples. */
    function pasteLines() {
        const p = planned(),
            a = ctx.area();
        if (!p || !hover || !a) return [];
        const { i, j } = pasteCorner(p.w, p.h, hover.x, hover.y),
            step = Math.max(2, Math.ceil(Math.max(p.w, p.h) / 64)),
            out = [];
        const z = (u, v) => {
            const si = i + u,
                sj = j + v;
            if (si < 0 || sj < 0 || si >= a.nx || sj >= a.ny) return Number.NaN;
            return pastedHeight(p, v * p.w + u, a.heights[sj * a.nx + si]);
        };
        const seg = (u0, v0, u1, v1) => {
            const z0 = z(u0, v0),
                z1 = z(u1, v1);
            if (Number.isNaN(z0) || Number.isNaN(z1)) return;
            out.push([(i + u0) * SPACING, (j + v0) * SPACING, z0], [(i + u1) * SPACING, (j + v1) * SPACING, z1]);
        };
        for (let v = 0; v < p.h; v++) for (let u = 0; u + 1 < p.w; u++) if (v % step === 0 || v === p.h - 1) seg(u, v, u + 1, v);
        for (let u = 0; u < p.w; u++) for (let v = 0; v + 1 < p.h; v++) if (u % step === 0 || u === p.w - 1) seg(u, v, u, v + 1);
        return out;
    }
    function draw() {
        const on = ctx.on() && !!ctx.area();
        view.setGroundLines('picked', on && (gesture ?? picked?.shape) ? onGround(gesture ?? picked.shape) : null, PICKED);
        view.setGroundLines('paste', on && pasting ? pasteLines() : null, PASTE);
    }

    /** Sets the panel's buttons and lines, and draws. */
    function refresh() {
        track();
        const a = ctx.area();
        const size = s => `${((s.w - 1) * SPACING).toFixed(1)} × ${((s.h - 1) * SPACING).toFixed(1)} m`;
        $('selectGroundInfo').textContent = picked
            ? `Picked ${size(picked.samples)}, ${picked.samples.mask.reduce((n, m) => n + m, 0)} heights.`
            : 'No ground picked: drag a box, circle or lasso on it.';
        $('selectGroundCopied').textContent = clipboard
            ? `Copied ${size(clipboard)} of ${clipboard.from}'s ground.${pasting ? ' Click to put it down; Q and E turn it, Esc stops.' : ''}`
            : 'Nothing copied.';
        $('selectGroundCopy').disabled = !picked;
        $('selectGroundPaste').disabled = !clipboard || !ctx.editable() || pasting || !a;
        $('selectGroundStop').disabled = !pasting;
        view.renderer.domElement.style.cursor = pasting ? 'crosshair' : ctx.on() ? 'default' : '';
        draw();
    }

    function copy() {
        const a = ctx.area();
        if (!picked || !a) return;
        const patch = copyGround(a, picked.shape);
        if (!patch) return say('That holds too little ground to copy.');
        clipboard = { patch, json: patchJSON(patch), from: a.name, w: patch.w, h: patch.h };
        plan = null;
        say(`Copied the ground's heights. Paste puts them down here or in another area.`);
        ctx.changed();
    }
    function startPaste() {
        if (!clipboard || !ctx.editable()) return;
        pasting = true;
        say('Move over the ground and click to put the copy down. Q and E turn it; Esc stops.');
        ctx.changed();
    }
    function stopPaste() {
        if (!pasting) return;
        pasting = false;
        hover = null;
        ctx.changed();
    }
    function put() {
        const p = planned(),
            a = ctx.area();
        if (!p || !hover || !a || !ctx.editable()) return;
        const { i, j } = pasteCorner(p.w, p.h, hover.x, hover.y);
        try {
            ctx.apply({ type: 'groundPaste', patch: clipboard.json, i, j, ...settings() });
            say('Pasted the ground. Ctrl+Z takes it back.');
        } catch (err) {
            say(err.message);
        }
        ctx.changed();
    }
    function turn(by) {
        fields.turn.value = String((((Number(fields.turn.value) + by * 90) % 360) + 360) % 360);
        ctx.changed();
    }

    $('selectGroundCopy').onclick = copy;
    $('selectGroundPaste').onclick = startPaste;
    $('selectGroundStop').onclick = stopPaste;
    for (const f of Object.values(fields)) f.onchange = f.oninput = () => ctx.changed();
    window.addEventListener('pointermove', e => {
        if (gesture) {
            const p = view.pick(e.clientX, e.clientY);
            if (!p) return;
            if (gesture.kind === 'lasso') {
                const last = gesture.points.at(-1);
                if (Math.hypot(p.x - last.x, p.y - last.y) >= 0.3) gesture.points.push({ x: p.x, y: p.y });
            } else gesture.points = [gesture.points[0], { x: p.x, y: p.y }];
            draw();
        } else if (pasting && ctx.on() && e.target === view.renderer.domElement) {
            const p = view.pick(e.clientX, e.clientY);
            hover = p && { x: p.x, y: p.y };
            draw();
        }
    });
    window.addEventListener('pointerup', e => {
        if (!gesture || e.button !== 0) return;
        const g = gesture;
        gesture = null;
        const a = ctx.area(),
            samples = a && g.points.length ? groundShape(a, g) : null;
        picked = samples ? { shape: g, samples } : null;
        ctx.changed();
    });

    return {
        /** A left press on the map, shape `kind` (box, circle or lasso) chosen. */
        down(e, kind) {
            track();
            if (pasting) {
                const p = view.pick(e.clientX, e.clientY);
                if (p) hover = { x: p.x, y: p.y };
                put();
                return;
            }
            const p = view.pick(e.clientX, e.clientY);
            if (!p) return;
            gesture = { kind, points: [{ x: p.x, y: p.y }] };
            draw();
        },
        /** The pointer was let go elsewhere (pointercancel). */
        cancel() {
            gesture = null;
            draw();
        },
        refresh,
        /** Ground was left (another tool, Objects): nothing picked, no paste; the copy stays. */
        hide() {
            gesture = null;
            picked = null;
            pasting = false;
            hover = null;
            view.setGroundLines('picked', null);
            view.setGroundLines('paste', null);
        },
        /** Keys: true when used. */
        key(e) {
            const a = keymap.match(e, 'selected')?.id;
            if (e.key === 'Escape') {
                if (gesture) gesture = null;
                else if (pasting) stopPaste();
                else if (picked) picked = null;
                else return false;
                ctx.changed();
                return true;
            }
            if (pasting && (a === 'selected.left' || a === 'selected.right')) {
                turn(a === 'selected.left' ? 1 : -1);
                return true;
            }
            return false;
        },
        /** What the browser check reads. */
        get state() {
            return { picked: picked && { ...picked.samples, mask: undefined }, copied: !!clipboard, pasting };
        },
    };
}
