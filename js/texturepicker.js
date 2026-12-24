// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The picker of the game's and haks' textures, as thumbnails with a search: a bridge's, an entrance's and a wall's.

import { el } from './dom.js';
import { api } from './api.js';

/** The engine's texture `name` as a picture: `size` its longest side (a thumbnail), else as large as the editor takes. */
export const swatch = (name, size) => `/api/texture/${encodeURIComponent(name)}${size ? `?size=${size}` : ''}`;

/** The game's and haks' surface textures whose names hold any of `words` (`cut`: only cut-out ones), each once: `[{ name, source }]`. */
async function findTextures(words, cut) {
    const found = await Promise.all(
        words.map(async q => {
            try {
                const r = await api(`/api/game-textures?q=${encodeURIComponent(q)}&limit=200${cut ? '&cut=1' : ''}`);
                return r.ok ? ((await r.json()).textures ?? []) : [];
            } catch {
                return [];
            }
        }),
    );
    const seen = new Set();
    return found.flat().filter(t => !seen.has(t.name) && seen.add(t.name));
}

/** The picker open now: `{ part, close }`, or null. */
let picking = null;
/** Closes the picker open now, if any. */
export const closePicker = () => picking?.close();

/** Opens the picker of part `part` under its row: the style's own first, then thumbnails of the game's and haks' textures its
 *  words find (as bridges.js TEXTURE_PARTS), and a search over them all; `cut`: only cut-out ones, for leaves. A click takes one; Escape or a click elsewhere closes it. */
export function openPicker(row, input, [part, label, own, words, ownNote = "style's", cut = false]) {
    const again = picking?.part === part;
    picking?.close();
    if (again) return;
    const search = el('input', {
        type: 'search',
        className: 'bridge-picker-search',
        placeholder: `Search: ${words.slice(0, 2).join(', ')}…`,
        title: "Part of a name: the game's and haks' textures that hold it",
        spellcheck: false,
        autocomplete: 'off',
    });
    const grid = el('div', { className: 'bridge-picker-grid' });
    const pop = el('div', { className: 'bridge-picker', role: 'dialog', ariaLabel: `${label} texture` }, search, grid);
    const tile = (name, note, value) => {
        const b = el(
            'button',
            { type: 'button', className: 'bridge-picker-tile', title: `${name} (${note})` },
            el('img', { loading: 'lazy', alt: '', src: swatch(name, 64) }),
            el('span', { textContent: value ? name : `${name} (${ownNote})` }),
        );
        b.dataset.texture = value;
        if (value === input.value) b.classList.add('chosen');
        b.onclick = () => {
            close();
            input.value = value;
            input.dispatchEvent(new Event('input'));
            input.dispatchEvent(new Event('change'));
        };
        return b;
    };
    // (Only the answer for what is typed now fills the grid: a slow answer for earlier text would replace it.)
    let asked = 0,
        timer = null;
    const fill = async () => {
        const mine = ++asked,
            q = search.value.trim().toLowerCase();
        const list = await findTextures(q ? [q] : words, cut);
        if (mine !== asked) return;
        grid.replaceChildren(
            ...(q ? [] : [tile(own, `the ${ownNote.replace(/'s$/, '')}’s own`, '')]),
            ...list.filter(t => t.name !== own || q).map(t => tile(t.name, t.source === 'game' ? 'game' : `hak ${t.source}`, t.name)),
        );
        if (!grid.children.length)
            grid.append(
                el('p', { className: 'bridge-picker-none', textContent: `No ${cut ? 'cut-out ' : ''}texture's name holds "${q}".` }),
            );
    };
    search.addEventListener('input', () => {
        clearTimeout(timer);
        timer = setTimeout(fill, 200);
    });
    // (Escape closes it wherever the focus is, before the Draw tool's own Escape sees it.)
    const escaped = e => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        e.preventDefault();
        close();
    };
    const away = e => {
        if (!pop.contains(e.target) && !row.contains(e.target)) close();
    };
    function close() {
        clearTimeout(timer);
        pop.remove();
        row.classList.remove('picking');
        document.removeEventListener('pointerdown', away, true);
        document.removeEventListener('keydown', escaped, true);
        if (picking?.part === part) picking = null;
    }
    picking = { part, close };
    row.classList.add('picking');
    row.after(pop);
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('keydown', escaped, true);
    search.focus();
    fill();
}
