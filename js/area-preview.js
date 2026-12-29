// SPDX-FileCopyrightText: Copyright (C) 2026 Finux contributors
// SPDX-License-Identifier: MIT

import { changedRouteAreaIds, corridorAreas, sha256 } from './region-loader.js';
import { supportsGeneration } from '../procedural/terrain-sections.js';
import { sampleRoute } from '../procedural/route-spline.js';

const VERSION = 'area-preview/v2';
const HASH = /^[a-f0-9]{64}$/;
const EPS = 1e-7;
const allowed = new Set(['road', 'river', 'stream']);
const encoder = new TextEncoder();
function check(test, message) { if (!test) throw Error(message); }
const compare = (a,b) => a < b ? -1 : a > b ? 1 : 0;
function canonical(value) {
    if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
    if (value && typeof value === 'object') {
        return '{' + Object.keys(value).filter(k => value[k] !== undefined).sort().map(k => JSON.stringify(k)+':'+canonical(value[k])).join(',') + '}';
    }
    check(value !== undefined && (typeof value !== 'number' || Number.isFinite(value)), 'Invalid preview revision data');
    return JSON.stringify(value);
}
const digest = value => sha256(encoder.encode(canonical(value)));
const bounds = a => [a.placement.x, a.placement.y, a.placement.x+a.width, a.placement.y+a.height];

function adjacent(a,b) {
    if (a.placement.rotation !== 0 || b.placement.rotation !== 0) return false;
    const [x0,y0,x1,y1] = bounds(a), [u0,v0,u1,v1] = bounds(b);
    return ((Math.abs(x1-u0) <= EPS || Math.abs(u1-x0) <= EPS) && Math.min(y1,v1)-Math.max(y0,v0) > EPS) ||
        ((Math.abs(y1-v0) <= EPS || Math.abs(v1-y0) <= EPS) && Math.min(x1,u1)-Math.max(x0,u0) > EPS);
}

function closure(index, changed, extra = new Map()) {
    const next = new Set(changed);
    for (const a of index) {
        if (!changed.has(a.areaId)) continue;
        for (const b of index) if (adjacent(a,b)) next.add(b.areaId);
        for (const id of extra.get(a.areaId) ?? []) next.add(id);
        for (const [id, inputs] of extra) if (inputs.includes(a.areaId)) next.add(id);
    }
    return [...next].sort();
}

/** Include both course footprints and both sides of explicit dependency relationships. */
export function areaPreviewInvalidation(doc, before, after, { changedAreas = [], dependencies = new Map() } = {}) {
    const routeAreas = changedRouteAreaIds(doc, before, after);
    return closure(doc.region.areaIndex, new Set([...routeAreas, ...changedAreas]), dependencies);
}

/** Capture an immutable, local snapshot before an async worker or cache read. */
export async function fingerprintAreaPreview(doc, { workspace, areaId, routes, layerStates,
    areaDrafts = new Map(), dependencies = new Map(), mode = 'linework', rendererPin = VERSION }) {
    check(typeof workspace === 'string' && workspace.trim().length && workspace.length <= 512, 'A verified preview workspace ID is required');
    check(mode === 'linework' || mode === 'terrain', 'Unsupported preview mode');
    check(typeof rendererPin === 'string' && rendererPin.length>0 && rendererPin.length<=128, 'Invalid preview renderer revision');
    const region = doc?.region, index = region?.areaIndex;
    check(Array.isArray(index) && HASH.test(region.gridSha256), 'Region is not bound to a registered grid');
    const selected = index.filter(a => a.areaId === areaId);
    check(selected.length === 1 && selected[0].availability === 'loaded' && selected[0].placement.rotation === 0 &&
        Number.isFinite(selected[0].width) && Number.isFinite(selected[0].height) && selected[0].width > 0 && selected[0].height > 0 &&
        Number.isFinite(selected[0].placement.x) && Number.isFinite(selected[0].placement.y), 'Select one registered loaded area');
    const area = selected[0], known = new Map(index.map(a => [a.areaId,a]));
    // Read dependencies in the consumer direction; invalidation above adds reverse consumers.
    const inputs = new Set([areaId, ...index.filter(a=>adjacent(area,a)).map(a=>a.areaId), ...(dependencies.get(areaId) ?? [])]);
    const source = [...inputs].sort().map(id => {
        const row = known.get(id);
        check(row, 'Unknown preview dependency ' + id);
        const hash = region.sourceHashes?.[id] ?? row.sha256 ?? null;
        check(hash === null || HASH.test(hash), 'Invalid area source hash ' + id);
        if (row.availability === 'loaded') check(hash !== null, 'Missing area source hash ' + id);
        const draft = areaDrafts.get(id) ?? null;
        check(draft === null || HASH.test(draft), 'Expected a stable draft digest for ' + id);
        return {id, hash, availability:row.availability, bounds:bounds(row), datum:row.placement.z, draft};
    });
    const relevant = [];
    for (const route of routes) {
        if (!allowed.has(route.kind) && !(mode==='terrain' && supportsGeneration(route))) continue;
        const extents = corridorAreas(doc, route).map(e=>e.areaId);
        if (!extents.some(id=>inputs.has(id))) continue;
        const layer = layerStates?.get(route.layerId) ?? doc.layers.find(l => l.id===route.layerId);
        relevant.push({route:structuredClone(route), onArea:extents.includes(areaId),
            visible:layer?.visible ?? true, weight:layer?.weight ?? 1});
    }
    relevant.sort((a,b)=>compare(a.route.id,b.route.id));
    const capture = {version:VERSION, rendererPin, workspace, regionId:region.id, grid:region.gridSha256, areaId,
        mode, bounds:bounds(area), datum:area.placement.z, source, relevant};
    return {...capture, key:await digest(capture)};
}

const num = x => Number(x.toFixed(4));
function terrainBackdrop(snapshot, qualified, width, height) {
    check(qualified?.key === snapshot.key, 'Terrain result is not bound to the requested draft');
    const {document:doc, report} = qualified.result ?? {};
    const source = snapshot.source.find(a=>a.id===snapshot.areaId);
    check(doc?.generation?.kind === 'procedural-preview' && doc.generation.regionId === snapshot.regionId &&
        doc.generation.sourceHashes?.[snapshot.areaId] === source.hash &&
        Array.isArray(report?.affectedAreas) && report.affectedAreas.some(a => a.areaId === snapshot.areaId) &&
        Array.isArray(report?.unsupportedFeatures) && !report.unsupportedFeatures.length &&
        Array.isArray(report?.seamConflicts) && !report.seamConflicts.length, 'No qualified generated terrain for this area');
    const area = doc.areas.find(a=>a.id===snapshot.areaId), grid = area?.elevation;
    check(area?.width===width && area?.height===height && Number.isFinite(snapshot.datum) &&
        Number.isInteger(grid?.width) && Number.isInteger(grid?.height) && grid.width>1 && grid.height>1 &&
        Array.isArray(grid.values) && grid.values.length===grid.width*grid.height &&
        Number.isFinite(grid.spacing) && grid.spacing>0 &&
        Math.abs((grid.width-1)*grid.spacing-width)<EPS && Math.abs((grid.height-1)*grid.spacing-height)<EPS,
        'Generated grid is not registered to the requested area');
    const columns=32, rows=32;
    const cells=[];
    for(let y=0;y<rows;y++) for(let x=0;x<columns;x++) {
        const i=Math.round((x+0.5)*(grid.width-1)/columns),j=Math.round((y+0.5)*(grid.height-1)/rows);
        const value=grid.values[j*grid.width+i];
        check(Number.isFinite(value),'Generated preview has an unknown terrain sample');
        cells.push(value);
    }
    const min=Math.min(...cells), span=Math.max(1,Math.max(...cells)-min);
    return cells.map((v,i)=>{
        const light=num(23+32*(v-min)/span);
        return `<rect x="${num(i%columns*width/columns)}" y="${num((rows-1-Math.floor(i/columns))*height/rows)}" width="${num(width/columns)}" height="${num(height/rows)}" fill="hsl(145 22% ${light}%)"/>`;
    }).join('');
}

/** North-up, bounded standalone thumbnail. No textures/assets or native claims. */
export async function renderAreaPreview(snapshot, { qualified = null } = {}) {
    const {key, bounds:[west,south,east,north], relevant, mode} = snapshot;
    const width=east-west, height=north-south;
    const label=mode==='terrain'?'Generated terrain draft · not native':'Draft roads and streams · schematic overlay';
    const background=mode==='terrain'?terrainBackdrop(snapshot,qualified,width,height):'';
    const paths=[];
    let samples=0;
    for(const {route, onArea, visible,weight} of relevant) {
        if(!allowed.has(route.kind)||!onArea||!visible||!(weight>0)||route.enabled===false) continue;
        const geometry=sampleRoute(route);
        samples+=geometry.length;
        check(samples<=30000, 'Preview linework exceeds the area thumbnail limit');
        check(geometry.every(p=>Number.isFinite(p[0])&&Number.isFinite(p[1])), 'Non-finite route geometry');
        const path=geometry.map((p,i)=>(i?'L':'M')+num(p[0]-west)+' '+num(north-p[1])).join('');
        const stroke=route.kind==='road'?'#ebbb77':'#65beee';
        const weightM=Number.isFinite(route.width)?Math.max(route.width,width/256):width/256;
        if(path) paths.push(`<path d="${path}" fill="none" stroke="${stroke}" stroke-width="${num(weightM)}" stroke-linecap="round" stroke-linejoin="round"/>`);
    }
    // Linework is an overlay, never a replacement for the actual Atlas/GIS map.
    // Keep a narrow dashed boundary even when no route intersects this tile.
    // The separate qualified terrain mode retains its existing opaque backdrop.
    const inset=Math.min(width,height)/256;
    const frame=mode==='linework'
        ? `<rect x="${num(inset)}" y="${num(inset)}" width="${num(width-2*inset)}" height="${num(height-2*inset)}" fill="none" stroke="#efd9a5" stroke-opacity="0.9" stroke-width="${num(inset)}" stroke-dasharray="${num(5*inset)} ${num(3*inset)}"/>`
        : `<rect width="${width}" height="${height}" fill="#1d2a30"/>`;
    const svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="${label}"><title>${label}</title><defs><clipPath id="area"><rect width="${width}" height="${height}"/></clipPath></defs>${frame}<g clip-path="url(#area)">${background}${paths.join('')}</g></svg>`;
    return {key, mode, bounds:snapshot.bounds, label, pathCount:paths.length, svg, sha256:await sha256(encoder.encode(svg))};
}

/** Shared by same-origin GIS and Atlas; no changeable 'latest' pointer can go stale. */
export function openAreaPreviewCache(indexedDB = globalThis.indexedDB) {
    check(indexedDB, 'Persistent area previews are unavailable in this browser');
    const db = new Promise((resolve,reject)=>{
        const request=indexedDB.open('finux-area-previews',1);
        request.onupgradeneeded=()=>request.result.createObjectStore('previews',{keyPath:'key'});
        request.onsuccess=()=>resolve(request.result);
        request.onerror=()=>reject(request.error);
        request.onblocked=()=>reject(Error('Area preview cache upgrade is blocked by another tab'));
    });
    async function readWrite(mode, operation) {
        const connection=await db;
        return new Promise((resolve,reject)=>{
            const tx=connection.transaction('previews',mode);
            const request=operation(tx.objectStore('previews'));
            tx.oncomplete=()=>resolve(request.result);
            tx.onabort=()=>reject(tx.error ?? Error('Area preview cache transaction aborted'));
            tx.onerror=()=>reject(tx.error);
        });
    }
    return {
        get:key=>readWrite('readonly',s=>s.get(key)),
        put:item=>readWrite('readwrite',s=>s.put(item)),
        close:async()=> (await db).close(),
    };
}

export function areaPreviewJob(cache) {
    const current=new Map();
    const slot=s=>canonical([s.workspace,s.regionId,s.areaId,s.mode]);
    return {
        invalidate(snapshot) { current.delete(slot(snapshot)); },
        async generate(snapshot, render=renderAreaPreview) {
            const id=slot(snapshot), token={key:snapshot.key};
            current.set(id,token);
            const cached=await cache.get(snapshot.key);
            if(current.get(id)!==token)return {state:'stale'};
            if(cached)return {state:'cached',preview:cached};
            const item=await render(snapshot);
            if(current.get(id)!==token)return {state:'stale'};
            check(item?.key===snapshot.key && item.mode===snapshot.mode,'Preview payload belongs to another draft');
            await cache.put(item);
            return current.get(id)===token?{state:'ready',preview:item}:{state:'stale'};
        },
    };
}
