// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import { ACTIONS, CONTEXTS, FIXED_GESTURES, bindings, refreshBindingHints, bindingStorageKey, formatChord } from './keybindings.js';
import { $, el, store, say } from './dom.js';

export function initKeybindingSettings() {
    let storageKey = 'landscaper.keys.local';
    const dialog = $('keybindingsDialog'),
        rows = $('keybindingRows'),
        message = $('keybindingMessage');
    const fields = new Map();
    function render() {
        rows.replaceChildren();
        fields.clear();
        for (const a of ACTIONS) {
            const available = a.available || `${CONTEXTS[a.context]}${a.local ? ', local only' : ''}`;
            const cell = el('td');
            if (a.editable) {
                const input = el('input', {
                    type: 'text',
                    value: bindings.values[a.id].map(formatChord).join(', '),
                    placeholder: 'Unbound',
                    maxLength: 200,
                });
                input.setAttribute('aria-label', `${a.label} shortcuts`);
                fields.set(a.id, input);
                cell.append(input);
            } else cell.append(el('kbd', { textContent: bindings.label(a.id) }));
            rows.append(el('tr', {}, el('th', { scope: 'row', textContent: a.label }), cell, el('td', { textContent: available })));
        }
        $('fixedBindingRows').replaceChildren(
            ...FIXED_GESTURES.map(([key, label, context]) =>
                el(
                    'tr',
                    {},
                    el('td', {}, el('kbd', { textContent: key })),
                    el('td', { textContent: label }),
                    el('td', { textContent: context }),
                ),
            ),
        );
    }
    function show() {
        render();
        message.textContent = '';
        dialog.showModal();
    }
    function save() {
        try {
            bindings.apply(
                Object.fromEntries(
                    [...fields].map(([id, input]) => [id, input.value.trim() ? input.value.split(',').map(s => s.trim()) : []]),
                ),
            );
            const saved = store.set(storageKey, bindings.serialize());
            message.textContent = saved
                ? 'Bindings saved for this user in this browser.'
                : 'Bindings applied for this page; browser storage is unavailable.';
            render();
        } catch (err) {
            message.textContent = err.message;
        }
    }
    $('btnHelpBindings').onclick = show;
    $('keybindingsApply').onclick = save;
    $('keybindingsDefaults').onclick = () => {
        bindings.reset();
        store.remove(storageKey);
        render();
        message.textContent = 'Default bindings restored.';
    };
    bindings.listeners.add(() => refreshBindingHints());
    refreshBindingHints();
    return {
        show,
        load(me) {
            storageKey = bindingStorageKey(me);
            if (!bindings.load(store.get(storageKey))) say('Invalid saved keybindings were ignored; defaults are active.');
        },
    };
}
