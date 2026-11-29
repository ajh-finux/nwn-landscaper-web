// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { $, el } from './dom.js';

const record = value => value && typeof value === 'object' && !Array.isArray(value);
export const brushStorageKey = me => `landscaper.brush.${me.team ? me.user : 'local'}`;
export const presetNameError = name =>
    typeof name !== 'string' ||
    !name.trim() ||
    name.trim().length > 40 ||
    Array.from(name).some(c => c.codePointAt(0) < 32 || c.codePointAt(0) === 127)
        ? 'Use 1–40 characters for the preset name.'
        : undefined;

export class BrushSettings {
    constructor({ tools, defaults = { size: 6, strength: 0.5 }, limits = { size: [0.5, 50], strength: [0.05, 1] } }) {
        this.tools = new Set(tools);
        this.defaults = defaults;
        this.limits = limits;
        this.values = new Map();
        this.presets = new Map();
    }
    maxSize(tool) {
        // These are separate geometry tools, not 50 m radial stamps.
        const hardMax = ['ramp', 'pullRoad', 'pullStream'].includes(tool) ? 25 : 50;
        return Math.min(hardMax, this.limits.size[1]);
    }
    normalize(value, tool) {
        return Object.fromEntries(
            ['size', 'strength'].map(key => [
                key,
                Math.max(
                    this.limits[key][0],
                    Math.min(
                        key === 'size' ? this.maxSize(tool) : this.limits[key][1],
                        typeof value?.[key] === 'number' && Number.isFinite(value[key]) ? value[key] : this.defaults[key],
                    ),
                ),
            ]),
        );
    }
    get(tool) {
        return { ...(this.values.get(tool) || this.normalize(this.defaults, tool)) };
    }
    set(tool, value) {
        if (!this.tools.has(tool)) return false;
        const next = this.normalize(value, tool),
            before = this.get(tool);
        if (next.size === before.size && next.strength === before.strength) return false;
        this.values.set(tool, next);
        return true;
    }
    names(tool) {
        return [...(this.presets.get(tool)?.keys() || [])].sort((a, b) => a.localeCompare(b));
    }
    preset(tool, name) {
        const value = this.presets.get(tool)?.get(name);
        return value ? { ...value } : null;
    }
    save(tool, name, value) {
        if (!this.tools.has(tool)) throw new Error('Unknown tool.');
        if (presetNameError(name)) throw new Error(presetNameError(name));
        name = name.trim();
        const presets = this.presets.get(tool) || new Map();
        presets.set(name, this.normalize(value, tool));
        this.presets.set(tool, presets);
        return name;
    }
    remove(tool, name) {
        return this.presets.get(tool)?.delete(name) || false;
    }
    load(text) {
        this.values.clear();
        this.presets.clear();
        if (text == null) return true;
        try {
            const data = JSON.parse(text);
            if (!record(data) || data.version !== 1) throw new Error('Invalid brush settings');
            for (const [tool, value] of Object.entries(record(data.tools) ? data.tools : {})) if (record(value)) this.set(tool, value);
            for (const [tool, presets] of Object.entries(record(data.presets) ? data.presets : {}))
                if (this.tools.has(tool) && record(presets))
                    for (const [name, value] of Object.entries(presets))
                        if (!presetNameError(name) && record(value)) this.save(tool, name, value);
            return true;
        } catch {
            this.values.clear();
            this.presets.clear();
            return false;
        }
    }
    serialize() {
        return JSON.stringify({
            version: 1,
            tools: Object.fromEntries(this.values),
            presets: Object.fromEntries([...this.presets].map(([tool, presets]) => [tool, Object.fromEntries(presets)])),
        });
    }
}

/** Local preferences only. No map document or shared command enters this module. */
export function initBrushSettings({ tools, tool, size, strength, show, store, ask }) {
    const model = new BrushSettings({
        tools: Object.keys(tools),
        defaults: { size: +size.defaultValue || 6, strength: +strength.defaultValue || 0.5 },
        limits: { size: [+size.min, +size.max], strength: [+strength.min, +strength.max] },
    });
    const picker = $('brushPreset'),
        remove = $('brushPresetDelete'),
        status = $('brushPresetStatus');
    let key = null;
    const read = () => ({ size: +size.value, strength: +strength.value });
    function persist() {
        if (!key) return false;
        const saved = store.set(key, model.serialize());
        if (!saved) status.textContent = 'Settings apply for this page; browser storage is unavailable.';
        return saved;
    }
    function render(selected = '') {
        const options = [['', `Presets for ${tools[tool()]?.label || tool()}`], ...model.names(tool()).map(name => [name, name])];
        picker.replaceChildren(...options.map(([value, textContent]) => el('option', { value, textContent })));
        picker.value = selected;
        remove.disabled = !selected;
    }
    function apply(value) {
        size.max = String(model.maxSize(tool()));
        size.value = value.size;
        strength.value = value.strength;
        show();
    }
    const remember = id => {
        if (model.set(id, read())) persist();
    };
    picker.onchange = () => {
        const value = model.preset(tool(), picker.value);
        remove.disabled = !value;
        if (!value) return;
        model.set(tool(), value);
        apply(value);
        const saved = persist();
        status.textContent = saved ? 'Preset loaded.' : 'Preset loaded for this page; browser storage is unavailable.';
    };
    $('brushPresetSave').onclick = async () => {
        const current = tool(),
            value = read();
        const name = await ask({
            title: `Save ${tools[current]?.label || current} brush preset`,
            text: 'Save brush size and strength for this tool. An existing name updates that preset.',
            ok: 'Save',
            input: { label: 'Preset name', value: picker.value, maxLength: 40 },
            submit: presetNameError,
        });
        if (name === null) return;
        model.set(current, value);
        const saved = model.save(current, name, value);
        const persisted = persist();
        render(current === tool() ? saved : '');
        status.textContent = persisted ? 'Preset saved.' : 'Preset saved for this page; browser storage is unavailable.';
    };
    remove.onclick = () => {
        if (model.remove(tool(), picker.value)) {
            const saved = persist();
            render();
            status.textContent = saved ? 'Preset deleted.' : 'Preset deleted for this page; browser storage is unavailable.';
        }
    };
    render();
    return {
        remember,
        select() {
            apply(model.get(tool()));
            render();
            status.textContent = '';
        },
        load(me) {
            const next = brushStorageKey(me);
            if (next === key) return;
            if (key) remember(tool());
            key = next;
            const valid = model.load(store.get(key));
            apply(model.get(tool()));
            render();
            status.textContent = valid ? '' : 'Invalid saved brush settings were ignored.';
        },
    };
}
