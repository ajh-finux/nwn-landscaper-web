import { featurePolicy } from './dry-stone-features.js';
import { initFinuxToolShell } from './finux-tool-shell.js';
import { initSuiteChatShell } from './suite-chat-shell.js';
import { architectAdapter } from "./architect-view.js";
import { buildingLinks, worldviewAdapter, worldviewDocument } from './finux-companion-views.js';
import { atlasAdapter } from './atlas-companion.js';
import { textureFoundryAdapter } from './texture-foundry.js';
import { placeablesAdapter } from './placeables-companion.js';
// SPDX-FileCopyrightText: Copyright (C) 2026 plenarius
// SPDX-License-Identifier: MIT

// The page's start-up and wiring: makes the view and the tools, gives each feature file what it needs of the editor through its
// init function, and handles the keys. Here: the tool buttons, the Paint tool's textures and eyedropper, Open, the Show menu, who
// is signed in, the area's undo and settings, the keys, and opening the last area at start. Elsewhere: placeables (place.js),
// importing (import.js), scatter (scatter.js), sky & fog (sky.js), the menus (menus.js), the pointer and its strokes (strokes.js),
// water (water.js), entrances (entrancetool.js), activity and publish (activity.js, publish.js),
// autosave (save.js), the live path check (live.js), New area (newarea.js), and Export and Check paths (export.js).

import { initDevelopmentExport } from './development-export-hook.js';
import { initModuleAuthority } from './module-authority-ui.js';
import { nativeTerrainStrokeAllowed } from './module-authority-client.js';
import { localToolBlocked, identityEditable, stateOf } from './authoring-tools.js';
import { mountBuildingPlacementUI, openBuildingConstructionCopy } from './building-placement-ui.js';
import { initMainLayers } from './layer-images.js';
import { CanvasDocument } from './canvas-document.js';
import { initLeanCapability, setCedarPitchCapability } from './lean-capability.js';
import { wallAccessory, checkWallFeatureModels, wallAccessoryChoices } from './wall-accessories.js';
import { shared } from './canvas-state.js';
import { bindings, textFocus } from './keybindings.js';
import { initKeybindingSettings } from './keybindings-ui.js';

import { initEditorSettings } from './editor-settings.js';
import { initDisposableTab } from './disposable-tab.js';
import { initCanvas as initSharedCanvas } from './shared-canvas.js';
import { sharingProtocol } from './sharing-protocol.js';
import { initNativeDiscovery } from './native-discovery.js';
import { Area, DEFAULT_TEXTURE, SPACING, toBase64 } from './area.js';
import { terrainOriginalAnchors } from './footing.js';
import { applyElevationStroke, elevationHandoffKey, interiorElevationStroke, maxStrokes } from './procedural-elevation-brush.js';
import { View } from './view.js';
import { initCompass } from './compass.js';
import { TOOLS } from './tools.js';
import { createToolbox } from './toolbox.js';
import { selectionPanel } from './selection-panel.js';
import { editorLoading, nextLoadingPaint } from './editor-loading.js';
import { paneWindowshade, toolbarWindowshade } from './editor-pane.js';
import { featurePalette } from './feature-palette.js';
import { blueprintModel } from './preview.js';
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
} from './palette.js';
import { stillThere } from './packs.js';
import { cancelShape, shapeKey, shapeOn, resetShapeMode } from './shapetool.js';
import { cancelDraw, drawKey, refreshDraw, openCurve, openCurveId, openDirectionalStream, drawPending } from './drawtool.js';
import { streamFlowQA } from './stream-flow-tool.js';
import { mountLandscaperDeltaPreview } from './delta-landscaper-ui.js';
import { replacing, setReplacing } from './replacetool.js';
import { initSelectTool } from './selecttool.js';
import { initTileSwap } from './tileswap.js';
import { importName } from './tilefits.js';
import { initMixPanel, mixClick, mixOn, mixPicked, setMixOn, currentMix, mixLibraryChanged } from './mixpanel.js';
import { initPacks } from './packsdialog.js';
import { ThingsTool } from './things.js';
import './thingprops.js'; // (adds the properties panel to ThingsTool)
import './newbp.js'; // (adds the builder's own blueprints to ThingsTool)
import { ask } from './ask.js';
import { initBrushSettings, wheelSize } from './brush-settings.js';
import { THING_COLOURS, css } from './thingcolours.js';
import { openSettings } from './settings.js';
import { soundPrefs, setSoundPrefs, onSound } from './sounds.js';
import { api, engine, failure, json, NEEDS_ENGINE, viewing } from './api.js';
import { $, el, session, store, say } from './dom.js';
import { showNoGame } from './nogame.js';
import { initImport, reimport } from './import.js';
import { initRoundTrip, showRoundTrip } from './roundtrip.js';
import { prepareReviewProfile } from './review-profiles.js';
import { initModuleOverview, navigationAllowed, unchangedForNavigation } from './module-overview.js';
import { overviewLaunchLink, overviewReturnLink, parseLoaderArea } from './procedural-loader-link.js';
import { suiteReturnTool, originalSuiteWindow, validateRetainedSuiteLink } from './retained-native-handoff.js';
import {
    parseProceduralReturnTicket,
    savedProceduralReturnReference,
    trustedReturnSource,
    verifyProceduralReturnBase,
} from './procedural-return-ticket.js';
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
import { initScatter, showScatterables } from './scatter.js';
import { initAmbienceTool, setAmbienceOpen, showAmbienceTool, loadParticles } from './ambiencetool.js';
import { initWater } from './water.js';
import { keyBelongsTo, keymap } from './keys.js';
import { initKeysDialog } from './keysui.js';
import { initEntranceTool, showEntrances, entranceKey } from './entrancetool.js';
import { initStrokes, currentStroke, endStroke, moving, flushFixedClicks } from './strokes.js';
import {
    initSave,
    saveSoon,
    flushSave,
    reloadEditor,
    moveBrowserAreas,
    loadCopies,
    browserCopy,
    browserCopies,
    acknowledgedAreaVersion,
    noteSaved,
    loadArea,
    openCopy,
    openAtStart,
    noteOpen,
    lastOpen,
    lastTabArea,
    rememberTabArea,
    unsaved,
    rememberOpen,
    deleteListed,
    gone,
} from './save.js';
import { guest } from './guest.js';
import { emptyText, originText } from './openlist.js';
import { goRefusal, isTarget } from './arealinks.js';
import { initHandover, showHandoverButton } from './handover.js';
import { backToMine, initInvites, inviteEnded, showInviteButton, showShared } from './inviteui.js';
import { canvasShown, initCanvas } from './canvasui.js';
import { initPieces, piecesShown } from './piecesui.js';
import { initLive, showLive, checkSoon } from './live.js';
import { initMissing, showMissing } from './missing.js';
import { initExport , exportForModule, exportForSharedModule } from './export.js';
import { setProjectShortSurface, setProjectSurface, settingsOf } from './exportsettings.js';
import { initMissingModels, showMissingModels } from './missingmodels.js';
import { initGraphics } from './gpu.js';
import { edit, editsFor } from './edits.js';
import { redrawOf } from './share.js';
import { initShare, joinIfLive, share } from './shareui.js';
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
let refreshModuleAuthority = () => {};
let buildingPlacementUI = null;
let me = { team: false, user: 'local', name: 'You', admin: true, viewing: null };
let readOnly = false;

// (Report a problem tells the team which area was open.)
reportContext.areaName = () => area?.name ?? null;
let placementNoticeTimer;
function notifyPlacement(message = '', state = 'instruction', timeout = 0) {
    clearTimeout(placementNoticeTimer);
    const notice = $('editorPlacementNotice');
    $('editorPlacementMessage').textContent = message;
    $('editorPlacementDismiss').hidden = state !== 'blocked';
    notice.dataset.state = state;
    notice.hidden = !message;
    if (timeout) placementNoticeTimer = setTimeout(() => { notice.hidden = true; }, timeout);
}
$('editorPlacementDismiss').onclick = () => notifyPlacement();
const STARTUP_TOOL = 'select';
let tool = STARTUP_TOOL;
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
    goTo: goToArea,
    notifyPlacement,
};
let mainLayers = null;
let drawRequestSerial = 0;
// The existing host-validated canvas session remains the sole active editing transport.
const advertisedSharing = await sharingProtocol(api);
// Keep a tab with legacy recovery credentials on that guarded path; do not silently migrate or clear it.
const legacyRecovery = !!sessionStorage.getItem('landscaper.canvas');
const nativeSession = advertisedSharing === 'native' && !legacyRecovery;
const nativeLive = () => nativeSession && share?.status !== 'off' && !!share;
const locked = () => readOnly || shared.active || nativeLive() || (nativeSession ? !!share?.blocked() || (!!guest.owner && !nativeLive()) : !!guest.owner);

// One reusable palette; placement is a catalogue policy, not a user-facing mode.
const wallAccessoryTiles = $('dryStoneAccessoryTiles');
const wallAccessoryStatus = $('dryStoneAccessoryStatus');
const accessoryTileNames = {
    'wall-taper': 'Tapered end', 'wall-squeeze': 'Squeeze stile', 'wall-ladder': 'Ladder stile',
    'wall-steps': 'Stone steps', 'wall-field': 'Field gate', 'wall-garden': 'Garden gate',
    'wall-iron': 'Iron pier gate', 'wall-arch-timber': 'Timber arch', 'wall-arch-iron': 'Iron arch',
    'wall-open-arch': 'Open arch',
};
let wallAccessoryPending = false;
const wallFeatures = featurePalette({
    root: wallAccessoryTiles, popup: $('featurePreview'), setIcon,
    entries: [...wallAccessoryChoices.map(([id, label, icon]) => {
        const spec = wallAccessory(id), spline = featurePolicy(id)?.native === true, generated=id==='wall-taper';
        return { id, label, icon, shortLabel: accessoryTileNames[id], generated,
            note: generated ? 'Generated 1.56 m descending end, fitted to the selected wall. The full-width footprint stays nonwalkable.' : spec.note,
            placement: generated ? 'generated' : spline ? 'spline' : 'unavailable', instruction: generated ? 'Click to arm, then pick either open endpoint.' : spline ? 'Click to arm, then click near the wall guide.' : `${spec.label} has no supported wall attachment yet.` };
    }), {id:'wall-t-junction',label:'T-junction',shortLabel:'T-junction',generated:true,placement:'generated',
        note:'Snap an editable branch to either side of a saved wall spline. The join fits automatically.',instruction:'Pick a section away from gates, then click Apply when the fit is ready.'},
        ...[[90,'90° corner'],[45,'45° corner']].map(([angle,label])=>({
            id:'wall-corner-'+angle,label,shortLabel:label,icon:'wall-corner-'+angle,generated:true,placement:'generated',
            note:'Add a short, straight leg at an exact '+angle+'° turn.',
            instruction:'Pick a free endpoint. Approach from the side you want, or press Space to flip.'
        })),
        {id:'wall-end-post',label:'End Post',shortLabel:'End Post',icon:'wall-end-post',generated:true,placement:'generated',
            note:'Finish the wall with a wider stone post and capstone.',
            instruction:'Pick a free endpoint, then Apply when the post is fitted.'}],
    async preview(entry, wanted) {
        const accessory=wallAccessory(entry.id);
        if (!accessory) return '';
        const parts = accessory.parts;
        const names = await Promise.all(parts.map(part => blueprintModel(part.kind, part.ref)));
        if (!wanted() || names.some((name, i) => name !== parts[i].ref)) return '';
        return view.models?.featureThumbnail(names, wanted);
    },
    async activate(entry) {
        if (wallAccessoryPending) return;
        wallAccessoryStatus.textContent = '';
        if (entry.placement === 'generated') {
            shared.armWallFeature?.(entry.id);
            return;
        }
        if (entry.placement === 'spline') {
            wallAccessoryPending = true;
            const requestedArea = area;
            notifyPlacement(`Checking models for ${entry.label}…`, 'working');
            try {
                await checkWallFeatureModels([entry.id]);
                if (requestedArea !== area) { notifyPlacement(); return; }
                if (!shared.armWallFeature?.(entry.id) && $('editorPlacementNotice').dataset.state === 'working')
                    notifyPlacement('Choose an editable wall with at least two points first.', 'blocked');
            } catch (error) {
                notifyPlacement(`Could not check ${entry.label}: ${error.message}`, 'blocked');
            } finally { wallAccessoryPending = false; }
            return;
        }
        notifyPlacement(entry.instruction, 'blocked');
    },
});
// Keep one placement/preview controller, but show outline fittings apart from attached fixtures.
$('wallFittingTiles').append(...wallAccessoryTiles.querySelectorAll('[data-feature="wall-taper"], [data-feature="wall-t-junction"], [data-feature="wall-end-post"], [data-feature="wall-corner-90"], [data-feature="wall-corner-45"]'));
const selectOptions = selectionPanel($('selectionPanel'), $('selectionClose'), $('selectionReopen'));
paneWindowshade($('selectionPanel'), $('selectionPaneBody'), $('selectionShade'));
paneWindowshade($('brushControls'), $('toolOptionsBody'), $('toolOptionsShade'));
paneWindowshade($('layerBox'), $('layerBoxBody'), $('layerBoxShade'));
paneWindowshade($('chatPanel'), $('chatPanelBody'), $('chatPanelShade'));
paneWindowshade($('report'), $('reportBody'), $('reportShade'));
toolbarWindowshade(document.body, $('toolButtonsCollapse'));
const toolbox = createToolbox({
    root: $('toolButtons'),
    panels: $('toolPanels'),
    tools: TOOLS,
    bindings,
    setIcon,
    select: selectTool,
    draw: {
        active: () => shared.drawKind,
        async placeBarrier(ref, name) {
            const target = area;
            const canPlace = () => target && area === target && !target.canvas && !thingsTool.ctx.readOnly() &&
                shared.canStartDraw?.() && !currentStroke() && !moving();
            if (!canPlace()) throw new Error('Placing a Barrier section requires a writable local area and no pending edit.');
            const request = ++drawRequestSerial;
            const response = await api('/api/blueprint-model?kind=placeable&resref=' + encodeURIComponent(ref));
            if (!response.ok || (await response.json()).model !== ref)
                throw new Error('The selected module does not provide the Barrier model ' + ref + '.');
            if (request !== drawRequestSerial || !canPlace() || !selectTool('things')) return false;
            thingsTool.armPlaceable(ref, name);
            return true;
        },
        async choose(kind, barrierType) {
            if (!mainLayers || !shared.canStartDraw) throw new Error('The Draw editor is not ready. Try again.');
            if (!shared.canStartDraw() || currentStroke() || moving())
                throw new Error('Apply or cancel the current edit first, then choose Draw again.');
            const request = ++drawRequestSerial;
            return mainLayers.startDraw(kind, () => request === drawRequestSerial && !currentStroke() && !moving(), barrierType);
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
    if (tool !== id) flushFixedClicks();
    if (['draw', 'groupSelect'].includes(id) && (locked() || area?.canvas || currentStroke() || moving())) {
        say('Finish the current edit and open a writable local area first.');
        return false;
    }
    if (!fromDraw) drawRequestSerial++;
    const retainWall = !fromDraw && id === 'select' && tool !== id && shared.retainWallForSelect?.();
    if (!fromDraw && shared.drawKind && !retainWall && !shared.leaveDraw?.()) return false;
    if (tool !== id && shared.wallEditPending?.()) {
        say('Apply or cancel the current wall edit before switching tools.');
        return false;
    }
    if (tool !== id) {
        brushSettings?.remember(tool);
        if (!retainWall) shared.resetPaint?.();
        shared.clearPull?.();
    }
    const switched = tool !== id;
    if (switched) {
        if (buildingPlacementUI?.active() && !buildingPlacementUI.cancel()) return false;
        buildingPlacementUI?.clearSelection();
        cancelShape();
        setReplacing(false);
        if (tool === 'draw') cancelDraw();
    }
    tool = id;
    if (id === 'select') selectOptions.show();
    if (retainWall) shared.adoptWallSelection?.();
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
/** The Select tool, once set up (initSelectTool). */
let selecting = null;
let tileSwap = null;
// The underlay's panel lies there too, in place of the sky's.
let underlayOpen = false;
function updatePanels() {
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
    toolbox.sync(tool, over);
    $('brushControls').hidden = !!shared.drawKind && shared.drawKind !== 'shape';
    updateFixedStep();

    $('immediatePaintModes').hidden = shared.active || !!shared.drawKind || tool !== 'paint';
    if (shared.active || shared.drawKind || editor.readOnly() || tool !== 'paint') resetShapeMode();
    $('paintShapeMode').disabled = editor.readOnly();
    selectOptions.sync(!over && tool === 'select');
    $('palette').hidden = over || !!shared.drawKind || !['paint', 'pullRoad', 'draw'].includes(tool);
    $('streamReshapePanel').hidden = over || !shared.active || !['water', 'pullStream'].includes(tool);
    $('roadReshapePanel').hidden = !shared.active;
    $('pullRoad').setAttribute('aria-pressed', String(tool === 'pullRoad'));
    $('pullStream').setAttribute('aria-pressed', String(tool === 'pullStream'));

    $('drawBox').hidden = tool !== 'draw' || !!shared.drawKind;
    $('drawButtons').hidden = tool !== 'draw' || !!shared.drawKind || !drawPending();
    $('drawDirectionalFlow').hidden = shared.drawKind !== 'stream' || shared.active || !streamFlowQA();
    $('paletteTitle').textContent = tool === 'draw' ? 'Sectioned Draw' : 'Textures';
    if (tool !== 'paint') $('shapeNote').hidden = true;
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
    if (tool === 'groupSelect' && !over) selecting?.show();
    else selecting?.hide();
    $('thingsPanel').hidden = over || tool !== 'things';
    if (tool === 'things' && !over) thingsTool.show();
    else thingsTool.hide();
    $('btnSky').classList.toggle('active', skyOpen);
    buildingPlacementUI?.sync();
}
// The Show menu's Scenery: unticked, the view hides what Place and Scatter put down (to work on the ground under a forest),
// but in the tools that place it or things among it. Remembered in this browser.
const SCENERY_KEY = 'landscaper.showScenery';
// Trees: unticked, hidden in every tool (to work on the ground in a forest). Remembered in this browser.
const TREES_KEY = 'landscaper.showTrees';
const RELIEF_KEY = 'landscaper.relief';
const NATIVE_GRID_KEY = 'landscaper.tileGridAppearance.v1';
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
    readOnly: () => locked() || localToolBlocked(area, 'things'),
    saveSoon: () => saveSoon(),
    submitWallAccessory(target, command) {
        if (target !== area || locked() || localToolBlocked(area, 'things'))
            throw new Error('The Wall accessory target changed or the layer is locked.');
        const result = new CanvasDocument(area, thingsTool.originals).apply(command);
        if (result.changed) refreshAll();
        return result;
    },
    say,
    goTo: goToArea,
    originalsLoaded: () => selecting?.refresh(),
});

function updateFixedStep() {
    const available = !shared.active && !shared.drawKind && ['raise', 'lower'].includes(tool);
    $('fixedStepGroup').hidden = !available;
    $('fixedStepDistance').disabled = !available || !$('fixedStepEnabled').checked;
    $('brushStrength').disabled = available && $('fixedStepEnabled').checked;
}
$('fixedStepEnabled').onchange = () => {
    flushFixedClicks();
    updateFixedStep();
};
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
let groundSwatches = '';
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
    if (on && replacing()) setReplacing(false);
    if (on && tool === 'pullRoad') selectTool('paint');
    picking = on;
    $('btnPick').classList.toggle('active', on);
    canvas.style.cursor = on ? 'crosshair' : '';
    if (on) say('Click the ground to pick up its texture.');
}
$('btnPick').onclick = () => setPicking(!picking);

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
        if (add && !shared.active) {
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
initRoundTrip({ ...editor, saveSoon: () => saveSoon(), flush: flushSave, reopen: name => openArea({ name }) });
initModuleOverview({ openArea, area: () => area, me: () => me });

$('btnOpen').onclick = async () => {
    const list = $('openList');
    const loading = $('openListLoading');
    list.textContent = '';
    loading.hidden = false;
    list.setAttribute('aria-busy', 'true');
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
    if (nativeSession) await showShared(me);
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
        if (a.kind === 'interior' && !guest.owner && !a.local) {
            const architect = document.createElement('button');
            architect.type = 'button';
            architect.textContent = 'Open in Architect';
            architect.onclick = () => {
                $('openDialog').close();
                void finuxToolViews.open('architect', {type:'building-interior',id:a.name,area:area?.name});
            };
            row.append(architect);
        }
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
    loading.hidden = true;
    list.setAttribute('aria-busy', 'false');
};

// How many times Open has been asked: each opening's answer counts only if no later one was asked meanwhile.
let opening = 0;

/** Opens area `a` (an entry of Open's list): from landscaper (its saved copy, else its last export), after the saves before
 *  it and its copy in this browser (loadArea); or from this browser if it only lives here (a save that failed). It isn't
 *  saved again: nothing has changed. `settle` false leaves the copy in this browser as it is (see loadArea). */
async function openArea(a, settle = true, {forceExact=false}={}) {
    let done;
    try {
        const catalog = a.catalog ?? null;
        if (catalog && a.name === area?.name && !forceExact) return true;
        if (catalog && !navigationAllowed(shared, me, catalog.workspace))
            throw new Error('The selected workspace or shared host changed; refresh the overview.');
        done = editorLoading.begin(`Opening ${a.name}…`);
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
        await nextLoadingPaint();
        if (mine !== opening) return;
        const opened = a.local ? openCopy(a.name) : await loadArea(a.name, settle, catalog ? { ...catalog, guard } : null);
        if (mine !== opening) return;
        if(forceExact&&opened.name!==a.name)throw Error('Native area identity differs from the retained request.');
        if (catalog && !guard()) throw new Error('The open area changed during navigation; it was kept open.');
        // Reopened while it was still being changed here (during the load): what is open is newer than the answer.
        if (opened.name === area.name && unsaved(area)) {
            say(`${area.name} has changes the engine hasn't saved yet: kept as it is.`);
            return;
        }
        setArea(opened);
        if (nativeSession) await joinIfLive(opened, a.expectedSession);
        noteOpen(area.name);
        if (!a.expectedSession) say(`Opened ${area.name} (module ${area.module}).`);
        // Leave the progress visible through the first map paint, not just the download.
        await nextLoadingPaint();
        return true;
    } catch (err) {
        showError(`Couldn't open ${a.name}: ${err.message}`, 'Open failed');
        return false;
    } finally {
        done?.();
    }
}

/** Go to linked area (arealinks.js): opens `target` ({ area, created }, a door's or transition's destination) once nothing of
 *  the area open can be lost, and keeps it only if it is the area offered, not another made under its name since. */
async function goToArea(target) {
    if (shared.active) return say('Leave this shared canvas before opening a linked area.');
    const failed = () => !readOnly && !!$('statusMsg').dataset.saveFailed;
    const why = saving =>
        goRefusal({
            owner: guest.owner,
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
    const done = editorLoading.begin(`Opening ${target.area}…`);
    try {
        await nextLoadingPaint();
        if (mine !== opening || area !== from) return;
        const opened = await loadArea(target.area);
        if (mine !== opening || area !== from) return;
        if (!isTarget(opened, target))
            return showError(
                `${target.area} was replaced by another area of that name since this list was made: it wasn't opened.`,
                'Not opened',
            );
        setArea(opened);
        if (nativeSession) await joinIfLive(opened);
        noteOpen(area.name);
        say(`Opened ${area.name} (module ${area.module}), where ${from.name}'s link leads.`);
    } catch (err) {
        showError(`Couldn't open ${target.area}: ${err.message}`, 'Open failed');
    } finally {
        done();
    }
}

initScatter({ ...editor, busy: currentStroke });
initAmbienceTool({ ...editor, models: () => models, library, saveSoon: () => saveSoon(), say });

initSky({ ...editor, saveSoon });
initUnderlay({ ...editor, saveSoon, live: () => shared.active });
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
    // Draw's geometry is routed by shared-canvas, never by the brush.
    // Suppress the local brush ring, including after Apply/Cancel.
    tool: () => (shared.drawKind || buildingPlacementUI?.active() ? 'select' : tool),
    readOnly: () => !!shared.drawKind || !!buildingPlacementUI?.active() || editor.readOnly(),
    // Only pointer terrain strokes enter upstream Share through editLive.
    // Other UI actions and debug commands retain the general live lock.
    nativeTerrainStrokeAllowed: () => !shared.drawKind && !buildingPlacementUI?.active() &&
        nativeTerrainStrokeAllowed({
            preview: nativeSession, live: share?.status === 'live',
            sameArea: !!share?.has(area), owner: !!me.admin, viewing: readOnly,
            invited: !!guest.owner, hostCanvas: !!shared.active,
            layerBlocked: localToolBlocked(area, tool), tool,
        }),
    thingsTool,
    selectTool,
    paintTexture: () => paintTexture,
    paintTurn: () => paintTurn,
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
    apply: applyAll,
});
const deltaPreview = mountLandscaperDeltaPreview({
    panel: $('drawDeltaPreview'), button: $('drawDeltaPreviewButton'), status: $('drawDeltaPreviewStatus'),
    view, area: editor.area, enabled: () => shared.drawKind === 'stream' && !shared.active && !overlaysOpen(),
    query: new URLSearchParams(location.search), api,
});
function overlaysOpen() {
    return skyOpen || underlayOpen;
}
const editFrame = view.onFrame;
view.onFrame = () => {
    editFrame?.();
    deltaPreview.sync();
};
initLightTool({ ...editor, night: skyShowsNight, saveSoon: () => saveSoon(), say });
// The Select tool (selecttool.js): several objects moved, turned or deleted together, or a Draw curve or water picked.
selecting = initSelectTool({
    ...editor,
    tool: () => tool === 'groupSelect' && !shared.active && !shared.drawKind ? 'select' : null,
    thingsTool,
    apply: applyAll,
    selectTool,
    store,
    footing,
    openCurve,
});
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
        $('btnShow').textContent =
            (thingsTool.active ? 'Show: all (Things tool)' : `Show (${ticked})`) +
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
    showLabel = label;
    const previewLabels = $('showPreviewLabels'), previewKey = 'landscaper.previewLabels';
    previewLabels.checked = store.get(previewKey) === 'on';
    view.setPreviewLabels(previewLabels.checked);
    previewLabels.onchange = () => {
        store.set(previewKey, previewLabels.checked ? 'on' : 'off');
        view.setPreviewLabels(previewLabels.checked);
    };
    const xray = $('showSplineXray'), xrayKey = 'landscaper.splineXray';
    xray.checked = store.get(xrayKey) === 'on';
    view.setSplineXray(xray.checked);
    xray.onchange = () => {
        view.setSplineXray(xray.checked);
        store.set(xrayKey, xray.checked ? 'on' : 'off');
    };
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
function setArea(a, blank = false, keep = false) {
    flushFixedClicks();
    if (nativeSession && !keep && share?.area && share.area !== a) share.stop();
    buildingPlacementUI?.cancel();
    resetShapeMode();
    shared.resetPaint?.();
    // A stroke under way ends on the area it began on: it never carries on into this one (with that area's textures, and its
    // undo step left behind).
    if (currentStroke()) endStroke();
    // The area open until now: its last change is saved before it goes (not 800 ms later, or never).
    flushSave();
    shared.clearPull?.();
    area = a;
    refreshModuleAuthority();
    buildPalette();
    // (with ?debug, the area as it opens is kept, to replay its edits onto: window.landscaper.replay())
    editsFor(a, { keepStart: new URLSearchParams(location.search).has('debug') });
    view.setArea(a);
    buildingPlacementUI?.sync();
    thingsTool.selectedId = null;
    tileSwap?.areaChanged();
    if (!blank) thingsTool.loadOriginals();
    thingsTool.refresh();
    canvasShown(a);
    $('areaInfo').textContent = `${a.canvas ? 'canvas ' : ''}${a.name} · ${a.tiles}×${a.tilesY} tiles (${a.sizeX}×${a.sizeY} m)`;
    $('areaInfo').title = [$('areaInfo').textContent, ...(a.openNotes ?? [])].join('\n');
    piecesShown(a);
    $('report').hidden = true;
    showAreaSky(a);
    shared.refreshSelection?.();
    showMissing();
    if (tool === 'entrance' && !skyOpen) showEntrances();
    if (tool === 'ambience' && !skyOpen) showAmbienceTool();
    if (tool === 'light' && !skyOpen) showLightTool();
    if (!blank) checkSoon();
    if (a.openNotes?.length) say(a.openNotes.join(' '));
    showRoundTrip(a);
    showMissingModels();
    underlayAreaChanged();
    mainLayers?.refresh();
    if (!guest.owner && !readOnly && !shared.active) rememberTabArea(blank ? null : a.name);
    if (nativeSession) { showInviteButton(); showHandoverButton(); }
}

// Who is signed in (on a team server) and whose workspace is shown: your own,
// or for an admin looking, someone else's (read-only: it is never saved).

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
    setCedarPitchCapability(res.ok && engine.up ? me : null);
    keySettings?.load(me);
    brushSettings?.load(me);
    editorSettings?.load(me);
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
    // (a new area from a model: only for those who may make areas here, on an engine that has the route)
    $('btnNewModel').hidden = !modelImportShown(me, { engineUp: engine.up, readOnly, guest: !!guest.owner, web: web.on });
    if (nativeSession) { showInviteButton(); showHandoverButton(); }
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

// Do not start the upstream replay session alongside the validated host canvas.
$('btnShare').hidden = !nativeSession;
$('btnCanvas').hidden = false;
if (legacyRecovery && advertisedSharing !== 'legacy') {
    $('btnCanvas').title = 'A prior legacy recovery session remains in this tab. Recover it on the matching older engine.';
}
if (!legacyRecovery && advertisedSharing === 'unavailable') {
    $('btnCanvas').disabled = true;
    $('btnCanvas').title = 'This engine has not advertised a supported sharing protocol.';
}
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
    live: a => nativeSession && !!share?.has(a),
});
if (nativeSession) {
    initInvites({ area: () => area, me: () => me });
    initHandover({ area: () => area, me: () => me, flushSave, gone });
}
initCanvas({ ...editor, setArea, flushSave, saveSoon: () => saveSoon() });
initPieces({ ...editor, flushSave, saveSoon: () => saveSoon() });

/** An admin looks at `user`'s workspace ('' for their own), then the page reloads in it. */
async function viewAs(user) {
    await flushSave();
    await api(`/api/view-as?user=${encodeURIComponent(user)}`, { method: 'POST' });
    location.reload();
}

// Finux companion views live in this editor session. No adapter is visible
// until installed by its trusted local wiring; do not guess a current map revision.
const suiteDialog = $('finuxToolView');
const suiteChat = initSuiteChatShell({dialog:suiteDialog,footer:$('status'),canvas:$('canvasChat'),live:$('chatPanel'),liveOpen:$('chatOpen')});
new MutationObserver(()=>{view.covered=suiteDialog.open;}).observe(suiteDialog,{attributes:true,attributeFilter:['open']});
async function loadSuiteNative(url,tool){
    if(readOnly||guest.owner||shared.active||nativeLive()||currentStroke()||moving()){
        say('Finish the current native edit or leave the shared session before opening another area.');return false;
    }
    const target=await validateRetainedSuiteLink(url,location.href,tool);
    if(readOnly||guest.owner||shared.active||nativeLive()||currentStroke()||moving())return false;
    return await openArea({name:target.name,catalog:{workspace:target.workspace,revision:target.revision}},false,{forceExact:true})===true&&area?.name===target.name;
}
async function returnFromSuiteNative(){
    if(readOnly||shared.active||nativeLive()||currentStroke()||moving()){
        say('Finish editing or leave the shared session before returning to the original tool.');return false;
    }
    const before=area;await flushSave();
    if(area!==before||readOnly||shared.active||nativeLive()||currentStroke()||moving()||area&&(unsaved(area)||browserCopy(area.name)||$('statusMsg').dataset.saveFailed)){
        say('Save the area and resolve any recovery copy before returning to the original tool.');return false;
    }
    return true;
}
const finuxToolViews = initFinuxToolShell({
    entry: $('finuxToolPicker'), label: [...document.querySelectorAll('.finux-brand-static')],
    nativeHandoff:{button:$('returnOverview'),load:loadSuiteNative,canReturn:returnFromSuiteNative,notify:say},
    chat: suiteChat, dialog: $('finuxToolView'), picker: $('finuxToolViewPicker'), close: $('finuxToolReturn'),
    content: $('finuxToolContent'), description: $('finuxToolDescription'),
    context: () => ({ area: area?.name, module: area?.module }),
    snapshot: () => Object.freeze({ width: area?.sizeX ?? 0, height: area?.sizeY ?? 0 }),
});

finuxToolViews.install(atlasAdapter({
    packagePath: () => editorSettings?.suiteRegion?.() ?? '',
    openGIS: binding => finuxToolViews.open('worldview', binding),
    openNative: url => finuxToolViews.openNative('atlas',url),
}));
finuxToolViews.install(textureFoundryAdapter());
finuxToolViews.install(placeablesAdapter({models:()=>models}));

finuxToolViews.install(worldviewAdapter({
    openNative:url=>finuxToolViews.openNative('worldview',url),
    packagePath: () => editorSettings?.suiteRegion?.() ?? '',
    currentDocument: () => area && worldviewDocument({
        name: area.name, label: area.settings?.name, width: area.sizeX, height: area.sizeY,
        nx: area.nx, ny: area.ny, spacing: SPACING, heights: area.heights,
        curves: (area.paintCurves ?? []).filter(c => ['road','stream','river'].includes(c.featureKind ?? c.kind))
            .map(c => ({kind:c.featureKind ?? c.kind, points:(c.anchors ?? []).filter(p => Number.isFinite(p.x) && Number.isFinite(p.y)).map(p => [p.x,p.y])})),
    }),
}));

async function suiteJSON(path, signal) {
    const response = await api(path,{signal,cache:'no-store'});
    if (!response.ok) throw new Error(await failure(response));
    return response.json();
}
let buildingMetadata = new Map();
const fetchBuildingLinks = async () => {
    try {
        const response = await fetch(new URL('finux-building-links.json',location.href), {
            cache:'no-store',credentials:'same-origin',redirect:'error',
        });
        if (response.ok) buildingMetadata = buildingLinks(await response.json());
    } catch { /* no installed editing-link registry */ }
    editor.refreshBuildingTool?.(view.selected);
};
finuxToolViews.install(architectAdapter({
    listInteriors: async signal => {
        const source = await suiteJSON('/api/areas',signal);
        return (source.areas ?? []).filter(a => a.kind === 'interior' && a.name !== 'tkarchqa' && a.origin?.from !== 'architect-authored-v1');
    },
    readInterior: async (name,signal) => Area.fromJSON(await suiteJSON('/api/area?name='+encodeURIComponent(name),signal)),
    readLinks: () => buildingMetadata,
    nativePreview: {
        id: 'fx_tk_guest',
        label: 'The Tilted Tankard - Guest Floor',
        shortLabel: 'Tilted Tankard · Guest Floor',
        renderUrl: '/fixtures/architect/fx_tk_guest.render.png',
        readScene: async signal => JSON.stringify(await suiteJSON('/api/area?name=tkarchqa',signal)),
        load: signal => suiteJSON('/fixtures/architect/fx_tk_guest.json',signal),
        loadPlan: signal => suiteJSON('/fixtures/architect/fx_tk_guest.plan.json',signal),
    },
}));
const buildingTool = $('openBuildingInterior');
const objectKey = object => JSON.stringify([area?.name, 'object:'+object?.id]);
editor.refreshBuildingTool = object => {
    buildingTool.hidden = !object || !!guest.owner || !buildingMetadata.get(objectKey(object));
};
buildingTool.onclick = () => {
    const object = view.selected;
    if (!object || !buildingMetadata.get(objectKey(object))) return;
    void finuxToolViews.openObject({type:'building',id:'object:'+object.id,area:area.name});
};
void fetchBuildingLinks();

// Explicit editor commands may dispatch a typed Open for the active area.
editor.openToolObject = ref => finuxToolViews.openObject(ref);

const constructionBlocked = a => !a || a.canvas || a.kind !== 'surface' || locked() ||
    localToolBlocked(a, 'place') || !!shared.drawKind || !!currentStroke() || moving();
buildingPlacementUI = mountBuildingPlacementUI({
    view, getArea: () => area, readOnly: constructionBlocked,
    canSee: a => !a.authoringLayers || stateOf(a).layers.find(l => l.id === 'objects')?.visible !== false,
    tool: () => tool, selectTool,
    submit(c) {
        if (constructionBlocked(area)) throw new Error('Open a writable local surface area and finish the current edit.');
        const result = new CanvasDocument(area, thingsTool.originals).apply(c);
        if (result.changed) refreshAll();
        return result;
    },
    openArchitect: ({raw}) => openBuildingConstructionCopy({raw, storage: localStorage, session: sessionStorage,
        open: id => finuxToolViews.open(id)}),
    report: say, viewport: $('viewport'), fileMenu: $('btnOpenAreaFile').parentElement,
    placePanel: buildingTool.parentElement, selectionPanel: $('selectionPanel'),
});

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
    view.updateShade(change.shadow);
    view.updateWater();
    view.syncPalette();
    if (groundSwatches !== secondaryGrounds().join(',')) buildPalette();
    thingsTool.refreshAll();
    shared.refreshSelection?.();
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
    mainLayers?.refresh();
    buildingPlacementUI?.sync();
    saveSoon();
}

/** `cmd` applied as one edit, as a tool applies its own, and all it may have changed redrawn as after undo or a live session's
 *  commands: the ground, the palette, the water, the objects (?debug's window.landscaper.apply, for tests/browser/driver.js). */
function applyAll(cmd) {
    flushFixedClicks();
    if (!area || locked()) throw new Error('the area is read-only here');
    const out = edit(area, cmd);
    // (undo and redo keep their own lastChange)
    if (cmd.type !== 'undo' && cmd.type !== 'redo') area.lastChange = redrawOf(area, null, out, cmd);
    refreshAll();
    return out;
}

initMissing({ ...editor, library, refresh: refreshAll, reload: libraryChanged });
if (nativeSession) initShare({
    area: () => area,
    me: () => me,
    viewing: () => readOnly || shared.active,
    replace: a => setArea(a, false, true),
    refresh: refreshAll,
    flush: flushSave,
    ended: why => { guest.refused = why; inviteEnded(why); showWho(); },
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
        $('btnCeiling').hidden = !area?.enclosed();
        $('btnHeightmap').hidden = !area || area.enclosed();
        $('btnPurge').hidden = shared.active || !!purgeRefusal(area);
        $('btnTileSwap').hidden = !importName(area);
        if (area) settingsData();
        for (const id of ['btnSectionedDraw', 'btnGroupSelect']) $(id).disabled = locked() || !!area?.canvas;
    });
$('btnSectionedDraw').onclick = () => selectTool('draw');
$('drawDirectionalFlow').onclick = () => {
    if (selectTool('draw')) openDirectionalStream();
};
$('btnGroupSelect').onclick = () => selectTool('groupSelect');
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
// The path check's Use row: walked deep water on a surface row the module walks, as one undo step.
reportActions.useSurfaceRow = row => {
    if (!area || locked() || shared.active) return;
    edit(area, { type: 'set', changes: [{ path: ['export'], value: { ...settingsOf(area), deep_water_surface: row } }] });
    view.markDirty(view.everything(), false);
    saveSoon();
    say(`Walked deep water now takes surface row ${row}: check paths again to see the routes.`);
};
$('btnTileSwap').onclick = () => {
    if (area && !locked() && !shared.active) tileSwap.setOpen(true);
};
/** Undo or redo (`kind`), a tile swap's after the engine has made its tile the one it goes back to (tileswap.js). */
async function undoRedo(kind) {
    flushFixedClicks();
    if (!area) return false;
    if (shared.active) { shared.command({ type: kind }); return true; }
    let swap = null;
    try {
        swap = await tileSwap.beforeStep(kind);
    } catch (e) {
        say(`Can't ${kind} the tile swap: ${e.message}`);
        return false;
    }
    const done = edit(area, { type: kind }).done;
    if (done) refreshAll();
    await tileSwap.afterStep(swap);
    return done;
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
initAreaFile({ area: () => area, setArea, readOnly: locked });

// Import heightmap (heightmap.js): the whole ground changes, so all of it is redrawn and saved.
initHeightmap({
    area: () => area,
    originals: () => thingsTool.originals,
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
void initDevelopmentExport({ ...editor, flushSave });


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

// Help > Keyboard shortcuts… (keysui.js): each person's own keys, and the hints on the buttons that name them.
const keysDialog = initKeysDialog({ store, say });
$('btnKeys').onclick = () => keysDialog.show();

window.addEventListener('keydown', e => {
    if (textFocus(e) || keyBelongsTo(e.target, e) || ($('authoringLayerDialog').open && e.target?.closest?.('#authoringLayerDialog')))
        return;
    // Let Escape dismiss open Help without also undoing a placement.
    if (e.key === 'Escape' && document.querySelector('.pane-help:popover-open')) return;
    if (bindings.is('cancel', e) && buildingPlacementUI?.active()) {
        e.preventDefault(); buildingPlacementUI.cancel(); return;
    }
    // Swap tiles' keys while its panel is open: [ and ] step, Escape closes it.
    if (tileSwap?.key(e)) {
        e.preventDefault();
        return;
    }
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
    if (tool === 'groupSelect' && selecting?.key(e)) {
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
    if (e.key === 'Escape' && replacing()) {
        setReplacing(false);
        say('');
        return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (locked()) say("You are looking at an area you can't change here: there is nothing to save.");
        else flushSave().then(() => say('Saved. Every change saves itself after you make it.'));
        return;
    }
    const action = !shared.active && ['draw', 'groupSelect'].includes(tool)
        ? (keymap.match(e, 'camera') || keymap.match(e, 'editor') || bindings.match(e, 'editor', false))
        : bindings.match(e, 'editor', shared.active) ||
          (!shared.active && keymap.match(e, 'editor')?.id === 'tool.draw' ? { id: 'tool.draw', tool: 'draw' } : null);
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
    } else if (action.id === 'underlay') toggleUnderlay();
    else if (action.id === 'frame') view.frame();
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

// The initial tool selection calls updatePanels(), which reads the workspace
// permissions and uses the initialized tool panels. Run it after setup, before
// the first startup await makes the editor interactive.
selectTool(STARTUP_TOOL);

// The area last open: from landscaper, or this browser if it couldn't take it.
// (loadMe loads the texture library when the engine answers: showEngine)
await loadMe();
const startupQuery = new URLSearchParams(location.search);
const tabReloadArea = !guest.owner && !readOnly && performance.getEntriesByType('navigation')[0]?.type === 'reload'
    ? lastTabArea() : null;
const freshStart = !tabReloadArea && [...startupQuery.keys()].every(key => key === 'app' || key === 'overviewRegion');
if (freshStart && !guest.owner && !readOnly) {
    const region = startupQuery.get('overviewRegion') ?? editorSettings?.startupRegion();
    const launch = overviewLaunchLink(region, location.href, null, startupQuery.has('app'));
    if (launch) {
        location.replace(launch);
        await new Promise(() => {}); // The overview is opening.
    }
}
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
const reviewProfile = startupQuery.has('reviewProfile') ? await prepareReviewProfile('editor', api) : null;
const loaderLink = !guest.owner && !reviewArea && startupQuery.has('loadArea');
let returnBinding = null, returned = false, returning = false;
let appliedRegionalDraft = null;
if (loaderLink) {
    const button = $('returnOverview');
    const returnURL = overviewReturnLink(startupQuery, location.href);
    const returnSuite= suiteReturnTool(startupQuery);
    const suiteSource=()=>originalSuiteWindow(window,returnSuite);
    const viewerPath = new URL('procedural-viewer.html', location.href).pathname;
    const sourceOverview = () => {
        try {
            const source = window.opener;
            if (source && !source.closed && source.location.origin === location.origin &&
                source.location.pathname === viewerPath && source.name.startsWith('landscaper-overview-')) return source;
        } catch {
            // The original tab may now be on a different origin.
        }
        return null;
    };
    button.hidden = !returnURL && !sourceOverview() && !suiteSource();
    if(returnSuite)button.textContent=suiteSource()?'Return to '+(returnSuite==='atlas'?'Atlas':'NWN GIS'):'Open overview in GIS (original window closed)';
    if (returnURL) button.href = returnURL;
    button.onclick = async event => {
        event.preventDefault();
        if (readOnly || shared.active || nativeLive() || currentStroke() || moving()) {
            say('Finish editing or leave the shared session before returning to the overview.');
            return;
        }
        await flushSave();
        if (area && !readOnly && (unsaved(area) || browserCopy(area.name) || $('statusMsg').dataset.saveFailed)) {
            say('Save the area and resolve any recovery copy before returning to the overview.');
            return;
        }
        if (appliedRegionalDraft && appliedRegionalDraft.area === area && acknowledgedAreaVersion(area.name)) {
            const { receipt, strokes } = appliedRegionalDraft;
            try {
                sessionStorage.setItem(elevationHandoffKey + ':saved:' + receipt, JSON.stringify(strokes));
            } catch {
                say('The area was saved, but the browser could not record the elevation handoff.');
                return;
            }
        }
        if(returnSuite&&!startupQuery.has('returnTicket')){
            const original=suiteSource();
            if(original){
                // The native save guards above remain authoritative. Return
                // to the exact existing top-level suite; do not reopen,
                // switch its tool, or mutate its in-memory/dirty state.
                try{original.focus();window.close()}catch{say('Return to the original suite window manually.')}
                return;
            }
            button.textContent='Open overview in GIS (original window closed)';
            say('Original suite window is no longer available; opening the retained region in GIS.');
            if(returnURL){location.assign(returnURL);return}
            return;
        }
        const source = sourceOverview();
        if (startupQuery.has('returnTicket')) {
            event.preventDefault();
            if (returned || returning) return;
            const region = startupQuery.get('returnRegion');
            const bound = returnBinding;
            if (!bound || area !== bound.area || !trustedReturnSource(source, location.href, viewerPath, region)) {
                say('Return is no longer linked to the overview that opened this area.');
                return;
            }
            if (readOnly || shared.active || currentStroke() || moving()) {
                say('Finish editing or leave the shared session before returning to the overview.');
                return;
            }
            returning = true;
            try {
                await flushSave();
                const stillLinked = () => area === bound.area && !readOnly && !shared.active && !currentStroke() && !moving() &&
                    !unsaved(area) && !browserCopy(area.name) && !$('statusMsg').dataset.saveFailed &&
                    sourceOverview() === source && trustedReturnSource(source, location.href, viewerPath, region);
                if (!stillLinked()) throw new Error('Save the area and resolve any recovery copy before returning.');
                const acknowledged = acknowledgedAreaVersion(area.name);
                if (acknowledged !== bound.ticket.baseWorkingVersion) {
                    const reference = await savedProceduralReturnReference(bound.ticket, acknowledged, api);
                    if (!stillLinked() || acknowledgedAreaVersion(area.name) !== acknowledged)
                        throw new Error('The area changed while verifying Return; try again after saving.');
                    source.postMessage(reference, location.origin);
                }
                if (appliedRegionalDraft?.area === area) source.dispatchEvent(new source.Event('landscaper-area-saved'));
                returned = true;
                source.focus();
            } catch (error) {
                say(error.message);
            } finally {
                returning = false;
            }
        } else if (source) {
            if (appliedRegionalDraft?.area === area) source.dispatchEvent(new source.Event('landscaper-area-saved'));
            event.preventDefault();
            // Opening an existing named context with an empty URL leaves its map and edits in memory.
            (window.open('', source.name) || source).focus();
        } else if (returnURL) {
            location.assign(returnURL);
        } else {
            showError('Reopen the region from its package or JSON file.', 'Overview tab closed');
        }
    };
}
if (!readOnly && !guest.owner && !loaderLink) await moveBrowserAreas();
{
    // (the browser page's ?area= link, from the showcase: that area instead of the last one)
    let linked = null;
    let linkFailed = null;
    try {
        if (reviewProfile && !reviewProfile.profile) throw new Error('The pinned module review profile could not be verified.');
        if (loaderLink) {
            const requested = parseLoaderArea(startupQuery);
            if (!navigationAllowed(shared, me, requested.workspace))
                throw new Error('The selected area belongs to a different Landscaper workspace.');
            const ticket = parseProceduralReturnTicket(startupQuery);
            if (ticket) await verifyProceduralReturnBase(ticket, api);
            linked = await loadArea(requested.name, false, requested);
            if (ticket) {
                const matches = acknowledgedAreaVersion(linked.name) === ticket.baseWorkingVersion;
                const source = window.opener;
                const viewer = new URL('procedural-viewer.html', location.href).pathname;
                if (!matches || !trustedReturnSource(source, location.href, viewer, startupQuery.get('returnRegion'))) {
                    linked = null;
                    throw new Error('The area or its opening overview no longer matches the Return ticket.');
                }
                returnBinding = { ticket, area: linked };
            }
        } else linked = await linkedArea();
    } catch (err) {
        linkFailed = err;
        reviewProfile?.error?.(err.message);
    }
    const current = guest.owner ? guest.area : (reviewArea ?? (readOnly ? null : tabReloadArea ?? lastOpen()));
    const local = !reviewArea && !guest.owner && current && browserCopy(current);
    // The engine's copy when it has one, with its version: without it, Delete took the area for one saved from another tab
    // since, and its next save went unchecked.
    // (By invite, the engine's own reason when it refuses: the invite revoked, run out, or never made.)
    let refused = null;
    const openInvite = async () => {
        try {
            return await loadArea(guest.area, false);
        } catch (err) {
            refused = err.message;
            return null;
        }
    };
    const opened =
        linked ?? (loaderLink || reviewProfile ? null : guest.owner ? await openInvite() : current ? await openAtStart(current, local) : null);
    if (opened) {
        editorLoading.startupStage(`Preparing ${opened.name}…`);
        await nextLoadingPaint();
        setArea(opened);
        if (nativeSession) await joinIfLive(opened);
        if (linked) reviewProfile?.ready?.();
        if (loaderLink && startupQuery.get('elevationDraft')) {
            try {
                const draft = JSON.parse(sessionStorage.getItem(elevationHandoffKey) ?? 'null');
                sessionStorage.removeItem(elevationHandoffKey);
                if (locked() || shared.active || opened.kind === 'interior' ||
                    !draft || draft.ticket !== startupQuery.get('elevationDraft') ||
                    draft.revision !== startupQuery.get('revision') ||
                    draft.bounds?.width !== opened.sizeX || draft.bounds?.height !== opened.sizeY ||
                    typeof draft.receipt !== 'string' || !Array.isArray(draft.all) || draft.all.length > maxStrokes ||
                    !Array.isArray(draft.strokes) || !draft.strokes.length || draft.strokes.length > maxStrokes ||
                    !draft.strokes.every(stroke => interiorElevationStroke(stroke, draft.bounds))) {
                    throw new Error('The elevation draft does not match this editable area revision.');
                }
                if (window.confirm('Apply the regional elevation strokes to this area’s existing terrain? This is one undoable edit.')) {
                    let grid = { width: opened.nx, height: opened.ny, spacing: SPACING, origin: [0, 0], values: opened.heights };
                    for (const stroke of draft.strokes) grid = applyElevationStroke(grid, draft.bounds, stroke);
                    if (grid.values === opened.heights) throw new Error('The strokes did not reach any native terrain samples.');
                    const originalAnchors = terrainOriginalAnchors(thingsTool.originals);
                    applyAll({ type: 'heights', heights: toBase64(new Uint8Array(grid.values.buffer)), originalAnchors });
                    appliedRegionalDraft = { area: opened, receipt: draft.receipt, strokes: draft.all };
                    say('Regional elevation applied. Undo restores the previous terrain.');
                }
            } catch (error) {
                showError(error.message, 'Elevation handoff refused');
            }
        }
        if (loaderLink && !nativeLive() && !locked() && startupQuery.get('reviewExport') === '1') $('btnExport').click();
    } else showBlank();
    void initModuleAuthority({
        area: () => area, readOnly: locked, flushSave, exportDraft: exportForModule,
        registerRefresh: callback => { refreshModuleAuthority = callback; },
        sharedOwner: () => !!nativeSession && !readOnly && !guest.owner && !!me.admin && !shared.active && !!share?.has(area),
        sharedCheckpoint: () => share?.has(area)&&share.settled()&&share.seq===share.saved&&share.saved>0&&share.version
            ? {editor_name:area.name,session:share.session,seq:share.saved,version:share.version}:null,
        exportSharedDraft: (document,stillOwned) => exportForSharedModule(Area.fromJSON(document),stillOwned),
        unsaved: () => unsaved(area) || !!$('statusMsg').dataset.saveFailed || !!browserCopy(area.name),
        open: async response => {
            const mine=++opening,current=area;
            if(currentStroke())throw new Error('Finish the current stroke first.');
            await flushSave();
            if(mine!==opening||area!==current||locked()||unsaved(current)||browserCopy(current.name)||$('statusMsg').dataset.saveFailed)
                throw new Error('Resolve the current save or recovery copy first.');
            const before=JSON.stringify(current.toJSON()),name=response.editor_name;
            if(browserCopy(name))throw new Error('Resolve the target browser recovery copy first.');
            const workspace=await loadArea(name,false);
            const opened=Area.fromJSON(response.document);
            if(JSON.stringify(workspace.toJSON({exactObjects:true}))!==JSON.stringify(opened.toJSON({exactObjects:true})))
                throw new Error('The working copy differs from the native module. Preserve or reconcile that draft before pulling.');
            if(mine!==opening||area!==current||locked()||currentStroke()||JSON.stringify(current.toJSON())!==before)
                throw new Error('The open area changed while pulling; it was kept.');
            setArea(opened);noteOpen(opened.name);
        },
    });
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
    readOnly: () => readOnly || !!guest.owner || nativeLive(),
    async submit(c) {
        if (nativeLive()) throw new Error('Finux-specific authoring commands have not yet been adapted to native shared sessions.');
        if (readOnly || guest.owner) throw new Error('Read-only area');
        if (shared.active) return shared.run(c);
        const result = new CanvasDocument(area, thingsTool.originals).apply(c);
        if (result.changed) refreshAll();
        return result;
    },
});
mainLayers.refresh();
await initLeanCapability(api);
const disposableTab = initDisposableTab($('disposableTab'), $('disposableTabLabel'));
await initSharedCanvas({
    refreshPaintMode: () => {
        disposableTab.setShared(shared.active);
        $('mixPanelWrap').hidden = shared.active;
        for (const id of ['btnOpenAreaFile', 'btnSaveFile']) if ($(id)) $(id).disabled = locked();
        $('immediatePaintModes').hidden = shared.active || !!shared.drawKind || tool !== 'paint';
        if (shared.active) resetShapeMode();
        markSwatches();
    },
    ...editor,
    stroke: currentStroke,
    softnessIn,
    // Native sharing capability alone does not lock a local map.
    canvasReadOnly: () => readOnly || !!guest.owner || nativeLive(),
    editorSettings,
    thingsTool,
    setArea,
    refreshAll,
    selectTool,
    refreshDrawToolbar: updatePanels,
    openNativeCurve: id => selectTool('draw') && openCurve(id),
    syncWallFeatures: state => wallFeatures.sync(state),
    hideWallFeaturePreview: wallFeatures.hide,
    sizeIn,
    strengthIn,
    library,
    selectTexture,
    paintTexture: () => paintTexture,
    picking: () => picking,
    setPicking,
    pickTexture,
});
if (nativeSession) initNativeDiscovery({
    api, me: () => me, area: () => area,
    open: async target => {
        const before = area;
        await flushSave();
        if (area !== before || currentStroke() || moving() || unsaved(before) || browserCopy(before.name) || $('statusMsg').dataset.saveFailed) {
            say('Resolve the current area save or recovery copy before joining.'); return;
        }
        await openArea(target);
    },
    busy: () => !!currentStroke() || moving() || share?.status !== 'off',
    kept: () => !!sessionStorage.getItem('landscaper.canvas'),
});

// Explicit same-origin deep links override the last successfully opened tool.
// The registry's stable ID, never its display label, is used for restoration.
const explicitSuiteTool = startupQuery.get('finuxCatalog') === 'texture' ? 'texture-foundry'
    : startupQuery.get('finuxCatalog') === 'placeable' ? 'placeables' : startupQuery.get('finuxTool');
void finuxToolViews.restoreInitial(explicitSuiteTool);
