import { api } from './api.js';
import { shared } from './canvas-state.js';
import { $, say } from './dom.js';
import { savedDevelopmentRevision } from './save.js';
import { web } from './web.js';
import { createDevelopmentExport, mountDevelopmentExport } from './development-export.js';

export async function initDevelopmentExport(ctx) {
    if (web.on) return;
    const button = $('btnDevelopmentExport');
    const dialog = $('developmentExportDialog');
    const capabilities = await api('/api/development-export', { cache: 'no-store', own: true }).catch(() => null);
    if (!capabilities?.ok) return;
    const profile = await capabilities.json().catch(() => null);
    if (profile?.stageOnly !== true || !Array.isArray(profile.areaIds)) return;
    let controller, unmount;
    const context = () => {
        const area = ctx.area();
        const revision = !shared.active && !ctx.readOnly() && savedDevelopmentRevision(area);
        return revision ? { areaId: area.name, savedRevision: revision } : { areaId: null, savedRevision: null };
    };
    button.hidden = false;
    button.onclick = async () => {
        const area = ctx.area();
        await ctx.flushSave();
        if (!area || area !== ctx.area() || !context().savedRevision) {
            say('Save this area to the local editor before staging. Shared or browser-only drafts cannot be staged.');
            return;
        }
        const transport = async (path, body, { signal } = {}) => {
            const current = context();
            const shown = controller.getState();
            if (current.areaId !== shown.areaId || current.savedRevision !== shown.savedRevision) {
                controller.setContext(current);
                return { status: 'blocked', reason: 'The open area or saved revision changed. Preview again.' };
            }
            const response = await api(path, {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store',
                redirect: 'error', body: JSON.stringify(body), signal, own: true,
            });
            const json = await response.json().catch(() => null);
            if (response.ok || json?.status === 'blocked') return json;
            throw new Error('The Development stage service did not respond.');
        };
        controller = createDevelopmentExport({ allowedAreaIds: profile.areaIds, transport });
        unmount = mountDevelopmentExport($('developmentExportPanel'), controller);
        controller.setContext(context());
        dialog.showModal();
    };
    dialog.addEventListener('close', () => { unmount?.(); controller?.dispose(); });
}
