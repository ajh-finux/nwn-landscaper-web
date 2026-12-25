// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { BARRIER_GROUPS } from './barrier-sections.js';
import { el } from './dom.js';
import { railToolButton, updateRailShortcut } from './rail-button.js';
export { railToolButton } from './rail-button.js';
import { DRAW_TOOLS, drawChoice } from './draw-tools.js';

// Logical groups are data: adding a group does not change toolbar capacity or tool IDs.
export const TOOL_GROUPS = [
    {
        id: 'elevation',
        label: 'Elevation',
        tools: ['raise', 'lower', 'smooth', 'flatten'],
    },
];

export function createToolbox({ root, panels, tools, bindings, setIcon, select, groups = TOOL_GROUPS, draw }) {
    const buttons = new Map(),
        groupViews = new Map();
    const groupFor = id => groups.find(g => g.tools.includes(id));
    const shortcut = () => el('kbd', { className: 'tool-shortcut', ariaHidden: 'true' });
    const caption = (label, badge) => el('span', { className: 'tool-caption' }, label, ...(badge ? [badge] : []));
    const captionLabel = textContent => el('span', { className: 'tool-caption-label', textContent });
    function toolButton(id) {
        const {button,hint}=railToolButton(id,tools[id].label,select,setIcon);
        buttons.set(id, { button, hint });
        return button;
    }
    function showOptions(state, open) {
        state.open = open;
        if (open) state.onOpen?.();
        state.panel.hidden = !open;
        if (!open) state.reset?.();
        state.button.setAttribute('aria-expanded', String(open));
    }
    function refreshHints() {
        for (const [id, { button, hint }] of buttons) {
            const label = updateRailShortcut(hint, id, bindings);
            button.title = `${tools[id].label}: ${tools[id].hint} (${label})`;
            button.setAttribute('aria-label', tools[id].label);
        }
        for (const { group, button, hint, badge, icon, last } of groupViews.values()) {
            setIcon(icon, last);
            hint.textContent = tools[last].label;
            updateRailShortcut(badge, last, bindings);
            button.title = `${group.label}: ${group.tools.map(id => `${tools[id].label} (${bindings.label(`tool.${id}`)})`).join(', ')}`;
            button.setAttribute('aria-label', `${group.label}: ${tools[last].label}. Toggle tool options.`);
        }
    }
    let drawState = null;
    function insertDraw() {
        const icon = el('span', { className: 'icon' }),
            hint = captionLabel('Draw');
        const button = el('button', { type: 'button', className: 'tool' }, icon, caption(hint));
        button.dataset.toolGroup = 'draw';
        const heading = el('h3', { id: 'drawHeading', textContent: 'Draw' });
        const close = el('button', { type: 'button', className: 'pane-close-icon', title: 'Close Draw options' });
        close.setAttribute('aria-label', 'Close Draw options');
        const header = el('div', { className: 'pane-heading' }, heading, close);
        const panel = el('section', { id: 'drawPanel', className: 'side-panel tool-options-panel', hidden: true }, header);
        const options = el('div', { className: 'tool-group-options' });
        const barrierOptions = el('div', { id: 'barrierTypes', className: 'tool-group-options', hidden: true });
        const styles = el('div', { id: 'barrierStyles', className: 'tool-group-options', hidden: true });
        const sections = el('div', { id: 'barrierSections', hidden: true });
        const sectionPick = el('select', { id: 'barrierSectionPick' });
        const sectionPlace = el('button', { type: 'button', textContent: 'Place section' });
        const sectionTitle = el('label', { htmlFor: sectionPick.id, className: 'tool-subheading' });
        sections.append(
            sectionTitle,
            sectionPick,
            sectionPlace,
            el('p', { textContent: 'Place individual pieces on level ground. These models are for visual review.' }),
        );
        const back = el('button', { type: 'button', textContent: 'Back to Draw', hidden: true });
        const error = el('p', { className: 'draw-error', textContent: '' });
        error.setAttribute('role', 'alert');
        const state = { button, panel, icon, hint, open: false, pending: false, options: new Map() };
        let family;
        function showBarrierTypes(open, nextFamily) {
            family = nextFamily;
            options.hidden = open;
            barrierOptions.hidden = !open || !!family;
            styles.hidden = !family;
            sections.hidden = !draw.placeBarrier || !family?.sections.length;
            back.hidden = !open;
            back.textContent = family ? 'Back to Barrier' : 'Back to Draw';
            heading.textContent = family?.label ?? (open ? 'Barrier types' : 'Draw');
            error.textContent = '';
        }
        function chooseFamily(group) {
            const items = group.styles.map(([type, label, iconName]) => {
                const glyph = el('span', { className: 'icon' });
                glyph.setAttribute('aria-hidden', 'true');
                setIcon(glyph, iconName ?? group.icon);
                const item = el('button', { type: 'button', className: 'tool' }, glyph,
                    el('span', { textContent: group.tileLabels?.[type] ?? label }));
                item.title = label;
                item.setAttribute('aria-label', label);
                item.dataset.barrier = type;
                item.onclick = () => start('palisade', type);
                return item;
            });
            styles.replaceChildren(...items);
            sectionTitle.replaceChildren();
            if (group.sectionIcon) {
                const glyph = el('span', { className: 'icon' });
                glyph.setAttribute('aria-hidden', 'true');
                setIcon(glyph, group.sectionIcon);
                sectionTitle.append(glyph);
            }
            sectionTitle.append(el('span', { textContent: 'Place a stock sample' }));
            if (draw.placeBarrier) sectionPick.replaceChildren(...group.sections.map(([label, entries]) =>
                el('optgroup', { label }, ...entries.map(([ref, name]) => el('option', { value: ref, textContent: name }))),
            ));
            showBarrierTypes(true, group);
            (items[0] ?? (draw.placeBarrier ? sectionPick : back)).focus?.();
        }
        state.onOpen = () => {
            if (!Array.from(panels.children).includes(panel)) panels.append(panel);
        };
        state.reset = () => showBarrierTypes(false);
        close.onclick = () => {
            showOptions(state, false);
            button.focus();
        };
        drawState = state;
        button.setAttribute('aria-controls', panel.id);
        button.setAttribute('aria-expanded', 'false');
        panel.setAttribute('aria-labelledby', 'drawHeading');
        async function start(kind, barrierType, placeSection) {
            if (state.pending) return;
            state.pending = true;
            error.textContent = '';
            const menu = placeSection ? sections : family ? styles : options;
            menu.setAttribute('aria-busy', 'true');
            const controls = [...state.options.values(), ...barrierOptions.children, ...styles.children, sectionPick, sectionPlace, back];
            for (const control of controls) control.disabled = true;
            try {
                const started = placeSection ? await placeSection() : await draw.choose(kind, barrierType);
                if (!started)
                    throw new Error('Draw could not start. Apply or cancel the current edit, or check Layers and try again.');
                showOptions(state, false);
            } catch (err) {
                error.textContent = err?.message || String(err || 'Draw could not start. Try again.');
            } finally {
                state.pending = false;
                menu.setAttribute('aria-busy', 'false');
                for (const control of controls) control.disabled = false;
                refreshDraw();
            }
        }
        for (const group of BARRIER_GROUPS) {
            const glyph = el('span', { className: 'icon' });
            glyph.setAttribute('aria-hidden', 'true');
            setIcon(glyph, group.icon);
            const item = el('button', { type: 'button', className: 'tool' }, glyph, el('span', { textContent: group.label }));
            item.title = group.label;
            item.setAttribute('aria-label', group.label);
            item.dataset.barrierGroup = group.icon;
            item.onclick = () => chooseFamily(group);
            barrierOptions.append(item);
        }
        for (const choice of DRAW_TOOLS) {
            const glyph = el('span', { className: 'icon' });
            setIcon(glyph, choice.icon);
            const item = el('button', { type: 'button', className: 'tool' }, glyph, el('span', { textContent: choice.label }));
            item.title = choice.label;
            item.dataset.draw = choice.id;
            item.onclick = choice.id === 'palisade'
                ? () => {
                    showBarrierTypes(true);
                    barrierOptions.firstElementChild?.focus();
                }
                : () => start(choice.id);
            state.options.set(choice.id, item);
            options.append(item);
        }
        back.onclick = () => {
            if (family) {
                const last = [...barrierOptions.children].find(item => item.dataset.barrierGroup === family.icon);
                showBarrierTypes(true);
                last?.focus?.();
            } else {
                showBarrierTypes(false);
                state.options.get('palisade').focus?.();
            }
        };
        sectionPlace.onclick = () => {
            const choice = family?.sections.flatMap(([, entries]) => entries).find(([ref]) => ref === sectionPick.value);
            if (choice) return start('palisade', undefined, () => draw.placeBarrier(...choice));
        };
        panel.append(options, barrierOptions, styles, sections, back, error);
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
        const choice = drawChoice(active);
        setIcon(drawState.icon, choice?.icon ?? 'draw');
        drawState.hint.textContent = choice?.shortLabel ?? 'Draw';
        drawState.button.title = choice ? 'Draw: ' + choice.label + '. Toggle drawing options.' : 'Draw. Toggle drawing options.';
        drawState.button.setAttribute('aria-label', drawState.button.title);
        drawState.button.classList.toggle('active', !!active);
        drawState.button.setAttribute('aria-pressed', String(!!active));
        for (const [id, item] of drawState.options) {
            item.classList.toggle('active', active === id);
            item.setAttribute('aria-pressed', String(active === id));
        }
    }
    const allViews = () => [...groupViews.values(), ...(drawState ? [drawState] : [])];
    const toolOrder = Object.keys(tools);
    if (draw && tools.select) toolOrder.unshift(...toolOrder.splice(toolOrder.indexOf('select'), 1));
    for (const id of toolOrder) {
        const group = groupFor(id);
        if (!group) {
            root.append(toolButton(id));
            if (id === 'select' && draw) insertDraw();
            continue;
        }
        if (groupViews.has(group.id)) continue;
        const icon = el('span', { className: 'icon' }),
            hint = captionLabel(group.label),
            badge = shortcut();
        const button = el('button', { type: 'button', className: 'tool' }, icon, caption(hint, badge));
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
        const state = { group, button, panel, icon, hint, badge, last: group.tools[0], open: false };
        groupViews.set(group.id, state);
        button.onclick = () => {
            const open = !state.open;
            select(state.last);
            showOptions(state, open);
        };
        root.append(button);
        panels.append(panel);
    }
    // Read the rendered toolbar tile instead of guessing from the rail's
    // declared width (its scrollbar and browser chrome can affect that).
    const reference = root.children[0];
    if (reference?.getBoundingClientRect) {
        const matchTileSize = () => {
            const { width, height } = reference.getBoundingClientRect();
            if (width > 0 && height > 0) {
                panels.style.setProperty('--main-tool-width', width + 'px');
                panels.style.setProperty('--main-tool-height', height + 'px');
            }
        };
        matchTileSize();
        if (globalThis.ResizeObserver) new ResizeObserver(matchTileSize).observe(reference, { box: 'border-box' });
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
