// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import { el } from './dom.js';

/** Render the same rail button, optionally decorating a previously wired node.
 * Existing IDs, listeners, dataset, and accessibility metadata remain intact. */
export function railToolButton(id, label, select, setIcon, existing = null) {
    const icon = el('span', { className: 'icon' }), hint = el('kbd', { className: 'tool-shortcut', ariaHidden: 'true' });
    const caption = el('span', { className: 'tool-caption' }, el('span', { className: 'tool-caption-label', textContent: label }), hint);
    const button = existing || el('button', { type: 'button', className: 'tool' }, icon, caption);
    if (existing) {
        button.classList.add('tool');
        button.replaceChildren(icon, caption);
    }
    setIcon(icon, id);
    if (!existing) button.dataset.tool = id;
    if (select) button.onclick = () => select(id);
    return { button, hint };
}

export function updateRailShortcut(badge, id, bindings) {
    const label = bindings.label(`tool.${id}`);
    const primary = label.split(', ')[0];
    badge.textContent = primary === 'Unbound' ? '' : primary
        .replace('Ctrl/Cmd+', '⌃').replace('Alt+', '⌥').replace('Shift+', '⇧')
        .replace('ArrowLeft', '←').replace('ArrowRight', '→').replace('ArrowUp', '↑').replace('ArrowDown', '↓');
    return label;
}
