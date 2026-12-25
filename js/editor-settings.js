// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// Browser-local editor preferences. No area, shared command or engine API is used here.
import { $ } from './dom.js';
import { precisionStep } from './selection-precision.js';
import { overviewPackagePath } from './procedural-loader-link.js';

export const EDITOR_DEFAULTS = Object.freeze({
    uiScale: 100,
    textSize: 100,
    near: 1,
    far: null,
    wheel: 1,
    ceiling: 50,
    shape: 'lines',
    match: 'touching',
    operation: 'replace',
    axis: 'free',
    snap: false,
    spacing: 1,
    nudge: 1,
    startup: 'editor',
    overviewRegion: '',
});
// Leave 1000 m of the existing 4000 m far plane for terrain beyond the target.
const MAX_CAMERA_DISTANCE = 3000;
const selectionKeys = ['shape', 'match', 'operation', 'axis', 'snap', 'spacing', 'nudge'];
export const editorStorageKey = me => `landscaper.editor.${me.team ? me.user : 'local'}`;

function number(value, min, max, label) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max)
        throw new Error(`${label} must be ${min}–${max}.`);
    return value;
}
function increment(value, min, max, step, label) {
    number(value, min, max, label);
    if (Math.abs(value / step - Math.round(value / step)) > 1e-8) throw new Error(`${label} must use increments of ${step}.`);
    return value;
}
function choice(value, options, label) {
    if (!options.includes(value)) throw new Error(`Choose a valid ${label}.`);
    return value;
}

/** Validate a complete preferences record; far=null keeps the existing map-relative maximum. */
export function validateEditorSettings(p) {
    const near = number(p.near, 1, MAX_CAMERA_DISTANCE - 1, 'Nearest zoom (m)');
    const far = p.far === null ? null : number(p.far, 1, MAX_CAMERA_DISTANCE, 'Farthest zoom (m)');
    if (far !== null && far <= near) throw new Error('Farthest zoom must exceed nearest zoom.');
    if (typeof p.snap !== 'boolean') throw new Error('Invalid grid snap preference.');
    const startup = choice(p.startup ?? 'editor', ['editor', 'overview'], 'startup view');
    const overviewRegion = p.overviewRegion ?? '';
    if (typeof overviewRegion !== 'string' || overviewRegion.length > 2048 || (startup === 'overview' && !overviewRegion))
        throw new Error('Enter a region package URL before selecting the overview at startup.');
    return {
        uiScale: increment(p.uiScale ?? 100, 75, 150, 5, 'UI scale (%)'),
        textSize: increment(p.textSize ?? 100, 75, 150, 5, 'Text size (%)'),
        near,
        far,
        wheel: number(p.wheel, 0.1, 5, 'Wheel sensitivity'),
        ceiling: increment(p.ceiling, 0.5, 50, 0.5, 'Brush radius ceiling (m)'),
        shape: choice(p.shape, ['lines', 'box', 'circle', 'lasso'], 'selection shape'),
        match: choice(p.match, ['touching', 'enclosed'], 'selection match'),
        operation: choice(p.operation, ['replace', 'add', 'subtract'], 'selection operation'),
        axis: choice(p.axis, ['free', 'east-west', 'north-south'], 'movement axis'),
        snap: p.snap,
        startup,
        overviewRegion,
        spacing: precisionStep(number(p.spacing, 0.1, 100, 'Grid spacing'), 'Grid spacing'),
        nudge: precisionStep(number(p.nudge, 0.1, 100, 'Nudge step'), 'Nudge step'),
    };
}

/** Bounds for OrbitControls and keyboard zoom. Keep the 0.5/4000 m clipping planes unchanged. */
export function cameraBounds(p, size) {
    return {
        minDistance: p.near,
        maxDistance: p.far ?? Math.min(MAX_CAMERA_DISTANCE, Math.max(p.near + 1, size * 3 + 100)),
        zoomSpeed: p.wheel,
    };
}

/** Participant preferences, with versioned storage and explicit nonfatal storage errors. */
export class EditorPreferences {
    constructor(store) {
        this.store = store;
        this.value = { ...EDITOR_DEFAULTS };
        this.key = null;
        this.message = '';
    }
    load(me) {
        const key = editorStorageKey(me);
        if (key === this.key) return false;
        this.key = key;
        this.value = { ...EDITOR_DEFAULTS };
        this.message = '';
        const raw = this.store.get(key);
        if (raw !== null) {
            try {
                const data = JSON.parse(raw);
                if (data.version !== 1) throw new Error('Unknown preferences version');
                this.value = validateEditorSettings(data);
            } catch {
                this.message = 'Invalid saved editor settings were ignored; defaults are active.';
            }
        }
        return true;
    }
    save(value) {
        this.value = validateEditorSettings(value);
        const saved = this.key && this.store.set(this.key, JSON.stringify({ version: 1, ...this.value }));
        this.message = saved ? 'Editor settings saved in this browser.' : 'Settings apply for this page; browser storage is unavailable.';
        return !!saved;
    }
}

/** Apply selection defaults to the existing contextual controls, not a separate selection state. */
export function writeSelectionDefaults(fields, p) {
    for (const key of selectionKeys) {
        if (key === 'snap') fields[key].checked = p[key];
        else fields[key].value = String(p[key]);
    }
}

/** Settings dialog controller. Changes are explicit; opening and cancelling do not alter the editor. */
export function initEditorSettings({ view, brush, keys, store, busy }) {
    const model = new EditorPreferences(store);
    const dialog = $('editorSettingsDialog'),
        status = $('editorSettingsStatus'),
        fields = Object.fromEntries(Object.keys(EDITOR_DEFAULTS).map(key => [key, $(`editorPref-${key}`)])),
        radius = $('editorBrushRadius'),
        strength = $('editorBrushStrength');
    const strengthOutput = $('editorBrushStrengthOut');
    const strengthReadout = () => { strengthOutput.textContent = Math.round(Number(strength.value) * 100) + '%'; };
    strength.oninput = strengthReadout;
    const applyUiScale = p => document.documentElement.style.setProperty('--editor-ui-scale', String(p.uiScale / 100));
    const applyTextSize = p => document.documentElement.style.setProperty('--editor-text-scale', String(p.textSize / 100));
    let selection = null,
        reset = false,
        initialBrush = null;
    const setDraft = p => {
        for (const [key, field] of Object.entries(fields)) {
            if (key === 'snap') field.checked = p[key];
            else field.value = p[key] === null ? '' : String(p[key]);
        }
    };
    const numeric = field => (field.value.trim() === '' ? NaN : Number(field.value));
    function readDraft() {
        const p = {};
        for (const [key, field] of Object.entries(fields)) {
            if (key === 'snap') p[key] = field.checked;
            else if (key === 'far' && field.value.trim() === '' && !field.validity?.badInput) p[key] = null;
            else p[key] = typeof EDITOR_DEFAULTS[key] === 'string' ? field.value : numeric(field);
        }
        if (p.overviewRegion.trim()) {
            const path = overviewPackagePath(p.overviewRegion.trim(), location.href);
            if (!path) throw new Error('Use a region package URL on this Landscaper server.');
            p.overviewRegion = path;
        } else p.overviewRegion = '';
        return validateEditorSettings(p);
    }
    function syncRadiusMax() {
        const ceiling = numeric(fields.ceiling);
        if (Number.isFinite(ceiling) && ceiling >= 0.5 && ceiling <= 50) radius.max = String(brush.maxSize(ceiling));
    }
    fields.ceiling.oninput = syncRadiusMax;
    const home = dialog.parentElement;
    const anchor = dialog.nextSibling;
    const title = $('editorSettingsTitle');
    const toggle = $('btnEditorSettings');
    let popup = null;
    function previewAppearance() {
        if (fields.uiScale.value && fields.uiScale.validity.valid) applyUiScale({uiScale: numeric(fields.uiScale)});
        if (fields.textSize.value && fields.textSize.validity.valid) applyTextSize({textSize: numeric(fields.textSize)});
    }
    fields.uiScale.addEventListener('input', previewAppearance);
    fields.textSize.addEventListener('input', previewAppearance);
    function closeSettings() {
        const child = popup;
        popup = null;
        dialog.close();
        if (dialog.parentElement !== home) home.insertBefore(dialog, anchor);
        applyUiScale(model.value);
        applyTextSize(model.value);
        if (child && !child.closed) child.close();
        toggle.setAttribute('aria-expanded', 'false');
    }
    dialog.querySelector('[data-close]').onclick = closeSettings;
    dialog.addEventListener('keydown', event => {
        if (event.key === 'Escape') {
            event.preventDefault();
            closeSettings();
            toggle.focus();
        }
        event.stopPropagation();
    });
    window.addEventListener('pagehide', closeSettings);
    let drag = null;
    function position(x, y) {
        const rect = dialog.getBoundingClientRect();
        const zoom = Number(getComputedStyle(dialog).zoom) || 1;
        dialog.style.margin = '0';
        dialog.style.left = Math.max(0, Math.min(x, innerWidth - rect.width)) / zoom + 'px';
        dialog.style.top = Math.max(0, Math.min(y, innerHeight - rect.height)) / zoom + 'px';
    }
    title.onpointerdown = event => {
        if (popup || event.button !== 0) return;
        const rect = dialog.getBoundingClientRect();
        drag = {x: event.clientX - rect.left, y: event.clientY - rect.top};
        title.setPointerCapture(event.pointerId);
    };
    title.onpointermove = event => {
        if (drag) position(event.clientX - drag.x, event.clientY - drag.y);
    };
    title.onlostpointercapture = () => { drag = null; };
    window.addEventListener('resize', () => {
        if (!popup && dialog.open && dialog.style.left) {
            const rect = dialog.getBoundingClientRect();
            position(rect.left, rect.top);
        }
    });
    function show() {
        if (dialog.open) {
            (popup || window).focus();
            return;
        }
        setDraft(model.value);
        syncRadiusMax();
        initialBrush = brush.current();
        radius.value = String(initialBrush.size);
        strength.value = String(initialBrush.strength);
        strengthReadout();
        status.textContent = model.message;
        reset = false;
        popup = window.open('', '_blank', 'popup,width=575,height=740,resizable=yes,scrollbars=yes');
        if (popup) {
            const doc = popup.document;
            doc.title = 'Editor Settings · Landscaper';
            doc.documentElement.lang = document.documentElement.lang || 'en';
            doc.body.className = 'settings-popout';
            for (const source of document.querySelectorAll('link[rel="stylesheet"]')) {
                const link = doc.createElement('link');
                link.rel = 'stylesheet';
                link.href = source.href;
                doc.head.append(link);
            }
            doc.body.append(dialog);
            popup.addEventListener('pagehide', () => { if (dialog.ownerDocument === doc) closeSettings(); }, {once: true});
        }
        dialog.show();
        toggle.setAttribute('aria-expanded', 'true');
    }
    $('btnEditorSettings').onclick = show;
    $('editorSettingsReset').onclick = () => {
        setDraft(EDITOR_DEFAULTS);
        syncRadiusMax();
        radius.value = '6';
        strength.value = '0.5';
        strengthReadout();
        previewAppearance();
        reset = true;
        status.textContent = 'Defaults ready. Apply to restore them; named presets, other tools and keybindings are kept.';
    };
    $('editorSettingsKeys').onclick = () => {
        closeSettings();
        keys.show();
    };
    $('editorSettingsPresets').onclick = () => {
        closeSettings();
        $('toolOptionsHelp').showPopover();
        $('brushPreset').focus();
    };
    $('editorSettingsApply').onclick = () => {
        try {
            const p = readDraft(),
                before = model.value;
            const requested = { size: numeric(radius), strength: numeric(strength) };
            const radiusChanged = requested.size !== initialBrush.size || reset;
            const strengthChanged = requested.strength !== initialBrush.strength || reset;
            const brushChanged = radiusChanged || strengthChanged;
            if (radiusChanged) increment(requested.size, 0.5, brush.maxSize(p.ceiling), 0.5, 'Brush radius (m)');
            if (strengthChanged) increment(requested.strength, 0.05, 1, 0.05, 'Brush strength');
            const selectionChanged = reset || selectionKeys.some(key => p[key] !== before[key]);
            const cameraChanged = ['near', 'far', 'wheel'].some(key => p[key] !== before[key]);
            const ceilingChanged = p.ceiling !== before.ceiling;
            if ((selectionChanged || brushChanged || ceilingChanged) && (busy() || selection?.busy()))
                throw new Error('Apply or cancel the active editing preview before changing brush or selection settings.');
            if ((p.near !== before.near || p.far !== before.far) && view.area) {
                const bounds = cameraBounds(p, Math.max(view.area.sizeX, view.area.sizeY));
                const distance = view.camera.position.distanceTo(view.controls.target);
                if (distance < bounds.minDistance - 1e-8 || distance > bounds.maxDistance + 1e-8)
                    throw new Error('Current camera distance is outside these bounds. Zoom into range on the map first.');
            }
            if (cameraChanged) view.setEditorCamera(p);
            if (ceilingChanged) brush.setCeiling(p.ceiling);
            if (brushChanged) brush.setCurrent({ ...requested, strength: strengthChanged ? requested.strength : brush.current().strength }, { keepSize: !radiusChanged });
            if (selectionChanged) selection?.apply(p);
            model.save(p);
            if (p.uiScale !== before.uiScale) applyUiScale(p);
            if (p.textSize !== before.textSize) applyTextSize(p);
            initialBrush = brush.current();
            radius.value = String(initialBrush.size);
            strength.value = String(initialBrush.strength);
            strengthReadout();
            reset = false;
            status.textContent = model.message + (brushChanged && !brush.saved() ? ' Brush storage is unavailable.' : '');
        } catch (err) {
            status.textContent = err.message;
        }
    };
    return {
        suiteRegion: () => model.value.overviewRegion,
        startupRegion: () => model.value.startup === 'overview' ? model.value.overviewRegion : null,
        load(me) {
            if (!model.load(me)) return;
            applyUiScale(model.value);
            applyTextSize(model.value);
            view.setEditorCamera(model.value);
            brush.setCeiling(model.value.ceiling);
            selection?.apply(model.value);
        },
        attachSelection(controller) {
            selection = controller;
            selection.apply(model.value);
        },
    };
}
