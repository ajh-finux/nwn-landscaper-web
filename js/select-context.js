// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

/** Return null for other tools, or the Select menu for the visible hit.
 * Local properties explicitly switch to Things; object and spline actions
 * otherwise go through their respective selection controllers. */
export function selectContextItems(ctx, shared, x, y) {
    if (ctx.tool() !== 'select' || (!shared.selectObjectMenu && !shared.selectSplineMenu)) return null;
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
    const animation = ctx.thingsTool?.animationMenuFor?.(thing) ?? [];
    const owned = identity ? shared.selectOwnedSplineMenu?.(identity, x, y) : null;
    if (owned != null) return animation.length ? [...animation,...owned] : owned;
    const items = identity ? (shared.selectObjectMenu?.(identity) ?? []) : [];
    // A marker or object with a real menu wins; an ineligible object must not
    // hide a visible spline beneath it.
    if (!items.length) return animation.length ? animation : shared.selectSplineMenu?.(x, y) ?? [];
    if (!shared.active && !ctx.readOnly() && !object && thing != null && items.length)
        items.unshift({
            label: 'Edit properties',
            run: () => {
                ctx.selectTool('things');
                ctx.thingsTool.pick(thing);
            },
        });
    return animation.length ? [...animation,...items] : items;
}
