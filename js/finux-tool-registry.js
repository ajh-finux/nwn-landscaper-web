// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

const token = /^[a-z][a-z0-9-]{0,63}$/;
const text = (v, max = 128) => typeof v === 'string' ? v.trim().slice(0, max) : '';

export const viewContext = v => Object.freeze({
    area: text(v?.area), module: text(v?.module), revision: text(v?.revision), access: 'read-only',
});

/** Installed, locally trusted adapters only. Routes come from installers,
 * never from a map, object payload, URL or arbitrary extension message. */
export function toolRegistry() {
    const views = new Map(), routes = new Map();
    function install(view) {
        const id = view?.id, label = text(view?.label, 80);
        const types = [...new Set(Array.isArray(view?.objectTypes) ? view.objectTypes : [])];
        if (typeof id !== 'string' || !token.test(id) || id === 'landscaper' ||
            views.has(id) || !label || view.access !== 'read-only' || typeof view.open !== 'function' ||
            types.some(type => typeof type !== 'string' || !token.test(type) || routes.has(type))) return false;
        views.set(id, Object.freeze({ id, label, open: view.open, types: Object.freeze(types) }));
        for (const type of types) routes.set(type, id);
        return true;
    }
    function uninstall(id) {
        const view = views.get(id);
        if (!view) return false;
        for (const type of view.types) routes.delete(type);
        return views.delete(id);
    }
    function route(raw, context) {
        const object = Object.freeze({ type: text(raw?.type, 64), id: text(raw?.id), area: text(raw?.area) });
        const id = routes.get(object.type);
        return id && object.id && object.area && object.area === viewContext(context).area
            ? Object.freeze({ id, object }) : null;
    }
    return Object.freeze({
        install, uninstall, route, get: id => views.get(id),
        list: () => [...views.values()].map(({id, label}) => Object.freeze({ id, label })),
    });
}
