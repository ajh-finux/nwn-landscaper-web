// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

// Read-only interchange for saved Landscaper areas. No editor or engine dependency.
import { createAuthoringLayers, projectProceduralLayers, validateAuthoringLayers } from '../js/authoring-layers.js';
import * as dm from '../js/dmath.js';

const LIMIT = 1048576;

function requireThat(ok, message) {
    if (!ok) throw new Error(message);
}

function object(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function label(v) {
    return typeof v === 'string' && v.trim().length > 0 && v.length <= 1024;
}

function unit(v) {
    return Number.isFinite(v) && v >= 0 && v <= 1;
}

function list(v, name) {
    requireThat(Array.isArray(v) && v.length <= LIMIT, `${name}: expected bounded array`);
    return v;
}

function unique(items, name) {
    const ids = new Set();
    for (const item of items) {
        requireThat(object(item) && label(item.id) && !ids.has(item.id), `${name}: invalid or duplicate ID`);
        ids.add(item.id);
    }
    return ids;
}

function finiteJSON(value) {
    let count = 0;
    const seen = new Set();
    function visit(v, depth) {
        requireThat(depth <= 64 && ++count <= 16000000, 'JSON exceeds depth or size limit');
        if (v === null || typeof v === 'string' || typeof v === 'boolean') return;
        if (typeof v === 'number') {
            requireThat(Number.isFinite(v), 'JSON contains non-finite number');
            return;
        }
        requireThat(typeof v === 'object' && !seen.has(v), 'Expected acyclic JSON data');
        requireThat(
            Array.isArray(v) || Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null,
            'Expected plain JSON object',
        );
        seen.add(v);
        for (const k of Object.keys(v)) visit(v[k], depth + 1);
        seen.delete(v);
    }
    visit(value, 0);
}

function point(p) {
    return Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
}

function geometry(g) {
    requireThat(object(g), 'Feature geometry missing');
    const c = g.coordinates;
    if (g.type === 'Point') requireThat(point(c), 'Invalid Point');
    else if (g.type === 'LineString') requireThat(Array.isArray(c) && c.length >= 2 && c.every(point), 'Invalid LineString');
    else if (g.type === 'Polygon') {
        requireThat(Array.isArray(c) && c.length > 0, 'Invalid Polygon');
        for (const ring of c)
            requireThat(
                Array.isArray(ring) &&
                    ring.length >= 4 &&
                    ring.every(point) &&
                    ring[0][0] === ring.at(-1)[0] &&
                    ring[0][1] === ring.at(-1)[1],
                'Invalid Polygon ring',
            );
    } else throw new Error('Unknown geometry type');
}

function grid(g, name, nullable) {
    requireThat(
        object(g) &&
            Number.isSafeInteger(g.width) &&
            g.width > 0 &&
            Number.isSafeInteger(g.height) &&
            g.height > 0 &&
            g.width * g.height <= LIMIT &&
            Number.isFinite(g.spacing) &&
            g.spacing > 0 &&
            point(g.origin),
        `${name}: invalid grid dimensions, spacing or origin`,
    );
    requireThat(Array.isArray(g.values) && g.values.length === g.width * g.height, `${name}: invalid grid length`);
    for (const v of g.values) requireThat(Number.isFinite(v) || (nullable && v === null), `${name}: invalid sample`);
}

export function effectiveLayerOpacity(layer) {
    return layer.visible ? layer.opacity * layer.weight : 0;
}

export function initialLayers() {
    return [
        ['base', 'Base terrain', 'base'],
        ['water', 'Water', 'overlay'],
        ['roads', 'Roads and paint curves', 'overlay'],
        ['objects', 'Objects and things', 'overlay'],
        ['spring', 'Spring', 'seasonal'],
        ['summer', 'Summer', 'seasonal'],
        ['autumn', 'Autumn', 'seasonal'],
        ['winter', 'Winter', 'seasonal'],
    ].map(([id, name, role], order) => ({
        id,
        name,
        role,
        order,
        visible: true,
        locked: role === 'base',
        opacity: 1,
        weight: role === 'seasonal' ? 0 : 1,
    }));
}

// Adopt legacy compatibility definitions without treating the old, untouched
// defaults as an explicit rename or lock of the new canonical defaults.
export function canonicalLayersForDocument(doc) {
    if (doc.authoringLayers !== undefined) return createAuthoringLayers(doc.authoringLayers);
    const defaults = initialLayers();
    const legacy = doc.layers.filter(l => {
        const initial = defaults.find(d => d.id === l.id);
        return (
            !initial ||
            initial.role === 'seasonal' ||
            Object.keys(l).length !== Object.keys(initial).length ||
            Object.keys(initial).some(k => initial[k] !== l[k])
        );
    });
    return createAuthoringLayers(undefined, { proceduralLayers: legacy });
}

export function validateDocument(doc) {
    finiteJSON(doc);
    requireThat(
        object(doc) &&
            doc.format === 'finux-procedural-map' &&
            doc.version === 1 &&
            doc.units === 'm' &&
            doc.axes?.x === 'east' &&
            doc.axes?.y === 'north' &&
            doc.axes?.origin === 'southwest',
        'Invalid procedural map header',
    );
    if (doc.authoringLayers !== undefined) {
        validateAuthoringLayers(doc.authoringLayers);
        const expected = projectProceduralLayers(doc.authoringLayers);
        requireThat(
            Array.isArray(doc.layers) &&
                doc.layers.length === expected.length &&
                expected.every(l => {
                    const actual = doc.layers.find(x => x.id === l.id);
                    return actual && Object.keys(l).every(k => actual[k] === l[k]);
                }),
            'Canonical authoring layers and procedural projection disagree',
        );
    }
    const layers = list(doc.layers, 'layers');
    const layerIds = unique(layers, 'layers');
    for (const l of layers) {
        requireThat(
            label(l.name) &&
                ['base', 'overlay', 'seasonal'].includes(l.role) &&
                Number.isSafeInteger(l.order) &&
                typeof l.visible === 'boolean' &&
                typeof l.locked === 'boolean' &&
                unit(l.opacity) &&
                unit(l.weight) &&
                !Object.hasOwn(l, 'parentId'),
            `Layer ${l.id}: invalid fields (hierarchy unsupported)`,
        );
    }
    requireThat(layers.filter(l => l.role === 'base').length === 1, 'Expected exactly one base layer');
    const areas = list(doc.areas, 'areas');
    unique(areas, 'areas');
    requireThat(areas.length > 0, 'No areas');
    for (const a of areas) {
        requireThat(
            label(a.name) &&
                Number.isFinite(a.width) &&
                a.width > 0 &&
                Number.isFinite(a.height) &&
                a.height > 0 &&
                object(a.source) &&
                label(a.source.kind) &&
                label(a.source.path) &&
                /^[a-f0-9]{64}$/.test(a.source.sha256) &&
                object(a.extensions),
            `Area ${a.id}: invalid metadata`,
        );
        grid(a.elevation, 'elevation', false);
        requireThat(
            a.elevation.origin[0] === 0 &&
                a.elevation.origin[1] === 0 &&
                (a.elevation.width - 1) * a.elevation.spacing === a.width &&
                (a.elevation.height - 1) * a.elevation.spacing === a.height,
            'Elevation does not span area dimensions',
        );
        const features = list(a.features, 'features');
        const rasters = list(a.rasters, 'rasters');
        unique([...features, ...rasters], 'area records');
        for (const f of features) {
            requireThat(
                layerIds.has(f.layerId) && label(f.kind) && object(f.properties) && object(f.provenance),
                `Feature ${f.id}: invalid metadata or layer reference`,
            );
            geometry(f.geometry);
        }
        for (const r of rasters) {
            requireThat(layerIds.has(r.layerId) && label(r.kind), `Raster ${r.id}: invalid metadata or layer reference`);
            grid(r, r.id, true);
        }
    }
    requireThat(
        list(doc.warnings, 'warnings').every(w => typeof w === 'string'),
        'Invalid warnings',
    );
    return doc;
}

function decode(text, count, bytesPerSample, name) {
    const size = count * bytesPerSample;
    requireThat(typeof text === 'string' && text.length === Math.ceil(size / 3) * 4, `${name}: invalid packed grid length`);
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    const padding = (3 - (size % 3)) % 3;
    const out = new Uint8Array(size);
    let offset = 0;
    for (let i = 0; i < text.length; i += 4) {
        let bits = 0;
        for (let j = 0; j < 4; j++) {
            const p = i + j;
            const n = alphabet.indexOf(text[p]);
            if (p >= text.length - padding) {
                requireThat(text[p] === '=', `${name}: invalid base64 padding`);
                bits <<= 6;
            } else {
                requireThat(n >= 0, `${name}: invalid base64 character`);
                bits = (bits << 6) | n;
            }
        }
        if (offset < size) out[offset++] = bits >>> 16;
        if (offset < size) out[offset++] = bits >>> 8;
        if (offset < size) out[offset++] = bits;
        if (i + 4 === text.length) requireThat((bits & ((1 << (padding * 8)) - 1)) === 0, `${name}: noncanonical base64 padding`);
    }
    return out;
}

function floodSurface(heights, chasm, bodies, nx, ny) {
    // Same four-connected flood as Area.flood; do not generate the exterior band.
    const count = nx * ny;
    requireThat(bodies.length <= 65535, 'Too many water bodies');
    const seen = new Uint32Array(count);
    let generation = 0;
    let work = 0;
    const surface = new Float32Array(count).fill(NaN);
    for (const b of bodies) {
        requireThat(
            object(b) &&
                Number.isInteger(b.i) &&
                Number.isInteger(b.j) &&
                b.i >= 0 &&
                b.i < nx &&
                b.j >= 0 &&
                b.j < ny &&
                Number.isFinite(b.level) &&
                Number.isFinite(Math.fround(b.level)),
            'Invalid water body',
        );
        const bounds = b.bounds ?? [0, 0, nx - 1, ny - 1];
        requireThat(Array.isArray(bounds) && bounds.length === 4 && bounds.every(Number.isInteger), 'Invalid water bounds');
        const [i0, j0, i1, j1] = bounds;
        requireThat(i0 >= 0 && j0 >= 0 && i1 < nx && j1 < ny && i0 <= i1 && j0 <= j1, 'Water bounds outside grid');
        generation++;
        const stack = [b.j * nx + b.i];
        while (stack.length) {
            const k = stack.pop();
            if (seen[k] === generation) continue;
            seen[k] = generation;
            requireThat(++work <= 32000000, 'Water flood exceeds work limit');
            const x = k % nx;
            const y = Math.floor(k / nx);
            if (heights[k] >= b.level || chasm?.[k] || x < i0 || x > i1 || y < j0 || y > j1) continue;
            if (!(surface[k] >= b.level)) surface[k] = b.level;
            if (x > 0) stack.push(k - 1);
            if (x + 1 < nx) stack.push(k + 1);
            if (y > 0) stack.push(k - nx);
            if (y + 1 < ny) stack.push(k + nx);
        }
    }
    return Array.from(surface, v => (Number.isFinite(v) ? v : null));
}

function curveLine(curve, width, height) {
    // The editor's centripetal Catmull-Rom automatic handles and explicit offset handles.
    // Keep the original record: this polyline is for display, not ownership or regeneration.
    const anchors = list(curve.anchors, 'curve anchors');
    const closed = curve.closed === true || curve.fill === true;
    requireThat(anchors.length >= (closed ? 3 : 2) && anchors.length <= (closed ? 128 : 48), 'Invalid curve anchor count');
    for (const p of anchors) {
        requireThat(
            object(p) && Number.isFinite(p.x) && Number.isFinite(p.y) && p.x >= 0 && p.x <= width && p.y >= 0 && p.y <= height,
            'Invalid curve anchor',
        );
        for (const key of ['incoming', 'outgoing']) {
            const h = p[key];
            requireThat(
                h == null ||
                    (object(h) && Number.isFinite(h.x) && Number.isFinite(h.y) && Math.abs(h.x) <= width && Math.abs(h.y) <= height),
                'Invalid curve handle',
            );
        }
    }
    const n = anchors.length;
    function handle(i, key) {
        const p = anchors[i];
        const prev = anchors[closed ? (i + n - 1) % n : Math.max(0, i - 1)];
        const next = anchors[closed ? (i + 1) % n : Math.min(i + 1, n - 1)];
        const a = Math.sqrt(Math.hypot(p.x - prev.x, p.y - prev.y));
        const b = Math.sqrt(Math.hypot(next.x - p.x, next.y - p.y));
        const s = a ? (b ? b / (a * (a + b)) : 1 / a) : 0;
        const t = b ? (a ? a / (b * (a + b)) : 1 / b) : 0;
        const d = key === 'incoming' ? -a / 3 : b / 3;
        return ['x', 'y'].map(k => p[k] + (p[key]?.[k] ?? ((p[k] - prev[k]) * s + (next[k] - p[k]) * t) * d));
    }
    const coords = [[anchors[0].x, anchors[0].y]];
    for (let i = 0; i < n - (closed ? 0 : 1); i++) {
        const j = (i + 1) % n;
        const p = [anchors[i].x, anchors[i].y];
        const q = handle(i, 'outgoing');
        const r = handle(j, 'incoming');
        const s = [anchors[j].x, anchors[j].y];
        const dist = (u, v) => Math.hypot(u[0] - v[0], u[1] - v[1]);
        const steps = Math.max(1, Math.ceil((3 * Math.max(dist(p, q), dist(q, r), dist(r, s))) / 0.625));
        requireThat(coords.length + steps <= 16384, 'Curve display exceeds sample limit');
        for (let k = 1; k <= steps; k++) {
            const t = k / steps;
            const u = 1 - t;
            const v = p.map((x, axis) => u ** 3 * x + 3 * u * u * t * q[axis] + 3 * u * t * t * r[axis] + t ** 3 * s[axis]);
            const explicitDesign = curve.authoringOnly === true || curve.featureKind !== undefined;
            coords.push(closed || explicitDesign ? v : [Math.max(0, Math.min(width, v[0])), Math.max(0, Math.min(height, v[1]))]);
        }
    }
    return coords;
}

// The modern Draw editor stores typed native records in curves[], not
// paintCurves[]. Its absolute anchor coordinates and in/out offset handles
// differ from legacy paint's incoming/outgoing names. Match roads.js
// handlesOf/piece/curvePath at 0.25m sampling without importing the editor.
// This adapter describes source linework, never owns terrain or water.
function nativeDrawLine(anchors) {
    requireThat(Array.isArray(anchors) && anchors.length >= 2 && anchors.length <= 64, 'Invalid native Draw anchor count');
    for (const p of anchors) {
        requireThat(object(p) && Number.isFinite(p.x) && Number.isFinite(p.y), 'Invalid native Draw anchor');
        for (const h of ['in', 'out'])
            requireThat(p[h] == null || (object(p[h]) && Number.isFinite(p[h].x) && Number.isFinite(p[h].y)), 'Invalid native Draw handle');
    }
    function handle(k, h) {
        const p = anchors[k], prev = anchors[Math.max(0, k-1)], next = anchors[Math.min(anchors.length-1, k+1)];
        const a = Math.sqrt(dm.hypot(p.x-prev.x,p.y-prev.y)), b = Math.sqrt(dm.hypot(next.x-p.x,next.y-p.y));
        let tx=0,ty=0;
        if (a) { const s=b ? b/(a*(a+b)) : 1/a; tx+=(p.x-prev.x)*s; ty+=(p.y-prev.y)*s; }
        if (b) { const s=a ? a/(b*(a+b)) : 1/b; tx+=(next.x-p.x)*s; ty+=(next.y-p.y)*s; }
        const scale=h==='in' ? -a/3 : b/3;
        return p[h] ? {x:p.x+p[h].x,y:p.y+p[h].y} : {x:p.x+tx*scale,y:p.y+ty*scale};
    }
    const coords=[[anchors[0].x,anchors[0].y]];
    let length=0;
    for (let k=0;k+1<anchors.length;k++) {
        const p0=anchors[k],p1=handle(k,'out'),p2=handle(k+1,'in'),p3=anchors[k+1];
        const reach=dm.hypot(p1.x-p0.x,p1.y-p0.y)+dm.hypot(p2.x-p1.x,p2.y-p1.y)+dm.hypot(p3.x-p2.x,p3.y-p2.y);
        const n=Math.max(1,Math.ceil(reach/0.25));
        requireThat(Number.isSafeInteger(n) && coords.length+n<=16384,'Native Draw display exceeds sample limit');
        for(let i=1;i<=n;i++) {
            const t=i/n,u=1-t,a=u*u*u,b=3*u*u*t,c=3*u*t*t,d=t*t*t;
            const point=[a*p0.x+b*p1.x+c*p2.x+d*p3.x,a*p0.y+b*p1.y+c*p2.y+d*p3.y];
            requireThat(point.every(Number.isFinite),'Non-finite native Draw sample');
            const prev=coords.at(-1); length+=dm.hypot(point[0]-prev[0],point[1]-prev[1]); coords.push(point);
        }
    }
    requireThat(Number.isFinite(length) && length>0,'Native Draw stream has no line length');
    return coords;
}
const nativeStreamLine = c => object(c) && c.featureKind === 'stream' && c.shape == null && c.closed !== true && c.fill !== true && c.authoringOnly !== true;
const savedPositive = n => Number.isFinite(n) && n>0;
// Only an exact, explicit typed, same-ID and same-anchor/profile duplicate
// is coalesced. Separate collections may coincidentally reuse IDs. Never
// absorb untyped paint, an authoring-only proposal, or an ambiguous match.
function sameNativePaint(c,p) {
    if (!object(p) || !['stream','river'].includes(p.featureKind) || p.id !== c.id || p.shape != null || p.closed === true || p.fill === true || p.authoringOnly === true) return false;
    const width=p.width ?? (savedPositive(p.radius) ? 2*p.radius : undefined);
    if (!savedPositive(c.width) || !savedPositive(c.depth) || width!==c.width || p.depth!==c.depth || (p.level??null)!==(c.level??null)) return false;
    if (!Array.isArray(p.anchors) || p.anchors.length!==c.anchors.length) return false;
    const samePoint=(a,b)=>a==null && b==null || object(a) && object(b) && a.x===b.x && a.y===b.y;
    return c.anchors.every((a,i)=>{const b=p.anchors[i]; return samePoint(a,b) && samePoint(a.in,b?.incoming) && samePoint(a.out,b?.outgoing) && a.section==null && b?.section==null;});
}

export function convertArea(input, options) {
    finiteJSON(input);
    requireThat(object(input) && label(input.name), 'Area: missing name');
    requireThat(object(options) && label(options.path) && /^[a-f0-9]{64}$/.test(options.sha256), 'Source path and SHA-256 required');
    const tilesY = input.tilesY ?? input.tiles;
    requireThat(
        Number.isSafeInteger(input.tiles) && input.tiles > 0 && Number.isSafeInteger(tilesY) && tilesY > 0,
        'Area: invalid tile dimensions',
    );
    const nx = input.tiles * 16 + 1;
    const ny = tilesY * 16 + 1;
    const count = nx * ny;
    requireThat(count <= LIMIT, 'Area: grid exceeds sample limit');
    const width = input.tiles * 10;
    const height = tilesY * 10;
    const bytes = decode(input.heights, count, 4, 'heights');
    const view = new DataView(bytes.buffer);
    const heights = Array.from({ length: count }, (_, k) => view.getFloat32(k * 4, true));
    requireThat(heights.every(Number.isFinite), 'heights: non-finite sample');
    const layout = { width: nx, height: ny, spacing: 0.625, origin: [0, 0] };
    const warnings = [];
    const defaults = initialLayers();
    let layers = [...list(options.layers ?? defaults, 'layers')];
    const layerIds = unique(layers, 'layers');
    requireThat(
        layers.some(l => l.id === 'base' && l.role === 'base'),
        'Conversion requires base layer ID "base"',
    );
    // Fill in missing converter overlays without changing caller layers.
    for (const l of defaults.filter(l => l.role === 'overlay')) {
        if (layerIds.has(l.id)) {
            requireThat(layers.find(existing => existing.id === l.id).role === 'overlay', `Layer ${l.id}: expected overlay role`);
        } else {
            layers.push(l);
        }
    }
    // An untouched legacy source keeps its exact existing compatibility
    // layer array. New canonical metadata or classified design curves opt in
    // to the synchronized projection; editors can adopt old docs explicitly.
    const hasCanonical =
        input.authoringLayers !== undefined ||
        (Array.isArray(input.paintCurves) && input.paintCurves.some(c => c?.featureKind !== undefined || c?.authoringOnly !== undefined));
    const authoringLayers = hasCanonical
        ? createAuthoringLayers(input.authoringLayers, {
              proceduralLayers:
                  options.layers == null && input.authoringLayers === undefined ? defaults.filter(l => l.role === 'seasonal') : layers,
          })
        : undefined;
    if (authoringLayers) layers = projectProceduralLayers(authoringLayers);
    const assignments = new Map(
        (authoringLayers?.assignments ?? []).map(a => [JSON.stringify([a.collection, a.id, a.areaId ?? null]), a.layerId]),
    );
    function membership(collection, id, fallback) {
        return (
            assignments.get(JSON.stringify([collection, id, input.name])) ??
            assignments.get(JSON.stringify([collection, id, null])) ??
            fallback
        );
    }
    const features = [];
    const rasters = [];
    const unknownRecords = [];
    const placementIds = new Set();
    const thingKinds = new Set(['creature', 'waypoint', 'trigger', 'sound', 'encounter', 'store', 'item', 'door', 'placeable']);
    const raster = (id, kind, values, layerId = 'base') => rasters.push({ id, layerId, kind, ...layout, values });
    const palette = input.palette ?? ['grassMedium'];
    requireThat(Array.isArray(palette) && palette.length > 0 && palette.length <= 256 && palette.every(label), 'Invalid palette');
    if (input.materials == null) warnings.push('No saved material grid; default material indices are used by the editor');
    const materials = input.materials == null ? new Uint8Array(count) : decode(input.materials, count, 1, 'materials');
    requireThat(
        materials.every(v => v < palette.length),
        'materials: palette index out of range',
    );
    raster('materials', 'material', Array.from(materials));
    warnings.push('Material indices and blend are raster evidence only; painted road or stream intent is not inferred');
    if (input.blend != null) {
        const blend = decode(input.blend, count, 2, 'blend');
        const indices = [];
        const weights = [];
        for (let k = 0; k < count; k++) {
            const i = blend[k * 2];
            const w = blend[k * 2 + 1];
            requireThat(!w || i < palette.length, 'blend: palette index out of range');
            indices.push(w ? i : null);
            weights.push(w / 255);
        }
        raster('blend-index', 'material-blend-index', indices);
        raster('blend-weight', 'material-blend-weight', weights);
    }
    const chasm = input.chasm == null ? null : decode(input.chasm, count, 1, 'chasm');
    if (chasm) {
        requireThat(
            chasm.every(v => v <= 1),
            'chasm: invalid mask',
        );
        raster('chasm', 'chasm', Array.from(chasm));
    }
    const water = list(input.water ?? [], 'water');
    if (water.length) raster('water', 'water', floodSurface(heights, chasm, water, nx, ny), 'water');
    function feature(id, kind, record, geom, provenance, layerId) {
        features.push({ id, layerId, kind, geometry: geom, properties: record, provenance });
    }
    const identity = (prefix, record, index) => {
        if (record.id == null) {
            warnings.push(`${prefix}[${index}] has no saved ID; using source array index`);
            return `${prefix}:index:${index}`;
        }
        requireThat((Number.isSafeInteger(record.id) && record.id >= 0) || label(record.id), `Invalid ${prefix} ID`);
        const id = record.id;
        // Preserve established feature IDs except where the old encoding would
        // conflate a string with a number or a synthetic/index identity.
        const encoded = typeof id === 'string' && /^(?:[0-9]+$|string:|index:)/.test(id) ? 'string:' + id : id;
        return `${prefix}:${encoded}`;
    };
    function placed(prefix, record, index, id = null, provenance = {}) {
        requireThat(object(record), `${prefix}[${index}]: invalid placement record`);
        const kind = prefix === 'object' ? 'placeable' : record.kind;
        const featureId = id ?? identity(prefix, record, index);
        requireThat(!placementIds.has(featureId), 'Source placements: duplicate ID');
        placementIds.add(featureId);
        const known = thingKinds.has(kind);
        if (!known) {
            unknownRecords.push({ collection: prefix, index, id: featureId, record });
            warnings.push(`Unknown placement kind retained without inferred semantics: ${featureId}`);
            if (!Number.isFinite(record.x) || !Number.isFinite(record.y)) return;
        }
        requireThat(Number.isFinite(record.x) && Number.isFinite(record.y), `${prefix}[${index}]: invalid placement`);
        let geom = { type: 'Point', coordinates: [record.x, record.y] };
        // These two kinds have an explicit world-space outline, unlike model footprints.
        if (['trigger', 'encounter'].includes(kind) && record.outline != null) {
            const ring = list(record.outline, 'placement outline');
            requireThat(ring.length >= 3 && ring.every(point), 'Invalid placement outline');
            const first = ring[0];
            const last = ring.at(-1);
            geom = { type: 'Polygon', coordinates: [first[0] === last[0] && first[1] === last[1] ? ring : [...ring, first]] };
        }
        const collection = prefix === 'original' ? 'originals' : prefix === 'thing' ? 'things' : 'objects';
        const originalId = prefix === 'original' ? provenance.key : record.id;
        feature(
            featureId,
            known ? kind : 'unknown-placement',
            record,
            geom,
            { collection: prefix, index, ...provenance, ...(originalId == null ? {} : { originalId }) },
            membershipForPlacement(collection, originalId),
        );
    }
    function membershipForPlacement(collection, id) {
        return id == null ? 'objects' : membership(collection, id, 'objects');
    }
    for (const [prefix, key] of [
        ['object', 'objects'],
        ['thing', 'things'],
    ]) {
        for (const [i, record] of list(input[key] ?? [], key).entries()) placed(prefix, record, i);
    }
    const curves = list(input.paintCurves ?? [], 'paintCurves');
    for (const [i, c] of curves.entries()) {
        requireThat(object(c) && (label(c.id) || Number.isSafeInteger(c.id)), 'Invalid saved curve ID');
        const originalId = c.id;
        const kind = c.featureKind;
        requireThat(
            kind === undefined || (typeof kind === 'string' && /^[A-Za-z0-9_.:-]{1,128}$/.test(kind)),
            'Invalid explicit curve kind',
        );
        requireThat(c.authoringOnly === undefined || typeof c.authoringOnly === 'boolean', 'Invalid authoringOnly flag');
        const coords = curveLine(c, width, height);
        const filled = c.fill === true;
        const closed = filled || c.closed === true;
        feature(
            `curve:${typeof c.id === 'number' ? 'number:' + c.id : /^(number|string):/.test(c.id) ? 'string:' + c.id : c.id}`,
            filled
                ? 'paint-shape'
                : closed
                  ? 'paint-outline'
                  : kind === 'stream'
                    ? 'river'
                    : (kind ?? (c.authoringOnly ? 'design-curve' : 'road')),
            {
                curve: c,
                ...(kind === undefined ? {} : { featureKind: kind }),
                ...(c.authoringOnly === undefined ? {} : { authoringOnly: c.authoringOnly }),
            },
            filled ? { type: 'Polygon', coordinates: [coords] } : { type: 'LineString', coordinates: coords },
            { collection: 'paintCurves', index: i, displayOnly: true, originalId },
            membership(
                'paintCurves',
                originalId,
                kind === 'stream' || kind === 'river' ? 'water' : kind === 'road' || (!kind && !c.authoringOnly) ? 'roads' : 'base',
            ),
        );
    }
    // Retain the complete original curves[] in sourceMetadata, as before.
    // Project only explicitly typed modern open streams. Native roads,
    // lakes/coasts, unknown kinds and unsupported records stay opaque.
    if (Array.isArray(input.curves) && input.curves.length<=LIMIT) {
        const counts=new Map(), paintById=new Map();
        for(const f of features) if(f.provenance.collection==='paintCurves' && f.kind==='river' && f.layerId==='water') {
            const id=f.properties.curve?.id, candidates=paintById.get(id)??[];
            candidates.push(f);paintById.set(id,candidates);
        }
        const validId=id => Number.isSafeInteger(id)&&id>=0 || label(id);
        for(const c of input.curves) if (object(c) && validId(c.id)) {
            const id=identity('native-draw-curve',c,0); counts.set(id,(counts.get(id)??0)+1);
        }
        for (const [i,c] of input.curves.entries()) {
            if (!nativeStreamLine(c)) continue;
            if (!validId(c.id)) {warnings.push(`Native Draw stream ${i}: no stable ID; retained as source metadata only`);continue;}
            const id=identity('native-draw-curve',c,i);
            if (counts.get(id)!==1) {warnings.push(`Native Draw stream ${id}: ambiguous saved ID; retained as source metadata only`);continue;}
            let coordinates;
            try { coordinates=nativeDrawLine(c.anchors); }
            catch(error) {warnings.push(`Native Draw stream ${id}: ${error.message}; retained as source metadata only`);continue;}
            const semantics={featureKind:'stream',...(savedPositive(c.width)?{width:c.width}:{}),...(savedPositive(c.depth)?{depth:c.depth}:{}),...(Number.isFinite(c.level)?{level:c.level}:{})};
            const duplicates=(paintById.get(c.id)??[]).filter(f=>sameNativePaint(c,f.properties.curve));
            if(duplicates.length===1) {
                const f=duplicates[0];
                // Keep existing paint feature ID and exact original record;
                // use native sampled geometry and mark it source-only.
                f.geometry={type:'LineString',coordinates};
                f.properties={...f.properties,...semantics};
                f.provenance={...f.provenance,nativeDrawCurve:true,nativeDrawIndex:i,nativeDrawId:c.id};
                warnings.push(`Exact duplicate native Draw stream ${id} and typed paint line ${f.id}: shown once as source evidence`);
            } else if(duplicates.length>1) {
                warnings.push(`Native Draw stream ${id}: ambiguous duplicate paint lines; native source metadata retained without extra display`);
            } else {
                feature(id,'river',semantics,{type:'LineString',coordinates},{collection:'curves',index:i,displayOnly:true,nativeDrawCurve:true,originalId:c.id},'water');
            }
        }
    }
    const overrides = input.originals ?? {};
    requireThat(object(overrides), 'Invalid originals overrides');
    const removed = list(overrides.removed ?? [], 'originals.removed');
    requireThat(removed.every(label), 'Invalid original removal key');
    const moved = overrides.moved ?? {};
    const edited = overrides.edited ?? {};
    requireThat(object(moved) && object(edited), 'Invalid originals override maps');
    for (const [key, m] of Object.entries(moved)) {
        requireThat(label(key) && object(m) && Number.isFinite(m.x) && Number.isFinite(m.y), 'Invalid original move');
    }
    for (const [key, e] of Object.entries(edited)) requireThat(label(key) && object(e), 'Invalid original edit');
    const originalKeys = new Set();
    const supplied = options.originals;
    if (!Object.hasOwn(options, 'originals'))
        warnings.push('Original source placements were not supplied; retained originals may be missing from display');
    else {
        finiteJSON(supplied);
        requireThat(Array.isArray(supplied) || object(supplied), 'Invalid source originals document');
        const originals = list(Array.isArray(supplied) ? supplied : supplied.originals, 'source originals');
        const removals = new Set(removed);
        for (const [i, g] of originals.entries()) {
            requireThat(
                object(g) && label(g.key) && !originalKeys.has(g.key) && Number.isFinite(g.x) && Number.isFinite(g.y),
                'Invalid or duplicate source original',
            );
            originalKeys.add(g.key);
            if (removals.has(g.key)) continue;
            const m = Object.hasOwn(moved, g.key) ? moved[g.key] : null;
            const e = Object.hasOwn(edited, g.key) ? edited[g.key] : null;
            const record = { ...g };
            if (m) {
                record.x = m.x;
                record.y = m.y;
                if (Object.hasOwn(m, 'z')) record.z = m.z;
                record.bearing = m.bearing ?? g.bearing ?? 0;
                if (m.outline != null) record.outline = m.outline;
                else if (Array.isArray(g.outline)) {
                    requireThat(g.outline.every(point), 'Invalid original outline');
                    record.outline = g.outline.map(([x, y]) => [x + m.x - g.x, y + m.y - g.y]);
                }
            }
            if (e) {
                for (const key of ['tag', 'name', 'vars', 'inventory', 'creatures', 'equipment']) {
                    if (Object.hasOwn(e, key)) record[key] = e[key];
                }
                if (e.fields != null) {
                    requireThat(object(e.fields), 'Invalid original edited fields');
                    record.fields = { ...g.fields };
                    for (const [k, v] of Object.entries(e.fields)) {
                        if (v === null) delete record.fields[k];
                        else Object.defineProperty(record.fields, k, { value: v, enumerable: true, writable: true, configurable: true });
                    }
                }
            }
            placed('original', record, i, `original:${g.key}`, { key: g.key, source: g, move: m, edit: e });
        }
    }
    for (const key of new Set([...removed, ...Object.keys(moved), ...Object.keys(edited)])) {
        if (!originalKeys.has(key)) warnings.push(`Original source record unavailable: ${key}`);
    }
    if (options.originalsSource != null)
        requireThat(
            object(options.originalsSource) && label(options.originalsSource.path) && /^[a-f0-9]{64}$/.test(options.originalsSource.sha256),
            'Invalid original source hash',
        );
    const groups = list(input.groups ?? [], 'groups');
    unique(groups, 'groups');
    const groupMembership = new Set();
    const featureIds = new Set(features.map(f => f.id));
    for (const group of groups) {
        requireThat(
            /^[a-zA-Z0-9_-]{1,80}$/.test(group.id) &&
                label(group.name) &&
                group.name.length <= 120 &&
                Array.isArray(group.members) &&
                group.members.length >= 2 &&
                group.members.length <= 1024,
            'Invalid saved group',
        );
        for (const id of group.members) {
            requireThat(
                label(id) && /^(?:(?:object|thing):(?:0|[1-9]\d*)|original:.+)$/.test(id) && !groupMembership.has(id),
                'Invalid or duplicate group member',
            );
            groupMembership.add(id);
            if (!featureIds.has(id)) warnings.push(`Group ${group.id}: unresolved member ${id}`);
        }
    }
    // Preserve source metadata verbatim, including fields not interpreted here.
    const handled = new Set([
        'name',
        'tiles',
        'tilesY',
        'heights',
        'materials',
        'blend',
        'chasm',
        'palette',
        'objects',
        'things',
        'paintCurves',
        'water',
        'originals',
        'groups',
        'authoringLayers',
    ]);
    const metadata = Object.fromEntries(Object.entries(input).filter(([k]) => !handled.has(k)));
    if (Object.keys(metadata).length) warnings.push(`Uninterpreted source metadata retained: ${Object.keys(metadata).join(', ')}`);
    const doc = {
        format: 'finux-procedural-map',
        version: 1,
        units: 'm',
        axes: { x: 'east', y: 'north', origin: 'southwest' },
        layers,
        ...(authoringLayers ? { authoringLayers } : {}),
        areas: [
            {
                id: input.name,
                name: input.name,
                width,
                height,
                source: {
                    kind: options.nativeImport ? 'landscaper-native-import' : 'landscaper-area',
                    path: options.path,
                    sha256: options.sha256,
                },
                elevation: { ...layout, values: heights },
                features,
                rasters,
                extensions: {
                    palette,
                    water,
                    originals: overrides,
                    groups,
                    sourceMetadata: metadata,
                    unknownRecords,
                    ...(supplied == null ? {} : { originalPlacements: supplied }),
                    ...(options.originalsSource == null ? {} : { originalsSource: options.originalsSource }),
                    ...(options.nativeImport == null ? {} : { nativeImport: options.nativeImport }),
                },
            },
        ],
        warnings,
    };
    // Copy all retained records so the result cannot mutate its source.
    validateDocument(doc);
    return JSON.parse(JSON.stringify(doc));
}
