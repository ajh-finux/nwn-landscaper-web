// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

export function initFinuxLegacyPurge(ctx, transport) {
    const dialog = $('legacyPurgeDialog');
    if (!dialog) return;
    const ground = $('legacyPurgeGround'),
        scenery = $('legacyPurgeScenery'),
        grass = $('legacyPurgeGrass');
    const preview = $('legacyPurgePreview'),
        apply = $('legacyPurgeApply'),
        close = $('legacyPurgeClose');
    const status = $('legacyPurgeStatus'),
        report = $('legacyPurgeReport');
    let reviewed = null,
        busy = false;
    const invalidate = () => {
        reviewed = null;
        apply.disabled = true;
        report.textContent = '';
        status.textContent = 'Choose scope and preview.';
    };
    const lock = on => {
        busy = on;
        ground.disabled = scenery.disabled = grass.disabled = preview.disabled = close.disabled = on;
        apply.disabled = on || !reviewed;
    };
    const display = s => {
        report.textContent = [
            'Primary ground: ' + (s.primary || 'not verified'),
            'Ground samples reset: ' + s.groundSamples,
            'Curve underlay entries reset (per curve): ' + s.underlaySamples,
            'Road-owned primary samples retained: ' + s.protectedRoadSamples,
            'Scenery to remove: ' + s.removed.length,
            ...s.removed.map(o => o.identity + ' ' + o.model + ' (' + o.x + ', ' + o.y + ')'),
            'Ambiguous / protected imported objects retained: ' + s.ambiguous.length,
            ...s.ambiguous.map(o => o.identity + ' ' + o.model + ' — ' + o.reason),
            s.note,
        ].join('\n');
    };
    $('btnLegacyPurge').onclick = () => {
        try {
            transport.guard();
            const a = ctx.area();
            if (a.kind !== 'surface') throw new Error('Only outdoor surface areas can be purged');
            grass.replaceChildren(
                ...ctx.library.catalog
                    .filter(t => String(t.category).toLowerCase() === 'grass')
                    .map(t => {
                        const o = document.createElement('option');
                        o.value = t.id;
                        o.textContent = t.name || t.id;
                        return o;
                    }),
            );
            ground.checked = scenery.checked = false;
            invalidate();
            lock(false);
            dialog.showModal();
        } catch (err) {
            say(err.message);
        }
    };
    for (const el of [ground, scenery, grass]) el.onchange = invalidate;
    close.onclick = () => {
        if (!busy) dialog.close();
    };
    dialog.addEventListener('cancel', e => {
        if (busy) e.preventDefault();
    });
    preview.onclick = async () => {
        invalidate();
        const a = ctx.area(),
            revision = transport.revision(),
            session = transport.session();
        const command = {
            type: 'brush',
            tool: 'paint',
            revision,
            legacyPurge: { action: 'preview', ground: ground.checked, scenery: scenery.checked, grass: grass.value },
        };
        lock(true);
        try {
            transport.guard(command);
            const receipt = await transport.submit(command, crypto.randomUUID());
            const s = receipt.result.legacyPurge;
            display(s);
            if (a !== ctx.area() || revision !== transport.revision() || session !== transport.session())
                throw new Error('Map changed; preview again');
            if (s.blocked) status.textContent = s.blocked + ' — no changes made.';
            else if (s.groundSamples || s.underlaySamples || s.removed.length) {
                reviewed = {
                    a,
                    session,
                    command: { ...command, legacyPurge: { ...command.legacyPurge, action: 'apply', base: s.base } },
                    op: crypto.randomUUID(),
                };
                status.textContent = 'Review the counts and affected objects, then Apply.';
            } else status.textContent = 'No eligible changes.';
        } catch (err) {
            status.textContent = err.message;
        } finally {
            lock(false);
        }
    };
    apply.onclick = async () => {
        if (!reviewed || busy) return;
        lock(true);
        try {
            if (reviewed.a !== ctx.area() || reviewed.session !== transport.session()) throw new Error('Map changed; preview again');
            // Keep this operation ID on an interrupted response: retry receives the same receipt.
            transport.guard(reviewed.command);
            const receipt = await transport.submit(reviewed.command, reviewed.op);
            display(receipt.result.legacyPurge);
            status.textContent = receipt.result.changed ? 'Applied as one Undo step.' : 'No changes applied.';
            reviewed = null;
        } catch (err) {
            status.textContent = err.message + ' — preview again if the map changed.';
        } finally {
            lock(false);
        }
    };
}

// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// Area > Clear the original tiles: the dialog over legacy-purge.js. Preview works the plan out and lists what goes; Apply sends
// the previewed plan as one command (edits.js edit, so a live session shares it and undo takes it back), once the plan worked
// out again from the area as it is now still matches the preview.

import { $, el, say } from './dom.js';
import { api } from './api.js';
import { edit } from './edits.js';
import { importOf, planPurge, purgeRefusal } from './legacy-purge.js';

/** The most objects the preview names one by one (the rest are counted). */
const LISTED = 200;

/** Wires the dialog. `ctx`: { area(), readOnly(), catalog() (the texture library's), changed() } from app.js. */
export function initLegacyPurge(ctx) {
    const dialog = $('purgeDialog'),
        report = $('purgeReport'),
        apply = $('purgeApply');
    let source = null,
        previewed = null;
    const opts = () => ({ grass: $('purgeGround').checked ? $('purgeGrass').value || null : null, scenery: $('purgeScenery').checked });
    const reset = () => {
        previewed = null;
        apply.disabled = true;
        report.replaceChildren();
        $('purgeNote').textContent = 'Preview lists what goes; nothing changes until Apply.';
    };
    const fail = text => {
        reset();
        $('purgeNote').textContent = text;
    };

    $('btnPurge').onclick = () => {
        const a = ctx.area();
        if (!a || ctx.readOnly()) return;
        const refused = purgeRefusal(a);
        if (refused) return say(`Clear the original tiles: ${refused}.`);
        const all = ctx.catalog(),
            grass = all.filter(t => /grass/i.test(t.category ?? ''));
        $('purgeGrass').replaceChildren(
            ...(grass.length ? grass : all).map(t =>
                el('option', { value: t.id, textContent: grass.length ? t.name : `${t.category}: ${t.name}` }),
            ),
        );
        source = null;
        reset();
        dialog.showModal();
    };
    for (const id of ['purgeGround', 'purgeGrass', 'purgeScenery']) $(id).onchange = reset;

    /** The plan for the area as it is now, from the engine's record of its import (asked for once each time the dialog opens). */
    async function plan() {
        const a = ctx.area();
        if (!source) {
            const r = await api(`/api/legacy-tiles?name=${encodeURIComponent(importOf(a))}`);
            if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? `the engine answered ${r.status}`);
            source = await r.json();
        }
        return { a, plan: planPurge(a, source, opts()) };
    }

    $('purgePreview').onclick = async () => {
        reset();
        let p;
        try {
            p = await plan();
        } catch (e) {
            return fail(`The engine's record of the import didn't come: ${e.message}.`);
        }
        const { a, plan: r } = p;
        if (r.refused) return fail(`Nothing to clear: ${r.refused}.`);
        const g = r.ground,
            lines = [];
        if (opts().grass)
            lines.push(
                `Ground painted over: ${g.samples} of ${a.materials.length} points` +
                    (g.curves.length ? `; ${g.curved} under ${g.curves.length} roads or streams, which keep grass under them now` : ''),
            );
        if (opts().scenery) lines.push(`Objects taken out: ${r.removed.length}. Kept: ${r.kept.length}.`);
        if (r.note) lines.push(r.note);
        const item = (o, more) =>
            el('li', { textContent: `#${o.id} ${o.model.split(':').pop()} at ${Math.round(o.x)}, ${Math.round(o.y)} m${more}` });
        const list = (title, items, more) =>
            items.length
                ? [
                      el('h3', { textContent: title }),
                      el(
                          'ul',
                          {},
                          ...items.slice(0, LISTED).map(o => item(o, more(o))),
                          items.length > LISTED && el('li', { textContent: `and ${items.length - LISTED} more` }),
                      ),
                  ]
                : [];
        report.replaceChildren(
            ...lines.map(t => el('p', { textContent: t })),
            ...list('Taken out', r.removed, () => ''),
            ...list('Kept', r.kept, o => `: ${o.why}`),
        );
        if (!r.command) {
            $('purgeNote').textContent = 'Nothing here to clear.';
            return;
        }
        previewed = { a, command: JSON.stringify(r.command) };
        apply.disabled = false;
        $('purgeNote').textContent = 'Apply makes this change as one undo step.';
    };

    apply.onclick = async () => {
        if (!previewed || ctx.readOnly()) return;
        const { a, plan: r } = await plan().catch(e => ({ plan: { refused: e.message } }));
        if (a !== previewed.a || r.refused || JSON.stringify(r.command) !== previewed.command)
            return fail('The area changed since the preview: preview again.');
        edit(a, r.command);
        dialog.close();
        ctx.changed();
        say(
            `Original tiles cleared: ${r.ground.samples} ground points painted over, ${r.removed.length} objects taken out. Undo puts them back.`,
        );
    };
}
