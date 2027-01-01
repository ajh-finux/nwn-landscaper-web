// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { el } from './dom.js';

// Stable review routes. Display names and object payloads never install or select adapters.
const routes = [
    ['atlas', 'Atlas Explorer', 'Atlas'],
    ['worldview', 'NWN GIS', 'GIS'],
    ['landscaper', 'NWN Landscaper', 'Landscaper'],
    ['architect', 'NWN Architect', 'Architect'],
    ['placeables', 'NWN Placeables Browser', 'Library'],
    ['texture-foundry', 'NWN Texture Foundry', 'Foundry'],
];
const home = 'landscaper';

export function suiteRegistry(adapters) {
    const installed = new Map();
    for (const adapter of adapters) {
        const { id, open } = adapter;
        if (id === home || !routes.some(([key]) => key === id) || installed.has(id) || typeof open !== 'function')
            throw new Error('Invalid or duplicate suite adapter');
        installed.set(id, open);
    }
    const items = routes.map(([id, title, short]) =>
        Object.freeze({ id, title, short, available: id === home || installed.has(id), open: installed.get(id) }),
    );
    return Object.freeze({ items: Object.freeze(items), get: id => items.find(item => item.id === id) });
}

/**
 * open builds a detached view. Only the winning request publishes it. Its signal lives until departure.
 * A view with drafts must provide canLeave({to, signal}) and explicitly allow the transition.
 * The editor stays mounted behind the modal and never supplies a mutable document to a companion.
 */
export function switcher(registry, publish, navigate) {
    let active = home;
    let current;
    let pending;

    async function select(id, selection) {
        const item = registry.get(id);
        if (!item?.available) return false;
        const peer = id === 'architect' ? 'placeables' : id === 'placeables' ? 'architect' : null;
        if (selection !== undefined && (active !== peer || !Object.isFrozen(selection))) return false;
        pending?.abort();
        const request = new AbortController();
        const { signal } = request;
        pending = request;
        try {
            if (id === active) {
                publish(item, current?.view);
                return true;
            }
            if (current?.view.canLeave) {
                const allowed = await current.view.canLeave({ to: id, signal });
                if (signal.aborted || allowed !== true) return false;
            }
            // Only the mounted sample view may send a reference to its installed counterpart.
            const options = { signal };
            if (peer && registry.get(peer)?.available) {
                options.selection = selection;
                options.handoff = ref => current?.request === request && !signal.aborted &&
                    ref !== undefined && Object.isFrozen(ref) && (navigate ?? select)(peer, ref);
            }
            const view = id === home ? null : await item.open(options);
            if (signal.aborted) {
                view?.destroy();
                return false;
            }
            if (id !== home && (!view?.root || typeof view.destroy !== 'function')) throw new Error('Invalid suite view');
            current?.request.abort();
            current?.view.destroy();
            current = view ? { view, request } : null;
            active = id;
            publish(item, view);
            return true;
        } catch (error) {
            if (signal.aborted) return false;
            request.abort();
            throw error;
        } finally {
            if (pending === request) pending = null;
        }
    }
    return { select, active: () => active };
}

export function initSuite(menu, dialog, registry, busy, setupMenus) {
    const trigger = menu.querySelector('.menu-btn');
    const list = menu.querySelector('.menu-list');
    const title = el('strong');
    const status = el('span', { role: 'status' });
    const back = el('button', { type: 'button', textContent: 'Return to Landscaper', title: registry.get(home).title });
    const content = el('div', { className: 'suite-content' });
    const bar=el('div', { className: 'suite-bar' }, title, status, back);
    dialog.append(bar, content);
    const controller = switcher(registry, (item, view) => {
        status.textContent = '';
        if (item.id === home) {
            content.replaceChildren();
            dialog.close();
            trigger.focus();
        } else {
            title.textContent = item.title;
            content.replaceChildren(view.root);
            (view.focusTarget ?? back).focus();
        }
    }, choose);
    setupMenus?.({bar,content,active:controller.active,dialog});

    async function choose(id, selection) {
        const item = registry.get(id);
        if (!item?.available || (!dialog.open && busy())) return false;
        if (id !== home) {
            title.textContent = item.title;
            status.textContent = 'Loading…';
            if (!dialog.open) dialog.showModal();
            back.focus();
        }
        try {
            return await controller.select(id, selection);
        } catch (error) {
            title.textContent = registry.get(controller.active()).title;
            status.textContent = error.message;
            return false;
        }
    }

    for (const item of registry.items) {
        const suffix = !item.available ? ' (unavailable)' : item.id === home ? ' (current)' : '';
        const button = el('button', {
            type: 'button', className: 'menu-item', title: item.title,
            textContent: item.short + suffix, disabled: !item.available || item.id === home,
        });
        button.dataset.route = item.id;
        button.setAttribute('aria-label', item.title + suffix);
        button.onclick = () => choose(item.id);
        list.append(button);
    }
    menu.onkeydown = event => {
        if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
    };
    back.onclick = () => choose(home);
    dialog.onkeydown = event => event.stopPropagation();
    dialog.oncancel = event => {
        event.preventDefault();
        return choose(home);
    };
}
