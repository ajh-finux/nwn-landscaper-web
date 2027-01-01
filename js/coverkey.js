// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The ground cover overlay: the ground tinted where cover was painted, a colour a kind, as its plants are too small to see from
// where one builds. On from the Show menu, and by itself while the Paint tool paints cover or takes it off; the two are
// turned off apart, and remembered in this browser.

import { COLOURS, KINDS } from './cover.js';
import { $, el, store } from './dom.js';
import { painting } from './coverpanel.js';

const KEY = 'landscaper.showCover';

/** The overlay after one press of its key: `{ on, hidden }`, `on` from the menu, `hidden` while painting cover (`paints`). */
export function pressed({ on, hidden }, paints) {
    if (on || (paints && !hidden)) return { on: false, hidden: hidden || paints };
    return paints ? { on, hidden: false } : { on: true, hidden };
}

const kept = () => {
    const words = (store.get(KEY) ?? '').split(' ');
    return { on: words.includes('on'), hidden: words.includes('hidden') };
};

/** Wires the overlay of `view`; answers a function to call when the tool may have changed (`tool()`: the one in hand). */
export function initCoverKey({ view, tool }) {
    let state = kept();
    let was = null;
    const paints = () => tool() === 'paint' && painting();
    const show = () => {
        const on = state.on || (paints() && !state.hidden);
        $('showCover').checked = on;
        if (on === was) return;
        was = on;
        $('coverKey').hidden = !on;
        view.setShowCover(on);
    };
    $('showCover').onchange = () => {
        state = pressed(state, paints());
        store.set(KEY, [state.on && 'on', state.hidden && 'hidden'].filter(Boolean).join(' '));
        show();
    };
    const names = KINDS.map(k => {
        const dot = el('i');
        dot.style.background = COLOURS[k];
        return el('span', {}, dot, k[0].toUpperCase() + k.slice(1));
    });
    $('coverKey').replaceChildren(el('b', {}, 'Ground cover'), ...names);
    addEventListener('coverpanel', show);
    show();
    return show;
}
