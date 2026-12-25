// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// Each tool remembers its own brush size and strength, and a builder can save named presets of the two per tool. Personal: kept
// in this browser, one set for the local editor and one per signed-in user on a team server. No map command is involved, so
// nothing here is shared in a live session. Written by ajh-finux (Finux contributors) for his fork; fitted to this editor.

import { $, el } from './dom.js';

const record = value => value && typeof value === 'object' && !Array.isArray(value);

/** Where this person's brush settings live in the browser's storage: one key for the local editor, one per team user. */
export const brushStorageKey = me => `landscaper.brush.${me.team ? me.user : 'local'}`;

/** What is wrong with a preset name, or nothing: 1 to 40 characters, no control characters. */
export const presetNameError = name =>
    typeof name !== 'string' ||
    !name.trim() ||
    name.trim().length > 40 ||
    Array.from(name).some(c => c.codePointAt(0) < 32 || c.codePointAt(0) === 127)
        ? 'Use 1–40 characters for the preset name.'
        : undefined;

/** The remembered size and strength of each tool, and its named presets: plain data, saved as one JSON text. */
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
    /** Saves (or updates) the preset; returns its trimmed name. Throws on an unknown tool or a bad name. */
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
    /** Reads what serialize() wrote (null: nothing saved yet). False, with everything cleared, when the text is not that. */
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
    let key = null,
        ceiling = +size.max,
        lastSaved = true,
        displayed = null;
    const read = () => ({ size: +size.value, strength: +strength.value });
    const maxSize = (limit = ceiling, id = tool()) => Math.min(limit, model.maxSize(id));
    function persist() {
        if (!key) return false;
        const saved = store.set(key, model.serialize());
        lastSaved = saved;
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
        size.max = String(maxSize());
        size.value = Math.min(maxSize(), value.size);
        strength.value = value.strength;
        displayed = { tool: tool(), ...read() };
        show();
    }
    const remember = id => {
        const value = read(),
            previous = model.get(id);
        const limit = maxSize(ceiling, id);
        if (value.size > limit) {
            size.value = limit;
            value.size = limit;
        }
        if (displayed?.tool === id && displayed.size === value.size && displayed.strength === value.strength) return;
        // A strength-only change while the radius is capped must not erase its remembered size.
        const shown = displayed?.tool === id ? displayed.size : Math.min(limit, previous.size);
        const remembered = value.size === shown ? previous.size : value.size;
        displayed = { tool: id, ...value };
        if (model.set(id, { ...value, size: remembered })) persist();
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
        current: read,
        maxSize,
        saved: () => lastSaved,
        setCeiling(value) {
            const before = read();
            ceiling = value;
            apply(model.get(tool()));
            if (read().size !== before.size) size.dispatchEvent?.(new Event('input'));
        },
        setCurrent(value, { keepSize = false } = {}) {
            const before = read();
            if (!keepSize && (!Number.isFinite(value.size) || value.size < +size.min || value.size > maxSize()))
                throw new Error(`Brush radius must be ${size.min}–${maxSize()} m for this tool.`);
            const next = keepSize ? { ...value, size: model.get(tool()).size } : value;
            const changed = model.set(tool(), next);
            apply(model.get(tool()));
            if (changed) persist();
            if (read().size !== before.size) size.dispatchEvent?.(new Event('input'));
            if (read().strength !== before.strength) strength.dispatchEvent?.(new Event('input'));
        },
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
            displayed = null;
            lastSaved = true;
            const valid = model.load(store.get(key));
            apply(model.get(tool()));
            render();
            status.textContent = valid ? '' : 'Invalid saved brush settings were ignored.';
        },
    };
}

/** One notch of a mouse wheel (pixels of deltaY); a trackpad's many small deltas add up to notches. */
const WHEEL_NOTCH = 100;
/** A wheel's `deltaMode` in pixels: 0 pixels, 1 lines, 2 pages. */
const WHEEL_UNIT = [1, 40, 800];

/**
 * A brush of `size` m after a wheel turn of `deltaY` (`deltaMode`) with Alt held, and what of the turn is left over: up the wheel
 * grows it, a tenth of its size a notch (0.5 m at least, in steps of the slider's 0.5), within `limits`. The same notches feel
 * alike on a 1 m brush and a 40 m one.
 */
export function wheelSize(size, deltaY, deltaMode = 0, rest = 0, limits = [0.5, 50]) {
    let left = rest - deltaY * (WHEEL_UNIT[deltaMode] ?? 1);
    let s = size;
    while (Math.abs(left) >= WHEEL_NOTCH) {
        const step = Math.max(0.5, Math.round(s / 10 / 0.5) * 0.5);
        s = Math.min(limits[1], Math.max(limits[0], s + Math.sign(left) * step));
        left -= Math.sign(left) * WHEEL_NOTCH;
    }
    return { size: s, rest: left };
}
