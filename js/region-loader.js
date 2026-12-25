// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT
import { validateDocument } from '../procedural/model.js';
import { datumWarnings, placementBounds } from './region-editor.js';
import { sampleRoute } from '../procedural/route-spline.js';
import { assertTerrainSectionsSupported } from '../procedural/route-sections.js';
import { routeReach, supportsGeneration, filledRoute, terrainSegments } from '../procedural/terrain-sections.js';

const MAX_BYTES = 64 * 1024 * 1024;
const MAX_PIN_BYTES = 128 * 1024 * 1024;
const MAX_SAMPLES = 4000000;
const MAX_PIN_AREAS = 16;
const hash = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const fail = (ok, message) => {
    if (!ok) throw new Error(message);
};
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const equivalent = (a, b) => {
    if (a === b) return true;
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every(k => Object.hasOwn(b, k) && equivalent(a[k], b[k]));
};

const includesRecord = (full, retained) =>
    object(full) && object(retained) && Object.keys(retained).every(k => Object.hasOwn(full, k) && equivalent(full[k], retained[k]));

export function packageURL(value, origin, relativeTo = origin + '/') {
    const url = new URL(value, relativeTo);
    fail(
        ['https:', 'http:'].includes(url.protocol) && url.origin === origin && !url.username && !url.password && !url.hash,
        'Package URL must be same-origin HTTP(S), without credentials or fragment',
    );
    return url;
}

export function validateStreaming(doc) {
    const streaming = doc.region?.streaming;
    if (streaming === undefined) {
        fail(!doc.areas.some(a => a.extensions?.proceduralDetail?.level === 'overview'), 'Overview grids have no streaming manifest');
        return null;
    }
    fail(streaming.version === 1 && object(streaming.detailSources), 'Unsupported regional streaming manifest');
    const loaded = doc.region.areaIndex.filter(e => e.availability === 'loaded');
    const sources = streaming.detailSources,
        urls = new Set();
    fail(Object.keys(sources).length === loaded.length, 'Incomplete detail source manifest');
    for (const e of loaded) {
        const a = doc.areas.find(a => a.id === e.areaId),
            d = sources[e.areaId];
        fail(
            Object.hasOwn(sources, e.areaId) &&
                object(d) &&
                typeof d.url === 'string' &&
                /^details\/[A-Za-z0-9_-]+\.json$/.test(d.url) &&
                !urls.has(d.url) &&
                hash(d.sha256) &&
                d.sourceSha256 === doc.region.sourceHashes[e.areaId] &&
                Number.isSafeInteger(d.bytes) &&
                d.bytes > 0 &&
                d.bytes <= MAX_BYTES,
            'Invalid detail manifest entry: ' + e.areaId,
        );
        urls.add(d.url);
        fail(
            a?.extensions?.proceduralDetail?.level === 'overview' && a.elevation?.width <= 65 && a.elevation?.height <= 65,
            'Invalid overview grid: ' + e.areaId,
        );
    }
    return sources;
}

export async function readBounded(response, limit) {
    fail(response.ok, 'HTTP ' + response.status);
    fail(Number.isSafeInteger(limit) && limit > 0 && limit <= MAX_BYTES, 'Invalid response byte limit');
    if (!response.body?.getReader) {
        const bytes = new Uint8Array(await response.arrayBuffer());
        fail(bytes.length <= limit, 'Response exceeds byte limit');
        return bytes;
    }
    const reader = response.body.getReader(),
        parts = [];
    let size = 0;
    try {
        for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            size += value.byteLength;
            fail(size <= limit, 'Response exceeds byte limit');
            parts.push(value);
        }
    } catch (error) {
        await reader.cancel().catch(() => {});
        throw error;
    } finally {
        reader.releaseLock();
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const part of parts) {
        bytes.set(part, offset);
        offset += part.byteLength;
    }
    return bytes;
}

const parse = bytes => JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
export async function sha256(bytes) {
    fail(globalThis.crypto?.subtle, 'SHA-256 verification requires a secure browser context (HTTPS or localhost)');
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('');
}
// biome-ignore lint/plugin: standalone static package download, not an engine request; same-origin URL and byte limits are checked below.
export async function openPackage(value, { origin, relativeTo, fetcher = globalThis.fetch.bind(globalThis), signal, expectedSha256 } = {}) {
    const url = packageURL(value, origin, relativeTo);
    const response = await fetcher(url.href, { signal, redirect: 'error', credentials: 'same-origin' });
    const bytes = await readBounded(response, MAX_BYTES);
    if (expectedSha256 !== undefined)
        fail(hash(expectedSha256) && await sha256(bytes) === expectedSha256, 'Overview SHA-256 mismatch');
    return { document: parse(bytes), url: url.href };
}

export function validateDetail(overview, id, detail) {
    validateDocument(detail);
    const e = overview.region.areaIndex.find(e => e.areaId === id);
    const coarse = overview.areas.find(a => a.id === id);
    const a = detail.areas[0];
    fail(
        e?.availability === 'loaded' &&
            coarse &&
            !Object.hasOwn(detail, 'region') &&
            !Object.hasOwn(detail, 'generation') &&
            detail.areas.length === 1 &&
            a.id === id &&
            a.width === e.width &&
            a.height === e.height &&
            equivalent(detail.axes, overview.axes) &&
            detail.units === overview.units &&
            equivalent(detail.layers, overview.layers) &&
            includesRecord(a.source, coarse.source) &&
            !Object.hasOwn(a.extensions, 'proceduralDetail') &&
            a.elevation.spacing <= coarse.elevation.spacing &&
            (a.extensions.regionSource?.convertedSha256 === undefined ||
                a.extensions.regionSource.convertedSha256 === overview.region.sourceHashes[id]) &&
            (!coarse.extensions.regionSource || includesRecord(a.extensions.regionSource, coarse.extensions.regionSource)),
        'Detail identity, source, frame or layers mismatch: ' + id,
    );
    const sampling = coarse.extensions.proceduralDetail.elevation;
    if (sampling) {
        const g = a.elevation,
            small = coarse.elevation,
            stride = sampling.stride;
        fail(
            Number.isSafeInteger(stride) &&
                stride >= 1 &&
                g.width === sampling.sourceWidth &&
                g.height === sampling.sourceHeight &&
                g.spacing === sampling.sourceSpacing &&
                (small.width - 1) * stride === g.width - 1 &&
                (small.height - 1) * stride === g.height - 1 &&
                small.spacing === g.spacing * stride &&
                equivalent(small.origin, g.origin),
            'Detail original grid frame mismatch: ' + id,
        );
        for (let y = 0; y < small.height; y++)
            for (let x = 0; x < small.width; x++)
                fail(
                    small.values[y * small.width + x] === g.values[y * stride * g.width + x * stride],
                    'Detail does not match retained overview samples: ' + id,
                );
    }
    const framed = { ...detail, region: { areaIndex: [e] } };
    // Unassigned datums are allowed for viewing, but contradictory evidence is not.
    fail(e.placement.z === null || !datumWarnings(framed).some(w => w.includes('disagrees')), 'Detail physical datum mismatch: ' + id);
    return a;
}

// Immutable original overview and original detail records; display/preview
// documents are separate. Pending requests are identity-checked after hashing.
export class RegionLoader {
    // biome-ignore lint/plugin: standalone static detail downloads avoid engine initialization and verify same-origin URLs, sizes and hashes.
    constructor(overview, { baseURL = null, origin, fetcher = globalThis.fetch.bind(globalThis), digest = sha256, capacity = 4 } = {}) {
        this.overview = overview;
        this.sources = validateStreaming(overview);
        this.origin = origin;
        this.baseURL = baseURL ? packageURL(baseURL, origin) : null;
        this.fetcher = fetcher;
        this.digest = digest;
        fail(Number.isSafeInteger(capacity) && capacity >= 1 && capacity <= 4, 'Invalid detail cache capacity');
        this.capacity = capacity;
        this.cache = new Map();
        this.pending = new Map();
        this.errors = new Map();
        this.pins = new Set();
        this.desired = new Set();
        this.closed = false;
    }
    get(id) {
        const a = this.cache.get(id);
        if (a) {
            this.cache.delete(id);
            this.cache.set(id, a);
        }
        return a;
    }
    trim() {
        while ([...this.cache.keys()].filter(id => !this.pins.has(id)).length > this.capacity) {
            const id = [...this.cache.keys()].find(id => !this.pins.has(id));
            this.cache.delete(id);
        }
    }
    retain(ids) {
        this.desired = new Set(ids);
        for (const [id, request] of this.pending) {
            if (this.desired.has(id) || this.pins.has(id)) continue;
            this.pending.delete(id);
            request.controller.abort();
        }
    }
    pin(ids) {
        fail(!this.closed && this.pins.size === 0 && ids.length <= MAX_PIN_AREAS, 'Generation pin limit or existing generation');
        let bytes = 0;
        for (const id of ids) {
            fail(this.sources && Object.hasOwn(this.sources, id), 'No original detail for ' + id);
            bytes += this.sources[id].bytes;
        }
        fail(bytes <= MAX_PIN_BYTES, 'Generation details exceed 128 MiB byte limit');
        this.pins = new Set(ids);
    }
    unpin() {
        this.pins.clear();
        this.retain(this.desired);
        this.trim();
    }
    close() {
        this.closed = true;
        this.pins.clear();
        this.retain([]);
        this.cache.clear();
        this.errors.clear();
    }
    load(id) {
        if (this.closed || !this.sources || !Object.hasOwn(this.sources, id))
            return Promise.reject(new Error('No original detail for ' + id));
        if (!this.baseURL)
            return Promise.reject(new Error('Local overview has no package base URL; open overview.json by same-origin URL'));
        const cached = this.get(id);
        if (cached) return Promise.resolve(cached);
        if (this.pending.has(id)) return this.pending.get(id).promise;
        if (this.pending.size >= 4) {
            const message = 'Detail request limit reached; retry';
            this.errors.set(id, message);
            return Promise.reject(new Error(message));
        }
        const entry = this.sources[id],
            controller = new AbortController();
        const request = { controller, promise: null };
        this.errors.delete(id);
        this.pending.set(id, request);
        const current = () => !this.closed && !controller.signal.aborted && this.pending.get(id) === request;
        request.promise = (async () => {
            try {
                const url = packageURL(entry.url, this.origin, this.baseURL.href);
                const response = await this.fetcher(url.href, { signal: controller.signal, redirect: 'error', credentials: 'same-origin' });
                const bytes = await readBounded(response, entry.bytes);
                fail(bytes.length === entry.bytes, 'Detail byte length mismatch: ' + id);
                fail(current(), 'Stale detail request');
                fail((await this.digest(bytes)) === entry.sha256, 'Detail SHA-256 mismatch: ' + id);
                fail(current(), 'Stale detail request');
                const area = validateDetail(this.overview, id, parse(bytes));
                this.cache.set(id, area);
                this.trim();
                return area;
            } catch (error) {
                if (current()) this.errors.set(id, error.message);
                throw error;
            } finally {
                if (this.pending.get(id) === request) this.pending.delete(id);
            }
        })();
        return request.promise;
    }
    display(previewAreas = []) {
        const previews = new Map(previewAreas.map(a => [a.id, a]));
        return { ...this.overview, areas: this.overview.areas.map(a => previews.get(a.id) ?? this.cache.get(a.id) ?? a) };
    }
}

// Conservative expanded-box intersection with each sampled segment. Extra
// boundary cells may be requested/refused, but touched cells cannot be omitted.
export function segmentInterval(p, q, b, pad = 0) {
    let lo = 0,
        hi = 1;
    for (const [axis, min, max] of [
        [0, b.west - pad, b.east + pad],
        [1, b.south - pad, b.north + pad],
    ]) {
        const d = q[axis] - p[axis];
        if (!d) {
            if (p[axis] < min || p[axis] > max) return null;
            continue;
        }
        const t0 = (min - p[axis]) / d,
            t1 = (max - p[axis]) / d;
        lo = Math.max(lo, Math.min(t0, t1));
        hi = Math.min(hi, Math.max(t0, t1));
        if (lo > hi) return null;
    }
    return [lo, hi];
}
const radius = route => (filledRoute(route) ? 0 : routeReach(route)) + (route.properties?.spline ? 0.025 : 0) + 1e-7;

function routeBounds(points, pad) {
    const b = { west: Infinity, south: Infinity, east: -Infinity, north: -Infinity };
    for (const p of points) {
        b.west = Math.min(b.west, p[0] - pad);
        b.south = Math.min(b.south, p[1] - pad);
        b.east = Math.max(b.east, p[0] + pad);
        b.north = Math.max(b.north, p[1] + pad);
    }
    return b;
}

const overlaps = (a, b) => a.west <= b.east && a.east >= b.west && a.south <= b.north && a.north >= b.south;
export function corridorAreas(doc, route, points = sampleRoute(route)) {
    const pad = radius(route),
        bounds = routeBounds(points, pad);
    fail(points.length <= 16384 && doc.region.areaIndex.length * points.length <= 8000000, 'Route corridor scope exceeds work limit');
    return doc.region.areaIndex.filter(e => {
        const b = placementBounds(e);
        if (!overlaps(bounds, b)) return false;
        if (filledRoute(route)) return true;
        for (let i = 1; i < points.length; i++) if (segmentInterval(points[i - 1], points[i], b, pad)) return true;
        return false;
    });
}

// Include both footprints so a move or deletion identifies the terrain to restore.
export function changedRouteAreaIds(doc, before, after) {
    const earlier = new Map(before.map(route => [route.id, route]));
    const later = new Map(after.map(route => [route.id, route]));
    const affected = new Set();
    for (const id of new Set([...earlier.keys(), ...later.keys()])) {
        const prior = earlier.get(id), current = later.get(id);
        if (prior === current || JSON.stringify(prior) === JSON.stringify(current)) continue;
        for (const route of [prior, current]) {
            if (route) for (const entry of corridorAreas(doc, route)) affected.add(entry.areaId);
        }
    }
    return affected;
}

function pointSegmentDistance(p, a, b) {
    const dx = b[0] - a[0],
        dy = b[1] - a[1],
        length = Math.hypot(dx, dy);
    if (!length) return Math.hypot(p[0] - a[0], p[1] - a[1]);
    const t = Math.max(0, Math.min(length, (p[0] - a[0]) * (dx / length) + (p[1] - a[1]) * (dy / length)));
    return Math.hypot(p[0] - (a[0] + (t * dx) / length), p[1] - (a[1] + (t * dy) / length));
}
function segmentDistance(a, b, c, d) {
    const cross = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    const p = cross(a, b, c),
        q = cross(a, b, d),
        r = cross(c, d, a),
        s = cross(c, d, b);
    if (((p > 0 && q < 0) || (p < 0 && q > 0)) && ((r > 0 && s < 0) || (r < 0 && s > 0))) return 0;
    return Math.min(
        pointSegmentDistance(a, c, d),
        pointSegmentDistance(b, c, d),
        pointSegmentDistance(c, a, b),
        pointSegmentDistance(d, a, b),
    );
}
function coversCenterline(points, entries) {
    const boxes = entries.map(placementBounds);
    for (let i = 1; i < points.length; i++) {
        const ranges = boxes
            .map(b => segmentInterval(points[i - 1], points[i], b))
            .filter(Boolean)
            .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
        let end = 0;
        for (const [lo, hi] of ranges) {
            if (lo > end + 1e-7) break;
            end = Math.max(end, hi);
        }
        if (end < 1 - 1e-7) return false;
    }
    return true;
}

export function generationScope(doc, routes, selectedId) {
    const active = routes.filter(r => {
        const l=doc.layers.find(l=>l.id===r.layerId);
        return supportsGeneration(r)&&r.enabled&&l?.visible&&l.weight>0;
    });
    fail(active.length<=4096,'Regional route scope exceeds route limit');
    const route=active.find(r=>r.id===selectedId);
    fail(route,'Select an enabled road, river or configured terrain feature for regional preview');
    let work=0, sampledVertices=0;
    const geometry=new Map();
    function describe(r){
        if(geometry.has(r.id))return geometry.get(r.id);
        assertTerrainSectionsSupported(r);
        const course=terrainSegments(r),points=[course[0].a,...course.map(s=>s.b)],pad=radius(r);
        sampledVertices+=points.length;fail(sampledVertices<=262144,'Regional route comparison exceeds sample limit');
        const value={points,pad,bounds:routeBounds(points,pad),segments:points.slice(1).map((q,i)=>[points[i],q,routeBounds([points[i],q],pad)])};
        geometry.set(r.id,value);return value;
    }
    const included=new Map([[route.id,route]]), queue=[route],entries=[],ids=new Set();
    const compatible=(a,b)=>(a.kind==='forest-edge'&&['road','river'].includes(b.kind))||(b.kind==='forest-edge'&&['road','river'].includes(a.kind));
    function includeEntry(e){
        fail(e?.availability==='loaded'&&e.placement.z!==null,'Missing original terrain or assigned datum: '+(e?.areaId??'unknown'));
        if(!ids.has(e.areaId)){ids.add(e.areaId);entries.push(e)}
        fail(entries.length<=MAX_PIN_AREAS,'Selected route corridor or dependencies exceed 16-area preview limit');
    }
    while(queue.length){
        const r=queue.shift(),g=describe(r),own=corridorAreas(doc,r,g.points);
        fail(own.length>0,'Selected route has no indexed corridor');
        for(const e of own)includeEntry(e);
        if(r.kind==='forest-edge'){
            let key;try{key=JSON.parse(r.properties.terrainGeneration.modelKey)}catch{throw Error('Choose a verified source placeable model before preview')}
            fail(Array.isArray(key)&&key.length===2&&key.every(x=>typeof x==='string'),'Invalid forest model source identity');
            const e=doc.region.areaIndex.find(e=>e.areaId===key[0]);
            fail(e?.availability==='loaded'&&e.placement.z!==null,'Forest model source detail is unavailable');includeEntry(e);
        }
        fail(coversCenterline(g.points,own),'Selected route centreline leaves indexed original terrain');
        for(const other of active){
            if(other.id===r.id)continue;
            const o=describe(other);
            if(!overlaps(g.bounds,o.bounds))continue;
            if(compatible(r,other)){
                // Forest yields to road/water in the actual generator. Keep the
                // complete overlapping counterpart, never re-evaluate each tile independently.
                if(!included.has(other.id)){included.set(other.id,other);queue.push(other)}
                continue;
            }
            fail(!filledRoute(r)&&!filledRoute(other),'Cannot isolate selected filled route: overlapping bounds');
            for(const [a,b,ab] of g.segments)for(const [c,d,cd] of o.segments){
                fail(++work<=8000000,'Cannot isolate selected route within corridor comparison work limit');
                if(!overlaps(ab,cd))continue;
                fail(segmentDistance(a,b,c,d)>g.pad+o.pad,'Cannot isolate selected route: corridor overlaps '+other.id+
                    (r.kind!==other.kind?'; explicit road/river bridge policy required (unsupported)':' ; combined route generation unsupported'));
            }
        }
    }
    for(const r of included.values())if(r.provenance?.sourceSha256!==undefined)fail(ids.has(r.provenance.areaId),'Selected route source provenance lies outside preview corridor; cannot isolate safely');
    return {entries,route,routes:[...included.values()],ids:[...ids]};
}

export function generationSubset(doc, scope, areas) {
    fail(areas.length === scope.ids.length && scope.ids.every(id => areas.some(a => a.id === id)), 'Missing original corridor detail');
    let samples = 0;
    for (const a of areas) {
        fail(a.extensions?.proceduralDetail?.level !== 'overview', 'Cannot generate from overview grid');
        samples += a.elevation.values.length;
    }
    fail(samples <= MAX_SAMPLES, 'Selected corridor exceeds 4M base samples');
    const sourceHashes = Object.fromEntries(scope.ids.map(id => [id, doc.region.sourceHashes[id]]));
    const { streaming: _streaming, ...region } = doc.region;
    const subset = {
        ...doc,
        areas,
        region: {
            ...region,
            areaIndex: scope.entries,
            sourceHashes,
            routes: scope.routes ?? [scope.route],
            seams: (region.seams ?? []).filter(s => Array.isArray(s.areas) && s.areas.every(id => scope.ids.includes(id))),
        },
    };
    fail(!datumWarnings(subset).length, 'Resolve recorded physical datum disagreements before preview');
    return subset;
}
