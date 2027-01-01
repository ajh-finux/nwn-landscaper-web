// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The Paint panel's ground cover (cover.js paints it): what grows where the brush passes, how much, and whether the ground keeps
// its texture under it. Kept in this browser, the same for every area. A library texture may carry its own (`cover` in its catalog
// entry: { kind, amount }): choosing it sets the row, and choosing one without gives back what the row had, unless changed since.

import { $, store } from './dom.js';
import { COVER_FULL, KINDS } from './cover.js';

const COVER_KEY = 'landscaper.paintCover';
/** How much a new browser starts with (of COVER_FULL): a few here and there. */
const AMOUNT = 12;

let cover = read();
/** The row as it was before a texture carrying cover set it, while nobody has changed it since; else null. */
let before = null;

function read() {
    let o = null;
    try {
        o = JSON.parse(store.get(COVER_KEY) ?? 'null');
    } catch {
        // (as if there were none)
    }
    const amount = Math.round(+o?.amount);
    return {
        kind: KINDS.includes(o?.kind) ? o.kind : 'none',
        amount: amount >= 1 && amount <= COVER_FULL ? amount : AMOUNT,
        only: o?.only === true,
    };
}

/** The cover a stroke or shape on `area` carries: { kind, amount, only }, or undefined when it has none to paint or take off. */
export function coverSource(area) {
    if (cover.kind !== 'none') return { ...cover };
    return cover.only || area.cover ? { kind: 'none', only: cover.only } : undefined;
}

/** Whether the row paints cover, or only takes it off. */
export const painting = () => cover.kind !== 'none' || cover.only;

function set(next) {
    before = null;
    cover = next;
    store.set(COVER_KEY, JSON.stringify(cover));
    show();
    dispatchEvent(new Event('coverpanel'));
}

function show() {
    for (const b of $('coverKinds').querySelectorAll('button')) {
        const on = b.dataset.cover === cover.kind;
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', String(on));
    }
    $('coverAmountRow').hidden = cover.kind === 'none';
    $('coverAmount').value = cover.amount;
    $('coverAmountOut').textContent = `${Math.round((cover.amount / COVER_FULL) * 100)}%`;
    $('coverOnly').checked = cover.only;
    $('coverOnlyWhat').textContent =
        cover.kind === 'none' ? 'Take cover off only, keep the ground’s texture' : 'Cover only, keep the ground’s texture';
}

/** The ground cover library entry `t` carries ({ kind, amount }), or null. */
export function carried(t) {
    const amount = Math.round(+t?.cover?.amount);
    return KINDS.includes(t?.cover?.kind) && amount >= 1 && amount <= COVER_FULL ? { kind: t.cover.kind, amount } : null;
}

/** The builder chose library entry `t` (or undefined) to paint with: the row takes the cover it carries, or gets back its own. */
export function paintChosen(t) {
    const c = carried(t);
    if (c) {
        const was = before ?? cover;
        set({ ...cover, ...c });
        before = was;
    } else if (before) set({ ...before, only: cover.only });
}

/** Wires the Paint panel's ground cover. */
export function initCoverPanel() {
    for (const b of $('coverKinds').querySelectorAll('button')) b.onclick = () => set({ ...cover, kind: b.dataset.cover });
    $('coverAmount').max = COVER_FULL;
    $('coverAmount').oninput = () => set({ ...cover, amount: +$('coverAmount').value });
    $('coverOnly').onchange = () => set({ ...cover, only: $('coverOnly').checked });
    show();
}
