// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The page's start-up and wiring: makes the view and the tools, gives each feature file what it needs of the editor through its
// init function, and handles the keys. Here: the tool buttons, the Paint tool's textures and eyedropper, Open, the Show menu, who
// is signed in, the area's undo and settings, the keys, and opening the last area at start. Elsewhere: placeables (place.js),
// importing (import.js), scatter (scatter.js), sky & fog (sky.js), the menus (menus.js), the pointer and its strokes (strokes.js),
// water (water.js), entrances (entrancetool.js), activity and publish (activity.js, publish.js),
// autosave (save.js), the live path check (live.js), New area (newarea.js), and Export and Check paths (export.js).

import { Area, DEFAULT_TEXTURE } from './area.js';
import { View } from './view.js';
import { initCompass } from './compass.js';
import { ROOF_MAX, ROOF_MIN, roofProblem } from './roof.js';
import { TOOLS } from './tools.js';
import { ICONS } from './icons.js';
import { TextureLibrary } from './textures.js';
import { TURNS, turnOf, turnTransform, turnWords } from './turn.js';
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
    IN_AREA,
    ofKind,
} from './palette.js';
import { stillThere } from './packs.js';
import { cancelShape, drawingShape, shapeKey, shapeOn } from './shapetool.js';
import { replacing, setReplacing } from './replacetool.js';
import { cancelDraw, drawingCurve, drawKey, refreshDraw, openCurve, openCurveId } from './drawtool.js';
import { initSelectTool } from './selecttool.js';
import { initTileSwap } from './tileswap.js';
import { importName } from './tilefits.js';
import { initMixPanel, mixClick, mixOn, mixPicked, setMixOn, currentMix, mixLibraryChanged, mixFromGround } from './mixpanel.js';
import { initCoverKey } from './coverkey.js';
import { initCoverPanel, paintChosen } from './coverpanel.js';
import { PICK_MIN_SHARE, groundShares, shares } from './mix.js';
import { initPacks } from './packsdialog.js';
import { initOwnTextures } from './owndialog.js';
import { ThingsTool } from './things.js';
import './thingprops.js'; // (adds the properties panel to ThingsTool)
import './newbp.js'; // (adds the builder's own blueprints to ThingsTool)
import { ask } from './ask.js';
import { initBrushSettings, wheelSize } from './brush-settings.js';
import { THING_COLOURS, css } from './thingcolours.js';
import { openSettings } from './settings.js';
import { soundPrefs, setSoundPrefs, onSound } from './sounds.js';
import { api, engine, json, NEEDS_ENGINE, signIn, viewing } from './api.js';
import { IN_APP } from './desktop.js';
import { $, el, session, store, say } from './dom.js';
import { showNoGame } from './nogame.js';
import { initImport, reimport } from './import.js';
import { initRoundTrip, showRoundTrip } from './roundtrip.js';
import { initSky, showAreaSky, refreshSky, skyShowsNight } from './sky.js';
import { initLightTool, showLightTool, lightPair } from './lighttool.js';
import { initMenus } from './menus.js';
import { initWorldBuilder } from './suite-entry.js';
import { mountSuiteCommandMenus } from './suite-command-menu.js';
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
import { initReport, reportActions, showError } from './report.js';
import { initNewArea } from './newarea.js';
import { initShowcase } from './showcase.js';
import { initModelImport } from './glbdialog.js';
import { modelImportShown } from './glbimport.js';
import { unlistedOf, unlistedRows } from './unlisted.js';
import { initHeightmap } from './heightmap.js';
import { initLegacyPurge } from './legacy-purge-ui.js';
import { purgeRefusal } from './legacy-purge.js';
import {
    initUnderlay,
    underlayAreaChanged,
    underlayEscape,
    toggleUnderlay,
    showUnderlay,
    hideUnderlay,
    refreshPictures,
    pictureBytes,
    prunePictures,
} from './underlay.js';
import { initLayers, refreshLayers } from './layerpanel.js';
import { initPlace, selectObject, removeObject, changeSelected, transformer, showPlaceables, models, footing } from './place.js';
import { initScatter, showScatterables, scatterSetup, cleanScatterSetup, applyScatterSetup } from './scatter.js';
import { initCreatureMix } from './creaturemix.js';
import { initAmbienceTool, setAmbienceOpen, showAmbienceTool, loadParticles } from './ambiencetool.js';
import { initWater } from './water.js';
import { keyBelongsTo, keymap } from './keys.js';
import { initKeysDialog } from './keysui.js';
import { initEntranceTool, showEntrances, entranceKey } from './entrancetool.js';
import { initStrokes, currentStroke, endStroke, moving } from './strokes.js';
import {
    initSave,
    saveSoon,
    flushSave,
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
    deleteListed,
    gone,
} from './save.js';
import { guest } from './guest.js';
import { emptyText, originText } from './openlist.js';
import { goRefusal, isTarget, namedArea } from './arealinks.js';
import { initHandover, showHandoverButton } from './handover.js';
import { backToMine, initInvites, inviteEnded, showInviteButton, showShared } from './inviteui.js';
import { canvasShown, initCanvas, openCanvas } from './canvasui.js';
import { headerModes, toolbarWindowshade } from './editor-pane.js';
import { initAppearance } from './appearance.js';
import { initPieces, piecesShown } from './piecesui.js';
import { initLive, showLive, checkSoon } from './live.js';
import { initMissing, showMissing } from './missing.js';
import { initExport } from './export.js';
import { setProjectShortSurface, setProjectSurface, settingsOf } from './exportsettings.js';
import { initMissingModels, showMissingModels } from './missingmodels.js';
import { initGraphics } from './gpu.js';
import { bridgeOpen } from './bridgetool.js';
import { wallTool } from './walltool.js';
import { edit, editing, editLog, editsFor } from './edits.js';
import { initShare, joinIfLive, lookAt, share } from './shareui.js';
import { historyArea, initHistory, undoFurther } from './historyui.js';
import { redrawOf } from './share.js';
import { initGeomorphs, toggleGeomorphs, geomorphsOpen, refresh as refreshGeomorphs } from './geomorphui.js';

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
initAppearance();

// No WebGL 2: say why instead of showing a blank page. The 3D view needs WebGL 2; a browser offering only WebGL 1 (Firefox with
// it turned off or its driver blocked) passed a WebGL 1 check and then left the page half built.
function noWebgl(err) {
    $('nowebgl').hidden = false;
    $('nowebgl').querySelector('pre').textContent = $('nowebgl').querySelector('pre').textContent.replace('URL', location.href);
    throw err;
}
if (!document.createElement('canvas').getContext('webgl2')) noWebgl(new Error('WebGL 2 unavailable'));
let view;
try {
    view = new View($('viewport'));
} catch (err) {
    noWebgl(err);
}
initCompass(view, $('viewport'));
initGraphics(view.renderer);
let area = null;
// (Report a problem tells the team which area was open.)
reportContext.areaName = () => area?.name ?? null;
let tool = 'raise';
// Each tool's own brush size and strength, and the presets under the sliders (brush-settings.js); set up once the sliders exist.
let brushSettings = null;

/** What the feature files (import.js, sky.js, place.js, strokes.js, save.js, live.js, export.js and others) read of the editor.
 *  `area`, `tool`, `me` and `readOnly` change (another area opened, another tool picked, /api/me answered), so they are getters,
 *  read each time they are needed. */
// Edits wait while a live session can't take them (share.js): disconnected, or loading the area. Editing
// someone's area by invite, nothing changes it outside its live session.
const locked = () => readOnly || !!share?.blocked() || (!!guest.owner && share?.status === 'off');
const editor = { area: () => area, tool: () => tool, me: () => me, readOnly: locked, view, goTo: goToArea };

// Keep the two general-purpose tools at the top in both sidebar widths.
const toolOrder = ['select', 'draw', ...Object.keys(TOOLS).filter(id => id !== 'select' && id !== 'draw')];
for (const id of toolOrder) {
    const t = TOOLS[id];
    const b = document.createElement('button');
    b.className = 'tool';
    b.dataset.tool = id;
    b.title = `${t.hint} (${t.key})`;
    b.setAttribute('aria-label', t.label);
    const icon = el('span', { className: 'icon' });
    setIcon(icon, id);
    const caption = el(
        'span',
        { className: 'tool-caption' },
        el('span', { className: 'tool-caption-label', textContent: t.label }),
        el('kbd', { className: 'tool-shortcut', textContent: t.key, ariaHidden: 'true' }),
    );
    b.append(icon, caption);
    b.onclick = () => selectTool(id);
    $('toolButtons').appendChild(b);
}
toolbarWindowshade(document.body, $('toolButtonsCollapse'));
headerModes($('topbar'), $('headerCycle'));

// Whether the next click on the ground in the Paint tool picks its texture up ('one') or the mix under the brush ('mix'), or
// neither (false; see setPicking).
let picking = false;

/** The strength slider's name: Cover while painting a mix, as it is how much of the ground the mix covers (mix.js). */
function showStrengthName() {
    const cover = mixOn() && tool === 'paint';
    $('strengthLabel').textContent = cover ? 'Cover' : 'Strength';
    $('strengthLabel').title = cover ? 'How much of the ground under the brush the mix covers, in patches' : '';
    // (a mix's soft edge is its panel's: the patches fade in by weight)
    $('softnessGroup').hidden = tool !== 'paint' || mixOn();
    // (Select has no brush, and Draw's width is its own field)
    $('brushControls').hidden = tool === 'select' || tool === 'draw';
}

function selectTool(id) {
    brushSettings?.remember(tool);
    cancelShape();
    setReplacing(false);
    tool = id;
    cancelDraw();
    // (Sky & fog lies over the tool's panel.)
    skyOpen = false;
    showStrengthName();
    for (const c of document.querySelectorAll('canvas')) c.style.cursor = '';
    view.setSpots(null);
    picking = false;
    $('btnPick')?.classList.remove('active');
    $('btnPickMix')?.classList.remove('active');
    for (const b of document.querySelectorAll('#toolButtons .tool')) b.classList.toggle('active', b.dataset.tool === id);
    brushSettings?.select();
    updatePanels();
}

// One panel over the left of the view: the sky's when open, else the
// texture picker while painting, the placeables while placing.
let skyOpen = false;
/** The Select tool, once set up (initSelectTool). */
let selecting = null;
let tileSwap = null;
// The underlay's panel lies there too, in place of the sky's.
let underlayOpen = false;
/** Shows the ground cover overlay while cover is painted, once set up (initCoverKey). */
let showCoverKey = null;
function updatePanels() {
    showCoverKey?.();
    if (underlayOpen && skyOpen) underlayOpen = false;
    // (the Geomorphs panel lies there too: another one opened closes it)
    if ((skyOpen || underlayOpen) && geomorphsOpen()) toggleGeomorphs(false);
    $('underlayPanel').hidden = !underlayOpen;
    $('btnUnderlay').classList.toggle('active', underlayOpen);
    if (underlayOpen) showUnderlay();
    else hideUnderlay();
    const opening = skyOpen && $('skyPanel').hidden;
    $('skyPanel').hidden = !skyOpen;
    // (its Ground box's cost reads the paint as it is now)
    if (opening) refreshSky();
    // (either lies over the tools' panels)
    const over = skyOpen || underlayOpen || geomorphsOpen();
    $('palette').hidden = over || (tool !== 'paint' && tool !== 'draw');
    // (Draw paints with the Paint panel's texture or mix: the panel is Draw's too, with its own box over it)
    $('drawKinds').hidden = $('drawBox').hidden = tool !== 'draw';
    $('palette').setAttribute('aria-label', tool === 'draw' ? 'Draw' : 'Textures');
    $('drawButtons').hidden = tool !== 'draw';
    $('paintModes').hidden = $('coverBox').hidden = tool === 'draw';
    $('shapeNote').hidden = tool === 'draw' || !shapeOn();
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
    // (the Select tool's panel shows itself: it can be hidden while the tool stays on)
    if (tool === 'select' && !over) selecting?.show();
    else selecting?.hide();
    $('thingsPanel').hidden = over || tool !== 'things';
    if (tool === 'things' && !over) thingsTool.show();
    else thingsTool.hide();
    $('btnSky').classList.toggle('active', skyOpen);
}
// The Show menu's Scenery: unticked, the view hides what Place and Scatter put down (to work on the ground under a forest),
// but in the tools that place it or things among it. Remembered in this browser.
const SCENERY_KEY = 'landscaper.showScenery';
// Trees: unticked, hidden in every tool (to work on the ground in a forest). Remembered in this browser.
const TREES_KEY = 'landscaper.showTrees';
const RELIEF_KEY = 'landscaper.relief';
const NATIVE_GRID_KEY = 'landscaper.tileGridAppearance.v1';
const SEATS_KEY = 'landscaper.seats';
let sceneryTicked = store.get(SCENERY_KEY) !== 'off';
function showScenery() {
    view.setShowScenery(sceneryTicked || ['place', 'scatter', 'things', 'select'].includes(tool));
}
// Creatures, waypoints, triggers, sounds...: the Things tool.
let showLabel = () => {}; // the Show button's text, set with the Show menu below
const thingsTool = new ThingsTool({
    onActive: () => showLabel(),
    $,
    area: () => area,
    view,
    readOnly: locked,
    saveSoon: () => saveSoon(),
    say,
    goTo: goToArea,
    originalsLoaded: () => selecting?.refresh(),
});
selectTool('raise');

const sizeIn = $('brushSize'),
    strengthIn = $('brushStrength'),
    softnessIn = $('brushSoftness');
const showSliders = () => {
    $('sizeOut').textContent = `${(+sizeIn.value).toFixed(1)} m`;
    $('strengthOut').textContent = `${Math.round(strengthIn.value * 100)}%`;
    $('softnessOut').textContent = `${Math.round(softnessIn.value * 100)}%`;
};
sizeIn.oninput = strengthIn.oninput = softnessIn.oninput = showSliders;
showSliders();
brushSettings = initBrushSettings({
    tools: TOOLS,
    tool: () => tool,
    size: sizeIn,
    strength: strengthIn,
    show: showSliders,
    store,
    ask,
    panels: {
        scatter: {
            clean: cleanScatterSetup,
            read: scatterSetup,
            apply: applyScatterSetup,
            says: 'the Scatter panel: its models and their shares, density, sizes, lean and tick boxes',
        },
    },
});
// (kept when the slider is let go, so a reload keeps them without waiting for a tool change)
sizeIn.onchange = strengthIn.onchange = () => brushSettings.remember(tool);
// Alt+wheel over the view sizes the brush, as [ and ] do; the wheel alone still zooms. (Taken before the camera's own listener.)
let wheelRest = 0;
window.addEventListener(
    'wheel',
    e => {
        if (!e.altKey || e.ctrlKey || e.target !== view.renderer.domElement) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        const r = wheelSize(+sizeIn.value, e.deltaY, e.deltaMode, wheelRest);
        wheelRest = r.rest;
        if (r.size === +sizeIn.value) return;
        sizeIn.value = r.size;
        showSliders();
        brushSettings.remember(tool);
    },
    { capture: true, passive: false },
);

$('btnWalk').onclick = () => {
    const on = !$('btnWalk').classList.contains('active');
    $('btnWalk').classList.toggle('active', on);
    view.setShowWalkability(on);
};

const library = new TextureLibrary();
let paintTexture = DEFAULT_TEXTURE;
// Paint's Turn and Mirror (turn.js): how the texture, or each of a mix's, is laid.
let paintTurn = { degrees: 0, mirror: false };

/** Lays the paint turned `degrees` clockwise and mirrored or not, as Turn and Mirror show it (and the swatches). */
function setPaintTurn(degrees, mirror) {
    paintTurn = { degrees, mirror };
    for (const d of TURNS) {
        $(`paintTurn${d}`).classList.toggle('active', d === degrees);
        $(`paintTurn${d}`).setAttribute('aria-pressed', String(d === degrees));
    }
    $('paintMirror').checked = mirror;
    const transform = turnTransform(degrees, mirror);
    if (transform) $('palette').style.setProperty('--paint-turn', transform);
    else $('palette').style.removeProperty('--paint-turn');
}
for (const d of TURNS) $(`paintTurn${d}`).onclick = () => setPaintTurn(d, paintTurn.mirror);
$('paintMirror').onchange = () => setPaintTurn(paintTurn.degrees, $('paintMirror').checked);

// The categories collapsed in the Paint panel (palette.js), as this browser last left them.
let collapsed = readCollapsed(store.get(COLLAPSED_KEY));

function buildPalette() {
    const body = $('paletteBody');
    body.textContent = '';
    if (!library.catalog.length) {
        if (web.on) body.append(el('p', { textContent: "No texture library: the engine in this page didn't start." }));
        else
            body.innerHTML =
                '<p>No texture library. Run the page from <code>landscaper serve</code>: it builds a starter library from your game files the first time (or run <code>landscaper textures init</code>).</p>';
        return;
    }
    const categories = categoriesOf(library.catalog),
        kinds = $('paletteKind'),
        was = kinds.value;
    kinds.replaceChildren(
        ...[['', 'All kinds'], [IN_AREA, 'In this area'], ...categories.map(c => [c, c])].map(([value, textContent]) =>
            el('option', { value, textContent }),
        ),
    );
    kinds.value = was === IN_AREA || categories.includes(was) ? was : '';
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
        const textures = library.catalog.filter(t => t.category === category);
        const grid = el('div', { className: 'swatches', id: `paletteCategory${k}` });
        grid.dataset.category = category;
        for (const t of textures) {
            const b = document.createElement('button');
            b.className = 'swatch';
            b.dataset.texture = t.id;
            b.title = `${t.name} (${t.source})`;
            b.append(el('img', { loading: 'lazy', alt: '', src: library.swatchUrl(t.id) }), el('span', { textContent: t.name }));
            // (With Mix on, or with Shift, a click puts it in the mix or takes it out: mixpanel.js.)
            b.onclick = e => {
                if (!mixClick(t.id, e.shiftKey)) chooseTexture(t.id, false);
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

/** Collapses the Paint panel's categories in `next` (a set of their names) and opens the others, and keeps that in this browser. */
// The search box over the categories: matches show as you type; Escape empties it.
$('paletteSearch').oninput = $('paletteKind').onchange = () => {
    showCollapsed();
    listTop();
};
$('paletteSearch').onkeydown = e => {
    if (e.key === 'Escape' && $('paletteSearch').value) {
        e.stopPropagation();
        $('paletteSearch').value = '';
        showCollapsed();
    }
};

/** Scrolls a list left part way down back to its first texture, under what stays at the panel's top. */
function listTop() {
    const box = id => $(id).getBoundingClientRect(),
        under = Math.max(box('palette').top, box('drawKinds').bottom, box('mixPanelWrap').bottom);
    $('palette').scrollTop -= Math.max(0, under - box('paletteBody').top);
}

/** The library's textures the area has, turned or not. */
const usedTextures = () => new Set((area?.palette ?? []).map(p => turnOf(p).id));

function setCollapsed(next) {
    collapsed = next;
    store.set(COLLAPSED_KEY, writeCollapsed(collapsed));
    showCollapsed();
}

/** Shows each category of the Paint panel open or collapsed as `collapsed` says. A collapsed one keeps the texture painted with. */
function showCollapsed() {
    const categories = [];
    // (While searching or showing one kind, every match shows, collapsed or not, and a category without one is left out.)
    const query = $('paletteSearch').value.trim(),
        kind = $('paletteKind').value,
        used = usedTextures(),
        narrowed = !!(query || kind);
    let found = 0;
    for (const grid of document.querySelectorAll('#paletteBody .swatches')) {
        const category = grid.dataset.category;
        categories.push(category);
        let shown = 0;
        for (const b of grid.querySelectorAll('.swatch')) {
            const t = library.byId.get(b.dataset.texture);
            // (A mix's textures show in its strip, above the categories.)
            b.hidden = narrowed
                ? !(ofKind(t ?? { id: b.dataset.texture }, kind, used) && textureMatches(t ?? { id: b.dataset.texture }, query))
                : swatchHidden(collapsed, category, b.dataset.texture, mixOn() ? null : paintTexture);
            if (!b.hidden) shown++;
        }
        found += shown;
        grid.hidden = shown === 0;
        const head = document.querySelector(`#paletteBody .category[aria-controls="${grid.id}"]`);
        head.setAttribute('aria-expanded', String(narrowed || !collapsed.has(category)));
        head.parentElement.hidden = narrowed && shown === 0;
        const count = head.querySelector('.count');
        count.textContent = narrowed ? String(shown) : count.dataset.total;
    }
    $('paletteNoMatch').hidden = !narrowed || found > 0;
    const all = document.querySelector('#paletteBody .palette-all');
    if (all) all.hidden = narrowed;
    if (!$('paletteCollapse')) return;
    $('paletteCollapse').disabled = categories.every(c => collapsed.has(c));
    $('paletteExpand').disabled = !categories.some(c => collapsed.has(c));
}

/** Paints with texture `id`. `reveal` (any route but a click on its swatch) opens its category and scrolls its swatch into view. */
function selectTexture(id, reveal = true) {
    paintTexture = id;
    const t = library.byId.get(id),
        category = t?.category;
    // (shown, whatever the list was narrowed to)
    if (reveal && t && !(ofKind(t, $('paletteKind').value, usedTextures()) && textureMatches(t, $('paletteSearch').value)))
        $('paletteKind').value = $('paletteSearch').value = '';
    if (reveal && collapsed.has(category)) setCollapsed(opened(collapsed, category));
    else showCollapsed();
    markSwatches();
    if (reveal) document.querySelector(`#paletteBody .swatch[data-texture="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' });
    // Start loading it now so the first dab shows at once.
    library.layerPixels(id).catch(() => {});
}

/** The builder chose texture `id` to paint with: as selectTexture, and its ground cover, when its library entry carries one. */
function chooseTexture(id, reveal = true) {
    selectTexture(id, reveal);
    paintChosen(library.byId.get(id));
}

/** Marks the swatches the brush paints with: the mix's with Mix on, else the one texture. */
function markSwatches() {
    const mix = currentMix(),
        on = mixOn();
    const painted = new Set(on ? mix.textures.map(t => t.id) : [paintTexture]);
    for (const b of document.querySelectorAll('#paletteBody .swatch')) b.classList.toggle('active', painted.has(b.dataset.texture));
    // (One texture's tile shows which)
    const one = $('paintOne').querySelector('.icon'),
        known = library.byId.has(paintTexture);
    one.classList.toggle('swatched', known);
    one.style.backgroundImage = known ? `url("${library.swatchUrl(paintTexture)}")` : '';
    showStrengthName();
}

initCoverPanel();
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
// Pick the mix: the textures under the brush become the mix, by how much of the ground each covers.
function setPicking(on, mix = false) {
    if (on && replacing()) setReplacing(false);
    picking = on && (mix ? 'mix' : 'one');
    $('btnPick').classList.toggle('active', picking === 'one');
    $('btnPickMix').classList.toggle('active', picking === 'mix');
    canvas.style.cursor = on ? 'crosshair' : '';
    if (on)
        say(
            mix
                ? 'Click the ground: the textures under the brush become the mix, by how much of the ground each covers.'
                : 'Click the ground to pick up its texture.',
        );
}
$('btnPick').onclick = () => setPicking(picking !== 'one');
$('btnPickMix').onclick = () => setPicking(picking !== 'mix', true);

/** The textures within the brush of area point `p` become the mix, weighed by how much of the ground each covers (Mix on).
 *  An imported area's tileset ground is left out (its textures join the library one pick at a time); with fewer than two
 *  textures there, the one there is picked as pickTexture does. */
function pickMix(p) {
    const parts = new Map();
    let turn = null,
        imported = false;
    for (const [m, share] of groundShares(area, p.x, p.y, +sizeIn.value)) {
        const t = turnOf(area.palette[m]);
        if (t.id.startsWith('@')) {
            imported = true;
            continue;
        }
        // (A mix has one turn: the heaviest texture's, as laid there.)
        turn ??= t;
        parts.set(t.id, (parts.get(t.id) ?? 0) + share);
    }
    const kept = [...parts].filter(([, s]) => s >= PICK_MIN_SHARE);
    if (kept.length < 2) {
        pickTexture(p);
        return;
    }
    const mix = mixFromGround(kept);
    setPaintTurn(turn.degrees, turn.mirror);
    const part = shares(mix);
    const names = mix.textures.map((t, k) => `${library.byId.get(t.id)?.name ?? t.id} ${Math.round(part[k] * 100)}%`);
    const how = turnWords(turn.degrees, turn.mirror);
    say(
        `Picked a mix: ${names.join(', ')}${how ? ` (${how})` : ''}.` +
            (imported ? ' The imported ground under the brush is left out: pick its textures one at a time.' : ''),
    );
}

/** Picks the texture at area point `p` up: to paint with alone, or with `add` (Shift) into the mix. */
async function pickTexture(p, add = false) {
    const at = area.textureAt(p.x, p.y);
    if (!at) return;
    // (Turned ground gives its texture, and Turn and Mirror as it was laid.)
    const turn = turnOf(at),
        ground = turn.id;
    if (!add) setPaintTurn(turn.degrees, turn.mirror);
    const turned = add ? '' : turnWords(turn.degrees, turn.mirror);
    const picked = (id, name) => {
        if (turned) name = `${name} (${turned})`;
        if (add) {
            const empty = !currentMix().textures.length;
            mixPicked(id);
            // (A mix has one turn: ground picked as its first texture sets it, as laid there.)
            const first = empty && currentMix().textures[0]?.id === id;
            if (first) setPaintTurn(turn.degrees, turn.mirror);
            const how = first ? turnWords(turn.degrees, turn.mirror) : '';
            if (how) name = `${name} (${how})`;
            say(`Added ${name} to the mix. Shift-click more ground to add another; Esc ends picking.`);
            return;
        }
        setMixOn(false);
        chooseTexture(id);
        say(`Picked ${name}.`);
    };
    if (!ground.startsWith('@import:')) {
        picked(ground, library.byId.get(ground)?.name ?? ground);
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
initOwnTextures({
    changed: libraryChanged,
    swatchUrl: id => library.swatchUrl(id),
    categories: () => categoriesOf(library.catalog),
    use: id => {
        setMixOn(false);
        chooseTexture(id);
    },
});

initPlace(editor);
initMissingModels({ area: () => area, models });

initImport({ ...editor, openArea, openCanvas });
initRoundTrip({ ...editor, saveSoon: () => saveSoon(), flush: flushSave, reopen: name => openArea({ name }), reopenCanvas: openCanvas });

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
    await showShared(me);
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
        const from = originText(a.origin);
        const what = a.local
            ? 'only in this browser'
            : `${a.tiles}×${a.tilesY ?? a.tiles}${kind} · module ${a.module}${from ? ` · ${from}` : ''}${a.exported ? '' : ' · not exported yet'}`;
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
        if (a.imported && !readOnly && !guest.owner) {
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
        if (!readOnly && !guest.owner) {
            const del = document.createElement('button');
            del.type = 'button';
            del.className = 'open-delete';
            del.textContent = 'Delete';
            del.title = `Delete ${a.name}`;
            del.onclick = async () => {
                const wasOpen = a.name === area.name;
                del.disabled = true;
                const gone = await deleteListed(a);
                del.disabled = false;
                if (!gone) return;
                // (the area open went: Delete area opened another, as it does)
                if (wasOpen) {
                    $('openDialog').close();
                    return;
                }
                row.remove();
                areas.splice(areas.indexOf(a), 1);
                if (!areas.length) list.prepend(emptyText({ up: engine.up, web: web.on, team: me.team, needsEngine: NEEDS_ENGINE }));
            };
            row.appendChild(del);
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
        // (an area opened after this one, whose answer came first, stays open)
        const mine = ++opening;
        const opened = a.local ? openCopy(a.name) : await loadArea(a.name, settle);
        if (mine !== opening) return;
        // Reopened while it was still being changed here (during the load): what is open is newer than the answer.
        if (opened.name === area.name && unsaved(area)) {
            say(`${area.name} has changes the engine hasn't saved yet: kept as it is.`);
            return;
        }
        setArea(opened);
        noteOpen(area.name);
        say(`Opened ${area.name} (module ${area.module}).`);
        joinIfLive(opened);
    } catch (err) {
        showError(`Couldn't open ${a.name}: ${err.message}`, 'Open failed');
    }
}

/** Go to linked area (arealinks.js): opens `target` ({ area, created }, a door's or transition's destination) once nothing of
 *  the area open can be lost, and keeps it only if it is the area offered, not another made under its name since. */
async function goToArea(target) {
    const live = share?.has(area) ? { status: share.status, pending: share.pending.length } : null;
    const failed = () => !readOnly && !!$('statusMsg').dataset.saveFailed;
    const why = saving =>
        goRefusal({
            owner: guest.owner,
            live,
            stroke: !!currentStroke(),
            unsaved: saving && !readOnly && unsaved(area),
            saveFailed: failed(),
        });
    // (a save waiting for its moment goes now; only one still unanswered after that keeps the area here)
    if (why(false)) return say(why(false));
    const from = area;
    await flushSave();
    if (area !== from) return;
    if (why(true)) return say(why(true));
    const mine = ++opening;
    try {
        const opened = await loadArea(target.area);
        if (mine !== opening || area !== from) return;
        if (!isTarget(opened, target))
            return showError(
                `${target.area} was replaced by another area of that name since this list was made: it wasn't opened.`,
                'Not opened',
            );
        setArea(opened);
        noteOpen(area.name);
        say(`Opened ${area.name} (module ${area.module}), where ${from.name}'s link leads.`);
        joinIfLive(opened);
    } catch (err) {
        showError(`Couldn't open ${target.area}: ${err.message}`, 'Open failed');
    }
}

initScatter({ ...editor, busy: currentStroke });
initCreatureMix();
initAmbienceTool({ ...editor, models: () => models, library, saveSoon: () => saveSoon(), say });

initSky({ ...editor, saveSoon });
initUnderlay({ ...editor, saveSoon, live: () => !!share?.has(area) });
initLayers({
    area: () => area,
    readOnly: locked,
    apply: cmd => applyAll(cmd),
    openCurve: openCurveId,
    hasTexture: id => library.byId.has(id) || !!area?.palette.includes(id),
    pictureBytes,
    prunePictures,
    madeBy: 'NWN Landscaper',
});
initWorldBuilder($('menuSuite'), $('suiteDialog'), () => currentStroke() || moving(), ({bar,content,active,dialog}) =>
    mountSuiteCommandMenus({nativeHost:$('topbar'),companionHost:bar,content,active,dialog,keyLabel:key=>keymap.label(key)}));
initMenus();

// Show's sound: on or off and the volume, kept in this browser (sounds.js).
{
    const on = $('soundOn'),
        vol = $('soundVolume');
    const show = () => {
        const p = soundPrefs();
        on.checked = p.on;
        vol.value = Math.round(p.volume * 100);
        vol.disabled = !p.on;
        $('soundVolumeOut').textContent = `${vol.value}%`;
    };
    on.onchange = () => setSoundPrefs({ on: on.checked });
    vol.oninput = () => setSoundPrefs({ volume: vol.value / 100 });
    onSound(show);
    show();
}

$('btnSky').onclick = () => {
    skyOpen = !skyOpen;
    updatePanels();
};
$('btnUnderlay').onclick = () => {
    underlayOpen = !underlayOpen;
    skyOpen = false;
    updatePanels();
};
$('btnGeomorphs').onclick = () => {
    skyOpen = underlayOpen = false;
    toggleGeomorphs();
};
initGeomorphs({ ...editor, apply: cmd => applyAll(cmd), opened: () => updatePanels() });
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
    thingsTool,
    selectTool,
    paintTexture: () => paintTexture,
    paintTurn: () => paintTurn,
    mixOn,
    currentMix,
    picking: () => picking,
    setPicking,
    pickTexture,
    pickMix,
    library,
    sizeIn,
    strengthIn,
    softnessIn,
    lightPair,
    apply: applyAll,
});
initLightTool({ ...editor, night: skyShowsNight, saveSoon: () => saveSoon(), say });
// The Select tool (selecttool.js): several objects moved, turned or deleted together, or a Draw curve or water picked.
selecting = initSelectTool({ ...editor, thingsTool, apply: applyAll, selectTool, store, footing, openCurve });
if (window.landscaper) window.landscaper.selecting = selecting; // (?debug: for tests/browser/select-tool.js)
// Swap tiles (tileswap.js): an imported tile stepped through its tileset's tiles that fit.
tileSwap = initTileSwap({ area: () => area, view, readOnly: locked, apply: applyAll, flushSave, models: () => models });
if (window.landscaper) window.landscaper.tileSwap = tileSwap; // (?debug: for tests/browser/tile-swap.js)
updatePanels();

// The Show menu: which kinds of thing are on the map out of the Things tool.
{
    const boxes = [...document.querySelectorAll('#menuShow input[data-kind]')];
    // In the Things tool everything shows, whatever is ticked: the button says so.
    const label = () => {
        const ticked = thingsTool.shown.size + (sceneryTicked ? 1 : 0) + (trees.checked ? 1 : 0);
        $('btnShow').textContent = thingsTool.active ? 'Show: all' : `Show (${ticked})`;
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
    const trees = $('showTrees');
    const setTrees = on => {
        trees.checked = on;
        store.set(TREES_KEY, on ? 'on' : 'off');
        hideTrees();
        label();
        // (which models are trees is known once the placeables' list is in)
        if (!on) models.load().then(hideTrees, () => {});
    };
    const hideTrees = () => {
        view.setShowTrees(trees.checked);
        if (view.selected && !view.objectVisible(view.selected)) selectObject(null);
        thingsTool.refresh();
    };
    setTrees(store.get(TREES_KEY) !== 'off');
    trees.onchange = () => setTrees(trees.checked);
    // Native tile grid is a persistent view preference, never map/history data.
    const grid = $('showNativeGrid'), opacity = $('nativeGridOpacity'), colour = $('nativeGridColour'), style = $('nativeGridStyle');
    const defaults = { shown: true, opacity: 35, colour: '#ffffff', style: 'solid' };
    let saved = {};
    try { saved = JSON.parse(store.get(NATIVE_GRID_KEY) ?? '{}') ?? {}; } catch { /* use defaults */ }
    grid.checked = saved.shown !== false;
    opacity.value = Number.isFinite(saved.opacity) ? Math.max(5, Math.min(100, saved.opacity)) : defaults.opacity;
    colour.value = typeof saved.colour === 'string' && /^#[0-9a-f]{6}$/i.test(saved.colour) ? saved.colour : defaults.colour;
    style.value = ['solid', 'dashed', 'dotted'].includes(saved.style) ? saved.style : defaults.style;
    const applyGrid = persist => {
        const options = { shown: grid.checked, opacity: +opacity.value, colour: colour.value, style: style.value };
        $('nativeGridOpacityOut').textContent = options.opacity + '%';
        view.setShowTileGrid(options.shown);
        view.setTileGridAppearance({ ...options, opacity: options.opacity / 100 });
        if (persist) store.set(NATIVE_GRID_KEY, JSON.stringify(options));
    };
    grid.onchange = () => applyGrid(true);
    opacity.oninput = colour.oninput = style.onchange = () => applyGrid(true);
    $('btnNativeGridAppearance').onclick = () => $('nativeGridDialog').showModal();
    $('nativeGridReset').onclick = () => {
        opacity.value = defaults.opacity; colour.value = defaults.colour; style.value = defaults.style;
        applyGrid(true);
    };
    applyGrid(false);
    // The ground's relief from its textures' normal maps (view only; off on a slow machine). Remembered in this browser.
    const relief = $('showRelief');
    relief.checked = store.get(RELIEF_KEY) !== 'off';
    view.setRelief(relief.checked);
    relief.onchange = () => {
        store.set(RELIEF_KEY, relief.checked ? 'on' : 'off');
        view.setRelief(relief.checked);
    };
    showCoverKey = initCoverKey({ view, tool: () => tool });
    // The arrows on seats, the way a sitter faces. Remembered in this browser.
    const seats = $('showSeats');
    seats.checked = store.get(SEATS_KEY) !== 'off';
    view.setShowSeats(seats.checked);
    seats.onchange = () => {
        store.set(SEATS_KEY, seats.checked ? 'on' : 'off');
        view.setShowSeats(seats.checked);
    };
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
        setTrees(on);
    };
    // An imported area's ground picture and tile objects, shown or hidden in the view only (ported from ajh-finux's fork).
    $('showOriginalGround').onchange = () => view.setImportGround({ only: $('showOriginalGround').checked });
    $('showImportedBase').onchange = () => view.setImportGround({ shown: $('showImportedBase').checked });
    $('showLegacyTiles').onchange = () => {
        view.setLegacyTiles($('showLegacyTiles').checked);
        if (view.selected && !view.objectVisible(view.selected)) selectObject(null);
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
 *  until it is changed (saveSoon checks it then). `keep`: the live session's own (the shared area loaded again), which it
 *  stays in; any other area leaves it. */
function setArea(a, blank = false, keep = false) {
    if (!keep && share?.area && share.area !== a) share.stop();
    // A stroke under way ends on the area it began on: it never carries on into this one (with that area's textures, and its
    // undo step left behind).
    if (currentStroke()) endStroke();
    // The area open until now: its last change is saved before it goes (not 800 ms later, or never).
    flushSave();
    area = a;
    // (with ?debug, the area as it opens is kept, to replay its edits onto: window.landscaper.replay())
    editsFor(a, { keepStart: new URLSearchParams(location.search).has('debug') });
    historyArea(a);
    view.setArea(a);
    thingsTool.selectedId = null;
    tileSwap?.areaChanged();
    if (!blank) thingsTool.loadOriginals();
    thingsTool.refresh();
    canvasShown(a);
    $('areaInfo').textContent = `${a.canvas ? 'canvas ' : ''}${a.name} · ${a.tiles}×${a.tilesY} tiles (${a.sizeX}×${a.sizeY} m)`;
    $('areaInfo').title = $('areaInfo').textContent;
    piecesShown(a);
    $('report').hidden = true;
    showAreaSky(a);
    showMissing();
    if (tool === 'entrance' && !skyOpen) showEntrances();
    if (tool === 'ambience' && !skyOpen) showAmbienceTool();
    if (tool === 'light' && !skyOpen) showLightTool();
    if (!blank) checkSoon();
    if (a.openNotes?.length) say(a.openNotes.join(' '));
    showRoundTrip(a);
    showMissingModels();
    underlayAreaChanged();
    showInviteButton();
    showHandoverButton();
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
    brushSettings?.load(me);
    keysDialog.load(me);
    readOnly = !!me.viewing;
    viewing.user = me.viewing || null;
    reportContext.team = !!me.team;
    reportContext.reports = !!me.reports;
    reportContext.project = me.project || null;
    setProjectSurface(me.deep_water_surface);
    setProjectShortSurface(me.deep_water_short_surface);
    if (engine.up && me.game !== false) view.loadWalkedRows();
    if (reportContext.reports)
        $('helpReport').title = 'Tell the team what went wrong: a report box opens with a draft, which you check before it is sent';
    reportContext.names = [me.user, me.name];
    showWho();
    showEngine();
    showNoGame(engine.up && me.game === false, !!me.stock);
    $('btnWorld').hidden = !engine.up || web.on || me.team || me.game === false;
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
// (an aged building asked for while the engine was away is drawn as new until then)
engine.onBack = () => view.syncObjects();
// (a team server's sign-in ran out: the engine is there, the proxy in front of it refuses the page until it is reloaded)
signIn.onChange = () => {
    $('signedOut').hidden = !signIn.out;
};
$('signedOutReload').onclick = () => location.reload();
$('noEngineClose').onclick = () => {
    $('noEngine').hidden = true;
};

/** Which of the file menu's buttons show, and which are off while looking at someone else's workspace. */
function showButtons() {
    // (By invite, the page reaches the owner's area through its live session only: the engine refuses the rest.)
    const away = readOnly || !!guest.owner;
    for (const id of ['btnExport', 'btnCheck', 'btnImport', 'btnDelete', 'btnShowcase', 'btnOpenAreaFile', 'btnSaveFile'])
        if ($(id)) $(id).disabled = away;
    if (guest.owner) for (const id of ['btnNew', 'btnNewCanvas', 'btnOpenCanvas', 'btnCanvasFromArea']) $(id).disabled = true;
    // (a new area from a model: only for those who may make areas here, on an engine that has the route)
    $('btnNewModel').hidden = !modelImportShown(me, { engineUp: engine.up, readOnly, guest: !!guest.owner, web: web.on });
    showInviteButton();
    showHandoverButton();
    $('btnActivity').hidden = !(me.team && me.admin);
    $('sepFile').hidden = $('btnActivity').hidden;
    $('btnVersion').hidden = !(me.team && me.versions);
    // Publish sends the export to a review service when there is one (it opens pull requests or drafts); without it, it makes a package to download.
    // (Not in the browser: a package is a module's source files for a team, and the page's export is its download.)
    $('btnPublish').hidden = !((me.team && me.publish) || me.package) || web.on;
    $('btnPublish').querySelector('span').textContent = me.package ? 'Package for your module…' : 'Publish to the team…';
    // Its dialog says the same: a package to download, or a review for the team.
    $('pubTitle').textContent = me.package ? 'Package for your module' : 'Publish to the team';
    $('pubGo').textContent = me.package ? 'Download the package' : 'Send for review';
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
    live: a => !!share?.has(a),
    session: () => Object.freeze({
        status: share.status, version: share.version, seq: share.seq, saved: share.saved,
        pending: share.pending.length, waiting: share.waiting.length,
    }),
    editHead: a => (a === area ? editLog().at(-1) : undefined),
    draft: () =>
        !!(currentStroke() || moving() || editing() || drawingShape() || drawingCurve() || bridgeOpen() || wallTool.isOpen() ||
            thingsTool.draft || thingsTool.workOrig || thingsTool.workThing),
});
initInvites({ area: () => area, me: () => me });
initHandover({ area: () => area, me: () => me, flushSave, gone });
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
    view.updateBridges();
    view.updateWalls();
    view.updateShade(change.shadow);
    view.updateWater();
    view.syncPalette();
    thingsTool.refreshAll();
    selecting?.refresh();
    // (its rows hold the entrances they were drawn for, which undo and redo replace with copies)
    if (tool === 'entrance' && !skyOpen) showEntrances();
    view.updateAmbience();
    if (tool === 'ambience' && !skyOpen) showAmbienceTool();
    view.updateLights();
    if (tool === 'light' && !skyOpen) showLightTool();
    refreshSky();
    refreshDraw();
    refreshPictures();
    refreshGeomorphs();
    refreshLayers();
    showMissing();
    saveSoon();
}

/** `cmd` applied as one edit, as a tool applies its own, and all it may have changed redrawn as after undo or a live session's
 *  commands: the ground, the palette, the water, the objects (?debug's window.landscaper.apply, for tests/browser/driver.js). */
function applyAll(cmd, note) {
    if (!area || locked()) throw new Error('the area is read-only here');
    const out = edit(area, cmd, note);
    // (undo and redo keep their own lastChange)
    if (cmd.type !== 'undo' && cmd.type !== 'redo') area.lastChange = redrawOf(area, null, out, cmd);
    refreshAll();
    return out;
}

initMissing({ ...editor, library, refresh: refreshAll, reload: libraryChanged });
initShare({
    area: () => area,
    view,
    me: () => me,
    viewing: () => readOnly,
    replace: a => setArea(a, false, true),
    refresh: refreshAll,
    flush: flushSave,
    ended: why => {
        guest.refused = why;
        inviteEnded(why);
        showWho();
    },
});
initHistory({
    area: () => area,
    view,
    me: () => me,
    readOnly: locked,
    share,
    apply: applyAll,
    refresh: refreshAll,
    look: lookAt,
});
let areaLists = null;
/** What Area settings needs from the engine, asked together. Asked when the Area menu opens: in a heavy area each answer
 *  waits for the view's next frame, so asked on the click, one after the other, the dialog took a minute to open. */
const settingsData = () => {
    // (a failed answer isn't kept: the next time asks again, and the settings show plain numbers meanwhile)
    areaLists ??= api('/api/area-lists')
        .then(r => (r.ok ? r.json() : null))
        .catch(() => null)
        .then(l => {
            if (!l) areaLists = null;
            return l;
        });
    return Promise.all([thingsTool.loadMeta(), areaLists]);
};
$('btnSettings').onclick = async () => {
    if (!area || locked()) return;
    const [meta, lists] = await settingsData();
    openSettings(area, meta.template, lists ?? {}, () => {
        saveSoon();
        say('Area settings kept.');
    });
};
$('menuArea')
    .querySelector('.menu-btn')
    .addEventListener('click', () => {
        $('btnCeiling').hidden = $('btnRoof').hidden = !area?.enclosed();
        $('btnHeightmap').hidden = !area || area.enclosed();
        $('btnPurge').hidden = !!purgeRefusal(area);
        $('btnTileSwap').hidden = !importName(area);
        if (area) settingsData();
    });
$('btnRoof').onclick = async () => {
    if (!area?.enclosed() || locked()) return;
    const text = await ask({
        title: 'Roof height',
        text: 'How many metres from the floor you dig down to up to the roof. The rock goes with it; what you dug, painted and placed stays where it is.',
        ok: 'Set',
        input: { label: `Metres (${ROOF_MIN} to ${ROOF_MAX})`, value: area.rock },
        submit: v => (v === '' ? 'A height in metres.' : (roofProblem(area, +v) ?? undefined)),
    });
    if (text === null || +text === area.rock) return;
    edit(area, { type: 'roof', height: +text });
    view.markDirty(view.everything());
    saveSoon();
    say(
        area.clearance > 0 && area.clearance < area.rock
            ? `The roof is ${area.rock} m over the floor, but Ceiling height still holds the ceiling at ${area.clearance} m.`
            : `The roof is ${area.rock} m over the floor.`,
    );
};
$('btnCeiling').onclick = async () => {
    if (!area?.enclosed() || locked()) return;
    const text = await ask({
        title: 'Ceiling height',
        text: 'How many metres of headroom to keep over the floor everywhere, so a passage that descends keeps the same ceiling. Leave empty for one flat roof (the walls grow as the floor drops).',
        ok: 'Set',
        input: { label: 'Metres (2 to 20)', value: area.clearance ?? '', placeholder: 'flat roof' },
        submit: v => (v === '' || (+v >= 2 && +v <= 20) ? undefined : 'Between 2 and 20 metres, or empty.'),
    });
    if (text === null) return;
    // (part of the undo step before, as it has always been)
    edit(area, { type: 'set', step: false, changes: [{ path: ['clearance'], value: text === '' ? null : +text }] });
    view.markDirty(view.everything(), false);
    saveSoon();
    say(
        !area.clearance
            ? 'One flat roof.'
            : area.clearance > area.rock
              ? `The ceiling stays ${area.clearance} m over lower floors, but the roof is ${area.rock} m over the first: raise it with Roof height.`
              : `The ceiling stays ${area.clearance} m over the floor.`,
    );
};
// The path check's Use row: walked deep water on a surface row the module walks, as one undo step.
reportActions.useSurfaceRow = row => {
    if (!area || locked()) return;
    edit(area, { type: 'set', changes: [{ path: ['export'], value: { ...settingsOf(area), deep_water_surface: row } }] });
    view.markDirty(view.everything(), false);
    saveSoon();
    say(`Walked deep water now takes surface row ${row}: check paths again to see the routes.`);
};
$('btnTileSwap').onclick = () => {
    if (area && !locked()) tileSwap.setOpen(true);
};
/** Undo or redo (`kind`), a tile swap's after the engine has made its tile the one it goes back to (tileswap.js). */
async function undoRedo(kind) {
    if (!area) return false;
    let swap = null;
    try {
        swap = await tileSwap.beforeStep(kind);
    } catch (e) {
        say(`Can't ${kind} the tile swap: ${e.message}`);
        return false;
    }
    const { done, none = !share.has(area) } = edit(area, { type: kind });
    if (done) refreshAll();
    await tileSwap.afterStep(swap);
    // (past the steps held in memory: the area's history)
    return done || (none && !locked() && undoFurther(kind));
}
$('btnUndo').onclick = async () => {
    if (!(await undoRedo('undo'))) return;
    // (a message offering Ctrl+Z, such as Fill a shape's, is stale once it is used)
    if ($('statusMsg').textContent.includes('Ctrl+Z takes it back')) say('');
};
$('btnRedo').onclick = () => undoRedo('redo');

// The New area dialog (newarea.js).
initNewArea({ setArea, thingsTool, library });
initShowcase({ setArea });
initModelImport({ setArea, library, readOnly: locked, refreshAll, view });

// The engine in this browser (webdemo.js): Download area, Open area from a file, Help's source link.
initWebDemo({ area: () => area, setArea });
initAreaFile({ area: () => area, setArea });

$('btnWorld').onclick = () => {
    window.name = 'landscaper'; // (where the map opens an area)
    window.open(`world.html${IN_APP ? '?app' : ''}`, 'world');
};

// Import heightmap (heightmap.js): the whole ground changes, so all of it is redrawn and saved.
initHeightmap({
    area: () => area,
    readOnly: locked,
    changed: () => {
        area.lastChange = null;
        refreshAll();
    },
});

// Clear the original tiles (legacy-purge-ui.js): ground and objects change, so all of it is redrawn and saved.
initLegacyPurge({
    area: () => area,
    readOnly: locked,
    catalog: () => library.catalog,
    changed: () => {
        area.lastChange = null;
        refreshAll();
        saveSoon();
    },
});

initExport({ ...editor, flushSave, saveSoon });

// The report box (report.js).
initReport();

const STEP = Math.PI / 36; // 5 degrees
/** The camera's action `a` (keys.js): arrows move along the ground, Shift+arrows turn the view, + and - zoom, Home looks down. */
function cameraKey(a) {
    if (a.camera === 'pan') view.panBy(a.x, a.y);
    else if (a.camera === 'orbit') view.orbitBy(-a.x * STEP, -a.y * STEP);
    else if (a.camera === 'in') view.zoomBy(0.88);
    else if (a.camera === 'out') view.zoomBy(1 / 0.88);
    else view.topDown();
}

// Help > Keyboard shortcuts… (keysui.js): each person's own keys, and the hints on the buttons that name them.
const keysDialog = initKeysDialog({ store, say });
$('btnKeys').onclick = () => keysDialog.show();

window.addEventListener('keydown', e => {
    // F5 / Ctrl+R reload. A browser tab does that itself; a window opened with `--app` (Chrome, Edge) has no reload key.
    if (e.key === 'F5' || (e.ctrlKey && e.key.toLowerCase() === 'r')) {
        e.preventDefault();
        // The last change first: a reload stops a save that is still waiting or on its way.
        flushSave().then(() => location.reload());
        return;
    }
    // F1: the shortcuts, rather than the browser's help.
    if (e.key === 'F1') {
        e.preventDefault();
        if (!document.querySelector('dialog[open]')) keysDialog.show();
        return;
    }
    // Not while typing or choosing (a box, a list, a text area, an editor, a dialog; a slider's or radio button's own keys).
    if (keyBelongsTo(e.target, e)) return;
    // The camera's keys work with any tool (F frames).
    const camera = keymap.match(e, 'camera');
    if (camera && !moving()) {
        e.preventDefault();
        cameraKey(camera);
        return;
    }
    // Swap tiles' keys while its panel is open: [ and ] step, Escape closes it.
    if (tileSwap?.key(e)) {
        e.preventDefault();
        return;
    }
    // Escape stops the underlay's move or measure, then closes its panel.
    if (e.key === 'Escape' && underlayEscape()) return;
    if (e.key === 'Escape' && underlayOpen) {
        underlayOpen = false;
        updatePanels();
        return;
    }
    // Escape closes Sky & fog, which lies over the tools' panels.
    if (e.key === 'Escape' && skyOpen) {
        skyOpen = false;
        updatePanels();
        return;
    }
    // Enter, Backspace and Escape while a shape is being outlined (Paint's Fill a shape).
    if (tool === 'paint' && shapeKey(e)) {
        e.preventDefault();
        return;
    }
    // Escape closes an open entrance.
    if (tool === 'entrance' && entranceKey(e)) {
        e.preventDefault();
        return;
    }
    // Enter, Backspace, Delete and Escape while a road is drawn or open (Draw).
    if (tool === 'draw' && !locked() && drawKey(e)) {
        e.preventDefault();
        return;
    }
    if (tool === 'select' && selecting.key(e)) {
        e.preventDefault();
        return;
    }
    if (tool === 'things' && !locked() && thingsTool.key(e)) {
        e.preventDefault();
        return;
    }
    if (transformer.active) {
        if (transformer.key(e)) e.preventDefault();
        return;
    }
    // The selected placeable (Place tool): its keys win over the tools'.
    if (tool === 'place' && view.selected) {
        const a = keymap.match(e, 'selected');
        const start = { 'selected.move': 'move', 'selected.rotate': 'rotate', 'selected.scale': 'scale', 'selected.lift': 'lift' }[a?.id];
        const turn = { 'selected.left': Math.PI / 12, 'selected.right': -Math.PI / 12 }[a?.id];
        if (start) {
            e.preventDefault();
            transformer.begin(start);
            return;
        }
        if (turn) {
            changeSelected(o => {
                o.bearing += turn;
            });
            return;
        }
        if (a?.id === 'selected.delete') {
            e.preventDefault();
            removeObject(view.selected);
            return;
        }
        if (e.key === 'Escape') {
            selectObject(null);
            return;
        }
    }
    if (e.key === 'Escape' && picking) {
        setPicking(false);
        return;
    }
    if (e.key === 'Escape' && replacing()) {
        setReplacing(false);
        say('');
        return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 's') {
        // (Where other programs save: here it is already saved, so say that instead of the browser saving the page)
        e.preventDefault();
        if (locked()) say("You are looking at an area you can't change here: there is nothing to save.");
        else flushSave().then(() => say('Saved. Every change saves itself a moment after you make it: there is no Save to press.'));
        return;
    }
    // Any other key not the editor's stays the browser's (Ctrl+F, Ctrl+N, Ctrl+O...).
    const a = keymap.match(e, 'editor');
    if (!a) return;
    // (no other tool while a stroke is under way: it keeps the tool it started with)
    if ((a.tool || a.id === 'picker' || a.id === 'mixPicker') && currentStroke()) return;
    // (not typed into a dialog's first box as well, nor the browser's own for the same key)
    e.preventDefault();
    if (a.tool) selectTool(a.tool);
    else if (a.id === 'picker' || a.id === 'mixPicker') {
        selectTool('paint');
        setPicking(true, a.id === 'mixPicker');
    } else if (a.id === 'brush.smaller' || a.id === 'brush.larger') {
        sizeIn.value = +sizeIn.value + (a.id === 'brush.smaller' ? -1 : 1);
        showSliders();
        brushSettings.remember(tool);
    } else if (a.id === 'underlay') toggleUnderlay();
    else if (a.id === 'frame') view.frame();
    else $(a.element).click();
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
    // (the World page's ?area=: that area of one's own, and not again on a reload)
    const named = web.on || guest.owner || reviewArea || readOnly ? null : namedArea(location.search);
    if (named) history.replaceState(null, '', `${location.pathname}${named.rest}${location.hash}`);
    const current = guest.owner ? guest.area : (reviewArea ?? (readOnly ? null : (named?.name ?? lastOpen())));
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
        joinIfLive(opened);
    } else showBlank();
    if (named && !opened) showError(`There is no area called ${named.name} here.`, "Couldn't open the area");
    if (refused) {
        guest.refused = refused;
        showWho();
        showError(
            `${guest.owner}'s ${guest.area} can't be opened: ${refused}. Back to mine opens your own areas.`,
            "Couldn't open the shared area",
        );
    }
    if (linked) noteOpen(linked.name);
    if (named && opened) noteOpen(named.name);
    if (linkFailed) showError(linkFailed.message, "Couldn't open the area");
}
