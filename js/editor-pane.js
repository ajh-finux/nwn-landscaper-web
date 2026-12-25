// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { store } from './dom.js';

/** The icon artwork shrinks, but the buttons retain an accessible target. */
export function toolbarWindowshade(body, button, storage = store) {
    const key = 'landscaper.sidebarCollapsed';
    let collapsed = storage.get(key) === 'true';
    function sync() {
        body.classList.toggle('toolbar-condensed', collapsed);
        button.title = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
        button.setAttribute('aria-label', button.title);
        button.setAttribute('aria-expanded', String(!collapsed));
    }
    button.onclick = () => {
        collapsed = !collapsed;
        storage.set(key, String(collapsed));
        sync();
    };
    sync();
}

/** The first-look suite's header preference. Keep the editor's controls mounted and their own hidden states intact. */
export function headerModes(bar, button, storage = store) {
    const key = 'finux.suite.headerMode.v1';
    const modes = ['full', 'compact', 'line'];
    const labels = ['Use compact header', 'Collapse header to line', 'Expand header to full'];
    let index = modes.indexOf(storage.get(key));
    if (index < 0) {
        const collapsed = storage.get('finux.suite.topCollapsed.v1') === 'true' || storage.get('finux.landscaper.topCollapsed.v1') === 'true';
        index = collapsed ? 1 : 0;
    }
    function show() {
        bar.dataset.suiteHeaderMode = modes[index];
        button.title = labels[index];
        button.setAttribute('aria-label', button.title);
        button.setAttribute('aria-expanded', String(modes[index] !== 'line'));
    }
    // Leave activation to the native button, without also finishing a drawing in the editor.
    button.onkeydown = event => {
        if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
    };
    button.onclick = () => {
        index = (index + 1) % modes.length;
        show();
        storage.set(key, modes[index]);
    };
    show();
    button.hidden = false;
}
