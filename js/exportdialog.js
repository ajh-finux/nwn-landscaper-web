// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Export to NWN's dialog: the open area's export settings (exportsettings.js), a line under each on what the chosen way does
// and its size here (an option that makes no difference here hidden; its "?" opens its handbook section), and the last
// export's measured size and time. Enter exports with the choices shown, which the area keeps; Esc closes it without exporting.

import { $ } from './dom.js';
import { costs, factsOf, keptOf, lastLine, settingsOf, size, surfaceRow } from './exportsettings.js';
import { CEILING_RELIEF_MOST, reliefOf, texturesOf } from './ceiling.js';

const GROUPS = {
    ground: 'exportGround',
    download: 'exportDownload',
    edge: 'exportEdge',
    tiles: 'exportTiles',
    picture: 'exportPicture',
    trees: 'exportTrees',
    deep_water: 'exportDeepWater',
    fall_sounds: 'exportFallSounds',
    ceiling: 'exportCeiling',
};
/** Each option's row, hidden where it makes no difference (its note null). */
const ROWS = {
    ground: 'exportGroundRow',
    download: 'exportDownloadRow',
    edge: 'exportEdgeRow',
    tiles: 'exportTilesRow',
    picture: 'exportPictureRow',
    trees: 'exportTreesRow',
    deep_water: 'exportDeepWaterOption',
    fall_sounds: 'exportFallSoundsRow',
    ceiling: 'exportCeilingRow',
};
const NOTES = {
    ground: 'exportGroundNote',
    download: 'exportDownloadNote',
    edge: 'exportEdgeNote',
    tiles: 'exportTilesNote',
    picture: 'exportPictureNote',
    trees: 'exportTreesNote',
    deep_water: 'exportDeepWaterNote',
    deep_water_module: 'exportDeepWaterModule',
    fall_sounds: 'exportFallSoundsNote',
    ceiling: 'exportCeilingNote',
};

/** The settings the dialog opened with. */
let shown = null;

/** The settings the dialog shows. */
function chosen() {
    const s = {};
    for (const [key, name] of Object.entries(GROUPS)) {
        const v = document.querySelector(`[name=${name}]:checked`)?.value;
        s[key] = key === 'picture' ? Number(v) : key === 'fall_sounds' || key === 'ceiling' ? v !== 'false' : v;
    }
    // (empty or not a number: the default relief; the textures a comma-separated list, empty: automatic)
    const relief = $('exportCeilingRelief').value.trim();
    s.ceiling_relief = reliefOf({ ceiling_relief: relief === '' ? null : Number(relief) });
    s.ceiling_textures = texturesOf({ ceiling_textures: $('exportCeilingTextures').value.split(',') });
    s.deep_water_surface = surfaceRow(Number($('exportDeepWaterSurface').value));
    // (empty: no short swimmers' row; the area's depths, which the dialog doesn't show, kept)
    const short = $('exportDeepWaterShort').value.trim();
    if (short !== '' && Number.isInteger(+short) && +short >= 0 && +short <= 255) s.deep_water_short_surface = +short;
    if (shown?.short_swim_depths) s.short_swim_depths = shown.short_swim_depths;
    return s;
}

/** The surface row shows only where deep water is walked. */
function showRow() {
    const blocked = chosen().deep_water === 'blocked';
    $('exportDeepWaterRow').hidden = blocked;
    $('exportDeepWaterShortRow').hidden = blocked;
    const ceiling = chosen().ceiling;
    $('exportCeilingReliefRow').hidden = !ceiling;
    $('exportCeilingTexturesRow').hidden = !ceiling;
}

/** Shows what settings `s` cost for an area of facts `f` (and the last export, `last`). */
function showCosts(f, last) {
    const s = chosen();
    const c = costs(f, s, last);
    for (const [key, id] of Object.entries(NOTES)) $(id).textContent = c[key] ?? '';
    for (const [key, id] of Object.entries(ROWS)) $(id).hidden = c[key] == null;
    $('exportTotal').textContent = c.hak == null ? '' : `This export's hak: about ${size(c.hak)}.`;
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
    $('exportDeepWaterShort').value = s.deep_water_short_surface == null ? '' : String(s.deep_water_short_surface);
    $('exportCeilingRelief').value = String(s.ceiling_relief);
    $('exportCeilingRelief').max = String(CEILING_RELIEF_MOST);
    $('exportCeilingTextures').value = s.ceiling_textures.join(', ');
    shown = s;
    showRow();
    // (an import: its original border, or the Landscaper's scenery rebuilt in its place)
    $('exportEdgeOriginal').hidden = !f.import;
    $('exportEdgeBuild').textContent = f.import ? 'Rebuild the edge scenery' : 'Build it';
    $('exportFor').textContent = area.canvas
        ? `For every piece of ${area.name}. The canvas keeps these choices.`
        : `For ${area.name}. The area keeps these choices.`;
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
        // Enter exports from anywhere in the dialog, a radio button included; on a button or a link it does what that does.
        dialog.onkeydown = e => {
            if (e.key !== 'Enter' || e.target.tagName === 'BUTTON' || e.target.tagName === 'A') return;
            e.preventDefault();
            dialog.close('export');
        };
        dialog.addEventListener('close', () => resolve(dialog.returnValue === 'export' ? chosen() : null), { once: true });
        dialog.returnValue = '';
        dialog.showModal();
        $('exportGo').focus();
    });
}
