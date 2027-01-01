// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { el } from './dom.js';

// Public texture-foundry.js makeStudy presets, in deterioration / wear / moss / vegetation order.
const conditions = new Map([
    ['default', ['Original paving']],
    ['new', ['New royal square', 0, 0.08, 0.01, 0.35]],
    ['maintained', ['Maintained paving', 15, 0.25, 0.08, 0.45]],
    ['neglected', ['Neglected', 55, 0.55, 0.3, 0.7]],
    ['ruin', ['Ancient ruin', 95, 0.85, 0.65, 0.85]],
]);

function picker(name, options) {
    const select = el('select');
    select.setAttribute('aria-label', name);
    for (const [value, textContent] of options) select.append(el('option', { value, textContent }));
    select.value = options[0][0];
    return select;
}

function study({ MATERIAL_VERSION, materialSettings, createMaterialTileFoundry }) {
    const condition = picker('Condition preset', Array.from(conditions, ([key, [name]]) => [key, name]));
    const environment = picker('Material environment', [['surface', 'Surface world'], ['underdark', 'Underdark']]);
    const channel = picker('Preview channel', [['lit', 'Lit preview'], ['albedo', 'Albedo'], ['normal', 'Normal map']]);
    const size = 128;
    const canvas = el('canvas', { width: size, height: size });
    canvas.style.width = 'min(100%, 256px)';
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('The paving preview requires a 2D canvas.');
    const recipe = el('pre');
    recipe.style.whiteSpace = 'pre-wrap';
    const status = el('output', { role: 'status' });
    const foundry = createMaterialTileFoundry({ limit: 2 });
    let tile;

    function paint() {
        ctx.putImageData(new ImageData(tile[channel.value], size, size), 0, 0);
        canvas.setAttribute('aria-label', conditions.get(condition.value)[0] + ' · ' + environment.value + ' · ' + channel.value);
    }

    function regenerate() {
        const [, deterioration, wear, moss, vegetation] = conditions.get(condition.value);
        const preset = condition.value === 'default' ? {} : { deterioration, wear, moss, vegetation };
        const settings = materialSettings({ ...preset, environment: environment.value });
        tile = foundry.request(settings, 0, 0, size).tile;
        const { tileMetres } = settings;
        recipe.textContent = JSON.stringify({
            format: 'finux-texture-recipe/v1', algorithm: MATERIAL_VERSION, status: 'draft', target: '', notes: '',
            settings, patches: [{ tx: 0, ty: 0, size, worldBounds: [0, 0, tileMetres, tileMetres] }],
        }, null, 2);
        status.textContent = `${tileMetres} m square · Seed ${settings.seed} · ${settings.deterioration}% decay`;
        paint();
    }

    const regenerateButton=el('button',{type:'button',textContent:'Regenerate material'});
    regenerateButton.dataset.suiteMenuControl='foundry-regenerate';
    regenerateButton.onclick=regenerate;
    condition.onchange = environment.onchange = regenerate;
    channel.onchange = paint;
    regenerate();
    const root = el('section', {},
        el('h2', { textContent: 'Synthetic cobblestone' }),
        el('p', { textContent: 'Private local preview · Not installed · Resets on close' }),
        el('label', {}, 'Condition ', condition), el('label', {}, 'Environment ', environment),
        el('label', {}, 'Channel ', channel), regenerateButton, canvas, el('p', {}, status),
        el('details', {}, el('summary', { textContent: 'View recipe · ' + MATERIAL_VERSION }),
            el('p', { textContent: 'Public review 306795359e46d92eb2b90dede29db07ff4383411 · js/texture-foundry-material.js' }), recipe));
    root.style.overflowWrap = 'anywhere';
    return { root, focusTarget: condition, destroy() { regenerateButton.onclick = condition.onchange = environment.onchange = channel.onchange = null; } };
}

export const foundryAdapter = {
    id: 'texture-foundry',
    async open({ signal }) {
        const material = await import('./texture-foundry-material.js');
        signal.throwIfAborted();
        return study(material);
    },
};
