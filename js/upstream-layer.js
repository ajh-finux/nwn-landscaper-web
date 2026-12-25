// SPDX-License-Identifier: MIT
// Read the checked subset of upstream ls-layer v1; never replay its terrain
// operations or resolve an external attachment. The normal Finux copy plan
// supplies fresh identities, target checks, preview and authoritative Apply.
import * as dm from './dmath.js';
import { captureLayerAsset, MAX_LAYER_ASSET_BYTES } from './layer-interchange-assets.js';

const check = (ok, why) => {
    if (!ok) throw new Error('Upstream layer: ' + why);
};
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v);
function fields(v, allowed, where) {
    check(object(v), where + ' must be an object');
    for (const key of Object.keys(v))
        check(allowed.includes(key), where + ' has unsupported field ' + key + '; use the original area export');
}
const between = (n, low, high) => Number.isFinite(n) && n >= low && n <= high;
const flag = (v, fallback, where) => {
    check(v === undefined || typeof v === 'boolean', where + ' must be true or false');
    return v ?? fallback;
};

// Upstream and Finux use the same centripetal tangent for open curves;
// explicit in/out offsets become incoming/outgoing. Refuse any segment
// whose control hull would leave the area (no clipping or extrapolation).
function road(c, i, w, h) {
    const where = 'curve ' + (i + 1);
    check(c?.featureKind === 'road', where + ': only simple roads are supported; keep other Draw kinds in their original area');
    fields(c, ['featureKind', 'anchors', 'width', 'texture', 'fade', 'level', 'ford'], where);
    check(c.fade === undefined || c.fade === 0, where + ': soft edges are unsupported; use a hard-edge road');
    check(!flag(c.level, false, where + ' level') && !flag(c.ford, false, where + ' ford'), where + ': graded roads and fords need the original area');
    check(between(c.width, 1, 30), where + ': road width must be 1–30 m');
    check(typeof c.texture === 'string' && /^[A-Za-z0-9_.-]{1,64}$/.test(c.texture), where + ': use a plain portable texture ID, not an import reference');
    check(Array.isArray(c.anchors) && c.anchors.length >= 2 && c.anchors.length <= 48, where + ': use 2–48 anchors');
    const inside = p => between(p.x, 0, w) && between(p.y, 0, h);
    const anchors = c.anchors.map((p, k) => {
        fields(p, ['x', 'y', 'in', 'out'], where + ' anchor ' + (k + 1));
        check(inside(p), where + ': anchor outside the source area');
        const a = { x: p.x, y: p.y };
        for (const [old, name] of [['in', 'incoming'], ['out', 'outgoing']]) {
            if (p[old] === undefined) continue;
            fields(p[old], ['x', 'y'], where + ' handle ' + old);
            check(between(p[old].x, -w, w) && between(p[old].y, -h, h), where + ': handle outside its range');
            a[name] = { x: p[old].x, y: p[old].y };
        }
        return a;
    });
    check(anchors.some(p => p.x !== anchors[0].x || p.y !== anchors[0].y), where + ': road has zero length');
    for (const [k, p] of anchors.entries()) {
        const prev = anchors[Math.max(0, k - 1)], next = anchors[Math.min(anchors.length - 1, k + 1)];
        const a = Math.sqrt(dm.hypot(p.x - prev.x, p.y - prev.y)), b = Math.sqrt(dm.hypot(next.x - p.x, next.y - p.y));
        const u = a ? (b ? b / (a * (a + b)) : 1 / a) : 0, v = b ? (a ? a / (b * (a + b)) : 1 / b) : 0;
        const tx = (p.x - prev.x) * u + (next.x - p.x) * v, ty = (p.y - prev.y) * u + (next.y - p.y) * v;
        for (const [name, scale, used] of [['incoming', -a / 3, k > 0], ['outgoing', b / 3, k + 1 < anchors.length]]) {
            if (!used) continue;
            const q = p[name] ?? { x: tx * scale, y: ty * scale };
            check(inside({ x: p.x + q.x, y: p.y + q.y }), where + ': curve control hull crosses the source boundary');
        }
    }
    return {
        id: 'upstream-curve-' + (i + 1), authoringOnly: true, featureKind: 'road', anchors,
        radius: c.width / 2, strength: 1, texture: c.texture, runs: [],
        profile: { width: c.width, height: 0, density: 0.5, side: 'both', blocking: false, levelGround: false, paintMaterial: c.texture },
    };
}

async function picture(p, source, layerId) {
    fields(p, ['x', 'y', 'w', 'h', 'angle', 'opacity', 'shown', 'name', 'mime', 'data'], 'picture');
    check(flag(p.shown, true, 'picture shown'), 'show the picture before exporting; independent picture visibility is unsupported');
    check([p.x, p.y, p.w, p.h].every(Number.isFinite) && p.w > 0 && p.h > 0, 'picture needs a finite centre and positive size');
    const angle = p.angle === undefined ? 0 : p.angle, opacity = p.opacity === undefined ? 0.6 : p.opacity;
    check(Number.isFinite(angle) && between(opacity, 0, 1), 'invalid picture rotation or opacity');
    check(p.name === undefined || (typeof p.name === 'string' && p.name.length <= 120), 'invalid picture name');
    // The transforms are centre-based, south-west metres, radians. Restrict
    // to the whole transformed rectangle inside the original area frame.
    const dx = (Math.abs(dm.cos(angle)) * p.w + Math.abs(dm.sin(angle)) * p.h) / 2;
    const dy = (Math.abs(dm.sin(angle)) * p.w + Math.abs(dm.cos(angle)) * p.h) / 2;
    check(between(p.x - dx, 0, source.width) && between(p.x + dx, 0, source.width) &&
        between(p.y - dy, 0, source.height) && between(p.y + dy, 0, source.height), 'picture extends outside the source area; fit it before exporting');
    check(['image/png', 'image/jpeg', 'image/webp'].includes(p.mime), 'convert the picture to PNG, JPEG or WebP');
    check(typeof p.data === 'string' && p.data.length > 0 && p.data.length <= Math.ceil(MAX_LAYER_ASSET_BYTES / 3) * 4 &&
        p.data.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(p.data), 'picture needs canonical embedded base64, at most 1 MiB');
    const binary = atob(p.data);
    check(binary.length <= MAX_LAYER_ASSET_BYTES && btoa(binary) === p.data, 'invalid or oversized embedded picture');
    const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
    // This Response wraps local bytes only; no fetch or upload. Use the same
    // header, decode, chunking and SHA-256 path as native Finux attachments.
    const asset = await captureLayerAsset(new Response(bytes, { headers: { 'content-type': p.mime } }));
    return {
        opacity,
        image: {
            id: 'upstream-picture-1', layerId, source: { kind: 'underlay', name: source.name }, asset,
            x: p.x, y: p.y, w: p.w, h: p.h, angle, ...(p.name === undefined ? {} : { name: p.name }),
        },
    };
}

export async function readUpstreamLayer(v) {
    fields(v, ['format', 'version', 'madeBy', 'from', 'layer', 'curves', 'pictures'], 'file');
    check(v.format === 'ls-layer' && v.version === 1, 'only ls-layer version 1 is supported');
    fields(v.from, ['area', 'sizeX', 'sizeY'], 'source frame');
    check(typeof v.from.area === 'string' && /^[a-z0-9_]{1,9}$/.test(v.from.area) &&
        [v.from.sizeX, v.from.sizeY].every(n => Number.isInteger(n) && n >= 10 && n <= 320 && n % 10 === 0),
        'requires a named single-area frame in metres (10–320 m); no regional or canvas transforms');
    fields(v.layer, ['name', 'hidden', 'locked'], 'layer');
    check(typeof v.layer.name === 'string' && v.layer.name.trim().length > 0 && v.layer.name.length <= 80 && !/[\r\n]/.test(v.layer.name), 'invalid layer name');
    check(v.madeBy === undefined || (typeof v.madeBy === 'string' && v.madeBy.length <= 256), 'invalid madeBy metadata');
    check(Array.isArray(v.curves) && v.curves.length <= 128 && Array.isArray(v.pictures), 'invalid collections or more than 128 roads');
    check(v.pictures.length <= 1 && !(v.curves.length && v.pictures.length), 'split mixed or multiple-picture layers; independent picture order and opacity cannot be preserved');
    const source = { kind: 'area', axes: 'southwest-metres', name: v.from.area, created: null, width: v.from.sizeX, height: v.from.sizeY };
    const layer = {
        id: 'upstream-layer', name: v.layer.name, kind: v.pictures.length ? 'reference' : 'vector', order: 0,
        visible: !flag(v.layer.hidden, false, 'layer hidden'), locked: flag(v.layer.locked, false, 'layer locked'), opacity: 1, enabled: true,
        properties: { upstreamLayerFile: { format: 'ls-layer', version: 1, ...(v.madeBy === undefined ? {} : { madeBy: v.madeBy }) } },
    };
    const records = v.curves.map((c, i) => road(c, i, source.width, source.height));
    const images = [];
    if (v.pictures.length) {
        const p = await picture(v.pictures[0], source, layer.id);
        layer.opacity = p.opacity;
        images.push(p.image);
    }
    return {
        format: 'finux-layer', version: 1, source, layer, records, images,
        assignments: records.map(r => ({ collection: 'paintCurves', id: r.id, layerId: layer.id })), sourceAssignments: [],
    };
}
