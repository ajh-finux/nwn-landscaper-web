// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { api, failure } from './api.js';
import { $, el } from './dom.js';
import { shared } from './canvas-state.js';

/** No geographic relationship is inferred from a tag or a map's dimensions. */
export function transitionTargets(area, link, rows) {
    const matches = [];
    for (const row of rows) {
        if (row.module !== area.module) continue;
        for (const tag of row.tags ?? []) {
            if (tag.kind === link.kind && tag.tag === link.tag) matches.push(row);
        }
    }
    return matches;
}

/** Shared file navigation is a host operation; the selected workspace is never changed here. */
export function navigationAllowed(session, me, workspace) {
    return (
        (me.viewing || me.user) === workspace && (!session.active || (session.host === true && session.connected === true && !me.viewing))
    );
}

export function unchangedForNavigation(before, after, dirty) {
    return before === after && !dirty;
}

export function initModuleOverview(ctx) {
    const dialog = $('moduleOverviewDialog');
    const status = $('moduleOverviewStatus');
    const list = $('moduleOverviewList');
    const modules = $('moduleOverviewModule');
    let data = null;
    let generation = 0;

    function render() {
        if (!data) return;
        list.textContent = '';
        const allowed = navigationAllowed(shared, ctx.me(), data.workspace);
        const rows = data.areas.filter(a => a.module === modules.value);
        status.textContent =
            `Workspace: ${data.workspace}. No geographic layout recorded. Native/original transitions are not enumerated. In-game reconciliation unknown. ` +
            (data.unavailable ? `${data.unavailable} map(s) unavailable. ` : '') +
            (!allowed ? 'Only the connected shared host may open areas, in the selected workspace.' : '');
        for (const a of rows) {
            const card = el('section', { className: 'module-overview-card' });
            const info = el('div', {});
            const open = el('button', { type: 'button', textContent: a.name + (a.name === ctx.area()?.name ? ' (open)' : '') });
            open.disabled = !allowed || a.name === ctx.area()?.name;
            open.onclick = () => {
                if (!navigationAllowed(shared, ctx.me(), data.workspace)) {
                    render();
                    return;
                }
                dialog.close();
                void ctx.openArea({ name: a.name, catalog: { workspace: data.workspace, revision: a.revision } }, false);
            };
            info.append(open, el('p', { textContent: `${a.tiles} × ${a.tilesY} tiles · ${a.kind} · ${a.sourceKind}` }));
            const details = el('details', {}, el('summary', { textContent: 'Identity and provenance' }));
            const line = value => el('p', { textContent: value });
            details.append(
                line(`Identity: ${a.id}${a.identityKind === 'legacy-name' ? ' (legacy name; replacement identity not recorded)' : ''}`),
                line(`Source tool: ${a.sourceTool}; catalog reader ${data.catalogToolVersion}`),
                line(`Document SHA-256: ${a.documentSha256}`),
                line(`Working version: ${a.workingVersion === 'none' ? 'no working copy' : a.workingVersion}`),
                line(`Catalog revision: ${a.revision}`),
                line('In-game edits / reconciliation: unknown'),
            );
            const n = a.nativeSnapshot;
            if (n) {
                details.append(
                    line(`Kept native area: ${n.areaResref ?? 'unknown'} (${n.sourceTool}); original module SHA-256 unknown`),
                    line(`Recorded import time (Unix seconds): ${n.importedAt ?? 'unknown'}`),
                    line(`Import record SHA-256: ${n.recordSha256 ?? 'unavailable'}`),
                    line(`ARE SHA-256: ${n.areSha256 ?? 'unavailable'}`),
                    line(`GIT SHA-256: ${n.gitSha256 ?? 'unavailable'}`),
                    line(`HAK list SHA-256: ${n.haksSha256 ?? 'unavailable'}; talk table record SHA-256: ${n.tlkSha256 ?? 'unavailable'}`),
                );
            } else details.append(line('Kept native area snapshot: unavailable'));
            info.append(details);
            const transitions = el('div', {});
            transitions.append(el('b', { textContent: 'Recorded editor transitions' }));
            if (!a.links.length) transitions.append(line('None recorded (native/original transitions not enumerated).'));
            for (const link of a.links) {
                const matches = transitionTargets(a, link, rows);
                const destination = matches.length === 1 ? matches[0].name : matches.length ? 'ambiguous' : 'unresolved / outside catalog';
                transitions.append(line(`${link.fromTag || '(unnamed)'} → ${link.tag} (${link.kind}): ${destination}`));
            }
            info.append(transitions);
            card.append(info);
            list.append(card);
        }
        if (!rows.length) list.textContent = 'No available areas in this workspace.';
    }

    async function refresh() {
        const mine = ++generation;
        const previous = modules.value;
        data = null;
        list.textContent = '';
        modules.textContent = '';
        status.textContent = 'Loading module catalog…';
        try {
            const response = await api('/api/module-catalog', { cache: 'no-store' });
            if (!response.ok) throw new Error(await failure(response));
            const result = await response.json();
            if (mine !== generation || !dialog.open) return;
            if (result.schema !== 'landscaper-module-catalog/v1' || !Array.isArray(result.areas))
                throw new Error('Unsupported module catalog response');
            if ((ctx.me().viewing || ctx.me().user) !== result.workspace)
                throw new Error('Workspace changed; refresh after selecting your workspace through File Open.');
            data = result;
            for (const name of [...new Set(result.areas.map(a => a.module))].sort()) modules.add(new Option(name, name));
            const preferred = previous || ctx.area()?.module;
            if ([...modules.options].some(o => o.value === preferred)) modules.value = preferred;
            render();
        } catch (err) {
            if (mine === generation && dialog.open) status.textContent = `Catalog unavailable: ${err.message}`;
        }
    }

    $('btnModuleOverview').onclick = () => {
        dialog.showModal();
        void refresh();
    };
    $('moduleOverviewRefresh').onclick = refresh;
    modules.onchange = render;
    dialog.addEventListener('close', () => {
        generation++;
        data = null;
    });
}
