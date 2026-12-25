// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// One registry for editor dispatch, help and hints. Browser and modal gestures stay explicit.
import { TOOLS } from './tool-definitions.js';

const action = (id, label, keys, context, extra = {}) => ({ id, label, keys, context, editable: true, ...extra });
export const ACTIONS = [
    ...Object.entries(TOOLS).map(([id, t]) =>
        action(`tool.${id}`, t.label, [t.key], 'editor', { tool: id, available: 'Map, shared or local' }),
    ),
    action('undo', 'Undo', ['Ctrl+z'], 'editor', { element: 'btnUndo' }),
    action('redo', 'Redo', ['Ctrl+y', 'Ctrl+Shift+z'], 'editor', { element: 'btnRedo' }),
    action('picker', 'Pick ground texture', ['i'], 'editor', { element: 'btnPick', available: 'Map, switches to Paint' }),
    action('brush.smaller', 'Smaller brush', ['['], 'editor'),
    action('brush.larger', 'Larger brush', [']'], 'editor'),
    action('walk', 'Toggle walkability', ['w'], 'editor', { element: 'btnWalk' }),
    action('sky', 'Sky and fog', ['l'], 'editor', { element: 'btnSky' }),
    action('markers', 'Toggle path markers', ['m'], 'editor', { element: 'btnMarkers' }),
    action('frame', 'Frame area', ['f'], 'editor'),
    action('selection.focus', 'Focus selection', ['Shift+f'], 'object-selection', { element: 'selectionFocus' }),
    action('new', 'New area', ['n'], 'editor', { element: 'btnNew', local: true }),
    action('open', 'Open area', ['o'], 'editor', { element: 'btnOpen', local: true }),
    ...[
        ['left', 'ArrowLeft', -1, 0],
        ['right', 'ArrowRight', 1, 0],
        ['forward', 'ArrowUp', 0, 1],
        ['back', 'ArrowDown', 0, -1],
    ].flatMap(([name, key, x, y]) => [
        action(`camera.pan.${name}`, `Pan ${name}`, [key], 'editor', { camera: 'pan', x, y }),
        action(`camera.orbit.${name}`, `Orbit ${name}`, [`Shift+${key}`], 'editor', { camera: 'orbit', x, y }),
    ]),
    action('camera.in', 'Zoom in', ['=', 'Shift+='], 'editor', { camera: 'in' }),
    action('camera.out', 'Zoom out', ['-', 'Shift+-'], 'editor', { camera: 'out' }),
    action('camera.top', 'Top view', ['Home'], 'editor', { camera: 'top' }),
    action('place.move', 'Move selected object', ['g'], 'place', { local: true }),
    action('place.rotate', 'Rotate selected object', ['r'], 'place', { local: true }),
    action('place.scale', 'Scale selected object', ['s'], 'place', { local: true }),
    action('selection.left', 'Turn selection 15° left', ['q'], 'selection'),
    action('selection.right', 'Turn selection 15° right', ['e'], 'selection'),
    action('selection.delete', 'Remove selection', ['Delete', 'Backspace'], 'selection'),
    action('curve.add', 'Add road node', ['Insert'], 'curve', { element: 'paintCurveAddNode' }),
    action('curve.remove', 'Remove road node', ['Shift+Delete'], 'curve', { element: 'paintCurveRemoveNode' }),
    action('confirm', 'Apply / finish / confirm', ['Enter'], 'context', { editable: false }),
    action('cancel', 'Cancel / deselect / close', ['Escape'], 'context', { editable: false }),
    action('help', 'Help and keybinding settings', ['F1'], 'fixed', { editable: false, element: 'btnHelpBindings' }),
    action('reload', 'Reload local editor', ['Ctrl+r', 'F5'], 'fixed', {
        editable: false,
        available: 'Local only, includes hard-reload modifiers. Blocked in every shared session.',
        matches: e => e.key === 'F5' || ((e.ctrlKey || e.metaKey) && e.key?.toLowerCase() === 'r'),
    }),
];

export const CONTEXTS = {
    editor: 'Map focus, shared or local unless marked local only',
    place: 'Local Place tool with an object selected, overrides tool shortcuts',
    selection: 'Place tool with a selected object / local Things selection, overrides tool shortcuts',
    'object-selection': 'Select tool with Box, Circle or Lasso active; overrides editor shortcuts',
    curve: 'Road curve draft in Select or Paint, requires an available node action',
    context: 'Active transform, outline, curve or selection. Escape also closes Sky',
    fixed: 'F1 opens settings. Reload is blocked throughout shared sessions',
};
export const FIXED_GESTURES = [
    ['Left click / drag', 'Use the selected tool', 'Map, depends on tool and edit permission'],
    ['Right drag / middle drag / wheel', 'Orbit / pan / zoom', 'Map; independent camera unless explicitly following a participant'],
    ['Quick right click', 'Thing context menu', 'Marker under pointer, editable map'],
    ['Alt+click', 'Pick ground texture', 'Paint tool, samples the ground texture'],
    ['Shift+click / drag', 'Drain water / remove entrance / erase scatter', 'Water / Entrance / Scatter tools respectively'],
    ['Shift+click', 'Connect paint endpoints', 'Paint tool with an earlier endpoint'],
    ['Click line / double-click line', 'Select road; insert a road node', 'Select tool, saved editable road curve'],
    ['Drag line / anchor / orange handle', 'Reshape road', 'Selected road draft. Enter applies, Escape discards'],
    ['Alt+click edge; Shift+click corner', 'Add / remove outline corner', 'Local Things tool; selected outlined thing'],
    ['X / Y, numbers, decimal point, minus, Backspace', 'Constrain move; type value; erase digit', 'Active local object transform only'],
    ['Ctrl while moving; Shift while moving', 'Snap; fine movement', 'Active local object transform'],
    ['Left / right click', 'Confirm / cancel transform', 'Active local object transform'],
    ['Enter; Shift+Enter', 'Send message; new line', 'Chat draft; text shortcuts remain native'],
    ['Up / Down / Home / End', 'Resize chat', 'Focused chat resize handle'],
    ['Ctrl/Cmd+C / V / X', 'Native copy / paste / cut', 'Text fields'],
    [
        'Ctrl/Cmd+W / T / N / L; Tab combinations; Alt+F4',
        'Browser / operating-system actions',
        'Reserved; unavailable for editor reassignment',
    ],
];

const names = new Map(
    [
        'ArrowLeft',
        'ArrowRight',
        'ArrowUp',
        'ArrowDown',
        'Home',
        'End',
        'Insert',
        'Delete',
        'Backspace',
        'Escape',
        'Enter',
        'Space',
        'PageUp',
        'PageDown',
        'Tab',
        ...Array.from({ length: 12 }, (_, i) => `F${i + 1}`),
    ].map(k => [k.toLowerCase(), k]),
);
const shifted = Object.fromEntries(Array.from('!@#$%^&*()_+{}|:"<>?~').map((key, i) => [key, "1234567890-=[]\\;',./`"[i]]));
export const formatChord = key => (key.endsWith(',') ? `${key.slice(0, -1)}Comma` : key);
function keyName(key) {
    if (key.toLowerCase() === 'comma') return ',';
    if (key === ' ') return 'Space';
    if (Object.hasOwn(shifted, key)) return shifted[key];
    if (names.has(key.toLowerCase())) return names.get(key.toLowerCase());
    if (/^[a-z0-9[\]\\.,;'/`=-]$/i.test(key)) return key.toLowerCase();
    throw new Error(`Unsupported key: ${key}`);
}
export function normalize(text) {
    if (typeof text !== 'string' || !text.trim() || text.length > 60) throw new Error('Use a key, optionally with Ctrl, Shift or Alt.');
    const source = text.trim();
    const parts = (source.endsWith('+') ? [...source.slice(0, -1).split('+').filter(Boolean), '+'] : source.split('+')).map(x => x.trim());
    const raw = parts.pop();
    const mods = new Set();
    for (const p of parts) {
        const modifiers = new Map([
            ['ctrl', 'Ctrl'],
            ['control', 'Ctrl'],
            ['cmd', 'Ctrl'],
            ['meta', 'Ctrl'],
            ['shift', 'Shift'],
            ['alt', 'Alt'],
        ]);
        const m = modifiers.get(p.toLowerCase());
        if (!m || mods.has(m)) throw new Error(`Invalid modifiers: ${text}`);
        mods.add(m);
    }
    if (Object.hasOwn(shifted, raw)) mods.add('Shift');
    return [...['Ctrl', 'Alt', 'Shift'].filter(m => mods.has(m)), keyName(raw)].join('+');
}
export function eventChord(e) {
    if (e.isComposing) return null;
    try {
        return [e.ctrlKey || e.metaKey ? 'Ctrl' : '', e.altKey ? 'Alt' : '', e.shiftKey ? 'Shift' : '', keyName(e.key)]
            .filter(Boolean)
            .join('+');
    } catch {
        return null;
    }
}
export const textFocus = e => !!e.target?.closest?.('input,select,textarea,dialog,[contenteditable]:not([contenteditable="false"])');
function reserved(chord) {
    const bits = chord.split('+'),
        key = bits.at(-1),
        ctrl = bits.includes('Ctrl');
    return (
        key === 'Tab' ||
        key === 'F5' ||
        key === 'F1' ||
        (bits.includes('Alt') && (key === 'F4' || key.startsWith('Arrow'))) ||
        (ctrl && ['c', 'v', 'x', 'w', 't', 'n', 'l', 'r', 'q', 'F4'].includes(key))
    );
}

export class Keybindings {
    constructor() {
        this.listeners = new Set();
        this.reset(false);
    }
    reset(notify = true) {
        this.values = Object.fromEntries(ACTIONS.map(a => [a.id, a.keys.map(normalize)]));
        if (notify) this.changed();
    }
    changed() {
        for (const f of this.listeners) f();
    }
    label(id) {
        return (this.values[id] || []).map(k => formatChord(k).replace('Ctrl+', 'Ctrl/Cmd+')).join(', ') || 'Unbound';
    }
    is(id, e) {
        const fixed = ACTIONS.find(a => a.id === id && a.matches);
        return fixed ? fixed.matches(e) : (this.values[id] || []).includes(eventChord(e));
    }
    match(e, context = 'editor', shared = false) {
        if (textFocus(e)) return null;
        return ACTIONS.find(a => a.context === context && (!shared || !a.local) && this.is(a.id, e)) || null;
    }
    validate(overrides) {
        if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides)) throw new Error('Invalid keybinding data.');
        const values = Object.fromEntries(ACTIONS.map(a => [a.id, a.keys.map(normalize)]));
        for (const [id, keys] of Object.entries(overrides)) {
            const a = ACTIONS.find(a => a.id === id);
            if (!a?.editable || !Array.isArray(keys) || keys.length > 4) throw new Error(`Invalid binding: ${id}`);
            values[id] = keys.map(normalize);
            if (new Set(values[id]).size !== values[id].length) throw new Error(`Duplicate shortcut for ${a.label}.`);
            if (values[id].some(reserved)) throw new Error(`Reserved browser, clipboard or help shortcut for ${a.label}.`);
        }
        const seen = new Map();
        for (const a of ACTIONS)
            for (const key of values[a.id]) {
                const scope = a.context === 'fixed' || a.context === 'context' ? '*' : a.context;
                const existing = seen.get(`${scope}:${key}`) || seen.get(`*:${key}`);
                if (existing) throw new Error(`${key} conflicts: ${existing} and ${a.label}.`);
                if (scope === '*' && [...seen].some(([k]) => k.endsWith(`:${key}`)))
                    throw new Error(`${key} conflicts with a fixed context key.`);
                seen.set(`${scope}:${key}`, a.label);
            }
        return values;
    }
    apply(overrides) {
        this.values = this.validate(overrides);
        this.changed();
    }
    overrides() {
        return Object.fromEntries(ACTIONS.filter(a => a.editable).map(a => [a.id, this.values[a.id]]));
    }
    load(text) {
        try {
            if (text === null || text === undefined) {
                this.reset();
                return true;
            }
            const v = JSON.parse(text);
            if (v?.version !== 1) throw new Error('Invalid version');
            this.apply(v.bindings);
            return true;
        } catch {
            this.reset();
            return false;
        }
    }
    serialize() {
        return JSON.stringify({ version: 1, bindings: this.overrides() });
    }
}
export const bindings = new Keybindings();

/** Hints are rebuilt after loading or saving preferences, including existing tool buttons. */
export function refreshBindingHints(root = document) {
    for (const a of ACTIONS) {
        const selector = `[data-tool="${a.tool}"]:not([data-tool-group])`;
        const elements = a.tool ? [...root.querySelectorAll(selector)] : [a.element ? root.getElementById(a.element) : null];
        for (const e of elements.filter(Boolean)) {
            e.title = `${a.tool ? TOOLS[a.tool].hint : a.label} (${bindings.label(a.id)})`;
            const hint = e.querySelector(a.tool ? '.key' : 'kbd');
            if (hint) hint.textContent = bindings.label(a.id);
        }
    }
}

export const bindingStorageKey = me => `landscaper.keys.${me.team ? me.user : 'local'}`;
