// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { el } from './dom.js';

// Logical groups are data: adding a group does not change toolbar capacity or tool IDs.
export const TOOL_GROUPS = [
    {
        id: 'elevation',
        label: 'Elevation',
        tools: ['raise', 'lower', 'smooth'],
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
    function showOptions(state, open) {
        state.open = open;
        state.panel.hidden = !open;
        state.button.setAttribute('aria-expanded', String(open));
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
            button.setAttribute('aria-label', `${group.label}: ${tools[last].label}. Toggle tool options.`);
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
            );
        panel.setAttribute('aria-labelledby', heading);
        button.setAttribute('aria-controls', panel.id);
        button.setAttribute('aria-expanded', 'false');
        const state = { group, button, panel, icon, hint, last: group.tools[0], open: false };
        groupViews.set(group.id, state);
        button.onclick = () => {
            const open = !state.open;
            select(state.last);
            showOptions(state, open);
        };
        root.append(button);
        panels.append(panel);
    }
    document.addEventListener(
        'pointerdown',
        e => {
            let dismissed = false;
            for (const state of groupViews.values()) {
                if (
                    state.open &&
                    e.target.closest?.('[data-tool-group]') !== state.button &&
                    e.target.closest?.(`#${state.panel.id}`) !== state.panel
                ) {
                    showOptions(state, false);
                    dismissed = true;
                }
            }
            // A click used to dismiss a flyout must not also edit the map.
            if (dismissed && e.button === 0 && e.target.closest?.('canvas')) {
                e.preventDefault();
                e.stopImmediatePropagation();
            }
        },
        true,
    );
    document.addEventListener(
        'keydown',
        e => {
            if (e.key !== 'Escape' || e.target.closest?.('input,select,textarea,dialog,[contenteditable]')) return;
            if (![...groupViews.values()].some(state => state.open)) return;
            for (const state of groupViews.values()) showOptions(state, false);
            e.preventDefault();
            e.stopImmediatePropagation();
        },
        true,
    );
    bindings.listeners.add(refreshHints);
    refreshHints();
    return {
        groupFor,
        sync(id) {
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
                showOptions(state, false);
            }
            refreshHints();
        },
    };
}
