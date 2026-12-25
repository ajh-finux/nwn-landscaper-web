// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Paint's Replace… (asked for by a builder: "grab the type of ground using the pick, then replace it with one texture or a mix"):
// a click on the ground picks the texture there, and every sample holding it is repainted with what Paint paints now, over the
// whole area or inside an outline drawn first in Fill a shape. One edit by rule (rules.js `replace`), so it undoes in one step
// and reaches a live session as any command does.

import { $, say } from './dom.js';
import { edit } from './edits.js';
import { saveSoon } from './save.js';
import { setShapeTaker, shapeOn, drawingShape } from './shapetool.js';

/** What strokes.js gives: its ctx (app.js's) and paintSource(). */
let ctx = null;
let source = null;
/** Whether the next click on the ground picks the texture to replace. */
let armed = false;
/** The outline the replace keeps inside (area metres), once one is closed, or null; and the area it was drawn on. */
let outline = null;
let outlineArea = null;

/** Whether Replace is waiting for its click. */
export const replacing = () => armed;

const metres = v => Math.round(v * 1000) / 1000;

function showFade() {
    $('replaceFadeOut').textContent = `${(+$('replaceFade').value).toFixed(2).replace(/\.?0+$/, '')} m`;
}

function hint() {
    $('replaceNote').textContent =
        shapeOn() && !outline
            ? 'Outline where to replace (click corners, or Shift-drag a rectangle), then click the ground whose texture goes.'
            : `Click the ground whose texture goes: all of it ${outline ? 'inside the outline' : 'in the area'} becomes what Paint paints now. Escape stops.`;
    say($('replaceNote').textContent);
}

/** Turns Replace on or off; off drops its outline. */
export function setReplacing(on) {
    if (!ctx) return;
    if (on && ctx.readOnly()) {
        say("You are looking at an area you can't change here: nothing can be replaced.");
        on = false;
    }
    armed = on;
    if (!on && outline) ctx.view.setShapeOutline(null);
    outline = null;
    $('btnReplace').classList.toggle('active', on);
    $('btnReplace').setAttribute('aria-pressed', String(on));
    $('replaceRow').hidden = !on;
    ctx.view.renderer.domElement.style.cursor = on ? 'crosshair' : '';
    if (on) hint();
}

/** Wires the Replace… button. `c`: strokes.js's ctx; `paintSource()`: what Paint paints now. */
export function initReplaceTool(c, paintSource) {
    ctx = c;
    source = paintSource;
    $('btnReplace').onclick = () => {
        if (!armed && ctx.picking()) ctx.setPicking(false);
        setReplacing(!armed);
    };
    $('replaceFade').oninput = showFade;
    // (Brush or Fill a shape chosen while Replace waits: an outline closed before no longer holds)
    for (const id of ['paintBrushMode', 'paintShapeMode'])
        $(id).addEventListener('click', () => {
            if (!armed) return;
            if (outline) ctx.view.setShapeOutline(null);
            outline = null;
            hint();
        });
    showFade();
    // (Fill a shape's outline, closed while Replace waits, becomes where it replaces instead of being filled)
    setShapeTaker(points => {
        if (!armed) return false;
        outline = points;
        outlineArea = ctx.area();
        ctx.view.setShapeOutline(points, true);
        hint();
        return true;
    });
}

/** A press on the ground at `p` while Replace waits. Whether it was Replace's (else Fill a shape lays a corner with it). */
export function replaceDown(e, p) {
    if (shapeOn() && !outline && !e.altKey) return false;
    if (drawingShape()) {
        say('Close the outline first (click its first corner or press Enter), or press Escape to drop it.');
        return true;
    }
    if (outline && outlineArea !== ctx.area()) {
        ctx.view.setShapeOutline(null);
        outline = null;
        hint();
        if (shapeOn() && !e.altKey) return false;
    }
    const a = ctx.area(),
        from = a.textureAt(p.x, p.y),
        src = source();
    if (src.error) {
        say(src.error);
        return true;
    }
    const name = id => (id.startsWith('@import:') ? "the imported tiles' ground" : (ctx.library.byId.get(id)?.name ?? id));
    if (src.texture === from) {
        say(`That ground is ${name(from)} already: choose another texture, or a mix, to replace it with.`);
        return true;
    }
    const cmd = {
        type: 'rule',
        action: 'replace',
        from,
        ...(src.mix ? { mix: src.mix } : { texture: src.texture }),
        fade: metres(+$('replaceFade').value),
    };
    if (outline) cmd.shape = outline;
    const r = edit(a, cmd);
    ctx.view.markDirty(r.rect, false);
    if (r.band) ctx.view.markBand();
    ctx.view.syncPalette();
    saveSoon();
    setReplacing(false);
    say(
        r.rect || r.band
            ? `Replaced ${name(from)} with ${src.mix ? 'the mix' : name(src.texture)}. Ctrl+Z takes it back.`
            : `No ${name(from)} to replace there.`,
    );
    return true;
}
