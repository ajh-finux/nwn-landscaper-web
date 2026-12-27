// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// An area back from the toolset (the engine's docs/DESIGN-round-trip.md): an import of an area the Landscaper exported opens its
// editable area with the toolset's changes merged in, and leaves a note on it (`roundTrip`). This shows the note when the area
// opens, until it is put away, with Keep mine on each clash: where both sides changed the same thing, the toolset's won.
//
// A canvas has a note a piece (`roundTrips`, the engine's docs/DESIGN-canvas-roundtrip.md), with what couldn't come back (`left`)
// and a button that puts all of it back as it was. The engine does both on its own copy, which then opens again.

import { api, failure, json } from './api.js';
import { $, el, say } from './dom.js';

/** What app.js gives this file (initRoundTrip): `area()`, `readOnly()`, `saveSoon()`, `flush()`, `reopen(name)` and
 *  `reopenCanvas(name, piece)`. */
let ctx = null;

/** Whether area `a` has a note to show on opening. */
export const noteToShow = a => !!a?.roundTrip && typeof a.roundTrip === 'object' && !a.roundTrip.seen;

/**
 * Puts clash `i` of area `a`'s note back as the editor had it (a setting's value, light and fog's, the thing, the placeable, the entrance or
 * an original's edit), and marks it
 * undone. False when there is no such clash, or it is undone already. (The engine's `roundtrip::undo` does the same.)
 */
export function keepMine(a, i) {
    const c = a.roundTrip?.clashes?.[i];
    if (!c || c.undone) return false;
    if (c.kind === 'settings' || c.kind === 'atmosphere') {
        const part = c.kind;
        a[part] = { ...(a[part] ?? {}), [c.key]: c.editor };
    } else if (c.kind === 'thing') {
        a.things = [...(a.things ?? []).filter(t => t.id !== c.id), c.editor];
        if (Array.isArray(a.roundTrip.released)) a.roundTrip.released = a.roundTrip.released.filter(id => id !== c.id);
    } else if (c.kind === 'object' || c.kind === 'entrance') {
        const list = c.kind === 'object' ? 'objects' : 'entrances';
        a[list] = [...(a[list] ?? []).filter(o => o.id !== c.id), c.editor];
    } else if (c.kind === 'original' && typeof c.key === 'string') {
        // (an imported area's own object: the editor's edit of it, or none)
        const o = a.originals ?? { removed: [], moved: {}, edited: {} };
        const edited = { ...(o.edited ?? {}) };
        if (c.editor) edited[c.key] = c.editor;
        else delete edited[c.key];
        a.originals = { ...o, edited };
    } else return false;
    c.undone = true;
    return true;
}

/** The note's first line: where the area came back from and how much came with it. */
export function noteSummary(rt) {
    // (A door deleted in the toolset is listed with Keep mine even where you hadn't touched it: `both` false.)
    const c = rt.clashes?.filter(x => x.both !== false).length ?? 0,
        n = (rt.changes?.length ?? 0) + (rt.clashes?.length ?? 0),
        o = rt.toolsetObjects ?? 0;
    const parts = [
        `${n} change${n === 1 ? '' : 's'} from the toolset came in`,
        c ? `${c} of them where you had changed the same thing: the toolset's was used, and Keep mine puts yours back` : null,
        o ? `${o} object${o === 1 ? '' : 's'} placed in the toolset stay${o === 1 ? 's' : ''} in the module` : null,
    ].filter(Boolean);
    return `Opened from ${rt.from || 'the module'}: ${parts.join('; ')}.`;
}

/** A clash in words: what it is, and for a plain value, the toolset's and yours. */
export function clashText(c) {
    const plain = v => ['string', 'number', 'boolean'].includes(typeof v);
    const shown = v => (typeof v === 'string' ? `"${v}"` : String(v));
    return plain(c.toolset) && plain(c.editor) ? `${c.what}: the toolset's ${shown(c.toolset)}, yours ${shown(c.editor)}` : c.what;
}

/** Canvas `a`'s notes, one for each piece that came back: those not put away, or with `all`, every one. */
export const canvasNotes = (a, all = false) => (a?.canvas ? (a.roundTrips ?? []) : []).filter(n => all || !n.seen);

/** A canvas's note in a line: which piece came back, from where, and how much came with it. */
export function pieceSummary(n) {
    if (n.undone) return `${n.name}: put back. The canvas has what it had before.`;
    return noteSummary(n).replace(/^Opened from (.*?): (?=\d)/, (_, from) => `${n.name}, from ${from}: `);
}

/** Asks the engine to put clash `undo` (its index, or `all`) of piece `n.piece`'s note back, then opens the canvas again. */
async function putBack(n, undo, said) {
    const a = ctx.area();
    await ctx.flush();
    // (the engine changes its own copy: what it doesn't have yet would be lost when that one opens)
    if (a.saveBody()) return say(`${a.name} has changes the engine hasn't saved yet: nothing was put back.`);
    const q = new URLSearchParams({ name: a.name, piece: n.piece, undo, base: a.canvas.version });
    try {
        const res = await api(`/api/round-trip?${q}`, { method: 'POST' });
        if (!res.ok) throw new Error(await failure(res));
        await json(res);
    } catch (err) {
        return say(`Couldn't put it back: ${err.message}`);
    }
    await ctx.reopenCanvas(a.name, n.piece);
    // (opened from Pieces, with every note already put away, the dialog isn't filled again by itself)
    if ($('roundTripDialog').open) showRoundTrip(ctx.area(), true);
    say(said);
}

/** A button that runs `go` once at a time; off while the area can only be looked at. */
function noteButton(textContent, off, go) {
    const b = el('button', { type: 'button', textContent, disabled: off || ctx.readOnly() });
    b.onclick = async () => {
        b.disabled = true;
        await go();
        b.disabled = off;
    };
    return b;
}

/** Note `n` of a canvas as the dialog shows it. */
function pieceNote(n) {
    const summary = el('p', { className: 'note', textContent: pieceSummary(n) });
    if (n.undone) return el('section', {}, summary);
    const list = (head, items, className = 'note') =>
        items.length ? [head && el('h3', { textContent: head }), el('ul', { className }, ...items)].filter(Boolean) : [];
    const texts = all => (all ?? []).map(textContent => el('li', { textContent }));
    const clashes = (n.clashes ?? []).map((c, i) => {
        const keep = noteButton(c.undone ? 'Yours is back' : 'Keep mine', !!c.undone, () => putBack(n, i, `${c.what}: yours is back.`));
        return el('li', {}, el('span', { textContent: clashText(c) }), ' ', keep);
    });
    const any = (n.changes?.length ?? 0) + clashes.length > 0;
    return el(
        'section',
        {},
        summary,
        ...list('', texts(n.changes)),
        ...list('Yours can come back', clashes, 'round-trip-clashes'),
        ...list("Couldn't come back", texts(n.left)),
        ...(any
            ? [noteButton('Put the canvas back as it was', false, () => putBack(n, 'all', `${n.name}: the canvas is as it was before.`))]
            : []),
    );
}

/** Shows canvas `a`'s notes: those not put away, or with `all`, every one. */
function showCanvasNotes(a, all) {
    $('piecesBack').hidden = !a.canvas || !a.roundTrips?.length;
    const notes = canvasNotes(a, all);
    if (!notes.length) return;
    $('roundTripWhy').textContent = 'The ground is never taken from the toolset. The next export keeps what was placed there.';
    for (const id of ['roundTripChanges', 'roundTripClashHead', 'roundTripClashes']) $(id).hidden = true;
    $('roundTripPieces').replaceChildren(...notes.map(pieceNote));
    if (!$('roundTripDialog').open) $('roundTripDialog').showModal();
}

/** Shows area `a`'s note, if it has one not put away; a canvas's, one a piece. */
export function showRoundTrip(a, all = false) {
    showCanvasNotes(a, all);
    if (!noteToShow(a)) return;
    $('roundTripPieces').replaceChildren();
    const rt = a.roundTrip;
    $('roundTripWhy').textContent = noteSummary(rt);
    const changes = $('roundTripChanges');
    changes.replaceChildren(...(rt.changes ?? []).map(t => el('li', { textContent: t })));
    changes.hidden = !rt.changes?.length;
    const clashes = $('roundTripClashes');
    clashes.replaceChildren(
        ...(rt.clashes ?? []).map((c, i) => {
            const b = el('button', {
                type: 'button',
                textContent: c.undone ? 'Yours is back' : 'Keep mine',
                disabled: !!c.undone || ctx.readOnly(),
            });
            b.onclick = async () => {
                const open = ctx.area();
                if (!keepMine(open, i)) return;
                b.disabled = true;
                b.textContent = 'Yours is back';
                ctx.saveSoon();
                await ctx.flush();
                // (opened again from its save, so the view, the things and the light all show yours)
                await ctx.reopen(open.name);
                say(`${c.what}: yours is back.`);
            };
            return el('li', {}, el('span', { textContent: clashText(c) }), ' ', b);
        }),
    );
    $('roundTripClashHead').hidden = clashes.hidden = !rt.clashes?.length;
    if (!$('roundTripDialog').open) $('roundTripDialog').showModal();
}

/** Wires the note's dialog: closing it puts the note away (it is kept on the area, seen). */
export function initRoundTrip(c) {
    ctx = c;
    $('piecesBack').onclick = () => showRoundTrip(ctx.area(), true);
    $('roundTripDialog').addEventListener('close', () => {
        const a = ctx.area();
        if (canvasNotes(a).length && !ctx.readOnly()) {
            a.roundTrips = a.roundTrips.map(n => ({ ...n, seen: true }));
            ctx.saveSoon();
        }
        if (!noteToShow(a) || ctx.readOnly()) return;
        a.roundTrip = { ...a.roundTrip, seen: true };
        ctx.saveSoon();
    });
}
