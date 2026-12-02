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
import { RegionLoader, validateStreaming, openPackage, generationScope, generationSubset } from './region-loader.js';
import { projectProceduralLayers } from './authoring-layers.js';
import { routeSections, sectionProperties, sectionRoute, describeJoin, closestSplineLocation } from '../procedural/route-sections.js';
import { mountLayerPanel } from './layer-panel.js';
import { assetBlob } from './layer-interchange-assets.js';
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
            const colour = elevationColour(grid.values[row * grid.width + col] + datum, range);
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
            a.collection === 'routes' ? a.id === scope.route.id : a.areaId === undefined || scope.ids.includes(a.areaId),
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
    const canvas = byId('heightmap');
    const svg = byId('linework');
    const context = canvas.getContext('2d');
    const world = svgElement('g');
    const grid = svgElement('path', { fill: 'none', stroke: '#536775', 'stroke-opacity': 0.28, 'vector-effect': 'non-scaling-stroke' });
    const outline = svgElement('rect', { fill: 'none', stroke: '#526778', 'stroke-width': 1.5, 'vector-effect': 'non-scaling-stroke' });
    const featureRoot = svgElement('g');
    grid.setAttribute('pointer-events', 'none');
    outline.setAttribute('pointer-events', 'none');
    const regionOutlines = svgElement('g');
    const routeRoot = svgElement('g');
    world.append(grid, outline, regionOutlines, featureRoot, routeRoot);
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
    let view = { x: 0, y: 0, scale: 1 };
    let viewport = { width: 1, height: 1 };
    let frame = null;
    let pointer = null;
    let fileGeneration = 0;
    let originalDoc = null;
    let composite = false;
    let tiles = [];
    let regionalRange = null;
    let history = null;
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
        try {
            cancelGesture();
            draft = [];
            if (!history.layerOperation(op)) return;
            if (!activeDefinition()) activeLayer = 'roads';
            // Only generation-affecting operations invalidate the current preview.
            const presentation =
                op.type === 'update' && Object.keys(op.patch).every(k => ['name', 'order', 'visible', 'locked', 'opacity'].includes(k));
            syncLayers();
            if (!presentation && op.type !== 'putImage' && op.type !== 'removeImage') resetPreview();
            refreshRoutes();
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
                featureRoot.append(group);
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
    let preview = false;
    let previewRequest = 0;
    let loadedBounds = null;
    let allBounds = null;
    let routeHandles = [];
    let dragNode = null;
    let dragRoute = null;
    let regionCache = null;
    let loader = null;
    let detailRefreshPending = false;
    let detailTimer = null;
    let packageRequest = null;
    let generationJob = null;
    let previewAreas = [];
    const routeMode = () => byId('routeMode').value;
    const fitBounds = bounds => {
        if (!bounds) return;
        const next = fitView({ width: bounds.east - bounds.west, height: bounds.north - bounds.south }, viewport.width, viewport.height);
        view = { ...next, x: next.x - bounds.west * next.scale, y: next.y + bounds.south * next.scale };
        schedule();
    };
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
        if (!loader || !detailRefreshPending || pointer) return;
        detailRefreshPending = false;
        const selectedId = area?.features[selected]?.id;
        const index = Number(byId('areaSelect').value);
        doc = loader.display(previewAreas);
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
        const drawTile = (bounds, image, imageBounds, waters) => {
            if (!intersects(bounds, visible)) return;
            const [left, top] = worldToScreen(view, bounds.west, bounds.north);
            context.save();
            context.beginPath();
            context.rect(left, top, (bounds.east - bounds.west) * view.scale, (bounds.north - bounds.south) * view.scale);
            context.clip();
            context.fillStyle = '#fafbfc';
            context.fillRect(0, 0, width, height);
            context.imageSmoothingEnabled = false;
            if (image && byId('showElevation').checked) {
                const base = displayLayers.get('base');
                context.globalAlpha = history && base ? layerAlpha(base) : 1;
                drawCachedGrid(image, imageBounds);
                context.globalAlpha = 1;
            }
            // Water is a separate overlay, visible even when the elevation heat map is hidden.
            for (const water of [...waters].sort((a, b) => displayLayers.get(a.layerId).order - displayLayers.get(b.layerId).order)) {
                const alpha = waterAlpha(displayLayers.get(water.layerId));
                if (alpha === 0) continue;
                context.globalAlpha = alpha;
                drawCachedGrid(water.image, water.bounds);
            }
            context.restore();
        };
        if (composite) {
            for (const tile of tiles) drawTile(tile.bounds, tile.image, tile.imageBounds, tile.waters);
        } else drawTile({ west: 0, south: 0, east: area.width, north: area.height }, raster, rasterBounds, waterRasters);
        drawReferenceImages(visible);
        for (const node of routeHandles) node.setAttribute('r', 6 / view.scale);
        world.setAttribute('transform', 'translate(' + view.x + ' ' + view.y + ') scale(' + view.scale + ')');
        for (const point of pointNodes) {
            point.node.setAttribute('transform', 'translate(' + point.x + ' ' + -point.y + ') scale(' + 1 / view.scale + ')');
        }
        drawGrid();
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
        if (!feature || index === null) {
            selected = null;
            panel.append(element('p', 'Select a feature on the map.', 'small'));
            return;
        }
        featureRoot.querySelector('[data-feature="' + index + '"]')?.classList.add('selected');
        panel.append(element('h2', featureLabel(feature)));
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
        const layer = displayLayers.get(id);
        const alpha = layerAlpha(layer);
        const group = layerNodes.get(id);
        if (group) {
            group.setAttribute('opacity', alpha);
            group.style.display = alpha === 0 ? 'none' : '';
        }
        if (selected !== null && area?.features[selected]?.layerId === id && alpha === 0) inspect(null);
        if (redrawRoutes && composite && history) drawRoutes();
        schedule();
    }

    function buildLayers() {
        const panel = byId('layers');
        layerPanel?.destroy();
        layerPanel = null;
        panel.replaceChildren();
        if (history) {
            layerPanel = mountLayerPanel(panel, {
                getState: () => history.authoringLayers,
                getActive: () => activeLayer,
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
        pointNodes = [];
        for (const layer of displayLayers.values()) {
            const group = svgElement('g');
            layerNodes.set(layer.id, group);
            featureRoot.append(group);
            updateLayer(layer.id, false);
        }
        area.features.forEach((feature, index) => {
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
            layerNodes.get(feature.layerId).append(group);
        });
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
            waterRasters.push({ image, bounds: gridBounds(source), layerId: source.layerId });
        }
    }

    function buildElevation() {
        raster = null;
        rasterBounds = null;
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
        if (composite) {
            byId('elevationNote').textContent =
                (byId('showElevation').checked ? '' : 'Hidden · ') +
                (regionalRange
                    ? 'Shared physical metres (native + recorded datum). Provisional frame; not native acceptance.'
                    : 'No assigned physical elevation.') +
                ' Unknown datums have no heatmap.';
            return;
        }
        const elevation = area?.elevation;
        if (!elevation) return;
        const range = elevationRange(elevation.values);
        byId('elevationNote').textContent =
            (byId('showElevation').checked ? '' : 'Hidden · ') +
            elevation.width +
            ' × ' +
            elevation.height +
            ' samples · ' +
            fmt(elevation.spacing) +
            ' m spacing' +
            (range.min === range.max ? ' · constant elevation' : '');
    }

    function selectArea(index) {
        cancelGesture();
        draft = [];
        routeOperationMode = null;
        selectedControl = null;
        selectedSectionId = null;
        joinPreview = null;
        byId('routeMode').value = 'select';
        if (index === -1 && doc.region) {
            buildComposite();
            fit();
            return;
        }
        composite = false;
        previewRequest++;
        cancelGeneration();
        if (preview) {
            previewAreas = [];
            doc = loader ? loader.display() : originalDoc;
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
        byId('routeTools').hidden = true;
        byId('fitRegion').hidden = true;
        byId('focusLabel').hidden = true;
        inspect(null);
        area = doc.areas[index] ?? null;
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
        const streaming = validateStreaming(validated);
        const nextLoader = streaming ? new RegionLoader(validated, { baseURL, origin: window.location.origin }) : null;
        cancelGesture();
        cancelGeneration();
        cancelDetailNavigation();
        loader?.close();
        loader = nextLoader;
        previewAreas = [];
        detailRefreshPending = false;
        originalDoc = validated;
        doc = validated;
        history = nextHistory;
        activeLayer = 'roads';
        selectedImage = '';
        imageCache.clear();
        byId('imageNotice').hidden = true;
        assetOrigin = baseURL && /^https?:/.test(window.location.protocol) ? window.location.origin : null;
        byId('useEngineImages').checked = !!assetOrigin;
        byId('referenceImages').hidden = !history;
        const scopes = byId('imageArea');
        scopes.replaceChildren(new Option('Region world metres', ''));
        for (const e of doc.region?.areaIndex ?? []) scopes.append(new Option(e.name, e.areaId));
        regionCache = null;
        preview = false;
        previewRequest++;
        selectedRoute = null;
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
        }
        doc.areas.forEach((item, index) => {
            const option = element('option', item.name);
            option.value = String(index);
            select.append(option);
        });
        select.disabled = !doc.region && !doc.areas.length;
        buildLayers();
        selectArea(doc.region ? -1 : 0);
        if (loader) fitBounds(allBounds);
        detailStatus();
        status(
            name +
                ' · ' +
                doc.areas.length +
                ' areas · ' +
                (doc.region ? 'Source read-only; global route edits are separate.' : 'read-only. No adjacency or offsets inferred.'),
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
                loader && !preview && range && finite(range.min) && finite(range.max) && range.min <= range.max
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
                const image = g && p.z !== null && regionalRange ? bitmap(g, elevationPixels(g, regionalRange, p.z)) : null;
                const waters = a.rasters
                    .filter(r => r?.kind === 'water' && r.values !== null)
                    .map(r => ({
                        image: bitmap(r, waterPixels(r)),
                        bounds: translatedGridBounds(r, p),
                        layerId: r.layerId,
                    }))
                    .sort((a, b) => displayLayers.get(a.layerId).order - displayLayers.get(b.layerId).order);
                tiles.push({ bounds: placementBounds(e), image, imageBounds: g ? translatedGridBounds(g, p) : null, waters });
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
                stroke: e.availability === 'unconverted' ? '#82939f' : '#344e60',
                'stroke-width': 1.5,
                'stroke-dasharray': e.availability === 'unconverted' ? '5 4' : 'none',
                'vector-effect': 'non-scaling-stroke',
                'pointer-events': 'none',
            });
            const title = svgElement('title');
            title.textContent = e.name + ' · ' + e.availability + ' · datum ' + (e.placement.z ?? 'unassigned');
            box.append(title);
            regionOutlines.append(box);
        }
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
        const ramp = byId('legendRamp'),
            range = byId('range');
        range.replaceChildren();
        ramp.hidden = !regionalRange;
        if (regionalRange) {
            ramp.style.background =
                'linear-gradient(to right, ' +
                (regionalRange.min === regionalRange.max ? [PALETTE[2], PALETTE[2]] : PALETTE)
                    .map(rgb => 'rgb(' + rgb.join(',') + ')')
                    .join(',') +
                ')';
            range.append(element('span', fmt(regionalRange.min) + ' m'), element('span', fmt(regionalRange.max) + ' m'));
        }
        byId('mapHint').textContent =
            region.name +
            ' · ' +
            tiles.length +
            ' loaded / ' +
            region.areaIndex.length +
            ' indexed · dashed grey = unconverted · ' +
            features.length +
            ' displayed source features' +
            (loader ? ' · overview/detail mix' : '');
        for (const id of ['fit', 'zoomIn', 'zoomOut']) byId(id).disabled = !allBounds;
        byId('fitRegion').hidden = false;
        byId('focusLabel').hidden = false;
        byId('routeTools').hidden = false;
        elevationNote();
        buildFeatures();
        refreshRoutes();
        schedule();
    }

    function drawRoutes() {
        routeRoot.replaceChildren();
        routeHandles = [];
        if (!composite || !history) return;
        const routes = history.routes.filter(r => r.id !== selectedRoute).sort((a, b) => history.layer(a).order - history.layer(b).order);
        const chosen = history.get(selectedRoute);
        if (chosen) routes.push(chosen);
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
            routeRoot.append(group);
        }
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
            (preview ? 'Generated preview (not saved)' : 'Original terrain') +
            (draft.length ? ' · ' + draft.length + ' unfinished nodes' : '');
        refreshJoinPreview();
        drawRoutes();
    }

    function cancelGesture() {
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
        doc = loader ? loader.display() : originalDoc;
        preview = false;
        regionCache = null;
        byId('previewReport').textContent = '';
        if (composite) buildComposite();
        detailStatus();
    }

    function changedRoutes() {
        syncLayers();
        resetPreview();
        refreshRoutes();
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
        assetOrigin = event.target.checked && /^https?:$/.test(window.location.protocol) ? window.location.origin : null;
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
    byId('routeMode').addEventListener('change', () => {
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

    function applyImportedEdits(value) {
        requireValue(history, 'Open the original region before importing edits');
        validateRegionEdits(originalDoc, value);
        if ((history.dirty || draft.length || dragNode) && !window.confirm('Discard unsaved route changes and import edits?')) return;
        history.importEdits(value);
        cancelGesture();
        draft = [];
        selectedRoute = null;
        byId('routeMode').value = 'select';
        changedRoutes();
        status('Imported matching region edits; original source unchanged.');
    }

    byId('importEdits').addEventListener('click', () => byId('editsFileInput').click());
    byId('editsFileInput').addEventListener('change', async event => {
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
            applyImportedEdits(value);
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
                applyImportedEdits(value);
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
            const result = await openPackage(value, {
                origin: window.location.origin,
                relativeTo: window.location.href,
                signal: controller.signal,
            });
            if (generation !== fileGeneration) return;
            loadDocument(result.document, result.url, result.url);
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
    byId('fitRegion').addEventListener('click', () => {
        cancelDetailNavigation();
        fitBounds(allBounds);
    });
    byId('focusArea').addEventListener('change', event => {
        const e = doc.region?.areaIndex.find(e => e.areaId === event.target.value);
        if (e) {
            cancelDetailNavigation();
            fitBounds(placementBounds(e));
            requestDetails(e.availability === 'loaded' ? [e.areaId] : []);
            byId('mapHint').textContent = e.name + ' · ' + e.availability + ' · datum ' + (e.placement.z ?? 'unassigned');
        }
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
    map.addEventListener('pointerdown', event => {
        if (!area || pointer || event.button !== 0) return;
        const feature = event.target.closest('[data-feature]');
        const route = event.target.closest('[data-route]');
        const operationMode = routeOperationMode;
        const chosen =
            composite && routeMode() === 'select' && !operationMode && route?.getAttribute('data-route') === selectedRoute
                ? history.get(selectedRoute)
                : null;
        const control =
            chosen && !history.layer(chosen).locked && layerAlpha(displayLayers.get(chosen.layerId)) > 0
                ? nearestRouteControl(chosen, screenToWorld(view, ...localPosition(event)), view.scale)
                : null;
        const dragWholeRoute = Boolean(
            chosen &&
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
        if (pointer?.id !== event.pointerId) return;
        const dx = event.clientX - pointer.x;
        const dy = event.clientY - pointer.y;
        if (Math.hypot(dx, dy) > 4) pointer.moved = true;
        if (pointer.moved && dragNode) {
            dragNode.xy = screenToWorld(view, ...localPosition(event));
            drawRoutes();
            return;
        }
        if (pointer.moved && dragRoute) {
            dragRoute.dx = dx / pointer.view.scale;
            dragRoute.dy = -dy / pointer.view.scale;
            drawRoutes();
            return;
        }
        if (pointer.moved) {
            map.classList.add('dragging');
            view = { ...pointer.view, x: pointer.view.x + dx, y: pointer.view.y + dy };
            schedule();
        }
    });
    function finishPointer(event, select) {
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
                else draft.push(screenToWorld(view, ...localPosition(event)));
                refreshRoutes();
            } else if (composite && pointer.routeId) {
                selectedRoute = pointer.routeId;
                byId('joinRouteSelect').value = '';
                selectedControl = null;
                selectedSectionId = null;
                refreshRoutes();
            } else {
                if (composite) {
                    selectedRoute = null;
                    selectedControl = null;
                    selectedSectionId = null;
                    refreshRoutes();
                }
                inspect(pointer.index);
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
            [...routeRoot.children].find(g => g.getAttribute('data-route') === selectedRoute)?.focus();
            return;
        }
        const nodeTarget = event.target.closest('[data-node]');
        const nudge = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[event.key];
        if (composite && routeTarget && nodeTarget && nudge && routeMode() === 'select') {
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
    new ResizeObserver(resize).observe(map);
    resize();
}

if (typeof document !== 'undefined' && document.getElementById('map')) mountViewer();
