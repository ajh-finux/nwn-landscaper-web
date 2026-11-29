// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

/** Return null for other tools, or the Select menu for the visible hit.
 * Local properties are a separate, explicit switch to Things. In shared mode
 * the only mutation offered here is the selection controller's semantic removal. */
export function selectContextItems(ctx, shared, x, y) {
    if (ctx.tool() !== 'select' || !shared.selectObjectMenu) return null;
    const thing = ctx.view.pickThing(x, y, true),
        // Keep the existing marker menu when imported tile scenery sits beneath it.
        object = thing == null ? ctx.view.pickObject(x, y) : null,
        identity = object
            ? `object:${object.id}`
            : thing == null
              ? null
              : typeof thing === 'string'
                ? `original:${thing}`
                : `thing:${thing}`;
    if (!identity) return [];
    const items = shared.selectObjectMenu(identity);
    if (!shared.active && !ctx.readOnly() && !object && thing != null && items.length)
        items.unshift({
            label: 'Edit properties',
            run: () => {
                ctx.selectTool('things');
                ctx.thingsTool.pick(thing);
            },
        });
    return items;
}
