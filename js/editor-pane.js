// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { store } from './dom.js';
import { bindPaneDisclosure } from './pane-disclosure.js';

/** Windowshade only changes the pane's presentation, never its draft. */
export function paneWindowshade(pane, body, button) {
    return bindPaneDisclosure(button, {
        hidesFocus: active => body.contains?.(active),
        apply(open) {
            body.hidden = !open;
            pane.classList.toggle('windowshaded', !open);
        },
    });
}

/** The icon artwork shrinks, but the buttons retain an accessible target. */
export function toolbarWindowshade(body, button, storage = store) {
    const key = 'landscaper.sidebarCollapsed';
    let collapsed = (storage.get(key) ?? storage.get('finux.toolbar.condensed.v1')) === 'true';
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

/** Add independent windowshades to docked panes without changing child visibility or draft state. */
export function mountMissingPaneWindowshades(panes) {
    for (const pane of panes) {
        if (!pane.matches('section[id], #canvasPanel') || pane.querySelector(':scope > .pane-heading .pane-windowshade, :scope > .shared-panel-heading .pane-windowshade')) continue;
        let header = pane.querySelector(':scope > .pane-heading, :scope > .shared-panel-heading');
        if (!header) {
            const heading = pane.querySelector(':scope > h3');
            header = document.createElement('div');
            header.className = 'pane-heading';
            if (heading) {
                heading.before(header);
                header.append(heading);
            } else {
                const title = document.createElement('h3');
                title.textContent = pane.getAttribute('aria-label') || pane.id;
                header.append(title);
                pane.prepend(header);
            }
            const close = pane.querySelector(':scope > .panel-close');
            if (close) header.append(close);
        }
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'pane-windowshade';
        button.id = pane.id + 'Windowshade';
        button.setAttribute('aria-controls', pane.id);
        const close = header.querySelector('.panel-close, .pane-close-icon, #canvasPanelClose');
        header.insertBefore(button, close || null);
        pane.classList.add('auto-windowshade');
        bindPaneDisclosure(button, {
            hidesFocus: active => pane.contains?.(active) && !header.contains?.(active) &&
                !active.closest?.('.dock-grip'),
            apply(open) { pane.classList.toggle('windowshaded', !open); },
        });
    }
}

/** Shift only when the brush's saved lower-left home cannot fit and the map lane can. */
export function shouldShiftBrush({ availableHeight, upperHeight, lowerOtherHeight, brushHeight, centerWidth, brushWidth, docked, docking, shifted }) {
    return docked && !docking && centerWidth >= brushWidth + 16
        && upperHeight + lowerOtherHeight + brushHeight > availableHeight - (shifted ? 8 : 0);
}
