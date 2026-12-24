// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The New area dialog: its size, what kind of ground it starts as (a blank ground, or a starter landscape), its module.

import { TILE } from './area.js';
import { $, el, say } from './dom.js';
import { api, engine } from './api.js';
import { ask } from './ask.js';
import { browserCopy, saveNew } from './save.js';
import { makeArea, hasRoof, START_GROUPS, startOf, startPaints, startSize } from './makearea.js';
import { bigAreaOk } from './webdemo.js';
import { generateNew } from './geomorphui.js';

/** What app.js gives this file (initNewArea): `setArea(a)`, the Things tool (`thingsTool`) and the texture `library`. */
let ctx = null;

// Square sizes to pick, or any width and height (3 to 32 tiles each).
const SIZES = [4, 8, 12, 16, 20, 24, 28, 32];
const showSize = () => {
    for (const o of $('sizeChoices').children)
        o.classList.toggle('active', +o.dataset.size === +$('newW').value && +o.dataset.size === +$('newH').value);
};
const START_DEFAULT = 'flat';

/** The cards of START_GROUPS: a radio a card, all in one group, so the arrow keys move through them as through any radios. */
function startCards() {
    const out = [];
    for (const g of START_GROUPS) {
        const cards = el('div', { className: 'start-cards' });
        cards.setAttribute('role', 'radiogroup');
        cards.setAttribute('aria-label', g.title);
        for (const s of g.starts) {
            const radio = el('input', { type: 'radio', name: 'start', value: s.value, checked: s.value === START_DEFAULT });
            const card = el('label', { className: 'start-card', title: s.text });
            card.dataset.start = s.value;
            card.append(radio, el('span', { className: 'pic' }), el('span', { className: 'name', textContent: s.name }));
            cards.appendChild(card);
        }
        out.push(el('h3', { className: 'start-group', textContent: g.title }), cards);
    }
    return out;
}

/** What the chosen start makes, under the cards, and the Start and Roof heights only where they apply. */
function showStart(value) {
    const s = startOf(value);
    $('startNote').textContent = s ? `${s.name}: ${s.text.charAt(0).toLowerCase()}${s.text.slice(1)}.` : '';
    $('newBaseRow').hidden = !s?.height;
    $('newRoofRow').hidden = !hasRoof(value);
}

/** Wires the New area dialog. `c`: { setArea(a), thingsTool, library } from app.js. */
export function initNewArea(c) {
    ctx = c;
    for (const s of SIZES) {
        const b = document.createElement('button');
        b.type = 'button';
        b.dataset.size = s;
        b.append(`${s}×${s}`, el('small', { textContent: `${s * TILE} m` }));
        b.onclick = () => {
            $('newW').value = $('newH').value = s;
            showSize();
        };
        $('sizeChoices').appendChild(b);
    }
    $('newW').oninput = $('newH').oninput = showSize;
    showSize();

    $('startChoices').replaceChildren(...startCards());
    for (const radio of document.querySelectorAll('input[name=start]')) {
        radio.addEventListener('change', () => {
            if (!radio.checked) return;
            showStart(radio.value);
            const size = startSize(radio.value);
            if (size) {
                $('newW').value = size[0];
                $('newH').value = size[1];
                showSize();
            }
        });
    }
    showStart(START_DEFAULT);
    // The name box starts empty: with the open area's name in it, Create replaced the open area. The dialog's returnValue is
    // cleared too: Escape closes a dialog keeping its last one, and a stale "ok" used to create an area.
    $('btnNew').onclick = () => {
        $('newName').value = '';
        $('newDialog').returnValue = '';
        $('newDialog').showModal();
    };
    // Create makes the area from its own click, not from the dialog's close (which Escape fires too), and only once the name
    // is free or the builder has said to replace the area that has it.
    $('newCreate').onclick = async e => {
        e.preventDefault();
        const form = $('newDialog').querySelector('form');
        if (!form.reportValidity()) return;
        const name = $('newName').value.trim().toLowerCase();
        const button = $('newCreate');
        button.disabled = true;
        try {
            await create(name, form);
        } finally {
            button.disabled = false;
        }
    };
}

/** Asks whether to replace the area called `name`; true to replace it. */
const replaceIt = name =>
    ask({
        title: `Replace ${name}?`,
        text: `There is already an area called ${name}. A new area with that name replaces it: its ground, things and settings are lost.\n\nPick another name to keep it.`,
        ok: `Replace ${name}`,
        danger: true,
    }).then(answer => answer === true);

/** Makes area `name` from the dialog's `form` and opens it. Asks first when an area of that name exists: the engine's list
 *  and this browser's copies are looked at here, and the engine refuses (409) a new area's first save over one it has
 *  unless `replace=1` says the builder agreed. */
async function create(name, form) {
    let replace = false;
    if (await nameTaken(name)) {
        if (!(await replaceIt(name))) {
            $('newName').focus();
            return;
        }
        replace = true;
    }
    const start = new FormData(form).get('start');
    const tiles = v => Math.min(32, Math.max(3, Math.round(+v || 8)));
    const w = tiles($('newW').value),
        h = tiles($('newH').value);
    // (In the browser, an area over 16 by 16 asks first: its export may need more memory than the browser has.)
    if (!(await bigAreaOk(w, h))) return;
    // (the library comes from the engine a moment after the page starts)
    const library = ctx.library;
    if (startPaints(start) && !library.catalog.length && engine.up) await library.load();
    const { area: created, problem } = makeArea({
        name,
        start,
        w,
        h,
        base: Number($('newBase').value) || 0,
        roof: Number($('newRoof').value),
        library,
        module: $('newModule').value.trim().toLowerCase(),
        template: (await ctx.thingsTool.loadMeta()).template,
    });
    if (problem) say(problem);
    // The engine has the last word: an area made since the list was read (another tab, a teammate) is refused with 409.
    if (!(await saveNew(created, replace))) {
        if (!(await replaceIt(name)) || !(await saveNew(created, true))) {
            $('newName').focus();
            return;
        }
    }
    $('newDialog').close('ok');
    ctx.setArea(created);
    if (start === 'geomorphs') await generateNew();
}

/** Whether an area called `name` exists: in the engine's list, or kept in this browser. */
async function nameTaken(name) {
    if (browserCopy(name) !== null) return true;
    try {
        const res = await api('/api/areas');
        if (res.ok) return ((await res.json()).areas ?? []).some(a => a.name === name);
    } catch {
        /* no list: the engine's answer to the save decides */
    }
    return false;
}
