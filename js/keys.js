// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The editor's keys: one list of its shortcuts (ACTIONS), read by the key handler (app.js), the Keyboard shortcuts dialog
// (keysui.js) and the hints on buttons and in the status line, so a key a builder changes changes everywhere. Rebound keys are
// personal: kept in this browser, one set for the local editor and one per signed-in user on a team server, like the brush
// settings. Keys a tool takes while it is busy (a road being drawn, a transform under way), Enter, Escape and the browser's own
// stay fixed. The registry is ajh-finux's (Finux contributors), from his fork; fitted to this editor's tools and handler.

import { TOOLS } from './tools.js';

/** Inputs that take no typing: a letter pressed in one is a shortcut. */
const NOT_TYPED = new Set(['checkbox', 'radio', 'range', 'color', 'button', 'submit', 'reset', 'file']);

/**
 * Whether key event `e` belongs to the focused `target` rather than to the shortcuts. A text or number box, a list, a text area,
 * an editor or a dialog keeps every key; a tick box, radio button, slider or colour keeps its own (arrows, Space, Home...), so a
 * tool's letter still works after a click in a panel.
 */
export function keyBelongsTo(target, e) {
    if (target?.closest?.('select, textarea, dialog, [contenteditable]:not([contenteditable="false"])')) return true;
    if (target?.tagName !== 'INPUT') return false;
    return !NOT_TYPED.has(target.type) || e.key.length !== 1 || e.key === ' ';
}

/**
 * Where an action's key works. `selected` (an object selected in Place or Things) wins over `editor` there, so they may share
 * a key (G draws in Draw and moves a selected object); `camera` is read before both, so its keys are its own.
 */
export const SCOPES = {
    editor: 'Over the map',
    camera: 'Over the map, any tool',
    selected: 'An object selected (Place, Things, Select), a tile (Swap tiles), or ground being pasted (Select)',
};

const action = (id, label, keys, scope, group, extra = {}) => ({ id, label, keys, scope, group, ...extra });

/** Every shortcut a builder can rebind, in the dialog's order, with its default keys (see normalize() for how they're written). */
export const ACTIONS = [
    ...Object.entries(TOOLS).map(([id, t]) => action(`tool.${id}`, t.label, [t.key], 'editor', 'Tools', { tool: id })),
    action('picker', 'Pick up a ground texture', ['i'], 'editor', 'Tools'),
    action('mixPicker', 'Pick up the mix under the brush', ['Shift+i'], 'editor', 'Tools'),
    action('brush.smaller', 'Smaller brush', ['['], 'editor', 'Tools'),
    action('brush.larger', 'Larger brush', [']'], 'editor', 'Tools'),
    action('undo', 'Undo', ['Ctrl+z'], 'editor', 'Area', { element: 'btnUndo' }),
    action('redo', 'Redo', ['Ctrl+y', 'Ctrl+Shift+z'], 'editor', 'Area', { element: 'btnRedo' }),
    action('new', 'New area', ['n'], 'editor', 'Area', { element: 'btnNew' }),
    action('open', 'Open an area', ['o'], 'editor', 'Area', { element: 'btnOpen' }),
    action('history', 'History', ['y'], 'editor', 'Area', { element: 'btnHistory' }),
    action('sky', 'Sky & fog', ['l'], 'editor', 'Area', { element: 'btnSky' }),
    action('walk', 'Show where creatures can walk', ['w'], 'editor', 'Show', { element: 'btnWalk' }),
    action('markers', 'Show markers', ['m'], 'editor', 'Show', { element: 'btnMarkers' }),
    action('cover', 'Show where ground cover is painted', ['k'], 'editor', 'Show', { element: 'showCover' }),
    action('underlay', 'Underlay', ['u'], 'editor', 'Show'),
    action('frame', 'Frame the area', ['f'], 'editor', 'Show'),
    ...[
        ['left', 'ArrowLeft', -1, 0],
        ['right', 'ArrowRight', 1, 0],
        ['forward', 'ArrowUp', 0, 1],
        ['back', 'ArrowDown', 0, -1],
    ].flatMap(([name, key, x, y]) => [
        action(`camera.pan.${name}`, `Move ${name}`, [key], 'camera', 'Camera', { camera: 'pan', x, y }),
        action(`camera.orbit.${name}`, `Turn ${name}`, [`Shift+${key}`], 'camera', 'Camera', { camera: 'orbit', x, y }),
    ]),
    action('camera.in', 'Zoom in', ['+', '='], 'camera', 'Camera', { camera: 'in' }),
    action('camera.out', 'Zoom out', ['-', '_'], 'camera', 'Camera', { camera: 'out' }),
    action('camera.top', 'Look straight down', ['Home'], 'camera', 'Camera', { camera: 'top' }),
    action('selected.move', 'Move it', ['g'], 'selected', 'Selected object'),
    action('selected.rotate', 'Turn it with the handle', ['r'], 'selected', 'Selected object'),
    action('selected.scale', 'Size it (Place)', ['s'], 'selected', 'Selected object'),
    action('selected.lift', 'Raise or sink it (Place)', ['h'], 'selected', 'Selected object'),
    action('selected.left', 'Turn it 15° left (a ground paste a quarter turn)', ['q'], 'selected', 'Selected object'),
    action('selected.right', 'Turn it 15° right (a ground paste a quarter turn)', ['e'], 'selected', 'Selected object'),
    action('selected.delete', 'Remove it', ['Delete', 'Backspace'], 'selected', 'Selected object'),
    action('selected.tileBack', 'The tile before that fits (Swap tiles)', ['['], 'selected', 'Selected object'),
    action('selected.tileNext', 'The next tile that fits (Swap tiles)', [']'], 'selected', 'Selected object'),
    action('selected.focus', 'Bring the camera round it (Select)', ['Shift+f'], 'selected', 'Selected object'),
];
const BY_ID = new Map(ACTIONS.map(a => [a.id, a]));

/** Keys no action can take, and why: the editor's fixed keys first, then the browser's and the system's. */
const FIXED = new Map([
    ['F1', 'F1 opens this list'],
    ['F5', 'F5 reloads the editor'],
    ['Ctrl+r', 'Ctrl+R reloads the editor'],
    ['Ctrl+s', 'Ctrl+S saves at once'],
    ['Enter', 'Enter finishes what a tool is doing'],
    ['Escape', 'Escape cancels and deselects'],
    ...['c', 'v', 'x', 'a', 'f', 'p', 'w', 't', 'n', 'l', 'q', 'Tab', 'F4'].map(k => [`Ctrl+${k}`, 'the browser keeps it']),
    ['Ctrl+Shift+t', 'the browser keeps it'],
    ['Ctrl+Shift+n', 'the browser keeps it'],
    ['Ctrl+Shift+Tab', 'the browser keeps it'],
    ['Alt+F4', 'the system keeps it'],
    ['Alt+ArrowLeft', 'the browser keeps it'],
    ['Alt+ArrowRight', 'the browser keeps it'],
]);
/** Keys the Draw, Fill a shape and Pieces tools read while busy, so only a selected object's actions may take them. */
const TOOL_KEYS = new Set(['Delete', 'Backspace']);

/** Keys a builder can't rebind, for the dialog: what they do and where. */
export const FIXED_KEYS = [
    ['F1', 'This list of shortcuts', 'Anywhere'],
    ['F5, Ctrl+R', 'Reload the editor (the last change is saved first)', 'Anywhere'],
    ['Ctrl+S', 'Save at once (every change saves itself anyway)', 'Anywhere'],
    ['Enter', 'Finish a road, a shape, an outline or a move', 'Draw, Paint, Things, a move'],
    ['Escape', 'Cancel, deselect, close a panel', 'Anywhere'],
    ['Backspace, Delete', 'Take back the last point', 'Draw, Paint (Fill a shape)'],
    ['X, Y, a number, Backspace', 'Keep to one axis; type the amount', 'While moving, turning, sizing or raising'],
    ['Alt+click', 'Pick up a ground texture', 'Paint'],
    ['Alt+drag a cut', "Move only one piece's stretch of it, and the pieces across", 'Pieces'],
    ['Shift+drag', 'Erase or take back what the tool adds', 'Water, Chasm, Entrance, Light, Scatter, Ambience'],
    ['Right drag, middle drag, wheel', 'Turn, move and zoom the view', 'Over the map'],
    ['Alt+wheel', 'Larger or smaller brush', 'Over the map'],
    ['Ctrl+C, V, X, A, Tab, Ctrl+W, T, N, L', "The browser's own", 'Never shortcuts'],
];

const NAMES = new Map(
    [
        'ArrowLeft',
        'ArrowRight',
        'ArrowUp',
        'ArrowDown',
        'Home',
        'End',
        'PageUp',
        'PageDown',
        'Insert',
        'Delete',
        'Backspace',
        'Enter',
        'Escape',
        'Tab',
        'Space',
        ...Array.from({ length: 12 }, (_, i) => `F${i + 1}`),
    ].map(k => [k.toLowerCase(), k]),
);
const ALIASES = {
    left: 'ArrowLeft',
    right: 'ArrowRight',
    up: 'ArrowUp',
    down: 'ArrowDown',
    del: 'Delete',
    ins: 'Insert',
    esc: 'Escape',
    return: 'Enter',
    pgup: 'PageUp',
    pgdn: 'PageDown',
    comma: ',',
    plus: '+',
};
const MODIFIERS = {
    ctrl: 'Ctrl',
    control: 'Ctrl',
    cmd: 'Ctrl',
    command: 'Ctrl',
    meta: 'Ctrl',
    '⌘': 'Ctrl',
    alt: 'Alt',
    option: 'Alt',
    shift: 'Shift',
};
const isLetter = k => k.length === 1 && k.toLowerCase() !== k.toUpperCase();

/**
 * A key as the registry keeps it: `Ctrl+`, `Alt+`, `Shift+` in that order, then a lower-case letter, the character a symbol key
 * types (`+`, `[`) or a key's name (`ArrowLeft`, `F2`, `Space`). Written case-blind, with `Cmd` for Ctrl and short names (`Esc`,
 * `Del`, `Left`, `Comma`). A symbol is the character it types, Shift included (`+`, not `Shift+=`), so it works on any keyboard
 * layout. Throws a sentence a builder can act on.
 */
export function normalize(text) {
    if (typeof text !== 'string' || !text.trim() || text.length > 40)
        throw new Error('Write a key, with Ctrl, Alt or Shift before it if you like (Ctrl+Shift+Z).');
    const source = text.trim();
    // (a key of + itself: "+", "Ctrl++")
    const parts = source === '+' ? ['+'] : source.endsWith('++') ? [...source.slice(0, -2).split('+'), '+'] : source.split('+');
    const raw = parts.pop().trim();
    if (!raw) throw new Error(`${source}: write a key after the +.`);
    const mods = new Set();
    for (const p of parts) {
        const m = MODIFIERS[p.trim().toLowerCase()];
        if (!m || mods.has(m)) throw new Error(`${source}: ${p.trim() || 'an empty part'} isn't Ctrl, Alt or Shift.`);
        mods.add(m);
    }
    if (mods.has('Ctrl') && mods.has('Alt')) throw new Error(`${source}: Ctrl+Alt is AltGr on many keyboards; use one of them.`);
    let key = ALIASES[raw.toLowerCase()] ?? NAMES.get(raw.toLowerCase()) ?? raw;
    if (key === ' ') key = 'Space';
    if (key.length === 1) {
        if (/\s/.test(key) || key.codePointAt(0) < 32) throw new Error(`${source}: not a key.`);
        if (isLetter(key)) key = key.toLowerCase();
        else if (mods.has('Shift')) throw new Error(`${source}: write the character Shift types with it instead (+ for Shift+=).`);
    } else if (!NAMES.has(key.toLowerCase())) throw new Error(`${source}: no key is called ${raw}.`);
    return [...['Ctrl', 'Alt', 'Shift'].filter(m => mods.has(m)), key].join('+');
}

/** The registry's form of key event `e` (see normalize), or null for a key alone (Shift) or while an input method composes. */
export function eventChord(e) {
    if (e.isComposing || !e.key || e.key === 'Dead' || e.key === 'Unidentified') return null;
    let key = e.key === ' ' ? 'Space' : e.key;
    if (key.length > 1 && !NAMES.has(key.toLowerCase())) return null;
    // AltGr arrives as Ctrl+Alt on Windows: the character it types is the key.
    const altGr = (e.ctrlKey && e.altKey) || !!e.getModifierState?.('AltGraph');
    const ctrl = (e.ctrlKey || e.metaKey) && !altGr;
    const alt = e.altKey && !altGr;
    // Letters keep Shift (Shift+F isn't F; Caps Lock alone is); a symbol is what Shift made it.
    let shift = e.shiftKey;
    if (key.length === 1) {
        if (isLetter(key)) key = key.toLowerCase();
        else shift = false;
    }
    return [ctrl && 'Ctrl', alt && 'Alt', shift && 'Shift', key].filter(Boolean).join('+');
}

/** How a key reads on a button or in the dialog: `Ctrl+Shift+Z`, `G`, `Comma`. */
export function keyLabel(chord) {
    const bits = chord.split('+');
    // (a key of + itself leaves an empty part)
    const key = chord.endsWith('+') ? '+' : bits.pop();
    if (chord.endsWith('+')) bits.splice(-2);
    const shown = key === ',' ? 'Comma' : isLetter(key) ? key.toUpperCase() : key.replace(/^Arrow/, '');
    return [...bits, shown].join('+');
}

/** Whether two actions' keys meet: `selected` wins over `editor` where both work, so only those two may share one. */
const meet = (a, b) => !((a.scope === 'editor' && b.scope === 'selected') || (a.scope === 'selected' && b.scope === 'editor'));

/** Where this person's keys live in the browser's storage: one key for the local editor, one per team user. */
export const keysStorageKey = me => `landscaper.keys.${me.team ? me.user : 'local'}`;

/** The keys of every action: the defaults, with this person's changes over them. */
export class Keymap {
    constructor() {
        this.listeners = new Set();
        this.values = new Map();
        this.reset();
    }
    /** Back to the default keys. */
    reset() {
        this.values = new Map(ACTIONS.map(a => [a.id, a.keys.map(normalize)]));
        this.changed();
    }
    changed() {
        for (const f of this.listeners) f();
    }
    keys(id) {
        return [...(this.values.get(id) ?? [])];
    }
    /** An action's keys for a hint: `Ctrl+Y, Ctrl+Shift+Z`, or `no key`. */
    label(id) {
        return this.keys(id).map(keyLabel).join(', ') || 'no key';
    }
    /** Whether `e` is one of action `id`'s keys. */
    is(id, e) {
        const chord = eventChord(e);
        return !!chord && (this.values.get(id) ?? []).includes(chord);
    }
    /** The action of `scope` that `e` is a key of, or null. */
    match(e, scope) {
        const chord = eventChord(e);
        if (!chord) return null;
        for (const [id, keys] of this.values) if (keys.includes(chord) && BY_ID.get(id).scope === scope) return BY_ID.get(id);
        return null;
    }
    /**
     * What is wrong with giving the actions `changes` (id → key texts, the rest keeping theirs), or nothing: a key written wrong,
     * a fixed or the browser's key, or one key on two actions that work in the same place. One sentence.
     */
    problem(changes) {
        try {
            this.check(changes);
        } catch (err) {
            return err.message;
        }
        return undefined;
    }
    /** The new keys of every action with `changes` made (see problem()); throws the problem. */
    check(changes) {
        const next = new Map(this.values);
        for (const [id, texts] of Object.entries(changes)) {
            const a = BY_ID.get(id);
            if (!a || !Array.isArray(texts) || texts.length > 4) throw new Error(`${a?.label ?? id}: at most 4 keys.`);
            const keys = texts.map(normalize);
            if (new Set(keys).size !== keys.length) throw new Error(`${a.label}: the same key twice.`);
            for (const k of keys) {
                if (FIXED.has(k)) throw new Error(`${keyLabel(k)} can't be ${a.label}: ${FIXED.get(k)}.`);
                if (TOOL_KEYS.has(k) && a.scope !== 'selected')
                    throw new Error(`${keyLabel(k)} can't be ${a.label}: Draw and Fill a shape use it.`);
            }
            next.set(id, keys);
        }
        // (the actions keeping their keys first, so a clash names the one being changed as the one to change)
        const order = [...next].sort(([a], [b]) => Object.hasOwn(changes, a) - Object.hasOwn(changes, b));
        const seen = new Map();
        for (const [id, keys] of order)
            for (const k of keys) {
                const a = BY_ID.get(id);
                const other = (seen.get(k) ?? []).find(b => meet(a, b));
                if (other)
                    throw new Error(`${keyLabel(k)} is already ${other.label}; give ${a.label} another key, or change that one first.`);
                seen.set(k, [...(seen.get(k) ?? []), a]);
            }
        return next;
    }
    /** Gives the actions `changes` (see problem()); throws the problem and changes nothing then. */
    set(changes) {
        this.values = this.check(changes);
        this.changed();
    }
    /** This person's changes from the defaults: id → keys. */
    changes() {
        const out = {};
        for (const a of ACTIONS) {
            const keys = this.values.get(a.id);
            const defaults = a.keys.map(normalize);
            if (keys.length !== defaults.length || keys.some((k, i) => k !== defaults[i])) out[a.id] = keys;
        }
        return out;
    }
    serialize() {
        return JSON.stringify({ version: 1, keys: this.changes() });
    }
    /**
     * Reads what serialize() wrote (null: nothing saved yet). A change the editor can't take any more (an action since removed, a
     * key a new default now uses) is left out and counted. Returns how many were left out, or -1 when the text isn't keys at all.
     */
    load(text) {
        this.values = new Map(ACTIONS.map(a => [a.id, a.keys.map(normalize)]));
        let dropped = 0;
        if (text != null) {
            let data;
            try {
                data = JSON.parse(text);
            } catch {
                data = null;
            }
            if (data?.version !== 1 || !data.keys || typeof data.keys !== 'object' || Array.isArray(data.keys)) dropped = -1;
            else
                for (const [id, keys] of Object.entries(data.keys))
                    try {
                        this.values = this.check({ [id]: keys });
                    } catch {
                        dropped++;
                    }
        }
        this.changed();
        return dropped;
    }
}

/** The editor's keys: one Keymap for the page. */
export const keymap = new Keymap();
