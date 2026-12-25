// SPDX-License-Identifier: MIT
import { applyLayerOperation, layerOrderSnapshot, orderedLayers } from './authoring-layers.js';

// DOM adapter; the caller owns document, history, and participant selection.
let nextRangeId = 0;
export function mountLayerPanel(container, { getState, getActive, onOperation, onActive, onExport, onImport, compactRanges = false, inspectionLayers }) {
    const doc = container.ownerDocument;
    const root = doc.createElement('section');
    root.className = 'authoring-layer-panel';
    container.append(root);
    const el = (tag, text, parent = root) => {
        const node = doc.createElement(tag);
        if (text !== undefined) node.textContent = text;
        parent.append(node);
        return node;
    };
    const button = (parent, text, action, disabled = false) => {
        const b = el('button', text, parent);
        b.type = 'button';
        b.disabled = disabled;
        b.addEventListener('click', action);
        return b;
    };
    let destroyed = false,
        pending = false,
        errorMessage = '',
        settingsId = null,
        settings = null,
        settingsButton = null,
        drag = null,
        indicator = null;
    const grips = new Map();
    function clearIndicator() {
        if (indicator) {
            indicator.removeAttribute('data-insertion');
            indicator = null;
        }
    }
    function cancelDrag() {
        clearIndicator();
        drag = null;
    }
    function closeSettings(focus = false) {
        const oldId = settingsId,
            oldSettings = settings,
            oldButton = settingsButton;
        // Blur/change can synchronously commit a rename and rebuild the panel.
        // Clear ownership first, and never remove a group created by that refresh.
        settingsId = settings = settingsButton = null;
        oldButton?.setAttribute('aria-expanded', 'false');
        const focused = doc.activeElement;
        // Commit a dirty focused input before detaching it. In particular, do
        // not trigger its change handler in the middle of Element.remove().
        if (focused && oldSettings?.contains(focused)) focused.blur();
        oldSettings?.remove();
        if (focus && oldButton && !settings) {
            const gear = oldButton.isConnected ? oldButton : root.querySelector(`[data-layer-id="${oldId}"] .layer-gear`);
            gear?.focus();
        }
    }
    function outside(event) {
        if (!settings) return;
        const gear = event.target.closest?.('.layer-gear');
        if (gear && root.contains(gear)) {
            // Keep the pressed gear attached until click. Native pointer focus
            // would otherwise blur a dirty rename, refreshing away the target
            // between pointerdown and pointerup. The click owns dismissal.
            if (event.button === 0 && settings.contains(doc.activeElement)) event.preventDefault();
            return;
        }
        if (!settings.contains(event.target) && !settingsButton.contains(event.target)) closeSettings();
    }
    function handleEscape(event) {
        if (event.key !== 'Escape' || (!settings && !drag)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        cancelDrag();
        closeSettings(true);
    }
    doc.addEventListener?.('pointerdown', outside, true);
    doc.addEventListener?.('keydown', handleEscape, true);

    // Some consumers catch command failures and report them in their own
    // status. Check the acknowledged state too, so that a swallowed rejection
    // never masquerades as a successful edit in this panel.
    const matches = (actual, expected, op) => {
        if (!actual) return false;
        if (op.type === 'reorder') {
            return JSON.stringify(layerOrderSnapshot(actual)) === JSON.stringify(layerOrderSnapshot(expected));
        }
        const id = op.type === 'add' ? op.layer.id : op.id;
        const a = actual.layers.find(l => l.id === id);
        const b = expected.layers.find(l => l.id === id);
        if (op.type === 'remove') return !a;
        if (!a || !b) return false;
        if (op.type === 'add') return a.name === b.name && a.kind === b.kind;
        return Object.keys(op.patch).every(k =>
            k === 'properties'
                ? Object.keys(op.patch.properties).every(key => JSON.stringify(a.properties[key]) === JSON.stringify(b.properties[key]))
                : JSON.stringify(a[k]) === JSON.stringify(b[k]),
        );
    };
    const run = (op, focusId = null, rangeFocus = null) => {
        if (pending || destroyed) return;
        const finish = error => {
            if (destroyed) return;
            pending = false;
            errorMessage = error ? String(error.message ?? error) : '';
            refresh();
            if (focusId) grips.get(focusId)?.focus();
            // A committed range recreates its row. Preserve keyboard focus on
            // that same control, not the detached previous input.
            if (rangeFocus && settingsId === rangeFocus.id)
                settings?.querySelector('[data-layer-range="' + rangeFocus.field + '"]')?.focus();
        };
        try {
            const before = getState();
            const expected = applyLayerOperation(before, op).state;
            if (JSON.stringify(before) === JSON.stringify(expected)) return;
            pending = true;
            const result = onOperation(op);
            if (result && typeof result.then === 'function') {
                // Shared guest receipts can precede their authoritative patch.
                Promise.resolve(result)
                    .then(async value => {
                        if (value === false) throw new Error('Layer edit was rejected');
                        for (let attempt = 0; attempt < 30 && !destroyed; attempt++) {
                            if (matches(getState(), expected, op)) return;
                            await new Promise(resolve => setTimeout(resolve, 100));
                        }
                        if (!destroyed) throw new Error('Layer edit was rejected or not acknowledged; check the editor status.');
                    })
                    .then(() => finish(null), finish);
            } else {
                if (result === false || !matches(getState(), expected, op))
                    throw new Error('Layer edit was rejected; check the editor status.');
                finish(null);
            }
        } catch (error) {
            finish(error);
        }
    };
    async function interchange(action) {
        if (pending || destroyed) return;
        pending = true;
        try {
            await action();
            errorMessage = '';
        } catch (error) {
            errorMessage = String(error?.message ?? error);
        } finally {
            pending = false;
            refresh();
        }
    }
    function move(id, beforeId, expected, focusId = null) {
        run({ type: 'reorder', id, beforeId, expected }, focusId);
    }
    function refresh() {
        if (destroyed) return;
        cancelDrag();
        grips.clear();
        settings = settingsButton = null;
        root.replaceChildren();
        el('h3', 'Layers');
        const error = el('p', errorMessage);
        error.className = 'layer-error';
        error.setAttribute('role', 'alert');
        const state = getState();
        if (!state) {
            settingsId = null;
            return;
        }
        const layers = orderedLayers(state).filter(l => !inspectionLayers || inspectionLayers.has(l.id));
        if (!layers.some(l => l.id === settingsId)) settingsId = null;
        if (!inspectionLayers) {
            const toolbar = el('div');
            toolbar.className = 'layer-toolbar';
            const newName = el('input', undefined, toolbar);
            newName.placeholder = 'New layer';
            newName.maxLength = 256;
            newName.setAttribute('aria-label', 'New layer name');
            const kind = el('select', undefined, toolbar);
            kind.setAttribute('aria-label', 'New layer kind');
            for (const [value, label] of [
                ['vector', 'Vector'],
                ['reference', 'Reference images'],
                ['objects', 'Objects'],
                ['seasonal', 'Seasonal'],
            ]) {
                const option = el('option', label, kind);
                option.value = value;
            }
            button(
                toolbar,
                'Add',
                () => {
                    const name = newName.value.trim();
                    if (!name) return;
                    let id;
                    do {
                        id =
                            'layer-' +
                            (doc.defaultView?.crypto?.randomUUID?.() ?? Date.now().toString(36) + '-' + Math.random().toString(36).slice(2));
                    } while (getState().layers.some(l => l.id === id));
                    run({ type: 'add', layer: { id, name, kind: kind.value, order: Math.max(0, ...layers.map(l => l.order)) + 1 } });
                },
                pending,
            );

            if (onImport) {
                const file = el('input', undefined, toolbar);
                file.type = 'file';
                file.accept = '.json,application/json';
                file.hidden = true;
                file.setAttribute('aria-label', 'Choose whole-layer bundle');
                file.addEventListener('change', () => {
                    const selected = file.files?.[0];
                    file.value = '';
                    if (selected) void interchange(() => onImport(selected));
                });
                button(toolbar, 'Import layer', () => file.click(), pending);
            }

        }

        function openSettings(l, gear, row) {
            closeSettings();
            // Closing the previous gear can commit a rename and replace rows.
            // Use the new row's own handler rather than anchoring to stale DOM.
            if (row.isConnected === false) {
                if (!settings && root.isConnected) root.querySelector(`[data-layer-id="${l.id}"] .layer-gear`)?.click();
                return;
            }
            settingsId = l.id;
            settingsButton = gear;
            gear.setAttribute('aria-expanded', 'true');
            // In-flow, anchored popover avoids clipping in either scrollable
            // panel. Only the selected gear can have an open settings group.
            settings = doc.createElement('div');
            settings.className = 'layer-settings';
            settings.setAttribute('role', 'group');
            settings.setAttribute('aria-label', l.name + ' settings');
            row.after(settings);
            const patch = (patch, rangeFocus = null) => run({ type: 'update', id: l.id, patch }, null, rangeFocus);
            const header = el('div', undefined, settings);
            header.className = 'layer-settings-header';
            el('strong', l.name, header);
            button(header, 'Close', () => closeSettings(true));
            const label = (text, control) => {
                const wrap = el('label', undefined, settings);
                el('span', text, wrap);
                wrap.append(control);
                return control;
            };
            if (!inspectionLayers) {
                const rename = label('Name', doc.createElement('input'));
                rename.value = l.name;
                rename.disabled = l.locked || pending;
                rename.maxLength = 256;
                rename.setAttribute('aria-label', 'Rename ' + l.name);
                rename.addEventListener('change', () => patch({ name: rename.value.trim() }));
                const enabled = label('Enable', doc.createElement('input'));
                enabled.type = 'checkbox';
                enabled.checked = l.enabled;
                enabled.disabled = pending;
                enabled.addEventListener('change', () => patch({ enabled: enabled.checked }));
            }
            const ranges = compactRanges ? el('div', undefined, settings) : null;
            if (ranges) ranges.className = 'range-stack';
            const range = (field, text, value, action, disabled = false, description) => {
                const input = doc.createElement('input');
                if (!ranges) label(text, input);
                input.type = 'range';
                input.min = '0';
                input.max = '1';
                input.step = '0.05';
                input.value = String(value);
                input.disabled = disabled || pending;
                input.setAttribute('aria-label', l.name + ' ' + text.toLowerCase());
                input.dataset.layerRange = field;
                if (ranges) {
                    const row = el('div', undefined, ranges);
                    row.className = 'range-row';
                    input.id = 'layer-setting-range-' + ++nextRangeId;
                    const title = el('label', text, row);
                    title.setAttribute('for', input.id);
                    const readout = el('output', undefined, row);
                    readout.setAttribute('for', input.id);
                    readout.setAttribute('aria-live', 'off');
                    const display = () => {
                        const formatted = Math.round(Number(input.value) * 100) + '%';
                        readout.textContent = formatted;
                        input.setAttribute('aria-valuetext', formatted);
                    };
                    row.append(input);
                    const help = el('span', undefined, row);
                    help.className = 'range-help';
                    help.tabIndex = 0;
                    help.setAttribute('aria-label', 'About ' + text.toLowerCase());
                    const mark = el('span', '?', help);
                    mark.setAttribute('aria-hidden', 'true');
                    const detail = el('span', description, help);
                    detail.className = 'range-tip';
                    detail.id = input.id + '-help';
                    detail.setAttribute('role', 'tooltip');
                    help.setAttribute('aria-describedby', detail.id);
                    input.setAttribute('aria-describedby', detail.id);
                    display();
                    input.addEventListener('input', display);
                }
                input.addEventListener('change', () => action(Number(input.value), doc.activeElement === input ? { id: l.id, field } : null));
            };
            range('opacity', 'Opacity', l.opacity, (opacity, focus) => patch({ opacity }, focus), false,
                '100% is fully visible; 0% is transparent. The layer visibility switch is separate.');
            if (l.kind === 'seasonal' || l.properties.proceduralRole === 'seasonal') {
                range('weight', 'Seasonal weight', l.properties.weight ?? 0, (weight, focus) => patch({ properties: { weight } }, focus), l.locked,
                    l.locked ? 'Unlock the seasonal layer to adjust its weight.' : 'How strongly this seasonal layer contributes to the preview.');
            }
            if (inspectionLayers) return;
            if (onExport) button(settings, 'Export layer', () => void interchange(() => onExport(l.id)), pending);
            const occupied = state.assignments.some(a => a.layerId === l.id) || state.images.some(i => i.layerId === l.id);
            const remove = button(
                settings,
                'Remove',
                () => run({ type: 'remove', id: l.id }),
                pending || l.locked || occupied || ['base', 'roads', 'water', 'objects'].includes(l.id),
            );
            remove.setAttribute('aria-label', 'Remove ' + l.name);
            if (occupied) remove.title = 'Reassign contents or remove images first';
        }

        for (const [index, l] of layers.entries()) {
            const row = el('div');
            row.className = 'layer-row';
            row.setAttribute('role', 'group');
            row.setAttribute('aria-label', l.name);
            row.setAttribute('data-layer-id', l.id);
            if (!inspectionLayers) {
                const grip = button(row, '⠿', () => {}, l.locked || pending);
                grip.className = 'layer-grip';
                grip.draggable = !grip.disabled;
                grip.title = l.locked ? 'Unlock to reorder' : 'Drag to reorder, or use Up/Down arrow keys';
                grip.setAttribute('aria-label', 'Reorder ' + l.name);
                grip.setAttribute('aria-description', 'Drag or press ArrowUp or ArrowDown to move this layer.');
                grips.set(l.id, grip);
                grip.addEventListener('keydown', event => {
                    if (!['ArrowUp', 'ArrowDown'].includes(event.key) || grip.disabled || pending) return;
                    event.preventDefault();
                    event.stopPropagation();
                    const expected = layerOrderSnapshot(state);
                    if (event.key === 'ArrowUp' && index > 0) move(l.id, layers[index - 1].id, expected, l.id);
                    if (event.key === 'ArrowDown' && index < layers.length - 1) move(l.id, layers[index + 2]?.id ?? null, expected, l.id);
                });
                grip.addEventListener('dragstart', event => {
                    if (grip.disabled || pending || !event.dataTransfer) {
                        event.preventDefault();
                        return;
                    }
                    closeSettings();
                    cancelDrag();
                    drag = { id: l.id, expected: layerOrderSnapshot(state) };
                    event.dataTransfer.effectAllowed = 'move';
                    event.dataTransfer.setData('text/plain', l.id);
                });
                grip.addEventListener('dragend', cancelDrag);
                const insertion = event => {
                    const bounds = row.getBoundingClientRect();
                    return event.clientY < bounds.top + bounds.height / 2 ? 'before' : 'after';
                };
                row.addEventListener('dragover', event => {
                    if (!drag || pending) return;
                    event.preventDefault();
                    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
                    clearIndicator();
                    indicator = row;
                    row.setAttribute('data-insertion', insertion(event));
                });
                row.addEventListener('dragleave', event => {
                    if (indicator === row && !row.contains(event.relatedTarget)) clearIndicator();
                });
                row.addEventListener('drop', event => {
                    if (!drag || pending) return;
                    event.preventDefault();
                    const source = drag;
                    const beforeId = insertion(event) === 'before' ? l.id : (layers[index + 1]?.id ?? null);
                    cancelDrag();
                    if (event.dataTransfer?.getData('text/plain') !== source.id) return;
                    move(source.id, beforeId, source.expected);
                });

                const select = button(row, l.name, () => {
                    onActive(l.id);
                    refresh();
                });
                select.className = 'layer-select';
                select.title = l.name;
                select.setAttribute('aria-pressed', String(getActive() === l.id));
            } else {
                el('span', l.name, row).className = 'layer-select';
            }
            const patch = patch => run({ type: 'update', id: l.id, patch });
            const toggle = (field, symbol, label) => {
                const b = button(row, symbol, () => patch({ [field]: !l[field] }), pending);
                b.className = 'layer-toggle';
                b.title = label + ' ' + l.name;
                b.setAttribute('aria-label', b.title);
                b.setAttribute('aria-pressed', String(l[field]));
            };
            toggle('visible', l.visible ? '◉' : '○', 'Visibility');
            if (!inspectionLayers) toggle('locked', l.locked ? '🔒' : '🔓', 'Lock');
            const gear = button(row, '⚙', () => {
                if (settingsId === l.id) closeSettings(true);
                else {
                    openSettings(l, gear, row);
                    // Pointerdown may have suppressed native focus; resolve
                    // the current gear after any synchronous rename refresh.
                    if (settingsId === l.id) settingsButton?.focus();
                }
            });
            gear.className = 'layer-gear';
            gear.title = 'Settings for ' + l.name;
            gear.setAttribute('aria-label', gear.title);
            gear.setAttribute('aria-expanded', 'false');
            if (settingsId === l.id) openSettings(l, gear, row);
        }
    }
    refresh();
    return {
        refresh,
        destroy: () => {
            destroyed = true;
            cancelDrag();
            doc.removeEventListener?.('pointerdown', outside, true);
            doc.removeEventListener?.('keydown', handleEscape, true);
            root.remove();
        },
    };
}
