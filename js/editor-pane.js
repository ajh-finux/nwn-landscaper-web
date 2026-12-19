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
