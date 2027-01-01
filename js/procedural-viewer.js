import { mountStandaloneGISMenu } from './suite-command-menu.js';
import { apertureRange, selectElevationScale } from './elevation-aperture.js';
import { previewRequestClock, previewScope, bindPreviewVisibility } from './preview-request-clock.js';
// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
// Procedural map display and isolated regional authoring, independent of the engine.
import {
    validateRegionView,
    boundsFor,
    placementBounds,
    intersects,
    localToRegion,
    physicalRange,
    datumWarnings,
    seamReport,
    RouteHistory,
    validateRegionalAuthoring,
    readRegionEditsFile,
    validateRegionEdits,
} from './region-editor.js';
import {
    convertRoute,
    handlePoint,
    moveRouteControl,
    nearestRouteControl,
    routeControls,
    routePath,
    translateRoute,
} from '../procedural/route-spline.js';
import { supportsGeneration, canConfigureGeneration, forestModels, filledRoute } from '../procedural/terrain-sections.js';
import { RegionLoader, changedRouteAreaIds, validateStreaming, openPackage, packageURL,readBounded,generationScope, generationSubset, segmentInterval } from './region-loader.js';
import { elevationDisplay, reviewElevationImport } from '../procedural/elevation-import.js';
import { mountRegionalElevationPanel } from './regional-elevation-panel.js';
import { api, failure } from './api.js';
import { applyElevationStroke, elevationHandoffKey, ElevationHistory, interiorElevationStroke, maxPoints, maxStrokes,
    qualifyElevationStroke, validStroke } from './procedural-elevation-brush.js';
import { mountViability } from './procedural-viability-panel.js';
import { legacyMapState, serializeLegacyMap, editLegacyMap, legacyMapVisible, isLegacyMapFeature, isLegacyWaterRaster } from './procedural-legacy-map.js';
import { traceContours } from './procedural-contours.js';
import { mountRouteProfile } from './regional-route-profile-panel.js';
import { mountAreaEdgePanel } from './area-edge-panel.js';
import { mountProceduralDock } from './procedural-dockview.js';
import { mountGISDockZones } from './gis-dock-zones.js';
import { revealPane,setPaneClosed,togglePane } from './suite-pane.js';
import { bindChromeCollapse, bindCompactTopbar } from './suite-chrome.js';
import { watchDraftExit } from './draft-exit.js';
import { ICONS } from './icons.js';
import { railToolButton, updateRailShortcut } from './rail-button.js';
import { bindings, bindingStorageKey } from './keybindings.js';
import { store } from './dom.js';
import { loadRegisteredCompactLayers } from './atlas-tiled-layer.js';
import { loaderAreaLink, resolveLoaderArea } from './procedural-loader-link.js';
import { parseAtlasHandoff, verifyAtlasArea, retainedAtlasSource } from './atlas-handoff.js';
import { retainedNativeLink } from './retained-native-handoff.js';
import { createAreaPreviewOverlay } from './area-preview-overlay.js';
import { modulePullLink } from './module-authority-client.js';
import { projectProceduralLayers } from './authoring-layers.js';
import { routeSections, sectionProperties, sectionRoute, describeJoin, closestSplineLocation } from '../procedural/route-sections.js';
import { mountLayerPanel } from './layer-panel.js';
import { assetBlob } from './layer-interchange-assets.js';
import { readLocalReference, fitReference, validReferencePlacement, localReferenceBundle } from './local-reference-import.js';
import {
    regionLayerFrame,
    collectRegionLayer,
    exportLayerBundle,
    readLayerBundle,
    planLayerCopy,
    prepareRegionalCopy,
    previewLayerCopy,
    downloadLayerBundle,
} from './layer-interchange.js';
import {
    imagePlacement,
    referenceImageURL,
    RegionalImageCache,
    MAX_REFERENCE_IMAGES,
    MAX_VISIBLE_RECORDS,
} from './regional-layer-images.js';

const routeColour = kind =>
    ({ road: '#a75918', river: '#087cb8', 'forest-edge': '#30733a', cliff: '#794d90', custom: '#606b78' })[kind] ?? '#606b78';
const routeKindName = kind => (kind === 'river' ? 'stream' : kind);

const SVG_NS = 'http://www.w3.org/2000/svg';
const MAX_SAMPLES = 4_194_304;
const MAX_FILE_BYTES = 64 * 1024 * 1024;
const PALETTE = [
    [38, 72, 137],
    [74, 155, 168],
    [190, 210, 155],
    [237, 193, 110],
    [174, 80, 62],
];
const finite = Number.isFinite;
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const nonempty = value => typeof value === 'string' && value.length > 0;
const fraction = value => finite(value) && value >= 0 && value <= 1;
const coordinate = value => Array.isArray(value) && (value.length === 2 || value.length === 3) && value.every(finite);

function requireValue(condition, message) {
    if (!condition) throw new Error(message);
}

function uniqueId(item, seen, context) {
    requireValue(record(item) && nonempty(item.id), context + ': missing id');
    requireValue(!seen.has(item.id), context + ': duplicate id ' + item.id);
    seen.add(item.id);
}

function validateGrid(grid, context, elevation, water = false) {
    requireValue(record(grid), context + ': expected grid object');
    const { width, height, spacing, origin, values } = grid;
    requireValue(
        Number.isSafeInteger(width) && width > 0 && Number.isSafeInteger(height) && height > 0 && width * height <= MAX_SAMPLES,
        context + ': invalid grid dimensions or sample limit exceeded',
    );
    requireValue(
        finite(spacing) && spacing > 0 && Array.isArray(origin) && origin.length === 2 && origin.every(finite),
        context + ': invalid spacing or origin',
    );
    requireValue(finite(origin[0] + width * spacing) && finite(origin[1] + height * spacing), context + ': grid extent overflow');
    if (!elevation && values === null) return;
    requireValue(Array.isArray(values) && values.length === width * height, context + ': incorrect sample count');
    if (elevation) requireValue(values.every(finite), context + ': elevation samples must be finite numbers');
    if (water)
        requireValue(
            values.every(value => value === null || finite(value)),
            context + ': water samples must be finite numbers or null',
        );
}

function validateGeometry(geometry, context) {
    requireValue(record(geometry), context + ': missing geometry');
    const { type, coordinates } = geometry;
    const line = value => Array.isArray(value) && value.length >= 2 && value.every(coordinate);
    const ring = value => Array.isArray(value) && value.length >= 3 && value.every(coordinate);
    requireValue(
        (type === 'Point' && coordinate(coordinates)) ||
            (type === 'LineString' && line(coordinates)) ||
            (type === 'Polygon' && Array.isArray(coordinates) && coordinates.length > 0 && coordinates.every(ring)),
        context + ': invalid or unsupported geometry',
    );
}

/** Validate the version 1 interchange contract without modifying its objects. Return the original document. */
export function validateDocument(doc) {
    requireValue(record(doc) && doc.format === 'finux-procedural-map' && doc.version === 1, 'unsupported procedural map format or version');
    requireValue(
        doc.units === 'm' && doc.axes?.x === 'east' && doc.axes?.y === 'north' && doc.axes?.origin === 'southwest',
        'expected metre coordinates with east/north axes and southwest origin',
    );
    requireValue(Array.isArray(doc.layers) && Array.isArray(doc.areas), 'layers and areas must be arrays');
    const layerIds = new Set();
    for (const layer of doc.layers) {
        uniqueId(layer, layerIds, 'layer');
        requireValue(
            nonempty(layer.name) &&
                ['base', 'overlay', 'seasonal'].includes(layer.role) &&
                finite(layer.order) &&
                typeof layer.visible === 'boolean' &&
                typeof layer.locked === 'boolean' &&
                fraction(layer.opacity) &&
                fraction(layer.weight),
            'layer ' + layer.id + ': invalid name, role, order, visibility, lock, opacity or influence',
        );
    }
    const areaIds = new Set();
    for (const area of doc.areas) {
        uniqueId(area, areaIds, 'area');
        const context = 'area ' + area.id;
        requireValue(
            nonempty(area.name) && finite(area.width) && area.width >= 0 && finite(area.height) && area.height >= 0,
            context + ': invalid name or extent',
        );
        if (area.elevation != null) validateGrid(area.elevation, context + ' elevation', true);
        requireValue(Array.isArray(area.features) && Array.isArray(area.rasters), context + ': features and rasters must be arrays');
        const featureIds = new Set();
        for (const feature of area.features) {
            uniqueId(feature, featureIds, context + ' feature');
            const label = context + ' feature ' + feature.id;
            requireValue(layerIds.has(feature.layerId) && nonempty(feature.kind), label + ': unknown layer or missing kind');
            validateGeometry(feature.geometry, label);
        }
        const rasterIds = new Set();
        for (const raster of area.rasters) {
            if (raster === null) continue;
            uniqueId(raster, rasterIds, context + ' raster');
            requireValue(layerIds.has(raster.layerId) && nonempty(raster.kind), context + ': invalid raster layer or kind');
            validateGrid(raster, context + ' raster ' + raster.id, false, raster.kind === 'water');
        }
    }
    validateRegionView(doc);
    if (doc.region && doc.authoringLayers) {
        validateRegionalAuthoring(doc, doc.authoringLayers, doc.region.routes);
        const projection = projectProceduralLayers(doc.authoringLayers);
        requireValue(
            projection.length === doc.layers.length &&
                projection.every(l => {
                    const actual = doc.layers.find(x => x.id === l.id);
                    return actual && Object.keys(l).every(k => actual[k] === l[k]);
                }),
            'Procedural layers disagree with canonical authoring layers',
        );
    }
    return doc;
}

/** Compute display-only alpha. Visibility is independent of the source layer lock. */
export function layerAlpha(layer) {
    return layer.visible ? layer.opacity * layer.weight : 0;
}

/** Compute the finite elevation range without spreading a large array onto the stack. */
export function elevationRange(values) {
    if (!values.length) return null;
    let min = Infinity;
    let max = -Infinity;
    for (const value of values) {
        min = Math.min(min, value);
        max = Math.max(max, value);
    }
    return { min, max };
}

/** Return a heat-map colour for a metre elevation; a constant field uses the palette midpoint. */
export function elevationColour(value, range) {
    const { min, max } = range;
    let t = 0.5;
    if (min !== max) {
        const span = max - min;
        t = finite(span) ? (value - min) / span : (value / 2 - min / 2) / (max / 2 - min / 2);
    }
    const position = Math.max(0, Math.min(1, t)) * (PALETTE.length - 1);
    const index = Math.min(PALETTE.length - 2, Math.floor(position));
    return PALETTE[index].map((channel, i) => Math.round(channel + (PALETTE[index + 1][i] - channel) * (position - index)));
}

/** Convert south-first grid values to north-first RGBA pixels, one pixel per sample. */
export function elevationPixels(grid, range = elevationRange(grid.values), datum = 0) {
    const pixels = new Uint8ClampedArray(grid.width * grid.height * 4);
    for (let row = 0; row < grid.height; row++) {
        for (let col = 0; col < grid.width; col++) {
            const index = ((grid.height - 1 - row) * grid.width + col) * 4;
            const v=grid.values[row * grid.width + col];
            if(!finite(v)||!finite(datum)||!range)continue;
            const colour = elevationColour(v + datum, range);
            pixels[index] = colour[0];
            pixels[index + 1] = colour[1];
            pixels[index + 2] = colour[2];
            pixels[index + 3] = 255;
        }
    }
    return pixels;
}

/** Convert explicitly typed water samples to a north-up blue mask. Null samples remain transparent. */
export function waterPixels(grid) {
    const pixels = new Uint8ClampedArray(grid.width * grid.height * 4);
    if (grid.values === null) return pixels;
    for (let row = 0; row < grid.height; row++) {
        for (let col = 0; col < grid.width; col++) {
            if (!finite(grid.values[row * grid.width + col])) continue;
            const index = ((grid.height - 1 - row) * grid.width + col) * 4;
            pixels[index] = 20;
            pixels[index + 1] = 107;
            pixels[index + 2] = 175;
            pixels[index + 3] = 255;
        }
    }
    return pixels;
}

/** Water uses a translucent blue tint multiplied by the layer's effective display alpha. */
export function waterAlpha(layer) {
    return 0.65 * layerAlpha(layer);
}

/** Treat grid origin as the centre of its southwest sample; bounds are in metres. */
export function gridBounds(grid) {
    const half = grid.spacing / 2;
    return {
        west: grid.origin[0] - half,
        south: grid.origin[1] - half,
        east: grid.origin[0] + (grid.width - 1) * grid.spacing + half,
        north: grid.origin[1] + (grid.height - 1) * grid.spacing + half,
    };
}

// Clip only the diagnostic ink, not the authored or native raster. This is
// identical to the former per-frame path construction; callers may reuse it
// for the one viewport-dependent portion of the diagnostic overlay.
export function clipWaterConflictPath(conflict, visible, dx = 0, dy = 0) {
    const { origin, spacing, runs } = conflict, d = [];
    for (const [row, first, last] of runs) {
        const x0 = origin[0] + (first - .5) * spacing, x1 = origin[0] + (last + .5) * spacing;
        const y0 = origin[1] + (row - .5) * spacing, y1 = y0 + spacing;
        const l = Math.max(x0, visible.west), r = Math.min(x1, visible.east);
        const b = Math.max(y0, visible.south), t = Math.min(y1, visible.north);
        if (r > l && t > b) d.push('M' + (l-dx) + ' ' + (dy-t) + 'H' + (r-dx) + 'V' + (dy-b) + 'H' + (l-dx) + 'Z');
    }
    return d.join('');
}

/** Resolve the exact finite sample which supplied a visible water pixel. */
export function waterSampleAt(water, x, y) {
    const { bounds, source } = water;
    if (x < bounds.west || x >= bounds.east || y < bounds.south || y >= bounds.north) return null;
    const col = Math.floor((x - bounds.west) / source.spacing);
    const row = Math.floor((y - bounds.south) / source.spacing);
    if (col < 0 || row < 0 || col >= source.width || row >= source.height) return null;
    const value = source.values?.[row * source.width + col];
    return Number.isFinite(value) ? { value, x: bounds.west + (col + .5) * source.spacing,
        y: bounds.south + (row + .5) * source.spacing } : null;
}

/** Map east/north metres into viewport CSS pixels with north at the top. */
export function worldToScreen(view, x, y) {
    return [view.x + x * view.scale, view.y - y * view.scale];
}

/** Map viewport CSS pixels to east/north metres. */
export function screenToWorld(view, x, y) {
    return [(x - view.x) / view.scale, (view.y - y) / view.scale];
}

/** Fit the declared area extent, centred in a viewport measured in CSS pixels. */
export function fitView(area, width, height) {
    const scale = Math.min(Math.max(1, width - 64) / Math.max(1, area.width), Math.max(1, height - 64) / Math.max(1, area.height));
    return { scale, x: (width - area.width * scale) / 2, y: (height + area.height * scale) / 2 };
}

/** Zoom about a viewport pixel while preserving the world position below it. */
export function zoomView(view, x, y, scale) {
    const [worldX, worldY] = screenToWorld(view, x, y);
    return { scale, x: x - worldX * scale, y: y + worldY * scale };
}

/** Choose a 1, 2 or 5 times power-of-ten grid or scale interval in metres. */
export function niceInterval(target) {
    if (!finite(target) || target <= 0) return 1;
    const power = 10 ** Math.floor(Math.log10(target));
    const ratio = target / power;
    return (ratio >= 5 ? 5 : ratio >= 2 ? 2 : 1) * power;
}

/** SVG path in world coordinates with north negated; polygons close each ring and keep holes. */
export function geometryPath(geometry) {
    const path = points => points.map((point, i) => (i ? 'L' : 'M') + point[0] + ' ' + -point[1]).join(' ');
    if (geometry.type === 'LineString') return path(geometry.coordinates);
    if (geometry.type === 'Polygon') return geometry.coordinates.map(ring => path(ring) + ' Z').join(' ');
    return '';
}

function svgElement(name, attributes = {}) {
    const node = document.createElementNS(SVG_NS, name);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
    return node;
}

function element(name, text, className) {
    const node = document.createElement(name);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
}

/** Summarise supplied conversion warnings, keeping painted-road intent warnings first. */
export function conversionWarningNotice(warnings) {
    if (!Array.isArray(warnings) || !warnings.length) return '';
    const entries = warnings.map(warning => {
        const raw = typeof warning === 'string' ? warning : JSON.stringify(warning);
        const message = nonempty(warning?.message) ? warning.message : (raw ?? 'Unknown warning');
        return {
            priority: /paint(?:ed|ing)?[\s\S]*road|road[\s\S]*intent/i.test(raw ?? ''),
            message: message.replace(/\s+/g, ' ').trim() || 'Unknown warning',
        };
    });
    entries.sort((a, b) => Number(b.priority) - Number(a.priority));
    const concise = entries.slice(0, 2).map(({ message }) => (message.length > 220 ? message.slice(0, 217) + '…' : message));
    const count = warnings.length;
    return (
        count +
        ' conversion warning' +
        (count === 1 ? '' : 's') +
        ': ' +
        concise.join(' · ') +
        ' (Full details under Area source and warnings.)'
    );
}

// Keep regional diagnostics off the map's vertical space budget. All original
// records remain in the metadata panel, including exact and sub-centimetre seams.
export function regionalWarningNotice(conversionWarnings, datumWarnings, seams) {
    const compact = (value, limit) => {
        const text = String(value ?? '')
            .replace(/\s+/g, ' ')
            .trim();
        return text.length > limit ? text.slice(0, limit - 1) + '…' : text;
    };
    const warnings = Array.isArray(conversionWarnings) ? conversionWarnings : [];
    const datums = Array.isArray(datumWarnings) ? datumWarnings : [];
    const diagnostics = Array.isArray(seams) ? seams : [];
    const meaningful = [];
    let matched = 0;
    let incomparable = 0;
    for (const seam of diagnostics) {
        const delta = seam?.status === undefined ? seam?.maxDifference : seam.status === 'compared' ? seam.maxAbsDeltaM : null;
        if (!finite(delta) || delta < 0) incomparable++;
        else if (delta <= 0.01) matched++;
        else meaningful.push({ seam, delta });
    }
    meaningful.sort((a, b) => b.delta - a.delta);
    const parts = [];
    if (datums.length) parts.push(datums.length + ' datum warning' + (datums.length === 1 ? '' : 's'));
    if (diagnostics.length) {
        const worst = meaningful.slice(0, 3).map(({ seam, delta }) => {
            const label = (Array.isArray(seam.areas) ? seam.areas.slice(0, 2) : []).map(id => compact(id, 14)).join('/');
            return (label || 'Unknown seam') + ' ' + Number(delta.toPrecision(4)) + ' m';
        });
        const counts = [];
        if (meaningful.length) counts.push(meaningful.length + ' >0.01 m: ' + worst.join('; '));
        if (meaningful.length > 3) counts.push('+' + (meaningful.length - 3) + ' more mismatches');
        if (matched) counts.push(matched + ' ≤0.01 m');
        if (incomparable) counts.push(incomparable + ' not comparable');
        parts.push('Seams: ' + counts.join('; '));
    }
    if (!warnings.length && !parts.length) return '';
    parts.push('Full details: Area source and warnings.');
    if (warnings.length) {
        // Prefer the recovered/reference course caveat over generic painted-road
        // warnings, and both over arbitrary converter diagnostics.
        let best = null;
        let priority = -1;
        for (const warning of warnings) {
            const raw = typeof warning === 'string' ? warning : (JSON.stringify(warning) ?? '');
            const reference =
                /\b(?:reference|historical|recovered|recovery)\b/i.test(raw) &&
                /\b(?:roads?|routes?|courses?|splines?)\b/i.test(raw) &&
                !/\bno recovered painted road intent\b/i.test(raw);
            const rank = reference ? 2 : /paint(?:ed|ing)?[\s\S]*road|road[\s\S]*intent/i.test(raw) ? 1 : 0;
            if (rank <= priority) continue;
            best = nonempty(warning?.message) ? warning.message : raw || 'Unknown warning';
            priority = rank;
        }
        const prefix =
            warnings.length +
            ' conversion warning' +
            (warnings.length === 1 ? '' : 's') +
            (priority === 2 ? ' (reference/recovery): ' : ': ');
        // Budget the source excerpt after reserving all worst-seam and count
        // text. Long warning strings cannot displace the seam summary.
        const budget = Math.max(1, Math.min(110, 400 - parts.join(' · ').length - prefix.length - 3));
        parts.unshift(prefix + compact(best, budget));
    }
    return parts.join(' · ');
}

function metadataText(value) {
    if (value == null || (record(value) && Object.keys(value).length === 0)) return 'Unknown / not supplied';
    return JSON.stringify(value, null, 2);
}

function fmt(value) {
    return Number(value.toPrecision(6)).toLocaleString('en-CA', { maximumFractionDigits: 8 });
}

function featureStyle(kind) {
    const name = kind.toLowerCase();
    if (/^(water|river|stream|lake|pond|coast|shore|waterway|watershed)([-_ ].*)?$/.test(name)) return '#146baf';
    if (/^(road|path|trail|track)([-_ ].*)?$/.test(name)) return '#524636';
    return '#485c69';
}

function featureLabel(feature) {
    const name = feature.properties?.name ?? feature.properties?.label ?? feature.properties?.resref;
    return (nonempty(name) ? name : feature.kind + ' ' + feature.id).slice(0, 100);
}

// Capture active-drag Escape even if an SVG redraw has displaced focus.
export function bindRouteDragEscape(target, isDragging, cancel) {
    target.addEventListener(
        'keydown',
        event => {
            if (event.key !== 'Escape' || !isDragging()) return;
            event.preventDefault();
            event.stopPropagation();
            cancel();
        },
        true,
    );
}

// Compatibility adapter for the pinned loader, which uses visible as a legacy
// eligibility switch. Neither its cached source nor the canonical display flags
// are changed. Only a supported road/stream reaches corridor calculation.
export function regionalGenerationScope(source, edits, selectedRoute) {
    const selected = edits.routes.find(r => r.id === selectedRoute);
    requireValue(supportsGeneration(selected), 'Select a supported enabled route; design-only splines have no terrain adapter');
    const projection = projectProceduralLayers(edits.authoringLayers);
    const scopeDoc = { ...source, layers: projection.map(l => ({ ...l, visible: l.enabled })) };
    return generationScope(scopeDoc, edits.routes.filter(supportsGeneration), selectedRoute);
}
export function regionalGenerationSubset(source, edits, scope, details) {
    const authoringLayers = {
        ...edits.authoringLayers,
        assignments: edits.authoringLayers.assignments.filter(a =>
            a.collection === 'routes' ? (scope.routes ?? [scope.route]).some(r=>r.id===a.id) : a.areaId === undefined || scope.ids.includes(a.areaId),
        ),
        images: edits.authoringLayers.images.filter(i => i.areaId === undefined || scope.ids.includes(i.areaId)),
    };
    return generationSubset({ ...source, layers: projectProceduralLayers(authoringLayers), authoringLayers }, scope, details);
}

// No selection is a valid state on every fresh document, including regions
// that already contain routes. Optional IDs alone cannot establish presence.
export function routeAnchorSelection(route, control, locked = false) {
    const selected = Boolean(route && control && control.id === route.id && control.key === 'anchor');
    const count = route?.properties.spline?.anchors.length ?? route?.geometry.coordinates.length ?? 0;
    const canSplit = selected && !locked && Number.isInteger(control.index) && control.index > 0 && control.index < count - 1;
    return { selected, canSplit };
}

function mountViewer() {
    const byId = id => document.getElementById(id);
    const map = byId('map');
    const areaActions = byId('areaActions');
    const contextOpenArea = byId('contextOpenArea');
    const contextZoomArea = byId('contextZoomArea');
    const contextZoomOut = byId('contextZoomOut');
    const embeddedParams = document.documentElement.dataset.finuxSuiteParams;
    const launch = new URLSearchParams(embeddedParams ?? window.location.search);
    const viewerURL = embeddedParams ? document.baseURI : window.location.href;
    const viewerOrigin = new URL(viewerURL).origin;
    const initialRegion = launch.get('region');
    let atlasBinding=null, atlasBindingError=null;
    try { atlasBinding=parseAtlasHandoff(launch,viewerURL); } catch(error) { atlasBindingError=error; }
    const suiteView = launch.get('suiteView') === 'worldview';
    // Empty parameters still identify a trusted suite frame. Keep its heading
    // for accessibility, but the enclosing shell already displays the tool name.
    if (embeddedParams !== undefined) {
        document.documentElement.classList.add('gis-in-suite');
        byId('technicalOptions').querySelector('.toolbar').append(byId('openEditorHome'));
    }
    if (suiteView) {
        document.documentElement.dataset.suiteView = 'worldview';
        document.title = 'NWN GIS';
        document.querySelector('header h1').textContent = 'NWN GIS';
        byId('status').textContent = 'Read-only view. Open a region package to explore beyond the current area.';
    }

    if (launch.has('app')) byId('openEditorHome').href = './?app&editor';
    if (!window.name.startsWith('landscaper-overview-')) {
        const token = Array.from(crypto.getRandomValues(new Uint32Array(2)), n => n.toString(36)).join('-');
        window.name = 'landscaper-overview-' + token;
    }
    const canvas = byId('heightmap');
    const svg = byId('linework');
    const context = canvas.getContext('2d');
    const world = svgElement('g');
    const grid = svgElement('path', { fill: 'none', stroke: '#536775', 'stroke-opacity': 0.19, 'vector-effect': 'non-scaling-stroke' });
    const outline = svgElement('rect', { fill: 'none', stroke: '#526778', 'stroke-width': 1.5, 'vector-effect': 'non-scaling-stroke' });
    const featureRoot = svgElement('g');
    grid.setAttribute('pointer-events', 'none');
    outline.setAttribute('pointer-events', 'none');
    const regionOutlines = svgElement('g');
    const routeRoot = svgElement('g');
    world.append(grid, outline, regionOutlines, featureRoot, routeRoot);
    const brushRing = svgElement('circle', {
        fill: 'none', stroke: '#f5c04b', 'stroke-width': 2,
        'vector-effect': 'non-scaling-stroke', 'pointer-events': 'none', visibility: 'hidden',
    });
    const waterInk = svgElement('rect', { fill: 'none', stroke: '#ffda72', 'stroke-width': 3,
        'vector-effect': 'non-scaling-stroke', 'pointer-events': 'none', visibility: 'hidden' });
    const uphillInk = svgElement('g', {id:'uphillWaterReaches', 'pointer-events':'none', 'aria-hidden':'true'});
    world.append(uphillInk, brushRing, waterInk);
    const issueInk = svgElement('g', { id:'viabilityMapHighlight', 'pointer-events': 'none', 'aria-hidden': 'true' });
    world.append(issueInk);
    const profileMarker = svgElement('circle', {id:'routeProfileMarker', fill:'#fff', stroke:'#553600',
        'stroke-width':2, 'vector-effect':'non-scaling-stroke','pointer-events':'none', visibility:'hidden'});
    world.append(profileMarker);
    svg.append(world);

    let doc = null;
    let area = null;
    let displayLayers = new Map();
    let layerNodes = new Map();
    let pointNodes = [];
    let selected = null;
    let raster = null;
    let rasterBounds = null;
    let waterRasters = [];
    let routeDraftStorage = true;
    let view = { x: 0, y: 0, scale: 1 };
    let viewport = { width: 1, height: 1 };
    let frame = null;
    let pointer = null;
    let fileGeneration = 0;
    let originalDoc = null;
    let overviewPackage = null;
    let selectedRegionArea = null;
    let landscaperRequest = 0;
    let composite = false;
    let tiles = [];
    let regionalRange = null;
    let elevationScaleMode='aperture',lockedElevationRange=null,displayElevationScale=null,scaleTimer=null,scaleKey=null,scalePending=null;
    const scaleTiles=new WeakMap();
    function resetElevationScale(){
        clearTimeout(scaleTimer);scaleTimer=null;scaleKey=null;scalePending=null;displayElevationScale=null;lockedElevationRange=null;elevationScaleMode='aperture';
        byId('elevationScaleMode').value=elevationScaleMode;delete byId('range').dataset.message;
    }
    let history = null;
    let displayedElevation = null;
    let elevationPanel = null;
    let brushHistory = new ElevationHistory(), brushMode = 0, brushPointer = null;
    let brushGrids = new Map(), brushPending = new Set(), brushSeams = [], brushKey = null;
    let legacyLayers = new Map(), legacyAreaIds = new Set(), legacyStorage = true, legacyConfirmArea = null;
    const legacyFeatureGroups = new Map();

    function legacyVisibilityLayer(layer, areaId) {
        return { ...layer, visible:legacyMapVisible(legacyLayers,areaId,layer.visible) };
    }
    function legacyDefault(id) {
        const source=originalDoc?.areas.find(a=>a.id===id)?.rasters.find(isLegacyWaterRaster);
        return displayLayers.get(source?.layerId??'water')?.visible ?? true;
    }

    function loadLegacyLayers() {
        legacyLayers = new Map();
        legacyConfirmArea = null;
        legacyAreaIds = new Set(originalDoc?.region?.areaIndex.filter(e=>e.availability==='loaded').map(e=>e.areaId));
        legacyStorage = true;
        if (!brushKey) return;
        try { legacyLayers = legacyMapState(JSON.parse(localStorage.getItem(brushKey+':legacy-map')), legacyAreaIds); }
        catch { legacyStorage = false; }
    }

    function refreshLegacyArea() {
        const field=byId('legacyAreaLayer');
        field.hidden=!originalDoc?.region;
        const id=selectedRegionArea;
        const eligible=legacyAreaIds.has(id);
        const e=eligible ? originalDoc.region.areaIndex.find(a=>a.areaId===id) : null;
        const state=legacyLayers.get(id), toggle=byId('toggleLegacyArea'), remove=byId('removeLegacyArea'), restore=byId('restoreLegacyArea');
        toggle.disabled=remove.disabled=!eligible||Boolean(state?.removed);
        const visible=legacyMapVisible(legacyLayers,id,legacyDefault(id));
        toggle.textContent=visible?'Hide reference':'Show reference';
        restore.hidden=!state?.removed;
        byId('confirmLegacyArea').hidden=!eligible||legacyConfirmArea!==id||Boolean(state?.removed);
        byId('legacyAreaHint').textContent=!e?'Focus a loaded area to manage its original reference.':
            e.name+' · '+(state?.removed?'Removal staged. Not applied to the game.':visible?'Reference shown.':'Reference hidden.')
            +(!legacyStorage?' These changes are in this session only.':'');
    }

    function changeLegacyArea(action) {
        const id=selectedRegionArea;
        if (!legacyAreaIds.has(id)) return;
        if(action==='ask-remove') {
            legacyConfirmArea=id;
            refreshLegacyArea();
            byId('cancelRemoveLegacyArea').focus();
            return;
        }
        if(action==='cancel-remove') {
            legacyConfirmArea=null;
            refreshLegacyArea();
            byId('removeLegacyArea').focus();
            return;
        }
        if(action==='remove' && legacyConfirmArea!==id) return;
        legacyConfirmArea=null;
        const next=editLegacyMap(legacyLayers,legacyAreaIds,id,action,legacyDefault(id));
        if(next===legacyLayers) return;
        legacyLayers=next;
        try {
            localStorage.setItem(brushKey+':legacy-map',JSON.stringify(serializeLegacyMap(legacyLayers)));
            areaPreviewOverlay.refresh();
            legacyStorage = true;
        } catch { legacyStorage = false; }
        clearQuickInspection();
        if(area) {inspect(null);buildFeatures();}
        refreshLegacyArea();
        refreshRegionEditHighlights();
        schedule();
        if(action==='remove') byId('restoreLegacyArea').focus();
        if(action==='restore') byId('removeLegacyArea').focus();
    }
    byId('toggleLegacyArea').addEventListener('click',()=>changeLegacyArea('toggle'));
    byId('removeLegacyArea').addEventListener('click',()=>changeLegacyArea('ask-remove'));
    byId('confirmRemoveLegacyArea').addEventListener('click',()=>changeLegacyArea('remove'));
    byId('cancelRemoveLegacyArea').addEventListener('click',()=>changeLegacyArea('cancel-remove'));
    byId('restoreLegacyArea').addEventListener('click',()=>changeLegacyArea('restore'));

    let brushStorage = true, brushReplayNote = '';
    let brushRange = null;
    const brushTiles = new WeakMap();

    function brushPlacement() {
        return !composite && originalDoc?.region?.areaIndex.find(e => e.areaId === area?.id)?.placement;
    }
    function brushPoint(event) {
        const [x, y] = screenToWorld(view, ...localPosition(event));
        const p = brushPlacement();
        return [x + (p?.x ?? 0), y + (p?.y ?? 0)];
    }
    function draftForSelectedArea() {
        const entry = originalDoc?.region?.areaIndex.find(e => e.areaId === selectedRegionArea);
        const all = brushHistory.strokes.filter(s => s.areas.includes(selectedRegionArea));
        if (!entry || !all.length || entry.placement.rotation !== 0 || history?.elevationImport) return null;
        const receipt = JSON.stringify([originalDoc.region.id, entry.areaId, originalDoc.region.sourceHashes[entry.areaId]]);
        let applied;
        try {
            applied = JSON.parse(sessionStorage.getItem(elevationHandoffKey + ':saved:' + receipt) ?? '[]');
        } catch {
            return null;
        }
        if (!Array.isArray(applied)) return null;
        if (JSON.stringify(all.slice(0, applied.length)) !== JSON.stringify(applied)) return null;
        const strokes = all.slice(applied.length);
        const bounds = { x: entry.placement.x, y: entry.placement.y, width: entry.width, height: entry.height };
        return strokes.length && strokes.every(s => interiorElevationStroke(s, bounds)) ? { bounds, strokes, all, receipt } : null;
    }

    function showElevationHandoff() {
        const link = byId('openInLandscaper');
        byId('openElevationInLandscaper').hidden = link.hidden || !overviewPackage || !draftForSelectedArea();
    }

    function brushNotice() {
        showElevationHandoff();
        const length = brushHistory.strokes.length;
        byId('elevationBrush').disabled = !originalDoc?.region;
        byId('undoElevation').disabled = !length;
        byId('redoElevation').disabled = !brushHistory.back.length;
        refreshCommandSurface();
        byId('elevationDraftStatus').textContent = brushReplayNote || (length
            ? length + (length === 1 ? ' stroke · ' : ' strokes · ') + brushPending.size
                + ' pending elevation area(s) · ' + (brushStorage ? 'saved in this browser' : 'session only')
            : 'No elevation drafts.');
    }
    function brushToggle(mode) {
        cancelBrush();
        brushMode = mode;
        map.classList.toggle('elevation-brush-active', Boolean(mode));
        for (const [id, value] of [['raiseElevation', 1], ['lowerElevation', -1], ['stopElevation', 0]])
            byId(id).setAttribute('aria-pressed', String(mode === value));
        refreshCommandSurface();
    }
    function cancelBrush() {
        if (brushPointer) {
            const id = brushPointer.id;
            brushPointer = null;
            if (map.hasPointerCapture(id)) map.releasePointerCapture(id);
        }
        brushRing.setAttribute('visibility', 'hidden');
    }
    function rebuildBrush(save = true, changedAreas = null) {
        const previousAreas = brushPending;
        brushGrids = new Map();
        brushPending = new Set();
        brushRange = null;
        brushReplayNote = save ? '' : brushReplayNote;
        if (originalDoc?.region) {
            const entries = new Map(originalDoc.region.areaIndex.map(e => [e.areaId, e]));
            const source = new Map(originalDoc.areas.map(a => [a.id, a.elevation]));
            for (const stroke of brushHistory.strokes) for (const id of stroke.areas) {
                const base = brushGrids.get(id) ?? source.get(id);
                const grid = applyElevationStroke(base, entries.get(id).placement, stroke);
                brushGrids.set(id, grid);
                brushPending.add(id);
            }
            if (brushGrids.size) {
                const base = originalDoc.region.physicalElevationRange ?? physicalRange(originalDoc);
                let min = base?.min ?? Infinity, max = base?.max ?? -Infinity;
                for (const [id, grid] of brushGrids) {
                    const datum = entries.get(id).placement.z, range = elevationRange(grid.values);
                    min = Math.min(min, range.min + datum);
                    max = Math.max(max, range.max + datum);
                }
                if (Number.isFinite(min) && Number.isFinite(max)) brushRange = { min, max };
            }
        }
        if (save && brushKey) try {
            localStorage.setItem(brushKey, JSON.stringify(brushHistory.strokes));
            brushStorage = true;
        } catch { brushStorage = false; }
        brushNotice();
        if(save)areaPreviewOverlay.refresh();
        refreshRegionEditHighlights();
        if (originalDoc?.region) document.dispatchEvent(new CustomEvent('procedural-elevation-commit', {
            detail: { grids: new Map(brushGrids), areaIds: changedAreas ?? [...new Set([...previousAreas, ...brushPending])] },
        }));
        schedule();
    }
    function saveRouteDraft(force = false) {
        if (!brushKey || !history) return;
        try {
            if (force || history.undoStack.length || history.dirty) localStorage.setItem(brushKey + ':routes', JSON.stringify(history.edits()));
            else localStorage.removeItem(brushKey + ':routes');
            routeDraftStorage = true;
        } catch {
            routeDraftStorage = false;
            status('Route draft could not be saved here. Use Export edits JSON before closing.', true);
        }
        refreshCommandSurface();
        areaPreviewOverlay.refresh();
    }
    function restoreRouteDraft(target) {
        if (!brushKey || !target) return '';
        try {
            const raw = localStorage.getItem(brushKey + ':routes');
            if (!raw) return '';
            const edits = validateRegionEdits(originalDoc, JSON.parse(raw));
            target.commit(edits.routes, edits.authoringLayers, 'restored-browser-draft');
            return ' Restored matching route draft.';
        } catch {
            return ' Saved route draft could not be restored.';
        }
    }
    function loadBrush() {
        brushToggle(0);
        brushHistory = new ElevationHistory();
        brushStorage = true;
        brushReplayNote = '';
        routeDraftStorage = true;
        brushKey = null;
        brushSeams = originalDoc.region ? seamReport(originalDoc) : [];
        if (originalDoc.region) {
            const region = originalDoc.region;
            const source = Object.entries(region.sourceHashes).sort(([a], [b]) => a.localeCompare(b))
                .map(([id, hash]) => [id, hash, region.areaIndex.find(e => e.areaId === id).placement]);
            brushKey = 'finux:regional-elevation:1:' + JSON.stringify([region.id, source]);
            try {
                const raw = localStorage.getItem(brushKey);
                if (raw) {
                    const saved = JSON.parse(raw);
                    if (!Array.isArray(saved) || saved.length > maxStrokes || !saved.every(validStroke))
                        throw new Error('Invalid elevation draft');
                    brushHistory.strokes = saved.map(s => ({ ...s, areas: qualifyElevationStroke(originalDoc, s, brushSeams) }));
                }
            } catch {
                brushStorage = false;
                brushReplayNote = 'Saved elevation draft could not be restored. Source is unchanged.';
            }
        }
        rebuildBrush(false);
    }

    function effectiveTile(tile){
        const g=(!preview?brushGrids.get(tile.areaId):null)??tile.elevation;
        return g===tile.elevation?tile:{...tile,elevation:g,imageBounds:translatedGridBounds(g,tile.placement)};
    }
    function sameScaleKey(a,b){
        return a&&b&&a.tiles===b.tiles&&a.grids===b.grids&&a.preview===b.preview&&a.mode===b.mode&&a.lock===b.lock&&a.bounds===b.bounds;
    }
    function currentScaleKey(visible){
        return {tiles,grids:brushGrids,preview,mode:elevationScaleMode,lock:lockedElevationRange,
            bounds:[visible.west,visible.east,visible.south,visible.north].join('|')};
    }
    function computeDisplayScale(visible){
        const display=tiles.map(effectiveTile);
        const aperture=apertureRange(display,visible);
        const next=selectElevationScale(elevationScaleMode,aperture,(!preview&&brushRange)||regionalRange,lockedElevationRange);
        const old=displayElevationScale?.range;if(old&&next.range&&old.min===next.range.min&&old.max===next.range.max)next.range=old;
        displayElevationScale=next;
        scaleKey=currentScaleKey(visible);scalePending=null;
    }
    function queueElevationScale(visible){
        if(!composite)return;
        const next=currentScaleKey(visible);
        if(sameScaleKey(scaleKey,next)||sameScaleKey(scalePending,next))return;
        clearTimeout(scaleTimer);scalePending=next;
        if(!displayElevationScale){computeDisplayScale(visible);return;}
        scaleTimer=setTimeout(()=>{
            scalePending=null;if(!composite)return;
            computeDisplayScale(visibleBounds());schedule();
        },125);
    }
    function updateElevationScaleLegend(){
        const scale=displayElevationScale,range=scale?.range,heat=byId('showElevation').checked;
        const ramp=byId('legendRamp'),node=byId('range'),mode=byId('elevationScaleMode');
        const message=range?fmt(range.min)+' m · '+fmt(range.max)+' m':'No visible assigned elevation';
        if(node.dataset.message!==message){node.dataset.message=message;node.replaceChildren(element('span',range?fmt(range.min)+' m':message),...(range?[element('span',fmt(range.max)+' m')]:[]))}
        ramp.hidden=node.hidden=!heat||!range;
        if(range)ramp.style.background='linear-gradient(to right, '+(range.min===range.max?[PALETTE[2],PALETTE[2]]:PALETTE).map(rgb=>'rgb('+rgb.join(',')+')').join(',')+')';
        mode.disabled=false;mode.querySelector('[value="locked"]').disabled=!range&&elevationScaleMode!=='locked';
        const spacing=scale?.spacing, pitch=spacing?(spacing.min===spacing.max?fmt(spacing.min):fmt(spacing.min)+'–'+fmt(spacing.max))+' m samples':'';
        byId('elevationNote').textContent=[scale?.label??'Shared physical metres',pitch,scale?.approximate?'Approximate overview, not native detail':'',scale?scale.visibleSamples+' visible samples':'',
            scale?.mode==='global'&&brushRange?'Recorded global envelope includes draft extrema':'',scale?.clipping,scalePending?'Updating aperture…':'','Unknown datum is unpainted'].filter(Boolean).join(' · ');
    }
    byId('elevationScaleMode').addEventListener('change',()=>{
        if(!composite)return;
        const mode=byId('elevationScaleMode').value;
        if(mode==='locked'){
            if(!displayElevationScale?.range){byId('elevationScaleMode').value=elevationScaleMode;return}
            lockedElevationRange={...displayElevationScale.range};
        }else lockedElevationRange=null;
        elevationScaleMode=mode;clearTimeout(scaleTimer);computeDisplayScale(visibleBounds());schedule();
    });
    function paintTile(tile) {
        if(composite){
            const a=effectiveTile(tile),g=a.elevation,range=displayElevationScale?.range;
            if(!g||!range||!finite(a.placement.z))return {...a,image:null};
            let last=scaleTiles.get(g);
            if(!last||last.range!==range||last.datum!==a.placement.z){
                last={range,datum:a.placement.z,image:bitmap(g,elevationPixels(g,range,a.placement.z))};scaleTiles.set(g,last);
            }
            return {...a,image:last.image};
        }
        if (preview || !brushRange || !tile.elevation) return tile;
        const g = brushGrids.get(tile.areaId) ?? tile.elevation;
        if (tile.placement.z === null) return tile;
        let last = brushTiles.get(g);
        if (last?.range !== brushRange || last?.datum !== tile.placement.z) {
            last = { range: brushRange, datum: tile.placement.z, image: bitmap(g, elevationPixels(g, brushRange, tile.placement.z)) };
            brushTiles.set(g, last);
        }
        return { ...tile, elevation: g, image: last.image, imageBounds: translatedGridBounds(g, tile.placement) };
    }

    let activeLayer = 'roads';
    let layerPanel = null;
    let selectedImage = '';
    let assetOrigin = null;
    const imageCache = new RegionalImageCache(() => schedule());
    const routeLayer = () => history?.layer(history.get(selectedRoute));
    const activeDefinition = () => history?.authoringLayers.layers.find(l => l.id === activeLayer);
    const drawingLayer = () => {
        const l = activeDefinition();
        return l && !l.locked && !['terrain', 'objects', 'reference'].includes(l.kind) ? l : null;
    };
    const imageKey = i => JSON.stringify([i.id, i.areaId ?? null]);
    function applyLayerEdit(op) {
        if (suiteView) return;
        try {
            cancelGesture();
            draft = [];
            if (!history.layerOperation(op)) return;
            viability.routesChanged(history.routes);
            if (!activeDefinition()) activeLayer = 'roads';
            // Only generation-affecting operations invalidate the current preview.
            const presentation =
                op.type === 'update' && Object.keys(op.patch).every(k => ['name', 'order', 'visible', 'locked', 'opacity'].includes(k));
            syncLayers();
            if (!presentation && op.type !== 'putImage' && op.type !== 'removeImage') resetPreview();
            refreshRoutes();
            saveRouteDraft();
        } catch (error) {
            status(error.message, true);
            layerPanel?.refresh();
            refreshRoutes();
        }
    }
    function syncLayers() {
        if (!history) return;
        displayLayers = new Map(projectProceduralLayers(history.authoringLayers).map(l => [l.id, l]));
        if (!activeDefinition()) activeLayer = 'roads';
        layerPanel?.refresh();
        refreshActiveLayer();
        if (area) {
            // Keep the existing source feature DOM/bitmaps across route edits.
            // Reorder the layer groups instead of rebuilding every cached feature.
            for (const [id, group] of layerNodes) {
                if (!displayLayers.has(id)) {
                    group.remove();
                    layerNodes.delete(id);
                }
            }
            for (const [id] of displayLayers) {
                let group = layerNodes.get(id);
                if (!group) {
                    group = svgElement('g');
                    layerNodes.set(id, group);
                }
                featureRoot.append(group,...(legacyFeatureGroups.get(id)?.values()??[]));
                updateLayer(id, false);
            }
            if (selected !== null) inspect(selected);
        }
        refreshImages();
        schedule();
    }
    function refreshActiveLayer() {
        const layer = activeDefinition();
        const weight = byId('activeLayerWeight');
        weight.disabled = !layer || layer.locked;
        weight.value = layer?.properties.weight ?? (layer?.kind === 'seasonal' ? 0 : 1);
        byId('regionalLayerExtras').hidden = !history;
        byId('rawReferenceImport').hidden = !history || suiteView;
    }
    function refreshImages() {
        const select = byId('referenceImageSelect');
        const images = history?.authoringLayers.images ?? [];
        select.replaceChildren(new Option('Choose reference image…', ''));
        for (const i of images) select.append(new Option(i.id + (i.areaId ? ' · ' + i.areaId : ' · region'), imageKey(i)));
        const image = images.find(i => imageKey(i) === selectedImage);
        if (!image) selectedImage = '';
        select.value = selectedImage;
        const locked = !image || history.authoringLayers.layers.find(l => l.id === image.layerId)?.locked;
        for (const k of ['x', 'y', 'w', 'h', 'angle']) {
            const input = byId('image-' + k);
            input.disabled = locked;
            input.value = image ? image[k] : '';
        }
        byId('removeReferenceImage').disabled = locked;
        byId('addReferenceImage').disabled = !history || activeDefinition()?.locked || activeDefinition()?.kind !== 'reference';
    }
    let rawReference = null;
    let rawReferenceTicket = 0;
    const rawReferenceFields = ['x', 'y', 'w', 'h', 'angle'];
    const rawStatus = message => { byId('rawReferenceStatus').textContent = message; };
    function discardRawReference(message = '') {
        rawReferenceTicket++;
        rawReference?.source.bitmap.close();
        rawReference = null;
        byId('rawReferencePreview').hidden = true;
        rawStatus(message);
        schedule();
    }
    function rawPlacement() {
        const p = Object.fromEntries(rawReferenceFields.map(k => [k, byId('rawReference-' + k).valueAsNumber]));
        p.angle *= Math.PI / 180;
        return p;
    }
    function rawReferenceCurrent(ref) {
        return !suiteView && history === ref.h && history.routes === ref.snapshot.routes &&
            history.authoringLayers === ref.snapshot.authoringLayers &&
            ref.snapshot.elevationImport === (history.elevationImport ?? undefined) &&
            (composite ? undefined : area?.id) === ref.areaId;
    }
    function drawRawReference() {
        if (!rawReference) return;
        const p = rawPlacement();
        const current = rawReferenceCurrent(rawReference);
        const valid = validReferencePlacement(p);
        byId('applyRawReference').disabled = !current || !valid;
        if (!current) {
            rawStatus('Map changed; cancel and choose the image again.');
            return;
        }
        if (!valid) return;
        const [x, y] = worldToScreen(view, p.x, p.y);
        const w = p.w * view.scale, h = p.h * view.scale;
        if (![x, y, w, h].every(Number.isFinite)) return;
        context.save();
        context.translate(x, y);
        context.rotate(-p.angle);
        context.globalAlpha = 0.8;
        context.imageSmoothingEnabled = true;
        context.drawImage(rawReference.source.bitmap, -w / 2, -h / 2, w, h);
        context.globalAlpha = 1;
        context.strokeStyle = '#ffcf65';
        context.lineWidth = 2;
        context.setLineDash([6, 4]);
        context.strokeRect(-w / 2, -h / 2, w, h);
        context.restore();
    }

    function drawReferenceImages(visible) {
        const records = [];
        const issues = [];
        const embedded = new Map();
        if (history && area) {
            for (const i of history.authoringLayers.images) {
                const l = displayLayers.get(i.layerId);
                if (!l?.visible || l.opacity === 0) continue;
                try {
                    const p = imagePlacement(i, originalDoc.region, composite ? null : area.id);
                    if (!p) continue;
                    const radius = Math.hypot(p.w, p.h) / 2;
                    if (!Number.isFinite(radius)) throw new Error('Image size overflow');
                    if (!intersects({ west: p.x - radius, east: p.x + radius, south: p.y - radius, north: p.y + radius }, visible))
                        continue;
                    const url = i.asset
                        ? 'embedded:' + JSON.stringify([i.id, i.areaId ?? null, i.asset.sha256])
                        : referenceImageURL(i.source, assetOrigin);
                    if (i.asset && !imageCache.entries.has(url) && !embedded.has(url)) embedded.set(url, assetBlob(i.asset));
                    records.push({ p, l, url });
                } catch (error) {
                    issues.push(i.id + ': ' + error.message);
                }
            }
        }
        records.sort((a, b) => a.l.order - b.l.order);
        if (records.length > MAX_VISIBLE_RECORDS) {
            issues.push('Visible record limit: ' + (records.length - MAX_VISIBLE_RECORDS) + ' images omitted; zoom in or hide layers');
            records.length = MAX_VISIBLE_RECORDS;
        }
        const urls = [...new Set(records.map(r => r.url))];
        const keep = new Set(urls.slice(0, MAX_REFERENCE_IMAGES));
        imageCache.retain(keep, embedded);
        if (urls.length > keep.size)
            issues.push('Visible image cache limit: ' + (urls.length - keep.size) + ' assets omitted; zoom in or hide layers');
        for (const { p, l, url } of records) {
            if (!keep.has(url)) continue;
            const entry = imageCache.entries.get(url);
            if (entry?.error) {
                issues.push(p.id + ': ' + entry.error);
                continue;
            }
            if (!entry?.bitmap) {
                issues.push(p.id + ': loading');
                continue;
            }
            const [x, y] = worldToScreen(view, p.x, p.y);
            const w = p.w * view.scale,
                h = p.h * view.scale;
            if (![x, y, w, h].every(Number.isFinite)) {
                issues.push(p.id + ': transform outside display range');
                continue;
            }
            context.save();
            context.translate(x, y);
            context.rotate(-p.angle);
            context.globalAlpha = l.opacity;
            context.imageSmoothingEnabled = true;
            context.drawImage(entry.bitmap, -w / 2, -h / 2, w, h);
            context.restore();
        }
        const notice = byId('imageNotice');
        notice.textContent = issues.slice(0, 3).join(' · ') + (issues.length > 3 ? ' · +' + (issues.length - 3) + ' more' : '');
        notice.hidden = !notice.textContent;
    }
    let selectedRoute = null;
    let selectedSectionId = null;
    let selectedControl = null;
    let routeOperationMode = null;
    let joinPreview = null;
    let draft = [];
    let draftRouteMode='select';
    let preview = false;
    let previewRequest = 0;
    let loadedBounds = null;
    let allBounds = null;
    let routeHandles = [];
    let selectedRouteGroup = null;
    let dragNode = null;
    let dragRoute = null;
    let regionCache = null;
    let loader = null;
    let detailRefreshPending = false;
    let detailTimer = null;
    let packageRequest = null;
    let generationJob = null;
    let previewAreas = [];
    const routeMode = () => suiteView ? 'select' : byId('routeMode').value;
    function displayOriginalTerrain() {
        const source = loader ? loader.display() : originalDoc;
        return history?.elevationImport ? elevationDisplay(source, history.elevationImport) : source;
    }
    async function readElevationDetail(id, targetHistory) {
        requireValue(history === targetHistory, 'Regional source changed during elevation review');
        if (!loader) return originalDoc.areas.find(a => a.id === id);
        const current = loader;
        requireValue(current.baseURL, 'Open the package by same-origin URL to review exact elevation detail');
        current.pin([id]);
        try {
            return await current.load(id);
        } finally {
            current.unpin();
        }
    }
    const fitBounds = bounds => {
        if (!bounds) return;
        const next = fitView({ width: bounds.east - bounds.west, height: bounds.north - bounds.south }, viewport.width, viewport.height);
        view = { ...next, x: next.x - bounds.west * next.scale, y: next.y + bounds.south * next.scale };
        schedule();
    };
    let selectedIssue = null;
    let issueFix = null;
    let uphillFindings = [];
    let uphillLayout = null, uphillLayerRevision = 0;
    function buildUphillLayout(key) {
        const entries = [], conflicts = [], circles = [];
        const add = node => entries.push({ node });
        if (area && history && uphillFindings.length) {
            const p = brushPlacement();
            if (composite || (p && p.rotation === 0)) {
                const dx = p?.x ?? 0, dy = p?.y ?? 0;
                const bounds = p ? {west:dx,east:dx+area.width,south:dy,north:dy+area.height} : null;
                const pathPoint = ([x,y]) => (x-dx)+' '+(dy-y);
                for (const finding of [...uphillFindings.filter(f=>f.waterConflict),...uphillFindings.filter(f=>!f.waterConflict)]) {
                    const route = finding.routeId ? history.get(finding.routeId) : null;
                    const layer = displayLayers.get(route?.layerId ?? finding.layerId);
                    if (!layer || (finding.routeId && !route)) continue;
                    if (route ? !layerAlpha(layer) : finding.areaIds.every(id=>!layerAlpha(legacyVisibilityLayer(layer,id)))) continue;
                    if (bounds && !finding.areaIds.includes(area.id)) continue;
                    if (finding.waterConflict) {
                        const entry = {
                            node: svgElement('path',{d:'',fill:'#ff494f','data-water-conflict':finding.areaIds[0]}),
                            conflict: finding.waterConflict, bounds, dx, dy, d: '', lastClip: null,
                        };
                        entries.push(entry);
                        conflicts.push(entry);
                    }
                    if (finding.dividePoint) {
                        const [x,y]=finding.dividePoint;
                        if(!bounds || (x>=bounds.west && x<=bounds.east && y>=bounds.south && y<=bounds.north)) {
                            const node = svgElement('circle',{cx:x-dx,cy:dy-y,r:5/view.scale,
                                fill:'#ffc059',stroke:'#3b2010','stroke-width':2,'vector-effect':'non-scaling-stroke',
                                'data-flow-divide':finding.routeId??finding.featureId});
                            add(node);
                            circles.push(node);
                        }
                    }
                    for (const proxy of [false,true]) {
                        const paths = [];
                        for (const reach of finding.uphillReaches ?? []) {
                            if (Boolean(reach.proxy || finding.inferred) !== proxy) continue;
                            if (!bounds) {
                                paths.push('M'+reach.points.map(pathPoint).join('L'));
                                continue;
                            }
                            for(let i=1;i<reach.points.length;i++) {
                                const a=reach.points[i-1], b=reach.points[i], hit=segmentInterval(a,b,bounds);
                                if(!hit || hit[1]<=hit[0]) continue;
                                const at=t=>[a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1])];
                                paths.push('M'+pathPoint(at(hit[0]))+'L'+pathPoint(at(hit[1])));
                            }
                        }
                        if (!paths.length) continue;
                        const attrs = { d:paths.join(''), fill:'none','stroke-linejoin':'round','stroke-linecap':'round',
                            'vector-effect':'non-scaling-stroke', ...(proxy?{'stroke-dasharray':'7 5'}:{}) };
                        add(svgElement('path',{...attrs, stroke:'#3b1014','stroke-width':7}));
                        add(svgElement('path',{...attrs, stroke:'#ff494f','stroke-width':4,'data-evidence':proxy?'inferred':'authored','data-route-id':finding.routeId??finding.featureId}));
                    }
                }
            }
        }
        return { key, entries, conflicts, circles, scale: view.scale, members: null };
    }
    function drawUphillWater() {
        // The checker findings, route history, terrain frame and display
        // visibility govern fixed geometry. Ordinary pan/zoom changes none.
        const key = [uphillFindings, history, history?.routes, area, originalDoc, composite, displayLayers, legacyLayers, uphillLayerRevision];
        if (!uphillLayout || key.some((v,i)=>v!==uphillLayout.key[i])) uphillLayout=buildUphillLayout(key);
        const layout=uphillLayout;
        let membershipChanged = layout.members === null;
        const visible = layout.conflicts.length && composite ? visibleBounds() : null;
        for (const item of layout.conflicts) {
            const clip = item.bounds ?? visible;
            if (item.lastClip && ['west','east','south','north'].every(k=>item.lastClip[k]===clip[k])) continue;
            const d = clipWaterConflictPath(item.conflict,clip,item.dx,item.dy);
            if (Boolean(item.d)!==Boolean(d)) membershipChanged=true;
            if (item.d!==d) item.node.setAttribute('d',d);
            item.d=d;
            item.lastClip=clip;
        }
        if (layout.scale!==view.scale) {
            for (const node of layout.circles) node.setAttribute('r',5/view.scale);
            layout.scale=view.scale;
        }
        if (membershipChanged) {
            const members=layout.entries.filter(item=>!item.conflict || item.d).map(item=>item.node);
            const desired=new Set(members);
            // Preserve unchanged path identity even as a clipped raster path
            // enters or leaves the visible rectangle; retain exact ink order.
            for (const node of [...uphillInk.children]) if (!desired.has(node)) node.remove();
            for (const [i,node] of members.entries()) {
                if (uphillInk.children[i]!==node) uphillInk.insertBefore(node,uphillInk.children[i]??null);
            }
            layout.members=members;
        }
        const legend=byId('uphillLegend'), hidden=!layout.members.length;
        if (legend.hidden!==hidden) legend.hidden=hidden;
    }
    function drawIssueInk() {
        issueInk.replaceChildren();
        if (!composite || !selectedIssue || (!selectedIssue.routeId && selectedIssue.featureId &&
            selectedIssue.areaIds.every(id=>!legacyMapVisible(legacyLayers,id,legacyDefault(id))))) return;
        const b = selectedIssue.where;
        const attrs = { fill: 'none', stroke: '#ffd16d', 'stroke-width': 3, 'vector-effect': 'non-scaling-stroke' };
        if (b) {
            if (b.west === b.east && b.south === b.north)
                issueInk.append(svgElement('circle', { ...attrs, cx:b.west, cy:-b.south, r:10/view.scale }));
            else
                issueInk.append(svgElement('path', { ...attrs, d:'M'+b.west+' '+-b.north+'H'+b.east+'V'+-b.south+'H'+b.west+'Z' }));
        }
        const route = history?.get(selectedIssue.routeId);
        if (route && !selectedIssue.uphillReaches && !selectedIssue.dividePoint)
            issueInk.append(svgElement('path', { ...attrs, 'stroke-opacity':.6, d:routePath(route) }));
        if (issueFix) {
            issueInk.append(svgElement('path', { ...attrs, stroke:'#26eacc', 'stroke-dasharray':'4 3',
                d:'M'+issueFix.from[0]+' '+-issueFix.from[1]+'L'+issueFix.to[0]+' '+-issueFix.to[1] }));
            issueInk.append(svgElement('circle', { ...attrs, stroke:'#26eacc', cx:issueFix.to[0],cy:-issueFix.to[1],r:8/view.scale }));
        }
    }
    function focusViability(issue,zoom=true) {
        selectedIssue=issue;
        if (issue && zoom) {
            if (!composite) {
                byId('areaSelect').value='-1';
                selectArea(-1);
            }
            const entries=originalDoc.region.areaIndex.filter(e=>issue.areaIds.includes(e.areaId));
            const b=issue.where??boundsFor(entries);
            if (b && Number.isFinite(b.west)) {
                const pad=15;
                fitBounds({west:b.west-pad,east:b.east+pad,south:b.south-pad,north:b.north+pad});
            }
        }
        schedule();
    }
    function canApplyViability(fix) {
        if (!fix || !history || pointer || draft.length) return false;
        const route=history.get(fix.routeId), peer=history.get(fix.targetRouteId);
        if (!route||!peer||history.layer(route)?.locked||route.properties?.spline) return false;
        const from=routeControls(route)[fix.index], p=routeControls(peer);
        const to=fix.targetEnd==='start'?p[0]:p.at(-1);
        return from&&to&&from[0]===fix.from[0]&&from[1]===fix.from[1]&&to[0]===fix.to[0]&&to[1]===fix.to[1];
    }
    const viability=mountViability({
        focus:focusViability,
        showUphill(findings) { uphillFindings=findings; schedule(); },
        showFix(fix) { issueFix=fix; schedule(); },
        canApply:canApplyViability,
        applyFix(fix) {
            if(!canApplyViability(fix)) return false;
            try {
                if(!history.move(fix.routeId,fix.index,fix.to)) return false;
                changedRoutes();
                return true;
            } catch(error) { status(error.message,true); return false; }
        },
        manual(issue) {
            focusViability(issue);
            if(issue.routeId&&history?.get(issue.routeId)) {
                if (draft.length || pointer) {
                    status('Finish or cancel the active route gesture before switching edit tools.');
                    return;
                }
                selectedRoute=issue.routeId;
                byId('routeMode').value='select';
                routeOperationMode=null;
                byId('routeTools').open=true;
                refreshRoutes();
            }
        },
    });
    const areaEdgePanel = mountAreaEdgePanel({host:byId('areaEdgeMetadata'), context:()=>loader?loader.display():originalDoc});
    const routeProfilePanel = mountRouteProfile({
        host:byId('routeProfile'),
        context:()=>composite&&history?{
            routes:history.routes, selected:selectedRoute, source:loader?loader.display():originalDoc,
            current:doc, grids:brushGrids, draft:brushPending.size>0||!!history.elevationImport, generated:preview,
        }:null,
        onStation(s){
            profileMarker.setAttribute('visibility',s&&composite?'visible':'hidden');
            if(s){profileMarker.setAttribute('cx',s.x);profileMarker.setAttribute('cy',-s.y);profileMarker.setAttribute('r',6/view.scale);}
        },
    });
    document.addEventListener('procedural-elevation-commit',event=>{
        viability.elevationChanged(event.detail);
        routeProfilePanel.refresh(true);
    });
    const visibleBounds = () => {
        const [west, north] = screenToWorld(view, 0, 0);
        const [east, south] = screenToWorld(view, viewport.width, viewport.height);
        return { west, south, east, north };
    };

    function status(text, error = false) {
        byId('status').textContent = text;
        byId('status').classList.toggle('error', error);
    }

    function detailStatus() {
        const node = byId('detailState');
        node.hidden = !loader;
        byId('loadDetail').hidden = !loader;
        if (!loader) return;
        const id = composite ? byId('focusArea').value : area?.id;
        const e = originalDoc.region.areaIndex.find(e => e.areaId === id);
        byId('loadDetail').disabled = !e || e.availability !== 'loaded' || !loader.baseURL;
        const failures = [...loader.errors].slice(0, 4).map(([id, message]) => id + ': ' + message);
        node.textContent = !loader.baseURL
            ? 'Overview only: local upload has no package base URL. Open overview.json by same-origin URL to load original terrain.'
            : 'Overview / detail: ' +
              loader.cache.size +
              ' cached · ' +
              loader.pending.size +
              ' loading · ' +
              (loader.errors.size
                  ? loader.errors.size + ' failed; choose area and Load / retry detail. ' + failures.join(' · ')
                  : 'Focus an area or zoom in for detail. Full routes remain available.') +
              (preview ? ' · Preview only' : '');
        node.classList.toggle('error', Boolean(loader.errors.size));
    }
    function cancelDetailNavigation() {
        if (detailTimer !== null) clearTimeout(detailTimer);
        detailTimer = null;
        loader?.retain([]);
        detailStatus();
    }
    function cancelGeneration() {
        if (!generationJob) return;
        const job = generationJob;
        generationJob = null;
        job.loader.unpin();
        detailRefreshPending = true;
        schedule();
        detailStatus();
    }
    function applyDetailDisplay() {
        if (!loader || !detailRefreshPending || pointer || brushPointer) return;
        detailRefreshPending = false;
        const selectedId = area?.features[selected]?.id;
        const index = Number(byId('areaSelect').value);
        doc = preview ? loader.display(previewAreas) : displayOriginalTerrain();
        regionCache = null;
        if (composite) buildComposite();
        else {
            const saved = view;
            selectArea(index);
            view = saved;
        }
        if (selectedId !== undefined) {
            const i = area?.features.findIndex(f => f.id === selectedId);
            if (i >= 0) inspect(i);
        }
        detailStatus();
        areaEdgePanel.refresh();
    }
    function requestDetails(ids, retry = false) {
        if (!loader) return;
        const current = loader;
        current.retain(ids);
        if (!current.baseURL) {
            detailStatus();
            return;
        }
        for (const id of ids) {
            if (!Object.hasOwn(current.sources, id) || (!retry && current.errors.has(id))) continue;
            current
                .load(id)
                .then(() => {
                    if (loader !== current || !current.desired.has(id)) return;
                    const areas = current.display(previewAreas).areas;
                    if (areas.some((a, i) => doc.areas[i] !== a)) {
                        detailRefreshPending = true;
                        schedule();
                    }
                })
                .catch(() => {})
                .finally(() => {
                    if (loader === current) detailStatus();
                });
        }
        detailStatus();
    }
    function scheduleHighDetail() {
        if (!loader?.baseURL || !composite) return;
        if (detailTimer !== null) clearTimeout(detailTimer);
        detailTimer = setTimeout(() => {
            detailTimer = null;
            if (!composite || pointer) return;
            const visible = visibleBounds(),
                cx = (visible.west + visible.east) / 2,
                cy = (visible.south + visible.north) / 2;
            const candidates = originalDoc.region.areaIndex.filter(
                e =>
                    e.availability === 'loaded' &&
                    Math.min(e.width, e.height) * view.scale >= 360 &&
                    intersects(placementBounds(e), visible),
            );
            const distance = e => Math.hypot(e.placement.x + e.width / 2 - cx, e.placement.y + e.height / 2 - cy);
            candidates.sort((a, b) => distance(a) - distance(b));
            requestDetails(candidates.slice(0, 2).map(e => e.areaId));
        }, 180);
    }
    function schedule() {
        if (frame === null) frame = requestAnimationFrame(draw);
    }

    function fit() {
        if (!area) return;
        if (composite) {
            fitBounds(loadedBounds ?? allBounds);
            return;
        }
        view = fitView(area, viewport.width, viewport.height);
        schedule();
    }

    function zoom(x, y, multiplier) {
        if (!area) return;
        const b = composite ? (loadedBounds ?? allBounds) : null;
        const base = fitView(b ? { width: b.east - b.west, height: b.north - b.south } : area, viewport.width, viewport.height).scale;
        const regionBase =
            composite && allBounds
                ? fitView(
                      { width: allBounds.east - allBounds.west, height: allBounds.north - allBounds.south },
                      viewport.width,
                      viewport.height,
                  ).scale
                : base;
        const scale = Math.max(regionBase / 8, Math.min(base * 128, view.scale * multiplier));
        view = zoomView(view, x, y, scale);
        schedule();
        scheduleHighDetail();
    }

    function drawGrid() {
        if (!area || !byId('showGrid').checked) {
            grid.setAttribute('d', '');
            return;
        }
        const step = niceInterval(100 / view.scale);
        const [left, top] = screenToWorld(view, 0, 0);
        const [right, bottom] = screenToWorld(view, viewport.width, viewport.height);
        const b = composite ? allBounds : { west: 0, south: 0, east: area.width, north: area.height };
        if (!b) {
            grid.setAttribute('d', '');
            return;
        }
        const west = Math.max(b.west, left);
        const east = Math.min(b.east, right);
        const south = Math.max(b.south, bottom);
        const north = Math.min(b.north, top);
        const paths = [];
        // Integer loop counts avoid accumulating floating-point error.
        const firstX = Math.ceil(west / step);
        const firstY = Math.ceil(south / step);
        if (west <= east && south <= north) {
            for (let i = 0; i < 500 && firstX + i <= east / step; i++) {
                const x = (firstX + i) * step;
                paths.push('M' + x + ' ' + -south + ' L' + x + ' ' + -north);
            }
            for (let i = 0; i < 500 && firstY + i <= north / step; i++) {
                const y = -(firstY + i) * step;
                paths.push('M' + west + ' ' + y + ' L' + east + ' ' + y);
            }
        }
        grid.setAttribute('d', paths.join(' '));
    }

    function drawCachedGrid(image, bounds) {
        const [x, y] = worldToScreen(view, bounds.west, bounds.north);
        context.drawImage(image, x, y, (bounds.east - bounds.west) * view.scale, (bounds.north - bounds.south) * view.scale);
    }

    const contourCache = new WeakMap();
    function drawContours(grid, placement, interval, labels) {
        if (!grid || placement.z === null) return;
        let cached = contourCache.get(grid);
        if (cached?.interval !== interval || cached.datum !== placement.z) {
            const minor = new Path2D(), major = new Path2D();
            const samples = new Map(), bucket = grid.spacing * 6;
            traceContours(grid, placement.z, interval, (a, b, index, metres) => {
                const path = index ? major : minor;
                path.moveTo(a[0], -a[1]);
                path.lineTo(b[0], -b[1]);
                const x = (a[0] + b[0]) / 2, y = (a[1] + b[1]) / 2;
                const key = Math.floor(x / bucket) + ':' + Math.floor(y / bucket) + ':' + Number(index);
                const length = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;
                if (length > (samples.get(key)?.length ?? 0))
                    samples.set(key, { x, y, metres, major: index, length });
            });
            cached = { interval, datum: placement.z, minor, major, samples: [...samples.values()] };
            contourCache.set(grid, cached);
        }
        const heat = byId('showElevation').checked;
        const atlas = document.body.classList.contains('procedural-workspace');
        context.save();
        context.translate(view.x + placement.x * view.scale, view.y - placement.y * view.scale);
        context.scale(view.scale, view.scale);
        context.strokeStyle = heat ? '#ffffff99' : atlas ? '#c0d59b88' : '#53694988';
        context.lineWidth = 0.65 / view.scale;
        context.stroke(cached.minor);
        context.strokeStyle = heat ? '#ffffffc4' : atlas ? '#e0e9b6' : '#334c2c';
        context.lineWidth = 1.2 / view.scale;
        context.stroke(cached.major);
        context.restore();
        for (const label of cached.samples) {
            const [x, y] = worldToScreen(view, label.x + placement.x, label.y + placement.y);
            if (x >= 32 && x <= viewport.width - 32 && y >= 34 && y <= viewport.height - 30)
                labels.push({ x, y, metres: label.metres, major: label.major });
        }
    }

    function drawContourLabels(labels) {
        if (!labels.length) return;
        const dark = byId('showElevation').checked || document.body.classList.contains('procedural-workspace');
        const columns = new Map();
        for (const label of labels) {
            const key = Math.floor(label.x / 92) + ':' + Math.floor(label.y / 48);
            const prior = columns.get(key);
            if (!prior || (label.major && !prior.major)) columns.set(key, label);
        }
        context.save();
        context.textAlign = 'center';
        context.textBaseline = 'middle';
        context.lineJoin = 'round';
        context.lineWidth = 3;
        context.strokeStyle = dark ? '#172922' : '#f1f5e9';
        context.fillStyle = dark ? '#f4f3d6' : '#243c2a';
        const drawn = [];
        for (const label of [...columns.values()].sort((a, b) => Number(b.major) - Number(a.major))) {
            const { x, y, metres, major } = label;
            if (drawn.some(p => Math.abs(p.x - x) < 68 && Math.abs(p.y - y) < 26)) continue;
            if (drawn.some(p => p.metres === metres && Math.hypot(p.x - x, p.y - y) < 135)) continue;
            context.font = (major ? '600 12px' : '11px') + ' system-ui, sans-serif';
            const text = fmt(metres) + ' m';
            context.strokeText(text, x, y);
            context.fillText(text, x, y);
            drawn.push(label);
        }
        context.restore();
    }

    // Same compact area layer as Atlas Explorer, never a source height/paint edit.
    let compactTiles=null, compactRequest=null, compactRegionId=null;
    const compactToggle=byId('showCompactArea'), compactOpacity=byId('compactAreaOpacity'), compactStatus=byId('compactAreaStatus');
    function drawCompactArea(visible){
        if(!compactToggle?.checked||!composite||originalDoc?.region?.id!==compactRegionId||!compactTiles)return;
        context.save();context.globalAlpha=Number(compactOpacity.value)/100;context.imageSmoothingEnabled=true;
        for(const t of compactTiles){
            const e=originalDoc.region.areaIndex.find(a=>a.areaId===t.areaId);
            if(!e||t.bounds[0]<e.placement.x||t.bounds[1]<e.placement.y||t.bounds[2]>e.placement.x+e.width||t.bounds[3]>e.placement.y+e.height)continue;
            const b={west:t.bounds[0],south:t.bounds[1],east:t.bounds[2],north:t.bounds[3]};
            if(intersects(b,visible))drawCachedGrid(t.bitmap,b);
        }
        context.restore();
    }
    async function loadCompactArea(){
        if(!compactToggle.checked){schedule();return}
        if(compactTiles){schedule();return}
        const req=new AbortController();compactRequest?.abort();compactRequest=req;
        try{
            const manifestURL=new URL('./atlas/viewer-manifest.json',viewerURL);
            compactStatus.textContent='Loading registered compact area view…';
            const r=await fetch(manifestURL,{signal:req.signal,credentials:'same-origin',redirect:'error'});
            if(!r.ok)throw Error('No installed Atlas manifest');
            const m=await r.json();const result=await loadRegisteredCompactLayers(m,originalDoc?.region,manifestURL,req.signal);
            const ts=result.tiles;
            if(req.signal.aborted){ts.forEach(t=>t.bitmap.close());return}
            compactTiles=ts;compactRegionId=result.regionId;compactStatus.textContent='Native summary · '+ts.length+' verified tiles · reference only';schedule();
        }catch(e){if(!req.signal.aborted)compactStatus.textContent='Compact view unavailable: '+e.message}
    }
    function resetCompactArea(){
        compactRequest?.abort();compactRequest=null;
        for(const t of compactTiles??[])t.bitmap.close();
        compactTiles=null;compactRegionId=null;
        if(compactToggle)compactToggle.checked=false;
        if(compactStatus)compactStatus.textContent='Reference only · no terrain edits.';
    }
    window.addEventListener('pagehide',resetCompactArea);
    compactToggle?.addEventListener('change',loadCompactArea);compactOpacity?.addEventListener('input',schedule);
    const areaPreviewOverlay=createAreaPreviewOverlay(({status:message})=>{
        byId('areaPreviewStatus').textContent=message;schedule();
    });
    const previewClock=previewRequestClock(byId('generateSelectedPreview').parentElement);
    const previewVisibility=bindPreviewVisibility(byId('showDraftPreviews'),schedule);
    async function generateSelectedPreview(){
        const id=selectedRegionArea;areaActions.hidden=true;
        previewVisibility.set(true);
        await previewClock.run(id,async()=>{await areaPreviewOverlay.enable(id);status(areaPreviewOverlay.status);return {preview:areaPreviewOverlay.tiles.has(id),error:areaPreviewOverlay.status.startsWith('Draft previews unavailable:')?areaPreviewOverlay.status:null}})
    }
    for(const id of ['generateAreaPreview','generateSelectedPreview'])byId(id).addEventListener('click',generateSelectedPreview);
    window.addEventListener('pagehide',()=>{areaPreviewOverlay.close();previewClock.close();previewVisibility.close()},{once:true});
    function drawDraftPreviews(visible){
        if(!composite||!byId('showDraftPreviews').checked)return;
        for(const t of areaPreviewOverlay.tiles.values()){
            const b={west:t.bounds[0],south:t.bounds[1],east:t.bounds[2],north:t.bounds[3]};
            if(intersects(b,visible))drawCachedGrid(t.image,b);
        }
    }
    function draw() {
        frame = null;
        applyDetailDisplay();
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const { width, height } = viewport;
        const pixelWidth = Math.max(1, Math.round(width * dpr));
        const pixelHeight = Math.max(1, Math.round(height * dpr));
        if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
            canvas.width = pixelWidth;
            canvas.height = pixelHeight;
        }
        context.setTransform(pixelWidth / width, 0, 0, pixelHeight / height, 0, 0);
        context.clearRect(0, 0, width, height);
        if (!area) return;
        const visible = visibleBounds();
        if(composite)queueElevationScale(visible);
        const contours = byId('showContours').checked;
        const requested = byId('contourInterval').value;
        const contourStep = requested === 'auto' ? niceInterval(4 / view.scale) : Number(requested);
        const contourLabels = [];
        if (contours) {
            const label = byId('contourIntervalLabel'), message = fmt(contourStep) + ' m contours · every fifth line emphasized';
            if (label.value !== message) label.value = message;
        }
        const drawTile = (bounds, image, imageBounds, waters, elevation, placement, areaId) => {
            if (!intersects(bounds, visible)) return;
            const [left, top] = worldToScreen(view, bounds.west, bounds.north);
            context.save();
            context.beginPath();
            context.rect(left, top, (bounds.east - bounds.west) * view.scale, (bounds.north - bounds.south) * view.scale);
            context.clip();
            const atlas = document.body.classList.contains('procedural-workspace');
            context.fillStyle = contours && !byId('showElevation').checked ? (atlas ? '#354e39' : '#e9eee4') : '#fafbfc';
            context.fillRect(0, 0, width, height);
            context.imageSmoothingEnabled = false;
            if (image && byId('showElevation').checked) {
                const base = displayLayers.get('base');
                context.globalAlpha = history && base ? layerAlpha(base) : 1;
                drawCachedGrid(image, imageBounds);
                context.globalAlpha = 1;
            }
            if (contours) drawContours(elevation, placement, contourStep, contourLabels);
            // Water is a separate overlay, visible even when the elevation heat map is hidden.
            for (const water of [...waters].sort((a, b) => displayLayers.get(a.layerId).order - displayLayers.get(b.layerId).order)) {
                const layer=displayLayers.get(water.layerId);
                const alpha = waterAlpha(isLegacyWaterRaster(water.source)?legacyVisibilityLayer(layer,areaId):layer);
                if (alpha === 0) continue;
                context.globalAlpha = alpha;
                drawCachedGrid(water.image, water.bounds);
            }
            context.restore();
        };
        if (composite) {
            for (const tile of tiles) {
                if (!intersects(tile.bounds, visible)) continue;
                const a = paintTile(tile);
                drawTile(a.bounds, a.image, a.imageBounds, a.waters, a.elevation, a.placement, a.areaId);
            }
        } else {
            const p = brushPlacement();
            const bounds = { west: 0, south: 0, east: area.width, north: area.height };
            const tile = paintTile({ areaId: area.id, bounds, image: raster, imageBounds: rasterBounds,
                waters: waterRasters, elevation: area.elevation, placement: { x: 0, y: 0, z: p?.z ?? 0 } });
            drawTile(bounds, tile.image, tile.imageBounds, tile.waters, tile.elevation, { x: 0, y: 0, z: brushRange ? p?.z ?? 0 : 0 }, area.id);
        }
        if(composite)updateElevationScaleLegend();
        else if (!preview && brushRange) {
            const ramp = byId('legendRamp');
            ramp.style.background = 'linear-gradient(to right, ' + PALETTE.map(rgb => 'rgb(' + rgb.join(',') + ')').join(',') + ')';
            byId('range').replaceChildren(element('span', fmt(brushRange.min) + ' m'), element('span', fmt(brushRange.max) + ' m'));
        }
        drawCompactArea(visible);
        drawDraftPreviews(visible);
        drawReferenceImages(visible);
        drawRawReference();
        drawContourLabels(contourLabels);
        for (const node of routeHandles) node.setAttribute('r', 6 / view.scale);
        profileMarker.setAttribute('r',6/view.scale);
        world.setAttribute('transform', 'translate(' + view.x + ' ' + view.y + ') scale(' + view.scale + ')');
        for (const point of pointNodes) {
            point.node.setAttribute('transform', 'translate(' + point.x + ' ' + -point.y + ') scale(' + 1 / view.scale + ')');
        }
        drawGrid();
        drawUphillWater();
        drawIssueInk();
        const interval = niceInterval(Math.min(120, width / 3) / view.scale);
        byId('scale').hidden = false;
        byId('scaleBar').style.width = interval * view.scale + 'px';
        byId('scaleLabel').textContent = fmt(interval) + ' m';
    }

    function resize() {
        const rect = map.getBoundingClientRect();
        const next = { width: Math.max(1, rect.width), height: Math.max(1, rect.height) };
        if (area) {
            const [x, y] = screenToWorld(view, viewport.width / 2, viewport.height / 2);
            view = { ...view, x: next.width / 2 - x * view.scale, y: next.height / 2 + y * view.scale };
        }
        viewport = next;
        svg.setAttribute('viewBox', '0 0 ' + next.width + ' ' + next.height);
        schedule();
    }

    function inspect(index) {
        if (selected !== null) featureRoot.querySelector('[data-feature="' + selected + '"]')?.classList.remove('selected');
        selected = index;
        const panel = byId('inspection');
        panel.replaceChildren();
        const feature = area?.features[index];
        clearQuickInspection();
        if (!feature || index === null) {
            selected = null;
            panel.append(element('p', 'Select a feature on the map.', 'small'));
            return;
        }
        featureRoot.querySelector('[data-feature="' + index + '"]')?.classList.add('selected');
        panel.append(element('h2', featureLabel(feature)));
        const waterLike = /water|river|stream|lake|shore|pond/i.test(feature.kind);
        showQuickInspection(featureLabel(feature), waterLike
            ? 'Imported water linework · read-only. This line is not an editable stream.'
            : 'Imported ' + feature.kind + ' · read-only.', waterLike ? waterActions() : []);
        panel.append(element('p', feature.kind + ' · ' + feature.geometry.type + ' · ' + feature.id, 'small'));
        panel.append(element('p', 'Layer: ' + displayLayers.get(feature.layerId).name));
        const geometry = feature.geometry;
        const approximation =
            geometry.type === 'Point'
                ? 'Schematic point; footprint and size unknown.'
                : feature.properties?.originalCurve != null
                  ? 'Sampled linework; original curve retained in properties.'
                  : geometry.type === 'Polygon'
                    ? 'Supplied polygon outline; accuracy not independently verified.'
                    : 'Supplied linework; exact alignment not independently verified.';
        panel.append(element('p', approximation, 'small'));
        for (const [label, value] of [
            ['Geometry (metres)', geometry.coordinates],
            ['Provenance', feature.provenance],
            ['Uncertainty', feature.properties?.uncertainty ?? feature.provenance?.uncertainty ?? feature.uncertainty],
            ['Properties', feature.properties],
        ]) {
            const details = element('details');
            details.open = label === 'Provenance' || label === 'Uncertainty';
            details.append(element('summary', label), element('pre', metadataText(value)));
            panel.append(details);
        }
    }

    function updateLayer(id, redrawRoutes = true) {
        // Inspector/source-only controls also mutate display visibility in place.
        uphillLayerRevision++;
        const layer = displayLayers.get(id);
        const alpha = layerAlpha(layer);
        const group = layerNodes.get(id);
        for (const [areaId, legacyGroup] of legacyFeatureGroups.get(id)??[]) {
            const legacyAlpha=layerAlpha(legacyVisibilityLayer(layer,areaId));
            legacyGroup.setAttribute('opacity',legacyAlpha);
            legacyGroup.style.display=legacyAlpha===0?'none':'';
        }
        if (group) {
            group.setAttribute('opacity', alpha);
            group.style.display = alpha === 0 ? 'none' : '';
        }
        if (selected !== null && area?.features[selected]?.layerId === id && alpha === 0) inspect(null);
        if (redrawRoutes && composite && history) drawRoutes();
        refreshLegacyArea();
        schedule();
    }

    function buildLayers() {
        const panel = byId('layers');
        layerPanel?.destroy();
        layerPanel = null;
        panel.replaceChildren();
        if (history && !suiteView) {
            layerPanel = mountLayerPanel(panel, {
                compactRanges: true,
                getState: () => history.authoringLayers,
                getActive: () => activeLayer,
                compactRanges: true,
                onOperation: applyLayerEdit,
                onExport: async id => {
                    const h = history,
                        snapshot = h.snapshot(),
                        origin = assetOrigin;
                    const bundle = await exportLayerBundle(collectRegionLayer(h, id), image => {
                        // biome-ignore lint/plugin: standalone viewer reads only its resolved same-origin engine asset
                        return fetch(referenceImageURL(image.source, origin), {
                            headers: { 'X-Landscaper': '1' },
                            credentials: 'same-origin',
                            redirect: 'error',
                        });
                    });
                    if (
                        history !== h ||
                        snapshot.routes !== h.routes ||
                        snapshot.authoringLayers !== h.authoringLayers ||
                        origin !== assetOrigin
                    )
                        throw new Error('Region changed during export; retry');
                    downloadLayerBundle(bundle);
                },
                onImport: async file => {
                    const h = history,
                        snapshot = h.snapshot();
                    const bundle = await readLayerBundle(file);
                    const current = () => history === h && snapshot.routes === h.routes && snapshot.authoringLayers === h.authoringLayers;
                    if (!current()) throw new Error('Region changed; preview again');
                    const plan = planLayerCopy(bundle, regionLayerFrame(h.doc), h.authoringLayers, h.routes);
                    const next = prepareRegionalCopy(h, plan.op);
                    // biome-ignore lint/suspicious/noAlert: explicit copy preview with native OK/Cancel
                    if (!previewLayerCopy(plan, message => window.confirm(message))) return;
                    if (!current()) throw new Error('Region changed; preview again');
                    cancelGesture();
                    draft = [];
                    if (!h.commit(next.routes, next.state, plan.op.layer.id)) throw new Error('Layer copy was not applied');
                    syncLayers();
                    resetPreview();
                    refreshRoutes();
                },
                onActive: id => {
                    if (id === activeLayer) return;
                    cancelGesture();
                    draft = [];
                    activeLayer = id;
                    layerPanel?.refresh();
                    refreshRoutes();
                    refreshActiveLayer();
                    refreshImages();
                },
            });
            layerPanel.refresh();
            return;
        }
        for (const layer of displayLayers.values()) {
            const row = element('div', undefined, 'layer');
            const label = element('label');
            const visible = element('input');
            visible.type = 'checkbox';
            visible.checked = layer.visible;
            label.append(visible, document.createTextNode(layer.name));
            const influence = element('input');
            influence.type = 'range';
            influence.min = '0';
            influence.max = '1';
            influence.step = 'any';
            influence.value = String(layer.weight);
            influence.setAttribute('aria-label', layer.name + ' display influence');
            const meta = element('div', undefined, 'layer-meta small');
            const value = element('span');
            const describe = () => {
                value.textContent = 'Influence ' + fmt(layer.weight * 100) + '% · alpha ' + fmt(layerAlpha(layer) * 100) + '%';
                updateLayer(layer.id);
            };
            meta.append(element('span', layer.role + (layer.locked ? ' · source locked' : '')), value);
            visible.addEventListener('change', () => {
                layer.visible = visible.checked;
                describe();
            });
            influence.addEventListener('input', () => {
                layer.weight = Number(influence.value);
                describe();
            });
            row.append(label, influence, meta);
            panel.append(row);
            describe();
        }
        if (!displayLayers.size) panel.append(element('p', 'No layers supplied.', 'small'));
    }

    function buildFeatures() {
        featureRoot.replaceChildren();
        layerNodes = new Map();
        legacyFeatureGroups.clear();
        pointNodes = [];
        for (const layer of displayLayers.values()) {
            const group = svgElement('g');
            layerNodes.set(layer.id, group);
            featureRoot.append(group);
            updateLayer(layer.id, false);
        }
        area.features.forEach((feature, index) => {
            const legacyAreaId=isLegacyMapFeature(feature)?(feature.properties?.viewerSourceArea??area.id):null;
            const group = svgElement('g', {
                class: 'feature',
                'data-feature': index,
                tabindex: 0,
                role: 'button',
                'aria-label': featureLabel(feature) + ', ' + feature.geometry.type,
            });
            const colour = featureStyle(feature.kind);
            const geometry = feature.geometry;
            const title = svgElement('title');
            title.textContent = featureLabel(feature) + ' (' + feature.kind + ')';
            group.append(title);
            if (geometry.type === 'Point') {
                const [x, y] = geometry.coordinates;
                pointNodes.push({ node: group, x, y });
                const isBuilding = /^(building|house|structure)([-_ ].*)?$/i.test(feature.kind);
                const symbol = isBuilding ? svgElement('rect', { x: -5, y: -5, width: 10, height: 10 }) : svgElement('circle', { r: 4.5 });
                symbol.setAttribute('class', 'ink');
                symbol.setAttribute('fill', '#fff');
                symbol.setAttribute('stroke', colour);
                symbol.setAttribute('stroke-width', '2');
                const label = svgElement('text', { x: 9, y: 4 });
                label.textContent = featureLabel(feature);
                group.append(symbol, label);
            } else {
                const path = geometryPath(geometry);
                const polygon = geometry.type === 'Polygon';
                const ink = svgElement('path', {
                    class: 'ink',
                    d: path,
                    stroke: colour,
                    fill: polygon ? '#ffffff' : 'none',
                    'fill-opacity': polygon ? 0.13 : 0,
                    'fill-rule': 'evenodd',
                    'stroke-width': 2,
                    'stroke-linecap': 'round',
                    'stroke-linejoin': 'round',
                    'vector-effect': 'non-scaling-stroke',
                });
                const hit = svgElement('path', {
                    d: path,
                    stroke: 'transparent',
                    'stroke-width': 12,
                    fill: polygon ? 'transparent' : 'none',
                    'fill-rule': 'evenodd',
                    'vector-effect': 'non-scaling-stroke',
                    'pointer-events': polygon ? 'all' : 'stroke',
                });
                group.append(ink, hit);
            }
            if (legacyAreaId) {
                let groups=legacyFeatureGroups.get(feature.layerId);
                if(!groups) { groups=new Map();legacyFeatureGroups.set(feature.layerId,groups); }
                let container=groups.get(legacyAreaId);
                if(!container) {
                    container=svgElement('g');
                    groups.set(legacyAreaId,container);
                    featureRoot.append(container);
                }
                container.append(group);
            } else layerNodes.get(feature.layerId).append(group);
        });
        for(const id of legacyFeatureGroups.keys()) updateLayer(id,false);
    }

    function buildWater() {
        waterRasters = [];
        if (!area) return;
        // Build once per area selection, not on navigation or changes in layer influence.
        const sources = area.rasters.filter(source => source?.kind === 'water' && source.values !== null);
        sources.sort((a, b) => displayLayers.get(a.layerId).order - displayLayers.get(b.layerId).order);
        for (const source of sources) {
            const image = document.createElement('canvas');
            image.width = source.width;
            image.height = source.height;
            image.getContext('2d').putImageData(new ImageData(waterPixels(source), source.width, source.height), 0, 0);
            waterRasters.push({ image, bounds: gridBounds(source), layerId: source.layerId, source });
        }
    }

    function buildElevation() {
        raster = null;
        rasterBounds = null;
        byId('elevationScaleMode').disabled=true;
        const ramp = byId('legendRamp');
        const rangeNode = byId('range');
        rangeNode.replaceChildren();
        ramp.hidden = true;
        const elevation = area?.elevation;
        if (!elevation) {
            byId('elevationNote').textContent = 'No elevation supplied.';
            return;
        }
        const range = elevationRange(elevation.values);
        raster = document.createElement('canvas');
        raster.width = elevation.width;
        raster.height = elevation.height;
        const pixels = elevationPixels(elevation, range);
        raster.getContext('2d').putImageData(new ImageData(pixels, elevation.width, elevation.height), 0, 0);
        rasterBounds = gridBounds(elevation);
        const colours = (range.min === range.max ? [PALETTE[2], PALETTE[2]] : PALETTE).map(rgb => 'rgb(' + rgb.join(',') + ')');
        ramp.style.background = 'linear-gradient(to right, ' + colours.join(',') + ')';
        ramp.hidden = false;
        rangeNode.append(element('span', fmt(range.min) + ' m'), element('span', fmt(range.max) + ' m'));
        elevationNote();
    }

    function elevationNote() {
        const heatVisible = byId('showElevation').checked;
        const hasHeat = composite ? !!regionalRange : !!area?.elevation;
        byId('legendRamp').hidden = byId('range').hidden = !heatVisible || !hasHeat;
        if (composite) { updateElevationScaleLegend(); return; }
        const elevation = area?.elevation;
        if (!elevation) return;
        const range = elevationRange(elevation.values);
        byId('elevationNote').textContent =
            (heatVisible ? '' : 'Heat map hidden · ') +
            elevation.width +
            ' × ' +
            elevation.height +
            ' samples · ' +
            fmt(elevation.spacing) +
            ' m spacing' +
            (range.min === range.max ? ' · constant elevation' : '');
    }

    let markedRoutes = null;
    let markedRegion = null;
    let pendingRouteAreas = new Set();
    let pendingRouteNotice = '';
    function refreshRegionEditHighlights() {
        if (markedRegion !== originalDoc || markedRoutes !== history?.routes) {
            markedRegion = originalDoc;
            markedRoutes = history?.routes;
            pendingRouteAreas = new Set();
            pendingRouteNotice = '';
            if (history) {
                try {
                    pendingRouteAreas = changedRouteAreaIds(originalDoc, history.initial.routes, history.routes);
                } catch (error) {
                    pendingRouteNotice = 'Could not calculate all route-affected areas. ' + error.message;
                }
            }
        }
        for (const box of regionOutlines.children) {
            box.classList.toggle('region-route-edited', pendingRouteAreas.has(box.dataset.areaId));
            box.classList.toggle('region-elevation-edited', brushPending.has(box.dataset.areaId));
        }
        outline.classList.toggle('region-elevation-edited', !composite && brushPending.has(area?.id));
        const notice = byId('regionEditNotice');
        const count = pendingRouteAreas.size;
        notice.textContent = composite ? pendingRouteNotice || (count ? count + (count === 1 ? ' area has' : ' areas have') +
            ' route changes awaiting game export. Highlighted in gold.' : '') : '';
        if (brushPending.size) notice.textContent += (notice.textContent ? ' ' : '') +
            brushPending.size + ' area(s) have pending elevation drafts (dashed gold). Not native-exportable.';
        const legacyCount=[...legacyLayers.values()].filter(e=>e.removed).length;
        if(legacyCount) notice.textContent += (notice.textContent?' ':'') +
            legacyCount+' area(s) with staged legacy reference removal. Not applied to the game.';
        notice.hidden = !notice.textContent;
        refreshCommandSurface();
    }

    function regionAreaAt(event) {
        const [x, y] = screenToWorld(view, ...localPosition(event));
        return doc.region.areaIndex.find(e => {
            const bounds = placementBounds(e);
            return x >= bounds.west && x < bounds.east && y >= bounds.south && y < bounds.north;
        });
    }

    function showRegionHint() {
        if (!composite || !doc?.region) return;
        byId('mapHint').textContent = doc.region.name + ' · ' + tiles.length + ' loaded / ' +
            doc.region.areaIndex.length + ' indexed · dashed grey = unconverted · ' + area.features.length +
            ' displayed source features' + (loader ? ' · overview/detail mix' : '');
    }

    function zoomOutToRegion() {
        if (!doc?.region) return;
        if (!composite) {
            byId('areaSelect').value = '-1';
            selectArea(-1);
        }
        cancelDetailNavigation();
        fitBounds(allBounds);
        showRegionHint();
    }

    function zoomRegionArea(entry) {
        cancelDetailNavigation();
        fitBounds(placementBounds(entry));
        requestDetails(entry.availability === 'loaded' ? [entry.areaId] : []);
        byId('mapHint').textContent =
            entry.name + ' · ' + entry.availability + ' · datum ' + (entry.placement.z ?? 'unassigned');
    }

    let linkedWorkspace = null;
    async function selectLandscaperArea(entry) {
        linkedWorkspace = null;
        selectedRegionArea = entry?.areaId ?? null;
        previewClock.select(selectedRegionArea);byId('generateSelectedPreview').disabled=!entry||entry.availability!=='loaded';
        if(selectedRegionArea!==legacyConfirmArea) legacyConfirmArea=null;
        refreshLegacyArea();
        const request = ++landscaperRequest;
        const link = byId('openInLandscaper');
        const nativeLink = byId('pullNativeModuleArea');
        nativeLink.hidden = true;
        const exportLink = byId('exportLandscaperArea');
        const message = byId('landscaperSelection');
        for (const box of regionOutlines.children)
            box.classList.toggle('region-selection', box.dataset.areaId === selectedRegionArea);
        link.hidden = true;
        exportLink.hidden = true;
        showElevationHandoff();
        contextOpenArea.disabled = true;
        message.hidden = !entry;
        if(originalDoc?.region?.id===retainedAtlasSource.documentRegionId){
            refreshCommandSurface();
            if(!entry)return;
            const binding={areaId:entry.areaId,areaResref:entry.resref,areaSha256:entry.sha256,
                gridSha256:originalDoc.region.gridSha256,overviewSha256:retainedAtlasSource.overviewSha256,region:overviewPackage};
            const menuStatus=byId('contextAreaStatus');
            message.textContent=entry.name+' · Checking exact retained native area…';
            menuStatus.textContent='Checking retained native area…';menuStatus.hidden=false;
            try{
                const url=await retainedNativeLink(binding,viewerURL,{sourceTool:embeddedParams?'worldview':undefined});
                if(request!==landscaperRequest)return;
                link.href=url;if(embeddedParams)link.target='_self';link.hidden=false;contextOpenArea.disabled=false;
                menuStatus.textContent='Retained native import, not live module.';
                message.textContent=entry.name+' · Retained native import available.';
            }catch(error){
                if(request!==landscaperRequest)return;
                menuStatus.textContent=error.message;message.textContent=entry.name+' · '+error.message;
            }
            refreshCommandSurface();return;
        }
        if (suiteView||atlasBinding) return;
        refreshCommandSurface();
        if (!entry) return;
        const menuStatus = byId('contextAreaStatus');
        const showStatus = text => {
            message.textContent = entry.name + ' · ' + text;
            menuStatus.textContent = text;
            menuStatus.hidden = !text;
            refreshCommandSurface();
        };
        showStatus('Finding saved area…');
        // Native serial handoff is alongside (not a replacement for) the
        // existing Procedural workspace navigation.
        void api('/api/module-authority/list',{cache:'no-store'}).then(async r=>{
            if(!r.ok)return;const result=await r.json();
            if(request!==landscaperRequest)return;
            const matched=result.areas.filter(a=>a.area===entry.resref);
            if(matched.length!==1)return;
            const u=modulePullLink(matched[0],viewerURL);
            if(launch.has('app')){u.searchParams.set('app','');nativeLink.target='_self';}
            nativeLink.href=u.href;nativeLink.hidden=false;
        }).catch(()=>{});

        try {
            const response = await api('/api/module-catalog', { cache: 'no-store' });
            if (!response.ok) throw new Error(await failure(response));
            const catalog = await response.json();
            if (request !== landscaperRequest) return;
            const match = resolveLoaderArea(entry, catalog);
            const editorURL = new URL(loaderAreaLink(match, catalog.workspace, viewerURL, {
                region: overviewPackage,
                areaId: entry.areaId,
                dockview: launch.get('dockview') === '1',
            }));
            if (launch.has('app')) {
                editorURL.searchParams.set('app', '');
                link.target = '_self';
            }
            link.href = editorURL.href;
            link.hidden = false;
            showElevationHandoff();
            contextOpenArea.disabled = false;
            if (match.sourceKind === 'saved-project') {
                editorURL.searchParams.set('reviewExport', '1');
                exportLink.href = editorURL.href;
                exportLink.target = link.target;
                exportLink.hidden = false;
            }
            linkedWorkspace = catalog.workspace;
            showStatus('');
            message.textContent = entry.name + ' · ' + match.name;
        } catch (error) {
            if (request === landscaperRequest) showStatus(error.message);
        }
    }

    byId('openElevationInLandscaper').addEventListener('click', () => {
        const draft = draftForSelectedArea();
        const link = byId('openInLandscaper');
        if (!draft || link.hidden) return;
        const url = new URL(link.href);
        const ticket = crypto.randomUUID();
        try {
            sessionStorage.setItem(elevationHandoffKey, JSON.stringify({
                ...draft, ticket, revision: url.searchParams.get('revision'),
            }));
        } catch {
            status('The browser could not store the elevation handoff.', true);
            return;
        }
        url.searchParams.set('elevationDraft', ticket);
        location.assign(url);
    });

    window.addEventListener('landscaper-area-saved', () => {
        if (selectedRegionArea) {
            selectLandscaperArea(doc?.region?.areaIndex.find(entry => entry.areaId === selectedRegionArea));
        }
    });

    function selectArea(index) {
        discardRawReference();
        areaActions.hidden = true;
        cancelGesture();
        draft = [];
        routeOperationMode = null;
        selectedControl = null;
        selectedSectionId = null;
        joinPreview = null;
        byId('routeMode').value = 'select';
        if (index === -1 && doc.region) {
            buildComposite();
            selectLandscaperArea(doc.region.areaIndex.find(e => e.areaId === byId('focusArea').value));
            fit();
            return;
        }
        composite = false;
        routeProfilePanel.close();
        previewRequest++;
        cancelGeneration();
        if (preview) {
            previewAreas = [];
            doc = displayOriginalTerrain();
            preview = false;
            regionCache = null;
        }
        byId('previewReport').textContent = '';
        const notice = byId('warningNotice');
        notice.textContent = conversionWarningNotice(doc.warnings);
        notice.hidden = !notice.textContent;
        routeRoot.replaceChildren();
        routeHandles = [];
        regionOutlines.replaceChildren();
        refreshRegionEditHighlights();
        byId('routeTools').hidden = true;
        byId('fitRegion').hidden = true;
        byId('focusLabel').hidden = true;
        inspect(null);
        area = doc.areas[index] ?? null;
        refreshRegionEditHighlights();
        selectLandscaperArea(doc.region?.areaIndex.find(e => e.areaId === area?.id));
        buildWater();
        byId('fit').disabled = !area;
        byId('zoomIn').disabled = !area;
        byId('zoomOut').disabled = !area;
        if (!area) {
            featureRoot.replaceChildren();
            pointNodes = [];
            layerNodes = new Map();
            raster = null;
            rasterBounds = null;
            grid.setAttribute('d', '');
            outline.setAttribute('width', 0);
            outline.setAttribute('height', 0);
            byId('scale').hidden = true;
            byId('mapHint').textContent = 'No areas in document';
            byId('metadata').textContent = metadataText({ warnings: doc.warnings ?? [] });
            buildElevation();
            schedule();
            return;
        }
        outline.setAttribute('x', 0);
        outline.setAttribute('y', -area.height);
        outline.setAttribute('width', area.width);
        outline.setAttribute('height', area.height);
        byId('mapHint').textContent =
            area.name + ' · ' + fmt(area.width) + ' × ' + fmt(area.height) + ' m · ' + area.features.length + ' features';
        byId('metadata').textContent = metadataText({
            source: area.source ?? 'Unknown / not supplied',
            warnings: doc.warnings ?? [],
            rasters: area.rasters.filter(Boolean).map(({ id, kind, layerId, width, height, spacing, origin, values }) => ({
                id,
                kind,
                layerId,
                width,
                height,
                spacing,
                origin,
                samples: values === null ? 'Absent' : values.length,
            })),
            rasterNote: 'Explicit water rasters are blue overlays; other rasters are metadata only. No colour-based inference.',
            extensions: area.extensions ?? {},
        });
        buildElevation();
        buildFeatures();
        fit();
        detailStatus();
    }

    function loadDocument(value, name, baseURL = null) {
        const validated = validateDocument(value);
        const nextHistory = validated.region ? new RouteHistory(validated) : null;
        discardRawReference();
        const streaming = validateStreaming(validated);
        const nextLoader = streaming ? new RegionLoader(validated, { baseURL, origin: viewerOrigin }) : null;
        cancelGesture();
        cancelGeneration();
        cancelDetailNavigation();
        loader?.close();
        loader = nextLoader;
        previewAreas = [];
        detailRefreshPending = false;
        resetCompactArea();
        resetElevationScale();
        originalDoc = validated;
        areaEdgePanel.reset();
        overviewPackage = baseURL;
        doc = validated;
        history = nextHistory;
        viability.load(validated, history?.routes, baseURL ?? ('local:' + name));
        displayedElevation = null;
        elevationPanel?.refresh();
        loadBrush();
        loadLegacyLayers();
        refreshLegacyArea();
        const routeRecovery = restoreRouteDraft(history);
        areaPreviewOverlay.setDocument(originalDoc?.region?originalDoc:null);previewClock.setScope(previewScope(originalDoc));previewVisibility.setScope(previewScope(originalDoc));
        if (history) viability.routesChanged(history.routes);
        activeLayer = 'roads';
        selectedImage = '';
        imageCache.clear();
        byId('imageNotice').hidden = true;
        assetOrigin = baseURL && /^https?:/.test(viewerURL) ? viewerOrigin : null;
        byId('useEngineImages').checked = !!assetOrigin;
        byId('referenceImages').hidden = !history;
        const scopes = byId('imageArea');
        scopes.replaceChildren(new Option('Region world metres', ''));
        for (const e of doc.region?.areaIndex ?? []) scopes.append(new Option(e.name, e.areaId));
        regionCache = null;
        preview = false;
        previewRequest++;
        selectedRoute = null;
        routeProfilePanel.close();
        selectedControl = null;
        selectedSectionId = null;
        routeOperationMode = null;
        joinPreview = null;
        draft = [];
        byId('routeMode').value = 'select';
        byId('previewReport').textContent = '';
        composite = false;
        selected = null;
        const notice = byId('warningNotice');
        notice.textContent = conversionWarningNotice(doc.warnings);
        notice.hidden = !notice.textContent;
        displayLayers = new Map(
            (history ? projectProceduralLayers(history.authoringLayers) : [...doc.layers].sort((a, b) => a.order - b.order)).map(layer => [
                layer.id,
                { ...layer },
            ]),
        );
        refreshImages();
        refreshActiveLayer();
        const select = byId('areaSelect');
        select.replaceChildren();
        if (doc.region) {
            const option = element('option', 'Composite region');
            option.value = '-1';
            select.append(option);
            const focus = byId('focusArea');
            focus.replaceChildren(new Option('Choose area…', ''));
            for (const e of doc.region.areaIndex) focus.append(new Option(e.name + ' · ' + e.availability, e.areaId));
            if (name === baseURL && initialRegion) {
                const requested = launch.get('focusArea');
                if (doc.region.areaIndex.some(e => e.areaId === requested)) focus.value = requested;
            }
        }
        doc.areas.forEach((item, index) => {
            const option = element('option', item.name);
            option.value = String(index);
            select.append(option);
        });
        select.disabled = !doc.region && !doc.areas.length;
        buildLayers();
        selectArea(doc.region ? -1 : 0);
        if (loader || initialRegion) fitBounds(allBounds);
        detailStatus();
        status(
            (doc.region?.name || (loader ? 'Map package' : name)) +
                ' · ' +
                doc.areas.length +
                ' areas · ' +
                (suiteView ? 'Suite view · read-only' : doc.region ? 'Source read-only; regional drafts are separate.' + routeRecovery : 'read-only. No adjacency or offsets inferred.'),
        );
    }

    function bitmap(source, pixels) {
        const image = document.createElement('canvas');
        image.width = source.width;
        image.height = source.height;
        image.getContext('2d').putImageData(new ImageData(pixels, source.width, source.height), 0, 0);
        return image;
    }

    function translatedGridBounds(source, p) {
        const b = gridBounds(source);
        return { west: b.west + p.x, east: b.east + p.x, south: b.south + p.y, north: b.north + p.y };
    }

    function buildComposite() {
        inspect(null);
        composite = true;
        const region = doc.region;
        allBounds = boundsFor(region.areaIndex);
        loadedBounds = boundsFor(region.areaIndex.filter(e => e.availability === 'loaded'));
        if (!regionCache || regionCache.document !== doc) {
            const range = region.physicalElevationRange;
            regionalRange =
                !preview && range && finite(range.min) && finite(range.max) && range.min <= range.max
                    ? range
                    : physicalRange(doc);
            tiles = [];
            const features = [];
            const seams = seamReport(doc);
            const warnings = datumWarnings(doc);
            for (const e of region.areaIndex) {
                const a = doc.areas.find(a => a.id === e.areaId);
                if (!a) continue;
                const p = e.placement,
                    g = a.elevation;
                const translate = xy => {
                    const worldXY = localToRegion(p, xy);
                    return xy.length === 3 && p.z !== null ? [...worldXY, xy[2] + p.z] : worldXY;
                };
                // Display copy only: local source coordinates and original curve metadata stay intact.
                for (const f of a.features) {
                    if (f.properties?.parentRouteId && region.routes.some(r => r.id === f.properties.parentRouteId)) continue;
                    const c = f.geometry.coordinates;
                    const coordinates =
                        f.geometry.type === 'Point'
                            ? translate(c)
                            : f.geometry.type === 'LineString'
                              ? c.map(translate)
                              : c.map(r => r.map(translate));
                    features.push({
                        ...f,
                        geometry: { ...f.geometry, coordinates },
                        properties: { ...f.properties, viewerSourceArea: a.id, viewerNativeGeometry: f.geometry },
                    });
                }
                const image = null; // Colour only visible tiles against the one committed shared display range.
                const waters = a.rasters
                    .filter(r => r?.kind === 'water' && r.values !== null)
                    .map(r => ({
                        image: bitmap(r, waterPixels(r)),
                        bounds: translatedGridBounds(r, p),
                        layerId: r.layerId, source: r,
                    }))
                    .sort((a, b) => displayLayers.get(a.layerId).order - displayLayers.get(b.layerId).order);
                tiles.push({ areaId: e.areaId, bounds: placementBounds(e), image, imageBounds: g ? translatedGridBounds(g, p) : null, waters, elevation: g, placement: p, approximate:a.extensions?.proceduralDetail?.approximate===true });
            }
            regionCache = { document: doc, tiles, features, range: regionalRange, seams, warnings };
        }
        ({ tiles, range: regionalRange } = regionCache);
        const { features, seams, warnings } = regionCache;
        area = {
            name: region.name,
            width: allBounds ? allBounds.east - allBounds.west : 0,
            height: allBounds ? allBounds.north - allBounds.south : 0,
            features,
            rasters: [],
        };
        outline.setAttribute('width', 0);
        outline.setAttribute('height', 0);
        regionOutlines.replaceChildren();
        for (const e of region.areaIndex) {
            const b = placementBounds(e);
            const box = svgElement('rect', {
                x: b.west,
                y: -b.north,
                width: e.width,
                height: e.height,
                fill: e.availability === 'unconverted' ? '#d4dde3' : 'none',
                'fill-opacity': 0.5,
                class: 'region-area-outline' + (e.availability === 'unconverted' ? ' region-area-missing' : ''),
                'stroke-dasharray': e.availability === 'unconverted' ? '5 4' : 'none',
                'vector-effect': 'non-scaling-stroke',
                'pointer-events': 'none',
            });
            box.dataset.areaId = e.areaId;
            box.classList.toggle('region-selection', e.areaId === selectedRegionArea);
            const title = svgElement('title');
            title.textContent = e.name + ' · ' + e.availability + ' · datum ' + (e.placement.z ?? 'unassigned');
            box.append(title);
            regionOutlines.append(box);
        }
        refreshRegionEditHighlights();
        const notice = byId('warningNotice');
        const diagnostics = !preview && Array.isArray(region.seams) ? region.seams : seams;
        notice.textContent = regionalWarningNotice(doc.warnings, warnings, diagnostics);
        notice.hidden = !notice.textContent;
        byId('metadata').textContent = metadataText({
            areaIndex: region.areaIndex,
            sourceAreas: doc.areas.map(a => ({ id: a.id, source: a.source, extensions: a.extensions })),
            seams,
            assemblerSeams: region.seams,
            frameRange: region.physicalElevationRange,
            warnings: doc.warnings,
            datumWarnings: warnings,
        });
        // Display legend and rasters commit together on the next draw.
        showRegionHint();
        for (const id of ['fit', 'zoomIn', 'zoomOut']) byId(id).disabled = !allBounds;
        byId('fitRegion').hidden = false;
        byId('focusLabel').hidden = false;
        byId('routeTools').hidden = suiteView;
        elevationNote();
        buildFeatures();
        refreshRoutes();
        schedule();
    }

    function drawRoutes(draggingId = null) {
        // Pointer motion changes only transient selected-route geometry. Retain the
        // existing unselected SVG and its hit paths until a real route/layer/view
        // change invokes the full redraw. No persistent geometry cache or stale
        // layer keys: an absent/detached selection falls back to the ordinary path.
        const chosen = composite && history ? history.get(selectedRoute) : null;
        const dragOnly = !!(draggingId && chosen?.id === draggingId && !draft.length &&
            selectedRouteGroup?.parentNode === routeRoot && selectedRouteGroup.getAttribute('data-route') === draggingId &&
            layerAlpha(displayLayers.get(chosen.layerId)) > 0);
        if (!dragOnly) {
            routeRoot.replaceChildren();
            selectedRouteGroup = null;
        }
        routeHandles = [];
        if (!composite || !history) return;
        const routes = dragOnly ? [chosen] : history.routes.filter(r => r.id !== selectedRoute).sort((a, b) => history.layer(a).order - history.layer(b).order);
        if (!dragOnly && chosen) routes.push(chosen);
        for (const route of routes) {
            const alpha = layerAlpha(displayLayers.get(route.layerId));
            if (alpha === 0) continue;
            const selected = route.id === selectedRoute;
            const eligible = supportsGeneration(route) && route.enabled && history.layer(route).enabled;
            let rendered = route;
            if (dragRoute?.id === route.id && (dragRoute.dx || dragRoute.dy)) {
                rendered = translateRoute(route, dragRoute.dx, dragRoute.dy);
            } else if (dragNode?.id === route.id && dragNode.xy) {
                try {
                    rendered = moveRouteControl(route, dragNode.index, dragNode.xy, dragNode.key, false);
                } catch {
                    // Invalid transient coordinates never replace the committed route.
                }
            }
            const coordinates = routeControls(rendered);
            const group = svgElement('g', {
                'data-route': route.id,
                opacity: alpha,
                tabindex: 0,
                role: 'button',
                'aria-label': route.kind + ' ' + route.id + (route.enabled ? '' : '; excluded from preview'),
            });
            const d = routePath(rendered) + (filledRoute(rendered) ? ' Z' : '');
            const colour = routeColour(route.kind);
            group.append(
                svgElement('path', {
                    d,
                    fill: 'none',
                    stroke: colour,
                    'stroke-width': Array.isArray(route.properties.sections) ? 0 : route.width,
                    'stroke-opacity': eligible ? 0.55 : 0.15,
                    'pointer-events': 'none',
                    'stroke-linejoin': 'round',
                    'stroke-linecap': 'round',
                }),
            );
            group.append(
                svgElement('path', {
                    d,
                    fill: 'none',
                    stroke: selected ? '#b74414' : colour,
                    'stroke-width': selected ? 3 : 2,
                    'stroke-dasharray': eligible ? 'none' : '6 4',
                    'vector-effect': 'non-scaling-stroke',
                    'pointer-events': 'none',
                }),
            );
            if (Array.isArray(rendered.properties.sections)) {
                for (const section of routeSections(rendered)) {
                    const part = sectionRoute(rendered, section.id);
                    group.append(
                        svgElement('path', {
                            d: routePath(part),
                            fill: 'none',
                            stroke: selected && section.id === selectedSectionId ? '#d05a22' : colour,
                            'stroke-width': section.properties.width ?? route.width,
                            'stroke-opacity': eligible ? 0.72 : 0.18,
                            'stroke-linecap': 'round',
                            'stroke-linejoin': 'round',
                            'vector-effect': 'non-scaling-stroke',
                            'pointer-events': 'none',
                        }),
                    );
                }
            }
            group.append(
                svgElement('path', {
                    d,
                    fill: 'none',
                    stroke: 'transparent',
                    'stroke-width': 14,
                    'vector-effect': 'non-scaling-stroke',
                    'pointer-events': 'stroke',
                }),
            );
            if (selected && routeMode() === 'select' && !history.layer(route).locked) {
                const anchors = rendered.properties.spline?.anchors;
                if (anchors) {
                    anchors.forEach((p, i) => {
                        for (const key of ['incoming', 'outgoing']) {
                            if ((i === 0 && key === 'incoming') || (i === anchors.length - 1 && key === 'outgoing')) continue;
                            const h = handlePoint(anchors, i, key);
                            group.append(
                                svgElement('path', {
                                    d: 'M' + p.x + ' ' + -p.y + ' L' + h[0] + ' ' + -h[1],
                                    fill: 'none',
                                    stroke: '#b98519',
                                    'stroke-width': 1.5,
                                    'vector-effect': 'non-scaling-stroke',
                                    'pointer-events': 'none',
                                }),
                            );
                            const handle = svgElement('circle', {
                                class: 'route-node',
                                'data-node': i,
                                'data-control': key,
                                cx: h[0],
                                cy: -h[1],
                                r: 6 / view.scale,
                                fill: '#ffcf58',
                                stroke: '#70490a',
                                'stroke-width': 2,
                                'vector-effect': 'non-scaling-stroke',
                                tabindex: 0,
                                role: 'button',
                                'aria-label': 'Route ' + key + ' handle ' + (i + 1) + '; arrow keys move one metre',
                            });
                            routeHandles.push(handle);
                            group.append(handle);
                        }
                    });
                }
                coordinates.forEach((p, i) => {
                    const node = svgElement('circle', {
                        class: 'route-node',
                        'data-node': i,
                        'data-control': 'anchor',
                        cx: p[0],
                        cy: -p[1],
                        r: 6 / view.scale,
                        fill:
                            selectedControl?.id === route.id && selectedControl.index === i && selectedControl.key === 'anchor'
                                ? '#ffcf58'
                                : i === 0
                                  ? '#8acb9b'
                                  : i === coordinates.length - 1
                                    ? '#e5a06b'
                                    : '#fff',
                        stroke: colour,
                        'stroke-width': 2,
                        'vector-effect': 'non-scaling-stroke',
                        tabindex: 0,
                        role: 'button',
                        'aria-label': 'Route node ' + (i + 1) + '; arrow keys move one metre',
                    });
                    routeHandles.push(node);
                    group.append(node);
                });
                if (Array.isArray(rendered.properties.sections)) {
                    const anchors = rendered.properties.spline.anchors;
                    const index = new Map(anchors.map((p, i) => [p.id, i]));
                    for (const section of routeSections(rendered).slice(1)) {
                        const i = index.get(section.startAnchorId),
                            p = anchors[i];
                        if (!p) continue;
                        const marker = svgElement('circle', {
                            cx: p.x,
                            cy: -p.y,
                            r: 8 / view.scale,
                            fill: '#f1bd42',
                            stroke: '#543d10',
                            'stroke-width': 2,
                            'vector-effect': 'non-scaling-stroke',
                            'pointer-events': 'none',
                        });
                        routeHandles.push(marker);
                        group.append(marker);
                    }
                }
            }
            if (dragOnly) selectedRouteGroup.replaceWith(group);
            else routeRoot.append(group);
            if (selected) selectedRouteGroup = group;
        }
        // SVG handles already have the current scale. A transient spline move
        // changes no base raster/contour/water/grid data and needs no canvas
        // redraw; the full redraw on commit/cancel remains unchanged.
        if (dragOnly) return;
        if (joinPreview?.from && joinPreview?.to && joinPreview.xyGap > 1e-7) {
            routeRoot.append(
                svgElement('path', {
                    d: 'M' + joinPreview.from[0] + ' ' + -joinPreview.from[1] + ' L' + joinPreview.to[0] + ' ' + -joinPreview.to[1],
                    fill: 'none',
                    stroke: '#d28a19',
                    'stroke-width': 2.5,
                    'stroke-dasharray': '5 3',
                    'vector-effect': 'non-scaling-stroke',
                    'pointer-events': 'none',
                }),
            );
        }
        if (draft.length) {
            let path = geometryPath({ type: 'LineString', coordinates: draft });
            if (draft.length >= 2) {
                try {
                    path = routePath({
                        width: 4,
                        geometry: { type: 'LineString', coordinates: draft },
                        properties: { spline: { type: 'cubic-bezier', anchors: draft.map(p => ({ x: p[0], y: p[1] })) } },
                    });
                } catch {
                    // A coincident temporary draft point is rejected when finishing.
                }
            }
            const colour = routeColour(routeMode());
            routeRoot.append(
                svgElement('path', {
                    d: path,
                    fill: 'none',
                    stroke: colour,
                    'stroke-width': 3,
                    'stroke-dasharray': '6 3',
                    'vector-effect': 'non-scaling-stroke',
                    'pointer-events': 'none',
                }),
            );
            for (const p of draft) {
                const node = svgElement('circle', { cx: p[0], cy: -p[1], r: 6 / view.scale, fill: colour, 'pointer-events': 'none' });
                routeHandles.push(node);
                routeRoot.append(node);
            }
        }
        schedule();
    }

    function refreshJoinPreview() {
        const select = byId('joinRouteSelect');
        const selected = history?.get(selectedRoute);
        const other = history?.get(select.value);
        const locked = !selected || !other || history.layer(selected)?.locked || history.layer(other)?.locked;
        const sameKind = selected && other && selected.kind === other.kind;
        const sameLayer = selected && other && selected.layerId === other.layerId;
        let valid = false;
        joinPreview = null;
        if (!selected || !other) byId('joinPreview').textContent = 'Choose a second route to preview a join.';
        else if (!sameKind) byId('joinPreview').textContent = 'Join requires routes of the same kind.';
        else if (!sameLayer) byId('joinPreview').textContent = 'Move both routes to the same layer before joining.';
        else if (locked) byId('joinPreview').textContent = 'Both route layers must be unlocked.';
        else {
            try {
                const [aEnd, bEnd] = byId('joinOrientation').value.split('-');
                const description = describeJoin(selected, other, { aEnd, bEnd });
                joinPreview = description;
                const gap = fmt(description.xyGap) + ' m';
                if (!description.zCompatible) byId('joinPreview').textContent = 'Cannot join: endpoint physical-Z availability differs.';
                else if (description.touching) {
                    byId('joinPreview').textContent = 'Preview: exact endpoint join; no connector or endpoint movement.';
                    valid = true;
                } else if (byId('joinGapMode').value === 'touch') {
                    byId('joinPreview').textContent =
                        'Endpoint gap ' + gap + '. Choose Add straight connector or Snap other endpoint; no silent join.';
                } else if (byId('joinGapMode').value === 'connector') {
                    byId('joinPreview').textContent =
                        'Preview: add a straight ' + gap + ' connector. Existing route shapes and endpoints remain fixed.';
                    valid = description.xyGap > 1e-7;
                } else {
                    byId('joinPreview').textContent =
                        'Preview: move the other route endpoint by ' + gap + ' to meet the selected endpoint.';
                    valid = true;
                }
            } catch (error) {
                byId('joinPreview').textContent = 'Cannot preview join: ' + error.message;
            }
        }
        byId('joinRoutes').disabled = !valid || locked;
    }

    function refreshRoutes() {
        elevationPanel?.refresh();
        refreshCommandSurface();
        if (!history || !composite) return;
        const route = history.get(selectedRoute);
        if (!route) {
            selectedRoute = null;
            selectedControl = null;
            selectedSectionId = null;
        } else if (selectedControl?.id !== route.id) selectedControl = null;
        const list = byId('routeSelect');
        list.replaceChildren(new Option('Choose route…', ''));
        for (const r of history.routes)
            list.append(
                new Option(
                    routeKindName(r.kind) +
                        ' · ' +
                        r.id +
                        (history.layer(r).locked ? ' · locked' : '') +
                        (supportsGeneration(r) && r.enabled && history.layer(r).enabled ? '' : ' · design / preview off'),
                    r.id,
                ),
            );
        list.value = selectedRoute ?? '';
        const locked = !route || history.layer(route)?.locked;
        const sections = route ? routeSections(route) : [];
        if (!sections.some(s => s.id === selectedSectionId)) selectedSectionId = sections[0]?.id ?? null;
        const sectionSelect = byId('routeSectionSelect');
        sectionSelect.replaceChildren();
        for (const [i, section] of sections.entries()) {
            const properties = section.properties;
            sectionSelect.append(
                new Option(
                    'Section ' +
                        (i + 1) +
                        ' · ' +
                        fmt(properties.width ?? route.width) +
                        ' m' +
                        (route.kind === 'river' ? ' · depth ' + fmt(properties.depth ?? 1) + ' m' : ''),
                    section.id,
                ),
            );
        }
        sectionSelect.value = selectedSectionId ?? '';
        sectionSelect.disabled = locked || !sections.length;
        byId('convertSpline').disabled = locked || route?.properties.spline !== undefined;
        const target = byId('routeLayerSelect');
        target.replaceChildren(new Option('Choose layer…', ''));
        for (const l of history.authoringLayers.layers) {
            const option = new Option(l.name + (l.locked ? ' · locked' : ''), l.id);
            option.disabled = l.locked;
            target.append(option);
        }
        target.value = route?.layerId ?? '';
        target.disabled = locked;
        byId('activeRouteLayer').textContent =
            'Active drawing layer: ' + (activeDefinition()?.name ?? 'none') + (drawingLayer() ? '' : ' · unavailable for drawing');
        const properties = route && selectedSectionId ? sectionProperties(route, selectedSectionId) : {};
        for (const k of ['falloff', 'height', 'density', 'side', 'blocking', 'crown']) {
            const input = byId('profile-' + k);
            input.disabled = locked || !selectedSectionId || (k === 'crown' && route?.kind !== 'road');
            if (k === 'blocking') input.checked = properties[k] ?? false;
            else input.value = properties[k] ?? '';
        }
        byId('routeEnabled').disabled = locked || !canConfigureGeneration(route);
        const forest = route?.kind === 'forest-edge',
            terrain = forest || route?.kind === 'cliff';
        const model = byId('forestModel');
        model.replaceChildren(new Option('Choose verified source placeable…', ''));
        for (const m of forestModels((doc?.areas ?? []).filter(a => a.extensions?.proceduralDetail?.level !== 'overview')))
            model.append(
                new Option(
                    (m.blueprint ?? m.model) +
                        (m.blueprint && m.model ? ' · ' + m.model : '') +
                        (m.appearance === undefined ? '' : ' · row ' + m.appearance) +
                        ' · ' +
                        m.areaId +
                        (m.blueprint ? ' · blueprint; verify native collision' : ' · model only; blueprint mapping required'),
                    m.key,
                ),
            );
        const selectedModel = route?.properties.terrainGeneration?.modelKey ?? '';
        if (selectedModel && ![...model.options].some(o => o.value === selectedModel))
            model.append(new Option('Previously selected model (detail not currently visible)', selectedModel));
        model.value = selectedModel;
        model.disabled = locked || !forest;
        byId('forestSpacing').disabled = locked || !forest;
        byId('forestSpacing').value = route?.properties.terrainGeneration?.spacing ?? 2;
        byId('terrainFilled').disabled = locked || !terrain || ((route?.properties.spline?.anchors.length ?? 0) < 3 && !filledRoute(route));
        byId('terrainFilled').checked = route?.properties.terrainGeneration?.filled === true;
        byId('routeEnabled').checked = route?.enabled ?? false;
        byId('routeWidth').disabled = locked || !selectedSectionId;
        byId('routeWidth').value = properties.width ?? route?.width ?? '';
        byId('routeDepth').disabled = locked || route?.kind !== 'river' || !selectedSectionId;
        byId('routeDepth').value = route?.kind === 'river' ? (properties.depth ?? 1) : '';
        const waterRoute = ['river', 'stream'].includes(route?.kind);
        byId('streamFlowControls').hidden = !waterRoute;
        byId('streamFlow').disabled = locked || !waterRoute;
        byId('streamFlow').value = waterRoute ? (route.properties.flowDirection ?? '') : '';
        byId('streamFlowHint').textContent = locked ? 'Unlock the stream’s layer to set flow.' :
            'Automatic uses the highest point. Override only if you know the downstream direction.';
        const joinSelect = byId('joinRouteSelect');
        const priorJoinSelection = joinSelect.value;
        joinSelect.replaceChildren(new Option('Choose another route…', ''));
        for (const candidate of history.routes) {
            if (candidate.id === selectedRoute) continue;
            const compatible =
                candidate.kind === route?.kind &&
                candidate.layerId === route?.layerId &&
                candidate.enabled === route?.enabled &&
                !history.layer(candidate).locked &&
                !locked;
            const reason = history.layer(candidate).locked
                ? ' · locked'
                : candidate.kind !== route?.kind
                  ? ' · different kind'
                  : candidate.layerId !== route?.layerId
                    ? ' · different layer'
                    : candidate.enabled !== route?.enabled
                      ? ' · different preview state'
                      : '';
            const option = new Option(candidate.id + reason, candidate.id);
            option.disabled = !compatible;
            joinSelect.append(option);
        }
        joinSelect.value = priorJoinSelection !== selectedRoute && history.get(priorJoinSelection) ? priorJoinSelection : '';
        joinSelect.disabled = locked || !route;
        const anchorSelection = routeAnchorSelection(route, selectedControl, locked);
        byId('splitSelectedAnchor').disabled = !anchorSelection.canSplit;
        byId('splitAtPoint').disabled = locked || !route;
        byId('propertyBreakAtPoint').disabled = locked || !route;
        byId('finishRoute').disabled = draft.length < 2 || !drawingLayer();
        byId('undoRoute').disabled = !history.undoStack.length;
        byId('redoRoute').disabled = !history.redoStack.length;
        byId('resetPreview').disabled = !preview && !generationJob;
        byId('topologyState').textContent =
            routeOperationMode === 'split-point'
                ? 'Click near the selected route to split it at that curve position.'
                : routeOperationMode === 'property-break'
                  ? 'Click near the selected route to insert a movable property-break station.'
                  : anchorSelection.selected
                    ? 'Selected anchor ' + (selectedControl.index + 1) + (byId('splitSelectedAnchor').disabled ? '' : ' · ready to split')
                    : 'Source area boundaries do not split routes. Section breaks are attached to stable anchors.';
        byId('routeState').textContent =
            (history.dirty ? 'Unsaved edits' : history.exported ? 'Edits download requested' : 'Original routes') +
            ' · ' +
            (preview
                ? 'Generated preview (not saved)'
                : history.elevationImport
                  ? 'Imported elevation edit (source unchanged)'
                  : 'Original terrain') +
            (draft.length ? ' · ' + draft.length + ' unfinished nodes' : '');
        refreshJoinPreview();
        refreshRegionEditHighlights();
        routeProfilePanel.refresh();
        drawRoutes();
    }

    function cancelGesture() {
        cancelBrush();
        dragNode = null;
        dragRoute = null;
        if (pointer) {
            const id = pointer.id;
            pointer = null;
            map.classList.remove('dragging');
            if (map.hasPointerCapture(id)) map.releasePointerCapture(id);
        }
        if (detailRefreshPending) schedule();
    }

    function resetPreview() {
        previewRequest++;
        cancelGeneration();
        if (!preview) return;
        previewAreas = [];
        doc = displayOriginalTerrain();
        preview = false;
        regionCache = null;
        byId('previewReport').textContent = '';
        if (composite) buildComposite();
        detailStatus();
    }

    function changedRoutes() {
        viability.routesChanged(history?.routes ?? []);
        syncLayers();
        resetPreview();
        if (displayedElevation !== (history?.elevationImport ?? null)) {
            displayedElevation = history?.elevationImport ?? null;
            doc = displayOriginalTerrain();
            regionCache = null;
            if (composite) buildComposite();
            else if (area) {
                const saved = view;
                selectArea(Number(byId('areaSelect').value));
                view = saved;
            }
        }
        refreshRoutes();
        saveRouteDraft();
    }
    function newSplitRouteId(route, index) {
        const token = Array.from(crypto.getRandomValues(new Uint8Array(6)), v => v.toString(16).padStart(2, '0')).join('');
        return route.id.slice(0, 700) + ':split:' + index + ':' + token;
    }
    function performMapTopology(mode, worldXY) {
        const route = history?.get(selectedRoute);
        requireValue(route && !history.layer(route).locked, 'Select a route on an unlocked layer');
        const location = closestSplineLocation(route, worldXY);
        requireValue(location.distance * view.scale <= 18, 'Click within 18 screen pixels of the selected route');
        if (mode === 'split-point') {
            const result = history.split(route.id, { worldXY }, newSplitRouteId(route, location.segmentIndex));
            selectedRoute = route.id;
            selectedControl = null;
            selectedSectionId = routeSections(result.first)[0]?.id ?? null;
            status('Route split at a shape-preserving curve station. New route: ' + result.second.id);
        } else if (mode === 'property-break') {
            const result = history.propertyBreak(route.id, { worldXY });
            const sections = routeSections(result.route);
            selectedSectionId = sections.find(s => s.startAnchorId === result.anchorId)?.id ?? sections.at(-1)?.id ?? null;
            selectedControl = { id: route.id, index: result.anchorIndex, key: 'anchor' };
            status(
                result.created
                    ? 'Property break inserted; its station moves with the route.'
                    : 'A property break already exists at that station.',
            );
        }
        routeOperationMode = null;
        changedRoutes();
    }
    byId('routeSectionSelect').addEventListener('change', event => {
        selectedSectionId = event.target.value || null;
        refreshRoutes();
    });
    byId('joinRouteSelect').addEventListener('change', refreshJoinPreview);
    byId('joinOrientation').addEventListener('change', refreshJoinPreview);
    byId('joinGapMode').addEventListener('change', refreshJoinPreview);
    byId('joinRoutes').addEventListener('click', () => {
        try {
            const otherId = byId('joinRouteSelect').value;
            const [aEnd, bEnd] = byId('joinOrientation').value.split('-');
            const mode = byId('joinGapMode').value;
            history.join(selectedRoute, otherId, { aEnd, bEnd, gapMode: mode });
            selectedControl = null;
            selectedSectionId = routeSections(history.get(selectedRoute))[0]?.id ?? null;
            byId('joinRouteSelect').value = '';
            changedRoutes();
            status('Routes joined as one movable route. Source identities and section properties retained.');
        } catch (error) {
            status('Cannot join routes: ' + error.message, true);
            refreshRoutes();
        }
    });
    byId('splitSelectedAnchor').addEventListener('click', () => {
        try {
            const route = history?.get(selectedRoute);
            requireValue(
                routeAnchorSelection(route, selectedControl, !route || history.layer(route)?.locked).canSplit,
                'Select an interior route anchor on an unlocked layer first',
            );
            const result = history.split(route.id, { anchorIndex: selectedControl.index }, newSplitRouteId(route, selectedControl.index));
            selectedControl = null;
            selectedSectionId = routeSections(result.first)[0]?.id ?? null;
            changedRoutes();
            status('Route split at the selected anchor. New route: ' + result.second.id);
        } catch (error) {
            status('Cannot split route: ' + error.message, true);
        }
    });
    byId('splitAtPoint').addEventListener('click', () => {
        routeOperationMode = routeOperationMode === 'split-point' ? null : 'split-point';
        byId('topologyState').textContent = routeOperationMode
            ? 'Click within 18 screen pixels of the selected route to split it.'
            : 'Map-point split cancelled.';
        map.focus({ preventScroll: true });
        refreshRoutes();
    });
    byId('propertyBreakAtPoint').addEventListener('click', () => {
        routeOperationMode = routeOperationMode === 'property-break' ? null : 'property-break';
        byId('topologyState').textContent = routeOperationMode
            ? 'Click within 18 screen pixels of the selected route to add a property break.'
            : 'Property-break placement cancelled.';
        map.focus({ preventScroll: true });
        refreshRoutes();
    });
    byId('routeLayerSelect').addEventListener('change', event => {
        if (event.target.value) applyLayerEdit({ type: 'assign', collection: 'routes', id: selectedRoute, layerId: event.target.value });
    });
    for (const k of ['falloff', 'height', 'density', 'side', 'blocking', 'crown']) {
        byId('profile-' + k).addEventListener('change', event => {
            try {
                const route = history.get(selectedRoute);
                const patch = {},
                    remove = [];
                if (k === 'blocking') patch[k] = event.target.checked;
                else if (event.target.value === '') remove.push(k);
                else patch[k] = k === 'side' ? event.target.value : event.target.valueAsNumber;
                if (history.setSectionProperties(route.id, selectedSectionId, patch, remove)) changedRoutes();
            } catch (error) {
                status(error.message, true);
                refreshRoutes();
            }
        });
    }
    byId('activeLayerWeight').addEventListener('change', event => {
        const layer = activeDefinition();
        if (layer)
            applyLayerEdit({
                type: 'update',
                id: layer.id,
                patch: { properties: { ...layer.properties, weight: event.target.valueAsNumber } },
            });
        refreshActiveLayer();
    });
    byId('chooseRawReference').addEventListener('click', () => {
        if (history && area && !suiteView) byId('rawReferenceFile').click();
    });
    byId('rawReferenceFile').addEventListener('change', async event => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (!file || !history || !area || suiteView) return;
        discardRawReference('Reading local image…');
        const ticket = rawReferenceTicket;
        const h = history, snapshot = h.snapshot(), areaId = composite ? undefined : area.id;
        const ref = { h, snapshot, areaId };
        try {
            const source = await readLocalReference(file);
            if (ticket !== rawReferenceTicket || !rawReferenceCurrent(ref)) {
                source.bitmap.close();
                if (ticket === rawReferenceTicket) rawStatus('Map changed; choose the image again.');
                return;
            }
            const bounds = composite ? (loadedBounds ?? allBounds) : { west: 0, east: area.width, south: 0, north: area.height };
            const p = fitReference(bounds, source.bitmap.width, source.bitmap.height);
            rawReference = { ...ref, source };
            for (const k of rawReferenceFields) byId('rawReference-' + k).value = p[k];
            byId('rawReferenceInfo').textContent = source.name + ' · ' + source.bitmap.width + ' × ' + source.bitmap.height +
                ' px · ' + (areaId ?? 'Region world metres') + ' · original bytes retained';
            byId('rawReferencePreview').hidden = false;
            rawStatus('');
            byId('rawReference-x').focus();
            schedule();
        } catch (error) {
            if (ticket === rawReferenceTicket) discardRawReference(error.message);
        }
    });
    for (const k of rawReferenceFields) byId('rawReference-' + k).addEventListener('input', () => schedule());
    byId('cancelRawReference').addEventListener('click', () => {
        discardRawReference('Reference preview cancelled.');
        byId('chooseRawReference').focus();
    });
    byId('applyRawReference').addEventListener('click', () => {
        const r = rawReference;
        if (!r) return;
        try {
            requireValue(rawReferenceCurrent(r), 'Map changed; choose the image again.');
            requireValue(!draft.length && !dragNode, 'Finish or cancel the active route before applying a reference.');
            const bundle = localReferenceBundle(regionLayerFrame(r.h.doc), r.h.authoringLayers, r.source, rawPlacement(), r.areaId);
            const plan = planLayerCopy(bundle, regionLayerFrame(r.h.doc), r.h.authoringLayers, r.h.routes);
            const next = prepareRegionalCopy(r.h, plan.op);
            cancelGesture();
            draft = [];
            requireValue(r.h.commit(next.routes, next.state, plan.op.layer.id), 'Reference was not applied.');
            discardRawReference('Reference applied. Original image and terrain unchanged.');
            activeLayer = plan.op.layer.id;
            selectedImage = imageKey(plan.op.images[0]);
            syncLayers();
            refreshRoutes();
            saveRouteDraft();
            byId('chooseRawReference').focus();
        } catch (error) {
            rawStatus(error.message);
        }
    });
    byId('addReferenceLayer').addEventListener('click', () => {
        if (!history) return;
        const name = byId('referenceLayerName').value.trim();
        if (!name) {
            status('Enter a reference layer name', true);
            return;
        }
        const id = 'reference-' + Array.from(crypto.getRandomValues(new Uint8Array(8)), v => v.toString(16).padStart(2, '0')).join('');
        applyLayerEdit({
            type: 'add',
            layer: { id, name, kind: 'reference', order: Math.max(0, ...history.authoringLayers.layers.map(l => l.order)) + 1 },
        });
        if (history.authoringLayers.layers.some(l => l.id === id)) {
            activeLayer = id;
            layerPanel?.refresh();
            refreshActiveLayer();
            refreshImages();
            refreshRoutes();
        }
    });
    byId('useEngineImages').addEventListener('change', event => {
        assetOrigin = event.target.checked && /^https?:/.test(viewerURL) ? viewerOrigin : null;
        imageCache.clear();
        schedule();
    });
    byId('retryReferenceImages').addEventListener('click', () => {
        imageCache.clear();
        schedule();
    });
    byId('referenceImageSelect').addEventListener('change', event => {
        selectedImage = event.target.value;
        refreshImages();
    });
    byId('addReferenceImage').addEventListener('click', () => {
        try {
            const layer = activeDefinition();
            requireValue(layer?.kind === 'reference' && !layer.locked, 'Choose an unlocked reference layer');
            const source = { kind: 'underlay', name: byId('imageSourceName').value.trim() };
            const sourceLayer = byId('imageSourceLayer').value.trim();
            if (sourceLayer) source.layer = sourceLayer;
            // Validate source even when no asset base is currently available.
            referenceImageURL(source, 'https://validation.invalid');
            const areaId = byId('imageArea').value;
            const entry = originalDoc.region.areaIndex.find(e => e.areaId === areaId);
            const id = 'image-' + Array.from(crypto.getRandomValues(new Uint8Array(12)), v => v.toString(16).padStart(2, '0')).join('');
            const image = {
                id,
                layerId: layer.id,
                ...(areaId ? { areaId } : {}),
                source,
                x: entry ? entry.width / 2 : 0,
                y: entry ? entry.height / 2 : 0,
                w: entry?.width ?? 100,
                h: entry?.height ?? 100,
                angle: 0,
            };
            selectedImage = imageKey(image);
            applyLayerEdit({ type: 'putImage', image });
        } catch (error) {
            status(error.message, true);
        }
    });
    byId('removeReferenceImage').addEventListener('click', () => {
        const image = history?.authoringLayers.images.find(i => imageKey(i) === selectedImage);
        if (image) applyLayerEdit({ type: 'removeImage', id: image.id, ...(image.areaId === undefined ? {} : { areaId: image.areaId }) });
    });
    for (const k of ['x', 'y', 'w', 'h', 'angle'])
        byId('image-' + k).addEventListener('change', event => {
            const image = history?.authoringLayers.images.find(i => imageKey(i) === selectedImage);
            if (!image) return;
            applyLayerEdit({ type: 'putImage', image: { ...image, [k]: event.target.valueAsNumber } });
            refreshImages();
        });

    byId('streamFlow').addEventListener('change', event => {
        const route = history?.get(selectedRoute), direction = event.target.value;
        if (!route || history.layer(route)?.locked || !['river','stream'].includes(route.kind)) return;
        if ((route.properties.flowDirection ?? '') === direction) return;
        const properties = {...route.properties};
        if (direction) properties.flowDirection = direction;
        else delete properties.flowDirection;
        try {
            if (history.put({...route, properties})) changedRoutes();
        } catch (error) {
            status(error.message,true);
            refreshRoutes();
        }
    });
    byId('routeEnabled').addEventListener('change', event => {
        const route = history?.get(selectedRoute);
        if (!route) return;
        cancelGesture();
        try {
            const terrain = ['forest-edge', 'cliff'].includes(route.kind);
            const properties =
                terrain && event.target.checked
                    ? { ...route.properties, terrainGeneration: { version: 1, spacing: 2, ...route.properties.terrainGeneration } }
                    : route.properties;
            if (history.put({ ...route, properties, enabled: event.target.checked })) changedRoutes();
        } catch (error) {
            status(error.message, true);
            refreshRoutes();
        }
    });
    for (const [id, field] of [
        ['forestModel', 'modelKey'],
        ['forestSpacing', 'spacing'],
        ['terrainFilled', 'filled'],
    ]) {
        byId(id).addEventListener('change', event => {
            try {
                const route = history?.get(selectedRoute);
                requireValue(route && ['forest-edge', 'cliff'].includes(route.kind), 'Choose a forest or cliff');
                const value =
                    field === 'filled' ? event.target.checked : field === 'spacing' ? event.target.valueAsNumber : event.target.value;
                if (field === 'spacing') requireValue(finite(value) && value >= 0.625 && value <= 20, 'Spacing must be 0.625–20 m');
                if (field === 'filled' && value)
                    requireValue(
                        (route.properties.spline?.anchors.length ?? 0) >= 3 && routeSections(route).length === 1,
                        'Fill requires at least three nodes and a single section',
                    );
                const terrainGeneration = { version: 1, spacing: 2, ...route.properties.terrainGeneration, [field]: value };
                if (history.put({ ...route, properties: { ...route.properties, terrainGeneration } })) changedRoutes();
            } catch (error) {
                status(error.message, true);
                refreshRoutes();
            }
        });
    }
    byId('convertSpline').addEventListener('click', () => {
        try {
            cancelGesture();
            if (history?.convert(selectedRoute)) changedRoutes();
        } catch (error) {
            status('Cannot convert route: ' + error.message, true);
        }
    });
    byId('routeMode').addEventListener('change', event => {
        if(event.isTrusted&&draft.length&&!window.confirm('Discard the unfinished route before changing tools?')){byId('routeMode').value=draftRouteMode;return;}
        if(brushMode)brushToggle(0);
        cancelGesture();
        draft = [];
        routeOperationMode = null;
        if (['roads', 'water'].includes(activeLayer) || !drawingLayer()) {
            if (routeMode() === 'road') activeLayer = 'roads';
            else if (routeMode() === 'river') activeLayer = 'water';
        }
        refreshActiveLayer();
        layerPanel?.refresh();
        refreshImages();
        refreshRoutes();
    });
    byId('routeSelect').addEventListener('change', event => {
        cancelGesture();
        draft = [];
        routeOperationMode = null;
        byId('routeMode').value = 'select';
        selectedRoute = event.target.value || null;
        byId('joinRouteSelect').value = '';
        selectedControl = null;
        selectedSectionId = null;
        refreshRoutes();
    });
    byId('cancelRoute').addEventListener('click', () => {
        cancelGesture();
        draft = [];
        routeOperationMode = null;
        byId('routeMode').value = 'select';
        refreshRoutes();
    });
    byId('finishRoute').addEventListener('click', () => {
        try {
            if (draft.length < 2 || !history || routeMode() === 'select') return;
            const kind = routeMode();
            const layer = drawingLayer();
            requireValue(layer, 'Choose an unlocked active vector/design layer before drawing');
            const id = 'route-' + Array.from(crypto.getRandomValues(new Uint8Array(16)), v => v.toString(16).padStart(2, '0')).join('');
            history.put(
                convertRoute(
                    {
                        id,
                        kind,
                        layerId: layer.id,
                        enabled: ['road', 'river'].includes(kind),
                        width: kind === 'river' ? 6 : 4,
                        geometry: { type: 'LineString', coordinates: draft },
                        properties: kind === 'river' ? { depth: 1 } : {},
                        provenance: { kind: 'viewer-authored', approximation: 'cubic-bezier' },
                    },
                    originalDoc.region,
                ),
            );
            selectedRoute = id;
            selectedControl = null;
            selectedSectionId = null;
            routeOperationMode = null;
            draft = [];
            byId('routeMode').value = 'select';
            changedRoutes();
        } catch (error) {
            status(error.message, true);
        }
    });
    for (const [id, property] of [
        ['routeWidth', 'width'],
        ['routeDepth', 'depth'],
    ])
        byId(id).addEventListener('change', event => {
            try {
                const r = history?.get(selectedRoute);
                if (!r) return;
                const v = event.target.valueAsNumber;
                requireValue(finite(v) && v > 0, 'Enter a positive finite metre value');
                history.setSectionProperties(r.id, selectedSectionId, { [property]: v });
                changedRoutes();
            } catch (error) {
                status(error.message, true);
                refreshRoutes();
            }
        });
    byId('undoRoute').addEventListener('click', () => {
        cancelGesture();
        if (history?.undo()) changedRoutes();
    });
    byId('redoRoute').addEventListener('click', () => {
        cancelGesture();
        if (history?.redo()) changedRoutes();
    });
    byId('exportEdits').addEventListener('click', () => {
        try {
            requireValue(!draft.length && !dragNode, 'Finish or cancel the active route first');
            const edits = history.edits();
            const url = URL.createObjectURL(new Blob([JSON.stringify(edits, null, 2) + '\n'], { type: 'application/json' }));
            const a = element('a');
            a.href = url;
            a.download = edits.regionId.replace(/[^a-zA-Z0-9_-]/g, '_') + '-edits.json';
            document.body.append(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
            history.markExported();
            refreshRoutes();
            status('Edits download requested. Source maps unchanged.');
        } catch (error) {
            status(error.message, true);
        }
    });
    byId('previewRegion').addEventListener('click', async () => {
        cancelGeneration();
        const ticket = ++previewRequest;
        let job = null;
        try {
            requireValue(!draft.length && !dragNode, 'Finish or cancel the active route first');
            const source = originalDoc;
            const edits = history.edits();
            requireValue(
                !edits.elevationImport,
                'Elevation import is a separate terrain pass; remove it before route regeneration. Route definitions are retained.',
            );
            let base = source;
            let generationEdits = edits;
            if (loader) {
                requireValue(loader.baseURL, 'Open the package by same-origin URL before previewing terrain');
                const scope = regionalGenerationScope(source, edits, selectedRoute);
                const current = loader;
                current.pin(scope.ids);
                job = { loader: current };
                generationJob = job;
                byId('resetPreview').disabled = false;
                const details = [];
                let samples = 0;
                for (const id of scope.ids) {
                    if (ticket !== previewRequest) return;
                    status('Loading original detail for preview: ' + id);
                    const a = await current.load(id);
                    if (ticket !== previewRequest) return;
                    samples += a.elevation.values.length;
                    requireValue(samples <= 4000000, 'Selected corridor exceeds 4M base samples');
                    details.push(a);
                }
                base = regionalGenerationSubset(source, edits, scope, details);
                generationEdits = null; // subset already contains validated authoring route and subset source hashes
            } else {
                requireValue(
                    !source.region.areaIndex.some(e => e.availability === 'loaded' && e.placement.z === null),
                    'Preview requires assigned physical datums for loaded areas',
                );
                requireValue(!datumWarnings(source).length, 'Resolve recorded datum disagreements before preview');
            }
            let generator;
            try {
                generator = await import('../procedural/generate.js');
            } catch (error) {
                throw new Error('Preview generator unavailable: ' + error.message);
            }
            requireValue(typeof generator.generateRegion === 'function', 'Preview generator export unavailable');
            if (ticket !== previewRequest) return;
            const result = await generator.generateRegion(base, generationEdits, {});
            if (ticket !== previewRequest) return;
            const next = validateDocument(result.document);
            requireValue(next.region?.id === source.region.id, 'Generated preview region mismatch');
            if (loader && !result.report.affectedAreas.length) {
                resetPreview();
                refreshRoutes();
                byId('previewReport').textContent = metadataText(result.report);
                status(
                    'No preview generated: ' +
                        (result.report.unsupportedFeatures.map(f => f.reason).join(' · ') || 'no affected terrain samples'),
                    true,
                );
                return;
            }
            preview = true;
            if (loader) {
                const affected = new Set(result.report.affectedAreas.map(a => a.areaId));
                previewAreas = next.areas.filter(a => affected.has(a.id));
                detailRefreshPending = true;
                schedule();
            } else {
                doc = next;
                regionCache = null;
                if (composite) buildComposite();
            }
            byId('previewReport').textContent = metadataText(result.report);
            status(
                'Generated preview only; original document unchanged.' +
                    (result.report.unsupportedFeatures.length
                        ? ' Unsupported routes: ' + result.report.unsupportedFeatures.map(f => f.reason).join(' · ')
                        : ''),
                result.report.unsupportedFeatures.length > 0,
            );
        } catch (error) {
            if (ticket === previewRequest) status('Cannot regenerate preview: ' + error.message, true);
        } finally {
            if (job && generationJob === job) {
                cancelGeneration();
                detailRefreshPending = true;
                schedule();
                refreshRoutes();
            }
        }
    });
    byId('resetPreview').addEventListener('click', () => {
        resetPreview();
        refreshRoutes();
    });

    function localPosition(event) {
        const rect = map.getBoundingClientRect();
        return [event.clientX - rect.left, event.clientY - rect.top];
    }

    // Same existing regional edits envelope and validator as file import.
    // This permits local authoring handoffs on the existing service, not external URL access.
    byId('openRegionEditsURL').addEventListener('click',async()=>{
        if(suiteView)return;
        const request=++fileGeneration,source=originalDoc, prior=history;
        const btn=byId('openRegionEditsURL');btn.disabled=true;
        try{
            requireValue(history,'Open the original region before importing edits');
            const raw=byId('regionEditsURL').value.trim();requireValue(raw,'Enter a same-origin draft URL');
            const url=packageURL(raw,viewerOrigin,viewerURL);
            const response=await fetch(url.href,{credentials:'same-origin',redirect:'error'});
            const bytes=await readBounded(response,64*1024*1024);
            if(request!==fileGeneration||source!==originalDoc||prior!==history)return;
            await applyImportedEdits(JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)));
        }catch(e){if(request===fileGeneration)status('Cannot open draft: '+e.message,true)}
        finally{btn.disabled=false}
    });
    async function applyImportedEdits(value) {
        requireValue(history, 'Open the original region before importing edits');
        validateRegionEdits(originalDoc, value);
        if ((history.dirty || draft.length || dragNode) && !window.confirm('Discard unsaved route changes and import edits?')) return;
        const target = history,
            source = originalDoc,
            snapshot = history.snapshot(),
            request = fileGeneration;
        let receipt;
        if (value.elevationImport) {
            status('Verifying saved elevation import against original detail…');
            const current = () =>
                fileGeneration === request &&
                history === target &&
                originalDoc === source &&
                history.routes === snapshot.routes &&
                history.authoringLayers === snapshot.authoringLayers &&
                history.elevationImport === (snapshot.elevationImport ?? null);
            receipt = await reviewElevationImport(source, value.elevationImport, id => readElevationDetail(id, target), {
                current,
                onProgress: (id, i, n) => status('Verifying saved elevation detail ' + i + ' / ' + n + ': ' + id),
            });
            requireValue(current(), 'Regional edits changed during elevation review');
        }
        history.importEdits(value, receipt);
        cancelGesture();
        draft = [];
        selectedRoute = null;
        byId('routeMode').value = 'select';
        changedRoutes();
        saveRouteDraft(true);
        status('Imported matching region edits; original source unchanged.');
    }

    byId('importEdits').addEventListener('click', () => byId('editsFileInput').click());
    byId('editsFileInput').addEventListener('change', async event => {
        if (suiteView) return;
        const file = event.target.files[0];
        event.target.value = '';
        if (!file) return;
        packageRequest?.abort();
        const generation = ++fileGeneration;
        const source = originalDoc;
        const targetHistory = history;
        try {
            const value = await readRegionEditsFile(source, file);
            if (generation !== fileGeneration || history !== targetHistory) return;
            await applyImportedEdits(value);
        } catch (error) {
            if (generation === fileGeneration) status('Cannot import ' + file.name + ': ' + error.message, true);
        }
    });

    byId('fileInput').addEventListener('change', async event => {
        const file = event.target.files[0];
        event.target.value = '';
        if (!file) return;
        packageRequest?.abort();
        const generation = ++fileGeneration;
        try {
            requireValue(file.size <= MAX_FILE_BYTES, 'file exceeds the 64 MiB viewer limit');
            const content = await file.text();
            if (generation !== fileGeneration) return;
            const value = JSON.parse(content);
            if (value?.format === 'finux-region-edits') {
                if (suiteView) throw new Error('Edits cannot be imported into the read-only suite view.');
                await applyImportedEdits(value);
            } else {
                if (
                    (history?.dirty || draft.length || dragNode) &&
                    !window.confirm('Discard unsaved route changes and open another document?')
                )
                    return;
                loadDocument(value, file.name);
            }
        } catch (error) {
            if (generation === fileGeneration) status('Cannot open ' + file.name + ': ' + error.message, true);
        }
    });
    let nativeRequestId=null;
    async function openNativeHere(event){
        if(!embeddedParams||event.currentTarget.hidden)return;
        const url=new URL(event.currentTarget.href);
        if(url.searchParams.get('returnSuite')!=='worldview')return;
        event.preventDefault();if(nativeRequestId)return;
        const requestId=nativeRequestId=crypto.randomUUID(),text=value=>{byId('landscaperSelection').textContent=value;byId('contextAreaStatus').textContent=value};
        text('Opening retained native area in this World Builder window…');
        const reply=await new Promise(resolve=>{
            const receive=e=>{if(e.origin===viewerOrigin&&e.source===window.parent&&e.data?.type==='finux-open-retained-native-result/v1'&&e.data.requestId===requestId)finish(e.data)};
            const timer=setTimeout(()=>finish({opened:false,detail:'Native handoff response unavailable; check the original tool before trying again.'}),30000);
            function finish(v){clearTimeout(timer);window.removeEventListener('message',receive);resolve(v)}
            window.addEventListener('message',receive);window.parent.postMessage({type:'finux-open-retained-native/v1',requestId,url:url.href},viewerOrigin);
        });
        if(nativeRequestId===requestId){nativeRequestId=null;text(reply.detail)}
    }
    byId('openInLandscaper').addEventListener('click',openNativeHere);
    for (const id of ['openEditorHome', 'openInLandscaper']) {
        byId(id).addEventListener('click', event => {
            if (event.currentTarget.target === '_blank') return;
            if ((history?.dirty || draft.length || dragNode) &&
                !window.confirm('Discard unsaved route changes and open Landscaper?')) event.preventDefault();
        });
    }
    byId('openPackage').addEventListener('click', async () => {
        const value = byId('packageURL').value.trim();
        if (!value) return status('Enter a same-origin overview.json URL', true);
        if ((history?.dirty || draft.length) && !window.confirm('Discard unsaved route changes and open another document?')) return;
        packageRequest?.abort();
        const controller = new AbortController();
        packageRequest = controller;
        const generation = ++fileGeneration;
        try {
            status('Opening package overview…');
            if(atlasBindingError)throw atlasBindingError;
            if(atlasBinding&&new URL(value,viewerURL).href!==new URL(atlasBinding.region,viewerURL).href)throw Error('Atlas handoff pins this retained GIS document. Choose another tool session to change source.');
            const result = await openPackage(value, {
                origin: viewerOrigin,
                relativeTo: viewerURL,
                signal: controller.signal,
                ...(atlasBinding?{expectedSha256:atlasBinding.overviewSha256,fetcher:(url,opts)=>fetch(url,{...opts,cache:'no-store'})}:{}),
            });
            if (generation !== fileGeneration) return;
            const selected=atlasBinding?verifyAtlasArea(result.document,atlasBinding):null;
            loadDocument(result.document, result.url, result.url);
            if(selected){byId('focusArea').value=selected.areaId;selectLandscaperArea(selected);zoomRegionArea(selected);}
        } catch (error) {
            if (generation === fileGeneration) status('Cannot open package: ' + error.message, true);
        } finally {
            if (packageRequest === controller) packageRequest = null;
        }
    });
    byId('areaSelect').addEventListener('change', event => {
        cancelDetailNavigation();
        selectArea(Number(event.target.value));
        if (!composite && area && loader) requestDetails([area.id]);
        detailStatus();
    });
    byId('fitRegion').addEventListener('click', zoomOutToRegion);
    byId('focusArea').addEventListener('change', event => {
        const e = doc.region?.areaIndex.find(e => e.areaId === event.target.value);
        selectLandscaperArea(e);
        if (e) zoomRegionArea(e);
    });
    byId('loadDetail').addEventListener('click', () => {
        const id = composite ? byId('focusArea').value : area?.id;
        if (id) requestDetails([id], true);
    });
    byId('fit').addEventListener('click', () => {
        cancelDetailNavigation();
        fit();
    });
    byId('zoomIn').addEventListener('click', () => zoom(viewport.width / 2, viewport.height / 2, 1.5));
    byId('zoomOut').addEventListener('click', () => zoom(viewport.width / 2, viewport.height / 2, 1 / 1.5));
    byId('showGrid').addEventListener('change', schedule);
    byId('showContours').addEventListener('change', () => {
        const visible = byId('showContours').checked;
        byId('contourInterval').disabled = !visible;
        byId('contourIntervalLabel').hidden = !visible;
        schedule();
    });
    byId('contourInterval').addEventListener('change', schedule);
    const showLabels = byId('showLabels');
    const updateLabels = () => svg.classList.toggle('labels-off', !showLabels.checked);
    showLabels.checked = false;
    showLabels.addEventListener('change', updateLabels);
    updateLabels();
    byId('showElevation').addEventListener('change', () => {
        elevationNote();
        schedule();
    });
    map.addEventListener(
        'wheel',
        event => {
            if (!area) return;
            event.preventDefault();
            const [x, y] = localPosition(event);
            const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.height : 1);
            zoom(x, y, Math.exp(-Math.max(-500, Math.min(500, delta)) * 0.002));
        },
        { passive: false },
    );
    map.addEventListener('contextmenu', event => {
        if (!doc?.region) return;
        const entry = composite ? regionAreaAt(event) : doc.region.areaIndex.find(e => e.areaId === area?.id);
        if (!entry) return;
        event.preventDefault();
        byId('focusArea').value = entry.areaId;
        selectLandscaperArea(entry);
        byId('contextAreaName').textContent = entry.name;
        areaActions.setAttribute('aria-label', entry.name + ' area actions');
        contextZoomArea.hidden = !composite;
        const regionScale = allBounds ? fitView({
            width: allBounds.east - allBounds.west, height: allBounds.north - allBounds.south,
        }, viewport.width, viewport.height).scale : view.scale;
        contextZoomOut.hidden = composite && view.scale <= regionScale * 1.05;
        areaActions.hidden = false;
        areaActions.style.left = Math.max(0, Math.min(event.clientX, window.innerWidth - areaActions.offsetWidth)) + 'px';
        areaActions.style.top = Math.max(0, Math.min(event.clientY, window.innerHeight - areaActions.offsetHeight)) + 'px';
        (contextZoomOut.hidden ? contextZoomArea : contextZoomOut).focus({ preventScroll: true });
    });
    contextZoomArea.addEventListener('click', () => {
        const entry = doc?.region?.areaIndex.find(e => e.areaId === selectedRegionArea);
        areaActions.hidden = true;
        if (entry) zoomRegionArea(entry);
        map.focus();
    });
    contextZoomOut.addEventListener('click', () => {
        areaActions.hidden = true;
        zoomOutToRegion();
        map.focus();
    });
    contextOpenArea.addEventListener('click', () => {
        byId('openInLandscaper').click();
        areaActions.hidden = true;
        map.focus();
    });
    document.addEventListener('pointerdown', event => {
        if (!areaActions.contains(event.target)) areaActions.hidden = true;
    });
    areaActions.addEventListener('keydown', event => {
        if (event.key !== 'Escape') return;
        areaActions.hidden = true;
        map.focus();
    });
    let proceduralSideFold, proceduralInspectorFold, proceduralElevationShade, proceduralInspectShade, proceduralIssuesShade, proceduralLayersReveal;
    const paneOpen=p=>p&&!p.hidden&&!p.hasAttribute('data-suite-pane-closed');
    const toggles=new Map();
    function toggleGISPane(id){
        const state=toggles.get(id);
        if(!state)return false;
        return togglePane(state.pane,{focus:false});
    }
    function safeCloseElevation(){if(brushMode){brushToggle(0);byId('toolHint').textContent='Terrain tool returned to Pan / Select. Saved elevation strokes are kept.'}return true;}
    function safeCloseMapTools(){if(draft.length){byId('toolHint').textContent='Finish or Cancel the unfinished route in Map tools before closing or shading it. Draft kept.';return false;}if(routeMode()!=='select'||routeOperationMode){cancelGesture();routeOperationMode=null;byId('routeMode').value='select';refreshRoutes();refreshCommandSurface();byId('toolHint').textContent='Route tool returned to Select. Saved route drafts are kept.'}return true;}
    function bindGISPaneVisibility(id,pane,defaultOpen){
        const button=byId(id),key='finux.gis.paneVisible.v1:'+pane.id;
        let initial=defaultOpen;
        try{const saved=localStorage.getItem(key);if(saved!==null)initial=saved==='true'}catch{}
        if(initial){if(pane.hidden&&id==='uiLayers')proceduralLayersReveal();setPaneClosed(pane,false)}
        else setPaneClosed(pane,true);
        const sync=()=>{
            const open=paneOpen(pane);
            button.setAttribute('aria-pressed',String(open));
            button.setAttribute('aria-expanded',String(open&&!pane.classList.contains('suite-chrome-collapsed')));
            button.setAttribute('aria-controls',pane.id);
            try{localStorage.setItem(key,String(open))}catch{}
        };
        const observer=new MutationObserver(sync);observer.observe(pane,{attributes:true,attributeFilter:['hidden','data-suite-pane-closed','class']});
        window.addEventListener('pagehide',()=>observer.disconnect(),{once:true});
        toggles.set(id,{pane});sync();
    }
    function revealTool(label, fallback) {
        const button = [...byId('dockCommands').querySelectorAll('button')].find(item => item.getAttribute('aria-label') === label);
        if (button && !byId('dockCommands').hidden) {
            button.click();
            if (label === 'Show layers panel') proceduralLayersReveal?.();
        }
        else {
            if(label==='Show layers panel'&&toggles.has('uiLayers'))revealPane(toggles.get('uiLayers').pane,{focus:false});
            if(label==='Show elevation panel'&&toggles.has('uiElevationPane'))revealPane(toggles.get('uiElevationPane').pane,{focus:false});
            if(label==='Show map tools panel'&&toggles.has('uiMapToolsPane'))revealPane(toggles.get('uiMapToolsPane').pane,{focus:false});
            if(fallback===byId('viabilityIssues')&&toggles.has('uiChecks'))revealPane(toggles.get('uiChecks').pane,{focus:false});
            if (label === 'Show layers panel') proceduralLayersReveal?.();
            if (label === 'Show elevation panel') {
                proceduralInspectorFold?.set(false); proceduralElevationShade?.set(false);
            }
            if (label === 'Show map tools panel') {
                proceduralInspectorFold?.set(false); proceduralInspectShade?.set(false);
                if(fallback===byId('viabilityIssues'))proceduralIssuesShade?.set(false);
            }
            fallback?.scrollIntoView({block:'nearest'});
        }
    }

    function commandMode(mode) {
        if (routeMode() !== mode) {
            if (draft.length && !window.confirm('Discard the unfinished route before changing tools?')) return false;
            byId('routeMode').value = mode;
            byId('routeMode').dispatchEvent(new Event('change'));
        }
        if (brushMode) brushToggle(0);
        return true;
    }

    const railViews = new Map();
    const railBindings = Object.freeze({uiSelect:'select',uiRaise:'raise',uiLower:'lower'});
    function refreshRailHint(id, reason = '') {
        const view = railViews.get(id); if (!view) return;
        const tool = railBindings[id];
        const label = tool ? updateRailShortcut(view.hint, tool, bindings) : '';
        if (reason) view.hint.textContent = '';
        view.button.title = reason || view.label + (label ? ' (' + label + ')' : '');
    }
    function setCommandReason(id, reason) {
        const button = byId(id);
        button.setAttribute('aria-disabled', String(Boolean(reason)));
        button.title = reason || '';
        refreshRailHint(id, reason);
    }

    function refreshCommandSurface() {
        const selectedArea = originalDoc?.region?.areaIndex?.find(entry => entry.areaId === selectedRegionArea);
        const region = originalDoc?.region?.name;
        const target = selectedArea?.name || (composite ? 'Regional overview' : area?.name);
        const hasDraft = Boolean(brushHistory.strokes.length || pendingRouteAreas.size || pendingRouteNotice ||
            history?.dirty || history?.elevationImport || draft.length || [...legacyLayers.values()].some(e=>e.removed));
        const saved = draft.length ? 'Unfinished route' : hasDraft
            ? ((brushStorage && routeDraftStorage && legacyStorage) ? 'Draft saved in this browser' : 'Draft in this session only') + ' · not exported to game'
            : 'No pending draft · no native export verified here';
        const field = byId('workspaceSummary');
        const moduleLabel = region ? (linkedWorkspace ? 'Workspace: ' + linkedWorkspace : 'No module linked') : null;
        const summary = [region, target && target !== region ? target : null, moduleLabel, area ? saved : 'No map open']
            .filter(Boolean).join(' · ');
        if (field.value !== summary) field.value = summary;
        if (field.title !== summary) field.title = summary;
        const signed = brushMode ? (brushMode === 1 ? '+' : '−') + (byId('brushLift').value || '?') + ' m / stroke' : '';
        const routeLabel = byId('routeMode').selectedOptions[0]?.textContent;
        byId('activeTool').value = 'Active tool: ' + (brushMode ? (brushMode === 1 ? 'Raise ' : 'Lower ') + signed : routeLabel || 'Select');
        byId('brushSignedLift').value = signed || 'Choose Raise or Lower.';
        for (const [id, pressed] of [['uiSelect', !brushMode && routeMode() === 'select'],
            ['uiRaise', brushMode === 1], ['uiLower', brushMode === -1]])
            { const button = byId(id); button.setAttribute('aria-pressed', String(pressed)); button.classList.toggle('active', pressed); }
        const brushReason = suiteView ? 'Read-only GIS source; choose Regional editor to draft changes.' : !originalDoc?.region ? 'Open a regional map to edit terrain.' : preview || generationJob
            ? 'Reset the generated preview before editing terrain.' : '';
        setCommandReason('uiRaise', brushReason);
        setCommandReason('uiLower', brushReason);
        setCommandReason('uiRoutes', suiteView ? 'Read-only GIS source; choose Regional editor to draft changes.' : !originalDoc?.region ? 'Open a regional map to edit roads and streams.' : '');
        setCommandReason('uiChecks', toggles.has('uiChecks')?'':!originalDoc?.region ? 'Open a regional map to run geometry checks.' : '');
        setCommandReason('uiExport', suiteView ? 'Read-only GIS source; choose Regional editor to export drafts.' : !originalDoc?.region ? 'Open a regional map to see export options.' : '');
    }

    function clearQuickInspection() {
        waterInk.setAttribute('visibility', 'hidden');
        byId('quickInspection').hidden = true;
    }

    function showQuickInspection(name, description, actions = []) {
        const text = byId('selectedSummary');
        text.replaceChildren(element('strong', name), document.createTextNode(' · ' + description));
        const buttons = byId('selectedActions');
        buttons.replaceChildren(...actions.map(([label, handler]) => {
            const button = element('button', label);
            button.type = 'button';
            button.onclick = handler;
            return button;
        }));
        byId('quickInspection').hidden = false;
    }

    function startStreamTrace() {
        if (!composite) zoomOutToRegion();
        if (!commandMode('river')) return;
        revealTool('Show map tools panel', byId('routeTools'));
        byId('routeTools').open = true;
        byId('toolHint').textContent = drawingLayer() ? 'Click points along the intended course, then Finish route. The reference stays unchanged.'
            : 'Select an unlocked vector layer to draw a stream. The reference stays unchanged.';
        map.focus({ preventScroll: true });
    }

    function waterActions() {
        if (!originalDoc?.region) return [];
        return [['Draw a separate stream', startStreamTrace], ['Lower terrain', () => byId('uiLower').click()],
            ['Check map', () => byId('uiChecks').click()]];
    }

    function inspectWater(x, y) {
        const inside = b => x >= b.west && x < b.east && y >= b.south && y < b.north;
        const candidates = composite ? tiles.filter(t => inside(t.bounds)).reverse() :
            x >= 0 && y >= 0 && x < area.width && y < area.height ? [{waters: waterRasters, areaId: area.id}] : [];
        for (const tile of candidates) {
            const layers = [...tile.waters].sort((a, b) => displayLayers.get(b.layerId).order - displayLayers.get(a.layerId).order);
            for (const water of layers) {
                const layer=displayLayers.get(water.layerId);
                if (!waterAlpha(isLegacyWaterRaster(water.source)?legacyVisibilityLayer(layer,tile.areaId):layer)) continue;
                const hit = waterSampleAt(water, x, y);
                if (!hit) continue;
                inspect(null);
                const name = originalDoc?.region?.areaIndex?.find(e => e.areaId === tile.areaId)?.name || area.name;
                const findings=uphillFindings.filter(f=>f.featureId===water.source.id && f.areaIds.includes(tile.areaId));
                const regional=brushPlacement(), wx=hit.x+(regional?.x??0), wy=hit.y+(regional?.y??0);
                const conflicts=findings.some(f=>{
                    const c=f.waterConflict;
                    if(!c) return false;
                    const i=Math.round((wx-c.origin[0])/c.spacing), j=Math.round((wy-c.origin[1])/c.spacing);
                    return c.runs.some(([row,first,last])=>row===j&&i>=first&&i<=last);
                });
                const flow = conflicts ? ' The red section is below the terrain. See Checks for the measured conflict.' :
                    findings.some(f=>f.uphillReaches||f.dividePoint) ? ' Dashed red marks possible uphill flow; an amber dot marks a crest.' :
                    ' See Checks for water/terrain conflicts. Still or ambiguous water is not marked as flowing.';
                const legacy=isLegacyWaterRaster(water.source), actions=waterActions();
                if (legacy && legacyAreaIds.has(tile.areaId)) actions.push(['Manage legacy reference',()=>{
                    const entry=originalDoc.region.areaIndex.find(e=>e.areaId===tile.areaId);
                    if (composite) byId('focusArea').value=entry.areaId;
                    selectLandscaperArea(entry);
                    revealTool('Show layers panel',byId('legacyAreaLayer'));
                    byId('toggleLegacyArea').focus({preventScroll:true});
                }]);
                showQuickInspection(legacy ? 'Imported water' : 'Procedural water preview',
                    name + ' · read-only. ' + flow, actions);
                const d = water.source.spacing;
                for (const [k, v] of [['x', hit.x - d / 2], ['y', -hit.y - d / 2], ['width', d], ['height', d], ['visibility','visible']])
                    waterInk.setAttribute(k, v);
                return true;
            }
        }
        return false;
    }

    function inspectRoute() {
        const route = history?.get(selectedRoute);
        if (!route) return;
        clearQuickInspection();
        const locked = history.layer(route)?.locked;
        const actions = [['Roads / Streams', () => revealTool('Show map tools panel', byId('routeTools'))]];
        if (!locked && !byId('convertSpline').disabled) actions.push(['Make editable spline', () => {
            byId('convertSpline').click(); inspectRoute();
        }]);
        showQuickInspection(routeKindName(route.kind) + ' · ' + route.id, locked ? 'Read-only while its layer is locked.' :
            'Editable course. Drag a selected anchor or use arrow keys on the focused anchor. Undo route restores the last change.', actions);
    }

    for (const [id, handler] of [
        ['uiSelect', () => { if (commandMode('select')) byId('toolHint').textContent = 'Click a feature or focus the map and press Enter to inspect water at the centre.'; }],
        ['uiRaise', () => { if (commandMode('select')) { brushToggle(1); revealTool('Show elevation panel', byId('elevationBrush')); byId('toolHint').textContent = 'Drag to raise terrain. The Elevation panel holds size, falloff, lift and Undo.'; } }],
        ['uiLower', () => { if (commandMode('select')) { brushToggle(-1); revealTool('Show elevation panel', byId('elevationBrush')); byId('toolHint').textContent = 'Drag to lower terrain. The Elevation panel holds size, falloff, lift and Undo.'; } }],
        ['uiRoutes', () => {
            if (!composite) zoomOutToRegion();
            if (brushMode) brushToggle(0);
            revealTool('Show map tools panel', byId('routeTools'));
            byId('routeTools').open = true;
            byId('routeMode').focus({ preventScroll: true });
            byId('toolHint').textContent = 'Select an existing course on the map, or choose Add road spline / Add stream spline.';
        }],
        ['uiChecks', () => {
            if(toggles.has('uiChecks')){toggleGISPane('uiChecks');return;}
            revealTool('Show map tools panel', byId('viabilityIssues'));
            byId('viabilityCheck').click();
            byId('toolHint').textContent = 'See Issues in Map tools. These are map geometry checks, not in-game acceptance.';
        }],
        ['uiExport', () => {
            revealTool('Show map tools panel', byId('exportEdits'));
            if (!composite && doc?.region) zoomOutToRegion();
            byId('routeTools').open = true;
            byId('exportEdits').focus({ preventScroll: true });
            byId('toolHint').textContent = byId('exportLandscaperArea').hidden
                ? 'Drafts: Export edits JSON. For native export, choose an area linked to a saved Landscaper workspace. JSON does not export to the game.'
                : 'Drafts: Export edits JSON. Use Export saved area for the linked Landscaper revision. This does not publish to the game.';
        }],
    ]) byId(id).addEventListener('click', () => {
        if (byId(id).getAttribute('aria-disabled') === 'true') byId('toolHint').textContent = byId(id).title;
        else handler();
    });
    byId('brushLift').addEventListener('input', refreshCommandSurface);

    for (const [id, mode] of [['raiseElevation', 1], ['lowerElevation', -1], ['stopElevation', 0]])
        byId(id).addEventListener('click', () => {if(commandMode('select'))brushToggle(mode);});
    byId('brushFuzz').addEventListener('input', () => {
        const n = byId('brushFuzz').valueAsNumber;
        byId('brushFuzzValue').value = n + (n ? '% · soft edge' : '% · hard edge');
        refreshCommandSurface();
    });
    for (const [id, method] of [['undoElevation', 'undo'], ['redoElevation', 'redo']])
        byId(id).addEventListener('click', () => {
            cancelBrush();
            const target = method === 'undo' ? brushHistory.strokes.at(-1) : brushHistory.back.at(-1);
            if (brushHistory[method]()) {
                resetPreview();
                if (!brushHistory.strokes.length && !composite) buildElevation();
                if (composite && !brushHistory.strokes.length) buildComposite();
                rebuildBrush(true, target.areas);
            }
        });

    function showBrushRing(event) {
        const [x, y] = screenToWorld(view, ...localPosition(event));
        const d = brushPointer?.stroke.diameter ?? byId('brushDiameter').valueAsNumber;
        brushRing.setAttribute('cx', x);
        brushRing.setAttribute('cy', -y);
        brushRing.setAttribute('r', d / 2);
        brushRing.setAttribute('visibility', brushMode && Number.isFinite(d) && d > 0 ? 'visible' : 'hidden');
    }
    map.addEventListener('pointerleave', () => {
        if (!brushPointer) brushRing.setAttribute('visibility', 'hidden');
    });
    map.addEventListener('pointerdown', event => {
        if (!area || pointer || brushPointer || event.button !== 0) return;
        if (brushMode && originalDoc?.region) {
            event.preventDefault();
            map.focus({ preventScroll: true });
            if (preview || generationJob) {
                status('Reset the generated route preview before painting elevation.', true);
                return;
            }
            const stroke = {
                points: [brushPoint(event)], diameter: byId('brushDiameter').valueAsNumber,
                fuzz: byId('brushFuzz').valueAsNumber / 100, delta: brushMode * byId('brushLift').valueAsNumber,
            };
            if (!validStroke(stroke)) {
                status('Set a 0.5–2000 m brush and 0.1–20 m lift.', true);
                return;
            }
            brushPointer = { id: event.pointerId, stroke };
            map.setPointerCapture(event.pointerId);
            showBrushRing(event);
            return;
        }
        const feature = event.target.closest('[data-feature]');
        const route = event.target.closest('[data-route]');
        const operationMode = routeOperationMode;
        const chosen =
            composite && routeMode() === 'select' && !operationMode && route?.getAttribute('data-route') === selectedRoute
                ? history.get(selectedRoute)
                : null;
        const control =
            !suiteView && chosen && !history.layer(chosen).locked && layerAlpha(displayLayers.get(chosen.layerId)) > 0
                ? nearestRouteControl(chosen, screenToWorld(view, ...localPosition(event)), view.scale)
                : null;
        const dragWholeRoute = Boolean(
            !suiteView && chosen &&
                !history.layer(chosen).locked &&
                layerAlpha(displayLayers.get(chosen.layerId)) > 0 &&
                !control &&
                route?.getAttribute('data-route') === chosen.id &&
                !operationMode &&
                routeMode() === 'select',
        );
        if (dragWholeRoute) dragRoute = { id: chosen.id, dx: 0, dy: 0 };
        if (control) {
            dragNode = { id: chosen.id, ...control, xy: null };
            // Suppress the browser's subsequent default focus on the transient SVG node.
            event.preventDefault();
            map.focus({ preventScroll: true });
        }
        pointer = {
            id: event.pointerId,
            x: event.clientX,
            y: event.clientY,
            view,
            moved: false,
            index: feature ? Number(feature.getAttribute('data-feature')) : null,
            routeId: control || dragWholeRoute ? chosen.id : (route?.getAttribute('data-route') ?? null),
            operationMode,
        };
        map.setPointerCapture(event.pointerId);
    });
    map.addEventListener('pointermove', event => {
        if (brushMode) showBrushRing(event);
        if (brushPointer?.id === event.pointerId) {
            const { points, diameter } = brushPointer.stroke;
            const p = brushPoint(event), last = points.at(-1);
            if (Math.hypot(p[0] - last[0], p[1] - last[1]) >= diameter / 16) {
                if (points.length === maxPoints) {
                    cancelBrush();
                    status('Elevation stroke too long; make shorter strokes. Nothing changed.', true);
                } else points.push(p);
            }
            return;
        }
        if (pointer?.id !== event.pointerId) {
            if (composite && !brushMode && routeMode()==='select') routeProfilePanel.mapHover(...screenToWorld(view,...localPosition(event)),view.scale);
            return;
        }
        const dx = event.clientX - pointer.x;
        const dy = event.clientY - pointer.y;
        if (Math.hypot(dx, dy) > 4) pointer.moved = true;
        if (pointer.moved && dragNode) {
            dragNode.xy = screenToWorld(view, ...localPosition(event));
            drawRoutes(dragNode.id);
            return;
        }
        if (pointer.moved && dragRoute) {
            dragRoute.dx = dx / pointer.view.scale;
            dragRoute.dy = -dy / pointer.view.scale;
            drawRoutes(dragRoute.id);
            return;
        }
        if (pointer.moved) {
            map.classList.add('dragging');
            view = { ...pointer.view, x: pointer.view.x + dx, y: pointer.view.y + dy };
            schedule();
        }
    });
    function finishPointer(event, select) {
        if (brushPointer?.id === event.pointerId) {
            const { stroke } = brushPointer;
            cancelBrush();
            if (select) try {
                const last = brushPoint(event);
                if (stroke.points.at(-1).some((value, i) => value !== last[i])) stroke.points.push(last);
                stroke.areas = qualifyElevationStroke(originalDoc, stroke, brushSeams);
                brushHistory.add(stroke);
                rebuildBrush(true, stroke.areas);
                status((stroke.delta > 0 ? 'Raised ' : 'Lowered ') + Math.abs(stroke.delta) +
                    ' m at full strength · ' + stroke.areas.length + ' pending area(s).');
            } catch (err) { status(err.message, true); }
            schedule();
            return;
        }
        if (pointer?.id !== event.pointerId) return;
        if (dragNode) {
            const drag = dragNode;
            dragNode = null;
            if (select && pointer.moved) {
                try {
                    history.move(drag.id, drag.index, screenToWorld(view, ...localPosition(event)), drag.key);
                    selectedControl = { id: drag.id, index: drag.index, key: drag.key };
                    changedRoutes();
                } catch (error) {
                    status(error.message, true);
                }
            } else if (select && !pointer.moved) selectedControl = { id: drag.id, index: drag.index, key: drag.key };
            drawRoutes();
            refreshRoutes();
        } else if (dragRoute) {
            const drag = dragRoute;
            dragRoute = null;
            if (select && pointer.moved) {
                try {
                    drag.dx = (event.clientX - pointer.x) / pointer.view.scale;
                    drag.dy = -(event.clientY - pointer.y) / pointer.view.scale;
                    history.translate(drag.id, drag.dx, drag.dy);
                    changedRoutes();
                } catch (error) {
                    status('Cannot move route: ' + error.message, true);
                }
            }
            drawRoutes();
            refreshRoutes();
        } else if (select && !pointer.moved) {
            if (composite && pointer.operationMode) {
                try {
                    performMapTopology(pointer.operationMode, screenToWorld(view, ...localPosition(event)));
                } catch (error) {
                    routeOperationMode = null;
                    status('Cannot complete route operation: ' + error.message, true);
                    refreshRoutes();
                }
            } else if (composite && routeMode() !== 'select') {
                if (!drawingLayer()) status('Choose an unlocked active vector/design layer before drawing', true);
                else {if(!draft.length)draftRouteMode=routeMode();draft.push(screenToWorld(view, ...localPosition(event)));}
                refreshRoutes();
            } else if (composite && pointer.routeId) {
                selectedRoute = pointer.routeId;
                byId('joinRouteSelect').value = '';
                selectedControl = null;
                selectedSectionId = null;
                refreshRoutes();
                inspectRoute();
            } else {
                if (composite) {
                    selectedRoute = null;
                    selectedControl = null;
                    selectedSectionId = null;
                    refreshRoutes();
                    const entry = regionAreaAt(event);
                    byId('focusArea').value = entry?.areaId ?? '';
                    selectLandscaperArea(entry);
                }
                if (pointer.index !== null || !inspectWater(...screenToWorld(view, ...localPosition(event)))) inspect(pointer.index);
            }
        }
        const panned = pointer.moved && !pointer.routeId;
        pointer = null;
        map.classList.remove('dragging');
        if (map.hasPointerCapture(event.pointerId)) map.releasePointerCapture(event.pointerId);
        if (detailRefreshPending) schedule();
        if (panned && select) scheduleHighDetail();
    }
    map.addEventListener('pointerup', event => finishPointer(event, true));
    map.addEventListener('pointercancel', event => finishPointer(event, false));
    map.addEventListener('lostpointercapture', event => finishPointer(event, false));
    bindRouteDragEscape(
        document,
        () => composite && pointer !== null && (dragNode !== null || dragRoute !== null),
        () => {
            cancelGesture();
            drawRoutes();
        },
    );
    map.addEventListener('keydown', event => {
        if (!area) return;
        if (brushMode && event.key === 'Escape') {
            event.preventDefault();
            brushToggle(0);
            schedule();
            return;
        }
        if (composite && event.key === 'Escape') {
            event.preventDefault();
            cancelGesture();
            routeOperationMode = null;
            draft = [];
            byId('routeMode').value = 'select';
            refreshRoutes();
            return;
        }
        const routeTarget = event.target.closest('[data-route]');
        if (composite && routeTarget && (event.key === 'Enter' || event.key === ' ')) {
            event.preventDefault();
            selectedRoute = routeTarget.getAttribute('data-route');
            refreshRoutes();
            inspectRoute();
            [...routeRoot.children].find(g => g.getAttribute('data-route') === selectedRoute)?.focus();
            return;
        }
        const nodeTarget = event.target.closest('[data-node]');
        const nudge = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[event.key];
        if (!suiteView && composite && routeTarget && nodeTarget && nudge && routeMode() === 'select') {
            event.preventDefault();
            const id = routeTarget.getAttribute('data-route'),
                index = Number(nodeTarget.getAttribute('data-node'));
            const route = history.get(id),
                key = nodeTarget.getAttribute('data-control') ?? 'anchor';
            const p = key === 'anchor' ? routeControls(route)[index] : handlePoint(route.properties.spline.anchors, index, key);
            try {
                history.move(id, index, [p[0] + nudge[0], p[1] + nudge[1]], key);
                changedRoutes();
            } catch (error) {
                status(error.message, true);
            }
            [...routeRoot.children]
                .find(g => g.getAttribute('data-route') === id)
                ?.querySelector('[data-node="' + index + '"][data-control="' + key + '"]')
                ?.focus();
            return;
        }
        if (event.target === map && event.key === 'Enter' && !brushMode && routeMode() === 'select') {
            event.preventDefault();
            if (!inspectWater(...screenToWorld(view, viewport.width / 2, viewport.height / 2)))
                byId('toolHint').textContent = 'No visible water at map centre. Pan with arrows or click water on the map.';
            return;
        }
        const target = event.target.closest('[data-feature]');
        if (target && (event.key === 'Enter' || event.key === ' ')) {
            event.preventDefault();
            inspect(Number(target.getAttribute('data-feature')));
            return;
        }
        const delta = { ArrowLeft: [40, 0], ArrowRight: [-40, 0], ArrowUp: [0, 40], ArrowDown: [0, -40] }[event.key];
        if (delta) {
            event.preventDefault();
            view = { ...view, x: view.x + delta[0], y: view.y + delta[1] };
            schedule();
            scheduleHighDetail();
        }
    });
    elevationPanel = mountRegionalElevationPanel({
        host: byId('routeTools'),
        getContext: () => ({ history, source: originalDoc }),
        readDetail: readElevationDetail,
        onApply: (recipe, receipt) => {
            requireValue(history && !draft.length && !dragNode, 'Finish or cancel the active route first');
            if (history.putElevationImport(recipe, receipt)) changedRoutes();
        },
        onRemove: () => {
            if (history?.putElevationImport(null)) changedRoutes();
        },
        status,
        elevationPixels,
    });
    elevationPanel.refresh();
    if (suiteView && window.parent !== window && !initialRegion) {
        const receive = event => {
            if (event.origin !== viewerOrigin || event.source !== window.parent ||
                event.data?.type !== 'finux-worldview-source/v1') return;
            window.removeEventListener('message', receive);
            if (!event.data.document) return;
            try { loadDocument(event.data.document, 'Current Landscaper area snapshot'); }
            catch (error) { status('Cannot show current area: ' + error.message, true); }
        };
        window.addEventListener('message', receive);
    }
    if(!suiteView) watchDraftExit({label:'Procedural regional draft not exported',dirty:()=>Boolean(draft.length || dragNode || history?.dirty || pendingRouteNotice || pendingRouteAreas.size || brushPending.size || [...legacyLayers.values()].some(e=>e.removed) || !routeDraftStorage || !legacyStorage)});
    new ResizeObserver(resize).observe(map);
    resize();
    // The regional editor and GIS viewer use identical chrome. Mode checks are separate from presentation.
    {
        document.body.classList.add('suite-procedural-editor');
        const sidebar=byId('mapLayers'), rail=document.querySelector('.editor-actions');
        rail.classList.add('suite-tool-rail');
        const names={uiSelect:'select',uiRaise:'raise',uiLower:'lower',uiRoutes:'draw-road',uiChecks:'select',uiElevationPane:'raise',uiMapToolsPane:'draw-road',uiExport:'exportNwn',uiLayers:'layers'};
        for(const b of rail.querySelectorAll('button')){
            const label=b.textContent;
            const caption=label.replace('Terrain: ','').replace('Roads / Streams','Routes').replace('Export…','Export');
            b.setAttribute('aria-label', label);
            const view=railToolButton(names[b.id],caption,null,(icon,id)=>{icon.innerHTML=id==='layers'?'<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round" aria-hidden="true"><path d="M4 17l20-11 20 11-20 11z M4 25l20 11 20-11 M4 33l20 11 20-11"/></svg>':ICONS[id]??ICONS.select},b);
            railViews.set(b.id,{...view,label});
            refreshRailHint(b.id);
        }
        const bindingKey = bindingStorageKey({});
        const refreshRailBindings = () => { bindings.load(store.get(bindingKey)); refreshCommandSurface(); refreshRailHint('uiSelect'); };
        refreshRailBindings();
        window.addEventListener('storage', e => { if (e.key === bindingKey || e.key === null) refreshRailBindings(); });
        // Canonical editor bindings only for implemented GIS commands. Do not intercept
        // text fields, dialogs, native shortcuts or map-local arrow/Enter/Escape gestures.
        document.addEventListener('keydown', e => {
            if (e.defaultPrevented || e.repeat || e.isComposing || document.querySelector('dialog[open]')) return;
            if (!(map.contains(e.target) || rail.contains(e.target) || e.target === document.body)) return;
            const action=bindings.match(e);
            const id=Object.keys(railBindings).find(key => railBindings[key]===action?.tool);
            if (!id || (suiteView && id!=='uiSelect')) return;
            const button=byId(id);
            if (button.getAttribute('aria-disabled')==='true') return;
            e.preventDefault();
            button.click();
        });
        sidebar.prepend(rail);
        const inspect=byId('mapInspect'),hint=byId('toolHint'),quick=byId('quickInspection');
        // Same actual state and handlers; context belongs beside the selected tool.
        inspect.prepend(hint,quick);
        proceduralSideFold=bindChromeCollapse(sidebar,{keep:[rail],label:'sidebar',collapsedClass:'suite-side-collapsed',key:'finux.procedural.sideCollapsed.v1',edgeHost:new URLSearchParams(location.search).get('dockview')==='1'&&innerWidth>850?null:document.querySelector('main'),
            onChange:folded=>{
                document.querySelector('main').classList.toggle('suite-procedural-compact',folded);document.body.classList.toggle('toolbar-condensed',folded);
                const pane=byId('gisLayersPane');
                byId('uiLayers').setAttribute('aria-expanded',String(!pane.hidden&&!pane.classList.contains('suite-chrome-collapsed')));
            }});if(proceduralSideFold.button.parentElement===sidebar)sidebar.prepend(proceduralSideFold.button);
        // The one layer editor is a real pane below the tool rail. Closing or
        // shading changes only presentation; the existing renderer/history
        // and control nodes remain mounted in both normal and dockview layouts.
        const layersPane=byId('gisLayersPane'), layersButton=byId('uiLayers');
        const layersHeading=layersPane.querySelector('.gis-layers-heading');
        const legacyDock=new URLSearchParams(location.search).get('dockview')==='1'&&innerWidth>850;
        if(legacyDock)document.body.append(layersPane);
        const layerShade=bindChromeCollapse(layersPane,{
            keep:[layersHeading],label:'Layers',key:'finux.procedural.layersShaded.v1',
            onChange:folded=>layersButton.setAttribute('aria-expanded',String(!folded&&!layersPane.hidden)),
        });
        layersHeading.insertBefore(layerShade.button,byId('gisLayersClose'));
        proceduralLayersReveal=()=>{
            if(legacyDock)proceduralSideFold?.set(false);
            layersPane.hidden=false;
            layerShade.set(false);
            layersButton.setAttribute('aria-expanded','true');
        };
        layersButton.onclick=()=>{
            if(toggles.has('uiLayers')){toggleGISPane('uiLayers');return;}
            if(!byId('dockCommands').hidden){
                const show=[...byId('dockCommands').querySelectorAll('button')]
                    .find(b=>b.getAttribute('aria-label')==='Show layers panel');
                show?.click();
            }
            proceduralLayersReveal();
            layersHeading.querySelector('.dock-grip, .suite-chrome-toggle')?.focus({preventScroll:true});
            layersPane.scrollIntoView({block:'nearest'});
        };
        byId('gisLayersClose').onclick=()=>{
            layersPane.hidden=true;
            layersButton.setAttribute('aria-expanded','false');
            layersButton.focus({preventScroll:true});
        };
        // Keep the display controls independent of the overall Layers pane.
        // These fieldsets have real state already; windowshade does not mutate it.
        for(const [group,title,key] of [
            [layersPane.querySelector('.compact-area-reference'),'Compact area view','compact'],
            [byId('legacyAreaLayer'),'Legacy map reference','legacy'],
            [layersPane.querySelector('.map-display-layers'),'Terrain display','terrain'],
        ]){
            group.classList.add('gis-layer-subpane');
            const head=group.querySelector('legend');
            const subshade=bindChromeCollapse(group,{keep:[head],label:title,key:'finux.procedural.layers.'+key+'Shaded.v1'});
            group.insertBefore(subshade.button,head.nextSibling);
        }
        const issues=inspect.querySelector('[aria-label="Regional geometry issues"]');
        const shade=(pane,title,key)=>{
            pane.classList.add('suite-procedural-pane');
            const heading=pane.querySelector(':scope > h2');
            const header=document.createElement('div');header.className='pane-heading';
            const label=document.createElement('h3');label.textContent=heading?.textContent||title;
            heading?.remove();header.append(label);pane.prepend(header);
            const control=bindChromeCollapse(pane,{keep:[header],label:title,key});
            header.append(control.button);return control;
        };
        issues.id='gisIssuesPane';
        proceduralIssuesShade=shade(issues,'Issues','finux.procedural.issuesShaded.v1');
        // Native details preserve their programmatic open/close contract for
        // route commands and profile inspection, while sharing the windowshade look.
        for(const detail of inspect.querySelectorAll('details'))detail.classList.add('gis-detail-pane');
        // Dockview already supplies roll-up controls; in the ordinary workspace
        // provide independent shades without changing tool state or DOM handlers.
        if(new URLSearchParams(location.search).get('dockview')!=='1'||innerWidth<=850){
            const tools=byId('mapTools'),elevation=byId('mapElevation');
            const heading=document.createElement('h2');heading.textContent='Map tools';inspect.prepend(heading);
            proceduralElevationShade=shade(elevation,'Elevation','finux.procedural.elevationShaded.v1');
            proceduralInspectShade=shade(inspect,'Map tools','finux.procedural.mapToolsShaded.v1');
            mountGISDockZones(document.querySelector('main'),map,layersPane,elevation,inspect,issues,tools,proceduralLayersReveal,{mapElevation:safeCloseElevation,mapInspect:safeCloseMapTools});
            // Ordinary GIS rail now toggles presentation; editing controls live inside panes.
            for(const id of ['uiRaise','uiLower','uiRoutes'])byId(id).hidden=true;
            const exportOptions=byId('uiExport');exportOptions.textContent='Export options…';exportOptions.setAttribute('aria-label','Export options');byId('exportLandscaperArea').after(exportOptions);
            byId('uiElevationPane').setAttribute('aria-label','Elevation panel');
            // Keep result/status in the toolbar, but make running the check an explicit Issues-pane action.
            const check=byId('viabilityCheck');issues.querySelector('.pane-heading').after(check);
            bindGISPaneVisibility('uiLayers',layersPane,false);
            bindGISPaneVisibility('uiElevationPane',elevation,true);
            bindGISPaneVisibility('uiMapToolsPane',inspect,false);
            bindGISPaneVisibility('uiChecks',issues,false);
            byId('uiElevationPane').onclick=()=>toggleGISPane('uiElevationPane');
            byId('uiMapToolsPane').onclick=()=>toggleGISPane('uiMapToolsPane');

        }
    }
    mountStandaloneGISMenu(document.querySelector('body > header'));
    bindCompactTopbar(document.querySelector("body > header"),{brand:document.querySelector("body > header > h1"),summary:byId("workspaceSummary"),key:"finux.procedural.topCollapsed.v1",toggleAfterSummary:true});
    mountProceduralDock();
    refreshCommandSurface();
    if(atlasBinding||atlasBindingError){byId('packageURL').readOnly=true;byId('openEditorHome').hidden=true;byId('openInLandscaper').hidden=true;byId('pullNativeModuleArea').hidden=true;}
    if (initialRegion) {
        byId('packageURL').value = initialRegion;
        byId('openPackage').click();
    }
}

if (typeof document !== 'undefined' && document.getElementById('map')) mountViewer();
