// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// An area back from the toolset (the engine's docs/DESIGN-round-trip.md): an import of an area the Landscaper exported opens its
// editable area with the toolset's changes merged in, and leaves a note on it (`roundTrip`). This shows the note when the area
// opens, until it is put away, with Keep mine on each clash: where both sides changed the same thing, the toolset's won.

import { $, el, say } from './dom.js';

/** What app.js gives this file (initRoundTrip): `area()`, `readOnly()`, `saveSoon()`, `flush()` and `reopen(name)`. */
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

/** Shows area `a`'s note, if it has one not put away. */
export function showRoundTrip(a) {
    if (!noteToShow(a)) return;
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
    $('roundTripDialog').addEventListener('close', () => {
        const a = ctx.area();
        if (!noteToShow(a) || ctx.readOnly()) return;
        a.roundTrip = { ...a.roundTrip, seen: true };
        ctx.saveSoon();
    });
}
