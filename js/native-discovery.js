import { $, say, store } from './dom.js';
import { hostFromDiscovery, share } from './shareui.js';

import { activeAreas } from './sharing-protocol.js';

export function initNativeDiscovery(ctx) {
    const dialog = $('canvasJoin'), list = $('canvasSessions'), input = $('sharedCanvasName');
    let generation = 0;
    const stop = () => { generation++; dialog.close(); };
    const allowed = () => !ctx.busy() && !ctx.kept() && !ctx.me().viewing;
    $('btnCanvas').onclick = () => {
        if (share?.status !== 'off') { say('Already in a live area; use Share live to leave before scanning.'); return; }
        if (!allowed()) { say('Finish the active edit or recovery first.'); return; }
        input.value = ctx.me().team ? ctx.me().name : (store.get('landscaper.shareName') ?? 'Builder');
        input.disabled = !!ctx.me().team;
        list.textContent = '';
        dialog.showModal();
    };
    $('canvasClose').onclick = stop;
    dialog.addEventListener('close', () => { generation++; });
    $('canvasStart').onclick = async () => { if (!allowed()) return; const name = input.value.trim(); stop(); await hostFromDiscovery(name); };
    $('canvasFind').onclick = async () => {
        if (!allowed()) return; const mine = ++generation; list.textContent = 'Scanning active areas…';
        try {
            const result = await activeAreas(ctx.api);
            if (mine !== generation || !dialog.open) return;
            list.textContent = '';
            for (const row of result.rows) {
                const button = document.createElement('button');
                button.type = 'button'; button.textContent = `Join ${row.name} (${row.people} contributors)`;
                button.onclick = async () => {
                    if (!allowed()) { list.textContent = 'Finish the active edit or recovery first.'; return; }
                    store.set('landscaper.shareName', input.value.trim() || 'Builder');
                    stop(); await ctx.open({name: row.name, expectedSession: row.session});
                };
                list.append(button);
            }
            if (result.incomplete) list.append('Some areas could not be checked. Scan again.');
            else if (!result.rows.length) list.textContent = 'No active shared areas. Host a saved area to begin.';
            if (ctx.me().team) list.append(' Invitations from other workspaces are in File → Open → Shared with me.');
        } catch (e) { if (mine === generation && dialog.open) list.textContent = String(e.message ?? e); }
    };
}
