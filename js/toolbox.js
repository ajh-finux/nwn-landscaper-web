// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { el } from './dom.js';

// Logical groups are data: adding a group does not change toolbar capacity or tool IDs.
export const TOOL_GROUPS = [
    {
        id: 'elevation',
        label: 'Elevation',
        tools: ['raise', 'lower', 'smooth'],
        note: 'Choose an elevation tool. Brush size and strength stay in the toolbar.',
    },
];

export function createToolbox({ root, panels, tools, bindings, setIcon, select, groups = TOOL_GROUPS }) {
    const buttons = new Map(),
        groupViews = new Map();
    const groupFor = id => groups.find(g => g.tools.includes(id));
    function toolButton(id) {
        const tool = tools[id],
            icon = el('span', { className: 'icon' }),
            hint = el('span', { className: 'key' });
        setIcon(icon, id);
        const button = el('button', { type: 'button', className: 'tool' }, icon, el('span', { textContent: tool.label }), hint);
        button.dataset.tool = id;
        button.onclick = () => select(id);
        buttons.set(id, { button, hint });
        return button;
    }
    function refreshHints() {
        for (const [id, { button, hint }] of buttons) {
            hint.textContent = bindings.label(`tool.${id}`);
            button.title = `${tools[id].hint} (${hint.textContent})`;
        }
        for (const { group, button, hint, icon, last } of groupViews.values()) {
            setIcon(icon, last);
            hint.textContent = `${tools[last].label} · ${bindings.label(`tool.${last}`)}`;
            button.title = `${group.label}: ${group.tools.map(id => `${tools[id].label} (${bindings.label(`tool.${id}`)})`).join(', ')}`;
            button.setAttribute('aria-label', `${group.label}: ${tools[last].label}. Open tool options.`);
        }
    }
    for (const id of Object.keys(tools)) {
        const group = groupFor(id);
        if (!group) {
            root.append(toolButton(id));
            continue;
        }
        if (groupViews.has(group.id)) continue;
        const icon = el('span', { className: 'icon' }),
            hint = el('span', { className: 'key' });
        const button = el('button', { type: 'button', className: 'tool' }, icon, el('span', { textContent: group.label }), hint);
        button.dataset.toolGroup = group.id;
        button.dataset.tool = group.tools[0];
        const heading = `${group.id}Heading`,
            panel = el(
                'section',
                { id: `${group.id}Panel`, className: 'side-panel tool-options-panel', hidden: true },
                el('h3', { id: heading, textContent: group.label }),
                el('div', { className: 'tool-group-options' }, ...group.tools.map(toolButton)),
                el('p', { className: 'note', textContent: group.note }),
            );
        panel.setAttribute('aria-labelledby', heading);
        button.setAttribute('aria-controls', panel.id);
        button.setAttribute('aria-expanded', 'false');
        const state = { group, button, panel, icon, hint, last: group.tools[0] };
        groupViews.set(group.id, state);
        button.onclick = () => select(state.last);
        root.append(button);
        panels.append(panel);
    }
    bindings.listeners.add(refreshHints);
    refreshHints();
    return {
        groupFor,
        sync(id, blocked = false) {
            for (const [tool, { button }] of buttons) {
                button.classList.toggle('active', tool === id);
                button.setAttribute('aria-pressed', String(tool === id));
            }
            for (const state of groupViews.values()) {
                const active = state.group.tools.includes(id);
                if (active) state.last = id;
                state.button.dataset.tool = state.last;
                state.button.classList.toggle('active', active);
                state.button.setAttribute('aria-pressed', String(active));
                state.panel.hidden = !active || blocked;
                state.button.setAttribute('aria-expanded', String(!state.panel.hidden));
            }
            refreshHints();
        },
    };
}
