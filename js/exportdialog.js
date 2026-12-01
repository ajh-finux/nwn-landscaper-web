// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Export to NWN's dialog: the open area's export settings (exportsettings.js), what each costs here, and the last export's
// measured size and time. Enter exports with the choices shown, which the area keeps; Esc closes it without exporting.

import { $ } from './dom.js';
import { costs, factsOf, keptOf, lastLine, settingsOf, size, surfaceRow } from './exportsettings.js';

const GROUPS = {
    ground: 'exportGround',
    download: 'exportDownload',
    edge: 'exportEdge',
    tiles: 'exportTiles',
    picture: 'exportPicture',
    trees: 'exportTrees',
    deep_water: 'exportDeepWater',
};
const NOTES = {
    ground: 'exportGroundNote',
    download: 'exportDownloadNote',
    edge: 'exportEdgeNote',
    tiles: 'exportTilesNote',
    picture: 'exportPictureNote',
    trees: 'exportTreesNote',
    deep_water: 'exportDeepWaterNote',
};

/** The settings the dialog shows. */
function chosen() {
    const s = {};
    for (const [key, name] of Object.entries(GROUPS)) {
        const v = document.querySelector(`[name=${name}]:checked`)?.value;
        s[key] = key === 'picture' ? Number(v) : v;
    }
    s.deep_water_surface = surfaceRow(Number($('exportDeepWaterSurface').value));
    return s;
}

/** The surface row shows only where deep water is walked. */
function showRow() {
    $('exportDeepWaterRow').hidden = chosen().deep_water === 'blocked';
}

/** Shows what settings `s` cost for an area of facts `f` (and the last export, `last`). */
function showCosts(f, last) {
    const s = chosen();
    const c = costs(f, s, last);
    for (const [key, id] of Object.entries(NOTES)) $(id).textContent = c[key] ?? '';
    $('exportTotal').textContent = c.hak == null ? '' : `This export's hak: about ${size(c.hak)}, from the last export's.`;
}

/**
 * Opens the dialog for `area`: resolves with the settings chosen when the builder exports, or null when they close it.
 * The settings are only shown here; the caller saves them with the area.
 */
export function askExportSettings(area) {
    const dialog = $('exportDialog');
    const f = factsOf(area, keptOf(area));
    const s = settingsOf(area);
    for (const [key, name] of Object.entries(GROUPS))
        for (const r of document.querySelectorAll(`[name=${name}]`)) r.checked = r.value === String(s[key]);
    $('exportDeepWaterSurface').value = String(s.deep_water_surface);
    showRow();
    $('exportTilesRow').hidden = !f.import;
    // (an import: its original border, or the Landscaper's scenery rebuilt in its place)
    $('exportEdgeOriginal').hidden = !f.import;
    $('exportEdgeBuild').textContent = f.import ? 'Rebuild the edge scenery' : 'Build it';
    $('exportFor').textContent = area.canvas
        ? `For every piece of ${area.name}. The canvas keeps these choices.`
        : `For ${area.name}. The area keeps these choices, so Enter exports the same way next time.`;
    const last = area.lastExport ?? null;
    $('exportLast').textContent = lastLine(last);
    showCosts(f, last);
    const form = dialog.querySelector('form');
    form.onchange = () => {
        showRow();
        showCosts(f, last);
    };
    form.oninput = form.onchange;
    return new Promise(resolve => {
        // Enter exports from anywhere in the dialog, a radio button included; on a button it does what the button does.
        dialog.onkeydown = e => {
            if (e.key !== 'Enter' || e.target.tagName === 'BUTTON') return;
            e.preventDefault();
            dialog.close('export');
        };
        dialog.addEventListener('close', () => resolve(dialog.returnValue === 'export' ? chosen() : null), { once: true });
        dialog.returnValue = '';
        dialog.showModal();
        $('exportGo').focus();
    });
}
