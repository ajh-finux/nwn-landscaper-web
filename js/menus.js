// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The top bar's menus (File, Area, Show, Share, Help, and the version beside the title): one open at a time, closed by a pick, a click elsewhere or Escape.
// From the keyboard: Enter, Space or the down arrow opens one at its first item, the arrows (and Home, End) move through
// its items, Escape closes it and gives the focus back to its button, and Tab out of it closes it.
function closeMenus() {
    for (const m of document.querySelectorAll('.menu')) {
        m.querySelector('.menu-list').hidden = true;
        const btn = m.querySelector('.menu-btn');
        btn.classList.remove('active');
        btn.setAttribute('aria-expanded', 'false');
    }
}
/** A menu's items that can take the focus now: its buttons, ticks and links, shown and not off. */
const menuItems = list =>
    [...list.querySelectorAll('button, input, a[href]')].filter(i => !i.disabled && !i.closest('[hidden]') && i.getClientRects().length);

/** Keep a dropdown within the viewport and give long menus their own scrollbar. */
export function menuViewport(rect, width, height, margin = 6) {
    const availableWidth = Math.max(0, width - 2 * margin);
    const w = Math.min(rect.width, availableWidth);
    const left = Math.max(margin, Math.min(rect.left, width - margin - w));
    const maxHeight = Math.max(0, height - margin - rect.top);
    return { shift: left - rect.left, maxHeight };
}
function fitMenu(list) {
    if (!document.documentElement) return;
    list.style.transform = '';
    list.style.maxHeight = '';
    const width = document.documentElement.clientWidth, height = document.documentElement.clientHeight;
    const initial = menuViewport(list.getBoundingClientRect(), width, height);
    list.style.maxHeight = `${initial.maxHeight}px`;
    // Adding a vertical scrollbar can change intrinsic width. Clamp the final rectangle.
    const fit = menuViewport(list.getBoundingClientRect(), width, height);
    list.style.transform = `translateX(${fit.shift}px)`;
}

/** Wires every `.menu` of the page: opening, closing and moving through it from the keyboard. */
const boundMenus = new WeakSet();
let globalMenusBound = false;
export function initMenus(root=document) {
    for (const m of root.querySelectorAll('.menu')) {
        if (boundMenus.has(m)) continue;
        boundMenus.add(m);
        const btn = m.querySelector('.menu-btn'),
            list = m.querySelector('.menu-list');
        const open = focus => {
            closeMenus();
            list.hidden = false;
            // A right-aligned menu whose button the top bar wrapped to the left opens from its button's left instead of off the page.
            list.classList.remove('menu-flip');
            if (m.classList.contains('menu-right') && list.getBoundingClientRect().left < 0) list.classList.add('menu-flip');
            fitMenu(list);
            btn.classList.add('active');
            btn.setAttribute('aria-expanded', 'true');
            if (focus) menuItems(list)[0]?.focus();
        };
        btn.addEventListener('click', e => {
            e.stopPropagation();
            if (list.hidden)
                open(e.detail === 0); // (detail 0: Enter or Space, not a click)
            else closeMenus();
        });
        btn.addEventListener('keydown', e => {
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                e.stopPropagation(); // (not the camera's arrow too)
                open(true);
            }
        });
        list.addEventListener('keydown', e => {
            const items = menuItems(list),
                at = items.indexOf(document.activeElement);
            const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: items.length - 1 }[e.key];
            if (to !== undefined && items.length) {
                e.preventDefault();
                e.stopPropagation();
                items[(to + items.length) % items.length].focus();
            } else if (e.key === 'Escape') {
                e.stopPropagation();
                closeMenus();
                btn.focus();
            }
        });
        m.addEventListener('focusout', e => {
            if (!list.hidden && e.relatedTarget && !m.contains(e.relatedTarget)) closeMenus();
        });
        // (A menu whose items are ticked stays open: its items say `data-stay`.)
        list.addEventListener('click', e => {
            if (e.target.closest('[data-stay]')) e.stopPropagation();
            else closeMenus();
        });
    }
    if (globalMenusBound) return;
    globalMenusBound = true;
    globalThis.addEventListener('resize', () => {
        for (const list of document.querySelectorAll('.menu-list:not([hidden])')) fitMenu(list);
    });
    document.addEventListener('click', closeMenus);
    document.addEventListener('keydown', e => {
        if (e.key === 'Escape') closeMenus();
    });
}
