// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The page's start-up and wiring: makes the view and the tools, gives each feature file what it needs of the editor through its
// init function, and handles the keys. Here: the tool buttons, the Paint tool's textures and eyedropper, Open, the Show menu, who
// is signed in, the area's undo and settings, the keys, and opening the last area at start. Elsewhere: placeables (place.js),
// importing (import.js), scatter (scatter.js), sky & fog (sky.js), the menus (menus.js), the pointer and its strokes (strokes.js),
// water (water.js), entrances (entrancetool.js), activity and publish (activity.js, publish.js),
// autosave (save.js), the live path check (live.js), New area (newarea.js), and Export and Check paths (export.js).

import { localToolBlocked, identityEditable } from './authoring-tools.js';
import { initMainLayers } from './layer-images.js';
import { CanvasDocument } from './canvas-document.js';
import { shared } from './canvas-state.js';
import { bindings, textFocus } from './keybindings.js';
import { initKeybindingSettings } from './keybindings-ui.js';

import { initEditorSettings } from './editor-settings.js';
import { initCanvas as initSharedCanvas } from './shared-canvas.js';
import { Area, DEFAULT_TEXTURE } from './area.js';
import { View } from './view.js';
import { TOOLS } from './tools.js';
import { createToolbox } from './toolbox.js';
import { selectionPanel } from './selection-panel.js';
import { ICONS } from './icons.js';
import { TextureLibrary } from './textures.js';
import {
    COLLAPSED_KEY,
    allCollapsed,
    categoriesOf,
    opened,
    readCollapsed,
    swatchHidden,
    textureMatches,
    toggled,
    writeCollapsed,
} from './palette.js';
import { stillThere } from './packs.js';
import { cancelShape, shapeKey, resetShapeMode } from './shapetool.js';
import { initMixPanel, mixClick, mixOn, mixPicked, setMixOn, currentMix, mixLibraryChanged } from './mixpanel.js';
import { initPacks } from './packsdialog.js';
import { ThingsTool } from './things.js';
import './thingprops.js'; // (adds the properties panel to ThingsTool)
import './newbp.js'; // (adds the builder's own blueprints to ThingsTool)
import { ask } from './ask.js';
import { initBrushSettings } from './brush-settings.js';
import { THING_COLOURS, css } from './thingcolours.js';
import { openSettings } from './settings.js';
import { api, engine, json, NEEDS_ENGINE, viewing } from './api.js';
import { $, el, session, store, say } from './dom.js';
import { showNoGame } from './nogame.js';
import { initImport, reimport } from './import.js';
import { initModuleOverview, navigationAllowed, unchangedForNavigation } from './module-overview.js';
import { initSky, showAreaSky, refreshSky, skyShowsNight } from './sky.js';
import { initLightTool, showLightTool, lightPair } from './lighttool.js';
import { initMenus } from './menus.js';
import { initDesktop } from './help.js';
import { initWebDemo, linkedArea } from './webdemo.js';
import { initAreaFile } from './areafile.js';
import { web } from './web.js';
import { initUpdate } from './update.js';
import { showVersion } from './version.js';
import { context as reportContext, watchErrors } from './problem.js';
import { initActivity } from './activity.js';
import { initHaks } from './haks.js';
import { initPublish } from './publish.js';
import { initScripts } from './scripts.js';
import { initReport, showError } from './report.js';
import { initNewArea } from './newarea.js';
import { initShowcase } from './showcase.js';
import { unlistedOf, unlistedRows } from './unlisted.js';
import { initHeightmap } from './heightmap.js';
import { initUnderlay, underlayAreaChanged, underlayEscape, toggleUnderlay, showUnderlay, hideUnderlay } from './underlay.js';
import { initPlace, selectObject, removeObject, changeSelected, transformer, showPlaceables, models } from './place.js';
import { initScatter, showScatterables } from './scatter.js';
import { initAmbienceTool, setAmbienceOpen, showAmbienceTool, loadParticles } from './ambiencetool.js';
import { initWater } from './water.js';
import { keyBelongsTo } from './keys.js';
import { initEntranceTool, showEntrances } from './entrancetool.js';
import { initStrokes, currentStroke, endStroke, moving } from './strokes.js';
import {
    initSave,
    saveSoon,
    flushSave,
    reloadEditor,
    moveBrowserAreas,
    loadCopies,
    browserCopy,
    browserCopies,
    noteSaved,
    loadArea,
    openCopy,
    openAtStart,
    noteOpen,
    lastOpen,
    unsaved,
    rememberOpen,
} from './save.js';
import { guest } from './guest.js';
import { emptyText } from './openlist.js';
import { backToMine } from './inviteui.js';
import { canvasShown, initCanvas } from './canvasui.js';
import { initPieces, piecesShown } from './piecesui.js';
import { initLive, showLive, checkSoon } from './live.js';
import { initMissing, showMissing } from './missing.js';
import { initExport } from './export.js';
import { initMissingModels, showMissingModels } from './missingmodels.js';
import { edit, editsFor } from './edits.js';

/** An icon from icons.js: fixed SVG markup, written in this repository (no data reaches it). */
function setIcon(e, name) {
    // biome-ignore lint/plugin: ICONS holds fixed SVG markup from js/icons.js
    e.innerHTML = ICONS[name];
}
for (const e of document.querySelectorAll('[data-icon]')) setIcon(e, e.dataset.icon);
// A dialog's Close button names its dialog (`data-close`): the page's Content-Security-Policy runs no inline `onclick`.
for (const b of document.querySelectorAll('[data-close]')) b.onclick = () => $(b.dataset.close).close();

// The errors Report a problem offers (problem.js), from here on.
watchErrors();
// The desktop app's items and words (help.js) and its updates (update.js), before anything below can stop the page.
initDesktop();
initUpdate();

// No WebGL: say why instead of showing a blank page.
const probe = document.createElement('canvas');
if (!(probe.getContext('webgl2') || probe.getContext('webgl'))) {
    $('nowebgl').hidden = false;
    $('nowebgl').querySelector('pre').textContent = $('nowebgl').querySelector('pre').textContent.replace('URL', location.href);
    throw new Error('WebGL unavailable');
}

const view = new View($('viewport'));
let area = null;
// (Report a problem tells the team which area was open.)
reportContext.areaName = () => area?.name ?? null;
let tool = 'raise';
let keySettings = null;
let brushSettings = null;
let editorSettings = null;

/** What the feature files (import.js, sky.js, place.js, strokes.js, save.js, live.js, export.js and others) read of the editor.
 *  `area`, `tool`, `me` and `readOnly` change (another area opened, another tool picked, /api/me answered), so they are getters,
 *  read each time they are needed. */
const editor = {
    area: () => area,
    tool: () => tool,
    me: () => me,
    readOnly: () => locked() || localToolBlocked(area, tool),
    view,
};
let mainLayers = null;
let drawRequestSerial = 0;
// The existing host-validated canvas session remains the sole active editing transport.
const locked = () => readOnly || shared.active || !!guest.owner;

const selectOptions = selectionPanel($('selectionPanel'), $('selectionClose'), $('selectionReopen'));
const toolbox = createToolbox({
    root: $('toolButtons'),
    panels: $('toolPanels'),
    tools: TOOLS,
    bindings,
    setIcon,
    select: selectTool,
    draw: {
        active: () => shared.drawKind,
        async choose(kind) {
            if (!mainLayers || !shared.canStartDraw) throw new Error('The Draw editor is not ready. Try again.');
            if (!shared.canStartDraw() || currentStroke() || moving())
                throw new Error('Apply or cancel the current edit first, then choose Draw again.');
            const request = ++drawRequestSerial;
            return mainLayers.startDraw(kind, () => request === drawRequestSerial && !currentStroke() && !moving());
        },
    },
});

// Whether the next click on the ground in the Paint tool picks its texture up (see setPicking).
let picking = false;

/** The strength slider's name: Cover while painting a mix, as it is how much of the ground the mix covers (mix.js). */
function showStrengthName() {
    const cover = !shared.active && mixOn() && tool === 'paint';
    $('strengthLabel').textContent = cover ? 'Cover' : 'Strength';
    $('strengthLabel').title = cover ? 'How much of the ground under the brush the mix covers, in patches' : '';
    // (a mix's soft edge is its panel's: the patches fade in by weight)
    $('softnessGroup').hidden = tool !== 'paint' || (!shared.active && mixOn());
}

function selectTool(id, fromDraw = false) {
    if (!fromDraw) drawRequestSerial++;
    if (!fromDraw && shared.drawKind && !shared.leaveDraw?.()) return false;
    if (tool !== id) {
        brushSettings?.remember(tool);
        shared.resetPaint?.();
        shared.clearPull?.();
    }
    const switched = tool !== id;
    if (switched) cancelShape();
    tool = id;
    if (switched) brushSettings?.select();
    // (Sky & fog lies over the tool's panel.)
    skyOpen = false;
    showStrengthName();
    for (const c of document.querySelectorAll('canvas')) c.style.cursor = '';
    if (id === 'select') view.setCursor(null);
    picking = false;
    $('btnPick')?.classList.remove('active');
    if (toolbox.groupFor(id)) skyOpen = false;
    updatePanels();
    shared.refreshSelection?.();
    return true;
}

// One panel over the left of the view: the sky's when open, else the
// texture picker while painting, the placeables while placing.
let skyOpen = false;
// The underlay's panel lies there too, in place of the sky's.
let underlayOpen = false;
function updatePanels() {
    if (underlayOpen && skyOpen) underlayOpen = false;
    $('underlayPanel').hidden = !underlayOpen;
    $('btnUnderlay').classList.toggle('active', underlayOpen);
    if (underlayOpen) showUnderlay();
    else hideUnderlay();
    const opening = skyOpen && $('skyPanel').hidden;
    $('skyPanel').hidden = !skyOpen;
    // (its Ground box's cost reads the paint as it is now)
    if (opening) refreshSky();
    // (either lies over the tools' panels)
    const over = skyOpen || underlayOpen;
    toolbox.sync(tool, over);
    $('brushControls').hidden = !!shared.drawKind && shared.drawKind !== 'shape';
    $('immediatePaintModes').hidden = shared.active || !!shared.drawKind || tool !== 'paint';
    if (shared.active || shared.drawKind || editor.readOnly() || tool !== 'paint') resetShapeMode();
    $('paintShapeMode').disabled = editor.readOnly();
    selectOptions.sync(!over && tool === 'select');
    $('palette').hidden = over || !!shared.drawKind || !['paint', 'pullRoad'].includes(tool);
    $('streamReshapePanel').hidden = over || !shared.active || !['water', 'pullStream'].includes(tool);
    $('roadReshapePanel').hidden = !shared.active;
    $('pullRoad').setAttribute('aria-pressed', String(tool === 'pullRoad'));
    $('pullStream').setAttribute('aria-pressed', String(tool === 'pullStream'));

    $('placePanel').hidden = over || tool !== 'place';
    $('rampPanel').hidden = over || tool !== 'ramp';
    $('chasmPanel').hidden = over || tool !== 'chasm';
    $('lightPanel').hidden = over || tool !== 'light';
    if (tool === 'light' && !over) showLightTool();
    $('descentPanel').hidden = over || tool !== 'descent';
    $('entrancePanel').hidden = over || tool !== 'entrance';
    if (tool === 'entrance' && !over) showEntrances();
    $('scatterPanel').hidden = over || tool !== 'scatter';
    if (tool === 'scatter' && !over) showScatterables();
    $('ambiencePanel').hidden = over || tool !== 'ambience';
    setAmbienceOpen(tool === 'ambience' && !over);
    if (tool !== 'place' && view.selected) selectObject(null);
    if (tool === 'place' && !over) showPlaceables();
    showScenery();
    $('thingsPanel').hidden = over || tool !== 'things';
    if (tool === 'things' && !over) thingsTool.show();
    else thingsTool.hide();
    $('btnSky').classList.toggle('active', skyOpen);
}
// The Show menu's Scenery: unticked, the view hides what Place and Scatter put down (to work on the ground under a forest),
// but in the tools that place it or things among it. Remembered in this browser.
const SCENERY_KEY = 'landscaper.showScenery';
let sceneryTicked = store.get(SCENERY_KEY) !== 'off';
function showScenery() {
    view.setShowScenery(sceneryTicked || ['place', 'scatter', 'things'].includes(tool));
}
// Creatures, waypoints, triggers, sounds...: the Things tool.
let showLabel = () => {}; // the Show button's text, set with the Show menu below
const thingsTool = new ThingsTool({
    onActive: () => showLabel(),
    $,
    area: () => area,
    view,
    readOnly: () => locked() || localToolBlocked(area, 'things'),
    saveSoon: () => saveSoon(),
    say,
});
selectTool('raise');

const sizeIn = $('brushSize'),
    strengthIn = $('brushStrength'),
    softnessIn = $('brushSoftness');
const showSliders = () => {
    $('sizeOut').textContent = `${(+sizeIn.value).toFixed(1)} m`;
    $('strengthOut').textContent = `${Math.round(strengthIn.value * 100)}%`;
    brushSettings?.remember(tool);
    $('softnessOut').textContent = `${Math.round(softnessIn.value * 100)}%`;
};
sizeIn.oninput = strengthIn.oninput = softnessIn.oninput = showSliders;
showSliders();
brushSettings = initBrushSettings({
    tools: { ...TOOLS, pullRoad: { label: 'Pull road' }, pullStream: { label: 'Pull stream' } },
    tool: () => tool,
    size: sizeIn,
    strength: strengthIn,
    show: showSliders,
    store,
    ask,
});

$('btnWalk').onclick = () => {
    const on = !$('btnWalk').classList.contains('active');
    $('btnWalk').classList.toggle('active', on);
    view.setShowWalkability(on);
};

const library = new TextureLibrary();
let paintTexture = DEFAULT_TEXTURE;
let groundSwatches = '';

const CATEGORY_ORDER = ['Original ground', 'Grass', 'Flowers & leaves', 'Earth', 'Rock', 'Sand', 'Snow', 'Floors', 'Walls', 'Special'];
// The categories collapsed in the Paint panel (palette.js), as this browser last left them.
let collapsed = readCollapsed(store.get(COLLAPSED_KEY));

function buildPalette() {
    const sources = secondaryGrounds();
    groundSwatches = sources.join(',');
    const body = $('paletteBody');
    body.textContent = '';
    if (!library.catalog.length) {
        if (web.on) body.append(el('p', { textContent: "No texture library: the engine in this page didn't start." }));
        else
            body.innerHTML =
                '<p>No texture library. Run the page from <code>landscaper serve</code>: it builds a starter library from your game files the first time (or run <code>landscaper textures init</code>).</p>';
        return;
    }
    const swatches = [
        ...sources.map(id => ({
            id,
            name: `Original ground (${id.slice('@import:'.length)})`,
            source: 'Imported area',
            category: 'Original ground',
            url: `/api/import/${encodeURIComponent(id.slice('@import:'.length))}`,
        })),
        ...library.catalog,
    ];
    if (paintTexture.startsWith('@import:') && !sources.includes(paintTexture)) paintTexture = DEFAULT_TEXTURE;
    const categories = categoriesOf(swatches);
    body.append(
        el(
            'div',
            { className: 'palette-all' },
            el('button', {
                type: 'button',
                id: 'paletteCollapse',
                textContent: 'Collapse all',
                onclick: () => setCollapsed(allCollapsed(collapsed, categories)),
            }),
            el('button', { type: 'button', id: 'paletteExpand', textContent: 'Expand all', onclick: () => setCollapsed(new Set()) }),
        ),
    );
    categories.forEach((category, k) => {
        const textures = swatches.filter(t => t.category === category);
        const grid = el('div', { className: 'swatches', id: `paletteCategory${k}` });
        grid.dataset.category = category;
        for (const t of textures) {
            const b = document.createElement('button');
            b.className = 'swatch';
            b.dataset.texture = t.id;
            b.title = `${t.name} (${t.source})`;
            b.append(el('img', { loading: 'lazy', alt: '', src: t.url ?? library.swatchUrl(t.id) }), el('span', { textContent: t.name }));
            // (With Mix on, or with Shift, a click puts it in the mix or takes it out: mixpanel.js.)
            b.onclick = e => {
                if (shared.active || !mixClick(t.id, e.shiftKey)) selectTexture(t.id, false);
            };
            grid.appendChild(b);
        }
        const head = el(
            'button',
            { type: 'button', className: 'category', onclick: () => setCollapsed(toggled(collapsed, category)) },
            el('span', { className: 'chevron', ariaHidden: 'true' }),
            el('span', { className: 'name', textContent: category }),
            el('span', { className: 'count', textContent: String(textures.length), title: `${textures.length} textures` }),
        );
        head.dataset.category = category;
        head.querySelector('.count').dataset.total = String(textures.length);
        head.setAttribute('aria-controls', grid.id);
        body.append(el('h4', {}, head), grid);
    });
    selectTexture(paintTexture, false);
    mixLibraryChanged();
}

function secondaryGrounds() {
    return (area?.palette ?? []).filter(id => id.startsWith('@import:')).slice(1);
}

/** Collapses the Paint panel's categories in `next` (a set of their names) and opens the others, and keeps that in this browser. */
// The search box over the categories: matches show as you type; Escape empties it.
$('paletteSearch').oninput = () => showCollapsed();
$('paletteSearch').onkeydown = e => {
    if (e.key === 'Escape' && $('paletteSearch').value) {
        e.stopPropagation();
        $('paletteSearch').value = '';
        showCollapsed();
    }
};

function setCollapsed(next) {
    collapsed = next;
    store.set(COLLAPSED_KEY, writeCollapsed(collapsed));
    showCollapsed();
}

/** Shows each category of the Paint panel open or collapsed as `collapsed` says. A collapsed one keeps the texture painted with. */
function showCollapsed() {
    const categories = [];
    // (While searching, every match shows, collapsed or not, and a category without one is left out.)
    const query = $('paletteSearch').value.trim();
    let found = 0;
    for (const grid of document.querySelectorAll('#paletteBody .swatches')) {
        const category = grid.dataset.category;
        categories.push(category);
        let shown = 0;
        for (const b of grid.querySelectorAll('.swatch')) {
            const t = library.byId.get(b.dataset.texture);
            // (A mix's textures show in its strip, above the categories.)
            b.hidden = query
                ? !textureMatches(t ?? { id: b.dataset.texture }, query)
                : swatchHidden(collapsed, category, b.dataset.texture, !shared.active && mixOn() ? null : paintTexture);
            if (!b.hidden) shown++;
        }
        found += shown;
        grid.hidden = shown === 0;
        const head = document.querySelector(`#paletteBody .category[aria-controls="${grid.id}"]`);
        head.setAttribute('aria-expanded', String(query ? true : !collapsed.has(category)));
        head.parentElement.hidden = !!query && shown === 0;
        const count = head.querySelector('.count');
        count.textContent = query ? String(shown) : count.dataset.total;
    }
    $('paletteNoMatch').hidden = !query || found > 0;
    const all = document.querySelector('#paletteBody .palette-all');
    if (all) all.hidden = !!query;
    if (!$('paletteCollapse')) return;
    $('paletteCollapse').disabled = categories.every(c => collapsed.has(c));
    $('paletteExpand').disabled = !categories.some(c => collapsed.has(c));
}

/** Paints with texture `id`. `reveal` (any route but a click on its swatch) opens its category and scrolls its swatch into view. */
function selectTexture(id, reveal = true) {
    if (tool === 'pullRoad') selectTool('paint');
    paintTexture = id;
    shared.paintTextureChanged?.(id);
    const category = id.startsWith('@import:') ? 'Original ground' : library.byId.get(id)?.category;
    if (reveal && collapsed.has(category)) setCollapsed(opened(collapsed, category));
    else showCollapsed();
    markSwatches();
    if (reveal) document.querySelector(`#paletteBody .swatch[data-texture="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' });
    // Start loading it now so the first dab shows at once.
    if (!id.startsWith('@import:')) library.layerPixels(id).catch(() => {});
}

/** Marks the swatches the brush paints with: the mix's with Mix on, else the one texture. */
function markSwatches() {
    const mix = currentMix(),
        on = !shared.active && mixOn();
    const painted = new Set(on ? mix.textures.map(t => t.id) : [paintTexture]);
    for (const b of document.querySelectorAll('#paletteBody .swatch')) b.classList.toggle('active', painted.has(b.dataset.texture));
    showStrengthName();
}

initMixPanel({
    library,
    paintTexture: () => paintTexture,
    changed: () => {
        showCollapsed();
        markSwatches();
    },
});

// The library comes from the engine; it is loaded once /api/me has said whether there is one (see the start, at the end).
async function loadLibrary() {
    if (engine.up && (await library.load())) view.setLibrary(library);
    buildPalette();
    showMissing();
}

// The eyedropper: click the ground to paint with what is there. Ground you painted gives its library texture; the ground of an
// imported area gives the tileset's own texture under the click, which the server puts in the library (as "Tileset") the first time.
function setPicking(on) {
    if (on && tool === 'pullRoad') selectTool('paint');
    picking = on;
    $('btnPick').classList.toggle('active', on);
    canvas.style.cursor = on ? 'crosshair' : '';
    if (on) say('Click the ground to pick up its texture.');
}
$('btnPick').onclick = () => setPicking(!picking);

/** Picks the texture at area point `p` up: to paint with alone, or with `add` (Shift) into the mix. */
async function pickTexture(p, add = false) {
    const ground = area.textureAt(p.x, p.y);
    if (!ground) return;
    const picked = (id, name) => {
        if (add && !shared.active) {
            mixPicked(id);
            say(`Added ${name} to the mix. Shift-click more ground to add another; Esc ends picking.`);
            return;
        }
        if (!shared.active) setMixOn(false);
        selectTexture(id);
        say(`Picked ${name}.`);
    };
    if (!ground.startsWith('@import:') || secondaryGrounds().includes(ground)) {
        picked(
            ground,
            ground.startsWith('@import:')
                ? `Original ground (${ground.slice('@import:'.length)})`
                : (library.byId.get(ground)?.name ?? ground),
        );
        return;
    }
    if (readOnly) {
        say("You are looking at someone else's area: nothing can be picked up into the library.");
        return;
    }
    say('Picking up the ground texture…');
    let r = {};
    let ok = false;
    try {
        const res = await api(
            `/api/pick-texture?name=${encodeURIComponent(ground.slice('@import:'.length))}&x=${p.x.toFixed(2)}&y=${p.y.toFixed(2)}`,
            { method: 'POST' },
        );
        ok = res.ok;
        r = await res.json();
    } catch {
        /* r stays empty */
    }
    if (!ok) {
        say(r.error ?? 'Could not pick up that texture.');
        return;
    }
    if (r.added) {
        await library.load();
        buildPalette();
    }
    picked(r.id, library.byId.get(r.id)?.name ?? r.name);
    if (r.added) say(`${$('statusMsg').textContent} It is in the Tileset textures now.`);
}

// A texture pack installed or removed, or starter textures added (missing.js): the library again, the view's textures, and the
// palette. A texture painted with that left gives way to the default; one the open area lacks shows as missing.
async function libraryChanged() {
    await library.load();
    view.setLibrary(library);
    if (!stillThere(library.catalog, paintTexture)) paintTexture = DEFAULT_TEXTURE;
    buildPalette();
    showMissing();
}
initPacks({ changed: libraryChanged, swatchUrl: id => library.swatchUrl(id) });

initPlace(editor);
initMissingModels({ area: () => area, models });

initImport({ ...editor, openArea });
initModuleOverview({ openArea, area: () => area, me: () => me });

$('btnOpen').onclick = async () => {
    const list = $('openList');
    list.textContent = 'Loading…';
    $('openDialog').showModal();
    let areas = [];
    let unlisted = [];
    try {
        const answer = await (await api('/api/areas', { own: true })).json();
        areas = answer.areas ?? [];
        unlisted = unlistedOf(answer);
    } catch {
        /* none */
    }
    // An admin on a team server can look at anyone's workspace.
    const who = $('openWho');
    who.hidden = !(me.team && me.admin);
    if (!who.hidden && !who.firstChild) {
        let users = [];
        try {
            users = (await (await api('/api/users')).json()).users ?? [];
        } catch {
            /* none */
        }
        const pick = document.createElement('select');
        pick.add(new Option('My workspace', ''));
        for (const u of users.filter(u => u.user !== me.user))
            pick.add(new Option(`${u.user}: ${u.areas} area${u.areas === 1 ? '' : 's'} (read-only)`, u.user));
        pick.value = me.viewing ?? '';
        pick.onchange = () => viewAs(pick.value);
        who.append('Workspace', pick);
    }
    noteSaved(areas);
    // Areas only saved here (never exported) too: yours, so not while looking at someone else's workspace.
    if (!readOnly && !guest.owner)
        for (const name of browserCopies()) if (!areas.some(a => a.name === name)) areas.push({ name, local: true });
    list.textContent = '';
    for (const a of areas) {
        const row = document.createElement('div');
        row.className = 'open-row';
        const b = document.createElement('button');
        b.type = 'button';
        const kind = a.kind === 'underground' ? ' cave' : a.kind === 'interior' ? ' interior' : '';
        const what = a.local
            ? 'only in this browser'
            : `${a.tiles}×${a.tilesY ?? a.tiles}${kind} · module ${a.module}${a.exported ? '' : ' · not exported yet'}`;
        b.append(
            el('span', {}, el('b', { textContent: a.name }), !guest.owner && a.name === area.name && ' (open)'),
            el('small', { textContent: what }),
        );
        b.onclick = () => {
            $('openDialog').close();
            // (One of one's own areas, from a page that edits someone's by invite: one's own workspace again, with it open.)
            if (guest.owner) {
                rememberOpen(a.name);
                backToMine();
                return;
            }
            openArea(a);
        };
        row.appendChild(b);
        if (shared.active && !a.local && a.name !== area.name) {
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.textContent = 'Delete…';
            remove.className = 'danger';
            remove.onclick = async () => {
                const yes = await ask({
                    title: `Delete ${a.name}?`,
                    text: 'The engine sets the working map aside in its deleted folder. The open shared map stays open.',
                    ok: `Delete ${a.name}`,
                    danger: true,
                });
                if (yes !== true) return;
                try {
                    await shared.run({ type: 'file', action: 'delete', name: a.name, confirm: a.name });
                    row.remove();
                } catch (err) {
                    say(err.message);
                }
            };
            row.appendChild(remove);
        }
        if (a.imported && !readOnly && !shared.active && !guest.owner) {
            // Import it again from the original it was imported from (with
            // whatever the importer now does better).
            const re = document.createElement('button');
            re.type = 'button';
            re.className = 'reimport';
            re.textContent = 'Re-import';
            re.title = 'Import this area again from its original: its ground, pictures and objects start over';
            re.onclick = () => reimport(a, re);
            row.appendChild(re);
        }
        list.appendChild(row);
    }
    if (!areas.length)
        list.textContent = emptyText({
            up: engine.up,
            web: web.on,
            team: me.team,
            viewing: readOnly ? me.viewing : null,
            owner: guest.owner,
            needsEngine: NEEDS_ENGINE,
        });
    list.append(...unlistedRows(unlisted));
};

// How many times Open has been asked: each opening's answer counts only if no later one was asked meanwhile.
let opening = 0;

/** Opens area `a` (an entry of Open's list): from landscaper (its saved copy, else its last export), after the saves before
 *  it and its copy in this browser (loadArea); or from this browser if it only lives here (a save that failed). It isn't
 *  saved again: nothing has changed. `settle` false leaves the copy in this browser as it is (see loadArea). */
async function openArea(a, settle = true) {
    try {
        const catalog = a.catalog ?? null;
        if (catalog && a.name === area?.name) return;
        if (catalog && !navigationAllowed(shared, me, catalog.workspace))
            throw new Error('The selected workspace or shared host changed; refresh the overview.');
        if (shared.active) {
            await shared.run({ type: 'file', action: 'open', name: a.name, ...(catalog ? { catalog } : {}) });
            return;
        }
        // (an area opened after this one, whose answer came first, stays open)
        const mine = ++opening;
        const current = area;
        let before = null;
        if (catalog) {
            if (currentStroke()) throw new Error('Finish the current stroke before opening another area.');
            await flushSave();
            if (mine !== opening) return;
            if (area !== current || shared.active || !navigationAllowed(shared, me, catalog.workspace))
                throw new Error('The open area or workspace changed; refresh the overview.');
            if (!readOnly && (unsaved(current) || browserCopy(current.name) || $('statusMsg').dataset.saveFailed))
                throw new Error('Resolve the current area’s save or recovery copy before navigating.');
            before = JSON.stringify(current.toJSON());
        }
        const guard = () =>
            mine === opening &&
            area === current &&
            !shared.active &&
            navigationAllowed(shared, me, catalog.workspace) &&
            !currentStroke() &&
            unchangedForNavigation(before, JSON.stringify(current.toJSON()), !readOnly && unsaved(current));
        const opened = a.local ? openCopy(a.name) : await loadArea(a.name, settle, catalog ? { ...catalog, guard } : null);
        if (mine !== opening) return;
        if (catalog && !guard()) throw new Error('The open area changed during navigation; it was kept open.');
        // Reopened while it was still being changed here (during the load): what is open is newer than the answer.
        if (opened.name === area.name && unsaved(area)) {
            say(`${area.name} has changes the engine hasn't saved yet: kept as it is.`);
            return;
        }
        setArea(opened);
        noteOpen(area.name);
        say(`Opened ${area.name} (module ${area.module}).`);
    } catch (err) {
        showError(`Couldn't open ${a.name}: ${err.message}`, 'Open failed');
    }
}

initScatter({ ...editor, busy: currentStroke });
initAmbienceTool({ ...editor, models: () => models, library, saveSoon: () => saveSoon(), say });

initSky({ ...editor, saveSoon });
initUnderlay({ ...editor, saveSoon });
initMenus();

$('btnSky').onclick = () => {
    skyOpen = !skyOpen;
    updatePanels();
};
$('btnUnderlay').onclick = () => {
    underlayOpen = !underlayOpen;
    skyOpen = false;
    updatePanels();
};
$('underlayClose').onclick = () => {
    underlayOpen = false;
    updatePanels();
};
$('skyClose').onclick = () => {
    skyOpen = false;
    updatePanels();
};

const canvas = view.renderer.domElement;
initWater(editor);
initEntranceTool({ ...editor, library, sizeIn });
initStrokes({
    ...editor,
    // Draw's geometry is routed by shared-canvas, never by the brush.
    // Suppress the local brush ring, including after Apply/Cancel.
    tool: () => (shared.drawKind ? 'select' : tool),
    readOnly: () => !!shared.drawKind || editor.readOnly(),
    thingsTool,
    selectTool,
    paintTexture: () => paintTexture,
    mixOn,
    currentMix,
    picking: () => picking,
    setPicking,
    pickTexture,
    library,
    sizeIn,
    strengthIn,
    softnessIn,
    lightPair,
});
initLightTool({ ...editor, night: skyShowsNight, saveSoon: () => saveSoon(), say });

// The Show menu: which kinds of thing are on the map out of the Things tool.
{
    const boxes = [...document.querySelectorAll('#menuShow input[data-kind]')];
    // In the Things tool everything shows, whatever is ticked: the button says so.
    const label = () => {
        $('btnShow').textContent =
            (thingsTool.active ? 'Show: all (Things tool)' : `Show (${thingsTool.shown.size + (sceneryTicked ? 1 : 0)})`) +
            ($('showOriginalGround').checked ? ' · Original ground' : '');
    };
    const scenery = $('showScenery');
    scenery.checked = sceneryTicked;
    const setScenery = on => {
        scenery.checked = sceneryTicked = on;
        store.set(SCENERY_KEY, on ? 'on' : 'off');
        showScenery();
        label();
    };
    scenery.onchange = () => setScenery(scenery.checked);
    showLabel = label;
    for (const cb of boxes) {
        cb.checked = thingsTool.shown.has(cb.dataset.kind);
        cb.closest('label').style.setProperty('--kind', css(THING_COLOURS[cb.dataset.kind] ?? 0xffffff));
        cb.onchange = () => {
            thingsTool.setShown(cb.dataset.kind, cb.checked);
            label();
        };
    }
    const all = on => {
        for (const cb of boxes) {
            cb.checked = on;
            thingsTool.setShown(cb.dataset.kind, on);
        }
        setScenery(on);
    };
    // A view-only inspection aid: never changes the shared area or its export.
    $('showLegacyTiles').onchange = () => {
        view.setLegacyTileDetails($('showLegacyTiles').checked);
        if (view.selected && !view.objectVisible(view.selected)) selectObject(null);
    };
    $('showImportedBase').onchange = () => view.setImportedBaseImage($('showImportedBase').checked);
    $('showOriginalGround').onchange = () => {
        view.setOriginalGroundOnly($('showOriginalGround').checked);
        label();
    };
    // Imported buildings: cut the roofs and upper floors away to see inside (the height is kept in this browser).
    const cutOn = $('showCut'),
        cutH = $('cutHeight'),
        cutOut = $('cutOut');
    try {
        const k = JSON.parse(store.get('landscaper.cut') ?? 'null');
        if (k) {
            cutOn.checked = !!k.on;
            cutH.value = k.h ?? 3;
        }
    } catch {
        /* default */
    }
    const cut = () => {
        cutOut.textContent = `${cutH.value} m`;
        $('cutRow').style.opacity = cutOn.checked ? '1' : '0.5';
        view.setCut(cutOn.checked ? +cutH.value : null);
        store.set('landscaper.cut', JSON.stringify({ on: cutOn.checked, h: +cutH.value }));
    };
    cutOn.onchange = cut;
    cutH.oninput = cut;
    cut();
    $('showAll').onclick = () => all(true);
    $('showNone').onclick = () => all(false);
    label();
}

/** Shows a new blank area: the one the page starts with when no area was open, or after the open one was deleted. */
function showBlank() {
    setArea(Area.create('untitled', 8, 'hills'), true);
}

/** Shows area `a`. `blank`: the area made when none was open, which the engine has never seen: nothing to look up or check
 *  until it is changed (saveSoon checks it then). */
function setArea(a, blank = false) {
    resetShapeMode();
    shared.resetPaint?.();
    // A stroke under way ends on the area it began on: it never carries on into this one (with that area's textures, and its
    // undo step left behind).
    if (currentStroke()) endStroke();
    // The area open until now: its last change is saved before it goes (not 800 ms later, or never).
    flushSave();
    shared.clearPull?.();
    area = a;
    buildPalette();
    // (with ?debug, the area as it opens is kept, to replay its edits onto: window.landscaper.replay())
    editsFor(a, { keepStart: new URLSearchParams(location.search).has('debug') });
    view.setArea(a);
    thingsTool.selectedId = null;
    if (!blank) thingsTool.loadOriginals();
    thingsTool.refresh();
    canvasShown(a);
    $('areaInfo').textContent = `${a.canvas ? 'canvas ' : ''}${a.name} · ${a.tiles}×${a.tilesY} tiles (${a.sizeX}×${a.sizeY} m)`;
    $('areaInfo').title = $('areaInfo').textContent;
    piecesShown(a);
    $('report').hidden = true;
    showAreaSky(a);
    shared.refreshSelection?.();
    showMissing();
    if (tool === 'entrance' && !skyOpen) showEntrances();
    if (tool === 'ambience' && !skyOpen) showAmbienceTool();
    if (tool === 'light' && !skyOpen) showLightTool();
    if (!blank) checkSoon();
    showMissingModels();
    underlayAreaChanged();
    mainLayers?.refresh();
}

// Who is signed in (on a team server) and whose workspace is shown: your own,
// or for an admin looking, someone else's (read-only: it is never saved).
let me = { team: false, user: 'local', name: 'You', admin: true, viewing: null };
let readOnly = false;

async function loadMe() {
    const res = await api('/api/me');
    if (res.status === 401 || res.status === 403) showError((await json(res)).error || 'You are not signed in.', 'Not signed in');
    else if (res.ok) {
        try {
            me = await res.json();
        } catch {
            engine.up = false; // (a file server that answers every path with the page)
        }
    } else engine.up = false; // no engine: stopped (503 from api()), or a plain file server (404)
    keySettings?.load(me);
    brushSettings?.load(me);
    editorSettings?.load(me);
    readOnly = !!me.viewing;
    viewing.user = me.viewing || null;
    reportContext.team = !!me.team;
    reportContext.reports = !!me.reports;
    reportContext.project = me.project || null;
    if (reportContext.reports)
        $('helpReport').title = 'Tell the team what went wrong: a report box opens with a draft, which you check before it is sent';
    reportContext.names = [me.user, me.name];
    showWho();
    showEngine();
    showNoGame(engine.up && me.game === false, !!me.stock);
    showVersion(engine.up ? me.version : null);
}

/** Without the engine the page sculpts; the banner says so once, and Live stays off. The texture library comes from the engine:
 *  loaded the first time it answers (without it, the Paint panel says why it is empty). */
function showEngine() {
    $('noEngine').hidden = engine.up;
    if (!engine.up) showLive('off');
    if (library.catalog.length) return;
    if (engine.up) loadLibrary();
    else buildPalette();
}
$('noEngineClose').onclick = () => {
    $('noEngine').hidden = true;
};

/** Which of the file menu's buttons show, and which are off while looking at someone else's workspace. */
function showButtons() {
    // (By invite, the page reaches the owner's area through its live session only: the engine refuses the rest.)
    const away = readOnly || !!guest.owner;
    for (const id of ['btnExport', 'btnCheck', 'btnImport', 'btnDelete', 'btnShowcase']) if ($(id)) $(id).disabled = away;
    for (const id of ['btnOpenAreaFile', 'btnSaveFile']) if ($(id)) $(id).disabled = locked();
    if (guest.owner) for (const id of ['btnNew', 'btnNewCanvas', 'btnOpenCanvas', 'btnCanvasFromArea']) $(id).disabled = true;
    $('btnActivity').hidden = !(me.team && me.admin);
    $('sepFile').hidden = $('btnActivity').hidden;
    $('btnVersion').hidden = !(me.team && me.versions);
    // Publish opens pull requests through a review service when there is one; without it, it makes a package to download.
    // (Not in the browser: a package is a module's source files for a team, and the page's export is its download.)
    $('btnPublish').hidden = !((me.team && me.publish) || me.package) || web.on;
    $('btnPublish').querySelector('span').textContent = me.package ? 'Package for your module…' : 'Publish to the team…';
    // Its dialog says the same: a package to download, or pull requests for the team.
    $('pubTitle').textContent = me.package ? 'Package for your module' : 'Publish to the team';
    $('pubGo').textContent = me.package ? 'Download the package' : 'Open the pull requests';
    $('btnPublish').disabled = away;
    $('btnVersion').disabled = away;
    if (area?.canvas) canvasShown(area);
}

function showWho() {
    showButtons();
    const who = $('who');
    who.textContent = '';
    who.classList.toggle('viewing', readOnly || !!guest.owner);
    if (!me.team) return;
    if (guest.owner) {
        who.append(
            guest.refused
                ? `${me.name}: ${guest.owner}'s ${guest.area} isn't shared with you`
                : `${me.name}: editing ${guest.owner}'s ${guest.area} by invite`,
        );
        const back = document.createElement('button');
        back.type = 'button';
        back.textContent = 'Back to mine';
        back.onclick = backToMine;
        who.append(back);
    } else if (readOnly) {
        who.append(`Viewing ${me.viewing}'s workspace: read-only`);
        const back = document.createElement('button');
        back.type = 'button';
        back.textContent = 'Back to mine';
        back.onclick = () => viewAs('');
        who.append(back);
    } else {
        who.append(`${me.name}${me.admin ? ' (admin)' : ''}`);
    }
}

// Do not start the upstream replay session alongside the validated host canvas.
$('btnShare').hidden = true;
$('btnInvite').hidden = true;
initActivity();
initPublish({ ...editor, flushSave });
initScripts(editor);

// Save a version, Delete area, and autosave (save.js).
// (By invite nothing is saved but through the live session, nor kept in this browser: the area is the owner's.)
initSave({
    ...editor,
    readOnly: () => locked() || !!guest.owner,
    open: name => openArea({ name }, false),
    blank: showBlank,
});
initCanvas({ ...editor, setArea, flushSave, saveSoon: () => saveSoon() });
initPieces({ ...editor, flushSave, saveSoon: () => saveSoon() });

/** An admin looks at `user`'s workspace ('' for their own), then the page reloads in it. */
async function viewAs(user) {
    await flushSave();
    await api(`/api/view-as?user=${encodeURIComponent(user)}`, { method: 'POST' });
    location.reload();
}

initLive({ ...editor, stroke: currentStroke, showEngine });

/** Redraws the area after undo or redo: the ground and its shadows only where they changed (area.lastChange). */
function refreshAll() {
    if (view.selected && !area.objects.includes(view.selected)) selectObject(null);
    const change = area.lastChange ?? { rect: view.everything(), heights: view.everything(), entrances: [], shadow: true };
    area.lastChange = null;
    view.markDirty(change.rect, false);
    view.markDirty(change.heights);
    if (area.band) view.markBand();
    for (const e of change.entrances) view.markEntrance(e);
    view.updateEntrances();
    view.syncObjects();
    view.updateShade(change.shadow);
    view.updateWater();
    view.syncPalette();
    if (groundSwatches !== secondaryGrounds().join(',')) buildPalette();
    thingsTool.refreshAll();
    shared.refreshSelection?.();
    // (its rows hold the entrances they were drawn for, which undo and redo replace with copies)
    if (tool === 'entrance' && !skyOpen) showEntrances();
    view.updateAmbience();
    if (tool === 'ambience' && !skyOpen) showAmbienceTool();
    view.updateLights();
    if (tool === 'light' && !skyOpen) showLightTool();
    refreshSky();
    showMissing();
    mainLayers?.refresh();
    saveSoon();
}
initMissing({ ...editor, library, refresh: refreshAll, reload: libraryChanged });
let areaLists = null;
$('btnSettings').onclick = async () => {
    if (!area || readOnly || guest.owner) return;
    const meta = await thingsTool.loadMeta();
    // (a failed answer isn't kept: the next time asks again, and the settings show plain numbers meanwhile)
    areaLists ??= await api('/api/area-lists')
        .then(r => (r.ok ? r.json() : null))
        .catch(() => null);
    openSettings(area, meta.template, areaLists ?? {}, () => {
        saveSoon();
        say('Area settings kept.');
    });
};
$('menuArea')
    .querySelector('.menu-btn')
    .addEventListener('click', () => {
        $('btnCeiling').hidden = !area?.enclosed();
        $('btnHeightmap').hidden = !area || area.enclosed();
    });
$('btnCeiling').onclick = async () => {
    if (!area?.enclosed() || readOnly || guest.owner) return;
    const text = await ask({
        title: 'Ceiling height',
        text: 'How many metres of headroom to keep over the floor everywhere, so a passage that descends keeps the same ceiling. Leave empty for one flat roof (the walls grow as the floor drops).',
        ok: 'Set',
        input: { label: 'Metres (2 to 20)', value: area.clearance ?? '', placeholder: 'flat roof' },
        submit: v => (v === '' || (+v >= 2 && +v <= 20) ? undefined : 'Between 2 and 20 metres, or empty.'),
    });
    if (text === null) return;
    if (shared.active) {
        shared.command({ type: 'properties', properties: { clearance: text === '' ? null : +text } });
        return;
    }
    // (part of the undo step before, as it has always been)
    edit(area, { type: 'set', step: false, changes: [{ path: ['clearance'], value: text === '' ? null : +text }] });
    view.markDirty(view.everything(), false);
    saveSoon();
    say(area.clearance ? `The ceiling stays ${area.clearance} m over the floor.` : 'One flat roof.');
};
$('btnUndo').onclick = () => {
    if (shared.active) shared.command({ type: 'undo' });
    else if (area && edit(area, { type: 'undo' }).done) refreshAll();
    if ($('statusMsg').textContent.includes('Ctrl+Z takes it back')) say('');
};
$('btnRedo').onclick = () => {
    if (shared.active) shared.command({ type: 'redo' });
    else if (area && edit(area, { type: 'redo' }).done) refreshAll();
};

// The New area dialog (newarea.js).
initNewArea({ setArea, thingsTool, library });
initShowcase({ setArea });

// The engine in this browser (webdemo.js): Download area, Open area from a file, Help's source link.
initWebDemo({ area: () => area, setArea });
initAreaFile({ area: () => area, setArea, readOnly: locked });

// Import heightmap (heightmap.js): the whole ground changes, so all of it is redrawn and saved.
initHeightmap({
    area: () => area,
    readOnly: locked,
    changed: () => {
        area.lastChange = null;
        refreshAll();
    },
});

initExport({ ...editor, flushSave, saveSoon });

// The report box (report.js).
initReport();

const STEP = Math.PI / 36;
// Capture F1 and reload before the chat draft stops key propagation.
window.addEventListener(
    'keydown',
    e => {
        if (bindings.is('help', e)) {
            e.preventDefault();
            e.stopImmediatePropagation();
            if (!$('keybindingsDialog').open) keySettings.show();
        } else if (bindings.is('reload', e)) {
            e.preventDefault();
            e.stopImmediatePropagation();
            reloadEditor();
        }
    },
    true,
);

window.addEventListener('keydown', e => {
    if (textFocus(e) || keyBelongsTo(e.target, e) || ($('authoringLayerDialog').open && e.target?.closest?.('#authoringLayerDialog')))
        return;
    if (bindings.is('cancel', e) && underlayEscape()) return;
    if (bindings.is('cancel', e) && underlayOpen) {
        underlayOpen = false;
        updatePanels();
        return;
    }
    if (bindings.is('cancel', e) && skyOpen) {
        skyOpen = false;
        updatePanels();
        return;
    }
    if (tool === 'paint' && !editor.readOnly() && !shared.drawKind && shapeKey(e)) {
        e.preventDefault();
        return;
    }
    if (tool === 'things' && !editor.readOnly() && thingsTool.key(e)) {
        e.preventDefault();
        return;
    }
    if (transformer.active) {
        if (transformer.key(e)) e.preventDefault();
        return;
    }
    if (tool === 'place' && view.selected) {
        if (localToolBlocked(area, 'place') || !identityEditable(area, 'object:' + view.selected.id)) {
            selectObject(null);
            return;
        }
        const transform = bindings.match(e, 'place', shared.active);
        if (transform) {
            e.preventDefault();
            transformer.begin(transform.id.split('.')[1]);
            return;
        }
        const selected = bindings.match(e, 'selection', shared.active);
        if (selected) {
            e.preventDefault();
            if (selected.id === 'selection.delete') removeObject(view.selected);
            else
                changeSelected(o => {
                    o.bearing = (o.bearing ?? 0) + (selected.id === 'selection.left' ? Math.PI / 12 : -Math.PI / 12);
                });
            return;
        }
        if (bindings.is('cancel', e)) {
            selectObject(null);
            return;
        }
    }
    if (bindings.is('cancel', e) && picking) {
        setPicking(false);
        return;
    }
    const action = bindings.match(e, 'editor', shared.active);
    if (!action) return;
    if ((action.tool || action.id === 'picker') && currentStroke()) return;
    e.preventDefault();
    if (action.tool) selectTool(action.tool);
    else if (action.camera) {
        if (action.camera === 'pan') view.panBy(action.x, action.y);
        else if (action.camera === 'orbit') view.orbitBy(-action.x * STEP, -action.y * STEP);
        else if (action.camera === 'in') view.zoomBy(0.88);
        else if (action.camera === 'out') view.zoomBy(1 / 0.88);
        else view.topDown();
    } else if (action.id === 'picker') {
        if (selectTool('paint')) setPicking(true);
    } else if (action.id === 'brush.smaller' || action.id === 'brush.larger') {
        if (shared.drawKind && shared.drawKind !== 'shape') return;
        sizeIn.value = +sizeIn.value + (action.id === 'brush.smaller' ? -1 : 1);
        showSliders();
    } else if (action.id === 'frame') view.frame();
    else if (action.element) $(action.element)?.click();
});
keySettings = initKeybindingSettings();
editorSettings = initEditorSettings({
    view,
    brush: brushSettings,
    keys: keySettings,
    store,
    busy: () => !!currentStroke() || moving() || !!thingsTool.draft?.length,
});

// The area last open: from landscaper, or this browser if it couldn't take it.
// (loadMe loads the texture library when the engine answers: showEngine)
await loadMe();
initHaks(me, { flushSave });
// (the particle pack's kinds draw the area's placements in their colours)
if (engine.up) loadParticles();
// A reviewer's link (?review=<builder>/<area>, in a pull request): an admin looks at that builder's area, read-only.
let reviewArea = null;
{
    const review = new URLSearchParams(location.search).get('review');
    const [who, name] = (review ?? '').split('/');
    if (review && me.team && me.admin && who && name) {
        if (me.viewing !== who && !session.get('landscaper.review')) {
            session.set('landscaper.review', '1');
            await api(`/api/view-as?user=${encodeURIComponent(who)}`, { method: 'POST' });
            location.reload();
            await new Promise(() => {}); // (the page is reloading)
        }
        session.remove('landscaper.review');
        if (me.viewing === who) reviewArea = name;
        const rest = new URLSearchParams(location.search);
        rest.delete('review');
        history.replaceState(null, '', `${location.pathname}${rest.size ? `?${rest}` : ''}`);
    }
}
// (the copies kept in this browser, read before anything asks for one)
await loadCopies();
if (!readOnly && !guest.owner) await moveBrowserAreas();
{
    // (the browser page's ?area= link, from the showcase: that area instead of the last one)
    let linked = null;
    let linkFailed = null;
    try {
        linked = await linkedArea();
    } catch (err) {
        linkFailed = err;
    }
    const current = guest.owner ? guest.area : (reviewArea ?? (readOnly ? null : lastOpen()));
    const local = !reviewArea && !guest.owner && current && browserCopy(current);
    // The engine's copy when it has one, with its version: without it, Delete took the area for one saved from another tab
    // since, and its next save went unchecked.
    // (By invite, the engine's own reason when it refuses: the invite revoked, run out, or never made.)
    let refused = null;
    const shared = async () => {
        try {
            return await loadArea(guest.area, false);
        } catch (err) {
            refused = err.message;
            return null;
        }
    };
    const opened = linked ?? (guest.owner ? await shared() : current ? await openAtStart(current, local) : null);
    if (opened) {
        setArea(opened);
    } else showBlank();
    if (refused) {
        guest.refused = refused;
        showWho();
        showError(
            `${guest.owner}'s ${guest.area} can't be opened: ${refused}. Back to mine opens your own areas.`,
            "Couldn't open the shared area",
        );
    }
    if (linked) noteOpen(linked.name);
    if (linkFailed) showError(linkFailed.message, "Couldn't open the area");
}

mainLayers = initMainLayers({
    area: () => area,
    view,
    thingsTool,
    clearObject: () => selectObject(null),
    readOnly: () => readOnly || !!guest.owner,
    async submit(c) {
        if (readOnly || guest.owner) throw new Error('Read-only area');
        if (shared.active) return shared.run(c);
        const result = new CanvasDocument(area, thingsTool.originals).apply(c);
        if (result.changed) refreshAll();
        return result;
    },
});
mainLayers.refresh();
await initSharedCanvas({
    refreshPaintMode: () => {
        $('mixPanelWrap').hidden = shared.active;
        for (const id of ['btnOpenAreaFile', 'btnSaveFile']) if ($(id)) $(id).disabled = locked();
        $('immediatePaintModes').hidden = shared.active || !!shared.drawKind || tool !== 'paint';
        if (shared.active) resetShapeMode();
        markSwatches();
    },
    ...editor,
    stroke: currentStroke,
    softnessIn,
    canvasReadOnly: () => readOnly || !!guest.owner,
    editorSettings,
    thingsTool,
    setArea,
    refreshAll,
    selectTool,
    refreshDrawToolbar: updatePanels,
    sizeIn,
    strengthIn,
    library,
    selectTexture,
    paintTexture: () => paintTexture,
    picking: () => picking,
    setPicking,
    pickTexture,
});
