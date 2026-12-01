// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { el } from './dom.js';
import { DRAW_TOOLS, drawChoice } from './draw-tools.js';

// Logical groups are data: adding a group does not change toolbar capacity or tool IDs.
export const TOOL_GROUPS = [
    {
        id: 'elevation',
        label: 'Elevation',
        tools: ['raise', 'lower', 'smooth'],
    },
];

export function createToolbox({ root, panels, tools, bindings, setIcon, select, groups = TOOL_GROUPS, draw }) {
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
    let drawState = null;
    function insertDraw() {
        const icon = el('span', { className: 'icon' }),
            hint = el('span', { className: 'key' });
        const button = el('button', { type: 'button', className: 'tool' }, icon, el('span', { textContent: 'Draw' }), hint);
        button.dataset.toolGroup = 'draw';
        const panel = el(
            'section',
            { id: 'drawPanel', className: 'side-panel tool-options-panel', hidden: true },
            el('h3', { id: 'drawHeading', textContent: 'Draw' }),
        );
        const options = el('div', { className: 'tool-group-options' });
        const error = el('p', { className: 'draw-error', textContent: '' });
        error.setAttribute('role', 'alert');
        const state = { button, panel, icon, hint, last: 'road', open: false, pending: false, options: new Map() };
        drawState = state;
        button.setAttribute('aria-controls', panel.id);
        button.setAttribute('aria-expanded', 'false');
        panel.setAttribute('aria-labelledby', 'drawHeading');
        for (const choice of DRAW_TOOLS) {
            const glyph = el('span', { className: 'icon' });
            setIcon(glyph, choice.icon);
            const item = el('button', { type: 'button', className: 'tool' }, glyph, el('span', { textContent: choice.label }));
            item.dataset.draw = choice.id;
            item.onclick = async () => {
                if (state.pending) return;
                state.pending = true;
                error.textContent = '';
                options.setAttribute('aria-busy', 'true');
                for (const option of state.options.values()) option.disabled = true;
                try {
                    if (!(await draw.choose(choice.id)))
                        throw new Error('Draw could not start. Apply or cancel the current edit, or check Layers and try again.');
                    state.last = choice.id;
                    showOptions(state, false);
                } catch (err) {
                    error.textContent = err?.message || String(err || 'Draw could not start. Try again.');
                    // Keep the chooser and existing edit intact on refusal.
                } finally {
                    state.pending = false;
                    options.setAttribute('aria-busy', 'false');
                    for (const option of state.options.values()) option.disabled = false;
                    refreshDraw();
                }
            };
            state.options.set(choice.id, item);
            options.append(item);
        }
        panel.append(options, error);
        button.onclick = () => {
            const open = !state.open;
            for (const group of groupViews.values()) showOptions(group, false);
            showOptions(state, open);
        };
        root.append(button);
        panels.append(panel);
        refreshDraw();
    }
    function refreshDraw() {
        if (!drawState) return;
        const active = draw.active();
        if (drawChoice(active)) drawState.last = active;
        const choice = drawChoice(drawState.last);
        setIcon(drawState.icon, choice.icon);
        drawState.hint.textContent = choice.shortLabel;
        drawState.button.title = 'Draw: ' + choice.label + '. Toggle drawing options.';
        drawState.button.setAttribute('aria-label', drawState.button.title);
        drawState.button.classList.toggle('active', !!active);
        drawState.button.setAttribute('aria-pressed', String(!!active));
        for (const [id, item] of drawState.options) {
            item.classList.toggle('active', active === id);
            item.setAttribute('aria-pressed', String(active === id));
        }
    }
    const allViews = () => [...groupViews.values(), ...(drawState ? [drawState] : [])];
    for (const id of Object.keys(tools)) {
        const group = groupFor(id);
        if (!group) {
            root.append(toolButton(id));
            if (id === 'select' && draw) insertDraw();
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
            for (const state of allViews()) {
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
            if (!allViews().some(state => state.open)) return;
            for (const state of allViews()) showOptions(state, false);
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
                const active = tool === id && !draw?.active();
                button.classList.toggle('active', active);
                button.setAttribute('aria-pressed', String(active));
            }
            for (const state of groupViews.values()) {
                const active = state.group.tools.includes(id);
                if (active) state.last = id;
                state.button.dataset.tool = state.last;
                state.button.classList.toggle('active', active);
                state.button.setAttribute('aria-pressed', String(active));
                showOptions(state, false);
            }
            // A successful Draw start calls sync while the choice is still
            // pending. Only its resolved result may close the chooser.
            if (drawState && !drawState.pending) showOptions(drawState, false);
            refreshDraw();
            refreshHints();
        },
    };
}
