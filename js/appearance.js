// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { $, store } from './dom.js';

const key = 'landscaper.appearance.v1';
const defaults = { uiScale: 100, textSize: 100 };

export function readAppearance(raw) {
    try {
        const data = JSON.parse(raw);
        const scale = value => Number.isInteger(value) && value >= 75 && value <= 150 && value % 5 === 0;
        return {
            uiScale: scale(data?.uiScale) ? data.uiScale : defaults.uiScale,
            textSize: scale(data?.textSize) ? data.textSize : defaults.textSize,
        };
    } catch {
        return { ...defaults };
    }
}

export function initAppearance() {
    const dialog = $('appearanceDialog');
    const uiScale = $('editorUiScale');
    const textSize = $('editorTextSize');
    let current = readAppearance(store.get(key));
    function apply() {
        const style = document.documentElement.style;
        style.setProperty('--editor-ui-scale', current.uiScale / 100);
        style.setProperty('--editor-text-scale', current.textSize / 100);
        document.body.classList.toggle('roomy-tool-labels', current.textSize > current.uiScale * 1.15);
    }
    function show(values) {
        uiScale.value = values.uiScale;
        textSize.value = values.textSize;
    }
    $('btnAppearance').onclick = () => {
        show(current);
        dialog.returnValue = '';
        dialog.showModal();
    };
    $('appearanceDefaults').onclick = () => show(defaults);
    dialog.addEventListener('close', () => {
        if (dialog.returnValue !== 'apply') return;
        current = readAppearance(JSON.stringify({ uiScale: uiScale.valueAsNumber, textSize: textSize.valueAsNumber }));
        store.set(key, JSON.stringify(current));
        apply();
    });
    apply();
}
