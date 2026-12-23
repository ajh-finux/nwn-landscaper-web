// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The Keyboard shortcuts dialog (Help, or F1): every shortcut of the registry (keys.js) in a box a builder can change, the fixed
// keys under them, and the hints on the editor's buttons kept to the keys in use. A change is checked before it is kept (a clash
// names the other action) and saved in this browser for this person; Defaults puts every key back. Not a map change: nothing
// here is shared in a live session. Written by ajh-finux (Finux contributors) for his fork; fitted to this editor.

import { ACTIONS, FIXED_KEYS, keyLabel, keymap, keysStorageKey } from './keys.js';
import { $, el } from './dom.js';

/** The buttons and menu items that name an action's key in their title (and in a `<kbd>`, where they have one). */
const HINTS = {
    btnNew: 'new',
    btnOpen: 'open',
    btnSky: 'sky',
    btnUndo: 'undo',
    btnRedo: 'redo',
    btnWalk: 'walk',
    btnMarkers: 'markers',
    btnPick: 'picker',
    btnPickMix: 'mixPicker',
    btnUnderlay: 'underlay',
};

/** One short line under each group's heading: where its keys work. */
const GROUP_NOTES = {
    Tools: 'Over the map. A tool keeps going until its stroke ends.',
    Area: 'Over the map.',
    Show: 'Over the map.',
    Camera: 'Over the map, with any tool; read before the others.',
    'Selected object': 'With an object selected in Place or Things: these win over the keys above.',
};

/** `original` (a title) with its key hint, first written `(first` with the default key, naming `label` instead; added if none. */
export function hintTitle(original, first, label) {
    const at = original.indexOf(`(${first}`);
    return at < 0 ? `${original} (${label})` : `${original.slice(0, at)}(${label}${original.slice(at + 1 + first.length)}`;
}

/** Puts the keys in use into the tool buttons and the HINTS items: their `.key` or `<kbd>` and their title. */
export function showKeyHints(root = document) {
    for (const a of ACTIONS) {
        const items = a.tool
            ? [...root.querySelectorAll(`#toolButtons .tool[data-tool="${a.tool}"]`)]
            : Object.entries(HINTS)
                  .filter(([, id]) => id === a.id)
                  .map(([elId]) => root.getElementById(elId));
        for (const item of items.filter(Boolean)) {
            item.dataset.title ??= item.title;
            item.title = hintTitle(item.dataset.title, keyLabel(a.keys[0]), keymap.label(a.id));
            const hint = item.querySelector('.key, kbd');
            if (hint) hint.textContent = keymap.keys(a.id).map(keyLabel).join(', ');
        }
    }
}

/**
 * Wires the dialog (`#keysDialog`) to the registry. `store` is dom.js's `store`, `say` the status line. Returns `show()` and
 * `load(me)` (switch to this person's saved keys).
 */
export function initKeysDialog({ store, say }) {
    const dialog = $('keysDialog'),
        groups = $('keysGroups'),
        status = $('keysStatus'),
        save = $('keysSave');
    const boxes = new Map();
    let key = null;

    /** The boxes' keys, for the actions whose box changed: id → key texts. */
    function edits() {
        const out = {};
        for (const [id, box] of boxes) {
            const texts = box.value
                .split(',')
                .map(s => s.trim())
                .filter(Boolean);
            const now = keymap.keys(id).map(keyLabel);
            if (texts.length !== now.length || texts.some((t, i) => t !== now[i])) out[id] = texts;
        }
        return out;
    }
    function check() {
        const problem = keymap.problem(edits());
        status.textContent = problem ?? '';
        status.classList.toggle('err', !!problem);
        save.disabled = !!problem || !Object.keys(edits()).length;
    }
    function render() {
        boxes.clear();
        const byGroup = Map.groupBy(ACTIONS, a => a.group);
        groups.replaceChildren(
            ...[...byGroup].map(([name, actions]) =>
                el(
                    'section',
                    { className: 'keys-group' },
                    el('h3', { textContent: name }),
                    el('p', { className: 'note', textContent: GROUP_NOTES[name] }),
                    ...actions.map(a => {
                        const box = el('input', {
                            type: 'text',
                            value: keymap.keys(a.id).map(keyLabel).join(', '),
                            placeholder: 'no key',
                            maxLength: 120,
                            autocomplete: 'off',
                            spellcheck: false,
                        });
                        box.setAttribute('aria-label', `${a.label}: keys`);
                        box.oninput = check;
                        boxes.set(a.id, box);
                        return el('label', { className: 'keys-row' }, el('span', { textContent: a.label }), box);
                    }),
                ),
            ),
        );
        $('keysFixed').replaceChildren(
            ...FIXED_KEYS.map(([keys, what, where]) =>
                el(
                    'tr',
                    {},
                    el('td', {}, el('kbd', { textContent: keys })),
                    el('td', { textContent: what }),
                    el('td', { textContent: where }),
                ),
            ),
        );
        check();
    }
    function persist() {
        return !!key && store.set(key, keymap.serialize());
    }
    save.onclick = () => {
        try {
            keymap.set(edits());
        } catch (err) {
            status.textContent = err.message;
            status.classList.add('err');
            return;
        }
        render();
        status.textContent = persist()
            ? 'Saved: these keys are yours in this browser.'
            : 'Kept for this page; the browser can’t store them.';
    };
    $('keysDefaults').onclick = () => {
        keymap.reset();
        if (key) store.remove(key);
        render();
        status.textContent = 'Every key is back to its default.';
    };
    keymap.listeners.add(() => showKeyHints());
    showKeyHints();
    return {
        show() {
            if (dialog.open) return;
            render();
            status.textContent = '';
            dialog.showModal();
        },
        load(me) {
            const next = keysStorageKey(me);
            if (next === key) return;
            key = next;
            const dropped = keymap.load(store.get(key));
            if (dropped < 0) say('Your saved shortcuts could not be read: the default keys are on.');
            else if (dropped)
                say(`${dropped} of your shortcuts clash with a newer default or no longer exist: they are back to their defaults.`);
        },
    };
}
