// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import { $, say } from './dom.js';

export function initLegacyPurge(ctx, transport) {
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
